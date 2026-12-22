/** Calculate terminal-column width using pinned Unicode 16 data. */

import { hasAnsi, parse, strip } from '@lpm.dev/neo.ansi'
import type { StringWidthOptions } from '../types.js'
import {
  BMP_AMBIGUOUS,
  BMP_COMPLEX,
  BMP_NARROW,
  getBmpWidthTable,
} from './bmp-width-table.js'
import {
  NATIVE_SCAN_THRESHOLD,
  PRINTABLE_ASCII_NATIVE_THRESHOLD,
  VARIATION_SELECTOR_EMOJI,
  VARIATION_SELECTOR_TEXT,
  assertSafeAnsiInput,
  findFirstNonPrintableAscii,
  isAnsiIntroducerCode,
  isPrintableAsciiOnly,
  isZeroWidth,
  measureSafeAnsiPrintableAscii,
  releaseRegexSubject,
} from './constants.js'
import { nextGraphemeEnd } from './grapheme-iterator.js'
import {
  getEastAsianWidth,
  isEmoji,
  isEmojiModifierBase,
  isEmojiPresentation,
  isDefaultIgnorable,
  isExtendedPictographic,
  isNonSpacingMark,
  isSpacingMark,
} from './unicode-data.js'

export type ResolvedStringWidthOptions = Readonly<Required<StringWidthOptions>>

export const DEFAULT_STRING_WIDTH_OPTIONS: ResolvedStringWidthOptions =
  Object.freeze({
    ambiguousIsNarrow: true,
    countAnsiEscapeCodes: false,
    emojiWidth: 2,
    normalize: false,
  })

export function resolveStringWidthOptions(
  options?: StringWidthOptions
): ResolvedStringWidthOptions {
  if (options == null) return DEFAULT_STRING_WIDTH_OPTIONS
  const emojiWidth =
    options.emojiWidth ?? DEFAULT_STRING_WIDTH_OPTIONS.emojiWidth
  if (emojiWidth !== 1 && emojiWidth !== 2 && emojiWidth !== 'auto') {
    throw new TypeError("emojiWidth must be 1, 2, or 'auto'")
  }
  return {
    ambiguousIsNarrow:
      options.ambiguousIsNarrow ??
      DEFAULT_STRING_WIDTH_OPTIONS.ambiguousIsNarrow,
    countAnsiEscapeCodes:
      options.countAnsiEscapeCodes ??
      DEFAULT_STRING_WIDTH_OPTIONS.countAnsiEscapeCodes,
    emojiWidth,
    normalize: options.normalize ?? DEFAULT_STRING_WIDTH_OPTIONS.normalize,
  }
}

function measureUnicodeWidth(
  text: string,
  options: ResolvedStringWidthOptions
): number {
  const len = text.length
  const bmpTable = getBmpWidthTable()
  const ambiguousWidth = options.ambiguousIsNarrow ? 1 : 2
  let width = 0
  let index = 0

  while (index < len) {
    const unit = text.charCodeAt(index)
    const cls = bmpTable[unit]!
    if (cls !== BMP_COMPLEX) {
      const nextIndex = index + 1
      if (
        nextIndex === len ||
        bmpTable[text.charCodeAt(nextIndex)]! !== BMP_COMPLEX
      ) {
        width += cls === BMP_NARROW ? 1 : cls === BMP_AMBIGUOUS ? ambiguousWidth : 2
        index = nextIndex
        continue
      }
    }

    const end = nextGraphemeEnd(text, index, bmpTable)
    width += measureGrapheme(text, index, end, options)
    index = end
  }

  return width
}

