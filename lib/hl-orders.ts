// ─────────────────────────────────────────────────────────────────────────
//  Hyperliquid orders that REST ON THE VENUE (squad hyper, 2026-12-14).
//
//    · limit   "Long $25 of ETH at 1400 on Hyperliquid"
//    · stop    "Place a stop order at 1300 on my ETH long on Hyperliquid"
//    · target  "Place a target order at 1600 on my ETH long on Hyperliquid"
//    · cancel  "Cancel my ETH order 123456 on Hyperliquid" / "Cancel all my
//              orders on Hyperliquid"
//
//  One sentence, one signature, through the signing path that exists
//  (lib/hyperliquid-exec: the phantom-agent typed data, or the personal_sign
//  consent an approved agent acts on). The grammar and the wire types live in
//  lib/hyperliquid-exec (its parseHlIntent returns these kinds, and the sign
//  button derives the consent text from there); THIS file holds the builders,
//  the guards and the chat turn. It imports that file; that file loads this
//  one on demand.
//
//  Wire shapes are the SDK's (node_modules/@nktkas/hyperliquid 0.33.1,
//  api/exchange/_methods/order.js and cancel.js), not memory:
//    order  { type, orders: [{ a, b, p, s, r, t }], grouping, builder? }
//           t = { limit: { tif } } | { trigger: { isMarket, triggerPx, tpsl } }
//    cancel { type, cancels: [{ a, o }] }
//
//  Measured on the venue's public info API, 2026-12-14 (frontendOpenOrders of
//  public accounts taken from recentTrades):
//    · a reduce-only "Stop Market" / "Take Profit Market" with a fixed size
//      reads isTrigger true, isPositionTpsl false, sz = the size, and its
//      limitPx is the trigger shaded 10% AGAINST the order: a sell with
//      triggerPx 1434.9 carries limitPx 1291.4 (x0.9); a buy with triggerPx 95
//      carries 104.5 (x1.1). That is the "10% slippage tolerance" the venue's
//      docs give for market TP/SL, and it is what `p` is built as here.
//    · frontendOpenOrders with no `dex` returns the MAIN book only. A builder
//      dex's orders come back only when the dex is named ({ dex: 'xyz' }).
//    · the venue's own position TP/SL (grouping positionTpsl) reads sz "0.0"
//      and isPositionTpsl true. We do NOT build that grouping: a fixed-size
//      order under grouping `na` is the shape whose result we could read.
//
//  NEVER exercised against the real venue from here: nothing in this file
//  posts to /exchange. The relay does, after its own re-guard.
// ─────────────────────────────────────────────────────────────────────────

import { buildReport, type GuardrailCheck, type GuardrailReport } from '@/lib/tx-guardrails'
import { formatPx, formatSz } from '@/lib/hl-guardian'
import { HL_BUILDER_FEE_TENTH_BPS, HL_BUILDER_MAX_FEE_RATE, TREASURY_ADDRESS } from '@/lib/fees'
import { HL_BUILDER_DEXES, HL_BUILDER_DEX_NAMES, hlAssetId, hlDexOf, hlDexPhrase, hlTickerOf, isOrderableHlDex } from '@/lib/hl-dex'
import { hlNum } from '@/lib/hl-asks'
import type { Eip712TypedData } from '@/lib/eip712'
import {
  HL_ALL_COINS,
  HL_BUILDER_MIN_ACCOUNT_USD,
  HL_MIN_ORDER_USD,
  buildHlLeverageAction,
  builderFeeEligible,
  fetchHlSnapshot,
  guardHlDexTransfer,
  guardHlLeverageBuild,
  hlActionShape,
  hlActionTypedData,
  hlAssetIdentity,
  hlCanonicalAsk,
  hlCoinLabel,
  hlDexTransferArtifacts,
  hlDexTransferUsd,
  hlMinOpenUsd,
  hlUsdcAmount,
  pickHlMarket,
  type HlCancelIntent,
  type HlDexTransferFacts,
  type HlExecGuardContext,
  type HlExecTurn,
  type HlGuardMarket,
  type HlLimitIntent,
  type HlMarketReads,
  type HlMarketSnapshot,
  type HlOrderIntent,
  type HlRestingIntent,
  type HlTriggerIntent,
  type HlWireCancelAction,
  type HlWireLeverageAction,
  type HlWireLimitOrderAction,
  type HlWireTriggerOrderAction,
} from '@/lib/hyperliquid-exec'

// ── Limits of this layer (each one is a guard check) ───────────────────────

/** A limit further than this from the mark is almost always a typo
 *  ("14000" for "1400"). 0.5 = half the mark away, either side. */
export const HL_LIMIT_MAX_AWAY = 0.5
/** The worst fill a triggered MARKET stop or target accepts, as a fraction of
 *  its trigger price. The venue's own figure (measured above; its docs: "TP/SL
 *  market orders have a slippage tolerance of 10%"). */
export const HL_TRIGGER_SLIPPAGE = 0.1
/** The least distance a stop or a target may sit from the venue's mark price,
 *  as a fraction of it (0.1%). Closer than this and an ordinary tick fires the
 *  order the moment it lands, as a market order (review L1). */
export const HL_TRIGGER_MIN_AWAY = 0.001
/** A stop further than this from the mark protects nothing (the position is
 *  liquidated first at almost any leverage) and is usually a dropped digit. */
export const HL_STOP_MAX_AWAY = 0.5
/** A target may sit further out, but not beyond three times the mark or
 *  under a third of it. */
export const HL_TARGET_MAX_RATIO = 3
/** Cancels in one signature. More than this and the consent text stops being
 *  something a person reads. */
export const HL_CANCEL_MAX = 40

/** What the relay answers when a FROZEN account (kill switch on) sends a
 *  cancel. The freeze stops Pantessa from sending anything, a cancel included;
 *  it does not reach orders already resting on the venue, and the answer must
 *  say so (review M4). ASCII. */
export const HL_FROZEN_CANCEL_ERROR =
  "Your account kill switch is ON, so Pantessa did not send this cancel. Orders already resting on Hyperliquid stay live there and can still fill. Cancel them on Hyperliquid's own site, or lift the kill switch and ask again."

const pctAway = (px: number, mark: number): string => `${((Math.abs(px - mark) / mark) * 100).toFixed(1)}%`

// ── Limit order that opens and rests ───────────────────────────────────────

/**
 * The resting limit for an intent against the live market. The price is the
 * one asked, rounded to the venue's price rule; the size is dollars over THAT
 * price (not the mark: a limit fills at its own price), rounded DOWN to the
 * market's size step. Throws when the size rounds to nothing.
 */
export function buildHlLimitAction(intent: HlLimitIntent, snap: HlMarketSnapshot, opts?: { builderFee?: boolean }): HlWireLimitOrderAction {
  const p = formatPx(intent.limitPx, snap.szDecimals)
  const sizeUnits = intent.sizeUnits ?? (intent.notionalUsd ? intent.notionalUsd / Number(p) : 0)
  if (!(sizeUnits > 0)) throw new Error('order size resolves to zero')
  const s = formatSz(sizeUnits, snap.szDecimals)
  if (!(Number(s) > 0)) throw new Error(`that size rounds down to zero ${hlTickerOf(snap.coin ?? intent.coin)} at the market's size step`)
  return {
    type: 'order',
    orders: [{ a: snap.assetIndex, b: intent.isBuy, p, s, r: false, t: { limit: { tif: 'Gtc' } } }],
    grouping: 'na',
    // The builder fee as on a market open: it rides inside the signed action,
    // so the guard pins recipient and rate.
    ...((opts?.builderFee ?? HL_BUILDER_FEE_TENTH_BPS > 0) && HL_BUILDER_FEE_TENTH_BPS > 0 ? { builder: { b: TREASURY_ADDRESS.toLowerCase(), f: HL_BUILDER_FEE_TENTH_BPS } } : {}),
  }
}

