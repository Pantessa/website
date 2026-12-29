// lib/checkout/funding.ts — pay an order with anything the wallet holds (Checkout step 3, 2026-12-18).
//
// The merchant is paid in USDC on Base and nothing else. A buyer who holds ETH, a dollar token on another chain or
// (behind a flag) a tokenized stock is offered a PLAN: sell or bridge just enough of what they ticked into USDC on
// Base IN THEIR OWN WALLET, then sign the same single payment the page always asks for.
//
// This file is the plan's rules and words, pure and client-safe. It is handed holdings somebody else read (the
// server: lib/checkout/fund-server reads them for the payer itself, never from the page) and returns legs and the
// sentences for them. It names no payee and no recipient: every leg's sentence is "swap X to USDC on Base", which the
// existing swap builders deliver to the wallet that signs. The legs run as the existing job (lib/jobs), whose last
// step is "pay order co_…" (lib/checkout/order-step).
import { FUND_CHAINS, FUND_PAD, GAS_RESERVE_USD, ceilUnits, fundSentence, type FundChain, type FundHolding, type FundTarget } from '@/lib/crypto-pay/fund-ask'
import { orderSegment } from './order-step'

export type SourceKind = 'direct' | 'swap' | 'bridge' | 'stock'

/** One thing the wallet holds that could go toward the order. */
export interface PaySource {
  /** `<chain key>:<SYMBOL>`. The only thing the page sends back to say what is ticked. */
  id: string
  chainKey: string
  chainName: string
  symbol: string
  kind: SourceKind
  native: boolean
  balance: number
  priceUsd: number
  valueUsd: number
  /** What may be sold, in dollars: the value, less the gas kept back when the token sold IS the gas. */
  spendableUsd: number
  /** Set when it is listed but cannot be used, in words for the buyer. */
  unavailable?: string
}

export interface FundingLeg {
  sourceId: string
  kind: Exclude<SourceKind, 'direct'>
  symbol: string
  chainName: string
  /** Units sold, as written in the sentence. Never more than the wallet holds. */
  amount: string
  usd: number
  sentence: string
  /** This leg delivers gas (ETH) to the chain the plan ends on, not the pay token. Only a plan given `homeGasUsd`. */
  gas?: true
}

/**
 * What a plan ends in (2026-12-18, the link landing's list): the last segment of the sentence and what that step
 * costs the buyer. Checkout's is "pay order co_…", one signature and no gas. A link's dollar buy is a swap the wallet
 * sends itself, so it may also say `homeGasUsd`: the dollars of ETH the wallet is short of on the chain the plan ends
 * on, which the first leg then delivers from a holding on another chain.
 */
export interface PlanEnd {
  segment: string
  signatures: number
  minutes: number
  homeGasUsd?: number
}

export type FundingPlan =
  | { kind: 'direct'; heldUsd: number }
  | { kind: 'legs'; heldUsd: number; shortUsd: number; targetUsd: number; coveredUsd: number; legs: FundingLeg[]; signatures: number; minutes: number; gasUsd?: number }
  | { kind: 'short'; heldUsd: number; shortUsd: number; targetUsd: number; coveredUsd: number; missingUsd: number }

export const STOCK_CHAIN_KEY = 'robinhood'
export const STOCK_CHAIN_NAME = 'Robinhood Chain'
const STABLES = new Set(['USDC', 'USDT'])
/** The smallest leg worth a signature, by kind: under these the venues refuse or the fee eats it. */
export const MIN_LEG_USD: Record<Exclude<SourceKind, 'direct'>, number> = { swap: 1, bridge: 3, stock: 5 }
/** At most this many legs in one plan: more is more signatures than anyone finishes inside the order's hold. */
export const MAX_LEGS = 4

const num = (v: string | number): number => {
  const x = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(x) && x > 0 ? x : 0
}
const cents = (x: number) => Math.round(x * 100) / 100
const floorUnits = (units: number, dp: number) => Math.floor(units * 10 ** dp + 1e-9) / 10 ** dp

export const sourceId = (chainKey: string, symbol: string) => `${chainKey}:${symbol.toUpperCase()}`
const SOURCE_ID = /^[a-z]{2,20}:[A-Z0-9.]{1,12}$/
/** The ticks the page sent, kept only if they look like ids. Unknown ids simply match nothing. */
export function selectionOf(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null
  return [...new Set(raw.filter((x): x is string => typeof x === 'string' && SOURCE_ID.test(x)))].slice(0, 12)
}