export function stringWidth(
  text: string,
  options?: StringWidthOptions
): number {
  if (text === '' || text === null || text === undefined) return 0
  if (typeof text !== 'string') {
    throw new TypeError('text must be a string')
  }

  const resolved = resolveStringWidthOptions(options)

  const len = text.length
  let containsAnsi = false

  if (len >= PRINTABLE_ASCII_NATIVE_THRESHOLD) {
    if (isAnsiIntroducerCode(text.charCodeAt(0))) {
      const fastAnsiWidth = measureSafeAnsiPrintableAscii(
        text,
        0,
        resolved.countAnsiEscapeCodes
      )
      if (fastAnsiWidth >= 0) return fastAnsiWidth
      assertSafeAnsiInput(text)
      containsAnsi = true
    } else if (isPrintableAsciiOnly(text)) {
      return len
    } else if (len >= NATIVE_SCAN_THRESHOLD) {
      const firstNonPrintable = findFirstNonPrintableAscii(text)
      if (
        firstNonPrintable >= 0 &&
        isAnsiIntroducerCode(text.charCodeAt(firstNonPrintable))
      ) {
        const fastAnsiWidth = measureSafeAnsiPrintableAscii(
          text,
          firstNonPrintable,
          resolved.countAnsiEscapeCodes
        )
        if (fastAnsiWidth >= 0) return fastAnsiWidth
        assertSafeAnsiInput(text)
        containsAnsi = true
      } else if (hasAnsi(text)) {
        assertSafeAnsiInput(text)
        containsAnsi = true
      }
    } else {
      for (let index = 0; index < len; index++) {
        const code = text.charCodeAt(index)
        if (code >= 0x20 && code <= 0x7e) continue
        if (isAnsiIntroducerCode(code)) {
          const fastAnsiWidth = measureSafeAnsiPrintableAscii(
            text,
            index,
            resolved.countAnsiEscapeCodes
          )
          if (fastAnsiWidth >= 0) return fastAnsiWidth
          assertSafeAnsiInput(text)
          containsAnsi = true
          break
        }
        // Non-printable non-ANSI character found first; only need to know if
        // any ANSI introducer appears later.
        for (let tail = index + 1; tail < len; tail++) {
          if (isAnsiIntroducerCode(text.charCodeAt(tail))) {
            assertSafeAnsiInput(text)
            containsAnsi = true
            break
          }
        }
        break
      }
    }
  } else {
    let firstNonPrintable = -1
    for (let index = 0; index < len; index++) {
      const code = text.charCodeAt(index)
      if (code >= 0x20 && code <= 0x7e) continue
      if (firstNonPrintable === -1) {
        if (isAnsiIntroducerCode(code)) {
          const fastAnsiWidth = measureSafeAnsiPrintableAscii(
            text,
            index,
            resolved.countAnsiEscapeCodes
          )
          if (fastAnsiWidth >= 0) return fastAnsiWidth
          assertSafeAnsiInput(text)
          containsAnsi = true
          break
        }
        firstNonPrintable = index
      } else if (isAnsiIntroducerCode(code)) {
        assertSafeAnsiInput(text)
        containsAnsi = true
        break
      }
    }
    if (firstNonPrintable === -1 && !containsAnsi) return len
  }

  let processedText = text
  let ansiWidth = 0
  if (containsAnsi) {
    try {
      if (resolved.countAnsiEscapeCodes) {
        const parsed = parse(text)
        processedText = parsed.text
        for (const sequence of parsed.sequences) ansiWidth += sequence.raw.length
      } else {
        processedText = strip(text)
      }
    } finally {
      releaseRegexSubject()
    }
  }

  if (resolved.normalize) processedText = processedText.normalize('NFC')
  if (containsAnsi && isPrintableAsciiOnly(processedText)) {
    return ansiWidth + processedText.length
  }

  return ansiWidth + measureUnicodeWidth(processedText, resolved)
}

/** Internal single-grapheme width primitive shared by helper tokenization. */
export function getGraphemeWidth(
  grapheme: string,
  options: ResolvedStringWidthOptions
): number {
  if (grapheme === '') return 0

  const text = options.normalize ? grapheme.normalize('NFC') : grapheme
  return measureGrapheme(text, 0, text.length, options)
}

const COMBINING_ENCLOSING_KEYCAP = 0x20e3

