/** Unicode 16 helpers used by width calculation. */

import {
  EMOJI_PRESENTATION_RANGES,
  MARK_RANGES,
  isControl,
  isDefaultIgnorable,
  isEmojiModifier,
  isEmojiPresentation,
  isExtendedPictographic,
  isFormat,
  isNonSpacingMark,
} from './unicode-data.js'

class FrozenNumberSet implements ReadonlySet<number> {
  readonly [Symbol.toStringTag] = 'Set'
  readonly #values: readonly number[]

  constructor(values: number[]) {
    this.#values = Object.freeze(values)
  }

  get size(): number {
    return this.#values.length
  }

  has(value: number): boolean {
    for (let index = 0; index < this.#values.length; index++) {
      if (this.#values[index] === value) return true
    }
    return false
  }

  *entries(): SetIterator<[number, number]> {
    for (let index = 0; index < this.#values.length; index++) {
      const value = this.#values[index]!
      yield [value, value]
    }
  }

  *keys(): SetIterator<number> {
    for (let index = 0; index < this.#values.length; index++) {
      yield this.#values[index]!
    }
  }

  *values(): SetIterator<number> {
    for (let index = 0; index < this.#values.length; index++) {
      yield this.#values[index]!
    }
  }

  *[Symbol.iterator](): SetIterator<number> {
    for (let index = 0; index < this.#values.length; index++) {
      yield this.#values[index]!
    }
  }

  forEach(
    callback: (value: number, key: number, set: ReadonlySet<number>) => void,
    thisArgument?: unknown
  ): void {
    for (let index = 0; index < this.#values.length; index++) {
      const value = this.#values[index]!
      callback.call(thisArgument, value, value, this)
    }
  }
}

Object.freeze(FrozenNumberSet.prototype)

export const ZERO_WIDTH_CHARS: ReadonlySet<number> = Object.freeze(
  new FrozenNumberSet([
    0x200b, // Zero Width Space
    0x200c, // Zero Width Non-Joiner
    0x200d, // Zero Width Joiner
    0x2060, // Word Joiner
    0xfeff, // Zero Width No-Break Space (BOM)
  ])
)

type PublicRange = readonly [number, number]

function frozenRangeCopy(ranges: readonly PublicRange[]): readonly PublicRange[] {
  return Object.freeze(
    ranges.map(([start, end]) => Object.freeze([start, end] as const))
  )
}

/** Full Unicode 16 Mark ranges, retained under the original public name. */
export const COMBINING_MARK_RANGES = frozenRangeCopy(MARK_RANGES)

/** Unicode 16 characters with default emoji presentation. */
export const EMOJI_RANGES = frozenRangeCopy(EMOJI_PRESENTATION_RANGES)

export const VARIATION_SELECTOR_TEXT = 0xfe0e
export const VARIATION_SELECTOR_EMOJI = 0xfe0f
const COMBINING_ENCLOSING_KEYCAP = 0x20e3
const NATIVE_PLAIN_SPAN_THRESHOLD = 32
const MAX_ANSI_SEQUENCE_INTRODUCERS = 128
const MAX_CSI_PARAMETER_BYTES = 4096
const MAX_CSI_SEPARATORS = 256
const MAX_TOTAL_CSI_PARAMETER_BYTES = 65_536
const MAX_TOTAL_CSI_SEPARATORS = 4096
export const NATIVE_SCAN_THRESHOLD = 128
export const PRINTABLE_ASCII_NATIVE_THRESHOLD = 24
// ANSI validation intentionally searches for terminal control bytes.
/* eslint-disable no-control-regex */
const ANSI_INTRODUCER_PATTERN = /[\x1b\x90\x98\x9b-\x9f]/g
const OSC_CONTROL_PATTERN = /[\x07\x18\x1a\x1b\x80-\x9f]/g
const STRING_CONTROL_PATTERN = /[\x18\x1a\x1b\x80-\x9f]/g
/* eslint-enable no-control-regex */
const PRINTABLE_ASCII_PATTERN = /^[\x20-\x7e]*$/
const NON_PRINTABLE_ASCII_G_PATTERN = /[^\x20-\x7e]/g
/**
 * Dedicated anchored pattern to clear legacy RegExp.input / RegExp.$_ without
 * ever running scanner RegExps on <4-char subjects (which poisons V8 Irregexp's
 * 4-byte SIMD tier-up compilation cache).
 */
const REGEX_RELEASE_PATTERN = /^/

export function releaseRegexSubject(): void {
  REGEX_RELEASE_PATTERN.test('')
}

export function isAnsiIntroducerCode(code: number): boolean {
  return (
    code === 0x1b ||
    code === 0x90 ||
    code === 0x98 ||
    (code >= 0x9b && code <= 0x9f)
  )
}

export function assertSafeAnsiSequenceCount(count: number): void {
  if (count > MAX_ANSI_SEQUENCE_INTRODUCERS) {
    throw new RangeError('input contains too many ANSI sequence introducers')
  }
}

function assertSafeControlString(
  text: string,
  start: number,
  osc: boolean
): number {
  const len = text.length
  const useNative = len >= NATIVE_SCAN_THRESHOLD
  const pattern = osc ? OSC_CONTROL_PATTERN : STRING_CONTROL_PATTERN

  for (let index = start; index < len; index++) {
    if (useNative) {
      pattern.lastIndex = index
      if (!pattern.test(text)) return len - 1
      index = pattern.lastIndex - 1
    }
    const code = text.charCodeAt(index)
    if (osc && code === 0x07) return index
    if (code === 0x9c) return index
    if (code === 0x1b && text.charCodeAt(index + 1) === 0x5c) {
      return index + 1
    }
    if (
      code === 0x18 ||
      code === 0x1a ||
      code === 0x1b ||
      (code >= 0x80 && code <= 0x9f)
    ) {
      throw new RangeError(
        'ANSI control string contains an unsafe cancellation sequence'
      )
    }
  }
  return len - 1
}

/** Reject ANSI shapes that make parsers allocate far beyond the input size. */
export function assertSafeAnsiInput(text: string): void {
  // Always release native RegExp match state, including when a limit throws.
  if (text.length >= NATIVE_SCAN_THRESHOLD) {
    try {
      validateAnsiInput(text, true)
    } finally {
      releaseRegexSubject()
    }
    return
  }
  validateAnsiInput(text, false)
}

function validateAnsiInput(text: string, nativeSearch: boolean): void {
  const len = text.length
  let introducerCount = 0
  let totalParameterBytes = 0
  let totalSeparators = 0

  for (let index = 0; index < len; index++) {
    if (nativeSearch) {
      ANSI_INTRODUCER_PATTERN.lastIndex = index
      if (!ANSI_INTRODUCER_PATTERN.test(text)) break
      index = ANSI_INTRODUCER_PATTERN.lastIndex - 1
    }
    const code = text.charCodeAt(index)
    if (!isAnsiIntroducerCode(code)) continue

    introducerCount++
    assertSafeAnsiSequenceCount(introducerCount)

    if (code === 0x1b) {
      const next = text.charCodeAt(index + 1)
      if (
        next === 0x5d ||
        next === 0x50 ||
        next === 0x58 ||
        next === 0x5e ||
        next === 0x5f
      ) {
        index = assertSafeControlString(text, index + 2, next === 0x5d)
        continue
      }
      if (next !== 0x5b) continue
    } else if (
      code === 0x9d ||
      code === 0x90 ||
      code === 0x98 ||
      code === 0x9e ||
      code === 0x9f
    ) {
      index = assertSafeControlString(text, index + 1, code === 0x9d)
      continue
    } else if (code !== 0x9b) {
      continue
    }

    const csiStart = code === 0x9b ? index + 1 : index + 2
    let parameterBytes = 0
    let separators = 0
    for (let cursor = csiStart; cursor < len; cursor++) {
      const current = text.charCodeAt(cursor)
      if (current >= 0x40 && current <= 0x7e) {
        index = cursor
        break
      }
      if (current >= 0x30 && current <= 0x3f) {
        parameterBytes++
        totalParameterBytes++
        if (current === 0x3a || current === 0x3b) {
          separators++
          totalSeparators++
        }
        if (
          parameterBytes > MAX_CSI_PARAMETER_BYTES ||
          separators > MAX_CSI_SEPARATORS ||
          totalParameterBytes > MAX_TOTAL_CSI_PARAMETER_BYTES ||
          totalSeparators > MAX_TOTAL_CSI_SEPARATORS
        ) {
          throw new RangeError('ANSI CSI parameters exceed the safe limit')
        }
        continue
      }
      if (current < 0x20 || current > 0x2f) break
    }
  }
}

/**
 * Find the first non-printable-ASCII code unit in a string, or -1 if the
 * entire string is printable ASCII. Uses native search for strings >=
 * NATIVE_SCAN_THRESHOLD.
 */
export function findFirstNonPrintableAscii(text: string): number {
  if (text.length < NATIVE_SCAN_THRESHOLD) {
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index)
      if (code < 0x20 || code > 0x7e) return index
    }
    return -1
  }
  NON_PRINTABLE_ASCII_G_PATTERN.lastIndex = 0
  if (!NON_PRINTABLE_ASCII_G_PATTERN.test(text)) return -1
  const index = NON_PRINTABLE_ASCII_G_PATTERN.lastIndex - 1
  releaseRegexSubject()
  return index
}

