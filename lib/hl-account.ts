// A HYPERLIQUID ACCOUNT, READ IN THE BROWSER (squad hyper, lane `account`,
// 2026-12-14).
//
// The Hyperliquid app page used to draw from a splash tile the server filled
// once per scan: five positions, no entry, no liquidation price, no orders,
// no fills. This file reads the venue's keyless info API directly (the way
// lib/battle-feed reads the markets) so the page can refresh on its own, and
// folds the raw payloads into ONE view the section draws.
//
// Two halves:
//   1. PURE: `hlAccountView(raw)` and its helpers. They take the venue's
//      payloads exactly as it returned them and never invent a number: a part
//      that was not read is `null` and is named in `unread`.
//   2. READS: `readHl*`, thin POSTs to https://api.hyperliquid.xyz/info. A
//      wallet ADDRESS is public; nothing here can sign or move anything.
//
// Shapes measured against the live API on 2026-12-14 (they drift: re-measure
// before trusting a field this file does not already read):
//   clearinghouseState {user, dex?} → { marginSummary: { accountValue,
//     totalNtlPos, totalMarginUsed }, withdrawable, assetPositions: [{ position:
//     { coin, szi, entryPx, positionValue, unrealizedPnl, returnOnEquity,
//     liquidationPx | null, marginUsed, leverage: { type, value },
//     cumFunding: { sinceOpen } } }] }. A builder dex names its coins
//     `xyz:TSLA`. An address with no account answers zeros, not an error.
//   frontendOpenOrders {user, dex?} → [{ coin, side: 'B' | 'A', limitPx, sz,
//     oid, timestamp, isTrigger, triggerPx, triggerCondition, orderType
//     ('Limit' | 'Stop Market' | 'Take Profit Market' | …), reduceOnly,
//     isPositionTpsl }]. Without `dex` it lists the MAIN book only. A
//     position-wide stop has sz "0.0".
//   userFills {user} → the newest 2000, newest first: { coin, px, sz, side,
//     time, dir ('Open Long' | 'Close Short' | 'Buy' | …), closedPnl, fee,
//     feeToken, tid }. Spot fills are named `@123`, outcome markets `#123`.
//   userFunding {user, startTime} → the OLDEST 500 from startTime, oldest
//     first: { time, delta: { coin, usdc, szi, fundingRate } }. usdc is
//     signed: negative = paid. Every dex is in the one list.
//   portfolio {user} → [[period, { accountValueHistory: [t, v][], pnlHistory:
//     [t, v][], vlm }]] for day | week | month | allTime and perpDay | …. The
//     last point of `day` is the account's total value now, perps AND spot
//     (it equalled perp value + spot USDC to the cent on a classic account,
//     and carried the spot collateral of a unified one).
//   spotClearinghouseState {user} → { balances: [{ coin, total, hold }] }.
//   userAbstraction {user} → "default" | "disabled" | "unifiedAccount" |
//     "portfolioMargin" (a bare JSON string).

import { hlLimitAsk, hlNum, hlStopOrderAsk } from '@/lib/hl-asks'
import { hlAutoAsk } from '@/lib/hl-auto'

export const HL_INFO_URL = 'https://api.hyperliquid.xyz/info'

// ── Raw payloads (only the fields this file reads) ───────────────────────────

export interface RawHlPosition {
  coin?: string
  szi?: string
  entryPx?: string | null
  positionValue?: string
  unrealizedPnl?: string
  returnOnEquity?: string
  liquidationPx?: string | null
  marginUsed?: string
  leverage?: { type?: string; value?: number }
  cumFunding?: { sinceOpen?: string }
}
export interface RawHlState {
  marginSummary?: { accountValue?: string; totalNtlPos?: string; totalMarginUsed?: string }
  withdrawable?: string
  assetPositions?: { position?: RawHlPosition }[]
}
export interface RawHlOrder {
  coin?: string
  side?: string
  limitPx?: string
  sz?: string
  oid?: number
  timestamp?: number
  isTrigger?: boolean
  triggerPx?: string
  triggerCondition?: string
  orderType?: string
  reduceOnly?: boolean
  isPositionTpsl?: boolean
}
export interface RawHlFill {
  coin?: string
  px?: string
  sz?: string
  side?: string
  time?: number
  dir?: string
  closedPnl?: string
  fee?: string
  feeToken?: string
  tid?: number
  oid?: number
}
export interface RawHlFunding {
  time?: number
  delta?: { coin?: string; usdc?: string }
}
export type RawHlPortfolio = [string, { accountValueHistory?: [number, string][]; pnlHistory?: [number, string][]; vlm?: string }][]
export interface RawHlSpot {
  balances?: { coin?: string; total?: string; hold?: string }[]
}

