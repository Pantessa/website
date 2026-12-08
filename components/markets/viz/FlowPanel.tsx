'use client'

// FlowPanel: where this symbol's money lives across dapps (pool liquidity,
// Aave reserves, Hyperliquid open interest, stock-token supply). Reads
// GET /api/markets/viz/flow?symbol= (60s cache, every source fail-soft: a
// missing source is a LABELLED gap, never a zero).
//
// Squad asset-page (2026-12-08): it is a ROW of the Overview's numbers band,
// not a panel. One venue is one line (the figure, the venue, what the number
// is). Several venues get the total, a thin ribbon and the venues ranked, the
// first three shown and the rest behind a press. Venue colours stay stable via
// seriesVar. The feed footnote rides the row's title; the band's own source
// line says it in words.

import { useEffect, useState } from 'react'
import FetchFailed from '@/components/FetchFailed'
import type { ChartPair } from '@/lib/charts'
import { fmtCompact, seriesVar, TAPE_FOOTNOTE } from '@/lib/markets-look'
import Ribbon from './Ribbon'

export interface FlowSource {
  /** Stable entity id (uniswap, aave, hyperliquid, robinhood, cow, lido…). */
  id: string
  venue: string
  /** What the number IS (pool TVL, reserve size, open interest, supply). */
  measure: string
  chain?: string
  usd: number | null
  /** Extra facts the venue emits (funding rate, utilization…). */
  detail?: string
  /** Why usd is null — the gap's own words. */
  gap?: string
}

export interface FlowResponse {
  symbol: string
  sources: FlowSource[]
  asOf: number
  cached?: boolean
}

export interface FlowPanelProps {
  symbol: string
  pair: ChartPair | null
  className?: string
}

/** A venue's gap in words a stranger reads (pre-gtm POLISH r2): the route's
 *  gap carried the raw error ("unread — The operation was aborted due to
 *  timeout"), which also squeezed the venue's name out of its row. */
function gapWords(gap: string | null | undefined): string {
  if (!gap) return 'no read'
  if (/timed? ?out|timeout|abort/i.test(gap)) return 'unread · slow to answer'
  if (/fetch failed|network|ECONN|ENOTFOUND|socket|5\d\d/i.test(gap)) return 'unread · didn’t answer'
  return gap.length > 28 ? 'unread' : gap
}

/** How many venues the list shows before "Show all". */
const SHOWN = 3

export default function FlowPanel({ symbol, className = '' }: FlowPanelProps) {
  const [data, setData] = useState<FlowResponse | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'down'>('loading')
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    let alive = true
    setState('loading')
    setData(null)
    fetch(`/api/markets/viz/flow?symbol=${encodeURIComponent(symbol)}`, { cache: 'no-store' })
      // A 404 is the route saying no venue lists this symbol. That is an
      // answer, not a failed read: the empty state says so, and no retry is
      // offered that could never work.
      .then(async (r) => (r.ok ? ((await r.json()) as FlowResponse) : r.status === 404 ? ({ symbol, sources: [], asOf: Date.now() } satisfies FlowResponse) : null))
      .then((body) => {
        if (!alive) return
        if (body) {
          setData(body)
          setState('ok')
        } else setState('down')
      })
      .catch(() => alive && setState('down'))
    return () => {
      alive = false
    }
  }, [symbol, nonce])

  const sources = data?.sources ?? []
  const live = sources.filter((s) => s.usd != null && s.usd > 0)
  const gaps = sources.filter((s) => s.usd == null)
  const total = live.reduce((a, s) => a + (s.usd ?? 0), 0)
  const sameMeasure = new Set(live.map((s) => s.measure)).size === 1 && gaps.every((g) => g.measure === live[0]?.measure)
  // Ranked: the biggest read first, the unread last.
  const ranked = [...sources].sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1))
  const one = sources.length === 1 ? sources[0] : null
  const what = (s: FlowSource) => [s.measure, s.chain && s.chain !== s.venue ? s.chain : null, s.detail].filter(Boolean).join(' · ')
  const row = (s: FlowSource) => (
    <li key={`${s.id}:${s.measure}:${s.chain ?? ''}`} className="asp-flow__row">
      <i style={{ background: seriesVar(s.id) }} aria-hidden="true" />
      <span className="asp-flow__venue">{s.venue}</span>
      <span className={`asp-flow__amt mono${s.usd == null ? ' is-gap' : ''}`}>{s.usd == null ? gapWords(s.gap) : fmtCompact(s.usd, { usd: true })}</span>
      <span className="asp-flow__what">{what(s)}</span>
    </li>
  )

  return (
    <section className={`asp-flow ${className}`.trim()} aria-label={`Where ${symbol} money lives`} title={TAPE_FOOTNOTE} data-venues={state === 'ok' ? sources.length : undefined}>
      <h3 className="asp-flow__k">Where the money lives</h3>
      <div className="asp-flow__v">
        {state === 'loading' ? (
          <span className="asp-flow__quiet">Reading venues…</span>
        ) : state === 'down' ? (
          // pre-gtm POLISH r3: said "retrying next open", which nothing did.
          <FetchFailed what="the venues" onRetry={() => setNonce((n) => n + 1)} />
        ) : sources.length === 0 ? (
          <span className="asp-flow__quiet">No venue reads this symbol yet.</span>
        ) : one ? (
          <p className="asp-flow__line">
            <span className={`asp-flow__amt mono${one.usd == null ? ' is-gap' : ''}`}>{one.usd == null ? gapWords(one.gap) : fmtCompact(one.usd, { usd: true })}</span>
            <span className="asp-flow__venue">{one.venue}</span>
            <span className="asp-flow__what">{what(one)}</span>
          </p>
        ) : (
          <>
            {/* A sum is printed only when every source measures the same thing. Pool balances, open interest and a
                staked supply are not one pile of money (and a stock's pooled tokens are part of its minted supply):
                then the line counts the sources and each row states its own measure. */}
            <p className="asp-flow__line">
              {sameMeasure && total > 0 ? (
                <>
                  <span className="asp-flow__amt mono">{fmtCompact(total, { usd: true })}</span>
                  <span className="asp-flow__what">{gaps.length ? `read from ${live.length} of ${sources.length} sources. The unread are shown as gaps, never as zero.` : `across ${sources.length} sources`}</span>
                </>
              ) : (
                <>
                  <span className="asp-flow__venue">{sources.length} sources</span>
                  <span className="asp-flow__what">{gaps.length ? `largest first, ${gaps.length} unread. The unread are shown as gaps, never as zero.` : 'largest first, each in its own measure'}</span>
                </>
              )}
            </p>
            {live.length > 1 ? <Ribbon className="asp-flow__ribbon" height={6} segs={live.map((s) => ({ id: s.id, name: `${s.venue}${s.chain && s.chain !== s.venue ? ` on ${s.chain}` : ''}`, value: s.usd ?? 0 }))} usd legend={false} /> : null}
            <ul className="asp-flow__rows">{ranked.slice(0, SHOWN).map(row)}</ul>
            {ranked.length > SHOWN && (
              <details className="asp-flow__more">
                <summary>
                  <span className="asp-flow__more-open">Show all {ranked.length}</span>
                  <span className="asp-flow__more-shut">Show fewer</span>
                </summary>
                <ul className="asp-flow__rows">{ranked.slice(SHOWN).map(row)}</ul>
              </details>
            )}
          </>
        )}
      </div>
    </section>
  )
}