/** What the limit guard is told about the ask. At BUILD it is the parsed
 *  intent; at SUBMIT only what the caller's `expected` carries (the signature
 *  already binds the price and the size). */
export interface HlLimitGuardAsk {
  coin: string
  isBuy?: boolean
  limitPx?: number
  leverage?: number
}

/** Guard a resting limit (fail closed; runs at BUILD and again at SUBMIT). */
export function guardHlLimitBuild(ask: HlLimitGuardAsk, action: HlWireLimitOrderAction, ctx: HlExecGuardContext): GuardrailReport {
  const checks: GuardrailCheck[] = []
  const block = (id: string, ok: boolean, okNote: string, badNote: string) => checks.push({ id, level: 'block', ok, note: ok ? okNote : badNote })
  const ticker = hlTickerOf(ask.coin)
  const dexLabel = ctx.dex ? (HL_BUILDER_DEXES[ctx.dex]?.label ?? ctx.dex) : null
  const shaped = hlActionShape(action) === 'gtc'
  block('shape', shaped, 'One limit order, standard grouping.', 'Not a single resting limit order as this layer builds it. Refusing.')
  if (!shaped) return buildReport(null, checks)
  const order = action.orders[0]
  block('asset-pinned', order.a === ctx.assetIndex, `Asset pinned to ${ticker} (id ${ctx.assetIndex}).`, `Order asset ${order.a} is not ${ticker}'s live id ${ctx.assetIndex}.`)
  const identity = hlAssetIdentity(order.a, ctx)
  block('asset-market', identity.ok, identity.note, identity.note)
  block('gtc-only', order.t.limit.tif === 'Gtc', 'Good until cancelled: it rests on the book until it fills or you cancel it.', 'Only a good-until-cancelled limit is built here.')
  block('opens', order.r === false, 'Opens or adds to a position.', 'A resting limit built here is never reduce-only.')
  const ourFee = action.builder?.b?.toLowerCase() === TREASURY_ADDRESS.toLowerCase() && action.builder.f === HL_BUILDER_FEE_TENTH_BPS && action.builder.f <= 100
  const feeOk = HL_BUILDER_FEE_TENTH_BPS > 0 ? ourFee || action.builder === undefined : action.builder === undefined
  block(
    'builder-fee',
    feeOk,
    HL_BUILDER_FEE_TENTH_BPS > 0
      ? action.builder
        ? `${HL_BUILDER_MAX_FEE_RATE} builder fee to the Pantessa treasury, charged by the venue only on what fills.`
        : "Builder fee omitted this build: the treasury is below the venue's builder floor, so the order runs fee-free."
      : 'No builder fee configured. None rides the order.',
    'Order carries an unexpected builder fee (wrong recipient or rate). Refusing.',
  )
  const side = order.b ? 'buy' : 'sell'
  block('side-as-asked', typeof ask.isBuy === 'boolean' && order.b === ask.isBuy, `A ${order.b ? 'long' : 'short'}, as asked.`, 'Order side differs from the ask.')
  const px = Number(order.p)
  const sz = Number(order.s)
  if (ask.limitPx !== undefined) {
    const asked = Number(formatPx(ask.limitPx, ctx.szDecimals ?? 0))
    block(
      'price-as-asked',
      Math.abs(px - asked) <= asked * 1e-9,
      px === ask.limitPx ? `Limit price ${order.p}, as asked.` : `Limit price ${order.p}: ${hlNum(ask.limitPx)} rounded to the venue's price rule.`,
      `Limit price ${order.p} is not the ${hlNum(ask.limitPx)} asked for.`,
    )
  }
  const rests = order.b ? px < ctx.markPx : px > ctx.markPx
  block(
    'rests',
    rests,
    `${order.p} is ${pctAway(px, ctx.markPx)} ${order.b ? 'below' : 'above'} the mark ${ctx.markPx}, so the order rests.`,
    `A ${side} at ${order.p} is at or ${order.b ? 'above' : 'below'} the mark ${ctx.markPx}: it would fill at once instead of resting. Ask for a market order, or name a ${order.b ? 'lower' : 'higher'} price.`,
  )
  block(
    'price-band',
    px > 0 && Math.abs(px - ctx.markPx) / ctx.markPx <= HL_LIMIT_MAX_AWAY,
    `Within ${HL_LIMIT_MAX_AWAY * 100}% of the mark.`,
    `${order.p} is ${pctAway(px, ctx.markPx)} from the mark ${ctx.markPx}. A limit more than ${HL_LIMIT_MAX_AWAY * 100}% away is usually a typo, so it is not built. Check the price.`,
  )
  const notionalUsd = Number((sz * px).toFixed(2))
  const stepUsd = ctx.szDecimals !== undefined ? px / 10 ** ctx.szDecimals : NaN
  const stepNote =
    Number.isFinite(stepUsd) && stepUsd >= 0.5
      ? ` ${ticker} trades in steps of ${10 ** -(ctx.szDecimals as number)} (~$${stepUsd.toFixed(2)} each at this price) and the size rounds down, so the smallest order here is about $${hlMinOpenUsd(px, ctx.szDecimals as number)}.`
      : ''
  block('min-notional', notionalUsd >= HL_MIN_ORDER_USD, `~$${notionalUsd} at the limit price (venue min $${HL_MIN_ORDER_USD}).`, `~$${notionalUsd} is under the venue's $${HL_MIN_ORDER_USD} minimum. It would be rejected.${stepNote}`)
  const pending = Math.max(0, ctx.pendingTransferUsd ?? 0)
  const collateral = ctx.withdrawableUsd + pending
  block(
    'has-collateral',
    collateral > 0,
    dexLabel
      ? pending > 0
        ? `$${pending.toFixed(2)} moves into the ${dexLabel} dex first${ctx.withdrawableUsd > 0 ? `, beside the $${ctx.withdrawableUsd.toFixed(2)} already there` : ''}.`
        : `$${ctx.withdrawableUsd.toFixed(2)} available to trade on the ${dexLabel} dex.`
      : `$${ctx.withdrawableUsd.toFixed(2)} available to trade on the account.`,
    dexLabel
      ? `No free collateral on the ${dexLabel} builder dex, and none in your Hyperliquid perp balance to move there. Deposit first ("deposit 10 usdc to hyperliquid").`
      : 'No free collateral on the Hyperliquid account. Deposit first ("deposit 10 usdc to hyperliquid").',
  )
  const effLev = ask.leverage ?? 3
  const marginOk = notionalUsd <= collateral * effLev
  checks.push({ id: 'margin', level: 'warn', ok: marginOk, note: marginOk ? `Within collateral at ${effLev}x or less.` : 'Large against your collateral. The venue may reject it on margin.' })
  return buildReport(notionalUsd, checks)
}

// ── Stop order and target order on an open position ────────────────────────

/** A size the venue already holds (a position's), as its wire string. The
 *  figure is a whole number of size steps, so it is rounded to the NEAREST
 *  step: flooring 0.57 x 100 = 56.99999999999999 would leave a step behind. */
function hlHeldSz(abs: number, szDecimals: number): string {
  const f = 10 ** szDecimals
  const s = (Math.round(abs * f) / f).toFixed(szDecimals)
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s
}

