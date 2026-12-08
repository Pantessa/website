// ─────────────────────────────────────────────────────────────────────────
//  THE DIAL — the pure half (2026-12-08, prototype, paper only).
//
//  A person names a basket of two to five coins, says which phase of the
//  cycle they think the market is in, and sets limits. Fixed rules turn that
//  into resting limit orders. Nothing here predicts: the phase is the
//  person's call, and the rules only carry it out the same way every day.
//
//  Trust model, same as every native venue: no model writes an order. The
//  phase and the limits are the person's; size, side and price are derived
//  from the bars by the functions below.
//
//  What the rules do, in one breath: each phase holds a share of the wallet
//  in cash and splits the rest evenly across the basket. When a coin sits
//  under its share the rules rest a bid below the last close; when it sits
//  over, an ask above it. How far away, how much a day, and whether the phase
//  buys or sells at all are the preset. An order placed after a day's close
//  can fill only on the NEXT day, only if that day traded through its price,
//  and it lapses that night.
//
//  This module is PURE (no network, no clock, no DB): presets, the planner,
//  the replay and its tallies. lib/dial-server.ts loads the bars.
//  Pinned in scripts/dial-pins.ts.
// ─────────────────────────────────────────────────────────────────────────

/** The page. Public: looking needs no wallet (lib/app-entry isPublicAppPath). */
export const DIAL_HREF = '/dial'