export interface SourceRules {
  /** The registry's contract for a symbol on a chain, lower case, or null. A token that only wears a name is not it. */
  contractOf: (chainKey: string, symbol: string) => string | null
  /** Stock sources are listed at all (CHECKOUT_STOCK_SOURCES=1). */
  stocks: boolean
  /** Is this symbol a stock on the stock chain, by the chain's own list. */
  isStock: (symbol: string) => boolean
  /** A holding never offered, whatever it is worth (a link's buy never sells the token it buys). Checkout sets none. */
  skip?: (chainKey: string, symbol: string) => boolean
}

/**
 * What a wallet holds toward an order, from holdings that were READ. A holding with no price, or one whose contract
 * is not the registry's for that name, is not guessed at: it is listed as unavailable or left out.
 */
export function sourcesOf(chains: readonly FundChain[], target: FundTarget, rules: SourceRules): PaySource[] {
  const out: PaySource[] = []
  for (const chain of chains) {
    const stockChain = chain.key === STOCK_CHAIN_KEY
    if (!FUND_CHAINS.includes(chain.key) && !(stockChain && rules.stocks)) continue
    const home = chain.key === target.chainKey
    const reserve = GAS_RESERVE_USD[chain.key] ?? (stockChain ? 0.3 : 4)
    const gasUsd = chain.nativeUsd ?? 0
    for (const h of chain.holdings) {
      const symbol = h.symbol.toUpperCase()
      const native = !!h.native
      const address = (h.address ?? '').toLowerCase()
      const balance = num(h.balance)
      if (!(balance > 0)) continue
      if (rules.skip?.(chain.key, symbol)) continue
      let kind: SourceKind
      if (stockChain) {
        if (native || !rules.isStock(symbol) || rules.contractOf(chain.key, symbol) !== address) continue
        kind = 'stock'
      } else if (native) {
        if (symbol !== 'ETH') continue
        kind = home ? 'swap' : 'bridge'
      } else {
        if (!STABLES.has(symbol)) continue
        // The registry's own contract for that name on that chain, or it is some other token.
        if (!address || rules.contractOf(chain.key, symbol) !== address) continue
        kind = home && address === target.address.toLowerCase() ? 'direct' : home ? 'swap' : 'bridge'
      }
      const priceUsd = kind === 'direct' ? 1 : (h.priceUsd ?? 0)
      const base = { id: sourceId(chain.key, symbol), chainKey: chain.key, chainName: chain.name, symbol, kind, native, balance }
      if (!(priceUsd > 0)) {
        out.push({ ...base, priceUsd: 0, valueUsd: 0, spendableUsd: 0, unavailable: 'Its price could not be read just now.' })
        continue
      }
      const valueUsd = cents(balance * priceUsd)
      const src: PaySource = { ...base, priceUsd, valueUsd, spendableUsd: valueUsd }
      if (kind !== 'direct') {
        if (native) src.spendableUsd = cents(Math.max(0, valueUsd - reserve))
        else if (gasUsd < reserve) src.unavailable = `Needs a little ETH on ${chain.name} to pay for gas.`
        if (!src.unavailable && src.spendableUsd < MIN_LEG_USD[kind]) src.unavailable = native ? 'Too little once gas is kept back.' : 'Too little to be worth a swap.'
      }
      out.push(src)
    }
  }
  const rank = (s: PaySource) => (s.kind === 'direct' ? 0 : s.kind === 'swap' ? 1 : s.kind === 'bridge' ? (STABLES.has(s.symbol) ? 2 : 3) : 4)
  return out.sort((a, b) => rank(a) - rank(b) || b.valueUsd - a.valueUsd)
}

const SIGNATURES: Record<Exclude<SourceKind, 'direct'>, (native: boolean) => number> = {
  swap: (native) => (native ? 1 : 2),
  bridge: () => 1,
  stock: () => 2,
}
const MINUTES = (s: PaySource): number => (s.kind === 'swap' ? 1 : s.chainKey === 'ethereum' ? 5 : 3)