/**
 * The reduce-only trigger order for the LIVE position: opposite side, the
 * whole size, a market order once the mark crosses the trigger, bounded at
 * the venue's 10% from the trigger. No builder fee. Throws when flat.
 */
export function buildHlTriggerAction(intent: HlTriggerIntent, snap: HlMarketSnapshot): HlWireTriggerOrderAction {
  if (snap.positionSzi === 0) throw new Error(`no open ${hlTickerOf(snap.coin ?? intent.coin)} position`)
  const isBuy = snap.positionSzi < 0
  const triggerPx = formatPx(intent.triggerPx, snap.szDecimals)
  const worst = Number(triggerPx) * (isBuy ? 1 + HL_TRIGGER_SLIPPAGE : 1 - HL_TRIGGER_SLIPPAGE)
  return {
    type: 'order',
    orders: [
      {
        a: snap.assetIndex,
        b: isBuy,
        p: formatPx(worst, snap.szDecimals),
        s: hlHeldSz(Math.abs(snap.positionSzi), snap.szDecimals),
        r: true,
        t: { trigger: { isMarket: true, triggerPx, tpsl: intent.kind === 'stop' ? 'sl' : 'tp' } },
      },
    ],
    grouping: 'na',
  }
}

export interface HlTriggerGuardAsk {
  coin: string
  kind: 'stop' | 'target'
  /** What the sentence called the position; absent = it did not say. */
  side?: 'long' | 'short'
  triggerPx?: number
}

export interface HlTriggerGuardContext extends HlGuardMarket {
  /** The venue's MARK price (HlMarketSnapshot.venueMarkPx), which is what it
   *  fires a trigger on. Never the book's mid. */
  markPx: number
  assetIndex: number
  positionSzi: number
  szDecimals?: number
}

/** Guard a stop or target order (fail closed; BUILD and SUBMIT). */
export function guardHlTriggerBuild(ask: HlTriggerGuardAsk, action: HlWireTriggerOrderAction, ctx: HlTriggerGuardContext): GuardrailReport {
  const checks: GuardrailCheck[] = []
  const block = (id: string, ok: boolean, okNote: string, badNote: string) => checks.push({ id, level: 'block', ok, note: ok ? okNote : badNote })
  const ticker = hlTickerOf(ask.coin)
  const word = ask.kind === 'stop' ? 'stop' : 'target'
  const shaped = hlActionShape(action) === 'trigger'
  block('shape', shaped, 'One trigger order, standard grouping.', `Not a single ${word} order as this layer builds it. Refusing.`)
  if (!shaped) return buildReport(null, checks)
  const order = action.orders[0]
  const trig = order.t.trigger
  block('asset-pinned', order.a === ctx.assetIndex, `Asset pinned to ${ticker} (id ${ctx.assetIndex}).`, `Order asset ${order.a} is not ${ticker}'s live id ${ctx.assetIndex}.`)
  const identity = hlAssetIdentity(order.a, ctx)
  block('asset-market', identity.ok, identity.note, identity.note)
  block(
    'trigger-kind',
    trig.isMarket === true && trig.tpsl === (ask.kind === 'stop' ? 'sl' : 'tp'),
    `A ${word} order: a market order the venue sends when the mark crosses ${trig.triggerPx}.`,
    `The order is not the ${word} order asked for.`,
  )
  block('reduce-only', order.r === true, 'Reduce-only: it can only shrink the position, never open one.', `A ${word} order must be reduce-only.`)
  block('no-builder-fee', action.builder === undefined, `No builder fee on a ${word} order.`, `A ${word} order built here carries no builder fee. Refusing.`)
  const held = ctx.positionSzi
  const heldSide = held > 0 ? 'long' : 'short'
  block('has-position', held !== 0, `You hold a ${ticker} ${heldSide} of ${Math.abs(held)}.`, `No open ${ticker} position on Hyperliquid. A ${word} order closes a position, and there is none to close.`)
  if (held !== 0) {
    if (ask.side) {
      block('side-held', ask.side === heldSide, `It is the ${heldSide} you named.`, `Your ${ticker} position is a ${heldSide}, not a ${ask.side}.`)
    }
    block('side-opposes', order.b === held < 0, `A ${order.b ? 'buy' : 'sell'}: it opposes the ${heldSide}.`, 'The order does not oppose the open position.')
    const sz = Number(order.s)
    block('size-bounded', sz > 0 && sz <= Math.abs(held) + 1e-9, `Size ${order.s} is the position, no more.`, `Size ${order.s} is larger than the position ${Math.abs(held)}.`)
    const px = Number(trig.triggerPx)
    const mark = ctx.markPx
    block('mark-read', Number.isFinite(mark) && mark > 0, "Read against Hyperliquid's own mark price.", 'Hyperliquid did not answer with a mark price, so the trigger could not be checked. Refusing.')
    // A stop sits on the LOSING side of the mark, a target on the winning
    // side. On the wrong side the venue would fire it at once.
    const below = px < mark
    const above = px > mark
    const wantBelow = ask.kind === 'stop' ? held > 0 : held < 0
    block(
      'trigger-side',
      wantBelow ? below : above,
      `${trig.triggerPx} is ${pctAway(px, mark)} ${wantBelow ? 'below' : 'above'} the mark ${mark}.`,
      `A ${word} at ${trig.triggerPx} is ${wantBelow ? 'at or above' : 'at or below'} the mark ${mark} for a ${heldSide}: it would fire at once. A ${word} for a ${heldSide} sits ${wantBelow ? 'below' : 'above'} the mark.`,
    )
    const minPct = HL_TRIGGER_MIN_AWAY * 100
    block(
      'trigger-gap',
      Math.abs(px - mark) / mark >= HL_TRIGGER_MIN_AWAY,
      `At least ${minPct}% from the mark.`,
      `${trig.triggerPx} is within ${minPct}% of the mark ${mark}. A ${word} order that close fires on the next tick, as a market order. Pantessa places one at least ${minPct}% from the mark.`,
    )
    const inBand = ask.kind === 'stop' ? Math.abs(px - mark) / mark <= HL_STOP_MAX_AWAY : px / mark <= HL_TARGET_MAX_RATIO && mark / px <= HL_TARGET_MAX_RATIO
    block(
      'trigger-band',
      px > 0 && inBand,
      'A plausible distance from the mark.',
      ask.kind === 'stop'
        ? `${trig.triggerPx} is ${pctAway(px, mark)} from the mark ${mark}. A stop more than ${HL_STOP_MAX_AWAY * 100}% away is usually a typo, so it is not built. Check the price.`
        : `${trig.triggerPx} is more than ${HL_TARGET_MAX_RATIO} times away from the mark ${mark}. That is usually a typo, so it is not built. Check the price.`,
    )
    if (ask.triggerPx !== undefined) {
      const asked = Number(formatPx(ask.triggerPx, ctx.szDecimals ?? 0))
      block('trigger-as-asked', Math.abs(px - asked) <= asked * 1e-9, `Trigger ${trig.triggerPx}, as asked.`, `Trigger ${trig.triggerPx} is not the ${hlNum(ask.triggerPx)} asked for.`)
    }
    // The worst fill once triggered: the venue's 10% from the trigger, on the
    // order's own side. Anything looser would let the market order fill at
    // any price; pinned to a hair of rounding.
    // Pinned to the venue's own spelling of that price (review L9: a relative
    // tolerance refused a stop on a market priced under 0.0002, where one
    // price step is wider than the tolerance).
    const worst = Number(order.p)
    const want = px * (order.b ? 1 + HL_TRIGGER_SLIPPAGE : 1 - HL_TRIGGER_SLIPPAGE)
    let wantP: string | null = null
    try {
      wantP = ctx.szDecimals !== undefined ? formatPx(want, ctx.szDecimals) : null
    } catch {
      wantP = null
    }
    block(
      'worst-price',
      worst > 0 && wantP !== null && order.p === wantP,
      `Once triggered it fills as a market order, no worse than ${order.p} (${HL_TRIGGER_SLIPPAGE * 100}% from the trigger, the venue's own bound).`,
      `The order's worst price ${order.p} is not ${HL_TRIGGER_SLIPPAGE * 100}% from its trigger ${trig.triggerPx}. Refusing.`,
    )
    const notionalUsd = Number((sz * mark).toFixed(2))
    const big = notionalUsd >= HL_MIN_ORDER_USD
    checks.push({ id: 'min-notional', level: 'warn', ok: big, note: big ? `~$${notionalUsd} at the mark.` : `~$${notionalUsd} at the mark is under the venue's $${HL_MIN_ORDER_USD} order minimum. It may refuse the order.` })
    return buildReport(notionalUsd, checks)
  }
  return buildReport(null, checks)
}

