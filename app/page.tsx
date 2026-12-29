import type { Metadata } from 'next'
import { X_PROFILE_URL } from '@/lib/social'
import Footer from '@/components/Footer'
import RosterHome from '@/components/RosterHome'
import HomeSurface from '@/components/home/HomeSurface'
import MarketsShell from '@/components/markets/shell/MarketsShell'
import { SITE } from '@/lib/docs'
import { pageMeta } from '@/lib/page-meta'
import { HOME_DESCRIPTION } from '@/lib/markets-copy'
import { readTradability } from '@/lib/tradability-store'
import { readTrending } from '@/app/markets/trending'
import { readSnapshotForRender } from '@/lib/read-server'
import { readTourSnapshotForRender } from '@/lib/home-tour-server'
import { HOME_MODE_BOOTSTRAP } from '@/lib/home-mode'
import HlPerpsPrime from '@/components/markets/shell/HlPerpsPrime'
import { HL_PERPS_HANDOFF_GLOBAL, liveHlPerpNames } from '@/lib/charts'
import CalledShelf from '@/components/home/CalledShelf'
import { readCalledShelf } from '@/app/x/_lib/home-shelf'
import { HeroCalledSeed } from '@/components/home/HeroMosaic'
import { heroCalledFrom } from '@/lib/hero-mosaic'
import SuggestionsBoard from '@/components/home/SuggestionsBoard'
import { readSuggestions } from '@/lib/suggestions-server'
import SentHomeNotice from '@/components/SentHomeNotice'
import CheckoutFront from '@/components/home/front/CheckoutFront'
import { HOME_FRONT_META } from '@/components/home/front/copy-hero'
import { stockSourcesOn } from '@/lib/checkout/spec'
import { CHECKOUT_CARD } from '@/lib/og-defaults'
import { CHECKOUT_DESCRIPTION, CHECKOUT_DESCRIPTION_STOCKS, CHECKOUT_PATH, CHECKOUT_SERVICE_TYPE, CHECKOUT_SERVICE_TYPE_STOCKS } from '@/app/checkout/copy'

// `/` — THE FRONT DOOR IS THE APP (squad front-door, 2026-10-06, Nate: "the
// landing page falls a bit flat and our new live page feels more alive …
// skip the brochure side and put the user directly on the app right away …
// combine the live feed with the markets page as the splash page").
//
// The splash is the markets index in the app shell (the spine on the left,
// the watchlist rail on the right, the phone frame below lg) with THE READ
// on top of the main column (2026-11-09, components/home/TheRead + lib/read):
// the market as one sentence whose clauses are buttons, a macro line of nine
// tiles and the chart of the pick. The snapshot behind it is read HERE, so
// the headline is in the server HTML. Looking needs no wallet (lib/app-entry
// isPublicAppPath: `/` is a markets path); the wallet is asked for at the
// action (lib/use-connect-to-act). /markets redirects here (next.config);
// the brochure that used to be `/` is /story.
//
// Server component so it can export metadata + JSON-LD; the body is client
// (live quotes, the stream).

/** The market's own line, for the JSON-LD of the app this page also is. The page's `<title>`, its search snippet,
 *  its share card (lib/og-defaults CHECKOUT_CARD) and its card text are the Checkout front's (HOME_FRONT_META),
 *  since the front is what `/` opens on. */
const DESCRIPTION = HOME_DESCRIPTION

/** The Roster homepage tripwire (ROSTER-MEMO: flip when a stranger signs
 *  twice OR one real non-house hire lands) — one env change + redeploy.
 *  Exactly 'true' or the splash renders (pinned in test-api). */
const ROSTER_HOME = process.env.NEXT_PUBLIC_ROSTER_HOMEPAGE === 'true'

const ROSTER_TITLE = 'Pantessa — Your wallet gets a staff. You keep the only pen.'
const ROSTER_DESCRIPTION =
  'Hire AI agents into mandate slots — rebalance, DCA, protection, yield. They compete on public signed records and can only propose: every move lands in your inbox as a guarded, signable card. Non-custodial; firing is instant; there is nothing to withdraw.'

