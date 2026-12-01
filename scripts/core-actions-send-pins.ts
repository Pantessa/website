// Pins for the send grammar (squad chain-actions, lane send, 2026-12-01).
// lib/transfer-exec reads sends the way people write them: dollar-sized sends
// of any token, fractions of the live balance, number forms, more verbs,
// chain forms, recipient-first order, dotted ENS. It must account for the
// WHOLE sentence: a second recipient, amount or action is a job (every part
// complete) or a named problem, never a silent single send.
//
// Pure: no server, no DB, no RPC.   npx tsx scripts/core-actions-send-pins.ts
import { parseMultiSendSegments, parseTransferSegment, sendAmountPhrase, transferResume, usdToAtoms, type TransferSegment } from '../lib/transfer-exec'
import { compileJobAsk } from '../lib/jobs'
import { clearFiatRates, publishFiatRates } from '../lib/chain-lexicon'
import { parseWalletSendBody } from '../lib/wallet-send'
import { formatUnits, getAddress } from 'viem'
import { readFileSync } from 'node:fs'
import { DOLLAR_REFERENCE_SYMBOL, dollarSizePrice, shownName } from '../lib/transfer-exec'
import { ENS_NAME_RE, NFT_MENTION_RE, sendReaderClaims } from '../lib/transfer-grammar'
import { outboundToThirdParty } from '../lib/content-origin'
import { isTransferShaped } from '../lib/intent-links'
import { mentionsNft } from '../lib/nft-layer'
import { refusalNextSteps } from '../lib/refusal-next-step'
import { buildsNatively } from './ask-ladder'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) pass++
  else {
    fail++
    console.log(`  ✗ ${name}${extra !== undefined ? `\n      ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`)
  }
}

const A = '0x49c2a8a2cd1d8e1f0f4b2e5d7c3a9b8e6f1d2c3b'
const B = '0x1111111111111111111111111111111111111111'
type P = ReturnType<typeof parseTransferSegment>
const seg = (r: P): TransferSegment | null => (r && !('problem' in r) ? r : null)
const isProblem = (r: P) => !!r && 'problem' in r
const S = (s: string, f: number | null = null) => parseTransferSegment(s, { fallbackChainId: f })

/** A build-ready segment with exactly these slots. */
function builds(name: string, ask: string, want: Partial<TransferSegment>, fallback: number | null = null) {
  const r = S(ask, fallback)
  const s = seg(r)
  const ok = !!s && Object.entries(want).every(([k, v]) => (s as unknown as Record<string, unknown>)[k] === v)
  check(`builds: ${name}`, ok, r)
  // chip = contract: the canonical sentence for this segment parses back to it.
  if (s) {
    const back = seg(S(transferResume(s)))
    check(`round-trip: ${name}`, !!back && JSON.stringify({ ...back, token: back.token.toUpperCase() }) === JSON.stringify({ ...s, token: s.token.toUpperCase() }), { resume: transferResume(s), back })
  }
}

// ── The share and every baseline MISS ───────────────────────────────────
builds('the share: $2.50 worth of ETH on base', `send $2.50 worth of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '2.50', token: 'ETH', chainId: 8453, to: A })
builds('$2.50 of ETH', `send $2.50 of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '2.50', token: 'ETH' })
builds('$2.50 in ETH', `send $2.50 in ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '2.50', token: 'ETH' })
builds('2.50 dollars of ETH', `send 2.50 dollars of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '2.50', token: 'ETH' })
builds('2.5 USD of ETH', `send 2.5 USD of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '2.5', token: 'ETH' })
builds('5 bucks of ETH', `send 5 bucks of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '5', token: 'ETH' })
builds('five dollars worth of ETH', `send five dollars worth of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '5', token: 'ETH' })
builds('ETH worth $2.50', `send ETH worth $2.50 on base to ${A}`, { amountHuman: 'usd', amountUsd: '2.50', token: 'ETH' })
builds('$5 orth of ETH (worth typo)', `send $5 orth of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '5', token: 'ETH' })
builds('recipient first: send 0xA 0.001 ETH on base', `send ${A} 0.001 ETH on base`, { amountHuman: '0.001', token: 'ETH', chainId: 8453, to: A })
builds('half my ETH', `send half my ETH on base to ${A}`, { amountHuman: 'fraction', fractionBps: 5000, token: 'ETH' })
builds('half of my ETH', `send half of my ETH on base to ${A}`, { amountHuman: 'fraction', fractionBps: 5000 })
builds('50% of my USDC', `send 50% of my USDC on base to ${A}`, { amountHuman: 'fraction', fractionBps: 5000, token: 'USDC' })
builds('a quarter of my USDC', `send a quarter of my USDC on base to ${A}`, { amountHuman: 'fraction', fractionBps: 2500 })
builds('25 percent of the ETH', `send 25 percent of the ETH on base to ${A}`, { amountHuman: 'fraction', fractionBps: 2500 })
builds('100% of my USDC is an all-send', `send 100% of my USDC on base to ${A}`, { amountHuman: 'all' })
builds('move 5 USDC on base', `move 5 USDC on base to ${A}`, { amountHuman: '5', token: 'USDC' })
builds('1,000 USDC', `send 1,000 USDC on base to ${A}`, { amountHuman: '1000' })
builds('1,000.50 USDC', `send 1,000.50 USDC on base to ${A}`, { amountHuman: '1000.50' })
builds('.5 ETH', `send .5 ETH on base to ${A}`, { amountHuman: '0.5', token: 'ETH' })
builds('$.5 of ETH', `send $.5 of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '0.5' })
builds('5USDC (no space)', `send 5USDC on base to ${A}`, { amountHuman: '5', token: 'USDC' })
builds('1k USDC', `send 1k USDC on base to ${A}`, { amountHuman: '1000' })
builds('2.5k USDC', `send 2.5k USDC on base to ${A}`, { amountHuman: '2500' })
builds('give 0xA 5 USDC on base', `give ${A} 5 USDC on base`, { amountHuman: '5', to: A })
builds('from base to 0xA (recipient, not a chain)', `send 5 usdc from base to ${A}`, { chainId: 8453, to: A })
builds('on Base network', `send 5 USDC on Base network to ${A}`, { chainId: 8453 })
builds('on base chain', `send 5 USDC on base chain to ${A}`, { chainId: 8453 })
builds('on the base network', `send 5 USDC on the base network to ${A}`, { chainId: 8453 })
builds('on arbitrum one', `send 5 USDC on arbitrum one to ${A}`, { chainId: 42161 })
builds('via base', `send 5 USDC via base to ${A}`, { chainId: 8453 })
builds('using base', `send 5 USDC using base to ${A}`, { chainId: 8453 })
builds('on Base mainnet is Base, not Ethereum', `send 5 USDC on Base mainnet to ${A}`, { chainId: 8453 })
builds('on op mainnet is Optimism', `send 5 USDC on op mainnet to ${A}`, { chainId: 10 })
builds('on ethereum mainnet', `send 5 USDC on ethereum mainnet to ${A}`, { chainId: 1 })
builds('on mainnet alone is Ethereum', `send 5 USDC on mainnet to ${A}`, { chainId: 1 })
builds('on robinhood chain', `send 5 USDG on robinhood chain to ${A}`, { chainId: 4663 })
builds('chain clause at the end', `send 5 USDC to ${A} on base`, { chainId: 8453 })
builds('dotted ENS: nate.base.eth', `send 5 USDC on base to nate.base.eth`, { to: 'nate.base.eth' })
builds('ENS with a sentence-final period', `send 5 USDC on base to nate.eth.`, { to: 'nate.eth' })
builds('verb: transfer', `transfer 0.5 ETH to ${A} on base`, { token: 'ETH', chainId: 8453 })
builds('verb: pay (recipient first)', `pay nate.eth 5 USDC on base`, { to: 'nate.eth', amountHuman: '5' })
builds('verb: pay … to', `pay 5 usdc to nate.eth on base`, { to: 'nate.eth' })
builds('verb: tip', `tip vitalik.eth 1 usdc on base`, { to: 'vitalik.eth', amountHuman: '1' })
builds('verb: wire', `wire 5 USDC on base to ${A}`, { amountHuman: '5' })
builds('verb: forward', `forward 5 USDC on base to ${A}`, { amountHuman: '5' })
builds('max ETH', `send max ETH on base to ${A}`, { amountHuman: 'all', token: 'ETH' })
builds('all my USDC', `send all my USDC on base to ${A}`, { amountHuman: 'all' })
builds('my entire USDC balance', `transfer my entire USDC balance on arbitrum to ${A}`, { amountHuman: 'all', chainId: 42161 })
builds('polite lead-in + trailing please', `hey can you please send 5 USDC on base to ${A} please`, { amountHuman: '5' })
builds('to my friend’s wallet 0xA', `send 5 USDC to my friend's wallet ${A} on base`, { to: A })
builds('$5 alone = the chain stable (USDC)', `send $5 on base to ${A}`, { amountHuman: '5', token: 'USDC' })
builds('$5 on robinhood = USDG', `send $5 on robinhood to ${A}`, { amountHuman: '5', token: 'USDG', chainId: 4663 })
builds('$5 of usdc stays a 5-unit stable send', `send $5 of usdc on base to ${A}`, { amountHuman: '5' })
builds('the picker chain covers a chainless send in chat', `send $2.50 worth of ETH to ${A}`, { chainId: 8453, amountHuman: 'usd' }, 8453)
builds('on eth = Ethereum', `send 0.001 ETH on eth to ${A}`, { chainId: 1 })
builds('typo chain still resolves', `send 1 USDC on Aribtrum to ${B}`, { chainId: 42161 })