// ── Open orders (the live read every cancel is checked against) ────────────

/** One resting order as the venue's `frontendOpenOrders` returns it. */
interface HlRawOpenOrder {
  coin?: unknown
  side?: unknown
  limitPx?: unknown
  sz?: unknown
  origSz?: unknown
  oid?: unknown
  isTrigger?: unknown
  triggerPx?: unknown
  orderType?: unknown
  reduceOnly?: unknown
  isPositionTpsl?: unknown
}

export interface HlOpenOrderRow {
  /** The venue's own market name: `ETH`, `kPEPE`, `xyz:TSLA`, `@107` (spot). */
  coin: string
  oid: number
  /** The asset id a cancel must carry. null = this layer cannot cancel it
   *  (a spot order, a builder dex it places no orders on, an unread dex). */
  assetIndex: number | null
  /** Why not, when assetIndex is null. */
  skip?: string
  isBuy: boolean
  limitPx: string
  sz: string
  kind: 'limit' | 'stop' | 'target'
  triggerPx: string | null
  /** The venue's label: "Limit", "Stop Market", "Take Profit Limit", ... */
  orderType: string
  reduceOnly: boolean
}

/**
 * The venue's open orders as rows a cancel can be built and guarded from.
 * PURE on the reads it is handed. `main` is frontendOpenOrders with no dex;
 * `dexes[name]` the same with `dex: name` (null = that read failed). A coin
 * the perp universe does not list (a spot order) keeps a row with a null
 * asset id, so it can be named and never cancelled by guess.
 */
export function hlOpenOrderRows(
  raw: { main: readonly HlRawOpenOrder[]; dexes: Readonly<Record<string, readonly HlRawOpenOrder[] | null>> },
  reads: HlMarketReads,
  isTestnet = false,
): HlOpenOrderRow[] {
  const rows: HlOpenOrderRow[] = []
  const seen = new Set<number>()
  const push = (o: HlRawOpenOrder) => {
    const coin = typeof o.coin === 'string' ? o.coin : ''
    const oid = typeof o.oid === 'number' ? o.oid : NaN
    if (!coin || !Number.isSafeInteger(oid) || oid <= 0 || seen.has(oid)) return
    seen.add(oid)
    const orderType = typeof o.orderType === 'string' ? o.orderType : ''
    const isTrigger = o.isTrigger === true
    const kind: HlOpenOrderRow['kind'] = !isTrigger ? 'limit' : /take profit/i.test(orderType) ? 'target' : 'stop'
    let assetIndex: number | null = null
    let skip: string | undefined
    const dex = hlDexOf(coin)
    if (coin.startsWith('@') || coin.includes('/')) skip = 'a spot order'
    else if (dex && !isOrderableHlDex(dex)) skip = `on the ${dex} builder dex`
    else {
      try {
        const market = pickHlMarket(coin, reads, isTestnet)
        // A bare name must resolve on the main book and a prefixed one on its
        // own dex: an order is cancelled on the market it rests on, or not at all.
        if ((market.dex ?? null) === dex && market.coin === coin) assetIndex = hlAssetId(market.dexIndex, market.localIndex)
        else skip = 'not a market this layer could place'
      } catch (e) {
        skip = (e as Error).message
      }
    }
    rows.push({
      coin,
      oid,
      assetIndex,
      ...(skip ? { skip } : {}),
      isBuy: o.side === 'B',
      limitPx: String(o.limitPx ?? ''),
      sz: String(o.sz ?? ''),
      kind,
      triggerPx: isTrigger ? String(o.triggerPx ?? '') : null,
      orderType,
      reduceOnly: o.reduceOnly === true,
    })
  }
  raw.main.forEach(push)
  for (const dex of Object.keys(raw.dexes)) (raw.dexes[dex] ?? []).forEach(push)
  return rows
}

/** Read the wallet's open orders live: the main book (a failure THROWS: no
 *  cancel is built on a guess) and each builder dex this layer places orders
 *  on (a failure is reported in `unread`). */
export async function readHlOpenOrders(wallet: string, isTestnet = false): Promise<{ rows: HlOpenOrderRow[]; unread: string[] }> {
  const { InfoClient, HttpTransport } = await import('@nktkas/hyperliquid')
  const info = new InfoClient({ transport: new HttpTransport({ isTestnet }) })
  const user = wallet.toLowerCase() as `0x${string}`
  const [main, meta, perpDexs, ...perDex] = await Promise.all([
    info.frontendOpenOrders({ user }),
    info.meta(),
    info.perpDexs().catch(() => null),
    ...HL_BUILDER_DEX_NAMES.map((dex) =>
      Promise.all([info.frontendOpenOrders({ user, dex }), info.meta({ dex })]).then(
        ([orders, dexMeta]) => ({ orders, dexMeta }),
        () => null,
      ),
    ),
  ])
  const dexes: Record<string, readonly HlRawOpenOrder[] | null> = {}
  const reads: { main: HlMarketReads['main']; perpDexs: HlMarketReads['perpDexs']; dexes: Record<string, HlMarketReads['dexes'][string]> } = {
    main: meta.universe as HlMarketReads['main'],
    perpDexs: perpDexs as HlMarketReads['perpDexs'],
    dexes: {},
  }
  const unread: string[] = []
  HL_BUILDER_DEX_NAMES.forEach((dex, k) => {
    const got = perDex[k]
    if (!got) {
      dexes[dex] = null
      reads.dexes[dex] = null
      unread.push(dex)
      return
    }
    dexes[dex] = got.orders as readonly HlRawOpenOrder[]
    reads.dexes[dex] = { universe: got.dexMeta.universe as NonNullable<HlMarketReads['dexes'][string]>['universe'], collateralToken: got.dexMeta.collateralToken }
  })
  return { rows: hlOpenOrderRows({ main: main as readonly HlRawOpenOrder[], dexes }, reads, isTestnet), unread }
}

/** How one resting order reads on a card: "buy 0.0178 ETH at 1400 (limit,
 *  order 123456)", "sell 0.5 ETH if the mark reaches 1300 (stop order, order
 *  123457)". */
export function hlOpenOrderLine(row: HlOpenOrderRow): string {
  const ticker = hlTickerOf(row.coin)
  const side = row.isBuy ? 'buy' : 'sell'
  // The venue shows a position-sized trigger with size 0.
  const size = Number(row.sz) > 0 ? `${row.sz} ${ticker}` : `your whole ${ticker} position`
  if (row.kind === 'limit') return `${side} ${size} at ${hlNum(Number(row.limitPx))} (limit${row.reduceOnly ? ', reduce-only' : ''}, order ${row.oid})`
  return `${side} ${size} if the mark reaches ${hlNum(Number(row.triggerPx))} (${row.kind} order, order ${row.oid})`
}