function measureGrapheme(
  text: string,
  start: number,
  end: number,
  options: ResolvedStringWidthOptions
): number {
  const initialCodePoint = text.codePointAt(start)!
  const initialEnd = start + (initialCodePoint > 0xffff ? 2 : 1)
  if (initialEnd === end) {
    if (isZeroWidth(initialCodePoint)) return 0
    if (
      !isRegionalIndicator(initialCodePoint) &&
      isEmojiPresentation(initialCodePoint)
    ) {
      return options.emojiWidth === 'auto' ? 2 : options.emojiWidth
    }
    return codePointWidth(initialCodePoint, options)
  }
  const commonDecoratedWidth = measureCommonDecoratedGrapheme(
    text,
    initialCodePoint,
    initialEnd,
    end,
    options
  )
  if (commonDecoratedWidth !== undefined) return commonDecoratedWidth
  if (
    isHangulLeadingJamo(initialCodePoint) ||
    isHangulVowelJamo(initialCodePoint) ||
    isHangulTrailingJamo(initialCodePoint) ||
    isHangulSyllable(initialCodePoint)
  ) {
    return measureHangulGrapheme(text, start, end, options)
  }

  let firstVisibleCodePoint: number | undefined
  let hangulWidth: number | undefined
  let hangulPendingLeading: number | undefined
  let hangulCanTakeTrailing = false
  let hasTextVariationSelector = false
  let hasEmojiVariationSelector = false
  let hasKeycap = false
  let hasEmojiModifier = false
  let hasZeroWidthJoiner = false
  let extendedPictographicCount = 0
  let visibleCodePointCount = 0
  let hasOtherZeroWidthCodePoint = false
  let trailingVisibleWidth = 0
  let trailingVisibleSuffixCount = 0
  let inTrailingVisibleSuffix = false
  let hasInterruptedEmojiCore = false
  let emojiCoreEnd = start

  for (let index = start; index < end; ) {
    const codePoint = text.codePointAt(index)!
    const codePointEnd = index + (codePoint > 0xffff ? 2 : 1)
    const zeroWidth = isZeroWidth(codePoint)
    const trailingVisibleCandidate =
      !zeroWidth &&
      firstVisibleCodePoint !== undefined &&
      (isSpacingMark(codePoint) ||
        (codePoint >= 0xff00 && codePoint <= 0xffef))
    if (
      inTrailingVisibleSuffix &&
      !zeroWidth &&
      !trailingVisibleCandidate
    ) {
      hasInterruptedEmojiCore = true
    }
    const belongsToEmojiCore =
      !inTrailingVisibleSuffix && !trailingVisibleCandidate
    if (belongsToEmojiCore) {
      hasTextVariationSelector ||= codePoint === VARIATION_SELECTOR_TEXT
      hasEmojiVariationSelector ||= codePoint === VARIATION_SELECTOR_EMOJI
      hasKeycap ||= codePoint === COMBINING_ENCLOSING_KEYCAP
      hasEmojiModifier ||=
        codePoint >= 0x1f3fb && codePoint <= 0x1f3ff
      hasZeroWidthJoiner ||= codePoint === 0x200d
      if (isExtendedPictographic(codePoint)) extendedPictographicCount++
    }
    if (zeroWidth) {
      if (!inTrailingVisibleSuffix) emojiCoreEnd = codePointEnd
      if (belongsToEmojiCore) {
        hasOtherZeroWidthCodePoint ||=
          codePoint !== VARIATION_SELECTOR_TEXT &&
          codePoint !== VARIATION_SELECTOR_EMOJI &&
          codePoint !== COMBINING_ENCLOSING_KEYCAP &&
          codePoint !== 0x200d &&
          !(codePoint >= 0xe0020 && codePoint <= 0xe007f)
      }
    } else {
      if (firstVisibleCodePoint === undefined) {
        firstVisibleCodePoint = codePoint
        if (isHangulLeadingJamo(codePoint)) {
          hangulWidth = 0
          hangulPendingLeading = codePoint
        } else if (isHangulSyllable(codePoint)) {
          hangulWidth = codePointWidth(codePoint, options)
          hangulCanTakeTrailing = isHangulLvSyllable(codePoint)
        } else if (
          isHangulVowelJamo(codePoint) ||
          isHangulTrailingJamo(codePoint)
        ) {
          hangulWidth = codePointWidth(codePoint, options)
        }
        emojiCoreEnd = codePointEnd
      } else {
        if (hangulWidth !== undefined) {
          if (isHangulLeadingJamo(codePoint)) {
            if (hangulPendingLeading !== undefined) {
              hangulWidth += codePointWidth(hangulPendingLeading, options)
            }
            hangulPendingLeading = codePoint
            hangulCanTakeTrailing = false
          } else if (isHangulSyllable(codePoint)) {
            if (hangulPendingLeading !== undefined) {
              hangulWidth += codePointWidth(hangulPendingLeading, options)
              hangulPendingLeading = undefined
            }
            hangulWidth += codePointWidth(codePoint, options)
            hangulCanTakeTrailing = isHangulLvSyllable(codePoint)
          } else if (isHangulVowelJamo(codePoint)) {
            if (hangulPendingLeading !== undefined) {
              hangulWidth += 2
              hangulPendingLeading = undefined
              hangulCanTakeTrailing = true
            } else {
              hangulWidth += codePointWidth(codePoint, options)
              hangulCanTakeTrailing = false
            }
          } else if (isHangulTrailingJamo(codePoint)) {
            if (hangulPendingLeading !== undefined) {
              hangulWidth += codePointWidth(hangulPendingLeading, options)
              hangulPendingLeading = undefined
            }
            if (hangulCanTakeTrailing) hangulCanTakeTrailing = false
            else hangulWidth += codePointWidth(codePoint, options)
          } else {
            if (hangulPendingLeading !== undefined) {
              hangulWidth += codePointWidth(hangulPendingLeading, options)
              hangulPendingLeading = undefined
            }
            hangulWidth += codePointWidth(codePoint, options)
            hangulCanTakeTrailing = false
          }
        }

        if (trailingVisibleCandidate) {
          trailingVisibleWidth += codePointWidth(codePoint, options)
          trailingVisibleSuffixCount++
          inTrailingVisibleSuffix = true
        } else {
          trailingVisibleSuffixCount = 0
          inTrailingVisibleSuffix = false
          emojiCoreEnd = codePointEnd
        }
      }
      visibleCodePointCount++
    }
    index = codePointEnd
  }
  if (firstVisibleCodePoint === undefined) return 0
  const emojiPresentation = isEmojiPresentation(firstVisibleCodePoint)
  const emojiCoreVisibleCodePointCount =
    visibleCodePointCount - trailingVisibleSuffixCount

  if (
    !hasTextVariationSelector &&
    (isValidEmojiVariationSequence(
      firstVisibleCodePoint,
      hasEmojiVariationSelector,
      emojiCoreVisibleCodePointCount,
      hasInterruptedEmojiCore ||
        hasKeycap ||
        hasZeroWidthJoiner ||
        hasOtherZeroWidthCodePoint
    ) ||
      (!hasInterruptedEmojiCore &&
        isValidKeycapSequence(text, start, emojiCoreEnd)) ||
      (isRegionalIndicator(firstVisibleCodePoint) &&
        !hasInterruptedEmojiCore &&
        isValidRegionalIndicatorSequence(text, start, emojiCoreEnd)) ||
      (emojiPresentation &&
        !hasInterruptedEmojiCore &&
        !isRegionalIndicator(firstVisibleCodePoint) &&
        emojiCoreVisibleCodePointCount === 1 &&
        !hasKeycap &&
        !hasZeroWidthJoiner &&
        !hasOtherZeroWidthCodePoint) ||
      (hasEmojiModifier &&
        !hasInterruptedEmojiCore &&
        isEmojiModifierBase(firstVisibleCodePoint) &&
        emojiCoreVisibleCodePointCount === 2 &&
        !hasKeycap &&
        !hasZeroWidthJoiner &&
        !hasOtherZeroWidthCodePoint) ||
      (!hasInterruptedEmojiCore &&
        hasZeroWidthJoiner &&
        extendedPictographicCount >= 2))
  ) {
    return (
      (options.emojiWidth === 'auto' ? 2 : options.emojiWidth) +
      trailingVisibleWidth
    )
  }

  if (hangulWidth !== undefined) {
    return hangulPendingLeading === undefined
      ? hangulWidth
      : hangulWidth + codePointWidth(hangulPendingLeading, options)
  }

  const baseWidth =
    !hasTextVariationSelector &&
    emojiPresentation &&
    !isRegionalIndicator(firstVisibleCodePoint)
      ? options.emojiWidth === 'auto'
        ? 2
        : options.emojiWidth
      : codePointWidth(firstVisibleCodePoint, options)
  return baseWidth + trailingVisibleWidth
}

