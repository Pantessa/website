// lib/checkout/fund-server.ts — the server's side of "pay with anything you hold" (Checkout step 3, 2026-12-18).
//
// The page says WHICH wallet and WHICH holdings are ticked. Everything else is read here: what the wallet holds (the
// same read /wallet draws, fresh), what each holding is worth (the wallet view prices a token through lib/usd-probe,
// depth fence and all; a Robinhood Chain stock at its tape), the order's amount (its row). The plan and its sentences
// are composed from those reads (lib/checkout/funding). No number from the page reaches a sentence.
//
// Starting moves the order to `funding`: ONE conditional update that only an open, unexpired order with no
// funding_at can pass, which extends the hold to a fixed point after the order was made. Nothing here marks an order
// paid, and nothing here names the merchant's address.
import fs from 'node:fs'
import prisma from '@/lib/db'
import { ARRIVAL_MAX_TEXT } from '@/lib/arrival-fence'
import { checkoutServer } from './door'
import { findMerchant } from './pay'
import { chainByKey } from '@/lib/chains'
import { fundTargetFor, type FundChain } from '@/lib/crypto-pay/fund-ask'
import { fakePayOn } from '@/lib/crypto-pay/spec'
import { isRobinhoodStockSymbol } from '@/lib/stock-list'
import { getWalletViewCached, robinhoodStockTokens } from '@/lib/wallet-view'
import { FUND_PAD } from '@/lib/crypto-pay/fund-ask'
import { neededUsd, planFunding, selectionOf, sourcesOf, wayCost, STOCK_CHAIN_KEY, STOCK_NOTICE, type FundingPlan, type PaySource, type SourceRules } from './funding'
import { fundingDeadline, statusOf, stockSourcesOn, usdcOn, type OrderRow } from './spec'
import { DIRECT_NOTICE } from './stock-direct'
import { directOn, directWays, payeeCanHold } from './stock-direct-server'

type Env = Record<string, string | undefined>

/**
 * The drive's double for the wallet read: a JSON file on THIS machine, `{ "<address>": FundChain[] }`, named by
 * CHECKOUT_FUND_FAKE_FILE and read only while the payment double is on (never on a Vercel deployment). The request
 * cannot supply holdings by any path.
 */
export function fakeHoldings(address: string, env: Env): FundChain[] | null {
  const file = env.CHECKOUT_FUND_FAKE_FILE
  if (!file || !fakePayOn(env)) return null
  try {
    const all = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, FundChain[]>
    const mine = all[address.toLowerCase()]
    return Array.isArray(mine) ? mine : []
  } catch {
    return []
  }
}

export function rulesFor(env: Env): SourceRules {
  const stocks = stockSourcesOn(env)
  const stockBySymbol = stocks ? new Map(robinhoodStockTokens().map((t) => [t.symbol.toUpperCase(), t.address.toLowerCase()])) : new Map<string, string>()
  return {
    stocks,
    isStock: (symbol) => stocks && isRobinhoodStockSymbol(symbol) && stockBySymbol.has(symbol.toUpperCase()),
    contractOf: (chainKey, symbol) => {
      if (chainKey === STOCK_CHAIN_KEY) return stockBySymbol.get(symbol.toUpperCase()) ?? null
      return chainByKey(chainKey)?.tokens[symbol.toUpperCase()]?.address.toLowerCase() ?? null
    },
  }
}

/**
 * What a wallet holds on every chain, read HERE for the address given: the drive's double when it is on, else the
 * same read /wallet draws. Null when the wallet could not be read. Shared with the link landing's list
 * (lib/link-pay/server): one read, one set of rules, whoever asks.
 */
export async function readHoldings(address: `0x${string}`, fresh: boolean, env: Env = process.env): Promise<FundChain[] | null> {
  const fake = fakeHoldings(address, env)
  if (fake) return fake
  try {
    return (await getWalletViewCached(address, { fresh })).view.chains as unknown as FundChain[]
  } catch {
    return null
  }
}

export interface FundAnswer {
  http: number
  body: Record<string, unknown>
}

const refuse = (http: number, status: string, reason: string): FundAnswer => ({ http, body: { status, reason } })

export const publicSource = (s: PaySource, needed: number, heldCovers: boolean) => ({ ...wayCost(s), alone: s.kind === 'direct' ? heldCovers : !s.unavailable && s.spendableUsd >= needed, id: s.id, chain: s.chainName, symbol: s.symbol, kind: s.kind, balance: s.balance, valueUsd: s.valueUsd, spendableUsd: s.spendableUsd, ...(s.unavailable ? { unavailable: s.unavailable } : {}) })