/**
 * Single-pass ANSI validation and width measurement for inputs whose visible
 * characters are printable ASCII (0x20..0x7e).
 *
 * Precondition: `text[0..firstAnsiIndex)` is printable ASCII and
 * `text.charCodeAt(firstAnsiIndex)` is an ANSI introducer.
 *
 * Returns the exact width when all visible characters are printable ASCII,
 * throws RangeError for unsafe ANSI inputs (matching `assertSafeAnsiInput`),
 * or returns -1 if non-printable-ASCII visible text or malformed CSI
 * intermediate ordering is encountered so the caller can fall back to the
 * general Unicode path.
 */
export function measureSafeAnsiPrintableAscii(
  text: string,
  firstAnsiIndex: number,
  countAnsi: boolean
): number {
  const len = text.length
  const canUseNative = len >= NATIVE_SCAN_THRESHOLD
  let usedRegex = false

  try {
    let visibleWidth = firstAnsiIndex
    let ansiLength = 0
    let introducerCount = 0
    let totalParameterBytes = 0
    let totalSeparators = 0
    let index = firstAnsiIndex

    while (index < len) {
      const code = text.charCodeAt(index)
      if (!isAnsiIntroducerCode(code)) {
        return -1
      }

      introducerCount++
      assertSafeAnsiSequenceCount(introducerCount)

      const seqStart = index
      let csiStart = -1

      if (code === 0x1b) {
        let cursor = seqStart + 1
        if (cursor < len) {
          const next = text.charCodeAt(cursor)
          if (next === 0x5b) {
            csiStart = cursor + 1
          } else if (
            next === 0x5d ||
            next === 0x50 ||
            next === 0x58 ||
            next === 0x5e ||
            next === 0x5f
          ) {
            if (canUseNative) usedRegex = true
            cursor = assertSafeControlString(text, cursor + 1, next === 0x5d) + 1
          } else if (next >= 0x30 && next <= 0x7e) {
            cursor++
          } else if (next >= 0x20 && next <= 0x2f) {
            do {
              cursor++
            } while (
              cursor < len &&
              text.charCodeAt(cursor) >= 0x20 &&
              text.charCodeAt(cursor) <= 0x2f
            )
            if (cursor < len) {
              const finalByte = text.charCodeAt(cursor)
              if (finalByte >= 0x30 && finalByte <= 0x7e) cursor++
            }
          }
        }
        if (csiStart < 0) {
          ansiLength += cursor - seqStart
          index = cursor
        }
      } else if (code === 0x9b) {
        csiStart = seqStart + 1
      } else if (code === 0x9c) {
        // Standalone C1 ST
        ansiLength += 1
        index = seqStart + 1
      } else {
        // C1 OSC, DCS, SOS, PM, APC
        if (canUseNative) usedRegex = true
        const end = assertSafeControlString(text, seqStart + 1, code === 0x9d) + 1
        ansiLength += end - seqStart
        index = end
      }

      if (csiStart >= 0) {
        // Shared 7-bit (ESC [) and 8-bit (C1 CSI) parameter/intermediate/final loop.
        let cursor = csiStart
        let parameterBytes = 0
        let separators = 0
        while (cursor < len) {
          const current = text.charCodeAt(cursor)
          if (current < 0x30 || current > 0x3f) break
          parameterBytes++
          totalParameterBytes++
          if (current === 0x3a || current === 0x3b) {
            separators++
            totalSeparators++
          }
          if (
            parameterBytes > MAX_CSI_PARAMETER_BYTES ||
            separators > MAX_CSI_SEPARATORS ||
            totalParameterBytes > MAX_TOTAL_CSI_PARAMETER_BYTES ||
            totalSeparators > MAX_TOTAL_CSI_SEPARATORS
          ) {
            throw new RangeError('ANSI CSI parameters exceed the safe limit')
          }
          cursor++
        }
        let hadIntermediate = false
        while (cursor < len) {
          const current = text.charCodeAt(cursor)
          if (current < 0x20 || current > 0x2f) break
          hadIntermediate = true
          cursor++
        }
        if (cursor < len) {
          const current = text.charCodeAt(cursor)
          if (current >= 0x40 && current <= 0x7e) {
            cursor++
          } else if (hadIntermediate && current >= 0x30 && current <= 0x3f) {
            return -1
          }
        }
        ansiLength += cursor - seqStart
        index = cursor
      }

      // Advance over the following printable ASCII span. Scan short spans
      // inline so dense ANSI strings avoid per-sequence RegExp call overhead;
      // switch to native RegExp search only when a span exceeds 32 units.
      if (index >= len) break
      if (canUseNative) {
        const inlineLimit =
          index + NATIVE_PLAIN_SPAN_THRESHOLD < len
            ? index + NATIVE_PLAIN_SPAN_THRESHOLD
            : len
        while (index < inlineLimit) {
          const current = text.charCodeAt(index)
          if (current < 0x20 || current > 0x7e) break
          visibleWidth++
          index++
        }
        if (index === inlineLimit && index < len) {
          NON_PRINTABLE_ASCII_G_PATTERN.lastIndex = index
          if (!NON_PRINTABLE_ASCII_G_PATTERN.test(text)) {
            visibleWidth += len - index
            break
          }
          usedRegex = true
          const nextIndex = NON_PRINTABLE_ASCII_G_PATTERN.lastIndex - 1
          visibleWidth += nextIndex - index
          index = nextIndex
        }
      } else {
        while (index < len) {
          const current = text.charCodeAt(index)
          if (current < 0x20 || current > 0x7e) break
          visibleWidth++
          index++
        }
      }
    }

    return countAnsi ? visibleWidth + ansiLength : visibleWidth
  } finally {
    if (usedRegex) releaseRegexSubject()
  }
}

