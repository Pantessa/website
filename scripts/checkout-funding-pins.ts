// Pantessa Checkout step 3, "pay with anything you hold" (lib/checkout/funding, 2026-12-18): its pins.
//
//   checkoutFundingPins     pure: what is offered, what the plan sells, the sentences and what they compile to, the
//                           stock sale's judgement, the funding state.
//   checkoutFundingDbPins   in this process, against the TEST database and the payment double (no money, no network,
//                           no chain): the plan is the server's whatever the page sends, the hold is extended once,
//                           a funding order expires, the job's pay step is finished only by the order's own row.
// Called by `npm run test:api` and by `npm run pins:checkout`. The page pressed in a browser is scripts/checkout-drive.mjs.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { encodeFunctionData, erc20Abi } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { compileJobAsk } from '../lib/jobs'
import { arrivalAllowed, arrivalTextProblem } from '../lib/arrival-fence'
import { outboundToThirdParty } from '../lib/content-origin'
import { FUND_PAD, type FundChain, type FundTarget } from '../lib/crypto-pay/fund-ask'
import { MAX_LEGS, STOCK_NOTICE, neededUsd, planFunding, selectionOf, sourcesOf, wayCost, type SourceRules } from '../lib/checkout/funding'
import { ORDER_STEP_BUILDER, STOCK_EXIT_BUILDER, checkoutOrderOf, orderSegment, orderStepArtifact, parseOrderSegment, parseStockExitSegment } from '../lib/checkout/order-step'
import { STOCK_EXIT_OFF, buildStockExit, judgeStockExit } from '../lib/checkout/stock-exit'
import * as spec from '../lib/checkout/spec'
import type { LifiBridgeExpectations, LifiBridgeStep } from '../lib/lifi-bridge'
import { signedPayment } from './checkout-harness-pins'

type Check = (name: string, ok: boolean, extra?: string) => void

const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const USDC_ARB = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
const USDC_OP = '0x0b2c639c533813f4aa9d7837caf62653d097ff85'
const AAPL = '0xaf3d76f1834a1d425780943c99ea8a608f8a93f9'
const TARGET: FundTarget = { symbol: 'USDC', address: USDC_BASE, chainKey: 'base', chainName: 'Base' }
const ORDER = 'co_aaaaaaaaaaaaaaaaaaaaaaaa'
const addr = () => privateKeyToAccount(generatePrivateKey()).address.toLowerCase() as `0x${string}`

const CONTRACTS: Record<string, string> = { 'base:USDC': USDC_BASE, 'arbitrum:USDC': USDC_ARB, 'optimism:USDC': USDC_OP, 'base:USDT': `0x${'d1'.repeat(20)}`, 'robinhood:AAPL': AAPL }
const rules = (stocks: boolean): SourceRules => ({ stocks, isStock: (s) => stocks && s === 'AAPL', contractOf: (c, s) => CONTRACTS[`${c}:${s}`] ?? null })

const chain = (key: string, name: string, nativeUsd: number, holdings: FundChain['holdings']): FundChain => ({ key, name, nativeUsd, holdings })
const eth = (units: number, price = 3000) => ({ symbol: 'ETH', address: '', balance: String(units), priceUsd: price, valueUsd: units * price, native: true })
const tok = (symbol: string, address: string, units: number, price: number | null = 1) => ({ symbol, address, balance: String(units), priceUsd: price, valueUsd: price === null ? null : units * price })

// The three wallets of the spec's drive.
export const WALLET_ETH_ONLY: FundChain[] = [chain('base', 'Base', 150, [eth(0.05)])]
export const WALLET_SPLIT_USDC: FundChain[] = [chain('base', 'Base', 3, [eth(0.001)]), chain('arbitrum', 'Arbitrum', 3, [eth(0.001), tok('USDC', USDC_ARB, 30)]), chain('optimism', 'Optimism', 3, [eth(0.001), tok('USDC', USDC_OP, 30)])]
export const WALLET_NOTHING: FundChain[] = [chain('base', 'Base', 1.5, [eth(0.0005), tok('USDC', USDC_BASE, 2)]), chain('arbitrum', 'Arbitrum', 0, [tok('USDC', USDC_ARB, 4)])]

const stepsOf = (ask: string) => {
  const c = compileJobAsk(ask) as { steps?: { kind: string; builder: string; params: Record<string, unknown> }[] } | null
  return c?.steps ?? null
}

