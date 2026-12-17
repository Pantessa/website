'use client'

// Overview: one calm column under the chart (squad asset-page, lane page,
// 2026-12-08). Top to bottom, a hairline and air between each:
//
//   the brief        (lane brief's AiBrief)
//   the ways to act  (lane ways' WaysToAct)       not on a look-only index
//   the link mint    (lane share's LinkMint)      not on a look-only index
//   the numbers      performance, the day's volume, the range the daily
//                    series covers, and where the money lives (VIZ's FlowPanel)
//
// This file owns the ORDER and the seats; `overview-page.css` (`asp-`) owns the
// rhythm. A seat's inside is its lane's. The numbers band prints only what the
// strip above does not: the last price and the day's high and low live there.
// A figure this page cannot state is not drawn (no "—" tile). Every chip's ask
// goes through the page's act door (`onAskText`).

import { useEffect, useState } from 'react'
import { CHART_FEED_LABELS, chartUnitOf, isIndexPair, isLookOnlyPair, type Candle, type ChartFeed, type ChartPair } from '@/lib/charts'
import { fmtIndexStat } from '@/lib/macro'
import { stats24h } from '@/lib/markets'
import PerformanceTiles from '@/components/markets/chart/PerformanceTiles'
import { fmtQuotePrice } from '@/lib/markets-quotes'
import type { TradeAsk } from '@/lib/trade-asks'
import AiBrief from '@/components/markets/slots/AiBrief'
import FlowPanel from '@/components/markets/slots/FlowPanel'
import WaysToAct from '@/components/markets/asset/WaysToAct'
import LinkMint from '@/components/markets/asset/LinkMint'
import './overview-page.css'

type Series = { candles: Candle[]; feed: ChartFeed | null }

async function readCandles(symbol: string, tf: '1h' | '1d'): Promise<Series> {
  try {
    const res = await fetch(`/api/charts/candles?symbol=${encodeURIComponent(symbol)}&tf=${tf}`, { cache: 'no-store' })
    if (!res.ok) return { candles: [], feed: null }
    const body = (await res.json()) as { candles?: Candle[]; feed?: ChartFeed; error?: string }
    return body.error ? { candles: [], feed: null } : { candles: body.candles ?? [], feed: body.feed ?? null }
  } catch {
    return { candles: [], feed: null }
  }
}