export function isDialPath(pathname: string): boolean {
  const path = pathname.split(/[?#]/)[0]
  return path === DIAL_HREF || path === `${DIAL_HREF}/`
}

export const DIAL_PHASES = ['accumulation', 'bear_trap', 'greed', 'delusion', 'bull_trap', 'capitulation'] as const
export type DialPhase = (typeof DIAL_PHASES)[number]

export interface DialPreset {
  key: DialPhase
  label: string
  /** One plain sentence: what the wallet does in this phase. */
  does: string
  /** Share of the wallet held in cash, 0..1. */
  cash: number
  /** Whether the phase rests bids at all. */
  buys: boolean
  /** A bid rests this many days' ranges (ATR 14) below the last close. */
  bidAtr: number
  /** The most one coin may be bought in a day, as a share of the wallet. */
  buyStep: number
  /** Whether the phase rests asks at all. */
  sells: boolean
  /** An ask rests this many days' ranges above the last close. */
  askAtr: number
  /** The most one coin may be sold in a day, as a share of the wallet. */
  sellStep: number
}

export const DIAL_PRESETS: Record<DialPhase, DialPreset> = {
  accumulation: {
    key: 'accumulation',
    label: 'Accumulation',
    does: 'Buys small dips a little each day and sells only what has grown past its share.',
    cash: 0.4, buys: true, bidAtr: 0.5, buyStep: 0.03, sells: true, askAtr: 1.5, sellStep: 0.02,
  },
  bear_trap: {
    key: 'bear_trap',
    label: 'Bear trap',
    does: 'Buys deeper dips in bigger steps and does not sell.',
    cash: 0.2, buys: true, bidAtr: 1, buyStep: 0.05, sells: false, askAtr: 0, sellStep: 0,
  },
  greed: {
    key: 'greed',
    label: 'Greed',
    does: 'Stops adding, holds, and trims a coin that has run past its share.',
    cash: 0.1, buys: false, bidAtr: 0, buyStep: 0, sells: true, askAtr: 1, sellStep: 0.03,
  },
  delusion: {
    key: 'delusion',
    label: 'Delusion',
    does: 'Does not buy. Sells into strength in large steps, close to the price.',
    cash: 0.6, buys: false, bidAtr: 0, buyStep: 0, sells: true, askAtr: 0.25, sellStep: 0.1,
  },
  bull_trap: {
    key: 'bull_trap',
    label: 'Bull trap',
    does: 'Does not buy. Sells bounces until most of the wallet is cash.',
    cash: 0.8, buys: false, bidAtr: 0, buyStep: 0, sells: true, askAtr: 0.5, sellStep: 0.1,
  },
  capitulation: {
    key: 'capitulation',
    label: 'Capitulation',
    does: 'Keeps almost everything in cash and rests tiny bids far below the price.',
    cash: 0.9, buys: true, bidAtr: 1.5, buyStep: 0.01, sells: false, askAtr: 0, sellStep: 0,
  },
}

export function isDialPhase(v: unknown): v is DialPhase {
  return typeof v === 'string' && (DIAL_PHASES as readonly string[]).includes(v)
}

// ── Limits ─────────────────────────────────────────────────────────────────

export const DIAL_MIN_COINS = 2
export const DIAL_MAX_COINS = 5
/** A coin this close to its share is left alone (share of the wallet). */
export const DIAL_BAND = 0.02
/** Orders under this are not worth a fee. */
export const DIAL_MIN_ORDER_USD = 10
export const DIAL_ATR_BARS = 14
/** Daily bars the replay may walk; the first DIAL_ATR_BARS are warm-up. */
export const DIAL_MIN_DAYS = 30
export const DIAL_MAX_DAYS = 365

export type DialStart = 'cash' | 'basket'

export interface DialLimits {
  /** Wallet value at the start, in dollars. */
  startUsd: number
  /** `cash`: all cash. `basket`: already split evenly across the coins. */
  start: DialStart
  /** The most of the wallet one coin may be, 0..1. */
  maxCoin: number
  /** The most that may be put on order in one day, as a share of the wallet. */
  maxTurnover: number
  /** The venue's fee on a filled order, as a fraction (0.0006 = 0.06%). */
  fee: number
  /** Stop placing orders once the wallet is this far under its peak; 0 = off. */
  brake: number
}

export const DIAL_DEFAULT_LIMITS: DialLimits = { startUsd: 100_000, start: 'cash', maxCoin: 0.3, maxTurnover: 0.1, fee: 0.001, brake: 0.2 }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** Limits as typed by a person, pulled into the ranges the rules are written for. */
export function clampLimits(raw: Partial<DialLimits>): DialLimits {
  const d = DIAL_DEFAULT_LIMITS
  return {
    startUsd: clamp(num(raw.startUsd, d.startUsd), 100, 100_000_000),
    start: raw.start === 'basket' ? 'basket' : 'cash',
    maxCoin: clamp(num(raw.maxCoin, d.maxCoin), 0.05, 1),
    maxTurnover: clamp(num(raw.maxTurnover, d.maxTurnover), 0.005, 1),
    fee: clamp(num(raw.fee, d.fee), 0, 0.02),
    brake: clamp(num(raw.brake, d.brake), 0, 0.9),
  }
}

/** The share of the wallet each coin aims at in a phase: what is not cash,
 *  split evenly, never past the person's per-coin limit. */
export function targetShare(phase: DialPhase, coins: number, maxCoin: number): number {
  if (coins <= 0) return 0
  return Math.min(maxCoin, (1 - DIAL_PRESETS[phase].cash) / coins)
}

// ── Bars ───────────────────────────────────────────────────────────────────

export interface DialBar {
  /** Unix seconds, the day's open (UTC). */
  t: number
  o: number
  h: number
  l: number
  c: number
}

/** Keep only the days every coin has, oldest first, so index i is the same
 *  day in every series. A day is its UTC date. */
export function alignBars(series: Record<string, DialBar[]>): Record<string, DialBar[]> {
  const coins = Object.keys(series)
  const day = (t: number) => Math.floor(t / 86_400)
  let common: Set<number> | null = null
  for (const c of coins) {
    const days = new Set(series[c].map((b) => day(b.t)))
    if (common === null) {
      common = days
    } else {
      const kept = new Set<number>()
      for (const d of common) if (days.has(d)) kept.add(d)
      common = kept
    }
  }
  const out: Record<string, DialBar[]> = {}
  for (const c of coins) {
    const seen = new Set<number>()
    out[c] = series[c]
      .filter((b) => {
        const d = day(b.t)
        if (!common!.has(d) || seen.has(d)) return false
        seen.add(d)
        return b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0
      })
      .sort((a, b) => a.t - b.t)
  }
  // A bad bar dropped from one coin must drop that day from all of them.
  const lens = new Set(coins.map((c) => out[c].length))
  if (lens.size > 1) {
    const ok = new Set<number>()
    const counts = new Map<number, number>()
    for (const c of coins) for (const b of out[c]) counts.set(day(b.t), (counts.get(day(b.t)) ?? 0) + 1)
    for (const [d, n] of counts) if (n === coins.length) ok.add(d)
    for (const c of coins) out[c] = out[c].filter((b) => ok.has(day(b.t)))
  }
  return out
}

/** Average true range over the DIAL_ATR_BARS bars ending at index i. Reads
 *  nothing after i. Null until there are enough bars. */
export function atrAt(bars: DialBar[], i: number): number | null {
  if (i < DIAL_ATR_BARS || i >= bars.length) return null
  let sum = 0
  for (let k = i - DIAL_ATR_BARS + 1; k <= i; k++) {
    const b = bars[k]
    const pc = bars[k - 1].c
    sum += Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc))
  }
  return sum / DIAL_ATR_BARS
}

