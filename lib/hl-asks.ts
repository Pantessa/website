// The sentences Hyperliquid surfaces send to the chat (squad hyper, 2026-12-14).
//
// A page never builds or signs: a button hands the chat ONE sentence and the
// order layer (lib/hyperliquid-exec parseHlIntent) builds the guarded action
// the wallet signs. This file is the contract between the two halves: every
// string a composer here returns must parse back into the same order
// (scripts/hl-orders-pins.ts pins the round trip).
//
// Wording rules:
//   - every sentence ends "on Hyperliquid" (the order layer demands the venue);
//   - prices and sizes are plain numbers, no thousands separators;
//   - "stop order" / "target order" are orders that REST ON THE VENUE. They
//     never say "stop loss", "take profit" or "protect": those words belong
//     to the Guardian (lib/hl-guardian parseGuardianArm), which watches from
//     our side and closes with the approved agent.
//
// PURE: no I/O, no imports.

export type HlSide = 'long' | 'short'

/** A price or size as the sentence carries it: plain digits, at most 8
 *  significant figures, no exponent, no trailing zeros. */
export function hlNum(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  const s = Number(n.toPrecision(8)).toFixed(10)
  return s.replace(/0+$/, '').replace(/\.$/, '')
}

function usd(n: number): string {
  return `$${hlNum(n)}`
}

/** A resting limit order that OPENS: "Long $25 of ETH at 1400 on Hyperliquid",
 *  "3x short $50 of BTC at 48000 on Hyperliquid". */
export function hlLimitAsk(o: { coin: string; side: HlSide; usd: number; price: number; leverage?: number | null }): string {
  const lev = o.leverage && o.leverage > 0 ? `${hlNum(o.leverage)}x ` : ''
  const verb = lev ? o.side : o.side === 'long' ? 'Long' : 'Short'
  return `${lev}${verb} ${usd(o.usd)} of ${o.coin} at ${hlNum(o.price)} on Hyperliquid`
}

/** A venue-side stop on an open position (a reduce-only trigger order that
 *  closes all of it at the market when the mark crosses `price`). */
export function hlStopOrderAsk(o: { coin: string; side: HlSide; price: number }): string {
  return `Place a stop order at ${hlNum(o.price)} on my ${o.coin} ${o.side} on Hyperliquid`
}

/** A venue-side target on an open position (the same, on the winning side). */
export function hlTargetOrderAsk(o: { coin: string; side: HlSide; price: number }): string {
  return `Place a target order at ${hlNum(o.price)} on my ${o.coin} ${o.side} on Hyperliquid`
}

/** Cancel one resting order by the venue's order id. */
export function hlCancelOrderAsk(o: { coin: string; oid: number }): string {
  return `Cancel my ${o.coin} order ${o.oid} on Hyperliquid`
}

/** Cancel every resting order, or every one on a coin. */
export function hlCancelAllAsk(o: { coin?: string | null } = {}): string {
  return o.coin ? `Cancel all my ${o.coin} orders on Hyperliquid` : 'Cancel all my orders on Hyperliquid'
}