// Euro: no published rate → a named problem, never a face-value guess; with a rate → dollars.
clearFiatRates()
const euroCold = S(`send €5 worth of ETH on base to ${A}`)
check('euro with no published rate → named problem (never €5 read as $5)', isProblem(euroCold), euroCold)
publishFiatRates({ EUR: { rate: 1.1, via: 'ecb' } })
builds('euro with a published rate → dollars at that rate', `send €5 worth of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '5.5' })
builds('5 euros of ETH', `send 5 euros of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '5.5' })
clearFiatRates()

// ── Chain chips round-trip (chip = contract) ────────────────────────────
for (const ask of [`send $2.50 worth of ETH to ${A}`, `send half my ETH to ${A}`, `send all my USDC to ${A}`, `send 5 USDC to nate.eth`, `send $5 to nate.eth`, `send 25% of my USDC to ${A}`]) {
  const r = S(ask)
  const chips = r && 'problem' in r ? (r.chips ?? []) : []
  const first = seg(S(ask, 8453))
  check(`chain chips offered: ${ask.replace(A, '0xA')}`, chips.length >= 4 && /chain/i.test((r as { problem: string }).problem), r)
  check(
    `every chip builds the same slots: ${ask.replace(A, '0xA')}`,
    chips.every((c) => {
      const p = seg(S(c.resume))
      return !!p && !!first && p.amountHuman === first.amountHuman && p.amountUsd === first.amountUsd && p.fractionBps === first.fractionBps && p.token.toUpperCase() === first.token.toUpperCase() && p.to === first.to
    }),
    chips,
  )
}
const dollarSend = S('send $5 to nate.eth')
check('"send $5 to nate.eth" = 5 USDC, four chain chips (existing contract)', isProblem(dollarSend) && /5 USDC/.test((dollarSend as { problem: string }).problem) && ((dollarSend as { chips?: unknown[] }).chips ?? []).length === 4)

