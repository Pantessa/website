import Link from 'next/link'
import type { HubRow } from '@/lib/hub-seo'

// One hub group as a list of plain links: ticker · name, and the twin's link
// beside it (the stock's perp on /stocks, the perp's stock on /perps). Server
// HTML only, no numbers: a crawler with no JS sees every row as
// `<a href="/t/SYM">` with the name inside it. prefetch is off: a list of two
// hundred symbol pages must not prefetch two hundred dynamic documents.

export default function HubList({ rows, twinLabel, id, tag }: { rows: readonly HubRow[]; twinLabel: string; id: string; tag?: string }) {
  return (
    <ul className="hub__list" data-hub-list={id}>
      {rows.map((r) => (
        <li key={r.symbol} className="hub__row" data-hub-row={r.symbol}>
          <Link href={r.href} prefetch={false} className="hub__main">
            <span className="hub__sym">{r.ticker}</span>
            <span className="hub__name">{r.name}</span>
            {tag && <span className="hub__tag">{tag}</span>}
            {r.chartOnly && <span className="hub__tag">chart only</span>}
          </Link>
          {r.twin && (
            <Link href={r.twin.href} prefetch={false} className="hub__twin" data-hub-twin={r.twin.symbol} aria-label={`${r.ticker} ${twinLabel.toLowerCase()}`}>
              {twinLabel}
            </Link>
          )}
        </li>
      ))}
    </ul>
  )
}
