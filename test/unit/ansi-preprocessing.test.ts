import { describe, expect, it } from 'vitest'
import {
  BMP_AMBIGUOUS,
  BMP_COMPLEX,
  BMP_NARROW,
  BMP_WIDE,
  getBmpWidthTable,
} from '../../src/core/bmp-width-table.js'
import {
  assertSafeAnsiInput,
  findFirstNonPrintableAscii,
  isPrintableAsciiOnly,
  isZeroWidth,
} from '../../src/core/constants.js'
import {
  getEastAsianWidth,
  getGraphemeBreakProperty,
  getIndicConjunctBreak,
  isEmojiPresentation,
  isExtendedPictographic,
  isSpacingMark,
} from '../../src/core/unicode-data.js'
import { DEFAULT_STRING_WIDTH_OPTIONS } from '../../src/core/width-calculator.js'
import { GraphemeIterator, splitByWidth, stringWidth } from '../../src/index.js'

describe('ANSI preprocessing across native-scan boundaries', () => {
  it('keeps Unicode and control widths around the ASCII scan threshold', () => {
    for (const size of [23, 24, 25, 126, 127, 128, 129, 1024]) {
      const plain = 'x'.repeat(size)
      expect(isPrintableAsciiOnly(plain)).toBe(true)
      expect(stringWidth(plain)).toBe(size)
      for (const suffix of ['\0', '\t', '\n', '\x7f']) {
        expect(isPrintableAsciiOnly(plain + suffix)).toBe(false)
        expect(stringWidth(plain + suffix)).toBe(size)
      }
      expect(stringWidth(`${plain}世界`)).toBe(size + 4)
      expect(stringWidth(`${plain}👍`, { emojiWidth: 1 })).toBe(size + 1)
      expect(stringWidth(`${plain}\x1b[31m界\x1b[0m`)).toBe(size + 2)
      expect(stringWidth(`${plain}\x1b[31m界\x1b[0m`, { countAnsiEscapeCodes: true }))
        .toBe(size + 11)
    }
  })

  it('accepts long control strings with every supported terminator', () => {
    for (const introducer of ['\x1b]', '\x9d', '\x1bP', '\x90', '\x1bX', '\x98', '\x1b^', '\x9e', '\x1b_', '\x9f']) {
      const osc = introducer === '\x1b]' || introducer === '\x9d'
      const terminators = osc ? ['\x07', '\x1b\\', '\x9c'] : ['\x1b\\', '\x9c']
      for (const terminator of terminators) {
        const sequence = introducer + 'x'.repeat(2048) + terminator
        expect(stringWidth(`${sequence}visible`)).toBe(7)
        expect(stringWidth(`${sequence}visible`, { countAnsiEscapeCodes: true }))
          .toBe(sequence.length + 7)
      }
      expect(stringWidth(introducer + 'x'.repeat(2048))).toBe(0)
    }
    // BEL does not terminate a DCS string.
    expect(stringWidth(`\x1bP${'x'.repeat(2048)}\x07hidden\x1b\\ok`)).toBe(2)
  })

  it('rejects cancellations anywhere in a long control-string payload', () => {
    const cancellations = ['\x18', '\x1a', '\x1b[31m']
    for (let code = 0x80; code <= 0x9f; code++) {
      if (code !== 0x9c) cancellations.push(String.fromCharCode(code))
    }
    for (const introducer of ['\x1b]', '\x9d', '\x1bP', '\x90']) {
      for (const cancellation of cancellations) {
        const input = introducer + 'x'.repeat(1024) + cancellation + 'tail'
        expect(() => stringWidth(input)).toThrow('unsafe cancellation sequence')
      }
    }
  })

  it('enforces local and aggregate CSI budgets with sparse plain spans', () => {
    const gap = 'x'.repeat(128)
    expect(() => assertSafeAnsiInput((gap + '\x1b[0m').repeat(128))).not.toThrow()
    expect(() => assertSafeAnsiInput((gap + '\x9b0m').repeat(129))).toThrow('too many ANSI sequence introducers')
    expect(() => assertSafeAnsiInput(`${gap}\x1b[${'1'.repeat(4096)}m`)).not.toThrow()
    expect(() => assertSafeAnsiInput(`${gap}\x1b[${'1'.repeat(4097)}m`)).toThrow('ANSI CSI parameters exceed the safe limit')
    expect(() => assertSafeAnsiInput((gap + `\x1b[${'1'.repeat(4096)}m`).repeat(17)))
      .toThrow('ANSI CSI parameters exceed the safe limit')
    expect(() => assertSafeAnsiInput((gap + `\x9b${';'.repeat(256)}m`).repeat(17)))
      .toThrow('ANSI CSI parameters exceed the safe limit')
  })

  it('does not skip introducers following incomplete CSI parameters', () => {
    const input = `${'x'.repeat(128)}\x1b[12${'\x1b[0m'.repeat(128)}`
    expect(() => stringWidth(input)).toThrow('too many ANSI sequence introducers')
  })

  it('releases native match subjects after successful and failed validation', () => {
    const prefix = 'x'.repeat(10_000)
    assertSafeAnsiInput(`${prefix}\x1b[0m`)
    const successSubject = RegExp.input
    expect(successSubject.length).toBeLessThan(2)
    try {
      assertSafeAnsiInput(`${prefix}\x1b]title\x18`)
    } catch {
      // Capture immediately, before the assertion library uses its own regexes.
      const failureSubject = RegExp.input
      expect(failureSubject.length).toBeLessThan(2)
    }
    expect(stringWidth(`${prefix}\x1b[31mend\x1b[0m`)).toBe(prefix.length + 3)
    expect(RegExp.input).toBe('')
    expect(isPrintableAsciiOnly('a'.repeat(40))).toBe(true)
    expect(RegExp.input).toBe('')

    // Dependency strip()/parse() fallback on non-ASCII ANSI text must also clear RegExp.input.
    const unicodeAnsi = `${'界'.repeat(128)}\u009c`
    expect(stringWidth(unicodeAnsi)).toBe(256)
    expect(RegExp.input).toBe('')
    expect(stringWidth(unicodeAnsi, { countAnsiEscapeCodes: true })).toBe(257)
    expect(RegExp.input).toBe('')
    expect(stringWidth('界\x1b[31mx\x1b[0m', { countAnsiEscapeCodes: true })).toBe(12)
    expect(RegExp.input).toBe('')

    // Thrown errors inside measureSafeAnsiPrintableAscii on >=128 inputs must clear RegExp.input.
    let threw = false
    try {
      stringWidth(`\x1b]0;${'a'.repeat(200)}\x18`)
    } catch {
      threw = true
      expect(RegExp.input).toBe('')
    }
    expect(threw).toBe(true)
  })

  it('keeps single-pass ANSI width identical across all sequence types and fallbacks', () => {
    const cases: readonly [string, number, number][] = [
      ['\x1b[31mRed\x1b[0m \x1b[32mGreen\x1b[0m', 9, 27],
      ['\u009b31mRed\u009b0m', 3, 10],
      ['\x1b[1 qCursor', 6, 11],
      ['\u009b1 qCursor', 6, 10],
      ['\x1b[ 1mWeird', 7, 10],
      ['\u009b 1mWeird', 7, 9],
      ['\x1b7Save\x1b8Rest\x1b(BGo\u009c!', 11, 19],
      ['\x1b', 0, 1],
      ['\x1b(', 0, 2],
      ['\x1b[12', 0, 4],
      ['\u009b12', 0, 3],
      ['\x1b\x1b[31mOk', 2, 8],
      ['\x1b(\x01Ok', 2, 4],
      ['a'.repeat(40) + '\x1b[31mHi\x1b[0m', 42, 51],
      ['a'.repeat(40) + '界\x1b[31mHi\x1b[0m', 44, 53],
      ['a'.repeat(140) + '界\x1b[31mHi\x1b[0m', 144, 153],
      ['\x1b[31m' + 'a'.repeat(40) + '\x1b[0m' + 'b'.repeat(40), 80, 89],
      ['\x1b[31m' + 'a'.repeat(140) + '界\x1b[0m', 142, 151],
      ['\u009b' + '1;'.repeat(10) + 'mHi', 2, 24],
    ]

    for (const [input, expected, expectedCounted] of cases) {
      expect(stringWidth(input)).toBe(expected)
      expect(stringWidth(input, { countAnsiEscapeCodes: true })).toBe(
        expectedCounted
      )
      expect(stringWidth(input, { normalize: true })).toBe(expected)
    }

    // Over-budget 7-bit and C1 CSI + trailing unsafe ANSI after non-ASCII must still throw
    expect(() => stringWidth(`\x1b[${'1'.repeat(4097)}m`)).toThrow(
      'ANSI CSI parameters exceed the safe limit'
    )
    expect(() => stringWidth(`\u009b${'1'.repeat(4097)}m`)).toThrow(
      'ANSI CSI parameters exceed the safe limit'
    )
    expect(() => stringWidth(`\x1b[31m${'a'.repeat(20)}界\x1b]0;bad\x18`)).toThrow(
      'unsafe cancellation sequence'
    )
    expect(() => stringWidth(`界${'a'.repeat(40)}\x1b]0;bad\x18`)).toThrow(
      'unsafe cancellation sequence'
    )

    // JS compatibility for null options, Symbol inputs, frozen defaults, and CR+LF (GB3)
    expect(stringWidth('abc', null as unknown as undefined)).toBe(3)
    expect(splitByWidth('abcdef', 3, null as unknown as undefined)).toEqual([
      'abc',
      'def',
    ])
    expect(isZeroWidth(Symbol() as unknown as number)).toBe(false)
    expect(Object.isFrozen(DEFAULT_STRING_WIDTH_OPTIONS)).toBe(true)
    expect(new GraphemeIterator('a\r\nb').toArray()).toEqual(['a', '\r\n', 'b'])
    expect(new GraphemeIterator('\u1100\uac00\u1100\uac01').toArray()).toEqual([
      '\u1100\uac00',
      '\u1100\uac01',
    ])
    expect(new GraphemeIterator('\u094d\u0915').toArray()).toEqual([
      '\u094d',
      '\u0915',
    ])

    // Direct coverage of findFirstNonPrintableAscii across threshold and all-ASCII inputs
    expect(findFirstNonPrintableAscii('plain')).toBe(-1)
    expect(findFirstNonPrintableAscii('ab\nc')).toBe(2)
    expect(findFirstNonPrintableAscii('a'.repeat(160))).toBe(-1)
    expect(findFirstNonPrintableAscii(`${'a'.repeat(160)}界`)).toBe(160)
  })

  it('matches Unicode 16 tables in both directions for all 65,536 BMP code points', () => {
    const table = getBmpWidthTable()
    expect(table.length).toBe(65_536)

    let mismatches = 0
    let nonComplexCount = 0
    for (let cp = 0; cp <= 0xffff; cp++) {
      const cls = table[cp]!
      const gb = getGraphemeBreakProperty(cp)
      const eaw = getEastAsianWidth(cp)
      const shouldBeSimple =
        (cp < 0xd800 || cp > 0xdfff) &&
        !isZeroWidth(cp) &&
        !isSpacingMark(cp) &&
        !isEmojiPresentation(cp) &&
        !isExtendedPictographic(cp) &&
        getIndicConjunctBreak(cp) === 'None' &&
        (gb === 'Other' || gb === 'LV' || gb === 'LVT')

      if (!shouldBeSimple) {
        if (cls !== BMP_COMPLEX) mismatches++
        continue
      }

      nonComplexCount++
      const expectedCls =
        eaw === 'W' || eaw === 'F'
          ? BMP_WIDE
          : eaw === 'A'
            ? BMP_AMBIGUOUS
            : BMP_NARROW
      if (cls !== expectedCls) mismatches++
    }
    expect(mismatches).toBe(0)
    expect(nonComplexCount).toBeGreaterThan(50_000)
  })
})