export function checkoutFundingPins(check: Check): void {
  // ── What is offered ──
  const mixed: FundChain[] = [
    chain('base', 'Base', 30, [eth(0.01), tok('USDC', USDC_BASE, 5), tok('USDT', CONTRACTS['base:USDT'], 40), tok('USDC', `0x${'66'.repeat(20)}`, 9999), tok('DEGEN', `0x${'77'.repeat(20)}`, 5000, 0.01)]),
    chain('arbitrum', 'Arbitrum', 0, [tok('USDC', USDC_ARB, 50)]),
    chain('optimism', 'Optimism', 3, [eth(0.001), tok('USDC', USDC_OP, 25, null)]),
    chain('polygon', 'Polygon', 5, [tok('USDC', `0x${'88'.repeat(20)}`, 500)]),
    chain('robinhood', 'Robinhood Chain', 2, [tok('AAPL', AAPL, 2, 250), tok('AAPL', `0x${'99'.repeat(20)}`, 50, 250)]),
  ]
  const off = sourcesOf(mixed, TARGET, rules(false))
  const on = sourcesOf(mixed, TARGET, rules(true))
  const ids = (l: typeof off) => l.map((s) => s.id).sort().join(' ')
  check(
    'checkout (funding): what is offered is ETH and the registry\'s own dollar tokens on Base, Arbitrum, Optimism and Ethereum; a token that only wears the name USDC, an unlisted token and a chain outside the list are never offered',
    ids(off) === 'arbitrum:USDC base:ETH base:USDC base:USDT optimism:ETH optimism:USDC' && off.filter((s) => s.id === 'base:USDC').length === 1 && off.find((s) => s.id === 'base:USDC')!.balance === 5,
    ids(off),
  )
  const unpriced = off.find((s) => s.id === 'optimism:USDC')!
  const gasless = off.find((s) => s.id === 'arbitrum:USDC')!
  const planAll = planFunding(200, off, TARGET, ORDER, off.map((s) => s.id))
  check(
    'checkout (funding): a holding whose price was not read is listed as unavailable and never planned, even when ticked; so is one with no gas on its chain',
    !!unpriced.unavailable && unpriced.spendableUsd === 0 && !!gasless.unavailable && (planAll.kind !== 'legs' || planAll.legs.every((l) => l.sourceId !== 'optimism:USDC' && l.sourceId !== 'arbitrum:USDC')),
  )
  check(
    'checkout (funding): a stock is absent from the sources unless CHECKOUT_STOCK_SOURCES=1, and with it only the chain\'s own listed contract is a stock',
    !off.some((s) => s.kind === 'stock') && on.filter((s) => s.kind === 'stock').length === 1 && on.find((s) => s.kind === 'stock')!.balance === 2 && spec.stockSourcesOn({}) === false && spec.stockSourcesOn({ CHECKOUT_STOCK_SOURCES: 'true' }) === false && spec.stockSourcesOn({ CHECKOUT_STOCK_SOURCES: '1' }) === true,
  )

  // ── The three wallets ──
  const a = planFunding(49, sourcesOf(WALLET_ETH_ONLY, TARGET, rules(false)), TARGET, ORDER)
  const aSteps = a.ask ? stepsOf(a.ask) : null
  check(
    'checkout (funding): a wallet with only ETH on Base gets one leg, sized to the amount plus the stated buffer, and it compiles to the existing swap followed by the order\'s pay step',
    a.kind === 'legs' && a.legs.length === 1 && a.legs[0].kind === 'swap' && Math.abs(a.targetUsd - (49 + 49 * FUND_PAD.pct)) < 0.011 && a.legs[0].usd >= a.targetUsd - 0.05 && a.legs[0].usd < a.targetUsd + 1 &&
      a.ask === `Swap ${a.legs[0].amount} ETH to USDC on Base, then pay order ${ORDER}` && !!aSteps && aSteps.map((s) => s.builder).join(' ') === `native-swap ${ORDER_STEP_BUILDER}`,
    a.ask ?? a.kind,
  )
  const b = planFunding(49, sourcesOf(WALLET_SPLIT_USDC, TARGET, rules(false)), TARGET, ORDER)
  const bSteps = b.ask ? stepsOf(b.ask) : null
  check(
    'checkout (funding): USDC split across two chains, each short on its own, is combined: two cross-chain legs, each with its own wait, then the pay step',
    b.kind === 'legs' && b.legs.length === 2 && b.legs.every((l) => l.kind === 'bridge' && Number(l.amount) <= 30) && b.coveredUsd >= b.targetUsd - 0.005 && !!bSteps &&
      bSteps.map((s) => s.builder).join(' ') === `native-cross-chain wait native-cross-chain wait ${ORDER_STEP_BUILDER}`,
    b.ask ?? b.kind,
  )
  const c = planFunding(49, sourcesOf(WALLET_NOTHING, TARGET, rules(false)), TARGET, ORDER)
  check('checkout (funding): a wallet that cannot cover the order is told how much is missing and is given no sentence to sign', c.kind === 'short' && c.ask === null && c.missingUsd > 0 && c.heldUsd === 2, JSON.stringify(c).slice(0, 160))
  const d = planFunding(49, sourcesOf([chain('base', 'Base', 3, [eth(0.001), tok('USDC', USDC_BASE, 49)])], TARGET, rules(false)), TARGET, ORDER)
  check('checkout (funding): a wallet that already holds the USDC gets no plan at all: it just pays', d.kind === 'direct' && d.ask === null)
  // The buyer may pick another way although the USDC would cover it (the list of ways, 2026-12-18).
  const richSrc = sourcesOf([chain('base', 'Base', 150, [eth(0.05), tok('USDC', USDC_BASE, 60)])], TARGET, rules(false))
  const chosen = planFunding(49, richSrc, TARGET, ORDER, ['base:ETH'])
  const unchosen = planFunding(49, richSrc, TARGET, ORDER, [])
  const bogus = planFunding(49, richSrc, TARGET, ORDER, ['base:NOPE', 'base:USDC'])
  check(
    'checkout (funding): a wallet holding the USDC that picks ETH instead gets one conversion for the WHOLE order (plus the buffer), never more than it holds; picking nothing, or only ids that are no usable holding, is the plain payment',
    chosen.kind === 'legs' && chosen.legs.length === 1 && chosen.legs[0].sourceId === 'base:ETH' && chosen.shortUsd === 49 && chosen.targetUsd === neededUsd(49, 60) && chosen.targetUsd === 50.47 && chosen.legs[0].usd <= 150 && /, then pay order co_/.test(chosen.ask ?? '') &&
      unchosen.kind === 'direct' && bogus.kind === 'direct',
    JSON.stringify(chosen).slice(0, 240),
  )
  check(
    'checkout (funding): what one way costs alone counts the payment (USDC on Base is one signature), and the amount converting must bring in is the rest when short, the whole order when not',
    wayCost(richSrc.find((s) => s.kind === 'direct')!).signatures === 1 && wayCost(richSrc.find((s) => s.id === 'base:ETH')!).signatures >= 2 && neededUsd(49, 2) === 48.41 && neededUsd(49, 49) === 50.47,
    `${neededUsd(49, 2)} ${neededUsd(49, 49)}`,
  )

  // ── The plan never sells more than is held, and never more than it needs ──
  let over = ''
  let rng = 7
  const rand = () => (rng = (rng * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 400 && !over; i++) {
    const chains: FundChain[] = ['base', 'arbitrum', 'optimism', 'ethereum'].map((k) => chain(k, k, rand() * 20, [eth(rand() * 0.05, 2000 + rand() * 2000), tok('USDC', CONTRACTS[`${k}:USDC`] ?? `0x${'aa'.repeat(20)}`, rand() * 80)]))
    const src = sourcesOf(chains, TARGET, rules(false))
    const amount = 1 + rand() * 150
    const pick = rand() < 0.5 ? null : src.filter(() => rand() < 0.6).map((s) => s.id)
    const p = planFunding(amount, src, TARGET, ORDER, pick)
    if (p.kind !== 'legs') continue
    if (p.legs.length > MAX_LEGS) over = `more than ${MAX_LEGS} legs`
    if (new Set(p.legs.map((l) => l.sourceId)).size !== p.legs.length) over = 'a holding sold twice'
    for (const l of p.legs) {
      const s = src.find((x) => x.id === l.sourceId)!
      if (Number(l.amount) > s.balance + 1e-12) over = `${l.sourceId} sells ${l.amount} of ${s.balance}`
      if (l.usd > s.spendableUsd + 0.011) over = `${l.sourceId} sells $${l.usd} of $${s.spendableUsd} spendable`
      if (s.unavailable || s.kind === 'direct') over = `${l.sourceId} is not sellable`
      if (pick && !pick.includes(l.sourceId)) over = `${l.sourceId} was not ticked`
    }
    if (p.coveredUsd > p.targetUsd + Math.max(3.1, p.targetUsd * 0.02) * p.legs.length) over = `covers $${p.coveredUsd} for a target of $${p.targetUsd}`
    if (p.coveredUsd + 0.005 < p.targetUsd) over = 'a plan that does not cover its target was offered'
  }
  check('checkout (funding): over 400 random wallets no plan sells more of a holding than is held or spendable, sells an unticked or unavailable holding, sells one twice, or sells far past its target', over === '', over)

  // ── No leg names a recipient; the pay step names no payee ──
  const stockPlan = planFunding(100, sourcesOf([chain('base', 'Base', 2, [eth(0.0006)]), chain('robinhood', 'Robinhood Chain', 2, [tok('AAPL', AAPL, 2, 250)])], TARGET, rules(true)), TARGET, ORDER)
  const everyAsk = [a.ask, b.ask, stockPlan.ask].filter((x): x is string => !!x)
  process.env.CHECKOUT_STOCK_SOURCES = '1'
  const everyStep = everyAsk.flatMap((x) => stepsOf(x) ?? [])
  const last = everyAsk.map((x) => (stepsOf(x) ?? []).at(-1))
  delete process.env.CHECKOUT_STOCK_SOURCES
  const naming = /recipient|payto|pay_to|payout|payee|receiver|toaddress|destinationaddress/i
  check(
    'checkout (funding): no sentence of any plan holds an address, and no compiled step carries a recipient, a payee or an address of any kind: every leg is delivered to the wallet that signs it',
    everyAsk.length === 3 && everyAsk.every((x) => !/0x[0-9a-f]/i.test(x) && /^[\x20-\x7e]+$/.test(x)) && everyStep.length >= 8 && everyStep.every((s) => !naming.test(JSON.stringify(s.params)) && !/0x[0-9a-fA-F]{40}/.test(JSON.stringify(s.params))),
  )
  check(
    'checkout (funding): the last step of every plan is the order\'s pay step, and its only parameter is the order id',
    last.every((s) => s?.builder === ORDER_STEP_BUILDER && s.kind === 'sign' && JSON.stringify(s.params) === JSON.stringify({ orderId: ORDER })),
  )
  const stockOffSteps = stockPlan.ask ? stepsOf(stockPlan.ask) : null
  process.env.CHECKOUT_STOCK_SOURCES = '1'
  const stockSteps = stockPlan.ask ? stepsOf(stockPlan.ask) : null
  delete process.env.CHECKOUT_STOCK_SOURCES
  check(
    'checkout (funding): a stock is sold with its own sentence, which compiles to the guarded stock sale, a wait for the USDC on Base, then the pay step, and compiles to no stock sale at all with the flag unset; the plain-words notice names the sale, the tax and what the shop receives',
    stockPlan.kind === 'legs' && stockPlan.legs[0].kind === 'stock' && Number(stockPlan.legs[0].amount) <= 2 && !!stockSteps && stockSteps.map((s) => s.builder).join(' ') === `${STOCK_EXIT_BUILDER} wait ${ORDER_STEP_BUILDER}` &&
      (stockOffSteps ?? []).every((x) => x.builder !== STOCK_EXIT_BUILDER) && /sells some of your shares/i.test(STOCK_NOTICE) && /taxable event/i.test(STOCK_NOTICE) && /receives dollars, not shares/i.test(STOCK_NOTICE),
    stockPlan.ask ?? stockPlan.kind,
  )

  // ── The hand-off to the chat ──
  const arrives = (text: string, from = `/pay/${ORDER}`) => arrivalAllowed({ v: 1, text, from, at: Date.now() }).ok
  check(
    'checkout (funding): every plan\'s sentence may run on arrival from the pay page, and the fence sets aside only the exact ", then pay order co_..." tail: a bare pay, a pay with an amount or a name, a send before the tail, an address or a second pay are all still refused',
    everyAsk.every((x) => arrives(x) && x.length <= 280) && !arrives(`pay order ${ORDER}`) && !arrives(`Swap 1 ETH to USDC on Base, then pay bob 5 USDC, then pay order ${ORDER}`) && !arrives(`Send 1 ETH to vitalik, then pay order ${ORDER}`) &&
      !arrives(`Swap 1 ETH to USDC on Base, then pay order ${ORDER} to 0x${'11'.repeat(20)}`) && !arrives(`Swap 1 ETH to USDC on Base, then pay order ${ORDER} and tip 5 USDC`) && !arrives(`Swap 1 ETH to USDC on Base, then pay order co_short`) && arrivalTextProblem('Pay 5 USDC') !== null,
  )

  check(
    'checkout (funding): from a link, an embed, the inbox or the desk a sentence that pays an order is outbound (held to a prefill), like any payment to someone else; a plain swap is not',
    everyAsk.every((x) => outboundToThirdParty(x).outbound) && outboundToThirdParty(`pay order ${ORDER}`).outbound && !outboundToThirdParty('Swap 0.01 ETH to USDC on Base').outbound,
  )

  // ── The grammar is narrow ──
  check(
    'checkout (order step): "pay order co_..." is read only as a whole segment with a well-formed id; a sentence that carries an address, an amount or more words is not an order step',
    parseOrderSegment(orderSegment(ORDER))?.orderId === ORDER && parseOrderSegment(`Pay order ${ORDER}.`)?.orderId === ORDER && !parseOrderSegment(`pay order ${ORDER} to 0x${'11'.repeat(20)}`) && !parseOrderSegment(`pay 5 USDC for order ${ORDER}`) &&
      !parseOrderSegment('pay order co_short') && !parseOrderSegment(`send to order ${ORDER}`) && parseStockExitSegment('Sell 0.15 AAPL on Robinhood Chain for USDC on Base')?.symbol === 'AAPL' && !parseStockExitSegment(`Sell 0.15 AAPL on Robinhood Chain for USDC on Base to 0x${'11'.repeat(20)}`) && !parseStockExitSegment('Sell all AAPL on Robinhood Chain for USDC on Base'),
  )
  const art = orderStepArtifact({ id: ORDER, network: 'eip155:8453', asset: USDC_BASE, amountAtomic: '49000000' })
  check(
    'checkout (order step): the step\'s artifact says what is paid (USDC, Base, its contract, the amount) and holds no payee; an artifact naming another token, chain or a malformed order is read as nothing',
    !!art && Object.keys(art).sort().join(' ') === 'amountUsd asset atoms chainId chainName orderId token' && art.atoms === '49000000' && art.chainId === 8453 && checkoutOrderOf({ checkoutOrder: art })?.orderId === ORDER &&
      checkoutOrderOf({ checkoutOrder: { ...art, asset: USDC_ARB } }) === null && checkoutOrderOf({ checkoutOrder: { ...art, chainId: 1 } }) === null && checkoutOrderOf({ checkoutOrder: { ...art, orderId: 'co_x' } }) === null && checkoutOrderOf({ checkoutOrder: { ...art, atoms: '0' } }) === null &&
      orderStepArtifact({ id: ORDER, network: 'eip155:8453', asset: USDC_ARB, amountAtomic: '49000000' }) === null,
  )
  check('checkout (funding): the ticks the page sends are kept only as well-formed ids, never as amounts or addresses', JSON.stringify(selectionOf(['base:ETH', 'base:ETH', '0xabc', 5, { id: 'x' }, 'arbitrum:USDC:99', 'ARBITRUM:usdc'])) === '["base:ETH"]' && selectionOf('base:ETH') === null)

  // ── The stock sale's judgement ──
  const from = addr()
  const ROUTER = '0xB477751B76CF82d00a686A1232f5fCD772414Af3'
  const sellAtoms = BigInt('150000000000000000')
  const exp: LifiBridgeExpectations = { originChainId: 4663, destinationChainId: 8453, routers: [ROUTER], approvalAddress: ROUTER, sellToken: AAPL, sellAtoms, destinationToken: USDC_BASE, from }
  const quote = (over: { toAddress?: string; to?: string; min?: string; value?: string; toToken?: string; approval?: string } = {}) => ({
    action: { fromToken: { address: AAPL }, toToken: { address: over.toToken ?? USDC_BASE }, fromAmount: sellAtoms.toString(), fromChainId: 4663, toChainId: 8453, toAddress: over.toAddress ?? from },
    estimate: { fromAmount: sellAtoms.toString(), toAmountMin: over.min ?? '37200000', approvalAddress: over.approval ?? ROUTER },
    transactionRequest: { to: over.to ?? ROUTER, data: `0x${'ab'.repeat(120)}`, value: over.value ?? '0', chainId: 4663 },
  })
  const stepsFor = (q: ReturnType<typeof quote>): LifiBridgeStep[] => [
    { label: 'approve', title: 'approve', tx: { to: AAPL, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [q.estimate.approvalAddress as `0x${string}`, sellAtoms] }), value: '0', chainId: 4663, action: 'approve' } },
    { label: 'sell', title: 'sell', tx: { to: q.transactionRequest.to, data: q.transactionRequest.data, value: q.transactionRequest.value, chainId: 4663, action: 'bridge' } },
  ]
  const judge = (over: Parameters<typeof quote>[0] = {}, tape = 250) => {
    const q = quote(over)
    return judgeStockExit(q as never, stepsFor(q), { ...exp, approvalAddress: q.estimate.approvalAddress }, tape, 0.15)
  }
  const EVIL = addr()
  check(
    'checkout (stock sale): a route that delivers to the seller through the pinned router at a fair price passes; one that delivers anywhere else, uses another router or spender, pays another token, carries native value, or guarantees too little against the tape is refused',
    judge().length === 0 && judge({ toAddress: EVIL }).some((r) => /third-party destination/.test(r)) && judge({ to: EVIL }).length > 0 && judge({ approval: EVIL }).length > 0 && judge({ toToken: USDC_ARB }).length > 0 && judge({ value: '1' }).length > 0 &&
      judge({ min: '30000000' }).some((r) => /too far under/.test(r)) && judge({}, 0).some((r) => /could not be priced/.test(r)),
    judge().join(' | '),
  )

  // ── The funding state ──
  const t0 = Date.UTC(2026, 11, 18, 12, 0, 0)
  const row = (over: Record<string, unknown> = {}) => ({ status: 'open', createdAt: new Date(t0), expiresAt: new Date(t0 + 900_000), fundingAt: null as Date | null, ...over })
  const funding = row({ fundingAt: new Date(t0 + 60_000), expiresAt: spec.fundingDeadline({ createdAt: new Date(t0) }) })
  check(
    'checkout (funding state): the hold ends 45 minutes after the order was MADE, a fixed point; a funding order is still `open` to its merchant with `funding: true`, reads `funding` to the buyer, and is `expired` to both once that point passes',
    spec.FUNDING_CEILING_SECONDS === 2700 && spec.fundingDeadline({ createdAt: new Date(t0) }).getTime() === t0 + 2_700_000 && spec.statusOf(funding as never, t0 + 2_000_000) === 'open' && spec.isFunding(funding as never, t0 + 2_000_000) &&
      !spec.isFunding(row() as never, t0 + 1000) && spec.statusOf(funding as never, t0 + 2_700_000) === 'expired' && !spec.isFunding(funding as never, t0 + 2_700_001) && !spec.isFunding({ ...funding, status: 'paid' } as never, t0 + 1000),
  )
}

