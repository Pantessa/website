// scripts/core-actions-wrap-pins.ts — pins for the wrap/unwrap core action
// (lib/core-actions/wrap.ts) and the unwrap builder + guard (lib/weth-wrap.ts).
//   npx tsx scripts/core-actions-wrap-pins.ts
// Pure: no server, no database, no network. Every sentence in the README's
// "### wrap" section, every MUST NOT, every guard refusal, every chip round-trip.
import { decodeFunctionData, parseEther } from 'viem'
import { APP_CHAINS, chainById } from '../lib/chains'
import {
  amountWords,
  assembleWrap,
  normalizeNumber,
  parseWrapAsk,
  planWrapAmount,
  usdToWeiDown,
  wrapBuildPath,
  wrapChains,
  wrapLayer,
  wrapSentence,
  type WrapAsk,
  type WrapParse,
  type WrapProblem,
} from '../lib/core-actions/wrap'
import type { CoreTurnCtx } from '../lib/core-actions/types'
import { TRANSFER_POLICY_HOST } from '../lib/transfer-exec'
import {
  buildWethUnwrapTx,
  buildWethWrapTx,
  guardWethUnwrap,
  guardWethWrap,
  WETH_DEPOSIT_SELECTOR,
  WETH_WITHDRAW_SELECTOR,
  wrapGasReserveWei,
} from '../lib/weth-wrap'
import { quotedSentences, refusalNextSteps } from '../lib/refusal-next-step'
import { buildsNatively, simulateLadder } from './ask-ladder'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, extra?: unknown): void {
  if (ok) pass++
  else {
    fail++
    console.log(`  ✗ ${name}${extra !== undefined ? `  ${typeof extra === 'string' ? extra : JSON.stringify(extra, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v))}` : ''}`)
  }
}

const isAsk = (p: WrapParse | null): p is WrapAsk => !!p && !('problem' in p)
const isProblem = (p: WrapParse | null): p is WrapProblem => !!p && 'problem' in p

const BASE = 8453
const ETH = 1
const ARB = 42161
const OP = 10
const RH = 4663
const ARC = 5042

