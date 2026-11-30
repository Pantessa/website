import Link from 'next/link'
import { assetFacts, assetLiveText, fmtAssetStamp, relatedMarkets, type AssetFacts, type AssetLive, type RelatedGroup } from '@/lib/asset-seo'
import type { ChartPair } from '@/lib/charts'
import type { SymbolSeo } from '@/lib/markets-seo'
import { SITE_URL } from '@/lib/site-url'
import './asset-about.css'

// What a /t/<symbol> page says about its market in plain text, under the
// Overview's cards (squad seo, 2026-11-30). A SERVER component: its words are
// in the HTML a crawler reads with no script run, and it ships no JavaScript.
// The cockpit above it is untouched; this is the reference shelf below it.
//
//   the trail    — Markets / SYM, the BreadcrumbList as a visible line
//   the facts    — the last price as text with the time it was read (left
//                  out when the feed did not answer in time), then what the
//                  market is, where it trades, which feed the chart reads,
//                  how acting works and what it costs — all from lib/asset-seo
//   the Q&A      — two or three questions the facts raise; the FAQPage
//                  JSON-LD is this list and nothing else
//   more markets — 8 to 12 plain links to other asset pages
//
// The page hands it everything (pair, the live read, the clock): it does no
// I/O of its own, so it can never slow the render or throw.

const heading = (facts: AssetFacts): string =>
  facts.family === 'stock'
    ? `${facts.subject} stock token: price and facts`
    : facts.family === 'perp'
      ? `${facts.subject}: price, funding and facts`
      : facts.family === 'index'
        ? `${facts.subject}: the facts`
        : `${facts.subject}: price and facts`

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

      <section className="mkt-card aseo__about">
        <header className="mkt-card__head">
          <h2 className="mkt-card__title aseo__title" id={`${id}-about`}>
            {heading(facts)}
          </h2>
        </header>
        {text && (
          <>
            <p className="aseo__live" data-aseo-live={facts.symbol}>
              {text.lead}: <strong>{text.value}</strong>
              {text.change ? `, ${text.change}` : ''}.{text.perp ? ` ${text.perp}` : ''}
            </p>
            <p className="aseo__stamp">
              Read from {text.source} at <time dateTime={new Date(text.at).toISOString()}>{text.stamp}</time>. The chart above keeps moving; this line is the read at that time.
            </p>
          </>
        )}
        <dl className="mkt-kv aseo__facts">
          {facts.rows.map((r) => (
            <div key={r.id} data-fact={r.id}>
              <dt>{r.label}</dt>
              <dd>
                {r.text}
                {r.id === 'hours' ? (
                  <>
                    {' '}
                    (Clock read at <time dateTime={now.toISOString()}>{fmtAssetStamp(now.getTime())}</time>.)
                  </>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
        {facts.twin && (
          <p className="aseo__twin" data-aseo-twin={facts.twin.kind}>
            Also here:{' '}
            <Link href={`/t/${facts.twin.symbol}`} prefetch={false}>
              {facts.twin.label}
            </Link>
            . {facts.twin.note}
          </p>
        )}
        {facts.near.length > 0 && (
          <p className="aseo__twin" data-aseo-near="">
            Closest things listed here:{' '}
            {facts.near.map((n, i) => (
              <span key={n.symbol}>
                {i > 0 ? '; ' : ''}
                <Link href={`/t/${n.symbol}`} prefetch={false}>
                  {n.symbol}
                </Link>
                , {n.as}
              </span>
            ))}
            .
          </p>
        )}
      </section>

      {facts.faq.length > 0 && (
        <section className="mkt-card aseo__faq" aria-labelledby={`${id}-faq`}>
          <header className="mkt-card__head">
            <h2 className="mkt-card__title" id={`${id}-faq`}>
              Questions
            </h2>
          </header>
          <dl>
            {facts.faq.map((f) => (
              <div key={f.q}>
                <dt>{f.q}</dt>
                <dd>{f.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {related.length > 0 && (
        <nav className="mkt-card aseo__related" aria-labelledby={`${id}-more`}>
          <header className="mkt-card__head">
            <h2 className="mkt-card__title" id={`${id}-more`}>
              More markets
            </h2>
          </header>
          {related.map((g) => (
            <div key={g.id} className="aseo__group" data-related={g.id}>
              <h3 className="aseo__group-k">{g.label}</h3>
              <ul className="aseo__links">
                {g.links.map((l) => (
                  <li key={l.symbol}>
                    {/* A real <a href> a crawler can follow; no prefetch (twelve links a page would each fetch a route). */}
                    <Link className="aseo__link" href={l.href} prefetch={false}>
                      <span className="aseo__link-name">{l.name === l.ticker ? `${l.ticker} chart` : l.name}</span>
                      <span className="aseo__link-sym">{l.ticker}</span>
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
