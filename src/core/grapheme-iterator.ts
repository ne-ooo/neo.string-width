/**
 * Unicode 16 extended grapheme cluster segmentation (UAX #29).
 *
 * The implementation uses the generated Unicode 16 properties in this
 * package, so behavior does not vary with the host's ICU version.
 */

import { BMP_COMPLEX, getBmpWidthTable } from './bmp-width-table.js'
import {
  getGraphemeBreakProperty,
  getIndicConjunctBreak,
  isExtendedPictographic,
  type GraphemeBreakProperty,
  type IndicConjunctBreak,
} from './unicode-data.js'

export interface GraphemeRange {
  readonly index: number
  readonly end: number
}

export interface GraphemeSegment extends GraphemeRange {
  readonly segment: string
}

function isBreakControl(property: GraphemeBreakProperty): boolean {
  return property === 'CR' || property === 'LF' || property === 'Control'
}

function simpleUnitBreakProperty(codeUnit: number): GraphemeBreakProperty {
  if (codeUnit >= 0xac00 && codeUnit <= 0xd7a3) {
    return (codeUnit - 0xac00) % 28 === 0 ? 'LV' : 'LVT'
  }
  return 'Other'
}

/**
 * Return the exclusive UTF-16 end offset of the extended grapheme cluster
 * starting at `start` (0 <= start < text.length). Uses scalar state only
 * (zero per-code-point object allocations).
 */
export function nextGraphemeEnd(
  text: string,
  start: number,
  bmpTable: Uint8Array = getBmpWidthTable()
): number {
  const len = text.length
  const firstUnit = text.charCodeAt(start)

  // Fast path: two adjacent simple BMP code units always have a break between them.
  if (bmpTable[firstUnit] !== BMP_COMPLEX) {
    const nextOffset = start + 1
    if (nextOffset >= len || bmpTable[text.charCodeAt(nextOffset)] !== BMP_COMPLEX) {
      return nextOffset
    }
  }

  let prevBreak: GraphemeBreakProperty
  let prevIndic: IndicConjunctBreak
  let prevExtPic: boolean
  let cursor: number

  if (bmpTable[firstUnit] !== BMP_COMPLEX) {
    prevBreak = simpleUnitBreakProperty(firstUnit)
    prevIndic = 'None'
    prevExtPic = false
    cursor = start + 1
  } else {
    const cp = text.codePointAt(start)!
    prevBreak = getGraphemeBreakProperty(cp)
    prevIndic = getIndicConjunctBreak(cp)
    prevExtPic = isExtendedPictographic(cp)
    cursor = start + (cp > 0xffff ? 2 : 1)
  }

  let regionalIndicatorCount = prevBreak === 'Regional_Indicator' ? 1 : 0
  let indicConjunctState: 0 | 1 | 2 = prevIndic === 'Consonant' ? 1 : 0
  let extendedPictographicBeforeExtends =
    prevBreak !== 'Extend' ? prevExtPic : false
  let prevZwjAfterExtPic = false

  while (cursor < len) {
    const unit = text.charCodeAt(cursor)
    let curBreak: GraphemeBreakProperty
    let curIndic: IndicConjunctBreak
    let curExtPic: boolean
    let curEnd: number

    if (bmpTable[unit] !== BMP_COMPLEX) {
      curBreak = simpleUnitBreakProperty(unit)
      curIndic = 'None'
      curExtPic = false
      curEnd = cursor + 1
    } else {
      const cp = text.codePointAt(cursor)!
      curBreak = getGraphemeBreakProperty(cp)
      curIndic = getIndicConjunctBreak(cp)
      curExtPic = isExtendedPictographic(cp)
      curEnd = cursor + (cp > 0xffff ? 2 : 1)
    }

    // Evaluate UAX #29 rules GB3..GB999.
    let shouldBreak = true
    if (prevBreak === 'CR' && curBreak === 'LF') {
      // GB3
      shouldBreak = false
    } else if (isBreakControl(prevBreak) || isBreakControl(curBreak)) {
      // GB4 and GB5
      shouldBreak = true
    } else if (
      // GB6, GB7, and GB8 (Hangul syllable sequences)
      (prevBreak === 'L' &&
        (curBreak === 'L' ||
          curBreak === 'V' ||
          curBreak === 'LV' ||
          curBreak === 'LVT')) ||
      ((prevBreak === 'LV' || prevBreak === 'V') &&
        (curBreak === 'V' || curBreak === 'T')) ||
      ((prevBreak === 'LVT' || prevBreak === 'T') && curBreak === 'T')
    ) {
      shouldBreak = false
    } else if (
      // GB9, GB9a, and GB9b
      curBreak === 'Extend' ||
      curBreak === 'ZWJ' ||
      curBreak === 'SpacingMark' ||
      prevBreak === 'Prepend'
    ) {
      shouldBreak = false
    } else if (curIndic === 'Consonant' && indicConjunctState === 2) {
      // GB9c (Indic conjuncts)
      shouldBreak = false
    } else if (curExtPic && prevBreak === 'ZWJ' && prevZwjAfterExtPic) {
      // GB11 (extended pictographic ZWJ sequences)
      shouldBreak = false
    } else if (
      // GB12 and GB13 (regional-indicator pairs)
      curBreak === 'Regional_Indicator' &&
      prevBreak === 'Regional_Indicator' &&
      regionalIndicatorCount % 2 === 1
    ) {
      shouldBreak = false
    }

    if (shouldBreak) return cursor

    const curZwjAfterExtPic =
      curBreak === 'ZWJ' && extendedPictographicBeforeExtends

    regionalIndicatorCount =
      curBreak === 'Regional_Indicator' ? regionalIndicatorCount + 1 : 0

    if (curIndic === 'Consonant') {
      indicConjunctState = 1
    } else if (curIndic === 'Linker') {
      indicConjunctState = indicConjunctState === 0 ? 0 : 2
    } else if (curIndic !== 'Extend') {
      indicConjunctState = 0
    }

    if (curBreak !== 'Extend') {
      extendedPictographicBeforeExtends = curExtPic
    }

    prevBreak = curBreak
    prevZwjAfterExtPic = curZwjAfterExtPic
    cursor = curEnd
  }

  return len
}

export class GraphemeIterator implements Iterable<string> {
  readonly #text: string

  constructor(text: string) {
    this.#text = text
  }

  *ranges(): IterableIterator<GraphemeRange> {
    const text = this.#text
    const len = text.length
    if (len === 0) return

    const bmpTable = getBmpWidthTable()
    let index = 0
    while (index < len) {
      const end = nextGraphemeEnd(text, index, bmpTable)
      yield { index, end }
      index = end
    }
  }

  *segments(): IterableIterator<GraphemeSegment> {
    for (const range of this.ranges()) {
      yield {
        segment: this.#text.slice(range.index, range.end),
        index: range.index,
        end: range.end,
      }
    }
  }

  *[Symbol.iterator](): Iterator<string> {
    for (const segment of this.segments()) {
      yield segment.segment
    }
  }

  toArray(): string[] {
    return Array.from(this)
  }

  count(): number {
    let count = 0
    for (const _ of this) count++
    return count
  }

  at(index: number): string | undefined {
    if (!Number.isInteger(index) || index < 0) return undefined

    let current = 0
    for (const grapheme of this) {
      if (current === index) return grapheme
      current++
    }
    return undefined
  }
}
