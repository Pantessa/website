// The private and state-only routes, as `X-Robots-Tag` response headers
// (squad seo fix2, 2026-12-01). next.config.ts `headers()` sends them; the
// pins (scripts/seo-meta-pins.ts, scripts/seo-crawl-pins.ts) read this list.
//
// Each route already says `noindex` in its own metadata (lib/page-meta, lane
// meta). The tag alone was not enough: Next 16 STREAMS metadata to any user
// agent outside `htmlLimitedBots`, so on a page whose generateMetadata waits
// on the database (/inbox/<addr>) the robots tag reached the <body> on about
// one Googlebot fetch in three. A response header is decided before the
// first byte and cannot land in the wrong place. The meta tags stay.
//
// The value matches the route's own meta: `noindex, follow` where the page
// says follow, `noindex, nofollow` on the hand-off pages that say nofollow
// (a header that said `follow` there would contradict the tag).
//
// Only route-level private surfaces belong here. A page that is noindex for
// SOME rows (a creator's /i link, an unpublished post, a thin /x record)
// keeps its per-row meta: a path pattern cannot tell those rows apart.
// Never add a pattern that can match a URL the sitemap lists
// (lib/seo-urls); the crawl pins fail if any listed URL carries this header.

export interface NoindexRoute {
  /** A next.config `headers()` source. `/x/:path*` also matches `/x` itself. */
  source: string
  value: 'noindex, follow' | 'noindex, nofollow'
}

export const NOINDEX_ROUTES: readonly NoindexRoute[] = [
  { source: '/chat/:path*', value: 'noindex, follow' },
  { source: '/dashboard/:path*', value: 'noindex, follow' },
  { source: '/wallet', value: 'noindex, follow' },
  { source: '/inbox/:path*', value: 'noindex, follow' },
  { source: '/w/:path*', value: 'noindex, follow' },
  { source: '/servers/add', value: 'noindex, follow' },
  { source: '/dev-workspace', value: 'noindex, follow' },
  { source: '/incidents/:path*', value: 'noindex, follow' },
  { source: '/sign', value: 'noindex, nofollow' },
  { source: '/tg', value: 'noindex, nofollow' },
  { source: '/embed/:path*', value: 'noindex, nofollow' },
  { source: '/app/:path*', value: 'noindex, nofollow' },
]

/** The same list as next.config `headers()` entries. */
export function noindexHeaders(): { source: string; headers: { key: string; value: string }[] }[] {
  return NOINDEX_ROUTES.map((r) => ({ source: r.source, headers: [{ key: 'X-Robots-Tag', value: r.value }] }))
}

/**
 * Googlebot as an HTML-limited bot (blocking metadata, so every tag is in the
 * <head>), on top of Next's own list. Next 16.2 treats Googlebot as a bot that
 * runs JavaScript and streams metadata to it; setting `htmlLimitedBots`
 * REPLACES the default list, so the default is kept and Googlebot added.
 * (Bingbot is already in the default list.)
 */
export function htmlLimitedBotsWithGooglebot(defaultSource: string): RegExp {
  return new RegExp(`${defaultSource}|Googlebot`, 'i')
}
