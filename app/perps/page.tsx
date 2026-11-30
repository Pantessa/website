import type { Metadata } from 'next'
import HubFrame from '@/components/markets/hubs/HubFrame'
import HubList from '@/components/markets/hubs/HubList'
import TokenVsPerp from '@/components/markets/hubs/TokenVsPerp'
import { warmHubTable } from '@/components/markets/hubs/warm'
import { PERPS_HUB_H1, PERPS_HUB_PATH, PERPS_HUB_TITLE, PERPS_HUB_URL, hubJsonLd, perpHubGroups, perpHubRows, perpsHubDescription } from '@/lib/hub-seo'

// /perps — the Hyperliquid perp markets Pantessa charts and names on its
// boards: crypto perps, the stock perps (each beside its stock token) and the
// index, commodity and currency perps (squad seo, lane hubs, 2026-11-30).
// Rows and copy: lib/hub-seo. No numbers: mark, funding and open interest
// would need a timestamp and a fresh read, and this page is cached.

export const revalidate = 300

async function read() {
  await warmHubTable()
  const groups = perpHubGroups()
  const rows = perpHubRows(groups)
  return { groups, rows, description: perpsHubDescription(rows.length) }
}

export async function generateMetadata(): Promise<Metadata> {
  const { description } = await read()
  return {
    title: PERPS_HUB_TITLE,
    description,
    alternates: { canonical: PERPS_HUB_URL },
    openGraph: { title: PERPS_HUB_TITLE, description, url: PERPS_HUB_URL, type: 'website', siteName: 'Pantessa' },
    twitter: { card: 'summary_large_image', title: PERPS_HUB_TITLE, description },
  }
}

export default async function PerpsHubPage() {
  const { groups, rows, description } = await read()
  const jsonLd = hubJsonLd({ path: PERPS_HUB_PATH, crumb: 'Perps', h1: PERPS_HUB_H1, description, rows })
  return (
    <HubFrame crumb="Perps" jsonLd={jsonLd}>
      <header className="hub__head">
        <div className="hub__eyebrow">Perps · Hyperliquid · 24/7</div>
        <h1 className="hub__title">{PERPS_HUB_H1}</h1>
        <p className="hub__sub">
          The {rows.length} Hyperliquid perps Pantessa charts and lists on its boards, each with a live chart. Go long or short from the chart; your own wallet signs. Hyperliquid lists more than these; search a ticker to open its chart.
        </p>
      </header>
      {groups.map((g) => (
        <section key={g.id} className="hub__group" aria-labelledby={`hub-g-${g.id}`}>
          <div className="hub__group-head">
            <h2 id={`hub-g-${g.id}`} className="hub__h2">
              {g.title} <span className="hub__count">{g.rows.length}</span>
            </h2>
            <p className="hub__group-note">{g.blurb}</p>
          </div>
          <HubList rows={g.rows} twinLabel="Stock" id={g.id} />
        </section>
      ))}
      <TokenVsPerp here="perps" />
    </HubFrame>
  )
}
