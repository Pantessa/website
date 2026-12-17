// ─────────────────────────────────────────────────────────────────────────
//  Drawings that become orders — the pure composer behind every chart
//  affordance. A horizontal line at a price (or a zone between two) asks
//  "what can this level DO?", and the answer is a list of ChartActions whose
//  `ask` strings are EXACTLY the shapes the native parsers accept:
//
//    limit    → lib/swap-intent LIMIT_RE / LIMIT_BUY_RE (CoW limit orders):
//               "limit order: buy 0.0104 ETH for at most 25 USDC"
//               "limit order: sell 0.0104 ETH for at least 25 USDC"
//    protect  → lib/spot-guard SPOT_ARM_RE (spot stop on Base):
//               "Protect my spot ETH if it drops to $2300"
//             → lib/hl-guardian parseGuardianArm (perps):
//               "Protect my HYPE long with a stop at $30"
//               "Take profit on HYPE at $40"
//    buy/sell → the swap grammar ("Buy $25 of AAPL") or the HL open
//               grammar ("Long $25 of HYPE on Hyperliquid")
//
//  Every shape here is pinned through scripts/ask-ladder.ts in the harness
//  (`// ── MARKETS/CHART ──`): a chip that lands on the planner is a bug.
//
//  Honesty rules baked in (each one is a fired-money mistake avoided):
//  • a spot stop is only offered BELOW the last price — the Spot Guardian
//    fires when mark ≤ line, so a line above market would sell on arm;
//  • a limit BUY is only offered below market and a limit SELL above it —
//    CoW fills at-or-better, so the other way round is a market order
//    wearing a limit's clothes (the market chip says so instead);
//  • Robinhood Chain stocks have NO resting book (cow:false on 4663) and
//    the Spot Guardian runs on Base only — a stock level offers market
//    buy/sell and names why the rest is missing;
//  • coins whose home is not an EVM chain (SOL/XRP/DOGE — lib/token-home)
//    get Hyperliquid perp long/short only — a spot ask on them can only
//    ever answer with the HL door, so the level says the perp out loud.
//
//  • a limit rests on the coin's OWN chain and says so in its sentence
//    ("… on Ethereum"), the way the order ticket does. A sentence that names
//    no chain builds on the default chain (the chat route infers no home for
//    a limit), which for UNI was Base: a bridged copy, not UNI's market. A
//    limit SELL goes where the wallet holds the coin when that is not its
//    own chain. A coin the home table does not list keeps a chainless
//    sentence: nothing here knows where it trades.
//
//  Prices inside asks carry NO thousands separators: the guardian and spot
//  grammars capture `[\d.]+`, so "$2,400" would parse as $2.
// ─────────────────────────────────────────────────────────────────────────

import { isLookOnlySource, type ChartSource } from './charts'
import { COIN_LEVEL_NOTE } from './robinhood-coins'
import { autoSellLive } from './autopilot-live'
import type { ChartAction, ChartActionKind } from './chart-state'
import { spotChainsFor, tokenHome } from './token-home'

export interface LineActionOffer {
  action: ChartAction
  /** Chip label ("Buy here", "Stop under this"). */
  label: string
  /** One line of honesty under the chip (what the ask really does). */
  hint: string
}

export interface ComposeLineInput {
  symbol: string
  source: ChartSource
  /** The drawn level. */
  price: number
  /** The chart's last close — decides which side of market the level is on. */
  last: number
  /** Dollar size for limit / market asks (default $25). */
  usd?: number
  /** The chains this wallet holds the coin on (lib/sell-gate heldChainIdsOf).
   *  A limit SELL rests where the coin is; absent = no wallet read yet. */
  heldChainIds?: readonly number[]
}

export const DEFAULT_ACTION_USD = 25

/** The chains a CoW limit order can rest on, in the order ticket's order.
 *  The same rows as lib/symbol-venues SPOT_CHAINS with a CoW book: that file
 *  imports this one, so the three rows are written here and pinned equal
 *  (scripts/fills-on-pins). */
export const CHART_LIMIT_CHAINS: ReadonlyArray<{ id: number; word: string }> = [
  { id: 8453, word: 'Base' },
  { id: 1, word: 'Ethereum' },
  { id: 42161, word: 'Arbitrum' },
]

/**
 * The chain a limit drawn on the chart rests on: the coin's own chain
 * (lib/token-home, the table the order ticket and the chat route's home-chain
 * inference read), or Base when its own chain has no CoW book. A SELL rests
 * where the wallet holds the coin when that is somewhere else. Null for a
 * coin the table does not list: its sentence stays chainless, as before.
 */
export function chartLimitChain(symbol: string, side: 'buy' | 'sell', heldChainIds?: readonly number[]): { id: number; word: string } | null {
  const listed = spotChainsFor(symbol)
  if (!listed) return null
  const home = CHART_LIMIT_CHAINS.find((c) => c.id === listed[0]) ?? CHART_LIMIT_CHAINS[0]
  if (side === 'sell' && heldChainIds && heldChainIds.length > 0 && !heldChainIds.includes(home.id)) {
    return CHART_LIMIT_CHAINS.find((c) => heldChainIds.includes(c.id)) ?? home
  }
  return home
}