/** What the browser has read so far. `undefined` = not read yet (still
 *  loading); `null` = the read failed. The two are different on the page. */
export interface HlAccountRaw {
  /** Dex name → its clearinghouse state. `''` is the main book. */
  states: Record<string, RawHlState | null | undefined>
  /** Dex name → its resting orders. */
  orders: Record<string, RawHlOrder[] | null | undefined>
  fills?: RawHlFill[] | null
  funding?: { rows: RawHlFunding[]; since: number; complete: boolean } | null
  portfolio?: RawHlPortfolio | null
  spot?: RawHlSpot | null
  abstraction?: string | null
}

// ── The view ─────────────────────────────────────────────────────────────────

export type HlSide = 'long' | 'short'

export interface HlPos {
  /** The venue's own name: `ETH`, `kPEPE`, `xyz:TSLA`. */
  coin: string
  /** The name without its dex: `TSLA`. What a sentence carries. */
  ticker: string
  /** `''` for the main book, else the builder dex (`xyz`). */
  dex: string
  side: HlSide
  valueUsd: number
  pnlUsd: number
  leverage: number | null
  leverageType: 'cross' | 'isolated' | null
  /** Coins held, unsigned. null where the source did not carry it (a tile). */
  size: number | null
  entryPx: number | null
  /** The venue's own mark: positionValue / size. */
  markPx: number | null
  /** Return on the margin behind the position, in percent. */
  roePct: number | null
  /** null = the venue quotes no liquidation price for it. */
  liqPx: number | null
  liqDistancePct: number | null
  marginUsd: number | null
  /** Funding since the position opened, as money to the trader: positive =
   *  received, negative = paid. (The venue's `sinceOpen` is the other way.) */
  fundingUsd: number | null
  /** A stop / target already resting on the venue for this position. */
  stop: HlOrder | null
  target: HlOrder | null
}

export type HlOrderKind = 'limit' | 'stop' | 'target'

export interface HlOrder {
  coin: string
  ticker: string
  dex: string
  oid: number
  side: 'buy' | 'sell'
  kind: HlOrderKind
  /** The venue's own words for the type ("Stop Market"). */
  typeLabel: string
  /** The limit price, or the trigger price of a stop / target. */
  price: number
  /** "above" | "below" for a trigger, read from the venue's condition. */
  triggerWhen: 'above' | 'below' | null
  /** Coins. null = the whole position (a position-wide stop / target). */
  size: number | null
  reduceOnly: boolean
  placedAt: number | null
}

export interface HlFill {
  key: string
  time: number
  coin: string
  ticker: string
  /** The venue's words: "Open Long", "Close Short", "Long > Short". */
  dir: string
  px: number
  size: number
  /** null for a fill that closed nothing. */
  closedPnlUsd: number | null
  /** Signed as the venue signs it: negative = a rebate. */
  fee: number
  feeToken: string
}

export interface HlFundingMarket {
  coin: string
  ticker: string
  paidUsd: number
  receivedUsd: number
  netUsd: number
}
export interface HlFundingView {
  since: number
  /** False when the venue had more rows than this file reads: the totals
   *  then cover `since` to `until`, not the whole window. */
  complete: boolean
  until: number | null
  paidUsd: number
  receivedUsd: number
  netUsd: number
  markets: HlFundingMarket[]
}

