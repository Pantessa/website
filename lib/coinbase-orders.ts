// ─────────────────────────────────────────────────────────────────────────
//  THE DIAL · orders on the owner's own Coinbase account, the pure half
//  (2026-12-08).
//
//  The dial's planner (lib/dial planOrders) says "bid $X of NEAR at $P". This
//  file turns that into the exact order Coinbase would be sent, or into a
//  line that says why it is not sent. Fixed code: no model writes an order.
//
//  What an order from here always is:
//    · a LIMIT order that RESTS (post only): it can never take the market.
//      A bid the market has already fallen through rests at the best bid
//      instead, which is a better price, the way the paper run fills at the
//      open when the open is under the bid.
//    · good until the daily close (00:00 UTC) and gone after it, like the
//      paper run's "an order that is not reached lapses that night".
//    · one per coin and side per day: the id is made from the day, the
//      product and the side, and Coinbase does not create a second order
//      under an id it has seen.
//    · inside a dollar ceiling for the day that is set in the server's
//      environment. No ceiling set means nothing can be placed at all.
//
//  Pure: no env, no network. The I/O half is lib/coinbase-orders-server.ts.
//  Server and pins only (it hashes with node:crypto); a client file may
//  import its TYPES.
// ─────────────────────────────────────────────────────────────────────────

import { createHash } from 'node:crypto'
import { DIAL_MIN_ORDER_USD, type DialBar, type DialOrder, type DialWallet } from '@/lib/dial'
import type { CbHolding } from '@/lib/coinbase-account'

export type CbQuote = 'USD' | 'USDC'
export const isCbQuote = (v: unknown): v is CbQuote => v === 'USD' || v === 'USDC'

/** Every order id the dial sends starts with this, so its own orders can be found again and no one else's touched. */
export const CB_DIAL_MARK = 'd1a1d1a1'

/** An order is not placed this close to the daily close: it would rest for minutes on yesterday's numbers. */
export const CB_MIN_REST_MS = 2 * 60 * 60 * 1000

/** The last close and Coinbase's live price may differ by this much before the order is held back. */
export const CB_MAX_DRIFT = 0.25

const DAY_MS = 86_400_000

export function cbProductId(coin: string, quote: CbQuote): string {
  return `${coin.toUpperCase()}-${quote}`
}

/** The UTC day an order lives through, as YYYYMMDD. */
export function cbDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '')
}

export function cbDayStartMs(nowMs: number): number {
  return Math.floor(nowMs / DAY_MS) * DAY_MS
}

/** Orders rest until the next daily close. Too near it, nothing is placed. */
export function cbEndTime(nowMs: number): { ok: true; endTime: string } | { ok: false; why: string } {
  const end = cbDayStartMs(nowMs) + DAY_MS
  if (end - nowMs < CB_MIN_REST_MS) {
    return { ok: false, why: 'The daily bar closes in under two hours. Place after 00:00 UTC, when the new close is in.' }
  }
  return { ok: true, endTime: new Date(end).toISOString().replace('.000Z', 'Z') }
}

/**
 * One id per key, day, product and side, in UUID form. Sending the same plan
 * twice in a day cannot create a second order: Coinbase answers with the
 * first one.
 */
export function cbClientOrderId(keyTail: string, dayKey: string, productId: string, side: 'buy' | 'sell'): string {
  const h = createHash('sha256').update(`dial|${keyTail}|${dayKey}|${productId}|${side}`).digest('hex')
  return `${CB_DIAL_MARK}-${h.slice(0, 4)}-4${h.slice(4, 7)}-8${h.slice(7, 10)}-${h.slice(10, 22)}`
}

export function isDialOrderId(clientOrderId: unknown): boolean {
  return typeof clientOrderId === 'string' && clientOrderId.startsWith(`${CB_DIAL_MARK}-`)
}