/** What one way costs the buyer on its own, the last step's signatures included: for the page's list of ways. */
export function wayCost(s: PaySource, end: Pick<PlanEnd, 'signatures' | 'minutes'> = ORDER_END_COST): { signatures: number; minutes: number } {
  if (s.kind === 'direct') return { signatures: end.signatures, minutes: end.minutes }
  return { signatures: end.signatures + SIGNATURES[s.kind](s.native), minutes: end.minutes + MINUTES(s) }
}
/** A Checkout order's last step: one signature (the payment), about a minute. */
const ORDER_END_COST = { signatures: 1, minutes: 1 } as const
/** What a gas leg adds to a way that needs one. */
export const GAS_LEG_COST = (s: PaySource): { signatures: number; minutes: number } => ({ signatures: SIGNATURES.bridge(s.native), minutes: MINUTES(s) })
/** Can this holding deliver gas to the chain the plan ends on: one on another chain that the bridge carries. */
export const canCarryGas = (s: PaySource, gasUsd: number): boolean => s.kind === 'bridge' && !s.unavailable && s.spendableUsd >= gasUsd
/** What converting must bring in: everything when the USDC held would have covered it (the buyer chose another way), else the rest; plus the buffer. */
export function neededUsd(amountUsd: number, heldUsd: number): number {
  const short = heldUsd >= amountUsd ? amountUsd : amountUsd - heldUsd
  return cents(short + Math.max(FUND_PAD.minUsd, short * FUND_PAD.pct))
}

function sentenceFor(s: PaySource, amount: string, target: FundTarget): string {
  if (s.kind === 'stock') return `Sell ${amount} ${s.symbol} on ${STOCK_CHAIN_NAME} for ${target.symbol} on ${target.chainName}`
  return fundSentence(amount, s.symbol, { key: s.chainKey, name: s.chainName }, target)
}

/**
 * The plan for an order of `amountUsd`. With no selection it picks the fewest signatures that cover the amount:
 * one holding if one can, else the largest few. With a selection it uses only what is ticked. It sells no more of a
 * holding than the plan needs and never more than is held. The target is the shortfall plus FUND_PAD for fees and
 * slippage; what is left over stays in the buyer's wallet as USDC.
 */
export function planFunding(amountUsd: number, sources: readonly PaySource[], target: FundTarget, orderId: string, select: readonly string[] | null = null): FundingPlan & { ask: string | null } {
  return planWays(amountUsd, sources, target, { segment: orderSegment(orderId), ...ORDER_END_COST }, select)
}

/**
 * The same plan with its last step named by the caller (a Checkout order's payment, a link's dollar buy). The rules
 * are planFunding's. With `end.homeGasUsd` the plan first sends that many dollars of ETH to the chain it ends on,
 * from a picked holding on another chain; a pick that cannot carry it is short, never a plan that strands the buy.
 */