export const HL_PERIODS = ['day', 'week', 'month', 'allTime'] as const
export type HlPeriodKey = (typeof HL_PERIODS)[number]
export const HL_PERIOD_LABEL: Record<HlPeriodKey, string> = { day: 'Day', week: 'Week', month: 'Month', allTime: 'All' }
export const HL_PERIOD_WORDS: Record<HlPeriodKey, string> = { day: 'the last 24 hours', week: 'the last 7 days', month: 'the last 30 days', allTime: 'all time' }

export interface HlPeriod {
  pnlUsd: number
  volumeUsd: number
  /** [time, P&L since the period began]. */
  pnl: [number, number][]
  /** [time, account value]. */
  value: [number, number][]
}

export interface HlAccount {
  /** False only when every part that was read came back empty. */
  hasAccount: boolean
  /** True once the main clearinghouse state has been read. */
  stateRead: boolean
  /** Total value: perps and spot when the venue's portfolio answered, else
   *  the perp ledgers alone (`accountScope` says which). */
  accountUsd: number | null
  accountScope: 'all' | 'perps'
  perpUsd: number | null
  unrealizedUsd: number | null
  availableUsd: number | null
  marginUsedUsd: number | null
  /** Margin in use as a share of the PERP account value, 0 to 100. */
  marginSharePct: number | null
  notionalUsd: number | null
  /** Notional over account value. */
  leverage: number | null
  /** Spot USDC backs the perps (unified account / portfolio margin). */
  unified: boolean
  positions: HlPos[]
  orders: HlOrder[]
  /** null = not read (yet, or the read failed: see `unread`). */
  fills: HlFill[] | null
  /** Spot and outcome fills this page does not list. */
  fillsSkipped: number
  funding: HlFundingView | null
  periods: Record<HlPeriodKey, HlPeriod> | null
  /** Parts whose read FAILED, in plain words ("open orders", "fills"). */
  unread: string[]
}

// ── Small pure helpers ───────────────────────────────────────────────────────

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function hlTicker(coin: string): string {
  const i = coin.indexOf(':')
  return i > 0 ? coin.slice(i + 1) : coin
}
export function hlDexOf(coin: string): string {
  const i = coin.indexOf(':')
  return i > 0 ? coin.slice(0, i) : ''
}

/** Free collateral, the same rule as lib/hyperliquid-exec `hlCollateralUsd`
 *  (pinned equal in scripts/hl-account-pins.ts): on a unified account the
 *  venue keeps perp collateral in spot USDC and `withdrawable` reads near
 *  zero, so the larger honest figure wins. */
export function hlAvailableUsd(input: { withdrawable: number | null; abstraction: string | null | undefined; spotUsdcFree: number | null }): number | null {
  const out: number[] = []
  if (input.withdrawable != null) out.push(input.withdrawable)
  if (hlUnified(input.abstraction) && input.spotUsdcFree != null) out.push(input.spotUsdcFree)
  if (out.length === 0) return null
  return Math.max(0, ...out)
}
export function hlUnified(abstraction: string | null | undefined): boolean {
  return abstraction === 'unifiedAccount' || abstraction === 'portfolioMargin'
}

function positionsOf(state: RawHlState | null | undefined): HlPos[] {
  const out: HlPos[] = []
  for (const a of state?.assetPositions ?? []) {
    const p = a?.position
    const szi = num(p?.szi)
    if (!p?.coin || szi == null || szi === 0) continue
    const size = Math.abs(szi)
    const valueUsd = Math.abs(num(p.positionValue) ?? 0)
    const markPx = valueUsd > 0 ? valueUsd / size : null
    const liq = num(p.liquidationPx)
    const liqPx = liq != null && liq > 0 ? liq : null
    const roe = num(p.returnOnEquity)
    const fundingPaid = num(p.cumFunding?.sinceOpen)
    out.push({
      coin: p.coin,
      ticker: hlTicker(p.coin),
      dex: hlDexOf(p.coin),
      side: szi > 0 ? 'long' : 'short',
      valueUsd,
      pnlUsd: num(p.unrealizedPnl) ?? 0,
      leverage: typeof p.leverage?.value === 'number' ? p.leverage.value : null,
      leverageType: p.leverage?.type === 'cross' ? 'cross' : p.leverage?.type === 'isolated' ? 'isolated' : null,
      size,
      entryPx: num(p.entryPx),
      markPx,
      roePct: roe != null ? roe * 100 : null,
      liqPx,
      liqDistancePct: liqPx != null && markPx != null && markPx > 0 ? (Math.abs(markPx - liqPx) / markPx) * 100 : null,
      marginUsd: num(p.marginUsed),
      // The venue counts funding the position PAID as positive.
      fundingUsd: fundingPaid != null ? -fundingPaid || 0 : null,
      stop: null,
      target: null,
    })
  }
  return out
}