function measureCommonDecoratedGrapheme(
  text: string,
  initialCodePoint: number,
  initialEnd: number,
  end: number,
  options: ResolvedStringWidthOptions
): number | undefined {
  const secondCodePoint = text.codePointAt(initialEnd)!
  const secondEnd = initialEnd + (secondCodePoint > 0xffff ? 2 : 1)

  if (
    secondEnd === end &&
    (secondCodePoint === VARIATION_SELECTOR_TEXT ||
      secondCodePoint === VARIATION_SELECTOR_EMOJI)
  ) {
    if (
      secondCodePoint === VARIATION_SELECTOR_EMOJI &&
      !isRegionalIndicator(initialCodePoint) &&
      isEmoji(initialCodePoint)
    ) {
      return options.emojiWidth === 'auto' ? 2 : options.emojiWidth
    }
    if (isZeroWidth(initialCodePoint)) return 0
    return codePointWidth(initialCodePoint, options)
  }

  if (
    secondEnd === end &&
    secondCodePoint >= 0x1f3fb &&
    secondCodePoint <= 0x1f3ff &&
    isEmojiModifierBase(initialCodePoint)
  ) {
    return options.emojiWidth === 'auto' ? 2 : options.emojiWidth
  }

  let onlyOrdinaryMarks = true
  for (let index = initialEnd; index < end; ) {
    const codePoint = text.codePointAt(index)!
    if (
      codePoint === VARIATION_SELECTOR_TEXT ||
      codePoint === VARIATION_SELECTOR_EMOJI ||
      codePoint === COMBINING_ENCLOSING_KEYCAP ||
      codePoint === 0x200d ||
      (!isNonSpacingMark(codePoint) && !isDefaultIgnorable(codePoint))
    ) {
      onlyOrdinaryMarks = false
      break
    }
    index += codePoint > 0xffff ? 2 : 1
  }
  if (onlyOrdinaryMarks) {
    if (initialCodePoint >= 0x20 && initialCodePoint <= 0x7e) return 1
    if (isZeroWidth(initialCodePoint)) return 0
    if (
      !isRegionalIndicator(initialCodePoint) &&
      isEmojiPresentation(initialCodePoint)
    ) {
      return options.emojiWidth === 'auto' ? 2 : options.emojiWidth
    }
    return codePointWidth(initialCodePoint, options)
  }

  if (!isExtendedPictographic(initialCodePoint)) return undefined
  let index = initialEnd
  let joined = false
  let componentCodePoint = initialCodePoint
  while (index < end) {
    let codePoint = text.codePointAt(index)!
    if (codePoint === VARIATION_SELECTOR_TEXT) return undefined
    if (codePoint === VARIATION_SELECTOR_EMOJI) {
      if (!isEmoji(componentCodePoint)) return undefined
      index++
      if (index >= end) {
        return joined
          ? options.emojiWidth === 'auto'
            ? 2
            : options.emojiWidth
          : undefined
      }
      codePoint = text.codePointAt(index)!
    }
    if (codePoint >= 0x1f3fb && codePoint <= 0x1f3ff) {
      if (!isEmojiModifierBase(componentCodePoint)) return undefined
      index += codePoint > 0xffff ? 2 : 1
      if (index >= end) return joined
        ? options.emojiWidth === 'auto'
          ? 2
          : options.emojiWidth
        : undefined
      codePoint = text.codePointAt(index)!
    }
    if (codePoint !== 0x200d) return undefined
    index++
    if (index >= end) return undefined
    codePoint = text.codePointAt(index)!
    if (!isExtendedPictographic(codePoint)) return undefined
    componentCodePoint = codePoint
    index += codePoint > 0xffff ? 2 : 1
    joined = true
  }
  return joined
    ? options.emojiWidth === 'auto'
      ? 2
      : options.emojiWidth
    : undefined
}