/** A function, so the title and the snippet follow the same stocks switch the front's own words follow
 *  (lib/checkout/spec stockSourcesOn): `/` names stocks as a way to pay only while this server lists them.
 *  The card is named here, for Open Graph and for X: without `images` this page would wear the site card
 *  (app/opengraph-image.tsx, the market's board), which every market page still inherits. */
export function generateMetadata(): Metadata {
  if (ROSTER_HOME) {
    return {
      title: ROSTER_TITLE,
      description: ROSTER_DESCRIPTION,
      alternates: { canonical: SITE },
      openGraph: { title: ROSTER_TITLE, description: ROSTER_DESCRIPTION, url: SITE, type: 'website' },
      twitter: { card: 'summary_large_image', title: ROSTER_TITLE, description: ROSTER_DESCRIPTION },
    }
  }
  const stocks = stockSourcesOn()
  return pageMeta({ path: '/', title: stocks ? HOME_FRONT_META.titleStocks : HOME_FRONT_META.title, description: stocks ? HOME_FRONT_META.descriptionStocks : HOME_FRONT_META.description, images: CHECKOUT_CARD })
}

/**
 * What `/` tells a search engine or a model about itself, in the order the page shows it: who runs the site, the
 * site, Checkout (what the page opens on), then the market under it. Stocks are named as a way to pay only while this
 * server lists them (lib/checkout/spec stockSourcesOn), the same switch the visible words follow. It states no price,
 * no rating and no count of anything.
 */
function homeJsonLd(stocks: boolean): string {
  const organization = { '@id': `${SITE}/#organization` }
  return JSON.stringify([
    // Who runs the site, and the accounts that are ours: how a search engine or
    // a model ties the name to the company (2026-12-19). `@pantessa` on X is
    // not ours, so the handle comes from lib/social and nowhere else.
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': `${SITE}/#organization`,
      name: 'Pantessa',
      legalName: 'Pantessa, Inc.',
      alternateName: 'Yeetful',
      url: SITE,
      email: 'hello@pantessa.com',
      sameAs: [X_PROFILE_URL, 'https://github.com/Pantessa', 'https://t.me/askpantessa', 'https://www.reddit.com/r/Pantessa', 'https://www.npmjs.com/package/pantessa'],
    },
    // The site, in the words its own snippet uses: Checkout first, the market under it.
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': `${SITE}/#website`,
      name: 'Pantessa',
      url: SITE,
      description: stocks ? HOME_FRONT_META.descriptionStocks : HOME_FRONT_META.description,
      publisher: organization,
    },
    // What the page leads with. /checkout carries the full description (how to add it, the questions).
    {
      '@context': 'https://schema.org',
      '@type': 'Service',
      '@id': `${SITE}${CHECKOUT_PATH}#service`,
      name: 'Pantessa Checkout',
      serviceType: stocks ? CHECKOUT_SERVICE_TYPE_STOCKS : CHECKOUT_SERVICE_TYPE,
      description: stocks ? CHECKOUT_DESCRIPTION_STOCKS : CHECKOUT_DESCRIPTION,
      url: `${SITE}${CHECKOUT_PATH}`,
      provider: organization,
    },
    // The live market under it, which this page also is.
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      '@id': `${SITE}/#market`,
      name: 'Pantessa Markets',
      applicationCategory: 'FinanceApplication',
      operatingSystem: 'Web',
      description: DESCRIPTION,
      url: SITE,
      provider: organization,
    },
  ]).replace(/</g, '\\u003c')
}

// ISR, not force-dynamic (QA's prod control, 2026-10-06): today's `/` is served
// from Vercel's edge cache (first byte 0.12–0.63s) while the same index at
// /markets rendered on every request (2.4–2.9s) — a front door must not wait
// two seconds for its first byte. The two server reads here are fail-soft and
// coarse ("Trending on Pantessa" is a 7-day window; the tradability verdicts
// refresh every 10 min), so a 60s edge copy is as fresh as a visitor can tell;
// everything live on the page (quotes, the pulse, the guide) is the browser's.
export const revalidate = 60