// ── The planner ────────────────────────────────────────────────────────────

export interface DialWallet {
  cash: number
  /** Units held per coin. */
  units: Record<string, number>
}

export interface DialOrder {
  coin: string
  side: 'buy' | 'sell'
  /** Dollars on the order at its limit price. */
  usd: number
  limit: number
  /** One plain sentence saying why the rules placed it. */
  why: string
}

export function walletValue(w: DialWallet, px: Record<string, number>): number {
  let v = w.cash
  for (const c of Object.keys(w.units)) v += (w.units[c] ?? 0) * (px[c] ?? 0)
  return v
}

const pct = (v: number) => `${(v * 100).toFixed(1).replace(/\.0$/, '')}%`
export function fmtPx(p: number): string {
  if (p >= 1000) return Math.round(p).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  if (p >= 1) return p.toFixed(2)
  if (p >= 0.01) return p.toFixed(4)
  return p.toPrecision(3)
}
const ranges = (n: number) => (n === 1 ? "one day's range" : n === 0.5 ? "half a day's range" : n === 0.25 ? "a quarter of a day's range" : `${n} days' ranges`)

/**
 * The orders the rules rest after a day's close. `px` is each coin's close,
 * `atr` its average daily range. Deterministic, and it reads only what it is
 * handed.
 */
export function planOrders(input: {
  phase: DialPhase
  coins: string[]
  wallet: DialWallet
  px: Record<string, number>
  atr: Record<string, number | null>
  limits: DialLimits
}): DialOrder[] {
  const { phase, coins, wallet, px, atr, limits } = input
  const preset = DIAL_PRESETS[phase]
  const equity = walletValue(wallet, px)
  if (!(equity > 0)) return []
  const share = targetShare(phase, coins.length, limits.maxCoin)
  const orders: DialOrder[] = []
  for (const coin of coins) {
    const price = px[coin]
    const range = atr[coin]
    if (!(price > 0) || range == null || !(range > 0)) continue
    const held = (wallet.units[coin] ?? 0) * price
    const gap = share - held / equity
    if (gap > DIAL_BAND && preset.buys) {
      const limit = price - preset.bidAtr * range
      if (!(limit > 0)) continue
      orders.push({
        coin, side: 'buy', limit,
        usd: Math.min(gap, preset.buyStep) * equity,
        why: `${coin} is ${pct(held / equity)} of the wallet and ${preset.label} aims at ${pct(share)}. Bid ${ranges(preset.bidAtr)} below the last close.`,
      })
    } else if (gap < -DIAL_BAND && preset.sells) {
      orders.push({
        coin, side: 'sell', limit: price + preset.askAtr * range,
        usd: Math.min(-gap, preset.sellStep) * equity,
        why: `${coin} is ${pct(held / equity)} of the wallet and ${preset.label} aims at ${pct(share)}. Ask ${ranges(preset.askAtr)} above the last close.`,
      })
    }
  }
  // The day's limit covers everything put on order, buys and sells together.
  const total = orders.reduce((s, o) => s + o.usd, 0)
  const cap = limits.maxTurnover * equity
  if (total > cap && total > 0) for (const o of orders) o.usd *= cap / total
  // Bids can never ask for more cash than there is, fee included.
  const bids = orders.filter((o) => o.side === 'buy')
  const want = bids.reduce((s, o) => s + o.usd * (1 + limits.fee), 0)
  if (want > wallet.cash && want > 0) for (const o of bids) o.usd *= Math.max(0, wallet.cash) / want
  return orders.filter((o) => o.usd >= DIAL_MIN_ORDER_USD)
}