export function isZeroWidth(codePoint: number): boolean {
  if (typeof codePoint !== 'number') return false
  if (codePoint >= 0x20 && codePoint <= 0x7e) return false
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
    return false
  }
  return (
    (codePoint >= 0xd800 && codePoint <= 0xdfff) ||
    isControl(codePoint) ||
    isFormat(codePoint) ||
    isNonSpacingMark(codePoint) ||
    isDefaultIgnorable(codePoint)
  )
}

export function startsWithZeroWidth(codePoint: number | undefined): boolean {
  return codePoint !== undefined && isZeroWidth(codePoint)
}

export function isInEmojiRange(codePoint: number): boolean {
  return isEmojiPresentation(codePoint)
}

export function getEmojiPresentation(
  text: string
): 'emoji' | 'text' | null {
  let firstCodePoint: number | undefined
  let codePointCount = 0
  let allRegionalIndicators = true
  let hasTextVariationSelector = false
  let hasEmojiVariationSelector = false
  let hasKeycap = false
  let hasEmojiModifier = false
  let hasExtendedPictographic = false
  let hasZeroWidthJoiner = false

  for (let index = 0; index < text.length; ) {
    const codePoint = text.codePointAt(index)!
    firstCodePoint ??= codePoint
    codePointCount++
    allRegionalIndicators &&=
      codePoint >= 0x1f1e6 && codePoint <= 0x1f1ff
    hasTextVariationSelector ||= codePoint === VARIATION_SELECTOR_TEXT
    hasEmojiVariationSelector ||= codePoint === VARIATION_SELECTOR_EMOJI
    hasKeycap ||= codePoint === COMBINING_ENCLOSING_KEYCAP
    hasEmojiModifier ||= isEmojiModifier(codePoint)
    hasExtendedPictographic ||= isExtendedPictographic(codePoint)
    hasZeroWidthJoiner ||= codePoint === 0x200d
    index += codePoint > 0xffff ? 2 : 1
  }

  if (firstCodePoint === undefined) return null
  if (hasTextVariationSelector) return 'text'
  if (hasEmojiVariationSelector || hasKeycap) return 'emoji'
  if (codePointCount >= 2 && allRegionalIndicators) return 'emoji'
  if (isEmojiPresentation(firstCodePoint)) return 'emoji'
  if (isExtendedPictographic(firstCodePoint) && hasEmojiModifier) return 'emoji'
  if (hasZeroWidthJoiner && hasExtendedPictographic) return 'emoji'

  return null
}

export function isAscii(codePoint: number): boolean {
  return codePoint >= 0 && codePoint < 0x80
}

export function isAsciiOnly(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) > 0x7f) return false
  }
  return true
}

/** True only for printable ASCII; C0 controls and DEL have no fixed width. */
export function isPrintableAsciiOnly(text: string): boolean {
  if (text.length >= PRINTABLE_ASCII_NATIVE_THRESHOLD) {
    if (PRINTABLE_ASCII_PATTERN.test(text)) {
      // A successful match must not retain a caller string in RegExp.input.
      releaseRegexSubject()
      return true
    }
    return false
  }
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code < 0x20 || code > 0x7e) return false
  }
  return true
}
