import { unstable_cache } from 'next/cache'
import { readPlotted } from '@/app/x/_lib/plotted'
import type { Metadata } from 'next'
import { permanentRedirect, redirect } from 'next/navigation'
import { CHART_TFS, HL_PERPS_HANDOFF_GLOBAL, chartPairFor, chartUnitOf, chartSymbolByName, isLiveOnlyHlPair, isLookOnlyPair, liveHlPerpNames, normalizeChartSymbol, perpTwinOf, resolveChartPair, warmHlPerps, type ChartTf } from '@/lib/charts'
import { lookOnlyNear } from '@/lib/macro'
import { parseMarketTab, parseVsParam } from '@/lib/markets'
import { normalizeHandle, normalizeSide } from '@/lib/called-it/spec'
import { readRecord, parsePins } from '@/lib/called-it/record'
import { CALL_PARAM, leadCallOf, parseCallParam } from '@/lib/called-it/gtm'
import { PLOT_META_BUDGET_MS, PLOT_META_HOLD_S, plotCanonicalPath, plotMeta, type PlotMeta } from '@/lib/called-it/plot-meta'
import { absoluteUrl } from '@/lib/site-url'
import { symbolPageSeo } from '@/lib/markets-seo'
import { assetFacts, assetJsonLd, relatedMarkets } from '@/lib/asset-seo'
import { readAssetLive } from '@/lib/asset-seo-live'
import { canonicalAssetSegment } from '@/lib/asset-seo-path'
import AssetAbout from '@/components/markets/seo/AssetAbout'
import { depthPlanFor, parseDepthSettings } from '@/lib/depth'
import { depthCardMeta, depthOgPath } from '@/lib/depth-share'
import Footer from '@/components/Footer'
import SymbolPage from '@/components/markets/shell/SymbolPage'
import { readTradability } from '@/lib/tradability-store'
import MarketsShell from '@/components/markets/shell/MarketsShell'
import HlPerpsPrime from '@/components/markets/shell/HlPerpsPrime'

// /t/<symbol> — THE symbol page (Markets, 2026-09-11; the cockpit, 2026-10-13):
// the one-line header strip, the tab strip (Overview · Chart · News · Chat ·
// Community · Technicals · Trade) right under it, the live chart on Overview
// and Chart, and the right column (order ticket · watchlist). The
// chart engine sits behind
// components/markets/chart/ChartMount. Symbols without a candle source
// still get an honest page — the token can be tradable in chat without
// being chartable yet (stables, feedless listings).
//
// SEO (MARKETS/MSG): every chartable symbol is a front door. Title,
// description, canonical (aliases collapse — /t/weth canonicalizes to
// /t/ETH), the Dataset + breadcrumb JSON-LD and the per-symbol OG card all
// read lib/markets-seo, so a symbol is indexed iff chartPairFor accepts it.
//
// Squad seo (2026-11-30): the market's facts as server text under the tab's
// body (components/markets/seo/AssetAbout: what it is, where it trades, the
// feed, the fee, a short Q&A, 8–12 links to other asset pages), the last
// price in the first HTML (read with a short clock, left out when the feed
// is slow), and one address per page. The status codes that must be real
// are decided BEFORE this file runs, because it renders under loading.tsx
// and a redirect or a notFound() thrown here reaches the browser as a 200:
// `/t/btc` → 308 `/t/BTC` in proxy.ts, an unknown symbol → 404 in layout.tsx.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ symbol: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }

const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? '') : (v ?? ''))

/**
 * `?x=<handle>[&side=][&pins=][&call=]`: the Called it card this link unfurls as (lib/called-it/plot-meta), or
 * null for the plain symbol card. Reads the record the way the record page does (lib/called-it/record
 * readRecord: a look, never a scan, nothing spent). A call is read on the WHOLE record. Never throws.
 */
async function readPlottedCard(symbol: string, handle: string, side: ReturnType<typeof normalizeSide>, pinsRaw: string, callId: string | null, unit: ReturnType<typeof chartUnitOf>): Promise<PlotMeta | null> {
  try {
    if (callId) {
      const whole = await readRecord({ handle, symbol, side: '', pins: '' })
      const call = whole.body.status === 'ready' ? leadCallOf(whole.body.record, callId) : null
      if (call && whole.body.status === 'ready') return plotMeta({ symbol, handle, side: 'all', pins: [], record: whole.body.record, call, unit })
    }
    const answer = await readRecord({ handle, symbol, side, pins: pinsRaw })
    if (answer.body.status !== 'ready') return null
    return plotMeta({ symbol, handle, side, pins: parsePins(pinsRaw), record: answer.body.record, call: null, unit })
  } catch {
    return null
  }
}

