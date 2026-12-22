# Performance Benchmarks

These results compare `@lpm.dev/neo.string-width` 1.0.0 with the real,
exact-pinned `string-width` 8.2.2 package. The benchmark checks output equality
for every comparison case before it records timing data.

## Single-pass ANSI & BMP width fast paths: December 22, 2026

Added a single-pass ANSI validation and printable-ASCII width path
(`measureSafeAnsiPrintableAscii`) with adaptive inline/native plain-span
scanning, eliminating redundant `strip()`/`parse()` passes and intermediate
string allocations when ANSI-styled text has printable-ASCII visible content.
Added a lazily initialized 64 KiB BMP fast-classification table
(`getBmpWidthTable`) derived directly from the generated Unicode 16 ranges,
rewrote UAX #29 grapheme scanning (`nextGraphemeEnd`) to use scalar locals
without per-code-point object allocations, skipped options-object allocation
when `options` is omitted, switched `isPrintableAsciiOnly` (`>= 24` code
units) to `/^[\x20-\x7e]*$/`, and replaced scanner-pattern RegExp state cleanup
with a dedicated `/^/.test('')` release so scanner patterns are never executed
on tiny cleanup subjects. (Short 11-char ASCII throughput moved from 25.18M to
23.55M ops/s in this run—within measurement variance and still 1.80× ahead of
`string-width 8.2.2`.)

Environment: macOS (arm64), Node.js 24.22.1, Vitest 4.1.10 (`--maxWorkers=1`),
`string-width@8.2.2`, pinned `@lpm.dev/neo.ansi@1.1.0`. Results are throughput
in operations per second; higher is better.

| Workload | neo.string-width (before) | neo.string-width (after) | string-width 8.2.2 | Relative vs string-width |
| --- | ---: | ---: | ---: | ---: |
| ASCII, short (11 characters) | 25.18M | 23.55M | 13.06M | 1.80× |
| ASCII, medium (43 characters) | 12.49M | 14.51M | 11.75M | 1.23× |
| ASCII, long (570 characters) | 3.15M | 4.74M | 4.18M | 1.13× |
| Chinese | 443.0K | 2.13M | 152.2K | 13.99× |
| Japanese | 372.7K | 1.88M | 131.1K | 14.31× |
| Korean | 295.4K | 1.54M | 136.2K | 11.27× |
| Emoji, simple | 740.2K | 736.4K | 108.2K | 6.81× |
| Emoji, complex graphemes | 668.0K | 659.3K | 262.5K | 2.51× |
| ANSI, short | 3.57M | 9.88M | 5.65M | 1.75× |
| ANSI, long | 651.4K | 1.94M | 1.47M | 1.32× |
| Mixed terminal line | 255.3K | 1.28M | 147.8K | 8.69× |
| All cases, batch of 110 calls | 4.51K | 15.48K | 2.14K | 7.22× |

Focused ANSI preprocessing suite (`ansi-preprocessing.bench.ts`, `--maxWorkers=1`):

| Workload | Throughput | Mean latency |
| --- | ---: | ---: |
| Short plain | 26.81M | 0.037 µs |
| Short SGR | 14.65M | 0.068 µs |
| Plain Unicode | 2.28M | 0.439 µs |
| Mixed Unicode | 1.45M | 0.690 µs |
| 10,000 ASCII + 2 SGR | 247.2K | 4.05 µs |
| 100,000 ASCII + 2 SGR | 26.31K | 38.0 µs |
| OSC hyperlink (100k payload) | 44.03K | 22.7 µs |
| C1 OSC (100k payload) | 43.93K | 22.8 µs |
| Counted 10,000 ASCII + 2 SGR | 283.4K | 3.53 µs |

## ANSI preprocessing: September 22, 2026

Width preprocessing now uses native searches to skip plain spans in long
strings. Once a short string contains ANSI, preprocessing validates the input
without another classification pass over its remaining characters. ANSI
validation also skips ordinary control-string payloads.

Printable-ASCII checks use native search for long strings. The validator
retains sequence counts, CSI parameter limits, terminators, and cancellation
checks. Successful and failed native scans release their RegExp match subject.
Unicode 16 segmentation, width tables, and options retain their existing behavior.

Baseline: commit `d60130f`, package version `1.0.0`. Candidate: the working tree
with this optimization. Environment: Apple M5 Pro, 48 GiB physical memory,
macOS 27.0 (arm64), Node.js 26.5.0, Vitest 4.1.10.

Both versions use the installed, pinned `neo.ansi` 1.1.0 dependency. These
measurements isolate changes in `neo.string-width`. The test suite also passes
with the local `neo.ansi` source substituted for that dependency.

The focused Vitest benchmark consumes each result. A follow-up used identical
source bundles, a 100 ms warmup, and five alternating samples per version.
Each sample ran for at least 120 ms. The table reports median microseconds
from that follow-up.

