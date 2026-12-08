// ─────────────────────────────────────────────────────────────────────────
//  THE DIAL · orders on the owner's own Coinbase account, the I/O half
//  (2026-12-08).
//
//  Three things, each for the site owner's own account and each started by a
//  press on /dial (nothing here runs on a timer):
//
//    plan     read the account, the last closed daily bars and Coinbase's
//             live book, and say exactly which orders tonight's rules make
//    place    build that plan AGAIN, refuse if it is not the plan the person
//             saw, then send each order
//    cancel   cancel the dial's own resting orders, found by the mark on
//             their ids, and no other order
//
//  Fences, all checked before a single order leaves:
//    · the key must be able to trade and must NOT be able to transfer
//      (lib/coinbase-account cbVerdict, read fresh each time)
//    · COINBASE_DIAL_DAILY_USD must be a positive number: the most dollars
//      the dial may put on order in one UTC day. Unset means placing is off.
//    · every order is a post-only limit, good until the daily close
//      (lib/coinbase-orders cbOrderBody is the only body this file sends)
//
//  This file can reach exactly two write paths on Coinbase: create order and
//  cancel orders. It has no transfer, withdrawal, convert or send path.
// ─────────────────────────────────────────────────────────────────────────

import { CB_API_HOST } from '@/lib/coinbase-account'
import { cbOwnerKey, cbSignRequest, readCoinbaseAccount } from '@/lib/coinbase-account-server'
import {
  cbDailyCap,
  cbDayKey,
  cbDayStartMs,
  cbDialOrders,
  cbEndTime,
  cbIsResting,
  cbLiveWallet,
  cbMarkPlaced,
  cbOpenView,
  cbOrderBody,
  cbPlanHash,
  cbProductId,
  cbReadPlaced,
  cbReady,
  cbShapeOrders,
  cbSpentToday,
  closedBars,
  type CbBook,
  type CbCancelAnswer,
  type CbOrderRow,
  type CbPlaceAnswer,
  type CbPlaceResult,
  type CbPlanAnswer,
  type CbProduct,
  type CbQuote,
} from '@/lib/coinbase-orders'
import { DIAL_ATR_BARS, atrAt, planOrders, walletValue, type DialLimits, type DialPhase } from '@/lib/dial'
import { loadDialBars } from '@/lib/dial-server'

const TIMEOUT_MS = 8_000
const MAX_PAGES = 4
const ORDERS = '/api/v3/brokerage/orders'
const CANCEL = '/api/v3/brokerage/orders/batch_cancel'
const LIST = '/api/v3/brokerage/orders/historical/batch'

export interface CbDialAsk {
  coins: string[]
  phase: DialPhase
  limits: DialLimits
  quote: CbQuote
  /** Dollars. Under this, nothing is placed. 0 is no floor. */
  floor: number
}

type Key = { name: string; pem: string }
type Got<T> = { ok: true; body: T } | { ok: false; status: number }

