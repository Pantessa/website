import Link from 'next/link'
import { assetFacts, assetLiveText, relatedMarkets, type AssetFacts, type AssetLive, type RelatedGroup } from '@/lib/asset-seo'
import type { ChartPair } from '@/lib/charts'
import type { SymbolSeo } from '@/lib/markets-seo'
import { SITE_URL } from '@/lib/site-url'
import './asset-about.css'

// What a /t/<symbol> page says about its market in plain text, under the
// Overview's sections (squad seo, 2026-11-30; set as part of the page by squad
// asset-page, 2026-12-08). A SERVER component: its words are in the HTML a
// crawler reads with no script run, and it ships no JavaScript.
//
//   the trail    — Markets / SYM, the BreadcrumbList as a visible line
//   the facts    — a real heading, the last price as text with the time it was
//                  read (left out when the feed did not answer in time), then a
//                  two-column list: what the market is, where it trades, which
//                  feed the chart reads, how acting works and what it costs.
//                  All from lib/asset-seo
//   the Q&A      — two or three questions the facts raise, each a native
//                  <details> row: a closed answer is still text in the HTML.
//                  The FAQPage JSON-LD is this list and nothing else
//   more markets — 8 to 12 links to other asset pages, a grid of ticker + name
//
// The page hands it everything (pair, the live read, the clock): it does no
// I/O of its own, so it can never slow the render or throw. Nothing here
// differs between the server and the browser.

const heading = (facts: AssetFacts): string =>
  facts.family === 'stock'
    ? `${facts.subject} stock token: price and facts`
    : facts.family === 'perp'
      ? `${facts.subject}: price, funding and facts`
      : facts.family === 'index'
        ? `${facts.subject}: the facts`
        : `${facts.subject}: price and facts`

/** How many fact rows a phone shows before "Show all" (asset-about.css counts the same). A list only one row longer is shown whole. */
const FACTS_SHOWN = 2
const foldsOnPhone = (rows: number): boolean => rows > FACTS_SHOWN + 1

/** A site URL as the path a link on this site uses (`https://www.pantessa.com` → `/`). */
const pathOf = (url: string): string => (url.startsWith(SITE_URL) ? url.slice(SITE_URL.length) || '/' : url)

export default function AssetAbout({
  pair,
  seo,
  live,
  perpTwin = null,
  now,
  facts: given,
  related: givenRelated,
}: {
  pair: ChartPair
  seo: SymbolSeo
  /** The live numbers, or null when the feed did not answer in time. */
  live: AssetLive | null
  /** A stock's perp twin symbol when the venue lists one (lib/charts perpTwinOf, read on the server). */
  perpTwin?: string | null
  /** The render's clock (the stock-hours line reads it). */
  now: Date
  /** The page builds these once for the JSON-LD too; handed in so the two cannot differ. */
  facts?: AssetFacts
  related?: RelatedGroup[]
}) {
  const facts = given ?? assetFacts(pair, { perpTwin, now })
  const related = givenRelated ?? relatedMarkets(pair, { perpTwin })
  const text = live ? assetLiveText(pair, live) : null
  const id = `aseo-${facts.symbol}`
  return (
    <section className="aseo" data-family={facts.family} data-live={text ? '' : undefined} aria-labelledby={`${id}-about`}>
      <nav className="aseo__trail" aria-label="Breadcrumb">
        <ol>
          {seo.trail.map((c, i) =>
            i < seo.trail.length - 1 ? (
              <li key={c.url}>
                <Link href={pathOf(c.url)} prefetch={false}>
                  {c.name}
                </Link>
              </li>
            ) : (
              <li key={c.url} aria-current="page">
                {c.name}
              </li>
            ),
          )}
        </ol>
      </nav>

      <div className="aseo__about">
        <h2 className="aseo__title sk-display" id={`${id}-about`}>
          {heading(facts)}
        </h2>
        {text && (
          <>
            {/* data-nosnippet: a dated number in server HTML must not stand in a search snippet days later (review S2). */}
            <p className="aseo__live" data-aseo-live={facts.symbol} data-nosnippet="">
              {text.lead}: <strong>{text.value}</strong>
              {text.change ? `, ${text.change}` : ''}.{text.perp ? ` ${text.perp}` : ''}
            </p>
            <p className="aseo__stamp" data-nosnippet="">
              Read from {text.source} at <time dateTime={new Date(text.at).toISOString()}>{text.stamp}</time>. The chart above keeps moving; this line is the read at that time.
            </p>
          </>
        )}
        {/* A phone shows the first two facts and folds the rest behind one press: a plain checkbox and its label, no
            script, every row in the HTML either way. A wide screen shows the whole list and neither control. */}
        {foldsOnPhone(facts.rows.length) && <input type="checkbox" id={`${id}-all`} className="aseo__all" aria-label={`Show all ${facts.rows.length} facts`} />}
        <dl className="aseo__facts">
          {facts.rows.map((r) => (
            <div key={r.id} data-fact={r.id}>
              <dt>{r.label}</dt>
              <dd>{r.text}</dd>
            </div>
          ))}
        </dl>
        {foldsOnPhone(facts.rows.length) && (
          <label htmlFor={`${id}-all`} className="aseo__all-k" aria-hidden="true">
            <span className="aseo__all-open">Show all {facts.rows.length} facts</span>
            <span className="aseo__all-shut">Show fewer</span>
          </label>
        )}
        {facts.twin && (
          <p className="aseo__twin" data-aseo-twin={facts.twin.kind}>
            <Link className="aseo__twin-link" href={`/t/${facts.twin.symbol}`} prefetch={false}>
              Also here: {facts.twin.label}
            </Link>
            <span>{facts.twin.note}</span>
          </p>
        )}
        {facts.near.length > 0 && (
          // Plain words: each of these is a link in "More markets" right below.
          <p className="aseo__twin" data-aseo-near="">
            Closest things listed here: {facts.near.map((n) => `${n.symbol}, ${n.as}`).join('; ')}.
          </p>
        )}
      </div>

      {facts.faq.length > 0 && (
        <section className="aseo__faq" aria-labelledby={`${id}-faq`}>
          <h2 className="aseo__h sk-display" id={`${id}-faq`}>
            Questions
          </h2>
          {/* Native rows: a closed answer is still in the HTML (the FAQPage JSON-LD mirrors every one). */}
          <div className="aseo__qs">
            {facts.faq.map((f) => (
              <details key={f.q} className="aseo__q">
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      )}

      {related.length > 0 && (
        <nav className="aseo__related" aria-labelledby={`${id}-more`}>
          <h2 className="aseo__h sk-display" id={`${id}-more`}>
            More markets
          </h2>
          {related.map((g) => (
            <div key={g.id} className="aseo__group" data-related={g.id}>
              <h3 className="aseo__group-k">{g.label}</h3>
              <ul className="aseo__links">
                {g.links.map((l) => (
                  <li key={l.symbol}>
                    {/* A real <a href> a crawler can follow; no prefetch (twelve links a page would each fetch a route). */}
                    <Link className="aseo__link" href={l.href} prefetch={false}>
                      <span className="aseo__link-sym">{l.ticker}</span>
                      <span className="aseo__link-name">{l.name === l.ticker ? `${l.ticker} chart` : l.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      )}
    </section>
  )
}
