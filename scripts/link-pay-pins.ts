// The ways to pay on an intent link's landing (lib/link-pay, 2026-12-18): its pins.
//
//   linkPayPins      pure: which links get the list, what the plan sells, the sentences and what they compile to,
//                    the gas leg, and that Checkout's own plans did not change.
//   linkPayDbPins    in this process, against the TEST database and the holdings double (no money, no network, no
//                    chain): the plan is the server's whatever the page sends, an outbound link gets none, a link
//                    that is not live gets none.
//   payLinkPagePins  pure: a STORE's pay link page (/pay/l/<id>, components/checkout/OpenPayLink): the ways to pay it
//                    names follow the stocks switch and the store's own choice, every state has a next step, the
//                    press that opens nothing is told in a buyer's words, the chat preview carries no details, and
//                    the home's drawing reads the page's own words. Run at the end of linkPayPins.
// Called by `npm run test:api` and by `npm run pins:link-pay`. The landing pressed in a browser is scripts/link-pay-drive.mjs.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { compileJobAsk } from '../lib/jobs'
import { outboundToThirdParty } from '../lib/content-origin'
import type { FundChain, FundTarget } from '../lib/crypto-pay/fund-ask'
import { canCarryGas, neededUsd, planFunding, planWays, sourcesOf, wayCost, type PaySource, type SourceRules } from '../lib/checkout/funding'
import { orderSegment } from '../lib/checkout/order-step'
import { LINK_BUY_COST, LINK_GAS_LEG_USD, linkBuyEnd, linkBuyOf, sameAsset, waysWorthShowing } from '../lib/link-pay/buy'
import { amountStop, linkFacts, linkPreview, openRefusal } from '../lib/checkout/link-open'
import { LINK_PAGE, PAID_WORDS, UNKNOWN_WORDS, stopWords, waysFor, waysLine } from '../components/checkout/link/words'

type Check = (name: string, ok: boolean, extra?: string) => void

const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const USDT_BASE = '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2'
const USDC_ARB = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
const USDC_ETH = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const USDC_OP = '0x0b2c639c533813f4aa9d7837caf62653d097ff85'
const AAPL = '0xaf3d76f1834a1d425780943c99ea8a608f8a93f9'
const TARGET: FundTarget = { symbol: 'USDC', address: USDC_BASE, chainKey: 'base', chainName: 'Base' }
const addr = () => privateKeyToAccount(generatePrivateKey()).address.toLowerCase() as `0x${string}`

const CONTRACTS: Record<string, string> = { 'base:USDC': USDC_BASE, 'base:USDT': USDT_BASE, 'arbitrum:USDC': USDC_ARB, 'ethereum:USDC': USDC_ETH, 'optimism:USDC': USDC_OP, 'robinhood:AAPL': AAPL }
const rules = (stocks: boolean, bought = 'ETH'): SourceRules => ({ stocks, isStock: (s) => stocks && s === 'AAPL', contractOf: (c, s) => CONTRACTS[`${c}:${s}`] ?? null, skip: (_c, s) => sameAsset(s, bought) })

const chain = (key: string, name: string, nativeUsd: number, holdings: FundChain['holdings']): FundChain => ({ key, name, nativeUsd, holdings })
const eth = (units: number, price = 3000) => ({ symbol: 'ETH', address: '', balance: String(units), priceUsd: price, valueUsd: units * price, native: true })
const tok = (symbol: string, address: string, units: number, price: number | null = 1) => ({ symbol, address, balance: String(units), priceUsd: price, valueUsd: price === null ? null : units * price })

type Step = { kind: string; builder: string; params: Record<string, unknown> }
const stepsOf = (ask: string) => (compileJobAsk(ask) as { steps?: Step[] } | null)?.steps ?? null
const NAMES_SOMEONE = /0x[0-9a-f]{4,}|\.eth\b|\bto\s+(?:him|her|them|me|us)\b|\b(?:send|transfer|pay|give|tip)\b/i

// The drive's wallets (scripts/link-pay-drive.mjs writes the same shapes).
export const LINK_WALLET_ETH_USDC: FundChain[] = [chain('base', 'Base', 3, [eth(0.001)]), chain('ethereum', 'Ethereum', 30, [eth(0.01), tok('USDC', USDC_ETH, 400)])]
export const LINK_WALLET_NO_BASE_GAS: FundChain[] = [chain('ethereum', 'Ethereum', 30, [eth(0.01), tok('USDC', USDC_ETH, 400)])]
export const LINK_WALLET_HOLDS_IT: FundChain[] = [chain('base', 'Base', 3, [eth(0.001), tok('USDC', USDC_BASE, 80)])]