export interface HlCancelPick {
  picked: HlOpenOrderRow[]
  /** Set when nothing may be built: say this. */
  refusal?: string
  /** Chips that make the refusal a next step. */
  options?: { label: string; resume: string }[]
  /** Set when the "refusal" is a question (which of several orders), not a no. */
  question?: string
  /** Orders that matched but are left alone, and why. */
  left: { row: HlOpenOrderRow; why: string }[]
}

const sameCoin = (rowCoin: string, asked: string): boolean => {
  const want = hlCoinLabel(asked)
  // A prefixed ask names that market alone; a bare one names the main-book
  // coin, or failing that the same ticker on a builder dex.
  if (hlDexOf(asked)) return hlCoinLabel(rowCoin) === want
  return rowCoin.toUpperCase() === want || hlTickerOf(rowCoin).toUpperCase() === want
}

/** Which of the live orders does this cancel mean? PURE. Every refusal is by
 *  name: an order id that is not this wallet's open order, a coin with
 *  nothing resting, an account with nothing resting. */
export function selectHlCancels(intent: HlCancelIntent, rows: readonly HlOpenOrderRow[]): HlCancelPick {
  const left: HlCancelPick['left'] = []
  const where = intent.coin ? ` on ${hlTickerOf(intent.coin)}` : ''
  const typed = intent.only ? `${intent.only} ` : ''
  if (intent.oid !== undefined) {
    const row = rows.find((r) => r.oid === intent.oid)
    if (!row) {
      const near = rows.filter((r) => r.assetIndex !== null && (!intent.coin || sameCoin(r.coin, intent.coin))).slice(0, 3)
      return {
        picked: [],
        left,
        refusal: `Order ${intent.oid} is not one of your open orders on Hyperliquid. It may have filled or been cancelled already.${rows.length ? '' : ' You have no resting orders there right now.'}`,
        ...(near.length ? { options: near.map((r) => ({ label: `Cancel: ${hlOpenOrderLine(r)}`.slice(0, 80), resume: hlCanonicalAsk({ kind: 'cancel', coin: r.coin, oid: r.oid }) })) } : {}),
      }
    }
    if (intent.coin && !sameCoin(row.coin, intent.coin)) {
      return {
        picked: [],
        left,
        refusal: `Order ${intent.oid} is an order on ${hlTickerOf(row.coin)}, not on ${hlTickerOf(intent.coin)}: ${hlOpenOrderLine(row)}. Nothing was built.`,
        options: [{ label: `Cancel my ${hlTickerOf(row.coin)} order ${row.oid}`, resume: hlCanonicalAsk({ kind: 'cancel', coin: row.coin, oid: row.oid }) }],
      }
    }
    if (row.assetIndex === null) return { picked: [], left, refusal: `Order ${intent.oid} is ${row.skip ?? 'not a perp order'} (${row.coin}). Pantessa cancels perp orders on the main book and the ${HL_BUILDER_DEX_NAMES.join(', ')} builder dex only.` }
    return { picked: [row], left }
  }
  const scoped = rows.filter((r) => (!intent.coin || sameCoin(r.coin, intent.coin)) && (!intent.only || r.kind === intent.only))
  const can = scoped.filter((r) => r.assetIndex !== null)
  for (const r of scoped) if (r.assetIndex === null) left.push({ row: r, why: r.skip ?? 'not a perp order' })
  if (!can.length) {
    const elsewhere = [...new Set(rows.filter((r) => r.assetIndex !== null).map((r) => r.coin))].slice(0, 3)
    return {
      picked: [],
      left,
      refusal: left.length
        ? `The only ${typed}orders resting${where} are ones Pantessa does not cancel (${left[0].why}).`
        : `You have no ${typed}orders resting${where} on Hyperliquid, so there is nothing to cancel.`,
      ...(elsewhere.length && (intent.coin || intent.only) ? { options: elsewhere.map((c) => ({ label: `Cancel all my ${hlTickerOf(c)} orders`, resume: hlCanonicalAsk({ kind: 'cancel', coin: c }) })) } : {}),
    }
  }
  if (intent.one && can.length > 1) {
    return {
      picked: [],
      left,
      refusal: `You have ${can.length} ${typed}orders resting${where}. Which one?`,
      question: 'Which order?',
      // The chat shows four options at most: three orders and "all of them".
      options: [
        ...can.slice(0, 3).map((r) => ({ label: `Cancel: ${hlOpenOrderLine(r)}`.slice(0, 80), resume: hlCanonicalAsk({ kind: 'cancel', coin: r.coin, oid: r.oid }) })),
        { label: `Cancel all ${can.length}`, resume: hlCanonicalAsk({ kind: 'cancel', ...(intent.coin ? { coin: intent.coin } : {}), ...(intent.only ? { only: intent.only } : {}) }) },
      ],
    }
  }
  for (const r of can.slice(HL_CANCEL_MAX)) left.push({ row: r, why: `more than ${HL_CANCEL_MAX} in one signature` })
  return { picked: can.slice(0, HL_CANCEL_MAX), left }
}

export function buildHlCancelAction(rows: readonly HlOpenOrderRow[]): HlWireCancelAction {
  if (!rows.length) throw new Error('nothing to cancel')
  return {
    type: 'cancel',
    cancels: rows.map((r) => {
      if (r.assetIndex === null) throw new Error(`order ${r.oid} is ${r.skip ?? 'not cancellable here'}`)
      return { a: r.assetIndex, o: r.oid }
    }),
  }
}

/** `expected.coin` for a cancel: the one market every picked order is on, or
 *  the all-coins mark. */
export function hlCancelScope(rows: readonly HlOpenOrderRow[]): string {
  const coins = new Set(rows.map((r) => r.coin))
  return coins.size === 1 ? [...coins][0] : HL_ALL_COINS
}

/**
 * Guard a cancel (fail closed; BUILD and SUBMIT): every (asset, order id)
 * pair must be one of the wallet's LIVE open orders, on the market the caller
 * named. A cancel moves no money; the harm it can do is remove an order the
 * wallet wanted (its stop), so nothing is cancelled that was not read live
 * and named in the text the wallet signs.
 */
export function guardHlCancelBuild(action: HlWireCancelAction, ctx: { open: readonly Pick<HlOpenOrderRow, 'coin' | 'oid' | 'assetIndex'>[]; coin: string }): GuardrailReport {
  const checks: GuardrailCheck[] = []
  const block = (id: string, ok: boolean, okNote: string, badNote: string) => checks.push({ id, level: 'block', ok, note: ok ? okNote : badNote })
  const shaped = hlActionShape(action) === 'cancel'
  block('shape', shaped, 'A cancel only: no order rides in this signature.', 'Not a cancel as this layer builds it. Refusing.')
  if (!shaped) return buildReport(0, checks)
  const n = action.cancels.length
  block('count', n <= HL_CANCEL_MAX, `${n} order${n === 1 ? '' : 's'} in one signature.`, `${n} cancels is more than the ${HL_CANCEL_MAX} one signature carries.`)
  block('no-repeat', new Set(action.cancels.map((c) => c.o)).size === n, 'Each order is named once.', 'The same order is named twice. Refusing.')
  const rowOf = (c: { a: number; o: number }) => ctx.open.find((r) => r.oid === c.o && r.assetIndex !== null && r.assetIndex === c.a)
  const strangers = action.cancels.filter((c) => !rowOf(c))
  block(
    'own-open-orders',
    strangers.length === 0,
    n === 1 ? 'It is one of your open orders, read from Hyperliquid just now.' : `All ${n} are your open orders, read from Hyperliquid just now.`,
    `Order ${strangers.map((c) => c.o).slice(0, 3).join(', ')} is not one of your open orders on Hyperliquid right now (it may have filled or been cancelled). Ask again for a fresh build.`,
  )
  const all = ctx.coin === HL_ALL_COINS
  const offMarket = all ? [] : action.cancels.filter((c) => {
    const row = rowOf(c)
    return !!row && hlCoinLabel(row.coin) !== hlCoinLabel(ctx.coin)
  })
  block('market-as-named', offMarket.length === 0, all ? 'Across every market on the account, as asked.' : `Only orders on ${hlTickerOf(ctx.coin)}.`, `Order ${offMarket.map((c) => c.o).slice(0, 3).join(', ')} is not on ${hlTickerOf(ctx.coin)}. Refusing.`)
  // Not money moved.
  return buildReport(0, checks)
}