/** A price the grammars read back verbatim: plain digits, a dot, no
 *  separators, no exponent, precision by magnitude. */
export function fmtAskPrice(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return '0'
  let s: string
  if (p >= 1000) s = p.toFixed(0)
  else if (p >= 1) s = p.toFixed(2)
  else if (p >= 0.01) s = p.toFixed(4)
  else s = p.toPrecision(3)
  if (s.includes('e')) s = p.toFixed(12)
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s
}

/** Token units for a dollar size at a price — the limit grammar's AMOUNT
 *  is `\d+(?:\.\d+)?`, so: no exponent, ≤ 8 decimals, ≥ 4 significant. */
export function fmtAskUnits(usd: number, price: number): string | null {
  if (!Number.isFinite(usd) || usd <= 0 || !Number.isFinite(price) || price <= 0) return null
  const raw = usd / price
  if (!Number.isFinite(raw) || raw <= 0) return null
  let s: string
  if (raw >= 1000) s = raw.toFixed(0)
  else if (raw >= 1) s = raw.toFixed(4)
  else {
    // enough decimals for four significant figures, capped at 8
    const mag = Math.floor(Math.log10(raw))
    s = raw.toFixed(Math.min(8, Math.max(4, 3 - mag)))
  }
  if (s.includes('e')) return null
  s = s.includes('.') ? s.replace(/\.?0+$/, '') : s
  return Number(s) > 0 ? s : null
}