// ── 1. Sentences that build (parse → op, amount, chain; ladder → core-wrap) ──
type Want = { op: 'wrap' | 'unwrap'; amount: WrapAsk['amount']; chainId: number }
const ex = (human: string) => ({ kind: 'exact' as const, human })
const BUILDS: [string, Want][] = [
  // the README's own sentences
  ['wrap 0.01 ETH on base', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['unwrap 0.01 WETH', { op: 'unwrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH into WETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH to WETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH as WETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH into WETH on arbitrum', { op: 'wrap', amount: ex('0.01'), chainId: ARB }],
  ['unwrap 0.01 WETH to ETH', { op: 'unwrap', amount: ex('0.01'), chainId: BASE }],
  ['unwrap 0.01 WETH into ETH on optimism', { op: 'unwrap', amount: ex('0.01'), chainId: OP }],
  ['unwrap 0.01 WETH back to ETH', { op: 'unwrap', amount: ex('0.01'), chainId: BASE }],
  ['Wrap 0.05 ETH on Base', { op: 'wrap', amount: ex('0.05'), chainId: BASE }],
  ['Unwrap 0.05 WETH on Base', { op: 'unwrap', amount: ex('0.05'), chainId: BASE }],
  // swap-shaped spellings: an ETH<->WETH pair is never a swap
  ['swap 0.01 ETH to WETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['Swap 0.01 ETH for WETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }], // the intent net's chip
  ['convert 0.01 ETH to WETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['turn 0.01 ETH into WETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['trade 0.01 ETH for WETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['exchange 0.01 ETH for WETH on ethereum', { op: 'wrap', amount: ex('0.01'), chainId: ETH }],
  ['swap 0.01 ETH → WETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['swap 0.01 ETH for WETH on uniswap', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['swap 0.01 WETH to ETH', { op: 'unwrap', amount: ex('0.01'), chainId: BASE }],
  ['convert 0.01 WETH to ETH on base', { op: 'unwrap', amount: ex('0.01'), chainId: BASE }],
  ['trade 0.01 WETH for ETH', { op: 'unwrap', amount: ex('0.01'), chainId: BASE }],
  ['change 0.01 WETH back into ETH', { op: 'unwrap', amount: ex('0.01'), chainId: BASE }],
  // number forms
  ['wrap .5 ETH', { op: 'wrap', amount: ex('0.5'), chainId: BASE }],
  ['wrap 1,000 ETH', { op: 'wrap', amount: ex('1000'), chainId: BASE }],
  ['wrap 1,000.50 ETH', { op: 'wrap', amount: ex('1000.5'), chainId: BASE }],
  ['wrap 2.5k ETH', { op: 'wrap', amount: ex('2500'), chainId: BASE }],
  ['wrap 0.01eth', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  // dollars, sized at build time
  ['wrap $5 of ETH', { op: 'wrap', amount: { kind: 'usd', usd: 5 }, chainId: BASE }],
  ['wrap $5 worth of ETH on base', { op: 'wrap', amount: { kind: 'usd', usd: 5 }, chainId: BASE }],
  ['wrap $2.50 in ETH', { op: 'wrap', amount: { kind: 'usd', usd: 2.5 }, chainId: BASE }],
  ['wrap 2.50 dollars of ETH', { op: 'wrap', amount: { kind: 'usd', usd: 2.5 }, chainId: BASE }],
  ['swap $2.50 worth of ETH for WETH', { op: 'wrap', amount: { kind: 'usd', usd: 2.5 }, chainId: BASE }],
  ['unwrap $10 of WETH on arbitrum', { op: 'unwrap', amount: { kind: 'usd', usd: 10 }, chainId: ARB }],
  // all / max / fractions
  ['wrap all my ETH', { op: 'wrap', amount: { kind: 'all' }, chainId: BASE }],
  ['wrap max ETH', { op: 'wrap', amount: { kind: 'all' }, chainId: BASE }],
  ['wrap my entire ETH balance', { op: 'wrap', amount: { kind: 'all' }, chainId: BASE }],
  ['unwrap all my WETH', { op: 'unwrap', amount: { kind: 'all' }, chainId: BASE }],
  ['unwrap all of my WETH on optimism', { op: 'unwrap', amount: { kind: 'all' }, chainId: OP }],
  ['wrap half my ETH', { op: 'wrap', amount: { kind: 'fraction', bps: 5000 }, chainId: BASE }],
  ['wrap half of my ETH on arbitrum', { op: 'wrap', amount: { kind: 'fraction', bps: 5000 }, chainId: ARB }],
  ['wrap 50% of my ETH', { op: 'wrap', amount: { kind: 'fraction', bps: 5000 }, chainId: BASE }],
  ['unwrap 25% of my WETH', { op: 'unwrap', amount: { kind: 'fraction', bps: 2500 }, chainId: BASE }],
  ['unwrap a quarter of my WETH', { op: 'unwrap', amount: { kind: 'fraction', bps: 2500 }, chainId: BASE }],
  ['wrap 100% of my ETH', { op: 'wrap', amount: { kind: 'all' }, chainId: BASE }],
  // chain forms
  ['wrap 0.01 ETH on Base network', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH on base chain', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH on Base mainnet', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH on the base network', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH via base', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH using base', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH on arbitrum one', { op: 'wrap', amount: ex('0.01'), chainId: ARB }],
  ['wrap 0.01 ETH on op mainnet', { op: 'wrap', amount: ex('0.01'), chainId: OP }],
  ['wrap 0.01 ETH on mainnet', { op: 'wrap', amount: ex('0.01'), chainId: ETH }],
  ['wrap 0.01 ETH on eth mainnet', { op: 'wrap', amount: ex('0.01'), chainId: ETH }],
  ['wrap 0.01 ETH on ethereum', { op: 'wrap', amount: ex('0.01'), chainId: ETH }],
  ['wrap 0.01 ETH on robinhood', { op: 'wrap', amount: ex('0.01'), chainId: RH }],
  ['unwrap 0.01 WETH on robinhood chain', { op: 'unwrap', amount: ex('0.01'), chainId: RH }],
  ['wrap 0.01 ETH on arbitrm', { op: 'wrap', amount: ex('0.01'), chainId: ARB }], // typo, lexicon
  ['convert 0.01 ETH on base into WETH', { op: 'wrap', amount: ex('0.01'), chainId: BASE }], // chain mid-sentence
  // politeness
  ['please wrap 0.01 ETH on base', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
  ['can you unwrap 0.01 WETH on base?', { op: 'unwrap', amount: ex('0.01'), chainId: BASE }],
  ['wrap 0.01 ETH on base please', { op: 'wrap', amount: ex('0.01'), chainId: BASE }],
]
for (const [s, want] of BUILDS) {
  const p = parseWrapAsk(s)
  check(`builds: "${s}" parses`, isAsk(p) && p.op === want.op && p.chainId === want.chainId && JSON.stringify(p.amount) === JSON.stringify(want.amount), p)
  check(`builds: "${s}" claimed`, wrapLayer.claims(s, { selectedChainId: null }))
  const gate = simulateLadder(s).gate
  check(`builds: "${s}" reaches the core-wrap gate`, gate === 'core-wrap', gate)
}

// ── 2. MUST NOT claim ───────────────────────────────────────────────────────
const NOT = [
  'swap 5 USDC to ETH',
  'swap ETH to USDC',
  'wrap my head around ETH',
  'what is WETH',
  'supply 0.01 ETH to aave',
  'swap 0.01 stETH to wstETH',
  'swap 5 USDC to WETH',
  'swap 0.01 WETH to USDC',
  'buy WETH',
  'buy $5 of ETH',
  'what does wrapping ETH do',
  'how do I unwrap WETH?',
  'is WETH the same as ETH',
  'send 0.01 WETH on base to 0x49c2b1c2d1b3e1c4e5f6a7b8c9d0e1f2a3b4c5d6',
  'swap 0.01 ETH on base to WETH on arbitrum', // two chains: a cross-chain move
  'bridge 0.01 WETH from base to arbitrum',
  'swap 0.01 ETH to WETH then supply it to aave',
  'swap 0.01 ETH to ETH',
  'wrap a gift',
  'stake 0.01 ETH with lido',
]
for (const s of NOT) {
  check(`must not: "${s}" not parsed`, parseWrapAsk(s) === null, parseWrapAsk(s))
  check(`must not: "${s}" not claimed`, !wrapLayer.claims(s, { selectedChainId: null }))
  const gate = simulateLadder(s).gate
  check(`must not: "${s}" not at core-wrap`, gate !== 'core-wrap', gate)
}
// The Aave layer keeps its own wrap step: an ETH supply never reaches here.
check('aave ETH supply stays the Aave gate', simulateLadder('supply 0.01 ETH to aave').gate === 'aave-supply', simulateLadder('supply 0.01 ETH to aave').gate)

// ── 3. Named problems: each claimed; chips (when any) round-trip ────────────
// `chips`: the number of chips expected (0 = the reply asks, nothing to tap:
// any chip would carry an amount the user never typed).
const N_CHAINS = wrapChains().length
const PROBLEMS: [string, RegExp, 'wrap' | 'unwrap', number][] = [
  ['wrap 0.01 ETH on arc', /Arc has no ETH to wrap: its gas token is USDC/, 'wrap', N_CHAINS],
  ['unwrap 0.01 WETH on arc', /Arc has no ETH/, 'unwrap', N_CHAINS],
  ['wrap 0.01 ETH on polygon', /doesn't wrap on Polygon/, 'wrap', N_CHAINS],
  ['wrap 0.01 ETH on solana', /doesn't wrap on Solana/, 'wrap', N_CHAINS],
  ['wrap 0.01 ETH on zorbix', /don't know “zorbix” as a chain/, 'wrap', N_CHAINS],
  // S7: no amount + a chain problem → ask for the amount, no chain chips
  ['wrap ETH on polygon', /doesn't wrap on Polygon\. Wrapping works on .+\. Say how much ETH to wrap and on which of those chains\./, 'wrap', 0],
  ['wrap ETH on arc', /Arc has no ETH .+ Say how much ETH to wrap/, 'wrap', 0],
  ['unwrap WETH on zorbix', /Say how much WETH to unwrap/, 'unwrap', 0],
  ['wrap ETH', /How much ETH should I wrap into WETH on Base\?/, 'wrap', 2],
  ['wrap my ETH', /How much ETH/, 'wrap', 2],
  ['unwrap WETH', /How much WETH should I unwrap into ETH on Base\?/, 'unwrap', 2],
  ['swap ETH for WETH', /How much ETH/, 'wrap', 2],
  ['convert my WETH to ETH', /How much WETH/, 'unwrap', 2],
  ['wrap 0.01 WETH', /WETH is already wrapped/, 'unwrap', 1],
  ['unwrap 0.01 ETH', /ETH is already unwrapped/, 'wrap', 1],
  ['wrap 0 ETH', /zero/, 'wrap', 0],
  ['wrap $0 of ETH', /zero/, 'wrap', 0],
  ['wrap 150% of my ETH', /at most 100%/, 'wrap', 0],
  ['wrap 0.0000000000000000001 ETH', /more decimal places than ETH supports/, 'wrap', 0],
  // M1: a comma that is not a strict thousands group never becomes a number
  ['wrap 0,005 ETH on base', /can't tell what 0,005 means.+dot \(0\.005\).+\(1,000\)\. Nothing was built\./, 'wrap', 0],
  ['wrap 0,500 ETH on base', /can't tell what 0,500 means/, 'wrap', 0],
  ['wrap 1,5 ETH', /can't tell what 1,5 means/, 'wrap', 0],
  ['unwrap 0,005 WETH on base', /can't tell what 0,005 means/, 'unwrap', 0],
  ['swap 0,005 ETH for WETH', /can't tell what 0,005 means/, 'wrap', 0],
  ['wrap $0,50 of ETH', /can't tell what 0,50 means/, 'wrap', 0],
  ['wrap 1,000,5 ETH', /can't tell what 1,000,5 means/, 'wrap', 0],
  ['wrap 01,000 ETH', /can't tell what 01,000 means/, 'wrap', 0],
  ['wrap 1,00 ETH', /can't tell what 1,00 means/, 'wrap', 0],
  ['wrap 0,005 ETH on polygon', /can't tell what 0,005 means/, 'wrap', 0], // the amount is named before the chain
]
for (const [s, re, op, nChips] of PROBLEMS) {
  const p = parseWrapAsk(s)
  check(`problem: "${s}" named`, isProblem(p) && re.test(p.problem) && p.op === op, p)
  check(`problem: "${s}" claimed`, wrapLayer.claims(s, { selectedChainId: null }))
  check(`problem: "${s}" carries ${nChips} chips`, isProblem(p) && (p.chips?.length ?? 0) === nChips, isProblem(p) ? p.chips : p)
  for (const chip of (isProblem(p) && p.chips) || []) {
    const back = parseWrapAsk(chip.resume)
    check(`chip = contract: "${chip.resume}" (from "${s}") builds`, isAsk(back), back)
    check(`chip = contract: "${chip.resume}" reaches core-wrap`, simulateLadder(chip.resume).gate === 'core-wrap')
    check(`S7: chip label is the whole sentence it sends ("${chip.label}")`, chip.label === chip.resume)
  }
  check(`problem: "${s}" copy has no em dash`, isProblem(p) && !p.problem.includes('—'))
  // S2: the route turns every QUOTED sentence the ladder builds into a live
  // chip. No wrap problem may quote one; the only chip it may earn is the
  // user's own sentence (a transient retry).
  if (isProblem(p)) {
    const next = refusalNextSteps(s, `🔁 ${p.problem}`, buildsNatively)
    check(`S2: "${s}" quotes no buildable sentence`, quotedSentences(p.problem).every((q) => !buildsNatively(q)), quotedSentences(p.problem))
    check(`S2: "${s}" earns no invented chip`, next.every((o) => o.resume === s), next)
  }
}
// M1: the strict thousands form still builds, canonically.
for (const [s, human] of [['wrap 1,000 ETH', '1000'], ['wrap 12,345.5 ETH', '12345.5'], ['wrap 1,000,000 ETH', '1000000'], ['wrap $1,000 of ETH', null]] as const) {
  const p = parseWrapAsk(s)
  check(`M1: "${s}" builds as a thousands number`, isAsk(p) && (human === null ? p.amount.kind === 'usd' && p.amount.usd === 1000 : p.amount.kind === 'exact' && p.amount.human === human), p)
}
check('M1: normalizeNumber refuses every non-strict comma', ['0,005', '0,500', '1,5', '1,00', '01,000', '1,000,5', '1,0000'].every((n) => normalizeNumber(n) === null))
check('M1: no comma sentence reads as a WrapAsk', ['wrap 0,005 ETH', 'wrap 0,005 ETH on base', 'unwrap 0,5 WETH', 'convert 0,01 ETH to WETH'].every((s) => !isAsk(parseWrapAsk(s))))
// Arc chips never offer Arc again; polygon chips offer every ETH chain.
{
  const arc = parseWrapAsk('wrap 0.01 ETH on arc')
  check('arc chips exclude Arc', isProblem(arc) && !!arc.chips && arc.chips.every((c) => !/arc/i.test(c.resume)) && arc.chips.length === wrapChains().length)
  check('arc chips keep the amount', isProblem(arc) && !!arc.chips && arc.chips.every((c) => /^Wrap 0\.01 ETH on /.test(c.resume)), isProblem(arc) ? arc.chips : null)
}

// ── 4. Chain resolution: named, else the picker, else Base ──────────────────
{
  const picked = parseWrapAsk('wrap 0.01 ETH', { selectedChainId: ARB })
  check('picker: unnamed chain follows the picker', isAsk(picked) && picked.chainId === ARB && !picked.chainNamed, picked)
  const named = parseWrapAsk('wrap 0.01 ETH on optimism', { selectedChainId: ARB })
  check('picker: a named chain beats the picker', isAsk(named) && named.chainId === OP && named.chainNamed, named)
  const def = parseWrapAsk('wrap 0.01 ETH', { selectedChainId: null })
  check('picker: none set → Base', isAsk(def) && def.chainId === BASE)
  const arcPick = parseWrapAsk('wrap 0.01 ETH', { selectedChainId: ARC })
  check('picker: Arc picked → named refusal with chips', isProblem(arcPick) && /Arc has no ETH/.test(arcPick.problem) && (arcPick.chips?.length ?? 0) > 0, arcPick)
  check('wrapChains = every registry chain with ETH gas', wrapChains().map((c) => c.id).sort().join(',') === APP_CHAINS.filter((c) => c.nativeSymbol === 'ETH').map((c) => c.id).sort().join(',') && !wrapChains().some((c) => c.id === ARC))
}

// ── 5. Canonical sentences round-trip (what chips and Try again resume) ─────
for (const c of wrapChains()) {
  for (const amount of [ex('0.01'), { kind: 'usd' as const, usd: 5 }, { kind: 'usd' as const, usd: 2.5 }, { kind: 'all' as const }, { kind: 'fraction' as const, bps: 5000 }, { kind: 'fraction' as const, bps: 2500 }]) {
    for (const op of ['wrap', 'unwrap'] as const) {
      const s = wrapSentence(op, amount, c.name)
      const back = parseWrapAsk(s)
      check(`round-trip: "${s}"`, isAsk(back) && back.op === op && back.chainId === c.id && JSON.stringify(back.amount) === JSON.stringify(amount), back)
    }
  }
}
check('amountWords: half', amountWords({ kind: 'fraction', bps: 5000 }, 'ETH') === 'half my ETH')
check('normalizeNumber forms', normalizeNumber('.5') === '0.5' && normalizeNumber('1,000.50') === '1000.5' && normalizeNumber('2.5k') === '2500' && normalizeNumber('0010') === '10' && normalizeNumber('abc') === null)

// ── 6. The plan: amounts against live balances (pure) ───────────────────────
{
  const R = wrapGasReserveWei(BASE)
  const plan = (op: 'wrap' | 'unwrap', amount: WrapAsk['amount'], eth: string, weth: string, usd?: number) =>
    planWrapAmount({ op, amount, chainId: BASE, chainName: 'Base', ethWei: parseEther(eth), wethWei: parseEther(weth), usdPerEth: usd ? { usd, via: 'test pool' } : null })
  const exact = plan('wrap', ex('0.01'), '0.02', '0')
  check('plan: exact wrap', exact.ok && exact.wei === parseEther('0.01'))
  const short = plan('wrap', ex('0.01'), '0.0101', '0')
  check('plan: a wrap keeps the gas reserve (short → problem stating the balance)', !short.ok && /holds 0\.0101 ETH on Base/.test(short.problem) && /keeping ~0\.0002 ETH back for gas/.test(short.problem), short)
  const allW = plan('wrap', { kind: 'all' }, '0.01', '0')
  check('plan: all-wrap = balance minus the reserve', allW.ok && allW.wei === parseEther('0.01') - R, allW)
  const allTiny = plan('wrap', { kind: 'all' }, '0.0001', '0')
  check('plan: all-wrap under the reserve → problem', !allTiny.ok && /doesn't clear/.test(allTiny.problem))
  const half = plan('wrap', { kind: 'fraction', bps: 5000 }, '0.0102', '0')
  check('plan: half-wrap of balance minus reserve', half.ok && half.wei === parseEther('0.005'), half)
  const allU = plan('unwrap', { kind: 'all' }, '0', '0.0123')
  check('plan: all-unwrap = the full WETH balance', allU.ok && allU.wei === parseEther('0.0123'))
  const noWeth = plan('unwrap', { kind: 'all' }, '1', '0')
  check('plan: all-unwrap with no WETH → problem', !noWeth.ok && /no WETH/.test(noWeth.problem))
  const shortU = plan('unwrap', ex('1'), '1', '0.5')
  check('plan: short unwrap → problem stating the WETH balance', !shortU.ok && /holds 0\.5 WETH on Base, less than the 1 WETH asked/.test(shortU.problem), shortU)
  const qU = plan('unwrap', { kind: 'fraction', bps: 2500 }, '0', '1')
  check('plan: quarter unwrap', qU.ok && qU.wei === parseEther('0.25'))
  const usd = plan('wrap', { kind: 'usd', usd: 5 }, '1', '0', 3000)
  check('plan: $5 at $3000 rounds DOWN to 0.00166666 ETH', usd.ok && usd.wei === parseEther('0.00166666') && !!usd.detail && /\$5 at \$3,000 per ETH \(test pool\), rounded down/.test(usd.detail), usd)
  check('usdToWeiDown: $1 at $3 → 0.33333333 ETH (down, 8 dp)', usdToWeiDown(1, 3) === parseEther('0.33333333'))
  check('usdToWeiDown: $2 at $3 → 0.66666666 ETH (never rounds up)', usdToWeiDown(2, 3) === parseEther('0.66666666'))
  check('usdToWeiDown: zero / bad price → 0', usdToWeiDown(0, 3000) === BigInt(0) && usdToWeiDown(5, 0) === BigInt(0) && usdToWeiDown(5, NaN) === BigInt(0))
  const usdU = plan('unwrap', { kind: 'usd', usd: 5 }, '0', '1', 3000)
  check('plan: $5 unwrap sized from the same rate', usdU.ok && usdU.wei === parseEther('0.00166666'), usdU)
  const noPrice = plan('wrap', { kind: 'usd', usd: 5 }, '1', '0')
  check('plan: no live price → named problem asking for a token amount', !noPrice.ok && /couldn't read a live ETH price/.test(noPrice.problem) && /Say the amount in ETH instead of dollars/.test(noPrice.problem), noPrice)
  for (const r of [short, allTiny, noWeth, shortU, noPrice]) {
    check('plan: problem copy has no em dash', !r.ok && !r.problem.includes('—'))
    // S2: build-time problems carry no clarify, so the route reads their quotes.
    const ask = 'wrap $5 of ETH on base'
    const next = !r.ok ? refusalNextSteps(ask, `🔁 ${r.problem}`, buildsNatively) : []
    check(`S2: plan problem earns no invented chip (${!r.ok ? r.problem.slice(0, 40) : ''})`, !r.ok && quotedSentences(r.problem).length === 0 && next.every((o) => o.resume === ask), next)
  }
}

// ── 7. The unwrap builder and its independent guard (lib/weth-wrap) ────────
for (const c of wrapChains()) {
  const wei = parseEther('0.0123')
  const u = buildWethUnwrapTx(c.id, wei)
  check(`unwrap builder: ${c.name} → registry WETH, value 0`, !!u && u.to === c.wrappedNative && u.value === '0' && u.chainId === c.id)
  const dec = u ? decodeFunctionData({ abi: [{ type: 'function', name: 'withdraw', stateMutability: 'nonpayable', inputs: [{ name: 'wad', type: 'uint256' }], outputs: [] }] as const, data: u.data }) : null
  check(`unwrap builder: ${c.name} calldata = withdraw(wei)`, !!dec && dec.args[0] === wei && u!.data.slice(0, 10) === WETH_WITHDRAW_SELECTOR)
  check(`unwrap guard: ${c.name} passes the honest build`, !!u && guardWethUnwrap(u, { chainId: c.id, unwrapWei: wei }).ok)
  const w = buildWethWrapTx(c.id, wei)
  check(`wrap guard: ${c.name} passes the honest build`, !!w && w.data === WETH_DEPOSIT_SELECTOR && guardWethWrap(w, { chainId: c.id, wrapWei: wei }).ok)
}
{
  const wei = parseEther('0.01')
  const good = buildWethUnwrapTx(BASE, wei)!
  const g = (tx: Record<string, unknown>, expect = { chainId: BASE, unwrapWei: wei }) => guardWethUnwrap(tx, expect)
  const refuses = (name: string, tx: Record<string, unknown>, re: RegExp, expect?: { chainId: number; unwrapWei: bigint }) => {
    const r = g(tx, expect)
    check(`unwrap guard refuses: ${name}`, !r.ok && r.reasons.some((x) => re.test(x)), r)
  }
  refuses('wrong target', { ...good, to: '0x000000000000000000000000000000000000dEaD' }, /addressed to/)
  refuses('another chain\'s WETH', { ...good, to: chainById(ETH)!.wrappedNative }, /addressed to/)
  refuses('wrong chain id', { ...good, chainId: ETH }, /targets chain 1/)
  refuses('ETH attached', { ...good, value: '1' }, /must carry none/)
  refuses('unreadable value', { ...good, value: 'lots' }, /unreadable value/)
  refuses('a different amount', { ...good, data: buildWethUnwrapTx(BASE, wei + BigInt(1))!.data }, /withdraws 10000000000000001 wei/)
  refuses('trailing bytes', { ...good, data: `${good.data}00` }, /not exactly WETH withdraw/)
  refuses('another selector (transfer)', { ...good, data: `0xa9059cbb${good.data.slice(10)}` }, /not exactly WETH withdraw/)
  refuses('the deposit selector', { ...good, data: WETH_DEPOSIT_SELECTOR }, /not exactly WETH withdraw/)
  refuses('no calldata', { ...good, data: undefined }, /not exactly WETH withdraw/)
  refuses('zero planned', { ...good, data: buildWethUnwrapTx(BASE, BigInt(1))!.data.replace(/1$/, '0') }, /not above zero/, { chainId: BASE, unwrapWei: BigInt(0) })
  const arc = guardWethUnwrap(good, { chainId: ARC, unwrapWei: wei })
  check('unwrap guard refuses: Arc (no WETH to unwrap)', !arc.ok && /no WETH to unwrap/.test(arc.reasons[0]))
  check('unwrap builder: null on Arc', buildWethUnwrapTx(ARC, wei) === null)
  check('unwrap builder: null for zero', buildWethUnwrapTx(BASE, BigInt(0)) === null)
  check('unwrap builder: null off-registry', buildWethUnwrapTx(137, wei) === null)
  check('unwrap calldata is pure ASCII hex', /^0x[0-9a-f]+$/.test(good.data))
  // the existing wrap guard still refuses a tampered wrap
  const w = buildWethWrapTx(BASE, wei)!
  check('wrap guard refuses a different value', !guardWethWrap({ ...w, value: '2' }, { chainId: BASE, wrapWei: wei }).ok)
  check('wrap guard refuses withdraw calldata', !guardWethWrap({ ...w, data: good.data }, { chainId: BASE, wrapWei: wei }).ok)
}

// ── 8. assembleWrap: the turn's artifact, the guard and the kill switch ─────
{
  const wei = parseEther('0.01')
  const base = { chainId: BASE, chainName: 'Base', wei, ethWei: parseEther('0.05'), wethWei: parseEther('0.02'), detail: null }
  const okPolicy = { check: { id: 'policy', level: 'warn' as const, ok: true, note: 'No spend policy on this wallet.' }, violation: null, host: TRANSFER_POLICY_HOST }
  const w = assembleWrap({ op: 'wrap', ...base, policy: okPolicy })
  check('assemble: wrap builds deposit() with value, action "wrap"', !('problem' in w) && !w.blocked && w.tx.data === WETH_DEPOSIT_SELECTOR && w.tx.value === wei.toString() && w.tx.action === 'wrap' && w.tx.to === chainById(BASE)!.wrappedNative, w)
  check('assemble: wrap books nothing (valueUsd null)', !('problem' in w) && w.guardrails.valueUsd === null)
  check('assemble: wrap summary', !('problem' in w) && w.summary === 'Wrap 0.01 ETH into WETH on Base.')
  // The summary and the guard note print the EXACT resolved amount (review note: summary truncated to 6 dp).
  {
    const odd = parseEther('0.012345678912345678')
    for (const op of ['wrap', 'unwrap'] as const) {
      const b = assembleWrap({ op, ...base, wei: odd, policy: okPolicy })
      const tok = op === 'wrap' ? 'ETH' : 'WETH'
      check(`assemble: ${op} summary shows the exact amount`, !('problem' in b) && b.summary.includes(`0.012345678912345678 ${tok}`), !('problem' in b) ? b.summary : b)
      check(`assemble: ${op} guard note shows the same exact amount`, !('problem' in b) && b.guardrails.checks.some((c) => c.id === `${op}-guard` && c.note.includes('0.012345678912345678')), !('problem' in b) ? b.guardrails.checks : b)
    }
  }
  check('assemble: wrap note states the after-balances', !('problem' in w) && /about 0\.04 ETH and 0\.03 WETH/.test(w.note), !('problem' in w) ? w.note : w)
  const u = assembleWrap({ op: 'unwrap', ...base, policy: okPolicy })
  check('assemble: unwrap builds withdraw(wei) with no value, action "unwrap"', !('problem' in u) && !u.blocked && u.tx.data.startsWith(WETH_WITHDRAW_SELECTOR) && u.tx.value === '0' && u.tx.action === 'unwrap', u)
  check('assemble: unwrap summary', !('problem' in u) && u.summary === 'Unwrap 0.01 WETH into ETH on Base.')
  const tampered = assembleWrap({ op: 'unwrap', ...base, policy: okPolicy, builders: { unwrap: (id, x) => ({ ...buildWethUnwrapTx(id, x)!, to: '0x000000000000000000000000000000000000dEaD' }) } })
  check('assemble: a tampered unwrap is BLOCKED by the guard', !('problem' in tampered) && tampered.blocked && /does not match the ask/.test(tampered.refusal ?? ''), tampered)
  const tamperedW = assembleWrap({ op: 'wrap', ...base, policy: okPolicy, builders: { wrap: (id, x) => ({ ...buildWethWrapTx(id, x)!, value: (x * BigInt(2)).toString() }) } })
  check('assemble: a tampered wrap (double value) is BLOCKED by the guard', !('problem' in tamperedW) && tamperedW.blocked, tamperedW)
  const frozen = assembleWrap({
    op: 'wrap',
    ...base,
    policy: { check: { id: 'policy', level: 'block', ok: false, note: "Refused by your account's kill switch: your account is frozen." }, violation: 'ACCOUNT_FROZEN', host: TRANSFER_POLICY_HOST },
  })
  check('assemble: a frozen account is BLOCKED at the transfer policy host', !('problem' in frozen) && frozen.blocked && frozen.guardrails.policyBlock?.host === TRANSFER_POLICY_HOST && frozen.guardrails.policyBlock?.violation === 'ACCOUNT_FROZEN', frozen)
  const lowGas = assembleWrap({ op: 'unwrap', ...base, ethWei: BigInt(0), policy: okPolicy })
  check('assemble: an unwrap with no ETH for gas warns (not blocks)', !('problem' in lowGas) && !lowGas.blocked && lowGas.guardrails.checks.some((c) => c.id === 'gas' && !c.ok && c.level === 'warn'))
  const shortB = assembleWrap({ op: 'wrap', ...base, ethWei: parseEther('0.01') })
  check('assemble: the balance check blocks a wrap that eats the gas reserve', !('problem' in shortB) && shortB.blocked)
  check('assemble: Arc → problem', 'problem' in assembleWrap({ op: 'wrap', ...base, chainId: ARC }))
  for (const b of [w, u]) if (!('problem' in b)) check('assemble: reply copy has no em dash', !`${b.summary}${b.note}${b.guardrails.checks.map((c) => c.note).join('')}`.includes('—'))
}

// ── 9. The layer's turn bodies that need no RPC ─────────────────────────────
async function layerPins(): Promise<void> {
  const traces: unknown[] = []
  const ctx = (message: string, walletAddress?: string, selectedChainId: number | null = null): CoreTurnCtx => ({
    message,
    walletAddress,
    selectedChainId,
    contentOrigin: 'first-party',
    trace: (e) => traces.push(e),
  })
  const door = await wrapLayer.run(ctx('wrap 0.01 ETH on base'))
  check('layer: no wallet → the connect door with the ask held', !!door && door.connectWallet === true && door.connectAsk === 'wrap 0.01 ETH on base' && door.buildPath === 'native-wrap' && !door.txRequest, door)
  const doorU = await wrapLayer.run(ctx('unwrap 0.01 WETH'))
  check('layer: unwrap connect door is native-unwrap', !!doorU && doorU.buildPath === 'native-unwrap' && doorU.connectWallet === true)
  const prob = await wrapLayer.run(ctx('wrap 0.01 ETH on arc', '0x3304E22DDaa22bCdC5fCa2269b418046aE7b566A'))
  const opts = (prob?.clarify as { options?: { resume: string }[] } | undefined)?.options ?? []
  check('layer: a named problem answers with chips and the buildPath', !!prob && /Arc has no ETH/.test(prob.reply) && opts.length > 0 && prob.buildPath === 'native-wrap', prob)
  check('layer: every chip the layer emits builds', opts.every((o) => isAsk(parseWrapAsk(o.resume))))
  const none = await wrapLayer.run(ctx('swap 5 USDC to ETH', '0x3304E22DDaa22bCdC5fCa2269b418046aE7b566A'))
  check('layer: an unclaimed sentence returns null', none === null)
  check('layer: no reply says a capability is not connected', ![door, doorU, prob].some((b) => b && /not connected|isn't connected|don't have a .{0,30}capabilit/i.test(b.reply)))
  check('layer: buildPath helper', wrapBuildPath('wrap') === 'native-wrap' && wrapBuildPath('unwrap') === 'native-unwrap')
}

layerPins()
  .catch((e) => check('layer pins threw', false, (e as Error).message))
  .finally(() => {
    console.log(`core-actions wrap pins: ${pass} green, ${fail} red`)
    process.exit(fail ? 1 : 0)
  })