export function linkPayPins(check: Check): void {
  // ── Which links get the list ──
  const buy = linkBuyOf({ ask: 'Buy $50 of ETH on Base' })
  const worded = linkBuyOf({ ask: '  buy $12.50 worth of $cbETH on base. ' })
  check(
    'link ways (which links): a dollar buy on Base, the whole ask, is read as its dollars, its token and one canonical sentence; the link\'s own wording never reaches that sentence',
    !!buy && buy.usd === 50 && buy.token === 'ETH' && buy.segment === 'Buy $50 of ETH on Base' && !!worded && worded.usd === 12.5 && worded.token === 'CBETH' && worded.segment === 'Buy $12.5 of CBETH on Base',
    JSON.stringify([buy, worded]),
  )
  const notOurs = [
    'Buy $50 of ETH on Arbitrum',
    'Buy $50 of ETH',
    'Buy $50 of ETH on Base, then stake it on Lido',
    'Buy $50 of ETH on Base and send it to 0x000000000000000000000000000000000000dEaD',
    'Buy $50 of ETH on Base for vitalik.eth',
    'Please buy $50 of ETH on Base',
    'Buy $50 of USDC on Base',
    'Buy $50 of DEGEN on Base',
    'Buy $0.50 of ETH on Base',
    'Buy $20000 of ETH on Base',
    'Buy 50 ETH on Base',
    'Swap 50 USDC to ETH on Base',
    'Send $50 of ETH on Base to 0x000000000000000000000000000000000000dEaD',
  ]
  const leaked = notOurs.filter((a) => linkBuyOf({ ask: a }) !== null)
  check('link ways (which links): another chain, no chain, a compound ask, anything after the buy, an unlisted token, the dollar token itself, an amount outside $1 to $10,000, a token-sized buy, a swap and a send are not this kind of link', leaked.length === 0, leaked.join(' | '))
  check(
    'link ways (outbound): a link stamped outbound at mint gets no plan whatever its ask reads as; so does one whose ask or any A/B phrasing names an outside party, and one whose phrasings are not the same buy',
    linkBuyOf({ ask: 'Buy $50 of ETH on Base', outboundThirdParty: true }) === null &&
      linkBuyOf({ ask: 'Buy $50 of ETH on Base', variants: ['Buy $50 of ETH on Base and send it to bob.eth'] }) === null &&
      linkBuyOf({ ask: 'Buy $50 of ETH on Base', variants: ['Buy $60 of ETH on Base'] }) === null &&
      linkBuyOf({ ask: 'Buy $50 of ETH on Base', variants: ['Get some ETH'] }) === null &&
      linkBuyOf({ ask: 'Buy $50 of ETH on Base', variants: ['buy $50.00 worth of eth on base'] })?.segment === 'Buy $50 of ETH on Base' &&
      outboundToThirdParty('Buy $50 of ETH on Base').outbound === false,
  )

  // ── The last step is the buy, and it compiles ──
  const end = linkBuyEnd(buy!)
  const tail = stepsOf(`Swap 10 USDC on Arbitrum to USDC on Base, then ${buy!.segment}`)?.at(-1)
  check(
    'link ways (last step): the plan ends in the link\'s buy, which the job compiler reads as a swap of exactly its dollars of USDC for its token on Base, two signatures',
    end.segment === 'Buy $50 of ETH on Base' && end.signatures === 2 && LINK_BUY_COST.signatures === 2 && tail?.builder === 'native-swap' && tail.params.sellToken === 'USDC' && String(tail.params.buyToken).toUpperCase() === 'ETH' && tail.params.amountHuman === '50' && tail.params.chainId === 8453,
    JSON.stringify(tail ?? null).slice(0, 200),
  )

  // ── What is offered ──
  const mixed: FundChain[] = [
    chain('base', 'Base', 30, [eth(0.01), tok('USDC', USDC_BASE, 5), tok('USDT', USDT_BASE, 40), tok('WETH', `0x${'42'.repeat(20)}`, 1, 3000), tok('USDC', `0x${'66'.repeat(20)}`, 9999)]),
    chain('ethereum', 'Ethereum', 30, [eth(0.01), tok('USDC', USDC_ETH, 400)]),
    chain('optimism', 'Optimism', 3, [eth(0.001), tok('USDC', USDC_OP, 25, null)]),
    chain('robinhood', 'Robinhood Chain', 2, [tok('AAPL', AAPL, 2, 250)]),
  ]
  const forEth = sourcesOf(mixed, TARGET, rules(true, 'ETH'))
  const forCbeth = sourcesOf(mixed, TARGET, rules(false, 'CBETH'))
  const ids = (l: PaySource[]) => l.map((s) => s.id).sort().join(' ')
  check(
    'link ways (what is offered): the token being bought is never offered as a way to pay for itself, on any chain; a link buying something else is offered ETH; a token that only wears the name USDC is never offered; a stock only with CHECKOUT_STOCK_SOURCES=1',
    ids(forEth) === 'base:USDC base:USDT ethereum:USDC optimism:USDC robinhood:AAPL' && ids(forCbeth) === 'base:ETH base:USDC base:USDT ethereum:ETH ethereum:USDC optimism:ETH optimism:USDC' && forEth.find((s) => s.id === 'base:USDC')!.balance === 5 && sameAsset('weth', 'ETH') && !sameAsset('CBETH', 'ETH'),
    `${ids(forEth)} / ${ids(forCbeth)}`,
  )
  const unpriced = forEth.find((s) => s.id === 'optimism:USDC')!
  const all = planWays(50, forEth, TARGET, end, forEth.map((s) => s.id))
  check(
    'link ways (unpriced): a holding whose price was not read is listed as unavailable and is never in a plan, even when picked',
    !!unpriced.unavailable && unpriced.spendableUsd === 0 && unpriced.valueUsd === 0 && all.kind === 'legs' && all.legs.every((l) => l.sourceId !== 'optimism:USDC'),
  )

  // ── The plan ──
  const src = sourcesOf(LINK_WALLET_ETH_USDC, TARGET, rules(false))
  const p = planWays(50, src, TARGET, end, null)
  const cost = wayCost(src.find((s) => s.id === 'ethereum:USDC')!, end)
  check(
    'link ways (plan): USDC on Ethereum pays for a $50 buy as one conversion of $51.50 (the amount plus 3%), then the buy: three signatures, and the sentence is the conversion then the link\'s buy',
    p.kind === 'legs' && p.legs.length === 1 && p.legs[0].amount === '51.5' && p.signatures === 3 && cost.signatures === 3 && p.ask === 'Swap 51.5 USDC on Ethereum to USDC on Base, then Buy $50 of ETH on Base' && neededUsd(50, 0) === 51.5,
    JSON.stringify(p).slice(0, 240),
  )
  const compiled = stepsOf(p.ask ?? '')
  check(
    'link ways (plan): that sentence compiles to a bridge to the wallet\'s own address (no delivery address), its settlement wait, then the buy',
    !!compiled && compiled.map((s) => s.builder).join(' ') === 'native-cross-chain wait native-swap' && compiled[0].params.recipient === undefined && !NAMES_SOMEONE.test(p.ask ?? ''),
    JSON.stringify(compiled ?? null).slice(0, 240),
  )
  const held = planWays(50, sourcesOf(LINK_WALLET_HOLDS_IT, TARGET, rules(false)), TARGET, end, null)
  check('link ways (plan): a wallet that already holds the USDC on Base gets no conversion and no sentence: the link runs as it is', held.kind === 'direct' && held.ask === null)

  // ── Gas on Base ──
  const gasEnd = linkBuyEnd(buy!, LINK_GAS_LEG_USD)
  const dry = sourcesOf(LINK_WALLET_NO_BASE_GAS, TARGET, rules(false))
  const g = planWays(50, dry, TARGET, gasEnd, null)
  const gSteps = stepsOf(g.ask ?? '')
  check(
    'link ways (gas): a wallet with no ETH on Base is first sent $3 of ETH there from the holding it pays with, then the conversion, then the buy; the gas leg compiles to a bridge that delivers ETH on Base to the same wallet',
    g.kind === 'legs' && g.legs.length === 2 && g.legs[0].gas === true && g.legs[0].sentence === 'Swap 3 USDC on Ethereum to ETH on Base' && g.legs[1].sentence === 'Swap 51.5 USDC on Ethereum to USDC on Base' && g.signatures === 4 && g.gasUsd === 3 &&
      !!gSteps && gSteps.map((s) => s.builder).join(' ') === 'native-cross-chain wait native-cross-chain wait native-swap' && String(gSteps[0].params.destinationToken).toUpperCase() === 'ETH' && gSteps[0].params.recipient === undefined && gSteps[2].params.recipient === undefined,
    `${g.ask} ${JSON.stringify(gSteps ?? null).slice(0, 200)}`,
  )
  const stockOnly: FundChain[] = [chain('robinhood', 'Robinhood Chain', 2, [tok('AAPL', AAPL, 2, 250)])]
  const sOnly = sourcesOf(stockOnly, TARGET, rules(true))
  const noCarrier = planWays(50, sOnly, TARGET, gasEnd, null)
  const withGas = planWays(50, sOnly, TARGET, end, null)
  check(
    'link ways (gas): a pick that cannot carry gas to Base (a stock alone) is short and gets no sentence, never a plan that would land USDC the wallet cannot spend; the same pick with gas on Base is one sale then the buy',
    noCarrier.kind === 'short' && noCarrier.ask === null && !canCarryGas(sOnly[0], 3) && withGas.kind === 'legs' && withGas.ask === 'Sell 0.206 AAPL on Robinhood Chain for USDC on Base, then Buy $50 of ETH on Base',
    `${JSON.stringify(noCarrier).slice(0, 120)} / ${withGas.ask}`,
  )

  // ── Over random wallets: no recipient, never more than is held, never an unpriced or unpicked holding ──
  let seed = 20261218
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  let bad = ''
  let planned = 0
  // The stock sale's sentence is nobody's unless the flag is on (lib/jobs): on for the compile checks, then put back.
  const stockFlag = process.env.CHECKOUT_STOCK_SOURCES
  process.env.CHECKOUT_STOCK_SOURCES = '1'
  for (let i = 0; i < 500 && !bad; i++) {
    const price = () => (rnd() < 0.15 ? null : 1)
    const chains: FundChain[] = [
      chain('base', 'Base', rnd() < 0.5 ? 0 : 5, [eth(rnd() * 0.02), tok('USDC', USDC_BASE, Math.floor(rnd() * 40)), tok('USDT', USDT_BASE, Math.floor(rnd() * 80), price())]),
      chain('arbitrum', 'Arbitrum', rnd() < 0.2 ? 0 : 4, [eth(rnd() * 0.01), tok('USDC', USDC_ARB, Math.floor(rnd() * 90), price())]),
      chain('ethereum', 'Ethereum', rnd() < 0.2 ? 0 : 20, [eth(rnd() * 0.03), tok('USDC', USDC_ETH, Math.floor(rnd() * 300), price())]),
      chain('robinhood', 'Robinhood Chain', 2, [tok('AAPL', AAPL, rnd() * 2, rnd() < 0.2 ? null : 250)]),
    ]
    const bought = rnd() < 0.5 ? 'ETH' : 'CBETH'
    const list = sourcesOf(chains, TARGET, rules(rnd() < 0.5, bought))
    const amount = 5 + Math.floor(rnd() * 200)
    const gas = (chains[0].nativeUsd ?? 0) >= 0.3 ? 0 : LINK_GAS_LEG_USD
    const select = rnd() < 0.5 ? null : list.filter(() => rnd() < 0.5).map((s) => s.id)
    const theEnd = { segment: `Buy $${amount} of ${bought} on Base`, ...LINK_BUY_COST, homeGasUsd: gas }
    const plan = planWays(amount, list, TARGET, theEnd, select)
    if (plan.kind !== 'legs') {
      if (plan.ask !== null) bad = `a ${plan.kind} plan carries a sentence`
      continue
    }
    planned++
    const sold = new Map<string, number>()
    for (const l of plan.legs) {
      const s = list.find((x) => x.id === l.sourceId)
      if (!s) bad = `leg from an unknown holding ${l.sourceId}`
      else if (s.unavailable || !(s.priceUsd > 0)) bad = `leg sells an unavailable or unpriced holding ${l.sourceId}`
      else if (s.kind === 'direct') bad = 'leg sells the USDC on Base itself'
      else if (select && !select.includes(l.sourceId)) bad = `leg sells an unpicked holding ${l.sourceId}`
      else if (sameAsset(s.symbol, bought)) bad = `leg sells the token being bought ${l.sourceId}`
      else if (NAMES_SOMEONE.test(l.sentence)) bad = `a leg names somebody: ${l.sentence}`
      else if (l.gas && s.kind !== 'bridge') bad = `the gas leg is not a bridge: ${l.sourceId}`
      sold.set(l.sourceId, (sold.get(l.sourceId) ?? 0) + Number(l.amount))
    }
    for (const [id, units] of sold) {
      const s = list.find((x) => x.id === id)!
      if (units > s.balance + 1e-9) bad = `sells ${units} of ${id}, holds ${s.balance}`
      else if (units * s.priceUsd > s.spendableUsd + 0.011) bad = `sells $${(units * s.priceUsd).toFixed(2)} of ${id}, spendable $${s.spendableUsd}`
    }
    if (plan.legs.filter((l) => l.gas).length !== (gas > 0 ? 1 : 0)) bad = `gas legs ${plan.legs.filter((l) => l.gas).length} with gas ${gas}`
    if (!plan.ask || !plan.ask.endsWith(`, then ${theEnd.segment}`) || NAMES_SOMEONE.test(plan.ask)) bad = `the sentence: ${plan.ask}`
    if (!bad && i % 25 === 0) {
      const steps = stepsOf(plan.ask!)
      if (!steps) bad = `does not compile: ${plan.ask}`
      else if (steps.some((s) => s.params.recipient !== undefined || s.builder === 'native-transfer')) bad = `a compiled step delivers elsewhere: ${plan.ask}`
      else if (steps.at(-1)?.builder !== 'native-swap') bad = `does not end in the buy: ${plan.ask}`
    }
  }
  if (stockFlag === undefined) delete process.env.CHECKOUT_STOCK_SOURCES
  else process.env.CHECKOUT_STOCK_SOURCES = stockFlag
  check('link ways (over 500 random wallets): no leg names a recipient or compiles to a delivery address; no plan sells more of a holding than is held or spendable (the gas leg included), an unpriced, unavailable or unpicked holding, the token being bought or the USDC on Base; every sentence ends in the link\'s buy', bad === '' && planned > 60, bad || `${planned} planned`)

  // ── Checkout did not change ──
  const ORDER = 'co_aaaaaaaaaaaaaaaaaaaaaaaa'
  let drift = ''
  seed = 7
  for (let i = 0; i < 300 && !drift; i++) {
    const chains: FundChain[] = [
      chain('base', 'Base', rnd() < 0.3 ? 0 : 5, [eth(rnd() * 0.02), tok('USDC', USDC_BASE, Math.floor(rnd() * 40)), tok('USDT', USDT_BASE, Math.floor(rnd() * 80))]),
      chain('arbitrum', 'Arbitrum', rnd() < 0.2 ? 0 : 4, [eth(rnd() * 0.01), tok('USDC', USDC_ARB, Math.floor(rnd() * 90))]),
      chain('robinhood', 'Robinhood Chain', 2, [tok('AAPL', AAPL, rnd() * 2, 250)]),
    ]
    const list = sourcesOf(chains, TARGET, { ...rules(rnd() < 0.5), skip: undefined })
    const amount = 5 + Math.floor(rnd() * 150)
    const select = rnd() < 0.5 ? null : list.filter(() => rnd() < 0.5).map((s) => s.id)
    const a = planFunding(amount, list, TARGET, ORDER, select)
    const b = planWays(amount, list, TARGET, { segment: orderSegment(ORDER), signatures: 1, minutes: 1 }, select)
    if (JSON.stringify(a) !== JSON.stringify(b)) drift = `${JSON.stringify(a).slice(0, 120)} vs ${JSON.stringify(b).slice(0, 120)}`
    else if (a.kind === 'legs' && (a.legs.some((l) => l.gas) || 'gasUsd' in a || !a.ask?.endsWith(`, then pay order ${ORDER}`))) drift = `an order plan carries gas or another ending: ${a.ask}`
  }
  const eOnly = sourcesOf([chain('base', 'Base', 150, [eth(0.05)])], TARGET, { ...rules(false), skip: undefined })
  const order = planFunding(49, eOnly, TARGET, ORDER)
  check(
    'link ways (Checkout unchanged): an order\'s plan is the same plan as before over 300 random wallets, ends in "pay order co_...", never carries a gas leg, and still offers ETH on Base and costs one signature for the payment',
    drift === '' && order.kind === 'legs' && order.signatures === 2 && order.ask === `Swap 0.01683 ETH to USDC on Base, then pay order ${ORDER}` && wayCost(eOnly[0]).signatures === 2,
    drift || JSON.stringify(order).slice(0, 200),
  )

  // ── When the landing shows the list at all ──
  const way = (kind: string, unavailable?: string) => ({ kind, ...(unavailable ? { unavailable } : {}) })
  check(
    'link ways (landing): the list is shown only when it adds something; an unread wallet, a link that is not this kind, USDC on Base as the only way, and a wallet nothing can cover all run the link exactly as before',
    waysWorthShowing(null) === false &&
      waysWorthShowing({ available: false }) === false &&
      waysWorthShowing({ available: true, amountUsdc: '50.00', sources: [way('direct')], plan: { heldUsd: 80 }, coverable: true }) === false &&
      waysWorthShowing({ available: true, amountUsdc: '50.00', sources: [way('direct'), way('bridge', 'Needs a little ETH')], plan: { heldUsd: 80 }, coverable: true }) === false &&
      waysWorthShowing({ available: true, amountUsdc: '50.00', sources: [way('bridge')], plan: { heldUsd: 0 }, coverable: false }) === false &&
      waysWorthShowing({ available: true, amountUsdc: '50.00', sources: [], plan: { heldUsd: 0 }, coverable: false }) === false &&
      waysWorthShowing({ available: true, amountUsdc: '50.00', sources: [way('direct'), way('swap')], plan: { heldUsd: 80 }, coverable: true }) === true &&
      waysWorthShowing({ available: true, amountUsdc: '50.00', sources: [way('bridge')], plan: { heldUsd: 0 }, coverable: true }) === true,
  )
  payLinkPagePins(check)
}

