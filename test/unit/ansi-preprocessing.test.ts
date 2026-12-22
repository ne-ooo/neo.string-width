import { describe, expect, it } from 'vitest'
import { assertSafeAnsiInput, isPrintableAsciiOnly } from '../../src/core/constants.js'
import { stringWidth } from '../../src/index.js'

describe('ANSI preprocessing across native-scan boundaries', () => {
  it('keeps Unicode and control widths around the ASCII scan threshold', () => {
    for (const size of [126, 127, 128, 129, 1024]) {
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
  })
})
