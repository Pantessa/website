'use client'

// Performance: 1W · 1M · 3M · 6M · YTD · 1Y off the DAILY series
// (lib/performance), as one row of small figures in the Overview's numbers
// band (squad asset-page, 2026-12-08). Reads /api/charts/candles?tf=1d itself
// so it never depends on which timeframe the chart happens to show.
//
// A window the 180-bar series cannot reach is NOT drawn (it used to print "—"
// over a "beyond the feed's reach" note): the row shows what the feed can
// state and nothing else. Green and red sit on the figure only. While the read
// is out, four quiet seats hold the row's height so nothing below it jumps.

import { useEffect, useState } from 'react'
import { chartPairFor, type Candle } from '@/lib/charts'
import { fmtPct, performanceTiles, type PerformanceTiles as Tiles } from '@/lib/performance'
import FetchFailed from '@/components/FetchFailed'

const WINDOW_WORDS: Record<string, string> = { '1W': 'one week', '1M': 'one month', '3M': 'three months', '6M': 'six months', YTD: 'this year so far', '1Y': 'one year' }

export default function PerformanceTiles({ symbol, feed }: { symbol: string; /** The feed's name, for each figure's title ("Coinbase"). */ feed?: string }) {
  const [tiles, setTiles] = useState<Tiles | null>(null)
  // A failed read is named (pre-gtm POLISH r2); before, the tiles stayed "—"
  // and their title blamed the feed's reach.
  const [failed, setFailed] = useState(false)
  const [nonce, setNonce] = useState(0)
  const pair = chartPairFor(symbol)
  // chartPairFor() returns a FRESH object every render: keyed on it, this
  // effect re-ran (and re-fetched) on every render — ~500 tf=1d requests a
  // second on /t/ Overview (memory effect-deps-fresh-object-loop). Key on the
  // resolved symbol instead.
  const pairSymbol = pair?.symbol ?? null

  useEffect(() => {
    if (!pairSymbol) return
    let alive = true
    const run = async () => {
      try {
        const res = await fetch(`/api/charts/candles?symbol=${encodeURIComponent(pairSymbol)}&tf=1d`, { cache: 'no-store' })
        const body = (await res.json()) as { candles?: Candle[] }
        if (!alive) return
        if (body.candles?.length) setTiles(performanceTiles(body.candles))
        setFailed(!res.ok)
      } catch {
        if (alive) setFailed(true)
      }
    }
    void run()
    const timer = setInterval(() => void run(), 60_000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [pairSymbol, nonce])

  if (!pair) return null
  // Drawn: every window the series answers. Before the read lands, the four the daily series always reaches hold their seats.
  const drawn = tiles ? tiles.tiles.filter((t) => t.pct !== null) : null
  const from = feed ? `, daily bars from ${feed}` : ', daily bars'
  return (
    <div className="mkt-perf asp-perf" role="group" aria-label="Performance, close to close" data-pending={drawn ? undefined : ''}>
      {drawn
        ? drawn.map((t) => (
            <div key={t.key} className={`asp-fig${(t.pct ?? 0) > 0 ? ' is-up' : (t.pct ?? 0) < 0 ? ' is-down' : ''}`} title={`Change over ${WINDOW_WORDS[t.key] ?? t.key}: close to close${from}`}>
              <span className="asp-fig__k">{t.key}</span>
              <span className="asp-fig__v mono">{fmtPct(t.pct)}</span>
            </div>
          ))
        : (['1W', '1M', '3M', '6M'] as const).map((key) => (
            <div key={key} className="asp-fig" aria-hidden>
              <span className="asp-fig__k">{key}</span>
              <span className="asp-fig__v mono">{failed ? '' : '…'}</span>
            </div>
          ))}
      {failed && !tiles && <FetchFailed what="the daily series" onRetry={() => setNonce((n) => n + 1)} />}
      {drawn && drawn.length === 0 && <p className="asp-perf__none">The daily series is too short to state a change yet.</p>}
    </div>
  )
}