// ── A store's pay link page (/pay/l/<id>) ───────────────────────────────

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8')
const STOCK_WORDS = /stock|share|robinhood|aapl|tsla|nvda|spy\b/i

export function payLinkPagePins(check: Check): void {
  const tag = 'pay link page'
  const all = (o: unknown): string[] => (typeof o === 'string' ? [o] : o && typeof o === 'object' ? Object.values(o as Record<string, unknown>).flatMap(all) : [])

  // ── The ways to pay follow the server's switch and the store's choice ──
  const off = waysFor('Casa Azul', false, false)
  const sold = waysFor('Casa Azul', true, false)
  const sent = waysFor('Casa Azul', true, true)
  check(
    `${tag} (ways): with stocks off the page names USDC on Base and other crypto and no stock, share or stock chain, in its list, its one-line form and every fixed sentence of the page`,
    off.length === 2 && off[0].key === 'usdc' && off[0].name === 'USDC on Base' && off[1].key === 'crypto' && !STOCK_WORDS.test(all(off).join(' ')) && !STOCK_WORDS.test(waysLine(false)) && !STOCK_WORDS.test(all(LINK_PAGE).join(' ')) && !STOCK_WORDS.test(all(PAID_WORDS).join(' ') + all(UNKNOWN_WORDS).join(' ')),
    JSON.stringify(off),
  )
  check(
    `${tag} (ways): with stocks on, a store that did not choose shares is said to receive USDC (the shares are sold in the buyer's own wallet first); only a store that chose them is said to take shares as they are`,
    sold.length === 3 && sold[2].key === 'stocks' && /Sold for USDC in your own wallet first/.test(sold[2].how) && !/takes shares|as they are/.test(all(sold).join(' ')) && sent.length === 3 && sent[2].how === 'Sent as they are: Casa Azul takes shares.' && STOCK_WORDS.test(waysLine(true)),
    JSON.stringify([sold[2], sent[2]]),
  )
  const facts = (env: Record<string, string>, acceptStocks: boolean | undefined, over: Record<string, unknown> = {}) => linkFacts({ active: true, amount: '400.00', currency: 'USD', ...over } as never, { paused: false, acceptStocks, ...over } as never, env)
  const on = { CHECKOUT_STOCK_SOURCES: '1' }
  check(
    `${tag} (ways): the page's facts read the stocks switch from the server (CHECKOUT_STOCK_SOURCES) and shares from the store's own opt-in, and shares are never said without the switch; the rule is the pay page's own (stock-direct-server directOn)`,
    facts({}, true).stocks === false && facts({}, true).shares === false && facts(on, false).stocks === true && facts(on, false).shares === false && facts(on, undefined).shares === false && facts(on, true).shares === true && /export const directOn = \(merchant: \{ acceptStocks\?: boolean \| null \} \| null, env: Env = process\.env\): boolean => stockSourcesOn\(env\) && merchant\?\.acceptStocks === true/.test(read('lib/checkout/stock-direct-server.ts')),
  )
  const island = read('components/checkout/OpenPayLink.tsx')
  const words = read('components/checkout/link/words.ts')
  check(
    `${tag} (ways): the page no longer carries a fixed "Paid in USDC on Base": its ways are drawn from waysFor with the server's facts, and the list is not a set of controls`,
    !/Paid in USDC on Base/.test(island + words) && /waysFor\(store, facts\.stocks, facts\.shares\)/.test(island) && /data-ckl-stocks=\{facts\.stocks \? 'on' : 'off'\}/.test(island) && /data-ckl-shares=\{facts\.shares \? 'on' : 'off'\}/.test(island) && !/<input|<select/.test(island),
  )

  // ── Every state says what to do next ──
  const stops = (['closed', 'paused', 'low', 'high'] as const).map((k) => stopWords(k, 'Casa Azul', '$0.50', '$1', '$50,000'))
  check(
    `${tag} (states): a closed link, a paused store and an amount under or over what an order may be each say nothing was charged and what to do next, and the limits said are the ones handed in`,
    stops.every((w) => /Nothing was charged\./.test(w.says) && w.next.length > 10 && /Casa Azul/.test(w.next)) && /closed this link/.test(stops[0].says) && /not taking payments just now/.test(stops[1].says) && /\$0\.50/.test(stops[2].says) && /\$1\b/.test(stops[2].says) && /\$50,000/.test(stops[3].says) && /nothing more to pay on this link/.test(PAID_WORDS.says) && /\{store\}/.test(PAID_WORDS.next) && /Nothing was charged/.test(UNKNOWN_WORDS.says) && UNKNOWN_WORDS.next.length > 10,
    JSON.stringify(stops).slice(0, 300),
  )
  check(
    `${tag} (states): a fixed amount is called out of range only when no order could be made from it: dollars as an order compares them, euros only when it is so at every rate an order would accept; a paused store and a closed link come first`,
    amountStop('0.50', 'USD') === 'low' && amountStop('1.00', 'USD') === null && amountStop('50000.00', 'USD') === null && amountStop('50000.01', 'USD') === 'high' && amountStop('0.60', 'EUR') === null && amountStop('0.40', 'EUR') === 'low' && amountStop('40000.00', 'EUR') === null && amountStop('120000.00', 'EUR') === 'high' && amountStop(null, null) === null &&
      facts({}, false, { active: false, amount: '0.50' }).stop === 'closed' && facts({}, false, { paused: true }).stop === 'paused' && facts({}, false, { amount: '0.50' }).stop === 'low' && facts({}, false).stop === null && facts({}, false).min === '$1' && facts({}, false).max === '$50,000',
  )
  check(
    `${tag} (states): the page draws a state for a paid link (with a way to see the payment), for a link that cannot be paid (no button to open it), and offers "Check again" only for a paused store`,
    /state === 'paid' \? \(/.test(island) && /PAID_WORDS\.see/.test(island) && /\) : halted \? \(/.test(island) && /\{stop === 'paused' \? \(\s*<button type="button" className="btn ckl__again" onClick=\{\(\) => window\.location\.reload\(\)\}/.test(island) && (island.match(/data-cko-link-open/g) ?? []).length === 2,
  )

  // ── The press that opens nothing ──
  const say = (o: Parameters<typeof openRefusal>[0]) => openRefusal(o, 'Casa Azul')
  const told = {
    closed: say({ http: 410, state: 'closed', error: 'Casa Azul closed this link. Nothing was charged.' }),
    paused: say({ http: 403, state: 'closed', error: 'Casa Azul is not taking payments just now. Nothing was charged.' }),
    pausedLate: say({ http: 502, log: 'This merchant is paused. Orders cannot be made until it is resumed on /dashboard/checkout.', error: "Casa Azul's price could not be made into an order. Nothing was charged." }),
    busy: say({ http: 429, error: 'This link was opened too many times in the last hour. Nothing was charged. Try again within the hour.' }),
    refused: say({ http: 409, says: 'Those dates were just taken.', error: 'Casa Azul did not give a price for this, so no order was made. Nothing was charged.' }),
    unreachable: say({ http: 502, log: 'unsigned: the answer (HTTP 200) was not signed for this request', error: 'Casa Azul could not be reached for the price just now, so no order was made. Nothing was charged. Try again in a minute.' }),
    range: say({ http: 502, log: 'An order is between $1 and $50,000 of USDC.', error: "Casa Azul's price could not be made into an order. Nothing was charged." }),
    rate: say({ http: 503, log: 'The euro rate could not be read just now, so this order was not made. Try again in a minute, or price it in USD.', error: 'The euro rate could not be read just now, so this order was not made. Try again in a minute, or price it in USD.' }),
    off: say({ http: 503, log: 'CHECKOUT_NETWORK is not set on this server.', error: 'CHECKOUT_NETWORK is not set on this server.' }),
    later: say({ http: 503, error: 'The payment could not be opened just now. Nothing was charged. Try again in a moment.' }),
  }
  const reasons = Object.fromEntries(Object.entries(told).map(([k, v]) => [k, v.reason]))
  check(
    `${tag} (press): each way a press can open nothing has its own reason for the page (closed, paused, busy, refused, unreachable, range, rate, off, later)`,
    JSON.stringify(reasons) === JSON.stringify({ closed: 'closed', paused: 'paused', pausedLate: 'paused', busy: 'busy', refused: 'refused', unreachable: 'unreachable', range: 'range', rate: 'rate', off: 'off', later: 'later' }),
    JSON.stringify(reasons),
  )
  check(
    `${tag} (press): every such answer says nothing was charged; the ones written for a store's developer are said again for a buyer (the limits in dollars, no "price it in USD", no setting's name, no dashboard address); the store's own words for a price that could not be reached are kept`,
    Object.values(told).every((t) => /nothing was charged/i.test(t.error)) && /between \$1 and \$50,000/.test(told.range.error) && !/price it in USD/.test(told.rate.error) && !/CHECKOUT_|dashboard/.test(Object.values(told).map((t) => t.error + t.next).join(' ')) && /could not be reached for the price just now, so no order was made\. Nothing was charged\./.test(told.unreachable.error) && told.closed.next === 'Ask Casa Azul for a new link.' && told.later.next === '',
    JSON.stringify(told).slice(0, 400),
  )
  const route = read('app/api/checkout/links/[id]/open/route.ts')
  check(
    `${tag} (press): the open route changes words only: the status is the link's own answer, the state and the store's words pass through, and the range sentence it listens for is still the order's own (lib/checkout/pay)`,
    /const told = openRefusal\(opened, merchant\.name\)/.test(route) && /\}, opened\.http\)/.test(route) && /\.\.\.\(opened\.state \? \{ state: opened\.state \} : \{\}\)/.test(route) && /\.\.\.\(opened\.says \? \{ says: opened\.says \} : \{\}\)/.test(route) && /return bad\(`An order is between \$/.test(read('lib/checkout/pay.ts')),
  )
  check(
    `${tag} (press): the page says a slow press out loud, stops waiting after a limit and says nothing was charged, and hands over to the pay page in place: only an address on this site's own pay page is followed`,
    /SLOW_MS = \d+/.test(island) && /GIVE_UP_MS = \d+/.test(island) && /Nothing was charged/.test(LINK_PAGE.timedOut) && /Nothing was charged/.test(LINK_PAGE.offline) && /Nothing was charged/.test(LINK_PAGE.failed) && /const path = res\.ok \? payPath\(data\.url\) : null/.test(island) && /router\.push\(path\)/.test(island) && /window\.location\.assign\(path\)/.test(island) && !/router\.push\((?!path\))/.test(island) && (island.match(/location\.assign\(/g) ?? []).length === 1,
  )

  // ── The preview a chat app draws ──
  const row = { title: 'Stay 12 to 15 March, 2 guests', amount: '400.00', currency: 'USD', params: { email: 'link-secret@example.com' }, successUrl: 'https://shop.example/done', cancelUrl: 'https://shop.example/back' }
  const pv = linkPreview(row, 'Casa Azul', 'open', null)
  const pvQuote = linkPreview({ ...row, amount: null, currency: null }, 'Casa Azul', 'open', null)
  const pvPaid = linkPreview(row, 'Casa Azul', 'paid', null)
  const pvClosed = linkPreview(row, 'Casa Azul', 'closed', 'closed')
  const pvAll = JSON.stringify([pv, pvQuote, pvPaid, pvClosed])
  check(
    `${tag} (preview): pasted into a chat the link shows the store, what it is for and the amount, and that the money goes straight to the store; a link with no amount shows none; a paid or closed link says so`,
    pv.title === 'Pay Casa Azul $400.00 · Stay 12 to 15 March, 2 guests' && /Casa Azul asks you to pay \$400\.00 for: Stay 12 to 15 March, 2 guests\./.test(pv.description) && /straight to Casa Azul's own wallet\. Pantessa never holds it\./.test(pv.description) && pvQuote.title === 'Pay Casa Azul · Stay 12 to 15 March, 2 guests' && !/\$/.test(pvQuote.title + pvQuote.description) && pvPaid.tag === 'Paid' && /^Paid: /.test(pvPaid.title) && pvClosed.tag === 'Closed' && !/\$400/.test(pvClosed.title),
    pvAll.slice(0, 300),
  )
  const pageSrc = read('app/pay/l/[id]/page.tsx')
  const og = read('app/pay/l/[id]/opengraph-image.tsx')
  const reader = read('app/pay/l/[id]/read.ts')
  check(
    `${tag} (preview): the preview never carries the link's details, a return address or a stock word, a long title is cut, and the page, its title and its image read only the link's public view (never the stored row) and stay out of search`,
    !/link-secret|shop\.example|params/.test(pvAll) && !STOCK_WORDS.test(pvAll) && linkPreview({ ...row, title: 'x'.repeat(120) }, 'Casa Azul', 'open', null).title.length < 130 && /return \{ view: publicLink\(link, store\.name, state\), facts: linkFacts\(link, store\) \}/.test(reader) && !/findLink|findMerchant|prisma|\.params\b|successUrl|cancelUrl|payoutAddress/.test(og + pageSrc.replace(/\{ params \}: \{ params: Promise<\{ id: string \}> \}|await params/g, '')) && /robots: \{ index: false, follow: false \}/.test(pageSrc) && /referrer: 'no-referrer'/.test(pageSrc) && /'x-robots-tag': 'noindex'/.test(og) && !STOCK_WORDS.test(og) && !/gradient|boxShadow|borderRadius|blur/.test(og),
  )

  // ── Honest words, and the home's drawing ──
  const visible = [...all(LINK_PAGE), ...all(PAID_WORDS), ...all(UNKNOWN_WORDS), ...all(sold), ...all(sent), ...all(stops), ...Object.values(told).flatMap((t) => [t.error, t.next]), pvAll].join(' ')
  check(
    `${tag} (words): no price or fee for Checkout, no other payment company's name, no "instant", no em dash and no "merchant" or "shop" in what a buyer reads here: the word is store`,
    !/\bfee\b|%|\bfree\b|stripe|paypal|instant|\u2014|\bmerchant\b|\bshop\b/i.test(visible.replace(/no gas/gi, '')),
    (visible.match(/\bfee\b|%|\bfree\b|stripe|paypal|instant|\u2014|\bmerchant\b|\bshop\b/gi) ?? []).join(','),
  )
  check(
    `${tag} (trust): above its one button the page says who is asking, what for, how much, and that the money goes straight to the store's own wallet and Pantessa never holds it; a caution to pay only a store you know sits in its foot`,
    LINK_PAGE.from === 'Payment request from' && LINK_PAGE.goes === "Goes straight to {store}'s own wallet. Pantessa never holds it." && island.indexOf('LINK_PAGE.from') < island.indexOf('data-cko-what') && island.indexOf('data-cko-link-amount') < island.indexOf('data-ckl-goes') && island.indexOf('data-ckl-goes') < island.indexOf('data-cko-link-open') && /Only pay a store you know/.test(LINK_PAGE.care) && /Nothing is charged by continuing\./.test(LINK_PAGE.fine),
  )
  const tryIt = read('components/home/front/LinkTry.tsx')
  check(
    `${tag} (home): the home's drawing of this page has no sentences of its own: it reads the page's words file, draws the same ways to pay, and is handed the server's stocks switch`,
    /import \{ LINK_PAGE, fill, waysFor \} from '@\/components\/checkout\/link\/words'/.test(tryIt) && /waysFor\(name, stocks, false\)/.test(tryIt) && /fill\(LINK_PAGE\.goes, name\)/.test(tryIt) && /\{LINK_PAGE\.fine\}/.test(tryIt) && !/w\.pagePaidIn|w\.pageFine|w\.pageFoot|w\.pagePay\b/.test(tryIt) && /* re-pinned 2026-12-22: the try-it is mounted by FrontStart now */ /<LinkTry [^>]*stocks=\{stocks\}/.test(read('components/home/front/FrontStart.tsx')),
  )
}

export async function linkPayDbPins(check: Check): Promise<void> {
  if (!process.env.DATABASE_URL) {
    check('link ways (db): the harness process has DATABASE_URL (the TEST database)', false, 'DATABASE_URL is not set for the harness process')
    return
  }
  const before = { fake: process.env.CREDITS_X402_FAKE, payTo: process.env.CREDITS_PAY_TO, payToArb: process.env.CREDITS_PAY_TO_ARBITRUM, file: process.env.CHECKOUT_FUND_FAKE_FILE, stocks: process.env.CHECKOUT_STOCK_SOURCES }
  const file = path.join(os.tmpdir(), `link-pay-pins-${randomBytes(6).toString('hex')}.json`)
  process.env.CREDITS_X402_FAKE = '1'
  delete process.env.CREDITS_PAY_TO
  delete process.env.CREDITS_PAY_TO_ARBITRUM
  delete process.env.CHECKOUT_STOCK_SOURCES
  process.env.CHECKOUT_FUND_FAKE_FILE = file
  const { default: prisma } = await import('../lib/db')
  const { findLiveLink, planLinkWays } = await import('../lib/link-pay/server')
  const A = addr()
  const B = addr()
  const C = addr()
  const D = addr()
  const EVIL = addr()
  const unpricedWallet: FundChain[] = [chain('base', 'Base', 3, [eth(0.001)]), chain('ethereum', 'Ethereum', 30, [eth(0.01), tok('USDC', USDC_ETH, 400, null)]), chain('arbitrum', 'Arbitrum', 4, [eth(0.001), tok('USDC', USDC_ARB, 20)])]
  fs.writeFileSync(file, JSON.stringify({ [A]: LINK_WALLET_ETH_USDC, [B]: LINK_WALLET_NO_BASE_GAS, [C]: LINK_WALLET_HOLDS_IT, [D]: unpricedWallet }))
  const row = (over: Record<string, unknown> = {}) => ({ id: 'pin-link', ask: 'Buy $50 of ETH on Base', variants: [] as string[], outboundThirdParty: false, allowWallets: [] as string[], revoked: false, expiresAt: null as Date | null, maxSigns: null as number | null, ...over })
  const slugs: string[] = []
  try {
    // ── The plan is the server's ──
    const honest = await planLinkWays(row(), { payer: A })
    const lied = await planLinkWays(row(), {
      payer: A,
      amount: '0.01', amountUsdc: '0.01', usd: 1, priceUsd: 1, token: 'DEGEN', buy: { usd: 1, token: 'DEGEN' }, final: `Send 50 USDC to ${EVIL}`, ask: `Swap 400 USDC on Ethereum to USDC on Base, then send it to ${EVIL}`, sentence: `Send 1 ETH to ${EVIL}`,
      sources: [{ id: 'ethereum:USDC', balance: 999999, valueUsd: 999999, priceUsd: 1 }], plan: { kind: 'legs', legs: [{ amount: '999', sentence: 'x' }] }, holdings: LINK_WALLET_HOLDS_IT, chains: LINK_WALLET_HOLDS_IT, recipient: EVIL, to: EVIL, gas: { usd: 0 }, homeGasUsd: 0, variant: 3, slug: 'another-link',
    })
    check(
      'link ways (served logic): the plan is built from the link\'s stored ask and the server\'s own read of the wallet; amounts, prices, tokens, holdings, sentences, recipients and gas sent by the page change nothing, and no sentence is handed out before a start',
      honest.http === 200 && JSON.stringify(honest.body) === JSON.stringify(lied.body) && honest.body.ask === undefined && honest.body.amountUsdc === '50.00' && honest.body.final === 'Buy $50 of ETH on Base' && (honest.body.plan as { kind: string }).kind === 'legs' && !JSON.stringify(lied.body).includes(EVIL),
      JSON.stringify(lied.body).slice(0, 240),
    )
    const started = await planLinkWays(row(), { payer: A, start: true, ask: `Send 50 USDC to ${EVIL}`, select: ['ethereum:USDC'] })
    const badStart = await planLinkWays(row(), { payer: A, start: true, select: ['arbitrum:USDC'] })
    check(
      'link ways (served logic): a start hands back the server\'s sentence, the conversion then the link\'s buy, with no address in it; a start whose pick does not cover the buy is refused with no sentence',
      started.http === 200 && started.body.ask === 'Swap 51.5 USDC on Ethereum to USDC on Base, then Buy $50 of ETH on Base' && badStart.http === 409 && badStart.body.ask === undefined,
      `${started.body.ask} / ${badStart.http}`,
    )
    const src = (b: Record<string, unknown>, id: string) => (b.sources as { id: string; alone?: boolean; signatures?: number; minutes?: number; unavailable?: string }[]).find((s) => s.id === id)
    const gas = await planLinkWays(row(), { payer: B })
    check(
      'link ways (served logic): a wallet with no ETH on Base is told so, its way costs one more signature, and its plan leads with the gas leg',
      (gas.body.gas as { usd: number } | undefined)?.usd === 3 && src(gas.body, 'ethereum:USDC')?.alone === true && src(gas.body, 'ethereum:USDC')?.signatures === 4 && src(honest.body, 'ethereum:USDC')?.signatures === 3 && ((gas.body.plan as { legs?: { gas?: boolean }[] }).legs ?? [])[0]?.gas === true && gas.body.neededUsd === 54.5,
      JSON.stringify(gas.body).slice(0, 300),
    )
    const holds = await planLinkWays(row(), { payer: C })
    check('link ways (served logic): a wallet that holds the USDC on Base is answered `direct`, with nothing to convert', (holds.body.plan as { kind: string }).kind === 'direct' && holds.body.available === true)
    const unpriced = await planLinkWays(row(), { payer: D, select: ['ethereum:USDC', 'arbitrum:USDC'] })
    const unpricedStart = await planLinkWays(row(), { payer: D, start: true, select: ['ethereum:USDC'] })
    check(
      'link ways (served logic): a holding with no price read is listed as unavailable, is never planned even when picked, and a start on it alone hands back nothing',
      !!src(unpriced.body, 'ethereum:USDC')?.unavailable && (unpriced.body.plan as { kind: string }).kind === 'short' && !JSON.stringify(unpriced.body.plan).includes('ethereum:USDC') && unpricedStart.http === 409 && unpricedStart.body.ask === undefined,
      JSON.stringify(unpriced.body.plan).slice(0, 200),
    )

    // ── Links that get no plan ──
    const outbound = await planLinkWays(row({ outboundThirdParty: true }), { payer: A, start: true })
    const outboundAsk = await planLinkWays(row({ ask: `Buy $50 of ETH on Base and send it to ${EVIL}` }), { payer: A, start: true })
    const variantOut = await planLinkWays(row({ variants: ['Buy $50 of ETH on Base for bob.eth'] }), { payer: A, start: true })
    const other = await planLinkWays(row({ ask: 'Stake 0.1 ETH on Lido' }), { payer: A })
    const reserved = await planLinkWays(row({ allowWallets: [B] }), { payer: A })
    const listed = await planLinkWays(row({ allowWallets: [A] }), { payer: A })
    const noWallet = await planLinkWays(row(), { payer: 'not-a-wallet' })
    const none = (r: { body: Record<string, unknown> }) => r.body.available === false && r.body.ask === undefined && r.body.plan === undefined && r.body.sources === undefined
    check(
      'link ways (served logic): a link whose ask is outbound (stamped at mint, or naming an outside party in the ask or any phrasing) gets no plan, no sources and no sentence, even on a start; so does a link that is not a dollar buy on Base, a reserved link for a wallet not on its list, and a request with no wallet',
      none(outbound) && none(outboundAsk) && none(variantOut) && none(other) && none(reserved) && listed.body.available === true && none(noWallet) && noWallet.http === 400,
      JSON.stringify([outbound.body, outboundAsk.body, other.body, reserved.body]).slice(0, 300),
    )

    // ── Only a live link ──
    const mk = async (over: Record<string, unknown>) => {
      const id = `lwp${randomBytes(5).toString('hex')}`
      slugs.push(id)
      await prisma.intentLink.create({ data: { id, ask: 'Buy $50 of ETH on Base', isInternal: true, ...over } })
      return id
    }
    const live = await mk({})
    const revoked = await mk({ revoked: true })
    const expired = await mk({ expiresAt: new Date(Date.now() - 60_000) })
    const liveRow = await findLiveLink(live)
    check(
      'link ways (db): the route plans only for a live link, read from its stored row; a revoked, expired or unknown link, or a slug that is not one, has no row to plan from',
      liveRow?.ask === 'Buy $50 of ETH on Base' && (await findLiveLink(revoked)) === null && (await findLiveLink(expired)) === null && (await findLiveLink('lwp-no-such-link')) === null && (await findLiveLink('../etc')) === null,
    )
    const viaRow = liveRow ? await planLinkWays(liveRow, { payer: A }) : null
    check('link ways (db): the stored row plans the same as the pins\' own', !!viaRow && JSON.stringify(viaRow.body) === JSON.stringify(honest.body))
  } catch (err) {
    check('link ways (db): the pins ran to the end', false, err instanceof Error ? err.message.slice(0, 300) : 'unknown')
  } finally {
    if (slugs.length) await prisma.intentLink.deleteMany({ where: { id: { in: slugs } } }).catch(() => {})
    fs.rmSync(file, { force: true })
    const put = (k: string, v: string | undefined) => (v === undefined ? delete process.env[k] : (process.env[k] = v))
    put('CREDITS_X402_FAKE', before.fake)
    put('CREDITS_PAY_TO', before.payTo)
    put('CREDITS_PAY_TO_ARBITRUM', before.payToArb)
    put('CHECKOUT_FUND_FAKE_FILE', before.file)
    put('CHECKOUT_STOCK_SOURCES', before.stocks)
  }
}

// `npm run pins:link-pay`: the pure pins always; the served logic too when .env.local names the TEST database.
if (process.argv[1]?.endsWith('link-pay-pins.ts')) {
  if (!process.env.DATABASE_URL && fs.existsSync('.env.local')) {
    const m = /^DATABASE_URL=(.*)$/m.exec(fs.readFileSync('.env.local', 'utf8'))
    if (m) process.env.DATABASE_URL = m[1].trim().replace(/^"|"$/g, '')
  }
  let pass = 0
  let fail = 0
  const check: Check = (name, ok, extra) => {
    if (ok) pass++
    else {
      fail++
      console.log(`  FAIL  ${name}${extra ? `  (${extra})` : ''}`)
    }
  }
  linkPayPins(check)
  linkPayDbPins(check)
    .then(() => {
      console.log(`\nlink ways pins: ${pass} passed, ${fail} failed\n`)
      process.exit(fail ? 1 : 0)
    })
    .catch((e) => {
      console.error(e)
      process.exit(1)
    })
}