function orderOf(o: RawHlOrder): HlOrder | null {
  if (!o?.coin || typeof o.oid !== 'number') return null
  const isTrigger = o.isTrigger === true
  const price = num(isTrigger ? o.triggerPx : o.limitPx)
  if (price == null || !(price > 0)) return null
  const type = o.orderType ?? (isTrigger ? 'Trigger' : 'Limit')
  const kind: HlOrderKind = !isTrigger ? 'limit' : /take profit/i.test(type) ? 'target' : 'stop'
  const sz = num(o.sz)
  const cond = o.triggerCondition ?? ''
  return {
    coin: o.coin,
    ticker: hlTicker(o.coin),
    dex: hlDexOf(o.coin),
    oid: o.oid,
    side: o.side === 'B' ? 'buy' : 'sell',
    kind,
    typeLabel: type,
    price,
    triggerWhen: !isTrigger ? null : /above/i.test(cond) ? 'above' : /below/i.test(cond) ? 'below' : null,
    size: sz != null && sz > 0 ? sz : null,
    reduceOnly: o.reduceOnly === true,
    placedAt: typeof o.timestamp === 'number' ? o.timestamp : null,
  }
}

/** Perp fills only: a spot pair (`@107`) and an outcome market (`#156300`)
 *  are not what this page trades, and their names are indexes, not words. */
export function hlIsPerpCoin(coin: string): boolean {
  return !!coin && !coin.startsWith('@') && !coin.startsWith('#') && !coin.includes('/')
}

function fillsOf(rows: RawHlFill[]): { fills: HlFill[]; skipped: number } {
  const fills: HlFill[] = []
  let skipped = 0
  for (const f of rows) {
    const px = num(f.px)
    const size = num(f.sz)
    if (!f?.coin || typeof f.time !== 'number' || px == null || size == null) continue
    if (!hlIsPerpCoin(f.coin) || /^(buy|sell|spot)/i.test(f.dir ?? '')) {
      skipped += 1
      continue
    }
    const closed = num(f.closedPnl)
    const closes = /close|>|liquidat|settle/i.test(f.dir ?? '')
    fills.push({
      key: `${f.tid ?? ''}-${f.oid ?? ''}-${f.time}-${fills.length}`,
      time: f.time,
      coin: f.coin,
      ticker: hlTicker(f.coin),
      dir: f.dir ?? (f.side === 'B' ? 'Buy' : 'Sell'),
      px,
      size,
      closedPnlUsd: closed != null && (closes || closed !== 0) ? closed : null,
      fee: num(f.fee) ?? 0,
      feeToken: f.feeToken ?? 'USDC',
    })
  }
  fills.sort((a, b) => b.time - a.time)
  return { fills, skipped }
}

export function hlFundingView(input: { rows: RawHlFunding[]; since: number; complete: boolean }): HlFundingView {
  const by = new Map<string, HlFundingMarket>()
  let paid = 0
  let received = 0
  let until: number | null = null
  for (const r of input.rows) {
    const coin = r?.delta?.coin
    const usdc = num(r?.delta?.usdc)
    if (!coin || usdc == null) continue
    if (typeof r.time === 'number' && (until == null || r.time > until)) until = r.time
    const m = by.get(coin) ?? { coin, ticker: hlTicker(coin), paidUsd: 0, receivedUsd: 0, netUsd: 0 }
    if (usdc < 0) {
      m.paidUsd += -usdc
      paid += -usdc
    } else {
      m.receivedUsd += usdc
      received += usdc
    }
    m.netUsd += usdc
    by.set(coin, m)
  }
  const markets = [...by.values()].sort((a, b) => Math.abs(b.netUsd) - Math.abs(a.netUsd))
  return { since: input.since, complete: input.complete, until, paidUsd: paid, receivedUsd: received, netUsd: received - paid, markets }
}

