// ─────────────────────────────────────────────────────────────────────────
//  THE INDEXABLE SET. One list of every URL Pantessa asks a search engine to
//  index; app/sitemap.ts serves it, scripts/indexnow-submit.ts submits it,
//  and the SEO audit and the harness read it. A URL belongs here only when it
//  answers 200 to a signed-out crawler, names ITSELF as canonical and carries
//  no noindex (scripts/seo-crawl-pins.ts fetches every one from a local
//  `next start` and checks exactly that). A redirect, a 404 or a noindex page
//  is never listed.
//
//  lastModified: given only where the site KNOWS when the content changed
//  (a row's own updatedAt). Every other page leaves it out on purpose: the
//  boards and the /t/<SYM> charts change every minute (stamping "now" would
//  tell a crawler every page changed on every fetch, and it learns to ignore
//  the field), and a brochure or docs page has no date the build can read
//  (Vercel builds carry no git history). An absent lastmod is honest; a
//  guessed one teaches the crawler to discount the real ones beside it.
//
//  The perps /perps lists (2026-12-19): the stock perps (/t/SPCXPERP), the
//  index, commodity and currency perps (/t/NATGAS) and the board perps are
//  listed too, once Hyperliquid's listing table has been read. They are the
//  pages answer engines were already sending people to. A cold or failed
//  read leaves them out for that render and keeps the static set.
//
//  Left out on purpose:
//   · /x/<handle>/<SYMBOL> call records: a page about a third party, reached
//     by its own link (decided 2026-11-11).
//   · creator ASKS (/i/<slug> a creator minted): theirs to share; noindex.
// ─────────────────────────────────────────────────────────────────────────

import type { MetadataRoute } from 'next'
import prisma from '@/lib/db'
import { readyPages } from '@/lib/docs'
import { HOUSE_LINKS } from '@/lib/house-links'
import { publicCreatorHandles } from '@/lib/links-board'
import { chartableSymbols, warmHlPerps } from '@/lib/charts'
import { perpHubRows } from '@/lib/hub-seo'
import { ROBINHOOD_COIN_PERPS } from '@/lib/robinhood-tickers'
import { SITE_URL as SITE } from '@/lib/site-url'
import { STORE_START_PATH } from '@/lib/checkout/start-path'
import { stockSourcesOn } from '@/lib/checkout/spec'

/** /docs/checkout/stocks (app/docs/checkout/stocks/words.ts STOCKS_GUIDE.path; a pin holds the two together). */
const STOCKS_GUIDE_PATH = '/docs/checkout/stocks'

type Freq = NonNullable<MetadataRoute.Sitemap[number]['changeFrequency']>

/** A public watchlist is indexed only when it holds at least this many
 *  symbols: an empty or two-row list is a thin page, and the harness's
 *  organic-path fixtures are two rows. */
const LIST_MIN_SYMBOLS = 3
/** At most this many public watchlists ride, newest edit first. */
const LIST_LIMIT = 200
/** A person's watchlist is theirs to share (the same rule creator links
 *  follow). It stays out of the sitemap until the owner of the site says
 *  otherwise; the fences below are ready for that day. Not exported: the
 *  module's one export is indexableUrls (scripts/seo-crawl-pins.ts pins both). */
const LISTS_IN_SITEMAP: boolean = false
/** How long the sitemap waits for Hyperliquid's listing table (the hubs wait
 *  2.5 s for a page; the sitemap re-renders hourly, so it can wait longer). */
const PERP_WARM_CAP_MS = 6000

/**
 * Every URL the site asks a crawler to index, absolute, in sitemap shape.
 * Static entries first (they never fail); the DB-backed rows after, fail
 * soft: a database outage drops them and keeps the static set (a sitemap
 * that 500s loses everything).
 */
