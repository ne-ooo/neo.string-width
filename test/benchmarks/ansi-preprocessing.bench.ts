import { bench, describe } from 'vitest'
import { stringWidth } from '../../src/index.js'

export let result: unknown
const timing = { warmupTime: 100, time: 300 }
console.info(`Runtime: Node.js ${process.versions.node}, ${process.platform}/${process.arch}`)

describe('Width ANSI preprocessing', () => {
  const cases = [
    ['short plain', 'plain text'],
    ['short SGR', '\x1b[31mRed text\x1b[0m'],
    ['mixed Unicode', 'Hello 世界 👍 \x1b[31mRed\x1b[0m'],
    ['plain Unicode', 'Hello 世界 👍'],
    ['sparse SGR, 10k chars', `\x1b[31m${'x'.repeat(10_000)}\x1b[0m`],
    ['sparse SGR, 100k chars', `\x1b[31m${'x'.repeat(100_000)}\x1b[0m`],
    ['OSC hyperlink, 100k payload', `\x1b]8;;https://example.com/${'x'.repeat(100_000)}\x1b\\link\x1b]8;;\x1b\\`],
    ['C1 OSC, 100k payload', `\u009d0;${'x'.repeat(100_000)}\u009cend`],
  ] as const
  for (const [name, input] of cases) {
    bench(name, () => { result = stringWidth(input) }, timing)
  }
  const counted = `\x1b[31m${'x'.repeat(10_000)}\x1b[0m`
  bench('counted sparse SGR, 10k chars', () => {
    result = stringWidth(counted, { countAnsiEscapeCodes: true })
  }, timing)
})