// ── The replay ─────────────────────────────────────────────────────────────

export interface DialFill extends DialOrder {
  /** Unix seconds of the day it filled. */
  t: number
  price: number
  feeUsd: number
}

export interface DialDay {
  t: number
  /** The wallet run by the rules, at the day's close. */
  dial: number
  /** The same starting wallet, never traded. */
  alone: number
  /** The starting dollars split evenly across the basket on day one, never traded. */
  basket: number
}

export interface DialReplay {
  days: DialDay[]
  fills: DialFill[]
  /** Orders resting after the last bar: what would be placed now. */
  resting: DialOrder[]
  stats: {
    startUsd: number
    dialUsd: number
    aloneUsd: number
    basketUsd: number
    feesUsd: number
    tradedUsd: number
    buys: number
    sells: number
    /** Orders placed that never filled. */
    lapsed: number
    dialDrawdown: number
    aloneDrawdown: number
    basketDrawdown: number
    /** Unix seconds of the day the brake stopped the rules, or null. */
    brakedAt: number | null
  }
  wallet: DialWallet
}

function startWallet(coins: string[], px: Record<string, number>, limits: DialLimits): DialWallet {
  const units: Record<string, number> = {}
  for (const c of coins) units[c] = 0
  if (limits.start === 'cash') return { cash: limits.startUsd, units }
  const each = limits.startUsd / coins.length
  for (const c of coins) units[c] = each / px[c]
  return { cash: 0, units }
}

/**
 * Walk the rules over aligned daily bars. `bars[coin][i]` must be the same
 * day for every coin (alignBars). The walk starts at the first bar with an
 * average range and ends at the last bar.
 *
 * The fill rule is the conservative one: a bid fills only if the next day's
 * low reached it, at the bid or at that day's open if the open was already
 * lower; an ask is the mirror. An order that does not fill lapses.
 */
