// ─────────────────────────────────────────────────────────────────────────
//  COST BASIS from a wallet's own transfer history (2026-12-01). Pure and
//  client-safe: no fetch, no prisma. The server hands it the wallet's
//  transfer legs on one chain (lib/alchemy getTransferLegs) and it answers,
//  per token contract, what the wallet PAID for the units it bought.
//
//  The rules, each pinned in scripts/cost-basis-pins.ts:
//   · A BUY is one transaction in which the wallet received exactly one
//     token and paid money for it: a stable (1:1 with the dollar) or the
//     chain's native coin / its wrapped form (priced by `ethUsdAt` at the
//     transaction's time). Paid = money out minus money back in that same
//     transaction. Paid ÷ received is the price.
//   · A token that arrives with no payment (a transfer in, a bridge, a
//     token-for-token swap, a payment nobody could price) has NO cost. Its
//     units are counted as `unpricedUnits`, never guessed at.
//   · Several buys make one AVERAGE cost. A token leaving the wallet (a
//     sale, a transfer out) takes its share of the cost with it and leaves
//     the average price unchanged.
//   · A position sold to zero starts again: the next buy is the first buy.
//  Nothing here is a tax lot or advice. It is what the chain says was paid.
// ─────────────────────────────────────────────────────────────────────────

/** One side of one transfer, as the wallet saw it. */
export interface BasisLeg {
  hash: string
  /** Unix seconds of the block. */
  ts: number
  /** in = the wallet received it, out = the wallet sent it. */
  direction: 'in' | 'out'
  /** Lowercase token contract, or null for the chain's native coin. */
  contract: string | null
  amount: number
}

export interface BasisRules {
  /** Lowercase contracts worth one dollar each (USDG, USDe). */
  stables: ReadonlySet<string>
  /** Lowercase contract of the wrapped native coin, or null. */
  wrappedNative: string | null
  /** The native coin's dollar price at a time; null when it is not known. */
  ethUsdAt?: (ts: number) => number | null
}

/** What the history says about one token, before today's balance is read. */
export interface TokenBasis {
  /** Units bought with a known price and not yet sold. */
  units: number
  /** Dollars paid for `units`. */
  costUsd: number
  /** Units held that arrived with no price. */
  unpricedUnits: number
  /** Buys that make up the open position. */
  buys: number
  /** Unix seconds of the open position's first and latest buy (0 = none). */
  firstBuyAt: number
  lastBuyAt: number
}

/** A holdings row's own cost line, ready for the page. */
export type RowBasis =
  | {
      kind: 'bought'
      avgPriceUsd: number
      /** Dollars paid for the units this covers. */
      costUsd: number
      /** Null when the holding has no live price. */
      pnlUsd: number | null
      pnlPct: number | null
      buys: number
      firstBuyAt: number
      lastBuyAt: number
      /** True when more than 1% of the balance arrived with no price: the
       *  gain covers the bought part only. */
      partial: boolean
    }
  | { kind: 'transferred' }

/** A holdings tile's total across every row with a cost and a live price. */
export interface TilePnl {
  costUsd: number
  pnlUsd: number
  pnlPct: number
  /** How many holdings the total covers. */
  positions: number
}

const DUST = 1e-12

const empty = (): TokenBasis => ({ units: 0, costUsd: 0, unpricedUnits: 0, buys: 0, firstBuyAt: 0, lastBuyAt: 0 })

function isMoney(contract: string | null, rules: BasisRules): boolean {
  return contract === null || contract === rules.wrappedNative || rules.stables.has(contract)
}

/** Dollars for a money leg, or null when its price at that time is unknown. */
function moneyUsd(leg: BasisLeg, rules: BasisRules): number | null {
  if (leg.contract !== null && rules.stables.has(leg.contract)) return leg.amount
  const px = rules.ethUsdAt?.(leg.ts) ?? null
  return px != null && Number.isFinite(px) && px > 0 ? leg.amount * px : null
}

/**
 * Walk a wallet's transfer legs oldest first and return each token's open
 * cost, keyed by lowercase contract. Money tokens (stables, the native coin)
 * never get an entry: a dollar has no cost basis worth showing.
 */
export function costBasisOf(legs: BasisLeg[], rules: BasisRules): Map<string, TokenBasis> {
  const byHash = new Map<string, BasisLeg[]>()
  for (const l of legs) {
    if (!l.hash || !Number.isFinite(l.amount) || l.amount <= 0) continue
    const list = byHash.get(l.hash)
    if (list) list.push(l)
    else byHash.set(l.hash, [l])
  }
  const txs = [...byHash.values()].sort((a, b) => a[0].ts - b[0].ts)
  const out = new Map<string, TokenBasis>()
  const of = (c: string) => {
    let b = out.get(c)
    if (!b) out.set(c, (b = empty()))
    return b
  }

  for (const tx of txs) {
    const ts = tx[0].ts
    const tokenIn = new Map<string, number>()
    const tokenOut = new Map<string, number>()
    let paidUsd: number | null = 0
    let paidAnything = false
    for (const l of tx) {
      if (isMoney(l.contract, rules)) {
        const usd = moneyUsd(l, rules)
        if (l.direction === 'out') paidAnything = true
        if (usd == null) paidUsd = null
        else if (paidUsd != null) paidUsd += l.direction === 'out' ? usd : -usd
        continue
      }
      const side = l.direction === 'in' ? tokenIn : tokenOut
      side.set(l.contract as string, (side.get(l.contract as string) ?? 0) + l.amount)
    }

    // What left the wallet takes its share of the cost with it.
    for (const [c, amount] of tokenOut) {
      const b = of(c)
      const held = b.units + b.unpricedUnits
      if (held <= DUST) continue
      const keep = Math.max(0, 1 - amount / held)
      b.units *= keep
      b.costUsd *= keep
      b.unpricedUnits *= keep
      if (b.units + b.unpricedUnits <= held * 1e-9) out.set(c, empty())
    }

    // One token in, money out, nothing else: a buy with a price.
    const priced = tokenIn.size === 1 && tokenOut.size === 0 && paidAnything && paidUsd != null && paidUsd > 0
    for (const [c, amount] of tokenIn) {
      const b = of(c)
      if (priced) {
        b.units += amount
        b.costUsd += paidUsd as number
        b.buys += 1
        if (!b.firstBuyAt) b.firstBuyAt = ts
        b.lastBuyAt = ts
      } else {
        b.unpricedUnits += amount
      }
    }
  }
  return out
}