/**
 * The plotted card for this address, within PLOT_META_BUDGET_MS, or null (the plain symbol card).
 *
 * The record read takes 2 to 4.5 seconds on a cold server (its daily candles reach back a year or more). Under
 * the first budget (2.5s) the same link unfurled as the Called it card on one crawl and as the plain BTC card on
 * the next (prod, 2026-12-09). So: the budget is long (a crawler waits for the head; a browser's head streams and
 * holds nothing back), and a card that was read is HELD for PLOT_META_HOLD_S, so the next crawl answers at once
 * and a held card past its time is served while a fresh one is read behind it.
 *
 * Only a card is trusted from the hold. A held "no card" is read again live: a handle scanned a minute ago must
 * unfurl as its card on the first share, not after the hold runs out. `live` is the read the hold itself started
 * in this request (a miss, or the refresh behind a stale entry), so "no card" never costs two reads.
 */
async function plottedCard(symbol: string, sp: Record<string, string | string[] | undefined>, unit: ReturnType<typeof chartUnitOf>): Promise<PlotMeta | null> {
  const handle = normalizeHandle(one(sp.x))
  if (!handle) return null
  const side = normalizeSide(one(sp.side))
  const pinsRaw = one(sp.pins).slice(0, 400)
  const callId = parseCallParam(sp[CALL_PARAM])
  const read = () => readPlottedCard(symbol, handle, side, pinsRaw, callId, unit)
  const work = (async (): Promise<PlotMeta | null> => {
    let live: Promise<PlotMeta | null> | null = null
    const held = await unstable_cache(async () => ({ card: await (live = read()) }), ['plotted-card-v1', symbol, handle, side, pinsRaw, callId ?? '', unit], { revalidate: PLOT_META_HOLD_S })().catch(() => null)
    if (held?.card) return held.card
    return live ?? read()
  })().catch(() => null)
  return Promise.race([work, new Promise<null>((r) => setTimeout(() => r(null), PLOT_META_BUDGET_MS))])
}

export async function generateMetadata({ params, searchParams }: Params): Promise<Metadata> {
  const { symbol } = await params
  const sp = await searchParams
  // Warm the live perp table first (a miss on a cold process → one universe
  // read), so a perp the venue lists is titled and indexed as a chart.
  await resolveChartPair(symbol)
  const seo = symbolPageSeo(symbol)
  // A Depth link (`?view=depth`, the chart's Share from the Depth view) names
  // its own card: the book as X reads it (app/api/og/depth). Setting `images`
  // here outranks the folder's opengraph-image file; every other link keeps
  // the candle card (the key is left off, so the file wins).
  const depth = typeof sp.view === 'string' && sp.view === 'depth' && seo.pair && depthPlanFor(seo.pair, false).main ? seo.pair : null
  if (depth) {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(sp)) if (typeof v === 'string') q.set(k, v)
    const settings = parseDepthSettings(q.toString())
    const card = depthCardMeta(depth.symbol, settings, depth.source === 'coinbase')
    const image = { url: depthOgPath(depth.symbol, settings, Date.now()), width: 1200, height: 630, alt: card.alt }
    return {
      title: seo.title,
      description: seo.description,
      alternates: { canonical: seo.canonical },
      openGraph: { title: card.title, description: card.description, url: seo.canonical, type: 'website', images: [image] },
      twitter: { card: 'summary_large_image', title: card.title, description: card.description, images: [image] },
    }
  }
  // A plotted X account (`?x=`, Called it): the link unfurls as that record's card, or as the one call it names,
  // like the record page does (lib/called-it/plot-meta). The page's title and description stay the symbol page's.
  // Its canonical is the RECORD page (2026-12-15, plotCanonicalPath has why): the bare symbol page as canonical made
  // a preview service that resolves it draw the plain symbol card. An unknown or unscanned handle keeps the plain
  // card and the symbol page's canonical below.
  const plotted = seo.pair ? await plottedCard(seo.pair.symbol, sp, chartUnitOf(seo.pair)) : null
  const plottedHandle = plotted ? normalizeHandle(one(sp.x)) : null
  if (plotted && plottedHandle && seo.pair) {
    const image = plotted.image
    return {
      title: seo.title,
      description: seo.description,
      alternates: { canonical: absoluteUrl(plotCanonicalPath(plotted.kind, seo.pair.symbol, plottedHandle, normalizeSide(one(sp.side)))) },
      openGraph: { title: plotted.title, description: plotted.description, url: absoluteUrl(plotted.path), siteName: 'Pantessa', type: 'article', images: [image] },
      twitter: { card: 'summary_large_image', title: plotted.title, description: plotted.description, images: [{ url: image.url, alt: image.alt, width: image.width, height: image.height, type: image.type }] },
    }
  }
  return {
    title: seo.title,
    description: seo.description,
    alternates: { canonical: seo.canonical },
    // Chartless symbols are honest pages, not index fodder.
    robots: seo.pair ? undefined : { index: false, follow: true },
    openGraph: { title: seo.title, description: seo.description, url: seo.canonical, type: 'website' },
    twitter: { card: 'summary_large_image', title: seo.title, description: seo.description },
  }
}