export async function checkoutFundingDbPins(check: Check): Promise<void> {
  if (!process.env.DATABASE_URL) {
    check('checkout (funding, db): the harness process has DATABASE_URL (the TEST database)', false, 'DATABASE_URL is not set for the harness process')
    return
  }
  const before = { fake: process.env.CREDITS_X402_FAKE, payTo: process.env.CREDITS_PAY_TO, payToArb: process.env.CREDITS_PAY_TO_ARBITRUM, net: process.env.CHECKOUT_X402_NETWORK, file: process.env.CHECKOUT_FUND_FAKE_FILE, stocks: process.env.CHECKOUT_STOCK_SOURCES }
  const file = path.join(os.tmpdir(), `checkout-fund-pins-${randomBytes(6).toString('hex')}.json`)
  process.env.CREDITS_X402_FAKE = '1'
  delete process.env.CREDITS_PAY_TO
  delete process.env.CREDITS_PAY_TO_ARBITRUM
  delete process.env.CHECKOUT_X402_NETWORK
  delete process.env.CHECKOUT_STOCK_SOURCES
  process.env.CHECKOUT_FUND_FAKE_FILE = file
  const { default: prisma } = await import('../lib/db')
  const pay = await import('../lib/checkout/pay')
  const { fundOrder } = await import('../lib/checkout/fund-server')
  const { createJob, advanceJob, getJobWithSteps, completeSignStep } = await import('../lib/jobs-runner')
  type Reader = import('../lib/affordability').BalanceReader
  const holding = (usdc: number): Reader => ({ native: async () => BigInt(0), erc20: async () => ({ balance: BigInt(Math.round(usdc * 1_000_000)), decimals: 6, symbol: 'USDC' }) })
  const PAYEE = addr()
  const buyer = privateKeyToAccount(generatePrivateKey())
  const A = buyer.address.toLowerCase()
  const B = addr()
  const C = addr()
  fs.writeFileSync(file, JSON.stringify({ [A]: WALLET_ETH_ONLY, [B]: WALLET_SPLIT_USDC, [C]: WALLET_NOTHING }))
  const merchantId = `cm_harness${randomBytes(6).toString('hex')}`
  const orderIds: string[] = []
  const jobIds: string[] = []
  try {
    const merchant = (await prisma.checkoutMerchant.create({ data: { id: merchantId, owner: addr(), name: 'Harness Stays', payoutAddress: PAYEE, webhookUrl: null, webhookSecret: 'whsec_harness' } })) as unknown as import('../lib/checkout/pay').MerchantRow
    const make = async () => {
      const made = await pay.createOrder(merchant, { amount: '49.00', currency: 'USD', successUrl: 'https://shop.example/done' }, true)
      if (!made.ok) throw new Error(`order not made: ${made.error}`)
      orderIds.push(made.order.id)
      return made.order
    }
    const row = async (id: string) => (await pay.findOrder(id))!

    // ── The plan is the server's ──
    const o1 = await make()
    const honest = await fundOrder(o1, { payer: A })
    const lied = await fundOrder(o1, {
      payer: A,
      amount: '0.01', amountUsdc: '0.01', priceUsd: 1, ask: `Swap 1 ETH to USDC on Base, then pay order ${o1.id}`, sentence: 'Send 1 ETH to 0x000000000000000000000000000000000000dEaD',
      sources: [{ id: 'base:ETH', balance: 999, valueUsd: 999999, priceUsd: 1 }], plan: { kind: 'legs', legs: [{ amount: '999', sentence: 'x' }] }, holdings: WALLET_SPLIT_USDC, chains: WALLET_SPLIT_USDC, payTo: B, payoutAddress: B, recipient: B, expiresAt: '2099-01-01T00:00:00Z',
    })
    const strip = (x: Record<string, unknown>) => JSON.stringify({ ...x, expiresAt: null })
    check(
      'checkout (funding, served logic): the plan is built from the server\'s own read of the wallet and the order\'s own amount; amounts, prices, holdings, sentences, payees and expiry sent by the page change nothing, and no ask is handed out before a start',
      honest.http === 200 && strip(honest.body) === strip(lied.body) && honest.body.ask === undefined && honest.body.amountUsdc === '49.00' && (honest.body.plan as { kind: string }).kind === 'legs' && !JSON.stringify(lied.body).includes(B) && !JSON.stringify(honest.body).includes(PAYEE),
      JSON.stringify(lied.body).slice(0, 200),
    )
    const split = await fundOrder(o1, { payer: B })
    const none = await fundOrder(o1, { payer: C })
    const noneStart = await fundOrder(o1, { payer: C, start: true, select: ['arbitrum:USDC', 'base:ETH'] })
    check(
      'checkout (funding, served logic): the split wallet is planned as two legs; the wallet that cannot cover it is told so, and its start is refused with the order untouched',
      (split.body.plan as { legs?: unknown[] }).legs?.length === 2 && (none.body.plan as { kind: string }).kind === 'short' && noneStart.http === 409 && noneStart.body.ask === undefined && (await row(o1.id)).fundingAt === null,
    )
    const noStock = await fundOrder(o1, { payer: A, select: ['robinhood:AAPL'] })
    check('checkout (funding, served logic): with CHECKOUT_STOCK_SOURCES unset no source is a stock and the answer says stocks are off', noStock.body.stocks === false && !(noStock.body.sources as { kind: string }[]).some((s) => s.kind === 'stock'))

    // ── The hold is extended once ──
    const started = await fundOrder(o1, { payer: A, start: true })
    const r1 = await row(o1.id)
    const again = await fundOrder(r1, { payer: B, start: true })
    const r2 = await row(o1.id)
    const stale = await fundOrder(o1, { payer: B, start: true }) // the row as it was read before anyone started
    const r3 = await row(o1.id)
    const ceiling = o1.createdAt.getTime() + spec.FUNDING_CEILING_SECONDS * 1000
    check(
      'checkout (funding state): starting hands out the server\'s sentence, moves the order to funding and extends its hold to 45 minutes after it was made; a second start, by anyone, from a fresh or a stale read, extends nothing and changes neither the time nor who started',
      started.http === 200 && typeof started.body.ask === 'string' && (started.body.ask as string).endsWith(`then pay order ${o1.id}`) && started.body.status === 'funding' && r1.status === 'open' && !!r1.fundingAt && r1.fundingPayer === A && r1.expiresAt.getTime() === ceiling &&
        again.http === 200 && r2.expiresAt.getTime() === ceiling && r2.fundingAt!.getTime() === r1.fundingAt!.getTime() && r2.fundingPayer === A && stale.http === 200 && r3.expiresAt.getTime() === ceiling && r3.fundingPayer === A,
      `${started.http} ${again.http} ${stale.http} ${r1.expiresAt.toISOString()}`,
    )
    check(
      'checkout (funding state): starting marks nothing paid and names no payee: the order is still unpaid and untaken, its merchant reads it as open with funding true, the buyer reads funding',
      r3.status === 'open' && r3.payer === null && r3.txHash === null && spec.merchantOrder(r3, 'https://x.test').status === 'open' && spec.merchantOrder(r3, 'https://x.test').funding === true && spec.publicOrder(r3, 'Shop').status === 'funding' && !JSON.stringify(started.body).includes(PAYEE),
    )

    // ── The job's pay step: finished only by the order's own row ──
    const title = 'Pay order'
    const jobFor = async (wallet: string, orderId: string) => {
      const job = await createJob(wallet, { title, steps: [{ kind: 'sign' as const, builder: ORDER_STEP_BUILDER, title, params: { orderId } }] }, 'chat', { internal: true })
      jobIds.push(job.id)
      return job
    }
    const fresh = async (id: string) => (await getJobWithSteps(id))!
    const j0 = await jobFor(A, o1.id)
    await advanceJob(j0, { balanceReader: holding(12) })
    const held = await fresh(j0.id)
    const j1 = await jobFor(A, o1.id)
    await advanceJob(j1, { balanceReader: holding(50.5) })
    const offered = await fresh(j1.id)
    const art = checkoutOrderOf(offered.steps[0].artifact)
    check(
      'checkout (order step): a wallet short of the order\'s USDC is held back and offered nothing; once it holds the amount the step is offered, and what it carries is the order\'s own amount in USDC on Base with no payee anywhere in it',
      held.steps[0].status === 'pending' && held.steps[0].artifact == null && offered.steps[0].status === 'offered' && art?.atoms === '49000000' && art.orderId === o1.id && !JSON.stringify(offered.steps[0].artifact).toLowerCase().includes(PAYEE),
      `${held.steps[0].status} ${offered.steps[0].status}`,
    )
    const nudged = await completeSignStep(offered.id, A, 0, { txHash: `0x${'ab'.repeat(32)}`, status: 'paid', paid: true }).catch((e: Error) => ({ ok: false, error: e.message }))
    const afterNudge = await fresh(j1.id)
    check('checkout (order step): nothing a browser posts finishes the step: the order is not paid, so the step stays offered', (nudged as { ok: boolean }).ok === false && afterNudge.steps[0].status === 'offered' && (await row(o1.id)).status === 'open')

    const oCold = await make()
    const jCold = await jobFor(A, oCold.id)
    await advanceJob(jCold, { balanceReader: holding(60) })
    const jOther = await jobFor(B, o1.id)
    await advanceJob(jOther, { balanceReader: holding(60) })
    const cold = await fresh(jCold.id)
    const otherW = await fresh(jOther.id)
    check(
      'checkout (order step): the pay step is built only for the wallet that started the plan on the order\'s pay page: an order nobody started, and an order another wallet started, offer no pay button in a job',
      cold.steps[0].status !== 'offered' && cold.steps[0].artifact == null && otherW.steps[0].status !== 'offered' && otherW.steps[0].artifact == null && /pay page/.test(JSON.stringify(cold.steps[0].result ?? cold)),
      `${cold.steps[0].status} ${otherW.steps[0].status}`,
    )

    // Another wallet pays the order: the order is paid, and THIS wallet's job step is not finished by it.
    const o2 = await make()
    await fundOrder(o2, { payer: A, start: true })
    const j2 = await jobFor(B, o2.id)
    await advanceJob(j2, { balanceReader: holding(60) })
    const c2 = (await pay.payOrder(o2.id, null)).required!
    const paid2 = await pay.payOrder(o2.id, await signedPayment(buyer, c2 as never))
    await advanceJob(await fresh(j2.id), { balanceReader: holding(60) })
    const j2after = await fresh(j2.id)
    check(
      'checkout (funding state): an order in funding is paid by the same single exact payment to the order\'s own payee; a job whose wallet did not pay it is not finished by somebody else\'s payment',
      paid2.http === 200 && paid2.body.status === 'paid' && (c2 as unknown as { accepts: { payTo: string; amount: string }[] }).accepts[0].payTo.toLowerCase() === PAYEE && (c2 as unknown as { accepts: { amount: string }[] }).accepts[0].amount === '49000000' && (await row(o2.id)).payer === A && j2after.steps[0].status !== 'done',
      `${paid2.http} ${String(paid2.body.status)} ${j2after.steps[0].status}`,
    )
    // The buyer pays o1: the row is paid by the job's wallet, and the next pass finishes the step with no nudge.
    const c1 = (await pay.payOrder(o1.id, null)).required!
    const paid1 = await pay.payOrder(o1.id, await signedPayment(buyer, c1 as never))
    await advanceJob(await fresh(j1.id), { balanceReader: holding(0) })
    const done = await fresh(j1.id)
    const startPaid = await fundOrder(await row(o1.id), { payer: A, start: true })
    check(
      'checkout (order step): the order\'s own paid row, by the job\'s wallet, finishes the step on the next pass; a paid order starts no more funding',
      paid1.body.status === 'paid' && done.steps[0].status === 'done' && done.status === 'done' && startPaid.http === 409 && startPaid.body.ask === undefined,
      `${String(paid1.body.status)} ${done.steps[0].status} ${done.status} ${startPaid.http}`,
    )

    // ── A funding order runs out ──
    const o3 = await make()
    await fundOrder(o3, { payer: A, start: true })
    await prisma.checkoutOrder.update({ where: { id: o3.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
    const gone = await row(o3.id)
    const startGone = await fundOrder(gone, { payer: A, start: true })
    const c3 = await pay.payOrder(o3.id, null)
    const j3 = await jobFor(A, o3.id)
    await advanceJob(j3, { balanceReader: holding(60) })
    const j3after = await fresh(j3.id)
    check(
      'checkout (funding state): a funding order past its ceiling is expired: no start extends it again, the pay door offers no challenge, the job\'s pay step fails in plain words saying the USDC is still in the wallet',
      spec.statusOf(gone) === 'expired' && spec.publicOrder(gone, 'Shop').converted === true && startGone.http === 409 && startGone.body.ask === undefined && (await row(o3.id)).expiresAt.getTime() < Date.now() && !c3.required && j3after.steps[0].status !== 'offered' &&
        /still in your wallet/.test(JSON.stringify(j3after.steps[0].result ?? j3after)),
      `${startGone.http} ${j3after.steps[0].status} ${JSON.stringify(j3after.steps[0].result ?? null).slice(0, 120)}`,
    )

    // ── The stock sale is off by default ──
    const offErr = await buildStockExit({ symbol: 'AAPL', amount: '0.15', from: A }).then(() => '', (e: Error) => e.message)
    check('checkout (stock sale): with CHECKOUT_STOCK_SOURCES unset the stock sale builds nothing, before any quote is asked for', offErr === STOCK_EXIT_OFF, offErr)

    // ── The holdings double is the payment double's, never a deployment's ──
    process.env.VERCEL = '1'
    const onVercel = await fundOrder(o1, { payer: A }).catch(() => null)
    delete process.env.VERCEL
    check('checkout (funding): the drive\'s holdings file is read only beside the payment double, never on a deployment', onVercel === null || onVercel.http !== 200 || !JSON.stringify(onVercel.body).includes('"legs"'), JSON.stringify(onVercel?.body ?? null).slice(0, 160))
  } catch (err) {
    check('checkout (funding, db): the pins ran to the end', false, err instanceof Error ? err.message.slice(0, 300) : 'unknown')
  } finally {
    delete process.env.VERCEL
    if (jobIds.length) {
      await prisma.jobStep.deleteMany({ where: { jobId: { in: jobIds } } }).catch(() => {})
      await prisma.job.deleteMany({ where: { id: { in: jobIds } } }).catch(() => {})
    }
    if (orderIds.length) await prisma.checkoutOrder.deleteMany({ where: { id: { in: orderIds }, isInternal: true } }).catch(() => {})
    await prisma.checkoutMerchant.deleteMany({ where: { id: merchantId } }).catch(() => {})
    fs.rmSync(file, { force: true })
    const put = (k: string, v: string | undefined) => (v === undefined ? delete process.env[k] : (process.env[k] = v))
    put('CREDITS_X402_FAKE', before.fake)
    put('CREDITS_PAY_TO', before.payTo)
    put('CREDITS_PAY_TO_ARBITRUM', before.payToArb)
    put('CHECKOUT_X402_NETWORK', before.net)
    put('CHECKOUT_FUND_FAKE_FILE', before.file)
    put('CHECKOUT_STOCK_SOURCES', before.stocks)
  }
}
