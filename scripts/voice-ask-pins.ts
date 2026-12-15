// Pins for spelled-out words in a spoken ask (2026-12-15; lib/voice-ask
// `joinSpelledLetters`). Nate said "open the HYPE chart, H Y P E"; the
// browser heard "pipe chart h y p e" and the chart ask answered "I don't have
// a live chart for PIPE yet", with the four letters he spelled sitting unread
// in the sentence. Pure: no server, no chain, no DB. Called from
// scripts/test-api.ts, and runnable alone:
//   npx tsx scripts/voice-ask-pins.ts
import { parseChartAsk } from '../lib/charts'
import { normalizeSpokenAsk } from '../lib/voice-ask'

type Check = (name: string, ok: boolean, extra?: string) => void

export function voiceAskPins(check: Check) {
  const n = normalizeSpokenAsk
  check(
    'voice (spelled): letters in a row become the one capitalised word they spell, however the recognizer wrote them',
    n('pipe chart h y p e') === 'pipe chart HYPE' &&
      n('open the chart H. Y. P. E.') === 'open the chart HYPE' &&
      n('show me the H-Y-P-E chart') === 'show me the HYPE chart' &&
      n('show me the H.Y.P.E. chart') === 'show me the HYPE chart' &&
      n('chart for e t h, please') === 'chart for ETH, please' &&
      n('buy ten dollars of s o l') === 'buy $10 of SOL' &&
      n('B T C') === 'BTC',
    [n('pipe chart h y p e'), n('open the chart H. Y. P. E.'), n('show me the H-Y-P-E chart'), n('chart for e t h, please')].join(' | '),
  )
  check(
    'voice (spelled): one letter alone is prose and stays as heard (an article, "I", the x of a multiplier), and short dotted forms are not spellings',
    n('send a message') === 'send a message' &&
      n('can I see the eth chart') === 'can I see the eth chart' &&
      n('I want a two x long twelve dollars of HYPE') === 'I want a 2x long $12 of HYPE' &&
      n('show me the chart at 5 p.m.') === 'show me the chart at 5 p.m.' &&
      n('e.g. the eth chart') === 'e.g. the eth chart' &&
      n('Swap 1 USDC from Base to Arbitrum.') === 'Swap 1 USDC from Base to Arbitrum.',
    [n('send a message'), n('I want a two x long twelve dollars of HYPE'), n('show me the chart at 5 p.m.')].join(' | '),
  )
  const heard = parseChartAsk(n('pipe chart h y p e'))
  const spelledOnly = parseChartAsk(n('show me the chart for s o l'))
  const unknown = parseChartAsk(n('pipe chart'))
  check(
    'voice (spelled): the ask as it was heard on 2026-12-15 opens the HYPE chart; a misheard name with no spelling is still refused by name, never guessed',
    heard?.pair?.symbol === 'HYPE' && spelledOnly?.pair?.symbol === 'SOL' && unknown?.symbol === 'PIPE' && unknown.pair === null,
    `${heard?.symbol}/${heard?.pair?.symbol ?? 'no feed'} | ${spelledOnly?.symbol} | ${unknown?.symbol}/${unknown?.pair?.symbol ?? 'no feed'}`,
  )
}

// Runnable alone (the harness imports this file, so the run is argv-gated).
if (process.argv[1] && /voice-ask-pins\.ts$/.test(process.argv[1])) {
  let pass = 0
  let fail = 0
  voiceAskPins((name, ok, extra) => {
    if (ok) pass += 1
    else fail += 1
    console.log(`${ok ? '✅' : '❌'} ${name}${extra ? `\n     ${extra}` : ''}`)
  })
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