const usdLabel = (usd: number) => (Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`)

/** Which kinds a source can execute at all — the toolbar hides tools whose
 *  actions could never compose (a zone on a perp has no limit). No level
 *  composes a DCA any more (2026-09-16): a recurring buy only reminds the
 *  wallet to sign each period. */
export function actionKindsFor(symbol: string, source: ChartSource): ReadonlySet<ChartActionKind> {
  // A look-only index or pool-charted coin: a level is a note or an alert, never an order.
  if (isLookOnlySource(source)) return new Set<ChartActionKind>()
  if (source === 'hyperliquid') return new Set<ChartActionKind>(['buy', 'sell', 'stop', 'protect'])
  if (source === 'robinhood') return new Set<ChartActionKind>(['buy', 'sell'])
  if (tokenHome(symbol)) return new Set<ChartActionKind>(['buy', 'sell'])
  // 'stop' on a coin is the Spot Guardian: only while it can be armed (lib/autopilot-live).
  return new Set<ChartActionKind>(autoSellLive() ? ['buy', 'sell', 'stop', 'limit', 'protect'] : ['buy', 'sell', 'limit', 'protect'])
}

/** Why a drawn level on a look-only index carries no order. */
export const LOOK_ONLY_LEVEL_NOTE = 'An index is here to read: a level is a note or an alert, never an order.'

/** Why a level can't do the thing a trader expects — named, never silent. */
export function missingActionNote(symbol: string, source: ChartSource): string | null {
  if (source === 'index') return LOOK_ONLY_LEVEL_NOTE
  if (source === 'rhcoin') return COIN_LEVEL_NOTE
  if (source === 'robinhood') return 'No resting orders on Robinhood Chain yet — buys and sells fill at market, so a level can’t trigger a trade here.'
  if (source === 'hyperliquid') return 'Perp levels arm the Guardian (stop / take-profit on your live position); entries fill at market (IOC).'
  if (tokenHome(symbol)) return `${symbol} lives on ${tokenHome(symbol)} — levels open Hyperliquid perps; no spot limit or stop here.`
  return null
}

/**
 * The actions a horizontal line at `price` can carry. Order = what a
 * trader reaches for first at that side of market. Empty when the level is
 * malformed (non-positive price, no last).
 */
export function composeLineActions(input: ComposeLineInput): LineActionOffer[] {
  const { symbol, source } = input
  const sym = symbol.toUpperCase()
  const usd = input.usd ?? DEFAULT_ACTION_USD
  const price = input.price
  const last = input.last
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(last) || last <= 0) return []
  // A level on a look-only index or pool-charted coin carries no order (lib/charts isLookOnlyPair).
  if (isLookOnlySource(source)) return []
  const below = price < last
  const above = price > last
  const px = fmtAskPrice(price)
  const out: LineActionOffer[] = []

  if (source === 'hyperliquid') {
    if (below) {
      out.push({
        action: { kind: 'stop', ask: `Protect my ${sym} long with a stop at $${px}` },
        label: 'Stop under this',
        hint: `Guardian closes your ${sym} long if the mark crosses $${px} — signed once, runs while you sleep.`,
      })
    }
    if (above) {
      out.push({
        action: { kind: 'protect', ask: `Take profit on ${sym} at $${px}` },
        label: 'Take profit here',
        hint: `Guardian closes your ${sym} long when the mark reaches $${px}.`,
      })
    }
    out.push(
      { action: { kind: 'buy', ask: `Long ${usdLabel(usd)} of ${sym} on Hyperliquid` }, label: `Long ${sym}`, hint: 'Market (IOC) — fills now, not at the line.' },
      { action: { kind: 'sell', ask: `Short ${usdLabel(usd)} of ${sym} on Hyperliquid` }, label: `Short ${sym}`, hint: 'Market (IOC) — fills now, not at the line.' },
    )
    return out
  }

  if (source === 'robinhood') {
    out.push(
      { action: { kind: 'buy', ask: `Buy ${usdLabel(usd)} of ${sym}` }, label: `Buy ${sym}`, hint: 'Fills at the pool price now — no resting book on Robinhood Chain yet.' },
      { action: { kind: 'sell', ask: `Sell ${usdLabel(usd)} of ${sym}` }, label: `Sell ${sym}`, hint: 'Fills at the pool price now.' },
    )
    return out
  }

  if (tokenHome(sym)) {
    // The real coin lives elsewhere (Solana, XRP Ledger…) — a spot "Buy $25
    // of SOL" would only ever answer with the Hyperliquid door, so the level
    // speaks perp directly: the venue's own snapshot refuses a coin it
    // doesn't list, by name, at build time.
    out.push(
      { action: { kind: 'buy', ask: `Long ${usdLabel(usd)} of ${sym} on Hyperliquid` }, label: `Long ${sym}`, hint: `${sym} lives on ${tokenHome(sym)} — a Hyperliquid perp, market (IOC).` },
      { action: { kind: 'sell', ask: `Short ${usdLabel(usd)} of ${sym} on Hyperliquid` }, label: `Short ${sym}`, hint: `${sym} lives on ${tokenHome(sym)} — a Hyperliquid perp, market (IOC).` },
    )
    return out
  }

  // Spot on Base/Ethereum/Arbitrum — CoW limit orders + the Spot Guardian.
  const units = fmtAskUnits(usd, price)
  const onChain = (side: 'buy' | 'sell'): string => {
    const c = chartLimitChain(sym, side, input.heldChainIds)
    return c ? ` on ${c.word}` : ''
  }
  if (below && units) {
    out.push({
      action: { kind: 'limit', ask: `limit order: buy ${units} ${sym} for at most ${usd} USDC${onChain('buy')}` },
      label: 'Buy here',
      hint: `A CoW limit order: ${units} ${sym} at $${px} — rests until the market gets there, nothing moves before.`,
    })
  }
  if (above && units) {
    out.push({
      action: { kind: 'limit', ask: `limit order: sell ${units} ${sym} for at least ${usd} USDC${onChain('sell')}` },
      label: 'Sell here',
      hint: `A CoW limit order: ${units} ${sym} at $${px} — fills at-or-better when the market reaches it.`,
    })
  }
  if (below && autoSellLive()) {
    out.push({
      action: { kind: 'stop', ask: `Protect my spot ${sym} if it drops to $${px}` },
      label: 'Stop under this',
      hint: `Spot Guardian sells your ${sym} on Base if it trades at or below $${px} — one signature, fires on its own.`,
    })
  }
  out.push(
    { action: { kind: 'buy', ask: `Buy ${usdLabel(usd)} of ${sym}` }, label: `Buy ${sym} now`, hint: 'Market — fills at today’s price, not the line.' },
    { action: { kind: 'sell', ask: `Sell ${usdLabel(usd)} of ${sym}` }, label: `Sell ${sym} now`, hint: 'Market — fills at today’s price, not the line.' },
  )
  return out
}

export interface ComposeZoneInput {
  symbol: string
  source: ChartSource
  p1: number
  p2: number
  last: number
  usd?: number
  /** As ComposeLineInput.heldChainIds. */
  heldChainIds?: readonly number[]
}

/**
 * A zone between two prices: the limit at its floor when the whole zone
 * sits under market, or at its ceiling when it sits above, plus a stop under
 * a zone below market. A zone that straddles the market, or sits on a chain
 * with no resting book, carries no action — it stays a drawing.
 */
export function composeZoneActions(input: ComposeZoneInput): LineActionOffer[] {
  const { symbol, source, last } = input
  const lo = Math.min(input.p1, input.p2)
  const hi = Math.max(input.p1, input.p2)
  if (!Number.isFinite(lo) || lo <= 0 || !Number.isFinite(hi) || hi <= lo || !Number.isFinite(last) || last <= 0) return []
  if (isLookOnlySource(source)) return []
  const kinds = actionKindsFor(symbol, source)
  const out: LineActionOffer[] = []
  if (kinds.has('limit')) {
    if (hi < last) {
      const buy = composeLineActions({ ...input, price: lo }).find((o) => o.action.kind === 'limit')
      if (buy) out.push({ ...buy, label: 'Buy at the floor' })
    } else if (lo > last) {
      const sell = composeLineActions({ ...input, price: hi }).find((o) => o.action.kind === 'limit')
      if (sell) out.push({ ...sell, label: 'Sell at the ceiling' })
    }
  }
  if (kinds.has('stop') && hi < last) {
    const stop = composeLineActions({ ...input, price: lo }).find((o) => o.action.kind === 'stop')
    if (stop) out.push({ ...stop, label: 'Stop under the zone' })
  }
  return out
}