// ── Named problems (claimed, nothing built) ─────────────────────────────
const problems: [string, string, RegExp][] = [
  ['some ETH → how much', `send some ETH on base to ${A}`, /How much ETH/],
  ['token-only → how much', `send ETH on base to ${A}`, /How much ETH/],
  ['amount with no token', `send 5 to ${A} on base`, /amount and token/],
  ['everything with no token', `send everything on base to ${A}`, /amount and token/],
  ['unsupported chain named', `send 5 USDC to ${A} on polygon`, /can't send on/],
  ['a venue is not a chain', `send 5 USDC to ${A} on hyperliquid`, /can't send on/],
  ['an unplaced word is never dropped', `send 5 USDC on base to ${A} for lunch`, /couldn't place “for lunch”/],
  ['a second action is never dropped', `send 5 USDC on base to ${A} and swap the rest to ETH`, /also asks to swap/],
  ['a second amount is never dropped', `send 5 USDC and 3 ETH on base to ${A} on base and 2 DAI`, /./],
  ['zero amount', `send 0 USDC on base to ${A}`, /greater than zero/],
  ['a percent over 100', `send 150% of my USDC on base to ${A}`, /./],
  ['@handle keeps its named refusal', 'send 5 USDC on base to @nate', /@nate[\s\S]*0x address or an ENS[\s\S]*\/links/],
  ['@handle, recipient first', 'pay @nate 5 usdc on base', /@nate/],
  ['two recipients, one amount', `send 5 USDC to ${A} and ${B} on base`, /2 recipients/],
  ['two recipients, recipient-first parts', `pay ${A} 5 USDC on base and ${B} 2 USDC on arbitrum`, /2 recipients/],
]
for (const [name, ask, re] of problems) {
  const r = S(ask)
  check(`problem: ${name}`, isProblem(r) && re.test((r as { problem: string }).problem), r)
}
const noChain = S(`send 1 USDC to ${B}`)
check('missing chain → honest problem (never guess the chain)', isProblem(noChain) && /chain/i.test((noChain as { problem: string }).problem))

// ── The two-recipient bug: never build the first and drop the second ─────
const two = `send 5 USDC on base to ${A} and 2 USDC on arbitrum to ${B}`
const twoSingle = S(two, 8453)
check('two recipients: the single parser never returns one send', isProblem(twoSingle), twoSingle)
check(
  'two recipients: the single parser names both and each chip round-trips',
  isProblem(twoSingle) &&
    ((twoSingle as { chips?: { resume: string }[] }).chips ?? []).length === 2 &&
    ((twoSingle as { chips: { resume: string }[] }).chips).every((c) => !!seg(S(c.resume))) &&
    seg(S((twoSingle as { chips: { resume: string }[] }).chips[1].resume))?.to === B,
  twoSingle,
)
const twoMulti = parseMultiSendSegments(two)
check(
  'two recipients: multi-send = two complete segments, each its own recipient and chain',
  Array.isArray(twoMulti) && twoMulti.length === 2 && twoMulti[0].to === A && twoMulti[0].chainId === 8453 && twoMulti[1].to === B && twoMulti[1].chainId === 42161 && twoMulti[1].amountHuman === '2',
  twoMulti,
)
const twoJob = compileJobAsk(two)
check(
  'two recipients: compiles as ONE job, one native-transfer step per recipient, title names both',
  !!twoJob && 'steps' in twoJob && twoJob.steps.length === 2 && twoJob.steps.every((s) => s.builder === 'native-transfer') &&
    (twoJob.steps[1].params as { to?: string }).to === B && twoJob.title.includes('0x1111') && twoJob.title.includes('0x49c2'),
  twoJob,
)
const twoComma = parseMultiSendSegments(`send 5 USDC on base to ${A}, 2 USDC on arbitrum to ${B}`)
check('two recipients, comma form', Array.isArray(twoComma) && twoComma.length === 2 && twoComma[1].to === B, twoComma)
const twoChainless = parseMultiSendSegments(`send 5 USDC on base to ${A} and 2 USDC to ${B}`)
check('two recipients, a chainless part → named problem (jobs never guess a chain)', !!twoChainless && 'problem' in twoChainless, twoChainless)

// ── One recipient, several clauses (existing contract) ───────────────────
const multiAsk = `I want to send all my USDC on arbitrum and an additional 5 USDC on base to ${B}`
const multi = parseMultiSendSegments(multiAsk)
check('multi-clause: all my USDC on arbitrum + 5 USDC on base', Array.isArray(multi) && multi.length === 2 && multi[0].amountHuman === 'all' && multi[0].chainId === 42161 && multi[1].amountHuman === '5' && multi[1].chainId === 8453, multi)
const multiNoChain = parseMultiSendSegments(`send all my USDC and 5 USDC on base to ${B}`)
check('multi-clause: a chainless clause names the chain', !!multiNoChain && 'problem' in multiNoChain && /chain/i.test(multiNoChain.problem), multiNoChain)
const multiThree = parseMultiSendSegments(`send 1 USDC on base, 2 USDC on arbitrum, 3 USDC on ethereum to ${B}`)
check('multi-clause: comma list of three', Array.isArray(multiThree) && multiThree.length === 3, multiThree)
const multiDollar = parseMultiSendSegments(`send $5 worth of ETH on base and half my USDC on arbitrum to ${B}`)
check('multi-clause: new amount forms per clause', Array.isArray(multiDollar) && multiDollar[0].amountHuman === 'usd' && multiDollar[1].amountHuman === 'fraction', multiDollar)
check('multi-clause: single sends and thousands separators stay single (null)', parseMultiSendSegments(`send 1 USDC on base to ${B}`) === null && parseMultiSendSegments(`send 1,000 USDC on base to ${B}`) === null)
check('multi-clause: a multi-sentence in the single parser is a problem, never the first clause', isProblem(S(multiAsk, 8453)))

// ── MUST NOT claim (other layers own these) ──────────────────────────────
for (const ask of [
  'send 5 USDC from base to arbitrum',
  'bridge 5 USDC from base to arbitrum',
  `send my Pudgy #2489 to ${A}`,
  `send my Pudgy Penguin #2489 to ${A}`,
  'deposit 50 USDC to hyperliquid',
  'deposit 20 usdc to hyperliquid',
  'send me the ETH chart',
  `swap 5 USDC to ETH on base then send it to ${A}`,
  'withdraw 5 USDC from aave',
  `withdraw 5 USDC on base to ${A}`,
  'how long does a send take',
  'what does it cost to send ETH',
  `what does it cost to send 5 USDC on base to ${A}`,
  'swap 1 usdc for eth on base',
  `send 5 USDC from base to arbitrum to ${A}`,
  `send 5 USDC on base to ${A} on arbitrum`,
  `swap 5 USDC to ETH on base and send 2 USDC on base to ${A}`,
]) {
  check(`not claimed: ${ask.replace(A, '0xA')}`, S(ask, 8453) === null && parseMultiSendSegments(ask) === null, S(ask, 8453))
}

// ── Jobs: a dollar-sized / fraction step keeps its field; sized at sign time ─
const jobUsd = compileJobAsk(`swap 5 USDC to ETH on base then send $5 worth of ETH on base to ${A}`)
const usdStep = jobUsd && 'steps' in jobUsd ? jobUsd.steps[1] : null
check(
  'jobs: "swap … then send $5 worth of ETH on base to 0xA" compiles; the send step carries amountUsd for the runner to size at sign time',
  !!usdStep && usdStep.builder === 'native-transfer' && (usdStep.params as { amountHuman?: string }).amountHuman === 'usd' && (usdStep.params as { amountUsd?: string }).amountUsd === '5' && /\$5 worth of ETH/.test(usdStep.title),
  jobUsd,
)
const jobHalf = compileJobAsk(`swap 5 USDC to ETH on base then send half my ETH on base to ${A}`)
const halfStep = jobHalf && 'steps' in jobHalf ? jobHalf.steps[1] : null
check('jobs: a fraction step carries fractionBps and reads "half of your ETH"', !!halfStep && (halfStep.params as { fractionBps?: number }).fractionBps === 5000 && /half of your ETH/.test(halfStep.title), jobHalf)
check('jobs: a chainless send step stays strict (no picker in a job)', (() => { const j = compileJobAsk(`swap 5 USDC to ETH on base then send $5 worth of ETH to ${A}`); return !!j && 'problem' in j })())

// ── Dollar sizing: rounded DOWN, never worth more than asked ─────────────
const at3000 = usdToAtoms('5', 3000, 18)
check('usdToAtoms: $5 at $3,000/ETH = 0.00166666 ETH (floor, not 0.00166667)', at3000 !== null && formatUnits(at3000, 18) === '0.00166666', at3000 && formatUnits(at3000, 18))
let worthMore = 0
for (const [usd, price, dec] of [['2.50', 3241.55, 18], ['5', 3000, 18], ['1', 0.9999, 6], ['0.01', 97123.45, 8], ['10', 1.0003, 6], ['7.77', 2.345678, 18], ['123.45', 0.12345, 18]] as [string, number, number][]) {
  const a = usdToAtoms(usd, price, dec)
  if (!a || Number(formatUnits(a, dec)) * price > Number(usd) + 1e-12) worthMore++
}
check('usdToAtoms: the resolved amount is never worth more than the dollars asked', worthMore === 0)
check('usdToAtoms: at most 8 decimals for an 18-decimal token', (() => { const a = usdToAtoms('2.50', 3241.55, 18); return !!a && (formatUnits(a, 18).split('.')[1] ?? '').length <= 8 })())
check('usdToAtoms: no price / zero / junk → null (the builder then names the problem)', usdToAtoms('5', 0, 18) === null && usdToAtoms('0', 3000, 18) === null && usdToAtoms('abc', 3000, 18) === null && usdToAtoms('0.0000000001', 3000, 6) === null)

// ── Display phrases ──────────────────────────────────────────────────────
check('sendAmountPhrase reads like a person', sendAmountPhrase({ amountHuman: 'usd', amountUsd: '2.50', token: 'eth' }) === '$2.50 worth of ETH' && sendAmountPhrase({ amountHuman: 'fraction', fractionBps: 2500, token: 'USDC' }) === '25% of your USDC' && sendAmountPhrase({ amountHuman: 'all', token: 'USDC' }) === 'all your USDC')

// ── The Wallet panel form keeps working (no new fields from the form) ────
const form = parseWalletSendBody({ from: A, chainId: 8453, token: 'USDC', amount: '5', to: B })
check('wallet-send form still produces a plain segment', 'segment' in form && form.segment.amountHuman === '5' && form.segment.amountUsd === undefined && form.segment.fractionBps === undefined, form)


// ═══ Round 2: the adversarial review's findings (review.md, 2026-12-01) ═══

// ── M1: a decimal comma never becomes a thousands number ─────────────────
for (const ask of [`send 0,005 ETH on base to ${A}`, `send 0,500 USDC on base to ${A}`, `send 1,5 ETH on base to ${A}`, `send 1,000,5 USDC on base to ${A}`, `send $0,50 worth of ETH on base to ${A}`]) {
  const r = S(ask, 8453)
  check(`M1 comma problem, never a build: ${ask.replace(A, '0xA')}`, isProblem(r) && /decimal comma/.test((r as { problem: string }).problem) && /0\.005/.test((r as { problem: string }).problem), r)
}
builds('M1: the strict thousands form still reads', `send 12,345,678.5 USDC on base to ${A}`, { amountHuman: '12345678.5' })
builds('M1: 007 prints as 7', `send 007 USDC on base to ${A}`, { amountHuman: '7' })
check('M1: the phrase prints the canonical number', sendAmountPhrase({ amountHuman: '007', token: 'usdc' }) === '7 USDC' && transferResume({ amountHuman: '007', token: 'USDC', to: A, chainId: 8453, chainName: 'Base' }).startsWith('send 7 USDC'))
builds('M1: $007 worth prints as $7', `send $007 worth of ETH on base to ${A}`, { amountHuman: 'usd', amountUsd: '7' })

// ── M2: a dollar-sized send needs two prices that agree ─────────────────
type Src = Parameters<typeof dollarSizePrice>[1]
const src = (pool: number | null, ref: number | null, seen: string[] = []): Src => ({
  pool: async () => (pool === null ? null : { usd: pool, via: 'pool' }),
  reference: async (sym) => { seen.push(sym); return ref === null ? null : { usd: ref, via: `ref ${sym}` } },
})
const dz = (o: Partial<Parameters<typeof dollarSizePrice>[0]>) => ({ label: 'ETH', native: true, pinnedKey: null, chainName: 'Base', amountUsd: '5', ...o })
;(async () => {
  const seen: string[] = []
  const ok = await dollarSizePrice(dz({}), src(3000, 3010, seen))
  check('M2: native ETH, pool and reference agree → sized at the HIGHER price', 'usd' in ok && ok.usd === 3010 && seen[0] === 'ETH', ok)
  const planted = await dollarSizePrice(dz({}), src(0.00025, 3000))
  check('M2: a planted low pool price → named problem, both prices shown', 'problem' in planted && /disagree/.test(planted.problem) && /token amount/.test(planted.problem), planted)
  const off6 = await dollarSizePrice(dz({}), src(3000, 3200))
  check('M2: 6% apart → named problem', 'problem' in off6, off6)
  const in4 = await dollarSizePrice(dz({}), src(3000, 3120))
  check('M2: 3.8% apart → sized', 'usd' in in4 && in4.usd === 3120, in4)
  const noRef = await dollarSizePrice(dz({}), src(3000, null))
  check('M2: no reference → named problem', 'problem' in noRef && /second source/.test(noRef.problem), noRef)
  const noPool = await dollarSizePrice(dz({}), src(null, 3000))
  check('M2: no pool price → named problem', 'problem' in noPool && /live ETH price/.test(noPool.problem), noPool)
  const seen2: string[] = []
  const unpinned = await dollarSizePrice(dz({ label: 'WSTETH', native: false, pinnedKey: null }), src(2, 4000, seen2))
  check('M2: a token the registry does not pin is never dollar-sized (no read at all)', 'problem' in unpinned && /isn't one of them/.test(unpinned.problem) && seen2.length === 0, unpinned)
  const seen3: string[] = []
  const wbtc = await dollarSizePrice(dz({ label: 'WBTC', native: false, pinnedKey: 'WBTC', chainName: 'Ethereum' }), src(97000, 97100, seen3))
  check('M2: a pinned WBTC is checked against BTC', 'usd' in wbtc && seen3[0] === 'BTC', wbtc)
  const usdc = await dollarSizePrice(dz({ label: 'USDC', native: false, pinnedKey: 'USDC' }), src(1, 1))
  check('M2: a stable key is not in the table (stables size 1:1 in the builder, never here)', 'problem' in usdc)
  check('M2: wrappers never borrow the underlying price', !('WSTETH' in DOLLAR_REFERENCE_SYMBOL) && !('STETH' in DOLLAR_REFERENCE_SYMBOL) && !('CBBTC' in DOLLAR_REFERENCE_SYMBOL))
  for (const [name, res] of [['planted', planted], ['unpinned', unpinned], ['noRef', noRef]] as const) {
    const chips = 'problem' in res ? refusalNextSteps(`send $5 worth of X on base to ${A}`, `💸 ${res.problem}`, buildsNatively) : []
    check(`M2/S2: the ${name} problem offers no chip`, chips.length === 0, chips)
  }
  const tail = ['M2 async']
  void tail
  finish()
})()

// ── M3: the fences ask the reader ────────────────────────────────────────
const fenceAsks = [
  `move all my USDC on base to nate.eth`,
  `wire 5 USDC on base to ${A}`,
  `forward 5 USDC to nate.base.eth on base`,
  `give ${A} 5 USDC on base`,
  `move 5 USDC on base to ${A} and 2 USDC on arbitrum to ${B}`,
  `send $2.50 worth of ETH on base to ${A}`,
  `move half my ETH on base to nate.eth`,
  `move all my USDC on base to nate-.eth`,
  `move all my USDC on base to ${'a'.repeat(70)}.eth`,
  'send 5 USDC to @nate',
]
for (const ask of fenceAsks) {
  check(`M3 outbound on a link/embed: ${ask.slice(0, 60)}`, outboundToThirdParty(ask).outbound && isTransferShaped(ask), { o: outboundToThirdParty(ask), t: isTransferShaped(ask) })
}
check('M3: every sentence the reader claims in these pins is outbound', [...fenceAsks, `send 5 USDC on op mainnet to ${A}`, `tip vitalik.eth 1 usdc on base`, `send ${A} 0.001 ETH on base`].filter(sendReaderClaims).every((a) => outboundToThirdParty(a).outbound && isTransferShaped(a)))
check('M3: a label may not end in a hyphen or run past 63 characters (one definition)', !ENS_NAME_RE.test('nate-.eth') && !ENS_NAME_RE.test(`${'a'.repeat(64)}.eth`) && ENS_NAME_RE.test(`${'a'.repeat(63)}.eth`) && ENS_NAME_RE.test('nate.base.eth'))
check('M3: the hyphen and long-label names are not built', S(`move all my USDC on base to nate-.eth`) === null && S(`send 1 USDC on base to ${'a'.repeat(70)}.eth`) === null)
{
  const src = readFileSync('lib/transfer-grammar.ts', 'utf8')
  const imports = [...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1])
  check('M3: the grammar module is client-safe (imports only viem and the chain lexicon)', imports.every((i) => i === 'viem' || i === '@/lib/chain-lexicon'), imports)
  for (const f of ['lib/content-origin.ts', 'lib/intent-links.ts']) check(`M3: ${f} imports the grammar, not transfer-exec`, /transfer-grammar'/.test(readFileSync(f, 'utf8')) && !/transfer-exec'/.test(readFileSync(f, 'utf8')))
}
check('M3: the NFT gate mirrors lib/nft-layer', ['send my Pudgy #2489 to 0xA', 'send my nft to x.eth', 'list it on opensea', 'send 5 USDC to 0xA', 'my collectible'].every((t) => NFT_MENTION_RE.test(t) === mentionsNft(t)))

// ── M4: an address-shaped name is refused by name ────────────────────────
const VITALIK = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
for (const [name, ask] of [
  ['0x<40>.eth', `send 5 USDC on base to ${VITALIK}.eth`],
  ['0x<40>abc', `send 5 USDC on base to ${VITALIK}abc`],
  ['0x<40>-x', `send 5 USDC on base to ${VITALIK}-x`],
  ['short 0x label', 'send 5 USDC on base to 0xd8da.eth'],
  ['0x label in a subname', 'send 5 USDC on base to 0xabc.nate.eth'],
] as const) {
  const r = S(ask)
  check(`M4 refused by name: ${name}`, isProblem(r) && /address/i.test((r as { problem: string }).problem) && /built nothing/.test((r as { problem: string }).problem), r)
}
builds('M4: the plain address still builds', `send 5 USDC on base to ${VITALIK}`, { to: VITALIK })
builds('M4: a sentence-final period after an address is punctuation', `send 5 USDC on base to ${VITALIK}.`, { to: VITALIK })

// ── S1: only a polite lead-in may come before the verb ───────────────────
for (const ask of [`don't send 5 USDC on base to ${A}`, `never send 5 USDC on base to ${A}`, `cancel the send 5 USDC on base to ${A}`, `pretend to send all my USDC on base to ${A}`, `test send all my USDC on base to ${A}`, `do not send 5 USDC on base to ${A}`, `stop sending`, `if I send 5 USDC on base to ${A}`]) {
  check(`S1 not claimed: ${ask.replace(A, '0xA')}`, S(ask, 8453) === null, S(ask, 8453))
}
for (const ask of [`can you send 5 USDC on base to ${A}`, `I want to send 5 USDC on base to ${A}`, `please send 5 USDC on base to ${A}`, `go ahead and send 5 USDC on base to ${A}`, `hey pantessa could you please send 5 USDC on base to ${A}`, `I'd like to send 5 USDC on base to ${A}`, `help me send 5 USDC on base to ${A}`]) {
  check(`S1 polite lead-in still builds: ${ask.replace(A, '0xA')}`, !!seg(S(ask)), S(ask))
}

// ── S2: no problem reply becomes a chip the user did not type ────────────
const s2 = [
  'send ETH to nate.eth on arbitrum',
  'send 500 DAI on arbitrum to nate.eth for rent',
  'send 5 USDC to vita​lik.eth',
  'send 5 USDC to nate.eth',
  'send $5 to nate.eth',
  'send some ETH on base to nate.eth',
  'send 5 to nate.eth on base',
  'send 5 USDC on base to @nate',
  'send all my USDC and 5 USDC on base to nate.eth',
  `send 5 USDC to nate.eth and ${B} on base`,
  'send 5 USDC to nate.eth on polygon',
  'send 0,005 ETH on base to nate.eth',
  'send 5 USDC on base to vitаlik.eth',
]
for (const ask of s2) {
  const r = S(ask)
  const reply = r && 'problem' in r ? `💸 ${r.problem}` : ''
  const chips = reply ? refusalNextSteps(ask, reply, buildsNatively) : []
  check(`S2 a problem quotes nothing that builds: ${ask}`, !!reply && chips.length === 0, { reply, chips })
}
check('S2: a zero-width name is named, never read as its tail', (() => { const r = S('send 5 USDC to vita​lik.eth on base'); return isProblem(r) && /hidden characters/.test((r as { problem: string }).problem) })())
check('S2: a lookalike name is named', (() => { const r = S('send 5 USDC on base to vitаlik.eth'); return isProblem(r) && /lookalike/.test((r as { problem: string }).problem) })())

// ── S3: a name prints as it resolved ─────────────────────────────────────
check('S3: shownName normalizes (vitaIik.eth → vitaiik.eth)', shownName('vitaIik.eth') === 'vitaiik.eth' && shownName('Nate.Base.eth') === 'nate.base.eth')

// ── S10: never worth more than asked, however cheap the token ────────────
for (const [usd, price, dec] of [['5', 0.0000001449, 18], ['5', 0.000000014, 18], ['5', 0.000000014, 6], ['1', 1e-12, 18], ['2.50', 3241.55, 18], ['0.01', 97123.45, 8], ['7.77', 2.345678, 18], ['100', 0.1234567891234, 9]] as [string, number, number][]) {
  const a = usdToAtoms(usd, price, dec)
  const worth = a === null ? 0 : Number(formatUnits(a, dec)) * price
  check(`S10: $${usd} at $${price} (${dec} dec) is worth no more than $${usd}`, a !== null && worth <= Number(usd) * (1 + 1e-12) && worth > Number(usd) - price * 10 ** -Math.min(dec, 8) * 1.000001 - Number(usd) * 1e-9, { a: a && formatUnits(a, dec), worth })
}
check('S10: $5 at $3,000/ETH is still 0.00166666', formatUnits(usdToAtoms('5', 3000, 18) ?? BigInt(0), 18) === '0.00166666')

// ── S11: a mixed-case address must carry its checksum ────────────────────
const good = getAddress('0x49c2a8a2cd1d8e1f0f4b2e5d7c3a9b8e6f1d2c3b')
const bad = good.slice(0, 41) + (good[41] === good[41].toUpperCase() ? good[41].toLowerCase() : good[41].toUpperCase())
builds('S11: a correct checksum builds', `send 5 USDC on base to ${good}`, { to: good })
builds('S11: all-lowercase carries no checksum and builds', `send 5 USDC on base to ${A}`, { to: A })
{
  const r = S(`send 5 USDC on base to ${/[a-f]/.test(bad.slice(-1)) || /[A-F]/.test(bad.slice(-1)) ? bad : bad}`)
  check('S11: a wrong checksum is named', /[a-fA-F]/.test(good[41]) ? isProblem(r) && /checksum/.test((r as { problem: string }).problem) : true, { bad, r })
}

// ── Notes ────────────────────────────────────────────────────────────────
builds('note: $5 with the picker on Robinhood Chain is USDG', `send $5 to ${A}`, { token: 'USDG', chainId: 4663, amountHuman: '5' }, 4663)
check('note: 5kUSDC is named, never a token called KUSDC', isProblem(S(`send 5kUSDC on base to ${A}`)))
builds('note: 1 ether is ETH', `send 1 ether on base to ${A}`, { token: 'ETH', amountHuman: '1' })
builds('note: $5 worth of ether is ETH', `send $5 worth of ether on base to ${A}`, { token: 'ETH', amountHuman: 'usd' })
for (const ask of [`send me 5 USDC on base to ${A}`, `send you 5 USDC on base to ${A}`, `send 5 USDC to ${A} for me on base`]) {
  check(`note: never a build when a second party is named: ${ask.replace(A, '0xA')}`, !seg(S(ask)), S(ask))
}

function finish() {
  console.log(`\ncore-actions send pins: ${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}
