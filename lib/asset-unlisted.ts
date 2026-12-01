// Is /t/<segment> a market nothing lists? (squad seo fix2, 2026-12-01)
//
// The 404 for an unknown symbol used to be a `notFound()` thrown from
// app/t/[symbol]/layout.tsx. It had the right status and the wrong page: React
// renders no error boundary on the server, so a notFound() thrown outside a
// Suspense boundary fails the whole HTML shell and Next sends its bare error
// document (`<html id="__next_error__">`): no theme (always dark), no text a
// crawler can read, the home's title. The same happens to every thrown
// notFound() in this app. The one 404 Next renders in full on the server is
// an address that matches NO route (app/global-not-found.tsx, which wraps the
// root layout, so the site's theme and chrome come with it).
//
// So the request proxy decides (proxy.ts), before anything renders, and
// rewrites an unlisted symbol to an address no route matches, handing the
// symbol to app/global-not-found.tsx in a request header. The rule is the one
// the layout had, unchanged:
//   · nothing charts under the symbol after the venue's live perp listing has
//     been asked (resolveChartPair warms it on a miss: one read per ten
//     minutes per process), and
//   · it is not a household name the page redirects (`/t/bitcoin`), and
//   · it is not a token known without a chart (USDC keeps its honest 200 +
//     noindex page), and
//   · the venue's listing is actually in hand. If Hyperliquid did not answer,
//     a perp it lists would look unknown; that request goes on to the page,
//     whose "not listed" card answers 200 + noindex. A market that exists is
//     never a 404.
// A segment no table could hold (empty, or longer than any listing) needs no
// venue to refuse.

import { chartPairFor, chartSymbolByName, normalizeChartSymbol, resolveChartPair } from '@/lib/charts'
import { hlPerpUniverseFresh } from '@/lib/hl-universe'
import { symbolStanding } from '@/lib/markets'

/** The request header proxy.ts sets for app/global-not-found.tsx: the symbol, or `*` (an asset address whose symbol is not shown). */
export const UNLISTED_HEADER = 'x-pantessa-unlisted'
/** Where proxy.ts rewrites an unlisted symbol: an address no route matches, so Next renders app/global-not-found.tsx with a 404. */
export const UNLISTED_REWRITE_PATH = '/__unlisted-symbol'

/** A symbol safe to print and to put in a title: A–Z and 0–9, at most twelve (no listing is longer). */
export function showableSymbol(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim()
  return /^[A-Z0-9]{1,12}$/.test(s) ? s : null
}

/**
 * Null when the address may be a market (render the page). Otherwise the 404
 * verdict, with the symbol to print or null when it should not be shown.
 */
export async function unlistedSymbol(segment: string): Promise<{ symbol: string | null } | null> {
  let raw = segment
  try {
    raw = decodeURIComponent(segment)
  } catch {
    /* spelled as it came */
  }
  const norm = normalizeChartSymbol(raw)
  if (!norm || norm.length > 12) return { symbol: null }
  const pair = await resolveChartPair(norm)
  if (pair || chartSymbolByName(norm) || symbolStanding(norm) !== 'unknown') return null
  if (!(hlPerpUniverseFresh('main') && hlPerpUniverseFresh('xyz'))) return null
  return { symbol: showableSymbol(norm) }
}

/**
 * What app/global-not-found.tsx prints for the header it was handed: a symbol, `*`
 * (an asset address, symbol not shown), or null (not an asset address: the
 * site's own 404). The header is a request header, so anyone can send it to
 * any unmatched address: a symbol any table here knows is never printed as
 * "not listed" (sync tables only; it costs no read).
 */
export function unlistedFromHeader(value: string | null): { symbol: string | null } | null {
  if (value == null) return null
  const sym = showableSymbol(value)
  if (!sym) return { symbol: null }
  if (chartPairFor(sym) || chartSymbolByName(sym) || symbolStanding(sym) !== 'unknown') return { symbol: null }
  return { symbol: sym }
}