// ── The chat turn ──────────────────────────────────────────────────────────

const blocked = (guard: GuardrailReport) => guard.checks.filter((c) => !c.ok && c.level === 'block')
const warned = (guard: GuardrailReport) => guard.checks.filter((c) => !c.ok && c.level === 'warn').map((c) => ` ⚠️ ${c.note}`).join('')

/**
 * The native turn for a limit, a stop or target order, or a cancel: intent →
 * live read → deterministic build → guard → one signable artifact. A refusal
 * says why by name and, where a next step exists, offers it as a chip whose
 * sentence reads back into this layer. Nothing signable is returned unless
 * the guard passed. Reached through buildHlExecTurn, which has already
 * answered the wallet-less case with the connect door.
 */
export async function buildHlRestingTurn(
  intent: HlRestingIntent,
  walletAddress: string,
  trace: (event: unknown) => void,
  opts?: { isTestnet?: boolean },
): Promise<HlExecTurn> {
  const isTestnet = opts?.isTestnet === true
  if (intent.kind === 'cancel') return cancelTurn(intent, walletAddress, trace, isTestnet)
  try {
    if (intent.kind === 'limit') return await limitTurn(intent, walletAddress, trace, isTestnet)
    return await triggerTurn(intent, walletAddress, trace, isTestnet)
  } catch (err) {
    // The venue refused or dropped a read (it meters reads: "429 Too Many
    // Requests"). Say so in plain words. Anything else keeps its own message.
    if (hlVenueUnreadable(err)) {
      trace({ type: 'status', label: `native hl layer: the venue did not answer a read (${err instanceof Error ? err.message.slice(0, 80) : 'unknown'}), nothing built` })
      return { reply: '🚫 Hyperliquid did not answer just now, so nothing was built. Try again in a moment.', buildPath: 'native-hl-exec' }
    }
    throw err
  }
}

/** A read the venue refused or dropped, as against a refusal with a reason. */
export function hlVenueUnreadable(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err)
  return /\b(?:429|50[0234])\b|too many requests|fetch failed|timed? ?out|network|ECONNRESET|ENOTFOUND|socket hang up/i.test(text)
}

async function cancelTurn(intent: HlCancelIntent, wallet: string, trace: (event: unknown) => void, isTestnet: boolean): Promise<HlExecTurn> {
  let read: Awaited<ReturnType<typeof readHlOpenOrders>>
  try {
    read = await readHlOpenOrders(wallet, isTestnet)
  } catch (e) {
    trace({ type: 'note', level: 'warn', label: `native hl layer: open-orders read failed (${(e as Error).message.slice(0, 120)}), no cancel built` })
    return { reply: '🚫 Hyperliquid did not answer with your open orders, so no cancel was built. Nothing changed. Try again in a moment.', buildPath: 'native-hl-exec' }
  }
  const unreadNote = read.unread.length ? ` (The ${read.unread.join(', ')} builder dex did not answer, so orders there were not read.)` : ''
  const pick = selectHlCancels(intent, read.rows)
  if (pick.refusal) {
    trace({ type: 'note', level: 'warn', label: `native hl layer: cancel refused: ${pick.refusal.slice(0, 160)}` })
    return {
      reply: `${pick.question ? '📈' : '🚫'} ${pick.refusal}${unreadNote}`,
      ...(pick.options?.length ? { clarify: { question: pick.question ?? 'Cancel one of these instead?', options: pick.options.slice(0, 4) } } : {}),
      buildPath: 'native-hl-exec',
    }
  }
  const action = buildHlCancelAction(pick.picked)
  const scope = hlCancelScope(pick.picked)
  const guard = guardHlCancelBuild(action, { open: read.rows, coin: scope })
  if (!guard.ok) {
    const bad = blocked(guard).map((c) => c.note)
    trace({ type: 'note', level: 'warn', label: `native hl layer: cancel refused: ${bad.join(' · ')}` })
    return { reply: `🚫 ${bad.join(' ')}`, guardrails: guard, buildPath: 'native-hl-exec' }
  }
  const nonce = Date.now()
  const typedData = hlActionTypedData(action, nonce, isTestnet)
  const n = pick.picked.length
  // Every order this signature cancels, each with what it is (review L4): the
  // wallet's own text carries ids only, so the card is where a person sees
  // that order 5002 is their stop. selectHlCancels caps the list at HL_CANCEL_MAX.
  const lines = pick.picked.map((r) => `- ${hlOpenOrderLine(r)}`)
  const protective = pick.picked.filter((r) => r.kind !== 'limit')
  const protectNote = protective.length
    ? ` ${protective.length === 1 ? 'One of these is a' : `${protective.length} of these are`} stop or target order${protective.length === 1 ? '' : 's'}: the position stays open without ${protective.length === 1 ? 'it' : 'them'}.`
    : ''
  const leftNote = pick.left.length ? ` Left alone: ${pick.left.length} order${pick.left.length === 1 ? '' : 's'} (${pick.left[0].why}).` : ''
  trace({ type: 'status', label: `native hl layer: built a cancel of ${n} resting order${n === 1 ? '' : 's'} (${scope === HL_ALL_COINS ? 'every market' : scope})` })
  return {
    reply: `🔏 Cancel ${n === 1 ? 'this resting order' : `these ${n} resting orders`} on Hyperliquid:\n${lines.join('\n')}\n\nOne signature. Your positions do not change, and no fee is charged.${protectNote}${leftNote}${unreadNote}`,
    orderRequest: {
      protocol: 'hyperliquid',
      typedData,
      hl: { action, nonce, isTestnet, expected: { coin: scope, kind: 'cancel' } },
    },
    guardrails: guard,
    buildPath: 'native-hl-exec',
  }
}