function seriesOf(rows: [number, string][] | undefined): [number, number][] {
  const out: [number, number][] = []
  for (const r of rows ?? []) {
    const v = num(r?.[1])
    if (typeof r?.[0] === 'number' && v != null) out.push([r[0], v])
  }
  return out
}

export function hlPeriods(portfolio: RawHlPortfolio): Record<HlPeriodKey, HlPeriod> | null {
  if (!Array.isArray(portfolio)) return null
  const by = new Map(portfolio.filter((p) => Array.isArray(p) && typeof p[0] === 'string').map((p) => [p[0], p[1]]))
  const out = {} as Record<HlPeriodKey, HlPeriod>
  for (const k of HL_PERIODS) {
    const p = by.get(k)
    if (!p) return null
    const pnl = seriesOf(p.pnlHistory)
    out[k] = { pnlUsd: pnl.length ? pnl[pnl.length - 1][1] : 0, volumeUsd: num(p.vlm) ?? 0, pnl, value: seriesOf(p.accountValueHistory) }
  }
  return out
}

/** Fold everything read so far into the one view. */
export function hlAccountView(raw: HlAccountRaw): HlAccount {
  const unread: string[] = []
  const main = raw.states['']
  const stateRead = main != null
  if (main === null) unread.push('account')

  let perpUsd: number | null = null
  let marginUsed: number | null = null
  let notional: number | null = null
  const positions: HlPos[] = []
  for (const [dex, s] of Object.entries(raw.states)) {
    if (s === null && dex !== '') unread.push(`${dex} positions`)
    if (!s) continue
    const av = num(s.marginSummary?.accountValue)
    const mu = num(s.marginSummary?.totalMarginUsed)
    const nt = num(s.marginSummary?.totalNtlPos)
    if (av != null) perpUsd = (perpUsd ?? 0) + av
    if (mu != null) marginUsed = (marginUsed ?? 0) + mu
    if (nt != null) notional = (notional ?? 0) + nt
    positions.push(...positionsOf(s))
  }
  positions.sort((a, b) => b.valueUsd - a.valueUsd)

  const orders: HlOrder[] = []
  for (const [dex, list] of Object.entries(raw.orders)) {
    if (list === null) unread.push(dex ? `${dex} orders` : 'open orders')
    for (const o of list ?? []) {
      const row = orderOf(o)
      if (row) orders.push(row)
    }
  }
  orders.sort((a, b) => (b.placedAt ?? 0) - (a.placedAt ?? 0))
  // A reduce-only trigger on the closing side of a position is its stop or
  // its target; the row says so instead of making the trader match them up.
  for (const p of positions) {
    const closing = p.side === 'long' ? 'sell' : 'buy'
    for (const o of orders) {
      if (o.coin !== p.coin || o.side !== closing || !o.reduceOnly || o.kind === 'limit') continue
      if (o.kind === 'stop' && !p.stop) p.stop = o
      if (o.kind === 'target' && !p.target) p.target = o
    }
  }

  if (raw.fills === null) unread.push('fills')
  const f = raw.fills ? fillsOf(raw.fills) : null
  if (raw.funding === null) unread.push('funding')
  const funding = raw.funding ? hlFundingView(raw.funding) : null
  if (raw.portfolio === null) unread.push('P&L history')
  const periods = raw.portfolio ? hlPeriods(raw.portfolio) : null
  if (raw.spot === null) unread.push('spot balances')

  const usdc = raw.spot?.balances?.find((b) => b.coin === 'USDC')
  const total = num(usdc?.total)
  const hold = num(usdc?.hold)
  const spotUsdcFree = raw.spot ? (total != null ? total - (hold ?? 0) : 0) : null
  // Not before the account mode is known: on a unified account `withdrawable`
  // alone reads near zero, and a wrong small number is worse than a blank. A
  // mode read that FAILED falls back to the perp ledger's own figure.
  if (raw.abstraction === null) unread.push('account mode')
  const availableUsd = stateRead && raw.abstraction !== undefined ? hlAvailableUsd({ withdrawable: num(main?.withdrawable), abstraction: raw.abstraction, spotUsdcFree }) : null

  const dayValue = periods?.day.value
  const totalNow = dayValue && dayValue.length ? dayValue[dayValue.length - 1][1] : null
  const accountUsd = totalNow != null ? totalNow : perpUsd
  const accountScope: HlAccount['accountScope'] = totalNow != null ? 'all' : 'perps'

  const everTraded = !!periods && (periods.allTime.volumeUsd > 0 || periods.allTime.value.some((p) => p[1] > 0))
  const spotHeld = (raw.spot?.balances ?? []).some((b) => (num(b.total) ?? 0) !== 0)
  const hasAccount = (perpUsd ?? 0) > 0 || positions.length > 0 || orders.length > 0 || (f?.fills.length ?? 0) > 0 || everTraded || spotHeld || (accountUsd ?? 0) > 0

  return {
    hasAccount,
    stateRead,
    accountUsd,
    accountScope,
    perpUsd,
    unrealizedUsd: stateRead ? positions.reduce((n, p) => n + p.pnlUsd, 0) : null,
    availableUsd,
    marginUsedUsd: marginUsed,
    marginSharePct: marginUsed != null && perpUsd != null && perpUsd > 0 ? Math.min(100, (marginUsed / perpUsd) * 100) : null,
    notionalUsd: notional,
    leverage: notional != null && accountUsd != null && accountUsd > 0 ? notional / accountUsd : null,
    unified: hlUnified(raw.abstraction),
    positions,
    orders,
    fills: f ? f.fills : null,
    fillsSkipped: f ? f.skipped : 0,
    funding,
    periods,
    unread,
  }
}