export async function indexableUrls(): Promise<MetadataRoute.Sitemap> {
  const page = (path: string, changeFrequency: Freq, priority: number) => ({
    url: path === '/' ? SITE : `${SITE}${path}`,
    changeFrequency,
    priority,
  })
  const entries: MetadataRoute.Sitemap = [
    // The front door: `/` is the stranger's markets index, /story the
    // brochure behind it, /markets the same index without the hero (the
    // signed-in home, public to read since 2026-11-19).
    page('/', 'hourly', 1),
    page('/story', 'weekly', 0.8),
    page('/markets', 'hourly', 0.7),
    // The two list pages (squad seo): every stock token and every perp
    // Pantessa charts, each row a link to its /t page.
    page('/stocks', 'daily', 0.8),
    page('/perps', 'daily', 0.8),
    page('/compare', 'monthly', 0.7),
    page('/links', 'daily', 0.9),
    page('/links/embed', 'monthly', 0.7),
    page('/pricing', 'monthly', 0.8),
    // Pantessa Checkout's front door (the reference is /docs/checkout).
    page('/checkout', 'weekly', 0.9),
    // Where opening a store begins (lib/checkout/start-path).
    page(STORE_START_PATH, 'weekly', 0.8),
    // The agent desk's front door: connect an agent, and the log of what agents signed.
    page('/desk', 'weekly', 0.8),
    page('/agents', 'daily', 0.7),
    page('/roster', 'weekly', 0.6),
    page('/mosaic', 'daily', 0.6),
    page('/rebrand', 'yearly', 0.4),
    page('/servers', 'weekly', 0.8),
    page('/benchmarks', 'daily', 0.5),
    page('/tools', 'daily', 0.5),
    page('/activity', 'daily', 0.7),
    // The public progress pages: the leaderboard is a share target.
    page('/leaderboard', 'hourly', 0.8),
    page('/analytics', 'hourly', 0.7),
    // Chart ideas, videos and trades with proof, public to read.
    page('/community', 'hourly', 0.8),
    // Called it: the door to plot an X handle's calls. A record's own page
    // (/x/<handle>/<SYMBOL>) is not listed (see the header).
    page('/x', 'hourly', 0.8),
    page('/x/leaderboard', 'hourly', 0.7),
    // Docs come from the registry: a page flips `ready` and it is indexed.
    ...readyPages().map((p) => page(p.slug ? `/docs/${p.slug}` : '/docs', 'monthly', p.slug === '' ? 0.9 : 0.8)),
    // The tokenized-stocks guide under Take a payment: listed only while this server offers them. Switched off, the
    // page is one screen that says so and asks not to be indexed.
    ...(stockSourcesOn() ? [page(STOCKS_GUIDE_PATH, 'monthly', 0.8)] : []),
    page('/blog', 'weekly', 0.8),
    // Every symbol chartPairFor accepts and NO other (the gate the OG route
    // and the page title read): a feedless listing (CASHCAT, SATS), a stable
    // or an alias (WETH) never reaches a crawler as its own page. The
    // uppercase spelling is the canonical one.
    ...chartableSymbols().map((sym) => page(`/t/${sym}`, 'hourly', 0.7)),
  ]

  // Every perp /perps lists that the static set above does not already
  // carry. The hub's own rows, so the sitemap never names a perp page the
  // site does not link. Capped in time and fail soft, like the hub.
  try {
    let timer: ReturnType<typeof setTimeout> | undefined
    const cap = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), PERP_WARM_CAP_MS)
    })
    await Promise.race([warmHlPerps().catch(() => false), cap]).finally(() => timer && clearTimeout(timer))
    const listed = new Set(entries.map((e) => e.url))
    for (const row of perpHubRows()) {
      // A Robinhood Chain coin that charts as its perp (PONS, CASHCAT) stays
      // out, as lib/charts chartableSymbols decided: a thin market whose row
      // is taken out by hand should not be a page the sitemap promised.
      if (ROBINHOOD_COIN_PERPS.has(row.symbol)) continue
      const entry = page(`/t/${row.symbol}`, 'hourly', 0.7)
      if (listed.has(entry.url)) continue
      listed.add(entry.url)
      entries.push(entry)
    }
  } catch {
    /* the static set stands */
  }

  try {
    const [houseRows, handles, posts, callable, lists] = await Promise.all([
      // House links (creator-less seeds) that are still LIVE: a retired
      // house ask must not be handed to a crawler. Creator links are not
      // listed (see the header).
      prisma.intentLink.findMany({
        where: { id: { in: HOUSE_LINKS.map((h) => h.slug) }, creator: null, revoked: false },
        select: { id: true, expiresAt: true },
      }),
      // Creator pages: the SAME fenced set /links lists under "Creator
      // pages" (a handle rides only while its creator holds a live link
      // that is not our own harness or drill mint).
      publicCreatorHandles(),
      prisma.blogPost.findMany({ where: { published: true }, select: { slug: true, updatedAt: true } }),
      prisma.mcpServer.findMany({ where: { callable: true, reviewStatus: 'approved' }, select: { slug: true, updatedAt: true } }),
      // Public watchlists (/lists/<slug>): the page's own fence (public,
      // not a harness list, lib/watchlists-store publicWatchlistBySlug),
      // plus a floor on size so a thin list is never offered.
      prisma.watchlist.findMany({
        where: { isPublic: true, isInternal: false, slug: { not: null }, items: { some: {} } },
        select: { slug: true, updatedAt: true, _count: { select: { items: true } } },
        orderBy: { updatedAt: 'desc' },
        take: LIST_LIMIT * 2,
      }),
    ])
    const now = Date.now()
    for (const h of houseRows) {
      if (h.expiresAt && new Date(h.expiresAt).getTime() <= now) continue
      entries.push(page(`/i/${h.id}`, 'weekly', 0.8))
    }
    for (const h of handles) {
      entries.push({ ...page(`/l/${h.handle}`, 'weekly', 0.6), lastModified: h.brandUpdatedAt ?? h.createdAt })
    }
    for (const p of posts) {
      entries.push({ ...page(`/blog/${p.slug}`, 'monthly', 0.7), lastModified: p.updatedAt })
    }
    for (const s of callable) {
      entries.push({ ...page(`/servers/${s.slug}`, 'weekly', 0.6), lastModified: s.updatedAt })
    }
    for (const l of !LISTS_IN_SITEMAP ? [] : lists.filter((x) => x._count.items >= LIST_MIN_SYMBOLS).slice(0, LIST_LIMIT)) {
      entries.push({ ...page(`/lists/${l.slug}`, 'daily', 0.5), lastModified: l.updatedAt })
    }
  } catch {
    /* static entries beat a 500 */
  }
  return entries
}
