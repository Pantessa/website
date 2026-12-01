import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { NextConfig } from 'next'
import { HTML_LIMITED_BOT_UA_RE_STRING } from 'next/dist/shared/lib/router/utils/is-bot'
import { autoSellStamp } from './lib/autopilot-live'
import { htmlLimitedBotsWithGooglebot, noindexHeaders } from './lib/noindex-routes'

// TradingView's Advanced Charts is licensed and never committed here:
// scripts/tv-library.mjs copies it into public/charting_library/ before the
// build, when the build can get it. The version found there is stamped into
// the bundle (lib/tv/config reads it); no files, an empty stamp, and every
// chart is the built-in one.
function tvLibraryVersion(): string {
  try {
    const dir = join(process.cwd(), 'public', 'charting_library')
    if (!existsSync(join(dir, 'charting_library.standalone.js'))) return ''
    const desc = String(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).description ?? '')
    return /v(\d+\.\d+(?:\.\d+)?)/.exec(desc)?.[1] ?? ''
  } catch {
    return ''
  }
}

const nextConfig: NextConfig = {
  // NEXT_PUBLIC_SPOT_AUTOSELL: is a spot stop / DCA autopilot armable here?
  // Same condition the builders check (lib/autopilot-live).
  env: { NEXT_PUBLIC_TV_LIBRARY: tvLibraryVersion(), NEXT_PUBLIC_SPOT_AUTOSELL: autoSellStamp(process.env) },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '**' },
    ],
  },
  // Renamed from experimental.serverComponentsExternalPackages in Next 15+.
  serverExternalPackages: ['@prisma/client', 'prisma'],
  // Crawlers get every metadata tag in the <head> (squad seo fix2). Next 16
  // streams metadata to user agents outside this list: on a slow page the
  // canonical and the robots tag reached the <body>. Googlebot runs
  // JavaScript and Next leaves it off the default list on purpose; a tag in
  // the <head> on the first byte is what we want it to read anyway. This
  // REPLACES the default list, so the default is kept and Googlebot added
  // (lib/noindex-routes). Cost: a crawler waits for generateMetadata.
  htmlLimitedBots: htmlLimitedBotsWithGooglebot(HTML_LIMITED_BOT_UA_RE_STRING),
  // app/global-not-found.tsx renders the 404 for an address no route matches
  // (squad seo fix2): the site's own 404, and "We don't list <SYM>" for an
  // asset address proxy.ts rewrites there. Documented in Next 16.2's
  // not-found.md, still behind this flag.
  experimental: { globalNotFound: true },
  // /developers folded into /docs (the grand entry). Permanent redirect keeps
  // any inbound/external links alive.
  async redirects() {
    return [
      { source: '/developers', destination: '/docs', permanent: true },
      // /leaderboard used to 308 to /benchmarks (the x402-era MCP leaderboard
      // renamed). Since 2026-10-15 /leaderboard is a page of its own — the
      // public money-moved board — and the redirect is gone; /benchmarks is
      // reachable by its own name.
      // The links studio moved INTO the app (2026-09-03, Nate): the chat
      // surface's LINKS tab IS the link center — mint, funnel, earnings, and
      // the creator page in the place the work already happens. Minting used
      // to exist on both surfaces and the dashboard one won every CTA by
      // default. Links already posted to the world keep working, and Next
      // carries the query string (the ?ask= / ?mcps= mint handoff) through a
      // redirect automatically. It lives HERE, not as a page calling
      // redirect(): /dashboard/links sits under a CLIENT layout that renders
      // nothing until the wallet gate settles, so a server redirect() in that
      // slot never reaches the browser — verified, it 200s.
      { source: '/dashboard/links', destination: '/chat?tab=links', permanent: false },
      // The Approvals page went with the expense account (retired 2026-10-30):
      // every "approve the agent on your dashboard" link still out there — old
      // chats, emails, the Claude Code prompt — lands on the Overview instead
      // of a 404.
      { source: '/dashboard/approvals', destination: '/dashboard', permanent: false },
      // THE FRONT DOOR (squad front-door, 2026-10-06) 308'd /markets to `/`;
      // since 2026-11-19 /markets is the signed-in home again (app/markets/page).
      // …and its social card went with it: the board that was
      // /markets/opengraph-image is the root card now, so a client that
      // cached the old image URL still gets a picture.
      { source: '/markets/:card(opengraph-image|twitter-image)', destination: '/:card', permanent: true },
      // THE DECK left `/` on 2026-11-09 (THE READ leads the splash now), and its
      // channels were addresses people could share: `/?view=front&t=ZK,OP`.
      // Each is /live's own URL in the same words, so a deck link already in
      // the world opens the view it names (Next carries the query through).
      // Temporary on purpose: `/` may speak `?view=` again one day.
      { source: '/', has: [{ type: 'query', key: 'view', value: '(?:tape|front|siege|map|flyover)' }], destination: '/live', permanent: false },
      // Retired docs pages (squad docs-clean, 2026-11-24). Recurring buys are
      // not offered, spend caps were retired (2026-10-30) and the venue table
      // lives on /docs/venues: each old address lands on the page that now
      // holds what was still true.
      { source: '/docs/dca', destination: '/docs/markets', permanent: true },
      { source: '/docs/spend-policy', destination: '/docs/trust', permanent: true },
      { source: '/docs/transactions', destination: '/docs/venues', permanent: true },
    ]
  },
  // Design system lives as static files in public/design-system/. Next doesn't
  // auto-resolve a directory index, so serve the overview at the clean URL.
  async rewrites() {
    return [{ source: '/design-system', destination: '/design-system/index.html' }]
  },
  // /embed is the embeddable chat — third-party sites iframe it (embed
  // contract v1, see /docs/embed). frame-ancestors * allows any parent for
  // THIS path only. The one exception the other way is /app/*: the iPhone
  // connect and pair pages mint device codes on a press, so nobody may frame
  // them.
  async headers() {
    return [
      {
        source: '/embed',
        headers: [{ key: 'Content-Security-Policy', value: 'frame-ancestors *' }],
      },
      {
        source: '/app/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      // The dashboard holds account settings and the sign-in methods block
      // (adding one opens the wallet to it): nobody may frame it either.
      {
        source: '/dashboard/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      // The chart library's bundles are content-hashed files: cache them hard.
      // (Its entry script is requested with ?v=<version>, lib/tv/loader.)
      {
        source: '/charting_library/bundles/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      // Private and state-only routes: `X-Robots-Tag: noindex` on the response
      // itself (lib/noindex-routes). Their meta tags say the same; a header
      // cannot be streamed into the <body>.
      ...noindexHeaders(),
    ]
  },
}

export default nextConfig