/** How many X accounts are scanned on this market, for the strip under the chart: it only picks the height
 *  the strip holds while its own read is on the way (never drawn as a number). Held five minutes, given 400ms,
 *  and undefined when the list is slow or down: the strip then holds one line, as before. */
const scannedCount = unstable_cache(async (symbol: string) => (await readPlotted({ symbol, limit: 6 })).rows.length, ['asset-scanned-count-v1'], { revalidate: 300 })
function scannedExpectFor(symbol: string): Promise<number | undefined> {
  return Promise.race([scannedCount(symbol).catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), 400))])
}

export default async function TokenPage({ params, searchParams }: Params) {
  const { symbol } = await params
  const sp = await searchParams
  const norm = normalizeChartSymbol(symbol)
  // /t/apple, /t/bitcoin, /t/tesla — a name typed or shared where the
  // ticker goes. The chart module knows these names (speech says "apple");
  // the page used to say "APPLE is not listed" anyway (pre-gtm 2026-10-06).
  // Redirect onto the ticker's page, query kept, so the shared URL lands.
  // The live perp table warms on a miss (lib/charts resolveChartPair): /t/ZK
  // charts on a cold process, and only a symbol the venue does not list
  // falls through to the name redirect + the honest chartless page.
  const pair = await resolveChartPair(norm)
  if (!pair) {
    const named = chartSymbolByName(norm)
    if (named) {
      const q = new URLSearchParams()
      for (const [k, v] of Object.entries(sp)) if (typeof v === 'string') q.set(k, v)
      const qs = q.toString()
      redirect(`/t/${named}${qs ? `?${qs}` : ''}`)
    }
  }
  // One spelling per address: `/t/btc` is `/t/BTC` (proxy.ts answers the 308
  // before this renders; this is the same rule for a deployment without it,
  // where it reaches the browser as a client redirect). Spelling only: an
  // alias keeps its canonical tag, as before.
  const spelled = canonicalAssetSegment(symbol)
  if (spelled) {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(sp)) if (typeof v === 'string') q.set(k, v)
    const qs = q.toString()
    permanentRedirect(`/t/${spelled}${qs ? `?${qs}` : ''}`)
  }
  const seo = symbolPageSeo(norm)
  // ?tab= and ?tf= are deep links (every gauge is a link target): the server
  // renders the addressed tab so the HTML matches the URL — the client then
  // owns the switch (replaceState, the #705 idiom). Unknown values → default.
  const tabRaw = typeof sp.tab === 'string' ? sp.tab : ''
  const initialTab = parseMarketTab(tabRaw ? `?tab=${encodeURIComponent(tabRaw)}` : '')
  // ?tf=1s was the print frame until it widened to 10s (2026-10-15); a shared
  // 1s link still opens on it.
  const tfRaw = typeof sp.tf === 'string' ? (sp.tf === '1s' ? '10s' : sp.tf) : ''
  const initialTf = CHART_TFS.some((t) => t.key === tfRaw) ? (tfRaw as ChartTf) : undefined
  // ?vs=<symbol> — compare mode (MK2): the server renders the pill so the
  // HTML matches the URL; the client mirrors changes back (replaceState).
  const vsRaw = typeof sp.vs === 'string' ? sp.vs : ''
  const initialVs = vsRaw ? parseVsParam(`?vs=${encodeURIComponent(vsRaw)}`, norm) : null
  // ?x=<handle> — a plotted X handle (Called it). The server says so, so a
  // phone's header is the compact one on the first paint (the handle's band
  // and the chart are what that visitor came for); the client store takes over.
  const initialHandle = normalizeHandle(typeof sp.x === 'string' ? sp.x : null)
  const initialPlotted = initialHandle !== null
  // Which sides a venue can fill, read server-side so the header's act strip
  // is right on the FIRST paint: a Buy chip that renders and then vanishes is
  // worse than one that was never offered (lib/tradability-store; fail-soft
  // to {}, which offers everything).
  // The last price as TEXT in the first HTML (lib/asset-seo-live): read beside
  // the venue verdicts, on a short clock, null when the feed is slow or down
  // (the page then prints no number, never an old one).
  // A LOOK-ONLY index names its closest listed neighbours and offers their
  // sentence (components/markets/shell/LookOnlyCard): US10Y → SHY and TLT,
  // DXY → EUR and JPY. TLT, EUR and JPY are perps on Hyperliquid's xyz dex,
  // known only to the venue's LIVE table. A warm server drew "Long 2x of TLT"
  // and a cold browser did not: React #418 on /t/US10Y and /t/DXY on every
  // load after anything had warmed the server (squad seo fix2, 2026-12-01).
  // So such a page warms the table (one read per ten minutes per process,
  // never thrown) and hands it down below, exactly like a stock's perp twin.
  const nearLive = isLookOnlyPair(pair) && lookOnlyNear(pair!.symbol).some((n) => !chartPairFor(n.symbol))
  const [tradable, live, , scannedExpect] = await Promise.all([readTradability(), readAssetLive(pair), nearLive ? warmHlPerps() : null, pair ? scannedExpectFor(pair.symbol) : undefined])
  // A perp only the live table knows (ZK, AZTEC, an xyz market…): the
  // browser's table is cold until a universe lands, and every client reader
  // calls the SYNC chartPairFor — the root-level ask-door pill before this
  // page even renders. Hand the listing down twice: an inline script the
  // browser runs at parse time (before hydration — lib/charts takes it on
  // its first lookup), and HlPerpsPrime for a soft navigation, which runs no
  // inline script but renders the wrapper before every child.
  // A STOCK whose perp the venue lists (`/t/ANT` beside `/t/ANTPERP`, lib/charts
  // "The perp twin") needs the table for the same reason: its header links to
  // the twin, and a link a warm server draws and a cold browser does not is a
  // hydration error. A stock resolves without the venue, so warm the table
  // here (one read per ten minutes per process, never thrown).
  if (pair?.source === 'robinhood') await warmHlPerps()
  const nearLiveOnly = isLookOnlyPair(pair) && lookOnlyNear(pair!.symbol).some((n) => isLiveOnlyHlPair(chartPairFor(n.symbol)))
  const hlPerps = isLiveOnlyHlPair(pair) || (pair?.source === 'robinhood' && perpTwinOf(pair.symbol)) || nearLiveOnly ? liveHlPerpNames() : null
  // The inline script for a live-only perp is the layout's (it must be in the
  // shell, before anything here awaits a feed: review M1); this page writes it
  // only for a stock's perp twin, which is read inside this page's boundary.
  const handoff = hlPerps && !isLiveOnlyHlPair(pair) ? `window.${HL_PERPS_HANDOFF_GLOBAL}=${JSON.stringify(hlPerps).replace(/</g, '\\u003c')}` : null
  // The /markets frame (no .x-main) inside the markets shell (the app spine
  // on the left, no brochure nav): SymbolPage's <main class="sym"> and the
  // side column (ask + account strip over the watchlist rail) are its two
  // columns, and the footer sits under the page in the left column, so the
  // rail stays docked through the last footer line.
  // The facts under the cockpit, built once: the block prints them and the
  // JSON-LD's Q&A is the same list, so the two cannot differ. A stock's perp
  // twin is read here, on the server, where the venue's table is warm (the
  // block is server-rendered and never re-run in the browser).
  const now = new Date()
  const perpTwin = pair?.source === 'robinhood' ? perpTwinOf(pair.symbol) : null
  const facts = pair ? assetFacts(pair, { perpTwin, now }) : null
  const related = pair ? relatedMarkets(pair, { perpTwin }) : []
  // When the page's numbers were read (a stock page no longer states the market's hours against a clock: review S2).
  const modifiedAt = live?.at ?? null
  const jsonLd = assetJsonLd(seo, facts, { modifiedAt })
  // The header's seed: only a number from the pair's own feed (a stock's fallback feed states a regular-session price, which is not the extended-hours tape's).
  // Stamped with the time the server READ it (reads are held for minutes), so the header's own freshness rule can drop an old one.
  const seed = pair && live && live.feed === pair.source ? { last: live.last, at: live.readAt } : null
  const below = pair && facts ? <AssetAbout pair={pair} seo={seo} live={live} perpTwin={perpTwin} now={now} facts={facts} related={related} /> : null
  return (
    <>
      {handoff && <script dangerouslySetInnerHTML={{ __html: handoff }} />}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <HlPerpsPrime hlPerps={hlPerps}>
        <MarketsShell sym>
          <SymbolPage symbol={norm} initialTab={initialTab} initialTf={initialTf} initialVs={initialVs} initialPlotted={initialPlotted} initialHandle={initialHandle} tradable={tradable} below={below} seed={seed} scannedExpect={scannedExpect} />
          <div className="mkt-frame__foot">
            <Footer />
          </div>
        </MarketsShell>
      </HlPerpsPrime>
    </>
  )
}
