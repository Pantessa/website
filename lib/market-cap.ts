// Market cap for the symbol header: circulating supply (CoinGecko, read a day
// at a time by lib/called-it/supply) times the chart's own live last, so the
// figure moves with the price on screen. Coins only: a stock's chart is a
// tokenized share whose CoinGecko cap is the token's float, not the company,
// and an index has no supply. The supply read already refuses a coin whose
// CoinGecko price disagrees with the chart (a shared ticker, a 1000x perp).
import type { ChartPair } from '@/lib/charts'

/** Does this pair get a market cap in the header? Coinbase spot, or a Hyperliquid perp on a plain coin (not a builder-listed `dex:COIN`, which carries stocks and commodities). Pure; pinned. */
export function marketCapEligible(pair: Pick<ChartPair, 'source' | 'pair'> | null | undefined): boolean {
  if (!pair) return false
  if (pair.source === 'coinbase') return true
  return pair.source === 'hyperliquid' && !pair.pair.includes(':')
}

/** Supply × last, or null when either is missing. Pure; pinned. */
export function marketCapOf(supply: number | null | undefined, last: number | null | undefined): number | null {
  if (!(typeof supply === 'number' && supply > 0) || !(typeof last === 'number' && last > 0)) return null
  const cap = supply * last
  return Number.isFinite(cap) ? cap : null
}

const capFmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 })

/** `$20.07B`. Pure; pinned. */
export function fmtMarketCap(cap: number): string {
  return `$${capFmt.format(cap)}`
}