/** Builder dexes this account touched beyond the ones already read (a coin
 *  named `io:NVDA` in its fills or funding), so the page reads those ledgers
 *  too instead of silently missing a position. Capped: each is one more read
 *  every refresh. */
export function hlDexesSeen(raw: HlAccountRaw, cap = 3): string[] {
  const seen = new Set<string>()
  const note = (coin: string | undefined) => {
    const d = coin ? hlDexOf(coin) : ''
    if (d && /^[a-z0-9]{2,8}$/.test(d) && !(d in raw.states)) seen.add(d)
  }
  for (const r of raw.funding?.rows ?? []) note(r?.delta?.coin)
  for (const r of (raw.fills ?? []).slice(0, 400)) note(r?.coin)
  return [...seen].slice(0, cap)
}

// ── Default prices for a row's "Stop order" / "Target order" ────────────────

/** A price with four significant figures: inside the venue's five-figure
 *  rule for every market, and round enough to read. */
export function hlRoundPx(p: number): number {
  if (!Number.isFinite(p) || p <= 0) return 0
  return Number(p.toPrecision(4))
}

/** Where a row's Stop and Target buttons start. A stop halfway to the
 *  liquidation price and never more than 5% from the mark (5% when the venue
 *  quotes no liquidation price); a target twice as far on the winning side.
 *  They are a starting point the trader edits in the composer, not advice.
 *  null when the mark is unknown or liquidation is too close to fit a stop. */
export function hlDefaultStops(p: Pick<HlPos, 'side' | 'markPx' | 'liqDistancePct'>): { stop: number; target: number } | null {
  const mark = p.markPx
  if (mark == null || !(mark > 0)) return null
  const stopFrac = Math.min(0.05, p.liqDistancePct != null ? p.liqDistancePct / 200 : 0.05)
  if (!(stopFrac >= 0.002)) return null
  const dir = p.side === 'long' ? 1 : -1
  const stop = hlRoundPx(mark * (1 - dir * stopFrac))
  const target = hlRoundPx(mark * (1 + dir * 2 * stopFrac))
  if (!(stop > 0) || !(target > 0) || stop === target) return null
  // Rounding must not carry a price across the mark.
  if (dir === 1 ? !(stop < mark && target > mark) : !(stop > mark && target < mark)) return null
  return { stop, target }
}