| Width operation | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Short plain ASCII | 0.012 µs | 0.012 µs | 1.00× |
| Short SGR text | 0.097 µs | 0.076 µs | 1.27× |
| Plain mixed Unicode | 0.762 µs | 0.748 µs | 1.02× |
| 10,000 ASCII characters with two SGR sequences | 48.6 µs | 5.59 µs | 8.7× |
| 100,000 ASCII characters with two SGR sequences | 479 µs | 54.2 µs | 8.8× |
| OSC hyperlink with a 100,000-character payload | 497 µs | 184 µs | 2.7× |

The large cases measure sparse ANSI and long control strings. They do not
predict whole-application performance. Plain ASCII and plain Unicode controls
remain effectively unchanged in the alternating comparison.

Run the focused benchmark:

```bash
lpm exec vitest bench --run test/benchmarks/ansi-preprocessing.bench.ts --maxWorkers=1
```

For a baseline comparison, copy the same benchmark file into a separate
checkout at `d60130f`. Keep the runtime and dependencies identical.
[Recorded output](test/benchmarks/results/ansi-preprocessing-2026-09-22.txt)
includes the Vitest runs and alternating samples.

## Earlier comparison environment

- Date: August 10, 2026
- Hardware: Apple M5 Pro
- Operating system: macOS 26.5.2 (arm64)
- Node.js: 26.5.0
- Vitest: 4.1.10
- Command: `lpm exec vitest bench --run test/benchmarks/vs-string-width.bench.ts`

Results are throughput in operations per second. Higher is better. Treat small
differences as noise and rerun the suite on the target production environment.

## Comparison with string-width 8.2.2

| Workload | neo.string-width | string-width | Relative result |
| --- | ---: | ---: | ---: |
| ASCII, short (11 characters) | 20.83M | 10.38M | 2.01x |
| ASCII, medium (43 characters) | 10.47M | 9.91M | 1.06x |
| ASCII, long (570 characters) | 4.11M | 3.38M | 1.21x |
| Chinese | 318.85k | 215.49k | 1.48x |
| Japanese | 259.24k | 201.71k | 1.29x |
| Korean | 230.28k | 174.45k | 1.32x |
| Emoji, simple | 540.80k | 393.33k | 1.37x |
| Emoji, complex graphemes | 572.23k | 563.67k | 1.02x |
| ANSI, short | 3.29M | 4.04M | 0.81x |
| ANSI, long | 663.09k | 1.13M | 0.59x |
| Mixed terminal line | 235.58k | 214.46k | 1.10x |
| All cases, batch of 110 calls | 4.25k | 3.46k | 1.23x |

The package leads this run on ASCII, CJK, simple emoji, mixed text, and the
combined batch. The complex-emoji result is effectively tied. ANSI-only input
remains slower because this package recognizes a broader ANSI grammar and uses
the pinned `@lpm.dev/neo.ansi` parser. Do not infer performance for a different
input distribution from the batch result alone.

## Earlier optimization impact

The table below compares the internal benchmark before and after an earlier
performance pass on the same machine. It is not a comparison with another
package.

| Internal workload | Before | After | Improvement |
| --- | ---: | ---: | ---: |
| Width, short ASCII | 23.06M | 28.69M | 1.24x |
| Width, medium ASCII | 16.82M | 22.50M | 1.34x |
| Width, long ASCII | 690.60k | 3.19M | 4.63x |
| Width, short CJK | 1.46M | 2.94M | 2.01x |
| Width, medium CJK | 315.07k | 596.15k | 1.89x |
| Width, short emoji | 1.64M | 3.45M | 2.10x |
| Width, mixed text | 253.62k | 456.67k | 1.80x |
| ANSI truncation | 47.98k | 74.65k | 1.56x |
| Unicode slicing | 24.03k | 121.39k | 5.05x |
| Unicode splitting | 31.78k | 49.23k | 1.55x |

Command:

```bash
lpm exec vitest bench --run test/benchmarks/internal.bench.ts
```

## Earlier implementation notes

- Grapheme segmentation now streams code points with constant contextual state.
- Width measurement consumes grapheme ranges without allocating substrings.
- Emoji and base-width analysis share one scan of each grapheme.
- Printable ASCII and ANSI detection share preprocessing for common inputs.
- Long printable ASCII uses a native linear-time scan.
- Plain-text truncate, slice, and split paths stream graphemes. They do not
  allocate a token array for the full input.
- ANSI token ranges use cumulative widths and persistent terminal-state
  snapshots. Rendering no longer rescans every preceding token.
- Helper range checks use known token widths instead of repeatedly invoking the
  complete `stringWidth()` pipeline.

`Intl.Segmenter` is not used. Segmentation relies on the package's pinned
Unicode 16 tables, so there is no per-call segmenter to cache and results do not
vary with the host ICU version.

## Reproduction

```bash
lpm install --frozen
lpm exec vitest bench --run test/benchmarks/vs-string-width.bench.ts
lpm exec vitest bench --run test/benchmarks/internal.bench.ts
```

Vitest benchmarking is experimental and results vary with CPU load, runtime
version, power mode, and thermal state. Keep the dependency and tool versions
pinned when comparing changes.
