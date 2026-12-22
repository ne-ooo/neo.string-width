/**
 * Lazily constructed 64 KiB BMP fast-classification table built directly from
 * the generated Unicode 16 property ranges.
 *
 * Class values:
 * - 0: complex (surrogate, zero-width, emoji/ext-pictographic, non-trivial
 *      grapheme break, or Indic conjunct break) — requires full UAX #29 scan
 * - 1: standalone narrow BMP character (width 1)
 * - 2: standalone wide BMP character (width 2; includes CJK & Hangul LV/LVT)
 * - 3: standalone ambiguous BMP character (width 1 or 2 via ambiguousIsNarrow)
 *
 * Any two adjacent BMP code points with non-zero classes are guaranteed by
 * UAX #29 to have a grapheme cluster boundary between them.
 */

import {
  CONTROL_RANGES,
  DEFAULT_IGNORABLE_RANGES,
  EAST_ASIAN_WIDTH_RANGES,
  EMOJI_PRESENTATION_RANGES,
  EXTENDED_PICTOGRAPHIC_RANGES,
  FORMAT_RANGES,
  GRAPHEME_BREAK_RANGES,
  NONSPACING_MARK_RANGES,
  SPACING_MARK_RANGES,
  getIndicConjunctBreak,
} from './unicode-data.js'

export const BMP_COMPLEX = 0
export const BMP_NARROW = 1
export const BMP_WIDE = 2
export const BMP_AMBIGUOUS = 3

let cachedBmpWidthTable: Uint8Array | undefined

function clearRanges(
  table: Uint8Array,
  ranges: readonly (readonly [number, number])[]
): void {
  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i]!
    const start = range[0]
    if (start > 0xffff) break
    const end = Math.min(range[1], 0xffff)
    for (let cp = start; cp <= end; cp++) {
      table[cp] = BMP_COMPLEX
    }
  }
}

export function getBmpWidthTable(): Uint8Array {
  if (cachedBmpWidthTable !== undefined) return cachedBmpWidthTable

  const table = new Uint8Array(65_536)
  table.fill(BMP_NARROW)

  for (let i = 0; i < EAST_ASIAN_WIDTH_RANGES.length; i++) {
    const range = EAST_ASIAN_WIDTH_RANGES[i]!
    const start = range[0]
    if (start > 0xffff) break
    const category = range[2]
    if (category !== 'W' && category !== 'F' && category !== 'A') continue
    const cls = category === 'A' ? BMP_AMBIGUOUS : BMP_WIDE
    const end = Math.min(range[1], 0xffff)
    for (let cp = start; cp <= end; cp++) {
      table[cp] = cls
    }
  }

  // Surrogates are never standalone BMP scalar values.
  for (let cp = 0xd800; cp <= 0xdfff; cp++) {
    table[cp] = BMP_COMPLEX
  }

  clearRanges(table, CONTROL_RANGES)
  clearRanges(table, FORMAT_RANGES)
  clearRanges(table, NONSPACING_MARK_RANGES)
  clearRanges(table, SPACING_MARK_RANGES)
  clearRanges(table, DEFAULT_IGNORABLE_RANGES)
  clearRanges(table, EMOJI_PRESENTATION_RANGES)
  clearRanges(table, EXTENDED_PICTOGRAPHIC_RANGES)

  // Clear every BMP code point with a non-trivial Grapheme_Cluster_Break,
  // keeping Hangul LV/LVT syllables because they only join with V/T/Extend/ZWJ/
  // SpacingMark (all of which are marked BMP_COMPLEX = 0) and only follow L
  // (also marked BMP_COMPLEX = 0).
  for (let i = 0; i < GRAPHEME_BREAK_RANGES.length; i++) {
    const range = GRAPHEME_BREAK_RANGES[i]!
    const start = range[0]
    if (start > 0xffff) break
    const prop = range[2]
    if (prop === 'LV' || prop === 'LVT') continue
    const end = Math.min(range[1], 0xffff)
    for (let cp = start; cp <= end; cp++) {
      table[cp] = BMP_COMPLEX
    }
  }

  // Clear any remaining BMP code point participating in GB9c Indic conjuncts.
  for (let cp = 0; cp <= 0xffff; cp++) {
    if (table[cp] !== BMP_COMPLEX && getIndicConjunctBreak(cp) !== 'None') {
      table[cp] = BMP_COMPLEX
    }
  }

  cachedBmpWidthTable = table
  return table
}
