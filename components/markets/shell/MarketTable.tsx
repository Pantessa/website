'use client'

// One board as a TERMINAL TABLE (MK2/MARKETS, 2026-09-15): mark · symbol ·
// name · last · 24h — sortable by the column heads (symbol A→Z, last, 24h;
// the section's own order, household names first, is the unsorted state),
// every row the link to its symbol page. Keyboard: j/k (or ↓/↑) walk the
// rows of the whole index, Enter opens the focused one — the roving focus
// lives on the row links themselves, so the browser's own focus ring and
// screen readers see exactly what the keys do. Numbers come from the quotes
// hook and read as dashes until a feed answers (never a crash).

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import TokenIcon from '@/components/TokenIcon'
import { chgClass, fmtPct, fmtQuotePrice, type QuoteMap } from '@/lib/markets-quotes'
import { sortMarketRows, type MarketRow, type MarketSortDir, type MarketSortKey } from '@/lib/markets'
import Sparkline from '@/components/markets/viz/Sparkline'
import { useSparks } from '@/components/markets/shell/useSparks'
import QuickAct from '@/components/markets/trade/QuickAct'
import { chartPairFor, onRobinhoodChain, type ChartUnit } from '@/lib/charts'
import { fmtMacroChange, fmtMacroLast, macroChangeOf } from '@/lib/macro'

const HEADS: { key: MarketSortKey; label: string }[] = [
  { key: 'symbol', label: 'Symbol' },
  { key: 'last', label: 'Last' },
  { key: 'chg', label: '24h' },
]

/** A row that states its own unit (the Macro board, lib/macro): a yield
 *  prints in percent and moves in basis points, an index level wears no
 *  dollar sign. A row without one is a dollar price moved in percent. */
export type TableRow = MarketRow & { unit?: ChartUnit; dp?: number }

/** A small word beside a row's name ("delayed", "closed", "24/7"). */
export interface RowTag {
  text: string
  tone: 'always' | 'open' | 'closed'
}

export default function MarketTable({
  rows,
  quotes,
  section,
  onAsk,
  changeLabel = '24h',
  tagFor,
}: {
  rows: readonly TableRow[]
  quotes: QuoteMap
  section: string
  /** The index's act door — EXEC's QuickAct chips send through it (connect-to-act). */
  onAsk?: (ask: string) => void
  /** The change column's head, when it is not a 24-hour move (the Macro board mixes sessions). */
  changeLabel?: string
  /** A tag per row, from its live quote (the Macro board: delayed · closed · 24/7). */
  tagFor?: (row: TableRow, quote: QuoteMap[string]) => RowTag | null
}) {
  const [sort, setSort] = useState<{ key: MarketSortKey; dir: MarketSortDir } | null>(null)
  const sorted = useMemo(() => (sort ? sortMarketRows(rows, quotes, sort.key, sort.dir) : [...rows]), [rows, quotes, sort])
  // 7d sparkline closes (VIZ's sparks route); empty until the read lands.
  const sparks = useSparks(rows.map((r) => r.symbol))

  const toggle = (key: MarketSortKey) => {
    setSort((cur) => {
      // symbol: A→Z first; numbers: biggest first. A third press clears.
      const first: MarketSortDir = key === 'symbol' ? 'asc' : 'desc'
      if (!cur || cur.key !== key) return { key, dir: first }
      if (cur.dir === first) return { key, dir: first === 'asc' ? 'desc' : 'asc' }
      return null
    })
  }

  return (
    <div className="mk-board__inner" data-sort={sort ? `${sort.key}:${sort.dir}` : 'none'}>
      {/* The sort bar stands above the ledger (a thead can't span the
          two-column split the wide layout draws). */}
      <div className="mk-table__sortbar" role="group" aria-label="Sort">
        {HEADS.map((h) => {
          const on = sort?.key === h.key
          return (
            <button
              key={h.key}
              type="button"
              className={`mk-table__sort mono${on ? ' is-on' : ''}`}
              aria-pressed={on}
              data-sort-key={h.key}
              onClick={() => toggle(h.key)}
              title={`Sort by ${(h.key === 'chg' ? changeLabel : h.label).toLowerCase()}`}
            >
              {h.key === 'chg' ? changeLabel : h.label}
              {on ? sort!.dir === 'asc' ? <ArrowUp className="mk-table__arrow" aria-hidden /> : <ArrowDown className="mk-table__arrow" aria-hidden /> : <ArrowUpDown className="mk-table__arrow mk-table__arrow--idle" aria-hidden />}
            </button>
          )
        })}
      </div>
      <table className="mk-table" data-section={section} data-sort={sort ? `${sort.key}:${sort.dir}` : 'none'}>
      <tbody>
        {sorted.map((r) => {
          const q = quotes[r.symbol]
          const markWhere = onRobinhoodChain(r.source) ? { chain: 'Robinhood Chain' } : {}
          const pair = onAsk ? chartPairFor(r.symbol) : null
          const tag = tagFor ? tagFor(r, q) : null
          // A row with a unit of its own prints through it; every other row is dollars and percent, as before.
          const unitRow = r.unit ? { unit: r.unit, dp: r.dp } : null
          const move = unitRow ? macroChangeOf(unitRow, q) : q?.chgPct
          return (
            <tr key={r.symbol} className="mk-table__row" data-symbol={r.symbol} data-unit={r.unit}>
              <td className="mk-table__id">
                <Link href={`/t/${r.symbol}`} className="mk-table__link" data-mk-row>
                  <TokenIcon symbol={r.symbol} size={24} {...markWhere} />
                  <span className="mk-table__sym mono">{r.symbol}</span>
                  {tag ? (
                    // A tagged row: the name gives way (ellipsis), the tag never does.
                    <span className="mk-table__name mk-table__name--tagged">
                      <span className="mk-table__nametext">{r.name}</span>
                      <span className={`mk-table__tag mk-table__tag--${tag.tone} mono`} data-tag={tag.text}>
                        {tag.text}
                      </span>
                    </span>
                  ) : (
                    <span className="mk-table__name">{r.name}</span>
                  )}
                </Link>
                {/* EXEC's QuickAct: 2–3 honest chips, revealed on row hover/focus; the chips
                    stopPropagation so the row link stays a link (a MARKETS seat). */}
                {pair && onAsk && (
                  <span className="mk-table__quick" data-seat="QuickAct">
                    <QuickAct symbol={r.symbol} pair={pair} onAsk={onAsk} />
                  </span>
                )}
              </td>
              <td className="mk-table__spark" data-spark={sparks[r.symbol]?.length ?? 0}>
                {sparks[r.symbol] && sparks[r.symbol]!.length >= 2 ? <Sparkline values={sparks[r.symbol]!} width={64} height={20} title={`${r.symbol} · 7 days`} /> : null}
              </td>
              <td className="mk-table__num mono">{q ? unitRow ? fmtMacroLast(unitRow, q.last) : `$${fmtQuotePrice(q.last)}` : <span className="mk-table__dash">—</span>}</td>
              <td className={`mk-table__num mono mkt-chg ${chgClass(move)}`}>{q ? unitRow ? fmtMacroChange(unitRow, q) : fmtPct(q.chgPct) : <span className="mk-table__dash">—</span>}</td>
            </tr>
          )
        })}
      </tbody>
      </table>
    </div>
  )
}