// ── What one sentence can do here ────────────────────────────────────────────

export interface HlCanDo {
  id: 'limit' | 'stop' | 'auto'
  label: string
  line: string
  /** The example the chip puts in the composer. Real: priced off the live
   *  mark, or off a position the wallet holds. */
  ask: string
}

/** The auto-trade example, in the grammar lane `auto` owns ("Auto long $50
 *  of ETH on Hyperliquid when it falls to 1300"). */
function autoExample(coin: string, price: number): string {
  return hlAutoAsk({ kind: 'price', coin, side: 'long', usd: 50, leverage: null, direction: 'falls', triggerPx: price, period: null, times: 1, stopPct: null })
}

/** Three things this app can do, each with an example a trader could send as
 *  it stands. Priced from the venue's own mark for `coin`; no mark, no strip
 *  (an example with an invented price is worse than none). */
export function hlCanDo(coin: string, mark: number | null, held: HlPos | null): HlCanDo[] {
  if (mark == null || !(mark > 0)) return []
  const heldStops = held ? hlDefaultStops(held) : null
  const stopCoin = held && heldStops ? held.ticker : coin
  const stopSide = held && heldStops ? held.side : 'long'
  const stopPx = heldStops ? heldStops.stop : hlRoundPx(mark * 0.95)
  return [
    {
      id: 'limit',
      label: 'Limit order',
      line: 'Name a price. The order rests on Hyperliquid until the market comes to it.',
      ask: hlLimitAsk({ coin, side: 'long', usd: 25, price: hlRoundPx(mark * 0.97) }),
    },
    {
      id: 'stop',
      label: 'Stop on the venue',
      line: held && heldStops ? 'A stop order rests on Hyperliquid itself. It works when this page is closed.' : 'Once a position is open, a stop order rests on Hyperliquid itself. It works when this page is closed.',
      ask: hlStopOrderAsk({ coin: stopCoin, side: stopSide, price: stopPx }),
    },
    {
      id: 'auto',
      label: 'Auto trade',
      line: 'A rule you sign once. It can open the trade you named, inside limits you set, and it can never withdraw.',
      ask: autoExample(coin, hlRoundPx(mark * 0.95)),
    },
  ]
}

// ── The line under the P&L number ────────────────────────────────────────────

export interface HlSpark {
  /** SVG path data in a `w` × `h` box, y down. */
  d: string
  /** y of the zero line, or null when zero is outside the drawn range. */
  zeroY: number | null
  min: number
  max: number
}

/** A series as one SVG polyline. null with fewer than two points or a series
 *  that never moves (a flat line would read as "nothing happened" when the
 *  truth is "nothing was read"). */
