// The spelling of a /t/<segment> address (squad seo, 2026-11-30). Its own
// file with NO import, because the request proxy runs it on every /t/ request
// and must not pull the chart tables into its bundle.

/**
 * The spelling a /t/<segment> address should have: letters and digits, upper
 * case (`btc` → `BTC`, `ANT-PERP` → `ANTPERP`, `%24eth` → `ETH`). The same
 * rule as lib/charts normalizeChartSymbol, restated here with no import
 * (pinned equal in scripts/seo-assets-pins). Null when the segment is already
 * spelled that way, or holds nothing to spell.
 *
 * It is spelling only. It never decides WHICH market an address means: an
 * alias (`WETH` → the ETH page) and a name (`bitcoin` → BTC) are the page's
 * to resolve, with the venue's live listing in hand, so this rule can never
 * disagree with the page about a symbol the venue lists (`/t/GOLD` is a perp
 * on a warm server and a name for a fund on a cold one).
 */
export function canonicalAssetSegment(segment: string): string | null {
  let raw = segment
  try {
    raw = decodeURIComponent(segment)
  } catch {
    /* a malformed escape is spelled as it came */
  }
  const norm = raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return norm && norm !== segment ? norm : null
}