/**
 * One holding's cost line from its history and today's balance and price.
 * Null when the history never saw the token arrive (nothing to say).
 */
export function rowBasisOf(basis: TokenBasis | undefined, balance: number, priceUsd: number | null): RowBasis | null {
  if (!basis || !Number.isFinite(balance) || balance <= 0) return null
  if (basis.units <= DUST || basis.costUsd <= 0) return basis.unpricedUnits > DUST ? { kind: 'transferred' } : null
  // Never claim a cost for more units than the wallet holds today.
  const covered = Math.min(basis.units, balance)
  const avgPriceUsd = basis.costUsd / basis.units
  const costUsd = avgPriceUsd * covered
  const priced = priceUsd != null && Number.isFinite(priceUsd) && priceUsd > 0
  const pnlUsd = priced ? covered * (priceUsd as number) - costUsd : null
  return {
    kind: 'bought',
    avgPriceUsd,
    costUsd,
    pnlUsd,
    pnlPct: pnlUsd != null && costUsd > 0 ? (pnlUsd / costUsd) * 100 : null,
    buys: basis.buys,
    firstBuyAt: basis.firstBuyAt,
    lastBuyAt: basis.lastBuyAt,
    partial: (balance - covered) / balance > 0.01,
  }
}

/** The total across rows that have both a cost and a live price. */
export function tilePnlOf(rows: (RowBasis | null | undefined)[]): TilePnl | null {
  let costUsd = 0
  let pnlUsd = 0
  let positions = 0
  for (const r of rows) {
    if (!r || r.kind !== 'bought' || r.pnlUsd == null) continue
    costUsd += r.costUsd
    pnlUsd += r.pnlUsd
    positions += 1
  }
  if (positions === 0 || costUsd <= 0) return null
  return { costUsd, pnlUsd, pnlPct: (pnlUsd / costUsd) * 100, positions }
}

// ── Words ────────────────────────────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Sep 18", or "Sep 18, 2025" for another year. UTC on purpose: the server
 *  and the browser must write the same day. */
export function buyDateText(ts: number, now: number = Date.now()): string {
  const d = new Date(ts * 1000)
  const day = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
  return d.getUTCFullYear() === new Date(now).getUTCFullYear() ? day : `${day}, ${d.getUTCFullYear()}`
}

/** A share price: cents from a dollar up, more places below. */
export function priceText(n: number): string {
  if (!Number.isFinite(n)) return ''
  if (n >= 1) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `$${n.toPrecision(3)}`
}

/** "Bought Sep 18 at $500.05", or "5 buys since Jul 15, avg $325.10". */
export function boughtText(b: RowBasis, now: number = Date.now()): string {
  if (b.kind === 'transferred') return 'Transferred in'
  if (b.buys <= 1) return `Bought ${buyDateText(b.firstBuyAt, now)} at ${priceText(b.avgPriceUsd)}`
  return `${b.buys} buys since ${buyDateText(b.firstBuyAt, now)}, avg ${priceText(b.avgPriceUsd)}`
}

/** The row's short date half: "Bought Sep 18", or "Since Jul 15" for
 *  several buys (the count is in boughtText, which the hover carries: the
 *  asset column has room for about fourteen characters). */
export function boughtWhenText(b: RowBasis, now: number = Date.now()): string {
  if (b.kind === 'transferred') return 'Transferred in'
  return `${b.buys <= 1 ? 'Bought' : 'Since'} ${buyDateText(b.firstBuyAt, now)}`
}

/** The row's short price half: "at $500.05" or "avg $325.10". */
export function boughtPriceText(b: RowBasis): string | null {
  if (b.kind === 'transferred') return null
  return `${b.buys <= 1 ? 'at' : 'avg'} ${priceText(b.avgPriceUsd)}`
}

/** "+$3.12" / "−$0.48": a real minus sign, cents always. */
export function signedUsdText(n: number): string {
  const abs = Math.abs(n)
  const body = abs >= 1000 ? Math.round(abs).toLocaleString('en-US') : abs.toFixed(2)
  if (Number(body.replace(/,/g, '')) === 0) return '$0.00'
  return `${n < 0 ? '−' : '+'}$${body}`
}

/** "+6.3%" / "−1.2%". */
export function signedPctText(n: number): string {
  const body = Math.abs(n).toFixed(1)
  if (Number(body) === 0) return '0.0%'
  return `${n < 0 ? '−' : '+'}${body}%`
}

/** up, down or flat: which market colour a gain wears. */
export function pnlTone(n: number | null | undefined): 'pos' | 'neg' | null {
  if (n == null || Math.abs(n) < 0.005) return null
  return n > 0 ? 'pos' : 'neg'
}
