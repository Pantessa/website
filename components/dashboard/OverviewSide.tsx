// One side of the overview (Earn or Spend): a heading, one plain line, an
// optional start line for a new account, and short rows with one number and
// one door each. The rows are decided in ./overview-model.

import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import type { Row } from './overview-model'

export function OverviewRow({ row, children }: { row: Row; children?: React.ReactNode }) {
  return (
    <li className="py-3 first:pt-0 last:pb-0 min-w-0" data-overview-row={row.id}>
      <div className="flex items-start gap-3 min-w-0">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-[color:var(--fg)]">{row.label}</p>
          <p className="text-xs text-[color:var(--muted-2)] mt-0.5">{row.sub}</p>
        </div>
        <p className="mono text-base font-semibold text-[color:var(--fg)] flex-shrink-0 tabular-nums" data-overview-value>
          {row.value}
        </p>
      </div>
      {children}
      <Link
        href={row.door.href}
        className="inline-flex items-center gap-1 mt-1.5 text-xs font-medium text-[color:var(--accent)] hover:underline underline-offset-2 max-lg:min-h-11"
        data-overview-door
      >
        {row.door.label}
        <ArrowRight width={13} height={13} aria-hidden />
      </Link>
    </li>
  )
}

export default function OverviewSide({
  id,
  title,
  line,
  start,
  rows,
  extra,
  children,
}: {
  id: 'earn' | 'spend'
  title: string
  line: string
  /** A new account's one start line, shown above the rows. */
  start?: React.ReactNode
  rows: Row[]
  /** Drawn under a row, by row id (the receipts under Agents). */
  extra?: Partial<Record<string, React.ReactNode>>
  children?: React.ReactNode
}) {
  return (
    <section
      aria-labelledby={`overview-${id}`}
      className="min-w-0 rounded-2xl border border-[var(--line)] bg-[var(--surf-1)] p-4 sm:p-5"
      data-overview-side={id}
    >
      <h2 id={`overview-${id}`} className="text-lg font-semibold text-[color:var(--fg)]">
        {title}
      </h2>
      <p className="text-xs text-[color:var(--muted-2)] mt-0.5 mb-4">{line}</p>
      {start && (
        <p className="text-sm text-[color:var(--fg)] mb-4 rounded-xl tint-bg-accent-8 px-3 py-2.5" data-overview-start>
          {start}
        </p>
      )}
      <ul className="divide-y divide-[color:var(--line)]">
        {rows.map((r) => (
          <OverviewRow key={r.id} row={r}>
            {extra?.[r.id]}
          </OverviewRow>
        ))}
      </ul>
      {children}
    </section>
  )
}
