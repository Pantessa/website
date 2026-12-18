// THE DIAL — the I/O half of the paper run (2026-12-08). Loads each coin's
// daily bars through the one candle loader the charts use (same feeds, same
// cache), refuses what the paper run cannot walk honestly, and hands aligned
// bars to the pure replay in lib/dial.ts. Server-only. It reads; it writes
// nothing and signs nothing.

import { loadCandleSeries } from '@/lib/candles-server'
import { CHART_FEED_LABELS, type ChartFeed } from '@/lib/charts'
import { DIAL_ATR_BARS, DIAL_MIN_DAYS, alignBars, basketRefusal, type DialBar } from '@/lib/dial'

export interface DialBarsOk {
  ok: true
  /** Canonical symbols, in the order asked (an alias collapses: WETH is ETH). */
  coins: string[]
  bars: Record<string, DialBar[]>
  /** Where each coin's bars came from, by name. */
  feeds: Record<string, string>
  /** Days the replay will walk (bars past the warm-up). */
  days: number
}

export interface DialBarsRefused {
  ok: false
  refusal: string
  /** True when asking again in a moment may work (a feed was down). */
  retry: boolean
}

export async function loadDialBars(asked: string[], days: number): Promise<DialBarsOk | DialBarsRefused> {
  const early = basketRefusal(asked)
  if (early) return { ok: false, refusal: early, retry: false }

  const loaded = await Promise.all(
    asked.map(async (sym) => {
      try {
        return { sym, got: await loadCandleSeries(sym, '1d', { deep: true }) }
      } catch {
        return { sym, got: undefined }
      }
    }),
  )

  const coins: string[] = []
  const series: Record<string, DialBar[]> = {}
  const feeds: Record<string, string> = {}
  for (const { sym, got } of loaded) {
    if (got === undefined) return { ok: false, refusal: `${sym}'s price history did not load. Try again in a moment.`, retry: true }
    if (got === null) return { ok: false, refusal: `${sym} has no chart here, so the paper run cannot walk it.`, retry: false }
    const { pair, series: s } = got
    if (pair.source === 'index') return { ok: false, refusal: `${pair.symbol} is an index to look at, not something to trade.`, retry: false }
    if (pair.source === 'rhcoin') return { ok: false, refusal: `${pair.symbol} is a coin Pantessa does not build a trade for, so the paper run cannot walk it.`, retry: false }
    if (pair.source === 'robinhood') {
      return { ok: false, refusal: `${pair.symbol} is a stock, and stocks keep a different clock. The paper run takes crypto only for now.`, retry: false }
    }
    if (coins.includes(pair.symbol)) continue
    coins.push(pair.symbol)
    series[pair.symbol] = s.candles.map((c) => ({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c }))
    feeds[pair.symbol] = CHART_FEED_LABELS[s.feed as ChartFeed] ?? String(s.feed)
  }
  const late = basketRefusal(coins)
  if (late) return { ok: false, refusal: late, retry: false }

  const aligned = alignBars(series)
  const have = Math.min(...coins.map((c) => aligned[c].length))
  if (have < DIAL_MIN_DAYS + DIAL_ATR_BARS) {
    return { ok: false, refusal: `These coins share only ${Math.max(0, have)} days of price history. The paper run needs at least ${DIAL_MIN_DAYS + DIAL_ATR_BARS}.`, retry: false }
  }
  const keep = Math.min(have, days + DIAL_ATR_BARS)
  const bars: Record<string, DialBar[]> = {}
  for (const c of coins) bars[c] = aligned[c].slice(-keep)
  return { ok: true, coins, bars, feeds, days: keep - DIAL_ATR_BARS }
}