export function publicPlan(p: FundingPlan) {
  if (p.kind === 'direct') return { kind: p.kind, heldUsd: p.heldUsd }
  if (p.kind === 'short') return { kind: p.kind, heldUsd: p.heldUsd, shortUsd: p.shortUsd, targetUsd: p.targetUsd, coveredUsd: p.coveredUsd, missingUsd: p.missingUsd }
  return { kind: p.kind, heldUsd: p.heldUsd, shortUsd: p.shortUsd, targetUsd: p.targetUsd, coveredUsd: p.coveredUsd, signatures: p.signatures, minutes: p.minutes, ...(p.gasUsd ? { gasUsd: p.gasUsd } : {}), legs: p.legs.map((l) => ({ sourceId: l.sourceId, kind: l.kind, symbol: l.symbol, chain: l.chainName, amount: l.amount, usd: l.usd, sentence: l.sentence, ...(l.gas ? { gas: true } : {}) })) }
}

/**
 * Plan (and, with `start`, begin) the funding of one order for one wallet.
 * `raw` is the request's body: only `payer`, `select` and `start` are read from it.
 */
export async function fundOrder(order: OrderRow, raw: Record<string, unknown>, env: Env = process.env): Promise<FundAnswer> {
  const status = statusOf(order)
  if (status !== 'open') return refuse(409, status, status === 'expired' ? 'This order ran out of time. Nothing was charged, and nothing was sold.' : 'This order is not waiting for a payment.')
  const payer = typeof raw.payer === 'string' && /^0x[0-9a-fA-F]{40}$/.test(raw.payer) ? (raw.payer.toLowerCase() as `0x${string}`) : null
  if (!payer) return refuse(400, 'refused', 'Connect a wallet first.')
  // The same three refusals the pay door gives, BEFORE anything is planned: nobody converts holdings for an order
  // that cannot then be paid (review 2026-12-18).
  const merchant = await findMerchant(order.merchantId)
  if (!merchant || merchant.paused) return refuse(403, 'refused', 'This store is not taking payments just now. Nothing was charged, and nothing was sold.')
  const server = await checkoutServer()
  if (!server.open || server.network !== order.network) return refuse(503, 'refused', 'This order cannot be paid on this server just now. Nothing was charged, and nothing was sold.')
  const token = usdcOn(order.network)
  const target = token ? fundTargetFor('USDC', token.chainName) : null
  // Base mainnet only: there is nothing to swap into on a test network.
  if (!token || !target || token.address.toLowerCase() !== order.asset.toLowerCase()) return { http: 200, body: { status: 'open', available: false, reason: 'Converting other holdings is not offered for this order.' } }

  // A fresh read to open the panel and to start; a tick in between re-plans from the read just made.
  const chains = await readHoldings(payer, raw.start === true || !Array.isArray(raw.select), env)
  if (!chains) return refuse(503, 'unread', 'This wallet could not be read just now. Nothing was charged. Try again in a moment.')
  const rules = rulesFor(env)
  const listed = sourcesOf(chains, target, rules)
  const amountUsd = Number(order.amountAtomic) / 1_000_000
  const select = selectionOf(raw.select)
  // A shop that takes shares as they are (its own opt-in, ./stock-direct): a stock row SENDS shares to the shop in
  // one transaction and is never sold here, so the conversion plan is made from everything else the wallet holds.
  const direct = rules.stocks && directOn(merchant, env) && (await payeeCanHold(order.payoutAddress, env))
  const sources = direct ? listed.filter((s) => s.kind !== 'stock') : listed
  const plan = planFunding(amountUsd, sources, target, order.id, select)
  // Could everything usable, together, cover it at all? Said to the page so a wallet with nothing sufficient is told plainly.
  const best = select ? planFunding(amountUsd, sources, target, order.id, null) : plan
  const heldUsd = sources.filter((s) => s.kind === 'direct').reduce((n, s) => n + s.balance, 0)
  const needed = neededUsd(amountUsd, heldUsd)
  if (direct) {
    const ways = directWays(amountUsd, chains, listed, select, best.kind !== 'short')
    const rows = listed.map((s) => {
      const row = ways.rows.get(s.id)
      if (!row) return publicSource(s, needed, heldUsd >= amountUsd)
      const { unavailable: _was, ...rest } = publicSource(s, needed, heldUsd >= amountUsd) as ReturnType<typeof publicSource> & { unavailable?: string }
      return { ...rest, direct: true, signatures: 1, minutes: 1, alone: row.alone, spendableUsd: row.spendableUsd, ...(row.unavailable ? { unavailable: row.unavailable } : {}) }
    })
    // This shop takes shares: the share rows that can pay come right after USDC on Base, not after every conversion
    // (a real wallet's six holdings sat at rows 10 to 15 of 16, behind "Show all").
    const place = (r: { kind: string; direct?: boolean; unavailable?: string }) => (r.kind === 'direct' ? 0 : r.direct && !r.unavailable ? 1 : 2)
    rows.sort((x, y) => place(x) - place(y))
    const body: Record<string, unknown> = {
      status: order.fundingAt ? 'funding' : 'open',
      available: true,
      amountUsdc: amountUsd.toFixed(2),
      buffer: { pct: FUND_PAD.pct, minUsd: FUND_PAD.minUsd },
      sources: rows,
      neededUsd: needed,
      direct: true,
      stocks: true,
      expiresAt: order.expiresAt.toISOString(),
    }
    if (ways.plan) {
      // Shares are picked: the plan is the send, and it is started at the stock door (the orders' /stock route), never here.
      Object.assign(body, { selected: ways.selected, plan: ways.plan, coverable: ways.coverable, ...(ways.coverable ? {} : { mostUsd: ways.mostUsd, neededUsd: amountUsd }), notice: DIRECT_NOTICE })
      if (raw.start === true) return { http: 409, body: { ...body, reason: 'Shares are sent to the store from the pay page. Nothing was sold.' } }
      return { http: 200, body }
    }
    const coverable = best.kind !== 'short' || ways.coverable
    Object.assign(body, { selected: plan.kind === 'legs' ? plan.legs.map((l) => l.sourceId) : (select ?? []), plan: publicPlan(plan), coverable, ...(coverable ? {} : { mostUsd: Math.max(best.kind === 'short' ? best.coveredUsd : 0, ways.mostUsd), neededUsd: best.kind === 'short' ? best.targetUsd : amountUsd }) })
    if (raw.start !== true) return { http: 200, body }
    return startFunding(order, payer, plan, body, false, raw)
  }
  const usesStock = plan.kind === 'legs' && plan.legs.some((l) => l.kind === 'stock')
  const body: Record<string, unknown> = {
    status: order.fundingAt ? 'funding' : 'open',
    available: true,
    amountUsdc: amountUsd.toFixed(2),
    buffer: { pct: FUND_PAD.pct, minUsd: FUND_PAD.minUsd },
    sources: sources.map((s) => publicSource(s, needed, heldUsd >= amountUsd)),
    neededUsd: needed,
    selected: plan.kind === 'legs' ? plan.legs.map((l) => l.sourceId) : (select ?? []),
    plan: publicPlan(plan),
    coverable: best.kind !== 'short',
    ...(best.kind === 'short' ? { mostUsd: best.coveredUsd, neededUsd: best.targetUsd } : {}),
    stocks: rules.stocks,
    ...(usesStock ? { notice: STOCK_NOTICE } : {}),
    expiresAt: order.expiresAt.toISOString(),
  }
  if (raw.start !== true) return { http: 200, body }
  return startFunding(order, payer, plan, body, usesStock, raw)
}