function fmtVolume(v: number, last: number | null): string {
  // Candle volume is in base units; print it as notional when we know the
  // price, else as units — labelled either way so it never reads as USD by
  // accident.
  const n = last ? v * last : v
  const unit = last ? '$' : ''
  if (n >= 1e9) return `${unit}${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${unit}${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `${unit}${(n / 1e3).toFixed(1)}K`
  return `${unit}${n.toFixed(0)}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The low and the high of a daily series, and the UTC day it starts ("12 Jun", with the year when it is not this one). */
function seriesRange(candles: Candle[]): { low: number; high: number; since: string } | null {
  let low = Infinity
  let high = -Infinity
  for (const c of candles) {
    if (c.l < low) low = c.l
    if (c.h > high) high = c.h
  }
  if (!Number.isFinite(low) || !Number.isFinite(high) || low <= 0) return null
  const first = new Date(candles[0].t * 1000)
  const last = new Date(candles[candles.length - 1].t * 1000)
  const year = first.getUTCFullYear() === last.getUTCFullYear() ? '' : ` ${first.getUTCFullYear()}`
  return { low, high, since: `${first.getUTCDate()} ${MONTHS[first.getUTCMonth()]}${year}` }
}

export default function OverviewTab({
  symbol,
  pair,
  onAskText,
  last: lastProp,
}: {
  symbol: string
  pair: ChartPair
  /** The frame's send door (kept on the contract for the tiles' future chips). */
  onAsk?: (ask: TradeAsk) => void
  /** The act door for a bare ask string (the slots' onAsk). */
  onAskText?: (ask: string) => void
  /** The chart's last close (the header's stats) — EXEC sizes unit rows from it. */
  last?: number | null
}) {
  const ask = onAskText ?? (() => {})
  const [daily, setDaily] = useState<Candle[] | null>(null)
  const [hourly, setHourly] = useState<Candle[] | null>(null)
  // Which upstream served the daily bars (a stock can fall back to another tape): the source line names it.
  const [served, setServed] = useState<ChartFeed | null>(null)

  useEffect(() => {
    let stopped = false
    setDaily(null)
    setHourly(null)
    setServed(null)
    void Promise.all([readCandles(pair.symbol, '1d'), readCandles(pair.symbol, '1h')]).then(([d, h]) => {
      if (stopped) return
      setDaily(d.candles)
      setHourly(h.candles)
      setServed(d.feed ?? h.feed)
    })
    return () => {
      stopped = true
    }
  }, [pair.symbol])

  const last = hourly?.length ? hourly[hourly.length - 1].c : daily?.length ? daily[daily.length - 1].c : null
  // A look-only index (lib/charts isLookOnlyPair): its numbers in its own
  // unit, no volume (an index has none to state), and neither the money row
  // nor the ways to act: nothing on-chain holds or trades an index. Its
  // session's high and low are the strip's.
  const lookOnly = isLookOnlyPair(pair)
  const unit = chartUnitOf(pair)
  // A pool-charted Robinhood Chain coin is look-only too (no ways to act, no
  // link to mint, no venue flows), and its NUMBERS are a coin's: dollars, and
  // a 24h volume its pool really traded.
  const indexLook = isIndexPair(pair)
  const dayVolume = !indexLook && hourly ? (stats24h(hourly)?.volume ?? 0) : 0
  const money = (v: number) => (indexLook ? fmtIndexStat(pair, v) : `${unit === 'usd' ? '$' : ''}${fmtQuotePrice(v)}`)

  // What the daily series covers: its low, its high, where the last close
  // sits between them, and the day it starts (said in the label, so the row
  // never claims a window the feed does not reach).
  const span = daily && daily.length > 1 ? seriesRange(daily) : null
  const spanAt = span && last != null && span.high > span.low ? Math.min(1, Math.max(0, (last - span.low) / (span.high - span.low))) : null
  const feed = CHART_FEED_LABELS[served ?? pair.source]
  const volume = dayVolume > 0 ? fmtVolume(dayVolume, last) : null
  const headId = `asp-nums-${symbol}`

  return (
    <div className="mkt-overview mk-overview asp" data-look-only={lookOnly ? '' : undefined}>
      {/* 1. The brief (lane brief) */}
      <div className="mk-overview__lead">
        <AiBrief symbol={symbol} pair={pair} onAsk={ask} />
      </div>
      {/* 2. The ways to act (lane ways). An index has no venue: the page's look-only card says so, with the closest thing listed. */}
      {!lookOnly && (
        <div className="mk-overview__routes">
          <WaysToAct symbol={symbol} pair={pair} onAsk={ask} last={lastProp ?? last ?? null} />
        </div>
      )}
      {/* 3. The same buy as a link to share (lane share). */}
      {!lookOnly && (
        <div className="mk-overview__mint">
          <LinkMint symbol={symbol} pair={pair} last={lastProp ?? last ?? null} />
        </div>
      )}
      {/* 4. The numbers: one band. */}
      <section className="asp-nums" aria-labelledby={headId}>
        <h2 className="asp-h sk-display" id={headId}>
          {symbol} in numbers
        </h2>
        {/* CHART's lib/performance.ts is the one source for these figures. */}
        <PerformanceTiles symbol={symbol} feed={feed} />
        <dl className="asp-rows">
          {volume && (
            <div className="asp-row" title={`Summed from the last 24 hourly bars (${feed})`}>
              <dt>24h volume</dt>
              <dd className="mono">{volume}</dd>
            </div>
          )}
          {span && (
            <div className="asp-row" title={`The lowest low and highest high of the ${daily?.length ?? 0} daily bars the feed serves (${feed})`}>
              <dt>Range since {span.since}</dt>
              <dd className="asp-span">
                <span className="mono">{money(span.low)}</span>
                <span className="asp-span__bar" aria-hidden>
                  {spanAt !== null && <span className="asp-span__tick" style={{ left: `${(spanAt * 100).toFixed(1)}%` }} />}
                </span>
                <span className="mono">{money(span.high)}</span>
              </dd>
            </div>
          )}
        </dl>
        {/* Where the money lives (VIZ): a line for one venue, a list for several. */}
        {!lookOnly && (
          <div className="mk-overview__flow">
            <FlowPanel symbol={symbol} pair={pair} />
          </div>
        )}
        <p className="asp-src">
          {indexLook
            ? `Close to close on daily bars. ${feed}, delayed. Numbers are what the feed said, when it said it.`
            : lookOnly
              ? `Close to close on daily bars, volume from hourly bars: ${feed}, the coin's own pool trades. Numbers are what the feed said, when it said it.`
            : `Close to close on daily bars, volume from hourly bars: ${feed}. Venue figures are each venue's own read. Numbers are what the feed said, when it said it.`}
        </p>
      </section>
    </div>
  )
}