/** The day's dollar ceiling from the environment. Anything that is not a positive number is "off". */
export function cbDailyCap(raw: string | undefined | null): number {
  const n = Number((raw ?? '').trim())
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Only closed days decide an order: the bar still being drawn is dropped. */
export function closedBars(bars: DialBar[], nowMs: number): DialBar[] {
  const today = cbDayStartMs(nowMs) / 1000
  return bars.filter((b) => b.t < today)
}

// ── Sizes and prices in the venue's own steps ──────────────────────────────

export function decimalsOf(step: string): number {
  const s = step.trim()
  const dot = s.indexOf('.')
  return dot < 0 ? 0 : s.length - dot - 1
}

/** A number as a string on the venue's step, rounded the safe way. Null when the step is unusable. */
export function toStep(value: number, step: string, dir: 'down' | 'up'): string | null {
  const inc = Number(step)
  if (!(inc > 0) || !Number.isFinite(value) || value < 0) return null
  const n = value / inc
  // A value already on the step must stay on it despite float noise.
  const near = Math.round(n)
  const whole = Math.abs(n - near) < 1e-7 ? near : dir === 'down' ? Math.floor(n) : Math.ceil(n)
  return (whole * inc).toFixed(decimalsOf(step))
}

export interface CbProduct {
  product_id?: string
  base_increment?: string
  quote_increment?: string
  price_increment?: string
  base_min_size?: string
  quote_min_size?: string
  trading_disabled?: boolean
  is_disabled?: boolean
  cancel_only?: boolean
  view_only?: boolean
  status?: string
}

export interface CbBook {
  bid: number
  ask: number
}

/** Why a product cannot take a new resting order right now, or null. */
export function cbProductRefusal(p: CbProduct | null | undefined, productId: string): string | null {
  if (!p || p.product_id !== productId) return `Coinbase does not list ${productId}.`
  if (p.trading_disabled || p.is_disabled || p.view_only) return `${productId} is not trading on Coinbase right now.`
  if (p.cancel_only) return `${productId} is taking cancels only on Coinbase right now.`
  if (!(Number(p.base_increment) > 0) || !(Number(p.price_increment ?? p.quote_increment) > 0)) return `Coinbase gave no size or price step for ${productId}.`
  return null
}

// ── The wallet the planner sees ────────────────────────────────────────────

/**
 * The account as the dial's wallet. What sits on an open order still belongs
 * to the wallet, so it counts toward its value; only what is AVAILABLE can go
 * on a new order.
 */
export function cbLiveWallet(held: { coins: CbHolding[]; cash: CbHolding[] }, quote: CbQuote): { wallet: DialWallet; availCash: number; availUnits: Record<string, number> } {
  const cash = held.cash.find((h) => h.coin === quote) ?? { coin: quote, available: 0, onHold: 0 }
  const units: Record<string, number> = {}
  const availUnits: Record<string, number> = {}
  for (const h of held.coins) {
    units[h.coin] = h.available + h.onHold
    availUnits[h.coin] = h.available
  }
  return { wallet: { cash: cash.available + cash.onHold, units }, availCash: cash.available, availUnits }
}

// ── From the planner's orders to the venue's ───────────────────────────────

export type CbPlanLine =
  | { state: 'ready'; coin: string; side: 'buy' | 'sell'; productId: string; why: string; limitPrice: string; baseSize: string; usd: number; clientOrderId: string; endTime: string }
  | { state: 'skipped'; coin: string; side: 'buy' | 'sell'; productId: string; why: string; skip: string }

export function cbShapeOrders(input: {
  orders: DialOrder[]
  quote: CbQuote
  products: Record<string, CbProduct | null>
  books: Record<string, CbBook | null>
  /** The last closed daily close per coin: the price the planner worked from. */
  px: Record<string, number>
  availCash: number
  availUnits: Record<string, number>
  fee: number
  /** Dollars still free under the day's ceiling. */
  capLeft: number
  keyTail: string
  dayKey: string
  endTime: string
}): CbPlanLine[] {
  const { orders, quote, products, books, px, availCash, availUnits, fee, keyTail, dayKey, endTime } = input
  type Live = { o: DialOrder; productId: string; price: number; usd: number }
  const lines: (CbPlanLine | Live)[] = []

  for (const o of orders) {
    const productId = cbProductId(o.coin, quote)
    const skip = (why: string): CbPlanLine => ({ state: 'skipped', coin: o.coin, side: o.side, productId, why: o.why, skip: why })
    const refusal = cbProductRefusal(products[productId], productId)
    if (refusal) {
      lines.push(skip(refusal))
      continue
    }
    const book = books[productId]
    if (!book || !(book.bid > 0) || !(book.ask > 0) || book.bid > book.ask) {
      lines.push(skip(`Coinbase gave no live price for ${productId}.`))
      continue
    }
    const mid = (book.bid + book.ask) / 2
    const close = px[o.coin]
    if (!(close > 0) || Math.abs(mid / close - 1) > CB_MAX_DRIFT) {
      lines.push(skip(`${o.coin} on Coinbase is more than ${Math.round(CB_MAX_DRIFT * 100)}% away from the last daily close the dial read. Not placed.`))
      continue
    }
    // Rest, never take: a bid at or under the best bid, an ask at or over the best ask.
    const price = o.side === 'buy' ? Math.min(o.limit, book.bid) : Math.max(o.limit, book.ask)
    if (!(price > 0)) {
      lines.push(skip('The price worked out to nothing.'))
      continue
    }
    lines.push({ o, productId, price, usd: o.usd })
  }

  const live = lines.filter((l): l is Live => 'o' in l)
  // The day's ceiling covers buys and sells together.
  const total = live.reduce((s, l) => s + l.usd, 0)
  const cap = Math.max(0, input.capLeft)
  if (total > cap && total > 0) for (const l of live) l.usd *= cap / total
  // Bids never ask for more cash than is free, fee included.
  const bids = live.filter((l) => l.o.side === 'buy')
  const want = bids.reduce((s, l) => s + l.usd * (1 + fee), 0)
  if (want > availCash && want > 0) for (const l of bids) l.usd *= Math.max(0, availCash) / want
  // An ask never offers more of a coin than is free.
  for (const l of live) if (l.o.side === 'sell') l.usd = Math.min(l.usd, Math.max(0, availUnits[l.o.coin] ?? 0) * l.price)

  return lines.map((l): CbPlanLine => {
    if (!('o' in l)) return l
    const { o, productId } = l
    const p = products[productId] as CbProduct
    const skip = (why: string): CbPlanLine => ({ state: 'skipped', coin: o.coin, side: o.side, productId, why: o.why, skip: why })
    const limitPrice = toStep(l.price, (p.price_increment ?? p.quote_increment) as string, o.side === 'buy' ? 'down' : 'up')
    if (!limitPrice || !(Number(limitPrice) > 0)) return skip('The price does not fit Coinbase’s price step.')
    const baseSize = toStep(l.usd / Number(limitPrice), p.base_increment as string, 'down')
    const base = Number(baseSize)
    const usd = base * Number(limitPrice)
    if (!baseSize || !(base > 0) || usd < DIAL_MIN_ORDER_USD || base < Number(p.base_min_size ?? 0) || usd < Number(p.quote_min_size ?? 0)) {
      return skip(cap <= 0 ? 'The day’s dollar ceiling is used up.' : 'Too small to place after the limits.')
    }
    return { state: 'ready', coin: o.coin, side: o.side, productId, why: o.why, limitPrice, baseSize, usd, clientOrderId: cbClientOrderId(keyTail, dayKey, productId, o.side), endTime }
  })
}

/**
 * One order per coin and side a day. A line whose id Coinbase already holds
 * from today, in any state, is not offered again: a second press must not
 * look like it would add to the first.
 */
export function cbMarkPlaced(lines: CbPlanLine[], todayRows: { client_order_id?: string }[]): CbPlanLine[] {
  const seen = new Set(todayRows.map((r) => r.client_order_id).filter(isDialOrderId))
  return lines.map((l) =>
    l.state === 'ready' && seen.has(l.clientOrderId) ? { state: 'skipped', coin: l.coin, side: l.side, productId: l.productId, why: l.why, skip: 'Already placed today. The dial places one order per coin and side a day.' } : l,
  )
}

type Ready = Extract<CbPlanLine, { state: 'ready' }>
export const cbReady = (lines: CbPlanLine[]): Ready[] => lines.filter((l): l is Ready => l.state === 'ready')

/** What the person saw. Placing recomputes the plan and refuses if this no longer matches. */
export function cbPlanHash(lines: CbPlanLine[]): string {
  const seen = cbReady(lines).map((l) => [l.clientOrderId, l.productId, l.side, l.limitPrice, l.baseSize, l.endTime])
  return createHash('sha256').update(JSON.stringify(seen)).digest('hex').slice(0, 24)
}

/** The exact body Coinbase is sent for one line. */
export function cbOrderBody(l: Ready) {
  return {
    client_order_id: l.clientOrderId,
    product_id: l.productId,
    side: l.side === 'buy' ? ('BUY' as const) : ('SELL' as const),
    order_configuration: { limit_limit_gtd: { base_size: l.baseSize, limit_price: l.limitPrice, end_time: l.endTime, post_only: true as const } },
  }
}

// ── What Coinbase says back ────────────────────────────────────────────────

export interface CbOrderRow {
  order_id?: string
  client_order_id?: string
  product_id?: string
  side?: string
  status?: string
  created_time?: string
  filled_value?: string
  filled_size?: string
  order_configuration?: { limit_limit_gtd?: { base_size?: string; limit_price?: string; end_time?: string }; limit_limit_gtc?: { base_size?: string; limit_price?: string } }
}

const RESTING = new Set(['OPEN', 'PENDING', 'QUEUED', 'EDIT_QUEUED', 'CANCEL_QUEUED'])
const pos = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** The dial's own orders among a list: by the mark on the id, nothing else. */
export function cbDialOrders(rows: CbOrderRow[]): CbOrderRow[] {
  return rows.filter((r) => isDialOrderId(r.client_order_id))
}

export const cbIsResting = (r: CbOrderRow): boolean => RESTING.has(r.status ?? '')

/**
 * Dollars the dial has already put to work today: the full size of what is
 * still resting, and what actually filled of everything else. An order with
 * no readable size counts as nothing only if it also has no fill.
 */
export function cbSpentToday(rows: CbOrderRow[], dayStartMs: number): number {
  let usd = 0
  for (const r of cbDialOrders(rows)) {
    const t = Date.parse(r.created_time ?? '')
    if (!Number.isFinite(t) || t < dayStartMs) continue
    const cfg = r.order_configuration?.limit_limit_gtd ?? r.order_configuration?.limit_limit_gtc
    const full = pos(cfg?.base_size) * pos(cfg?.limit_price)
    usd += cbIsResting(r) ? Math.max(full, pos(r.filled_value)) : pos(r.filled_value)
  }
  return usd
}

export interface CbPlaceResult {
  coin: string
  side: 'buy' | 'sell'
  productId: string
  ok: boolean
  orderId: string | null
  /** Coinbase's own reason, when it refused. */
  reason: string | null
}

/** Read one create-order answer against the line that was sent. A success for some other order is not a success. */
export function cbReadPlaced(l: Ready, body: unknown): CbPlaceResult {
  const base = { coin: l.coin, side: l.side, productId: l.productId }
  const b = (body ?? {}) as { success?: boolean; success_response?: { order_id?: string; product_id?: string; side?: string; client_order_id?: string }; error_response?: { error?: string; message?: string; new_order_failure_reason?: string; preview_failure_reason?: string } }
  if (b.success === true && b.success_response?.order_id) {
    const s = b.success_response
    const same = s.product_id === l.productId && s.side === (l.side === 'buy' ? 'BUY' : 'SELL') && (s.client_order_id === undefined || s.client_order_id === l.clientOrderId)
    if (!same) return { ...base, ok: false, orderId: s.order_id ?? null, reason: 'Coinbase answered with a different order than the one sent. Check the account.' }
    return { ...base, ok: true, orderId: s.order_id ?? null, reason: null }
  }
  const e = b.error_response
  const code = e?.new_order_failure_reason ?? e?.error ?? e?.preview_failure_reason ?? ''
  const words: Record<string, string> = {
    INSUFFICIENT_FUND: 'Not enough free balance.',
    INSUFFICIENT_FUNDS: 'Not enough free balance.',
    INVALID_LIMIT_PRICE_POST_ONLY: 'The market moved through the price, so it would not rest. Not placed.',
    INVALID_SIZE_PRECISION: 'Coinbase did not accept the size step.',
    INVALID_PRICE_PRECISION: 'Coinbase did not accept the price step.',
    ORDER_ENTRY_DISABLED: 'Coinbase is not taking orders for this product right now.',
  }
  return { ...base, ok: false, orderId: null, reason: words[code] ?? (code ? `Coinbase refused it (${code}).` : 'Coinbase refused it and gave no reason.') }
}

export interface CbOpenOrder {
  orderId: string
  productId: string
  side: 'buy' | 'sell'
  baseSize: string
  limitPrice: string
  endTime: string | null
}

export function cbOpenView(rows: CbOrderRow[]): CbOpenOrder[] {
  return cbDialOrders(rows)
    .filter((r) => cbIsResting(r) && !!r.order_id)
    .map((r) => {
      const cfg = r.order_configuration?.limit_limit_gtd
      return { orderId: r.order_id as string, productId: r.product_id ?? '', side: r.side === 'SELL' ? ('sell' as const) : ('buy' as const), baseSize: cfg?.base_size ?? '', limitPrice: cfg?.limit_price ?? '', endTime: cfg?.end_time ?? null }
    })
}

export type CbPlanAnswer =
  | { state: 'stopped'; why: string }
  | {
      state: 'plan'
      quote: CbQuote
      lines: CbPlanLine[]
      hash: string
      /** Basket plus cash, at the last daily close. */
      equity: number
      cap: number
      spentToday: number
      /** Null when the orders may be placed; otherwise the one reason they may not. */
      blocked: string | null
      open: CbOpenOrder[]
      readAt: string
    }

export type CbPlaceAnswer = { state: 'stopped'; why: string } | { state: 'changed'; plan: CbPlanAnswer } | { state: 'placed'; results: CbPlaceResult[]; plan: CbPlanAnswer }

export type CbCancelAnswer = { state: 'stopped'; why: string } | { state: 'cancelled'; asked: number; cancelled: number; open: CbOpenOrder[] }
