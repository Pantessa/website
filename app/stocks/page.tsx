import type { Metadata } from 'next'
import HubFrame from '@/components/markets/hubs/HubFrame'
import HubList from '@/components/markets/hubs/HubList'
import TokenVsPerp from '@/components/markets/hubs/TokenVsPerp'
import { warmHubTable } from '@/components/markets/hubs/warm'
import { STOCKS_HUB_H1, STOCKS_HUB_PATH, STOCKS_HUB_TITLE, STOCKS_HUB_URL, hubJsonLd, stockHubRows, stocksHubDescription } from '@/lib/hub-seo'

// /stocks — every stock token Pantessa charts on Robinhood Chain, as plain
// links to their symbol pages (squad seo, lane hubs, 2026-11-30). The search
// it answers: "stocks on Robinhood Chain", "Robinhood Chain stock tokens
// list". Rows and copy: lib/hub-seo. Cacheable: the list moves when the code
// or the venue's perp listing moves, not by the minute, so no clock-bound
// text is drawn here (an ISR copy can be hours old when a crawler reads it).

export const revalidate = 300

async function read() {
  await warmHubTable()
  const rows = stockHubRows()
  return { rows, description: stocksHubDescription(rows.length) }
}

export async function generateMetadata(): Promise<Metadata> {
  const { description } = await read()
  return {
    title: STOCKS_HUB_TITLE,
    description,
    alternates: { canonical: STOCKS_HUB_URL },
    openGraph: { title: STOCKS_HUB_TITLE, description, url: STOCKS_HUB_URL, type: 'website', siteName: 'Pantessa' },
    twitter: { card: 'summary_large_image', title: STOCKS_HUB_TITLE, description },
  }
}

export default async function StocksHubPage() {
  const { rows, description } = await read()
  const twins = rows.filter((r) => r.twin).length
  const jsonLd = hubJsonLd({ path: STOCKS_HUB_PATH, crumb: 'Stocks', h1: STOCKS_HUB_H1, description, rows })
  return (
    <HubFrame crumb="Stocks" jsonLd={jsonLd}>
      <header className="hub__head">
        <div className="hub__eyebrow">Stocks · Robinhood Chain · 24/7</div>
        <h1 className="hub__title">{STOCKS_HUB_H1}</h1>
        <p className="hub__sub">
          The {rows.length} stock tokens Pantessa charts, each with a live chart. The token trades around the clock; the NYSE tape it tracks keeps its hours.
          {twins > 0 && ` ${twins} of them also have a perp on Hyperliquid, linked beside the name.`}
        </p>
      </header>
      <section className="hub__group" aria-labelledby="hub-g-stocks">
        <div className="hub__group-head">
          <h2 id="hub-g-stocks" className="hub__h2">Stock tokens</h2>
          <p className="hub__group-note">Household names first, then A to Z.</p>
        </div>
        <HubList rows={rows} twinLabel="Perp" id="stocks" />
      </section>
      <TokenVsPerp here="stocks" />
    </HubFrame>
  )
}