export default async function HomePage() {
  // Dark until the tripwire: the Roster front door renders ONLY on the flag.
  if (ROSTER_HOME) return <RosterHome />
  // Both reads are fail-soft and cached per server: the strip, and which
  // rows can actually be acted on (lib/tradability-store — an empty answer
  // offers everything).
  // …and the read's snapshot (lib/read-server readSnapshotForRender: through
  // the data cache so this page stays ISR, fail-soft per feed, capped in
  // time, never a throw — an empty one renders "Reading the markets" and the
  // browser fills it).
  // …and THE TOUR's snapshot (squad landing, 2026-11-10; lib/home-tour-server:
  // counts and fees from the registries, the live part through the data
  // cache — the same ISR rule as the read's).
  // …and the Called it shelf (2026-11-16, app/x/_lib/home-shelf): three
  // featured records, capped in time, never a throw; none → no shelf.
  // …and the suggestions (2026-11-17, lib/suggestions-server): open and closed
  // GitHub issues on the repo through the data cache, capped in time.
  const [trending, tradable, read, tour, called, suggestions] = await Promise.all([readTrending(), readTradability(), readSnapshotForRender(), readTourSnapshotForRender(), readCalledShelf(), readSuggestions()])
  // THE VENUE'S LIVE TABLE, HANDED DOWN (2026-11-10). The Macro board lists
  // Hyperliquid builder markets only the venue's live universe knows (SP500,
  // GOLD, SILVER, CL, NATGAS, EUR, JPY, TLT). A server that has read the
  // universe once resolves them and draws their Long / Short chips; a browser's
  // table is cold, so its first render drew none — React threw #418 on `/` and
  // re-rendered the whole page on the client (measured on prod and on a warm
  // local server: eight rows' chips in the HTML, none in the browser). The
  // symbol page already hands the names down (app/t/[symbol]/page.tsx); the
  // home now does the same: an inline script the browser runs at parse time,
  // and HlPerpsPrime for a soft navigation. Synchronous (the process's own
  // table; null on a cold server, where neither side draws the chips), so the
  // page stays static.
  const hlPerps = liveHlPerpNames()
  const stocks = stockSourcesOn()
  const hlHandoff = hlPerps ? `window.${HL_PERPS_HANDOFF_GLOBAL}=${JSON.stringify(hlPerps).replace(/</g, '\\u003c')}` : null
  return (
    <>
      {hlHandoff && <script dangerouslySetInnerHTML={{ __html: hlHandoff }} />}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: homeJsonLd(stocks) }} />
      {/* The home's posture, before first paint (lib/home-mode): a returning
          visitor's page is folded by CSS before a pixel is drawn. */}
      <script dangerouslySetInnerHTML={{ __html: HOME_MODE_BOOTSTRAP }} />
      <HlPerpsPrime hlPerps={hlPerps}>
        <MarketsShell frameClass="mkt-frame--front">
          {/* THE CHECKOUT FRONT (2026-12-21, components/home/front): Checkout leads the home, in the frame's own
              row above the main column and the rail. The market's hero and everything under it are unchanged.
              Stocks are named only while this server lists them as a way to pay (lib/checkout/spec).
              The line for a visitor the app just sent here comes first: it says why, so it has to be in sight. */}
          <div className="mkt-frame__front">
            <SentHomeNotice />
            <CheckoutFront stocks={stockSourcesOn()} />
          </div>
          {/* The hero's Called it tile wears the record's own photo and tally (2026-11-19):
              read once above with the shelf, handed down beside it. */}
          <HeroCalledSeed value={heroCalledFrom(called)}>
          <HomeSurface trending={trending} tradable={tradable} read={read} tour={tour} called={called.summaries.length ? <CalledShelf data={called} /> : undefined} suggest={<SuggestionsBoard data={suggestions} />} />
          </HeroCalledSeed>
          <div className="mkt-frame__foot">
            <Footer />
          </div>
        </MarketsShell>
      </HlPerpsPrime>
    </>
  )
}