export function replayDial(input: { phase: DialPhase; coins: string[]; bars: Record<string, DialBar[]>; limits: DialLimits }): DialReplay {
  const { phase, coins, bars, limits } = input
  const n = Math.min(...coins.map((c) => bars[c]?.length ?? 0))
  const first = DIAL_ATR_BARS
  const empty: DialReplay = {
    days: [], fills: [], resting: [],
    stats: { startUsd: limits.startUsd, dialUsd: limits.startUsd, aloneUsd: limits.startUsd, basketUsd: limits.startUsd, feesUsd: 0, tradedUsd: 0, buys: 0, sells: 0, lapsed: 0, dialDrawdown: 0, aloneDrawdown: 0, basketDrawdown: 0, brakedAt: null },
    wallet: { cash: limits.startUsd, units: {} },
  }
  if (!Number.isFinite(n) || n <= first) return empty

  const closeAt = (i: number) => Object.fromEntries(coins.map((c) => [c, bars[c][i].c])) as Record<string, number>
  const wallet = startWallet(coins, closeAt(first), limits)
  const alone: DialWallet = { cash: wallet.cash, units: { ...wallet.units } }
  const even = startWallet(coins, closeAt(first), { ...limits, start: 'basket' })

  const days: DialDay[] = []
  const fills: DialFill[] = []
  let resting: DialOrder[] = []
  let fees = 0
  let traded = 0
  let lapsed = 0
  let peak = 0
  let alonePeak = 0
  let dd = 0
  let aloneDd = 0
  let evenPeak = 0
  let evenDd = 0
  let brakedAt: number | null = null

  for (let i = first; i < n; i++) {
    // 1. Yesterday's orders meet today's bar.
    for (const o of resting) {
      const b = bars[o.coin][i]
      if (o.side === 'buy') {
        if (b.l > o.limit) { lapsed++; continue }
        const price = Math.min(o.limit, b.o)
        const fee = o.usd * limits.fee
        if (o.usd + fee > wallet.cash + 1e-9) { lapsed++; continue }
        wallet.cash -= o.usd + fee
        wallet.units[o.coin] = (wallet.units[o.coin] ?? 0) + o.usd / price
        fees += fee
        traded += o.usd
        fills.push({ ...o, t: b.t, price, feeUsd: fee })
      } else {
        if (b.h < o.limit) { lapsed++; continue }
        const price = Math.max(o.limit, b.o)
        const units = Math.min(wallet.units[o.coin] ?? 0, o.usd / o.limit)
        if (!(units > 0)) { lapsed++; continue }
        const got = units * price
        const fee = got * limits.fee
        wallet.units[o.coin] = (wallet.units[o.coin] ?? 0) - units
        wallet.cash += got - fee
        fees += fee
        traded += got
        fills.push({ ...o, usd: got, t: b.t, price, feeUsd: fee })
      }
    }
    resting = []

    // 2. Mark both wallets at the close.
    const px = closeAt(i)
    const value = walletValue(wallet, px)
    const aloneValue = walletValue(alone, px)
    peak = Math.max(peak, value)
    alonePeak = Math.max(alonePeak, aloneValue)
    if (peak > 0) dd = Math.max(dd, 1 - value / peak)
    if (alonePeak > 0) aloneDd = Math.max(aloneDd, 1 - aloneValue / alonePeak)
    const evenValue = walletValue(even, px)
    evenPeak = Math.max(evenPeak, evenValue)
    if (evenPeak > 0) evenDd = Math.max(evenDd, 1 - evenValue / evenPeak)
    days.push({ t: bars[coins[0]][i].t, dial: value, alone: aloneValue, basket: evenValue })

    // 3. The brake: once tripped, the rules place nothing more.
    if (brakedAt === null && limits.brake > 0 && peak > 0 && 1 - value / peak >= limits.brake) brakedAt = bars[coins[0]][i].t
    if (brakedAt !== null) continue

    // 4. Tonight's orders, from tonight's close and the range up to tonight.
    const atr = Object.fromEntries(coins.map((c) => [c, atrAt(bars[c], i)])) as Record<string, number | null>
    resting = planOrders({ phase, coins, wallet, px, atr, limits })
  }

  const last = days[days.length - 1]
  return {
    days,
    fills,
    resting,
    stats: {
      startUsd: limits.startUsd,
      dialUsd: last.dial,
      aloneUsd: last.alone,
      basketUsd: last.basket,
      feesUsd: fees,
      tradedUsd: traded,
      buys: fills.filter((f) => f.side === 'buy').length,
      sells: fills.filter((f) => f.side === 'sell').length,
      lapsed,
      dialDrawdown: dd,
      aloneDrawdown: aloneDd,
      basketDrawdown: evenDd,
      brakedAt,
    },
    wallet,
  }
}

// ── What a person typed ────────────────────────────────────────────────────

/** A basket as typed: comma or space separated tickers. Upper-cased, de-duped,
 *  in the order given. Nothing here knows whether a ticker has a chart. */
export function parseBasket(raw: string): string[] {
  const out: string[] = []
  for (const part of raw.split(/[\s,]+/)) {
    const sym = part.trim().toUpperCase().replace(/^\$/, '')
    if (!/^[A-Z0-9.]{1,12}$/.test(sym)) continue
    if (!out.includes(sym)) out.push(sym)
  }
  return out
}

export function basketRefusal(coins: string[]): string | null {
  if (coins.length < DIAL_MIN_COINS) return `Name at least ${DIAL_MIN_COINS} coins to move between.`
  if (coins.length > DIAL_MAX_COINS) return `The dial moves between at most ${DIAL_MAX_COINS} coins.`
  return null
}

export function clampDays(raw: unknown): number {
  const v = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : 90
  return clamp(v, DIAL_MIN_DAYS, DIAL_MAX_DAYS)
}