export function hlSparkPath(series: [number, number][], w: number, h: number, pad = 2): HlSpark | null {
  if (series.length < 2) return null
  let min = Infinity
  let max = -Infinity
  for (const [, v] of series) {
    if (v < min) min = v
    if (v > max) max = v
  }
  if (!(max > min)) return null
  const t0 = series[0][0]
  const t1 = series[series.length - 1][0]
  const span = t1 - t0 || 1
  const y = (v: number) => pad + (1 - (v - min) / (max - min)) * (h - 2 * pad)
  const d = series.map(([t, v], i) => `${i === 0 ? 'M' : 'L'}${(((t - t0) / span) * w).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  return { d, zeroY: min < 0 && max > 0 ? Number(y(0).toFixed(1)) : null, min, max }
}

// ── Reads (browser; keyless) ─────────────────────────────────────────────────

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/

async function info<T>(body: unknown, signal?: AbortSignal): Promise<T | null> {
  try {
    const res = await fetch(HL_INFO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

const withDex = (type: string, user: string, dex: string) => (dex ? { type, user, dex } : { type, user })

/** The clearinghouse state of each dex asked for, plus spot. A dex that did
 *  not answer is null. */
export async function readHlStates(user: string, dexes: readonly string[], signal?: AbortSignal): Promise<{ states: Record<string, RawHlState | null>; spot: RawHlSpot | null }> {
  if (!ADDRESS_RE.test(user)) return { states: {}, spot: null }
  const [spot, ...rows] = await Promise.all([
    info<RawHlSpot>({ type: 'spotClearinghouseState', user }, signal),
    ...dexes.map((d) => info<RawHlState>(withDex('clearinghouseState', user, d), signal)),
  ])
  const states: Record<string, RawHlState | null> = {}
  dexes.forEach((d, i) => {
    const s = rows[i]
    states[d] = s && typeof s === 'object' && Array.isArray(s.assetPositions) ? s : null
  })
  return { states, spot: spot && typeof spot === 'object' && Array.isArray(spot.balances) ? spot : null }
}

export async function readHlOrders(user: string, dexes: readonly string[], signal?: AbortSignal): Promise<Record<string, RawHlOrder[] | null>> {
  if (!ADDRESS_RE.test(user)) return {}
  const rows = await Promise.all(dexes.map((d) => info<RawHlOrder[]>(withDex('frontendOpenOrders', user, d), signal)))
  const out: Record<string, RawHlOrder[] | null> = {}
  dexes.forEach((d, i) => {
    out[d] = Array.isArray(rows[i]) ? rows[i] : null
  })
  return out
}

export async function readHlFills(user: string, signal?: AbortSignal): Promise<RawHlFill[] | null> {
  if (!ADDRESS_RE.test(user)) return null
  const rows = await info<RawHlFill[]>({ type: 'userFills', user, aggregateByTime: true }, signal)
  return Array.isArray(rows) ? rows : null
}

export const HL_FUNDING_DAYS = 7
const FUNDING_PAGE = 500
const FUNDING_MAX_PAGES = 10

/** Funding for the last seven days. The venue pages 500 rows from the oldest;
 *  an account with many positions needs several pages. Stops at ten and says
 *  so (`complete: false`) rather than reading without end. */
export async function readHlFunding(user: string, now: number, signal?: AbortSignal): Promise<{ rows: RawHlFunding[]; since: number; complete: boolean } | null> {
  if (!ADDRESS_RE.test(user)) return null
  const since = now - HL_FUNDING_DAYS * 86_400_000
  const rows: RawHlFunding[] = []
  let from = since
  for (let page = 0; page < FUNDING_MAX_PAGES; page++) {
    const batch = await info<RawHlFunding[]>({ type: 'userFunding', user, startTime: from }, signal)
    if (!Array.isArray(batch)) return page === 0 ? null : { rows, since, complete: false }
    rows.push(...batch)
    if (batch.length < FUNDING_PAGE) return { rows, since, complete: true }
    const next = hlFundingNextStart(rows, from)
    if (next == null) return { rows, since, complete: false }
    from = next
  }
  return { rows, since, complete: false }
}

/** Where the next funding page starts. Every market's row for one funding
 *  hour carries the SAME timestamp (measured: 19 rows per millisecond on a
 *  19-market account), so a 500-row page can end in the middle of an hour.
 *  The next page re-reads that hour whole: its rows are dropped from `rows`
 *  (in place) and the hour's own timestamp is the next start. null when that
 *  would not advance (one hour alone filled a page). */
export function hlFundingNextStart(rows: RawHlFunding[], from: number): number | null {
  const last = rows[rows.length - 1]?.time
  if (typeof last !== 'number' || last <= from) return null
  while (rows.length > 0 && rows[rows.length - 1]?.time === last) rows.pop()
  return last
}

export async function readHlPortfolio(user: string, signal?: AbortSignal): Promise<RawHlPortfolio | null> {
  if (!ADDRESS_RE.test(user)) return null
  const rows = await info<RawHlPortfolio>({ type: 'portfolio', user }, signal)
  return Array.isArray(rows) ? rows : null
}

export async function readHlAbstraction(user: string, signal?: AbortSignal): Promise<string | null> {
  if (!ADDRESS_RE.test(user)) return null
  const v = await info<unknown>({ type: 'userAbstraction', user }, signal)
  return typeof v === 'string' ? v : null
}