async function triggerTurn(intent: HlTriggerIntent, wallet: string, trace: (event: unknown) => void, isTestnet: boolean): Promise<HlExecTurn> {
  const snap = await fetchHlSnapshot(intent.coin, wallet, isTestnet, undefined, { venueMark: true })
  const ticker = hlTickerOf(snap.coin ?? intent.coin)
  const word = intent.kind === 'stop' ? 'stop' : 'target'
  const market: HlGuardMarket = { dex: snap.dex ?? null, dexIndex: snap.dexIndex ?? null, localIndex: snap.localIndex, isTestnet }
  // The venue fires a trigger on its MARK price, not on the book's mid.
  const venueMark = snap.venueMarkPx ?? NaN
  const ctx = { markPx: venueMark, assetIndex: snap.assetIndex, positionSzi: snap.positionSzi, szDecimals: snap.szDecimals, ...market }
  if (snap.positionSzi === 0) {
    trace({ type: 'note', level: 'warn', label: `native hl layer: ${word} order refused: no open ${ticker} position` })
    return {
      reply: `🚫 No open ${ticker} position on Hyperliquid${hlDexPhrase(snap.dex ?? null)}. A ${word} order closes a position, and there is none to close. Nothing was built.`,
      buildPath: 'native-hl-exec',
    }
  }
  const held: 'long' | 'short' = snap.positionSzi > 0 ? 'long' : 'short'
  const action = buildHlTriggerAction(intent, snap)
  const guard = guardHlTriggerBuild({ coin: intent.coin, kind: intent.kind, side: intent.side, triggerPx: intent.triggerPx }, action, ctx)
  if (!guard.ok) {
    const failed = blocked(guard)
    const bad = failed.map((c) => c.note)
    trace({ type: 'note', level: 'warn', label: `native hl layer: ${word} order refused: ${bad.join(' · ')}` })
    const refusal: HlExecTurn = { reply: `🚫 ${bad.join(' ')} Nothing was built.`, guardrails: guard, buildPath: 'native-hl-exec' }
    const ids = failed.map((c) => c.id)
    const options: { label: string; resume: string }[] = []
    // The side named was not the side held: the same order for the real one.
    if (ids.includes('side-held')) {
      options.push({ label: `${word === 'stop' ? 'Stop' : 'Target'} order at ${hlNum(intent.triggerPx)} on my ${ticker} ${held}`, resume: hlCanonicalAsk({ ...intent, side: held }) })
    }
    // On the wrong side of the mark a stop price is a target price, and the
    // other way round. Offer the order that price can be.
    if (ids.includes('trigger-side') && !ids.includes('side-held')) {
      const other = intent.kind === 'stop' ? 'target' : 'stop'
      options.push({ label: `${other === 'stop' ? 'Stop' : 'Target'} order at ${hlNum(intent.triggerPx)} instead`, resume: hlCanonicalAsk({ kind: other, coin: intent.coin, triggerPx: intent.triggerPx, side: held }) })
    }
    if (options.length) refusal.clarify = { question: 'Build this instead?', options }
    return refusal
  }
  const nonce = Date.now()
  const typedData = hlActionTypedData(action, nonce, isTestnet)
  const o = action.orders[0]
  const falls = o.b ? intent.kind === 'target' : intent.kind === 'stop'
  const summary =
    `${word === 'stop' ? 'Stop' : 'Target'} order on your ${ticker} ${held}${hlDexPhrase(snap.dex ?? null)}: ${o.b ? 'buy' : 'sell'} ${o.s} ${ticker} at the market if the mark ${falls ? 'falls' : 'rises'} to ${o.t.trigger.triggerPx}` +
    ` (now ${venueMark}, ${pctAway(Number(o.t.trigger.triggerPx), venueMark)} away).`
  trace({ type: 'status', label: `native hl layer: built ${summary}${snap.dex ? ` [asset ${snap.assetIndex} = ${snap.coin}]` : ''}` })
  return {
    reply:
      `🔏 ${summary} Reduce-only, for the whole position. It rests on Hyperliquid itself, so it works while Pantessa is closed. ` +
      `Once triggered it fills as a market order, no worse than ${o.p}. The size is fixed at ${o.s}: if you add to the position, place a new one. No builder fee on this order.${warned(guard)}`,
    orderRequest: {
      protocol: 'hyperliquid',
      typedData,
      hl: { action, nonce, isTestnet, expected: { coin: intent.coin, kind: intent.kind, isBuy: o.b } },
    },
    guardrails: guard,
    buildPath: 'native-hl-exec',
  }
}