/** Coinbase's public market data: no key is sent. */
async function pub<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`https://${CB_API_HOST}${path}`, { headers: { accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

async function signed<T>(key: Key, method: 'GET' | 'POST', path: string, opts: { query?: string; body?: unknown } = {}): Promise<Got<T>> {
  try {
    const jwt = await cbSignRequest(key.name, key.pem, method, path)
    const res = await fetch(`https://${CB_API_HOST}${path}${opts.query ?? ''}`, {
      method,
      headers: { authorization: `Bearer ${jwt}`, accept: 'application/json', ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) return { ok: false, status: res.status }
    return { ok: true, body: (await res.json()) as T }
  } catch {
    return { ok: false, status: 0 }
  }
}

async function listOrders(key: Key, filter: string): Promise<CbOrderRow[] | null> {
  const rows: CbOrderRow[] = []
  let cursor = ''
  for (let page = 0; page < MAX_PAGES; page++) {
    const got = await signed<{ orders?: CbOrderRow[]; has_next?: boolean; cursor?: string }>(key, 'GET', LIST, { query: `?${filter}&limit=250${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}` })
    if (!got.ok) return null
    rows.push(...(got.body.orders ?? []))
    if (!got.body.has_next || !got.body.cursor) break
    cursor = got.body.cursor
  }
  return rows
}

const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const stopped = (why: string) => ({ state: 'stopped' as const, why })

/** Tonight's orders for the owner's account, exactly as they would be sent. Sends nothing. */
export async function planCoinbase(ask: CbDialAsk, nowMs = Date.now()): Promise<CbPlanAnswer> {
  const key = cbOwnerKey()
  if (!key) return stopped('No whole Coinbase key is set on this server.')

  const loaded = await loadDialBars(ask.coins, 30)
  if (!loaded.ok) return stopped(loaded.refusal)
  const coins = loaded.coins
  const px: Record<string, number> = {}
  const atr: Record<string, number | null> = {}
  const yesterday = cbDayStartMs(nowMs) / 1000 - 86_400
  for (const c of coins) {
    const bars = closedBars(loaded.bars[c], nowMs)
    const last = bars[bars.length - 1]
    if (bars.length <= DIAL_ATR_BARS || !last) return stopped(`${c} has too little price history to place from.`)
    if (last.t < yesterday) return stopped(`${c}'s last daily close is not in yet. Try again in a few minutes.`)
    px[c] = last.c
    atr[c] = atrAt(bars, bars.length - 1)
  }

  const account = await readCoinbaseAccount(coins)
  if (account.state === 'off') return stopped('No Coinbase key is set on this server.')
  if (account.state !== 'ok') return stopped(account.why)

  const { wallet, availCash, availUnits } = cbLiveWallet(account, ask.quote)
  const equity = walletValue(wallet, px)
  const orders = planOrders({ phase: ask.phase, coins, wallet, px, atr, limits: ask.limits })

  const ids = [...new Set(orders.map((o) => cbProductId(o.coin, ask.quote)))]
  const products: Record<string, CbProduct | null> = {}
  const books: Record<string, CbBook | null> = {}
  await Promise.all(
    ids.map(async (id) => {
      const [p, b] = await Promise.all([
        pub<CbProduct>(`/api/v3/brokerage/market/products/${encodeURIComponent(id)}`),
        pub<{ pricebook?: { bids?: { price?: string }[]; asks?: { price?: string }[] } }>(`/api/v3/brokerage/market/product_book?product_id=${encodeURIComponent(id)}&limit=1`),
      ])
      products[id] = p
      const bid = Number(b?.pricebook?.bids?.[0]?.price)
      const ask_ = Number(b?.pricebook?.asks?.[0]?.price)
      books[id] = bid > 0 && ask_ > 0 ? { bid, ask: ask_ } : null
    }),
  )

  const dayStart = cbDayStartMs(nowMs)
  const [today, open] = await Promise.all([listOrders(key, `start_date=${encodeURIComponent(new Date(dayStart).toISOString())}`), listOrders(key, 'order_status=OPEN')])
  if (!today || !open) return stopped('Coinbase did not list the account’s orders, so nothing is planned. Try again in a moment.')

  const cap = cbDailyCap(process.env.COINBASE_DIAL_DAILY_USD)
  const spentToday = cbSpentToday(today, dayStart)
  const end = cbEndTime(nowMs)
  const endTime = new Date(dayStart + 86_400_000).toISOString().replace('.000Z', 'Z')
  const underFloor = ask.floor > 0 && equity < ask.floor

  const shaped = underFloor
    ? []
    : cbShapeOrders({
        orders,
        quote: ask.quote,
        products,
        books,
        px,
        availCash,
        availUnits,
        fee: ask.limits.fee,
        // With no ceiling set the plan is shown at the rules' own size, and placing stays blocked below.
        capLeft: cap > 0 ? cap - spentToday : Number.POSITIVE_INFINITY,
        keyTail: account.keyTail,
        dayKey: cbDayKey(nowMs),
        endTime,
      })
  const lines = cbMarkPlaced(shaped, today)

  const blocked = !account.canTrade
    ? 'This key cannot trade. Make a key with View and Trade, no Transfer.'
    : cap <= 0
      ? 'Placing is off: no daily dollar ceiling is set on this server (COINBASE_DIAL_DAILY_USD).'
      : !end.ok
        ? end.why
        : underFloor
          ? `The basket and cash are worth ${usd0.format(equity)}, under your floor of ${usd0.format(ask.floor)}. Nothing is placed.`
          : null

  return { state: 'plan', quote: ask.quote, lines, hash: cbPlanHash(lines), equity, cap, spentToday, blocked, open: cbOpenView(open), readAt: new Date(nowMs).toISOString() }
}

const httpWords = (status: number): string =>
  status === 401 || status === 403 ? 'Coinbase refused the key for this order.' : status === 0 ? 'Coinbase could not be reached. Check the account before trying again.' : `Coinbase did not take it (HTTP ${status}).`

/**
 * Send tonight's orders. The plan is built again here; `hash` is the plan the
 * person pressed on, and anything else is handed back unsent to be read again.
 */
export async function placeCoinbase(ask: CbDialAsk, hash: string): Promise<CbPlaceAnswer> {
  const plan = await planCoinbase(ask)
  if (plan.state === 'stopped') return plan
  if (plan.blocked) return stopped(plan.blocked)
  if (!hash || plan.hash !== hash) return { state: 'changed', plan }
  const ready = cbReady(plan.lines)
  if (ready.length === 0) return stopped('There is nothing to place tonight.')
  // The shaper already keeps inside the ceiling. Checked once more where the orders leave.
  const total = ready.reduce((s, l) => s + l.usd, 0)
  if (!(plan.cap > 0) || total > plan.cap - plan.spentToday + 0.01) return stopped('The orders would pass the day’s dollar ceiling. Nothing was sent.')
  const key = cbOwnerKey()
  if (!key) return stopped('No whole Coinbase key is set on this server.')

  const results: CbPlaceResult[] = []
  for (const line of ready) {
    const got = await signed<unknown>(key, 'POST', ORDERS, { body: cbOrderBody(line) })
    if (!got.ok) {
      results.push({ coin: line.coin, side: line.side, productId: line.productId, ok: false, orderId: null, reason: httpWords(got.status) })
      // A refused key or a dead line will not get better on the next order.
      if (got.status === 401 || got.status === 403 || got.status === 0) break
      continue
    }
    results.push(cbReadPlaced(line, got.body))
  }
  return { state: 'placed', results, plan: await planCoinbase(ask) }
}

/** Cancel the dial's own resting orders. An order without the dial's mark is never named. */
export async function cancelCoinbaseDial(): Promise<CbCancelAnswer> {
  const key = cbOwnerKey()
  if (!key) return stopped('No whole Coinbase key is set on this server.')
  const open = await listOrders(key, 'order_status=OPEN')
  if (!open) return stopped('Coinbase did not list the open orders. Nothing was cancelled.')
  const mine = cbDialOrders(open).filter((r) => cbIsResting(r) && !!r.order_id)
  let cancelled = 0
  for (let i = 0; i < mine.length; i += 100) {
    const got = await signed<{ results?: { success?: boolean }[] }>(key, 'POST', CANCEL, { body: { order_ids: mine.slice(i, i + 100).map((r) => r.order_id) } })
    if (!got.ok) return stopped(`${httpWords(got.status)} ${cancelled} of ${mine.length} were cancelled before that.`)
    cancelled += (got.body.results ?? []).filter((r) => r.success === true).length
  }
  const after = await listOrders(key, 'order_status=OPEN')
  return { state: 'cancelled', asked: mine.length, cancelled, open: cbOpenView(after ?? []) }
}