/** Begin a conversion plan: the checks that come after the plan is made, and the order's one-time hold extension. */
async function startFunding(order: OrderRow, payer: `0x${string}`, plan: ReturnType<typeof planFunding>, body: Record<string, unknown>, usesStock: boolean, raw: Record<string, unknown>): Promise<FundAnswer> {
  // The sentence must fit the hand-off to the chat: a longer one would start the hold and then arrive by a worse road.
  if (plan.kind === 'legs' && plan.ask && plan.ask.length > ARRIVAL_MAX_TEXT) return { http: 409, body: { ...body, reason: 'That is too many conversions for one go. Tick fewer holdings. Nothing was sold.' } }
  if (plan.kind !== 'legs' || !plan.ask) return { http: 409, body: { ...body, reason: plan.kind === 'direct' ? 'This wallet already holds the USDC. Press Pay.' : 'What is ticked does not cover this order. Nothing was sold.' } }
  // A plan that sells shares starts only with the notice acknowledged in this same request.
  if (usesStock && raw.stockNoticeSeen !== true) return { http: 409, body: { ...body, reason: STOCK_NOTICE } }

  // The one-time extension. Only an open, unexpired order that has never started funding passes; pressing again
  // (or anybody else pressing) changes nothing, and the new end is a fixed point after the order was MADE.
  const now = new Date()
  const deadline = fundingDeadline(order)
  let expiresAt = order.expiresAt
  if (!order.fundingAt) {
    const until = deadline.getTime() > order.expiresAt.getTime() ? deadline : order.expiresAt
    const moved = await prisma.checkoutOrder.updateMany({ where: { id: order.id, status: 'open', fundingAt: null, expiresAt: { gt: now } }, data: { fundingAt: now, fundingPayer: payer, expiresAt: until } })
    if (moved.count === 1) expiresAt = until
    else {
      const again = (await prisma.checkoutOrder.findUnique({ where: { id: order.id } })) as OrderRow | null
      if (!again || statusOf(again) !== 'open') return refuse(409, again ? statusOf(again) : 'unknown', 'This order is no longer waiting for a payment. Nothing was sold.')
      expiresAt = again.expiresAt
    }
  }
  return { http: 200, body: { ...body, status: 'funding', expiresAt: expiresAt.toISOString(), ask: plan.ask } }
}