async function limitTurn(intent: HlLimitIntent, wallet: string, trace: (event: unknown) => void, isTestnet: boolean): Promise<HlExecTurn> {
  const snap = await fetchHlSnapshot(intent.coin, wallet, isTestnet, intent.isBuy)
  const ticker = hlTickerOf(snap.coin ?? intent.coin)
  const dexLabel = snap.dex ? (HL_BUILDER_DEXES[snap.dex]?.label ?? snap.dex) : null
  const isolatedOnly = snap.marginMode === 'isolated'
  const mode = isolatedOnly ? 'isolated' : 'cross'
  const market: HlGuardMarket = { dex: snap.dex ?? null, dexIndex: snap.dexIndex ?? null, localIndex: snap.localIndex, isTestnet }
  const sideWord = intent.isBuy ? 'long' : 'short'
  const marketAsk: HlOrderIntent = {
    kind: 'open',
    coin: intent.coin,
    isBuy: intent.isBuy,
    ...(intent.notionalUsd !== undefined ? { notionalUsd: intent.notionalUsd } : { sizeUnits: intent.sizeUnits }),
    ...(intent.leverage ? { leverage: intent.leverage } : {}),
  }
  // The builder fee, as on a market open: omitted while our treasury is
  // verifiably under the venue's builder floor; a failed probe keeps it.
  let feeOn = HL_BUILDER_FEE_TENTH_BPS > 0
  if (feeOn) {
    try {
      if (!(await builderFeeEligible(isTestnet))) {
        feeOn = false
        trace({ type: 'note', level: 'warn', label: `native hl layer: builder fee OMITTED on the limit, treasury is below the venue's $${HL_BUILDER_MIN_ACCOUNT_USD} builder floor` })
      }
    } catch {
      /* probe failed: keep the fee */
    }
  }
  let action: HlWireLimitOrderAction
  try {
    action = buildHlLimitAction(intent, snap, { builderFee: feeOn })
  } catch (e) {
    const usd = hlMinOpenUsd(Number(formatPx(intent.limitPx, snap.szDecimals)), snap.szDecimals)
    trace({ type: 'note', level: 'warn', label: `native hl layer: limit refused: ${(e as Error).message}` })
    return {
      reply: `🚫 ${ticker} trades in steps of ${10 ** -snap.szDecimals}, and ${(e as Error).message}. The smallest limit at ${hlNum(intent.limitPx)} is about $${usd}.`,
      clarify: { question: `Size it to ${ticker}'s minimum?`, options: [{ label: `${intent.isBuy ? 'Long' : 'Short'} $${usd} of ${ticker} at ${hlNum(intent.limitPx)}`, resume: hlCanonicalAsk({ kind: 'limit', coin: intent.coin, isBuy: intent.isBuy, limitPx: intent.limitPx, notionalUsd: usd, ...(intent.leverage ? { leverage: intent.leverage } : {}) }) }] },
      buildPath: 'native-hl-exec',
    }
  }
  const o = action.orders[0]
  const builtNotionalUsd = Number(o.s) * Number(o.p)

  // A builder dex keeps its own balance on a standard account: the same
  // guarded move into the dex a market open signs first.
  let dexTransfer: HlDexTransferFacts | undefined
  let pendingTransferUsd = 0
  let transferGuard: GuardrailReport | null = null
  if (snap.dex && snap.transferableUsd > 0) {
    pendingTransferUsd = hlDexTransferUsd({ notionalUsd: builtNotionalUsd, leverage: intent.leverage, dexAvailableUsd: snap.withdrawableUsd, transferableUsd: snap.transferableUsd })
    if (pendingTransferUsd > 0) {
      dexTransfer = { dex: snap.dex, amount: hlUsdcAmount(pendingTransferUsd) }
      transferGuard = guardHlDexTransfer(
        hlDexTransferArtifacts({ from: wallet, dex: snap.dex, amount: dexTransfer.amount, nonce: 0, signatureChainId: 1, isTestnet }).action,
        { from: wallet, isTestnet, mainWithdrawableUsd: snap.transferableUsd },
      )
    }
  }
  let guard = guardHlLimitBuild(
    { coin: intent.coin, isBuy: intent.isBuy, limitPx: intent.limitPx, leverage: intent.leverage },
    action,
    { markPx: snap.markPx, assetIndex: snap.assetIndex, withdrawableUsd: snap.withdrawableUsd, positionSzi: snap.positionSzi, szDecimals: snap.szDecimals, pendingTransferUsd, ...market },
  )
  if (transferGuard) guard = { ...guard, ok: guard.ok && transferGuard.ok, checks: [...transferGuard.checks, ...guard.checks] }

  // Explicit leverage: the guarded updateLeverage signs ahead of the order,
  // exactly as on a market open.
  let pre: { action: HlWireLeverageAction; nonce: number; typedData: Eip712TypedData; expected: { coin: string; leverage: number } } | undefined
  let levPhrase = ''
  if (intent.leverage) {
    const already = snap.accountLeverage?.type === mode && snap.accountLeverage.value === intent.leverage
    if (already) levPhrase = ` Your account is already at ${intent.leverage}x ${mode} on ${ticker}.`
    else {
      const levIntent: HlOrderIntent = { kind: 'open', coin: intent.coin, isBuy: intent.isBuy, leverage: intent.leverage }
      const levAction = buildHlLeverageAction(levIntent, snap)
      const levGuard = guardHlLeverageBuild(levIntent, levAction, { assetIndex: snap.assetIndex, maxLeverage: snap.maxLeverage, marginMode: snap.marginMode, ...market })
      guard = { ...guard, ok: guard.ok && levGuard.ok, checks: [...levGuard.checks, ...guard.checks] }
      if (levGuard.ok) {
        const levNonce = Date.now() - 1
        pre = { action: levAction, nonce: levNonce, typedData: hlActionTypedData(levAction, levNonce, isTestnet), expected: { coin: intent.coin, leverage: intent.leverage } }
        levPhrase = ` Signs ${intent.leverage}x ${mode} leverage first, then the order.`
      }
    }
  }
  if (!guard.ok) {
    const failed = blocked(guard)
    const bad = failed.map((c) => c.note)
    trace({ type: 'note', level: 'warn', label: `native hl layer: limit refused: ${bad.join(' · ')}` })
    const refusal: HlExecTurn = { reply: `🚫 ${bad.join(' ')} Nothing was built.`, guardrails: guard, buildPath: 'native-hl-exec' }
    const ids = failed.map((c) => c.id)
    const lev = intent.leverage ? `${intent.leverage}x ` : ''
    const sized = intent.notionalUsd !== undefined ? `$${intent.notionalUsd} of ${ticker}` : `${intent.sizeUnits} ${ticker}`
    if (ids.includes('rests') && failed.every((c) => c.id === 'rests' || c.id === 'has-collateral')) {
      // It would fill at once: the market order it amounts to, or the same
      // order one percent on the resting side of the mark.
      const restPx = Number(formatPx(snap.markPx * (intent.isBuy ? 0.99 : 1.01), snap.szDecimals))
      refusal.clarify = {
        question: 'Build one of these instead?',
        options: [
          { label: `${lev}${intent.isBuy ? 'Long' : 'Short'} ${sized} at the market`, resume: hlCanonicalAsk(marketAsk) },
          { label: `${lev}${intent.isBuy ? 'Long' : 'Short'} ${sized} at ${hlNum(restPx)}`, resume: hlCanonicalAsk({ ...intent, limitPx: restPx }) },
        ],
      }
    } else if (failed.length === 1 && ids[0] === 'min-notional' && intent.notionalUsd !== undefined) {
      const usd = hlMinOpenUsd(Number(o.p), snap.szDecimals)
      refusal.clarify = { question: `Size it to ${ticker}'s minimum?`, options: [{ label: `${lev}${intent.isBuy ? 'Long' : 'Short'} $${usd} of ${ticker} at ${o.p}`, resume: hlCanonicalAsk({ ...intent, notionalUsd: usd }) }] }
    } else if (failed.length === 1 && ids[0] === 'has-collateral') {
      refusal.clarify = { question: 'Fund the account first?', options: [{ label: 'Deposit 10 USDC to Hyperliquid', resume: 'Deposit 10 USDC to Hyperliquid' }] }
    }
    return refusal
  }
  const needsFeeApproval = feeOn && (snap.approvedBuilderFeeTenthBps == null || snap.approvedBuilderFeeTenthBps < HL_BUILDER_FEE_TENTH_BPS)
  const feePhrase = feeOn
    ? needsFeeApproval
      ? ` Carries the ${HL_BUILDER_MAX_FEE_RATE} builder fee, charged only on what fills. The first tap approves that cap (one time), then the order.`
      : ` Carries the ${HL_BUILDER_MAX_FEE_RATE} builder fee, charged only on what fills (cap already approved).`
    : ''
  const transferPhrase = dexTransfer
    ? ` Moves $${dexTransfer.amount} USDC from your Hyperliquid perp balance into the ${dexLabel} dex first. It is its own signature on this card, and it never leaves your account.`
    : ''
  const isoPhrase =
    isolatedOnly && !intent.leverage
      ? ` ${ticker} is an isolated-only market: a fill is backed by its own margin${snap.accountLeverage ? ` at your account's ${snap.accountLeverage.value}x setting` : ''}, not by the rest of the account. Name a leverage ("2x long ...") to set it.`
      : ''
  const nonce = Date.now()
  const typedData = hlActionTypedData(action, nonce, isTestnet)
  const levTag = intent.leverage ? ` at ${intent.leverage}x (${mode})` : ''
  const summary = `Limit: ${sideWord} ${o.s} ${ticker}${levTag} at ${o.p} on Hyperliquid${hlDexPhrase(snap.dex ?? null)} (~$${guard.valueUsd}).`
  const rounded = Number(o.p) !== intent.limitPx ? ` Your ${hlNum(intent.limitPx)} is ${o.p} under the venue's price rule.` : ''
  trace({
    type: 'status',
    label: `native hl layer: built ${summary}${snap.dex ? ` [asset ${snap.assetIndex} = ${snap.coin}]` : ''}${dexTransfer ? ` (+ $${dexTransfer.amount} move into the ${snap.dex} dex)` : ''}${pre ? ' (+ leverage pre-step)' : ''}${needsFeeApproval ? ' (+ fee-cap approval)' : ''}`,
  })
  return {
    reply:
      `🔏 ${summary} The mark is ${snap.markPx}, ${pctAway(Number(o.p), snap.markPx)} ${intent.isBuy ? 'above' : 'below'} your price, so the order rests on Hyperliquid's book until it fills or you cancel it. ` +
      `It may never fill.${rounded}${transferPhrase}${levPhrase}${isoPhrase}${feePhrase}${warned(guard)}`,
    orderRequest: {
      protocol: 'hyperliquid',
      typedData,
      hl: {
        action,
        nonce,
        isTestnet,
        expected: { coin: intent.coin, kind: 'limit', isBuy: o.b },
        ...(dexTransfer ? { dexTransfer } : {}),
        ...(pre ? { pre } : {}),
        ...(needsFeeApproval ? { feeApproval: { builder: TREASURY_ADDRESS.toLowerCase(), maxFeeRate: HL_BUILDER_MAX_FEE_RATE, feeTenthBps: HL_BUILDER_FEE_TENTH_BPS } } : {}),
      },
    },
    guardrails: guard,
    buildPath: 'native-hl-exec',
  }
}