export function planWays(amountUsd: number, sources: readonly PaySource[], target: FundTarget, end: PlanEnd, select: readonly string[] | null = null): FundingPlan & { ask: string | null } {
  const heldUsd = cents(sources.filter((s) => s.kind === 'direct').reduce((n, s) => n + s.balance, 0))
  const gasUsd = cents(Math.max(0, end.homeGasUsd ?? 0))
  // The buyer may choose another way even when the USDC on Base would cover it ("pay with my AAPL"): ticks that name
  // a usable holding then fund the WHOLE amount, and the USDC already held is left alone.
  const chose = !!select && sources.some((s) => s.kind !== 'direct' && !s.unavailable && select.includes(s.id))
  const shortUsd = heldUsd >= amountUsd ? (chose ? cents(amountUsd) : 0) : cents(amountUsd - heldUsd)
  if (shortUsd <= 0) return { kind: 'direct', heldUsd, ask: null }
  const targetUsd = cents(shortUsd + Math.max(FUND_PAD.minUsd, shortUsd * FUND_PAD.pct))
  const usable = sources.filter((s) => s.kind !== 'direct' && !s.unavailable)
  let picked: PaySource[]
  if (select) {
    const ticked = new Set(select)
    picked = usable.filter((s) => ticked.has(s.id))
  } else {
    // `usable` is in preference order already. One holding that covers it alone, the most preferred such; else the
    // largest holdings until it is covered.
    const one = usable.find((s) => (gasUsd > 0 ? canCarryGas(s, gasUsd) && s.spendableUsd >= targetUsd + gasUsd : s.spendableUsd >= targetUsd))
    if (one) picked = [one]
    else {
      picked = []
      let sum = 0
      const carrier = gasUsd > 0 ? [...usable].sort((a, b) => b.spendableUsd - a.spendableUsd).find((s) => canCarryGas(s, gasUsd)) : undefined
      if (carrier) {
        picked.push(carrier)
        sum += carrier.spendableUsd
      }
      for (const s of [...usable].sort((a, b) => b.spendableUsd - a.spendableUsd)) {
        if (sum >= targetUsd + gasUsd || picked.length >= MAX_LEGS) break
        if (picked.includes(s)) continue
        picked.push(s)
        sum += s.spendableUsd
      }
      picked = usable.filter((s) => picked.includes(s))
    }
  }
  picked = picked.slice(0, MAX_LEGS)

  const legs: FundingLeg[] = []
  let covered = 0
  let signatures = end.signatures
  let minutes = end.minutes
  const dpOf = (s: PaySource) => (STABLES.has(s.symbol) ? 2 : s.kind === 'stock' ? 6 : 5)
  // Dollars of a holding already promised to the gas leg.
  const spoken = new Map<string, number>()
  if (gasUsd > 0) {
    const carrier = picked.find((s) => canCarryGas(s, gasUsd))
    if (!carrier) return { kind: 'short', heldUsd, shortUsd, targetUsd: cents(targetUsd + gasUsd), coveredUsd: 0, missingUsd: cents(targetUsd + gasUsd), ask: null }
    const dp = dpOf(carrier)
    const units = Math.min(Number(ceilUnits(gasUsd / carrier.priceUsd, dp)), floorUnits(carrier.spendableUsd / carrier.priceUsd, dp), floorUnits(carrier.balance, dp))
    if (!(units > 0)) return { kind: 'short', heldUsd, shortUsd, targetUsd: cents(targetUsd + gasUsd), coveredUsd: 0, missingUsd: cents(targetUsd + gasUsd), ask: null }
    const amount = ceilUnits(units, dp)
    const usd = cents(units * carrier.priceUsd)
    legs.push({ sourceId: carrier.id, kind: 'bridge', symbol: carrier.symbol, chainName: carrier.chainName, amount, usd, sentence: `Swap ${amount} ${carrier.symbol} on ${carrier.chainName} to ETH on ${target.chainName}`, gas: true })
    spoken.set(carrier.id, usd)
    signatures += SIGNATURES.bridge(carrier.native)
    minutes += MINUTES(carrier)
  }
  for (const s of picked) {
    const remaining = cents(targetUsd - covered)
    if (remaining <= 0) break
    const kind = s.kind as Exclude<SourceKind, 'direct'>
    const free = cents(s.spendableUsd - (spoken.get(s.id) ?? 0))
    if (spoken.has(s.id) && free < MIN_LEG_USD[kind]) continue
    // Never under the leg's floor (a venue refuses it), never over what may be spent.
    const sellUsd = Math.min(free, Math.max(remaining, MIN_LEG_USD[kind]))
    const dp = dpOf(s)
    const most = floorUnits(free / s.priceUsd, dp)
    const units = Math.min(Number(ceilUnits(sellUsd / s.priceUsd, dp)), most, floorUnits(s.balance - (spoken.get(s.id) ?? 0) / s.priceUsd, dp))
    if (!(units > 0)) continue
    const amount = ceilUnits(units, dp)
    const usd = cents(units * s.priceUsd)
    legs.push({ sourceId: s.id, kind, symbol: s.symbol, chainName: s.chainName, amount, usd, sentence: sentenceFor(s, amount, target) })
    covered = cents(covered + usd)
    signatures += SIGNATURES[kind](s.native)
    minutes += MINUTES(s)
  }
  if (!legs.some((l) => !l.gas) || covered + 0.005 < targetUsd) {
    return { kind: 'short', heldUsd, shortUsd, targetUsd: cents(targetUsd + gasUsd), coveredUsd: covered, missingUsd: cents(targetUsd - covered), ask: null }
  }
  return { kind: 'legs', heldUsd, shortUsd, targetUsd, coveredUsd: covered, legs, signatures, minutes, ...(gasUsd > 0 ? { gasUsd: legs.find((l) => l.gas)?.usd ?? gasUsd } : {}), ask: [...legs.map((l) => l.sentence), end.segment].join(', then ') }
}

/** The plain words shown before a stock is sold. Every one of the three sentences is required by the spec. */
export const STOCK_NOTICE = 'This sells some of your shares. A sale can be a taxable event. The store receives dollars, not shares.'

export type { FundChain, FundHolding, FundTarget }