function codePointWidth(
  codePoint: number,
  options: ResolvedStringWidthOptions
): number {
  const category = getEastAsianWidth(codePoint)
  if (category === 'F' || category === 'W') return 2
  if (category === 'A') return options.ambiguousIsNarrow ? 1 : 2
  return 1
}

function isRegionalIndicator(codePoint: number): boolean {
  return codePoint >= 0x1f1e6 && codePoint <= 0x1f1ff
}

function isValidEmojiVariationSequence(
  baseCodePoint: number,
  hasEmojiVariationSelector: boolean,
  visibleCodePointCount: number,
  hasInvalidStructure: boolean
): boolean {
  return (
    hasEmojiVariationSelector &&
    visibleCodePointCount === 1 &&
    !hasInvalidStructure &&
    !isRegionalIndicator(baseCodePoint) &&
    isEmoji(baseCodePoint)
  )
}

function isValidKeycapSequence(
  text: string,
  start: number,
  end: number
): boolean {
  let index = start
  const baseCodePoint = text.codePointAt(index)!
  if (
    baseCodePoint !== 0x23 &&
    baseCodePoint !== 0x2a &&
    (baseCodePoint < 0x30 || baseCodePoint > 0x39)
  ) {
    return false
  }
  index += baseCodePoint > 0xffff ? 2 : 1

  if (text.codePointAt(index) === VARIATION_SELECTOR_EMOJI) index++
  if (text.codePointAt(index) !== COMBINING_ENCLOSING_KEYCAP) return false
  return index + 1 === end
}

function isValidRegionalIndicatorSequence(
  text: string,
  start: number,
  end: number
): boolean {
  let count = 0
  for (let index = start; index < end; ) {
    const codePoint = text.codePointAt(index)!
    if (!isRegionalIndicator(codePoint)) return false
    count++
    index += codePoint > 0xffff ? 2 : 1
  }
  return count >= 2
}

function isHangulLeadingJamo(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0xa960 && codePoint <= 0xa97c)
  )
}

function isHangulVowelJamo(codePoint: number): boolean {
  return (
    (codePoint >= 0x1160 && codePoint <= 0x11a7) ||
    (codePoint >= 0xd7b0 && codePoint <= 0xd7c6)
  )
}

function isHangulTrailingJamo(codePoint: number): boolean {
  return (
    (codePoint >= 0x11a8 && codePoint <= 0x11ff) ||
    (codePoint >= 0xd7cb && codePoint <= 0xd7fb)
  )
}

function isHangulSyllable(codePoint: number): boolean {
  return codePoint >= 0xac00 && codePoint <= 0xd7a3
}

function isHangulLvSyllable(codePoint: number): boolean {
  return isHangulSyllable(codePoint) && (codePoint - 0xac00) % 28 === 0
}

function measureHangulGrapheme(
  text: string,
  start: number,
  end: number,
  options: ResolvedStringWidthOptions
): number {
  let width = 0
  let pendingLeading: number | undefined
  let canTakeTrailing = false

  for (let index = start; index < end; ) {
    const codePoint = text.codePointAt(index)!
    index += codePoint > 0xffff ? 2 : 1

    if (isZeroWidth(codePoint)) {
      continue
    }
    if (isHangulLeadingJamo(codePoint)) {
      if (pendingLeading !== undefined) {
        width += codePointWidth(pendingLeading, options)
      }
      pendingLeading = codePoint
      canTakeTrailing = false
    } else if (isHangulSyllable(codePoint)) {
      if (pendingLeading !== undefined) {
        width += codePointWidth(pendingLeading, options)
        pendingLeading = undefined
      }
      width += codePointWidth(codePoint, options)
      canTakeTrailing = isHangulLvSyllable(codePoint)
    } else if (isHangulVowelJamo(codePoint)) {
      if (pendingLeading !== undefined) {
        width += 2
        pendingLeading = undefined
        canTakeTrailing = true
      } else {
        width += codePointWidth(codePoint, options)
        canTakeTrailing = false
      }
    } else if (isHangulTrailingJamo(codePoint)) {
      if (pendingLeading !== undefined) {
        width += codePointWidth(pendingLeading, options)
        pendingLeading = undefined
      }
      if (canTakeTrailing) canTakeTrailing = false
      else width += codePointWidth(codePoint, options)
    } else if (!isZeroWidth(codePoint)) {
      if (pendingLeading !== undefined) {
        width += codePointWidth(pendingLeading, options)
        pendingLeading = undefined
      }
      width += codePointWidth(codePoint, options)
      canTakeTrailing = false
    }
  }

  return pendingLeading === undefined
    ? width
    : width + codePointWidth(pendingLeading, options)
}
