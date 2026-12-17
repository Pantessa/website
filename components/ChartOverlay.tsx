'use client'

// The live chart view behind every token chart button. Clicking a token
// anywhere in chat opens this overlay OVER the conversation (the
// JobDetailOverlay pattern — no navigation away, context intact): live
// candles, timeframes, and act-on-it chips that SEND their ask and close —
// the click is the send (2026-07-28: prefill-then-press-send-again read as
// friction; the wallet signature stays the only real gate). The same
// MarketChart engine (lightweight-charts — drawings that become orders)
// powers the shareable /t/<symbol> page, linked from the header.

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'framer-motion'
import { ExternalLink, X } from 'lucide-react'
import { useYeetfulStore } from '@/lib/store'
import { CHART_FEED_LABELS, chartPairFor, chartUnitOf, isChainCoinPair, isLookOnlyPair, onRobinhoodChain, type ChartFeed } from '@/lib/charts'
import { fmtPrice, type ChartStats } from '@/components/CandleChart'
import MarketChart from '@/components/markets/chart/MarketChart'
import TokenIcon from '@/components/TokenIcon'
import { canSellAsk } from '@/lib/sell-gate'
import { useHeld } from '@/lib/use-held'
import { canTradeAsk } from '@/lib/trade-venue-gate'
import { useTradable } from '@/lib/use-tradable'
import Sheet from '@/components/mobile/Sheet'
import { usePhonePosture } from '@/components/chat/usePhonePosture'

export default function ChartOverlay({ onAsk }: { onAsk?: (prompt: string) => void } = {}) {
  const { chartDetail, setChartDetail, setComposerPrefill } = useYeetfulStore()
  const [stats, setStats] = useState<ChartStats | null>(null)

  const close = useCallback(() => setChartDetail(null), [setChartDetail])

  // An action chip SENDS its complete ask — a button that lands in the
  // composer and waits for a second click is friction, not safety (nothing
  // moves without the wallet signature). Composer prefill only as the
  // defensive fallback when no send path is wired.
  const act = (prompt: string) => {
    if (onAsk) onAsk(prompt)
    else setComposerPrefill(prompt)
    close()
  }

  // Fresh header numbers per open — a previous token's price never flashes
  // under a new symbol.
  useEffect(() => {
    setStats(null)
  }, [chartDetail])

  // Esc closes.
  useEffect(() => {
    if (!chartDetail) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [chartDetail, close])

  const held = useHeld()
  const tradable = useTradable()
  // A phone gets the ONE Sheet (squad mobile-native, README D3): the chart,
  // its price and its act chips, closed by a tap outside, a swipe on the
  // grabber, Escape or back. At lg+ the overlay below is unchanged.
  const phone = usePhonePosture()

  if (typeof document === 'undefined') return null

  const pair = chartDetail ? chartPairFor(chartDetail.symbol) : null
  // A stock's mark is the company's (the 4663 namespace); the eyebrow names
  // the feed that actually answered, not the one we hoped for.
  const markWhere = onRobinhoodChain(pair?.source) ? { chain: 'Robinhood Chain' } : {}
  const feed = (stats?.feed ?? pair?.source ?? null) as ChartFeed | null
  const feedLabel = feed ? (CHART_FEED_LABELS[feed] ?? feed) : ''
  const chg = stats?.changePct24h ?? null
  const chgClass = chg === null ? 'tok__chg--flat' : chg > 0 ? 'tok__chg--up' : chg < 0 ? 'tok__chg--down' : 'tok__chg--flat'
  const chgLabel = chg === null ? '24h —' : `${chg >= 0 ? '▲' : '▼'} ${Math.abs(chg).toFixed(2)}% 24h`
  // A look-only index (lib/charts): its value in its own unit (no dollar
  // sign; a yield in percent) and no order — the chips below are gated the
  // same way every chip is (lib/trade-venue-gate refuses an order on one).
  const lookOnly = isLookOnlyPair(pair)
  const unit = chartUnitOf(pair)
  const priceSign = unit === 'usd' ? '$' : ''
  const priceTail = unit === 'yield' ? '%' : ''

  const canBuy = !!pair && canTradeAsk(`Buy $50 of ${pair.symbol}`, tradable)
  const canSell = !!pair && canSellAsk(`Sell $50 of ${pair.symbol}`, held) && canTradeAsk(`Sell $50 of ${pair.symbol}`, tradable)

  if (phone) {
    return (
      <Sheet
        open={!!chartDetail && !!pair}
        onClose={close}
        id="chart"
        ariaLabel={pair ? `${pair.label} live chart` : 'Live chart'}
        title={
          pair ? (
            <span className="inline-flex items-center gap-2 min-w-0">
              <TokenIcon symbol={pair.symbol} size={22} {...markWhere} />
              <span className="truncate">{pair.label}</span>
              <span className="mono text-[10px] font-normal uppercase tracking-wider text-[color:var(--muted-2)]">{feedLabel}</span>
            </span>
          ) : null
        }
        footer={
          pair && (canBuy || canSell) ? (
            <div className="grid grid-cols-2 gap-2">
              {canBuy && (
                <button
                  type="button"
                  onClick={() => act(`Buy $50 of ${pair.symbol}`)}
                  className={`min-h-12 rounded-xl bg-[var(--accent)] text-[15px] font-semibold text-black ${canSell ? '' : 'col-span-2'}`}
                >
                  Buy {pair.symbol}
                </button>
              )}
              {canSell && (
                <button
                  type="button"
                  onClick={() => act(`Sell $50 of ${pair.symbol}`)}
                  className={`min-h-12 rounded-xl border border-[var(--line-2)] text-[15px] font-medium text-[color:var(--fg)] ${canBuy ? '' : 'col-span-2'}`}
                >
                  Sell {pair.symbol}
                </button>
              )}
            </div>
          ) : undefined
        }
      >
        {pair && (
          <div className="px-4 pb-3" data-chart-sheet-body>
            <div className="flex items-center justify-between gap-3 pb-2">
              {stats?.last != null ? (
                <span>
                  <span className="mono text-[17px] font-semibold tabular-nums">{priceSign}{fmtPrice(stats.last)}{priceTail}</span>
                  <span className={`tok__chg ml-2 !text-[12px] ${chgClass}`}>{chgLabel}</span>
                </span>
              ) : (
                <span className="mono text-[12px] text-[color:var(--muted-2)]">Loading the price…</span>
              )}
              <a
                href={`/t/${pair.symbol}`}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[13px] text-[color:var(--muted)]"
              >
                Full chart <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
            {/* The engine, sized for a phone: drawings on a level still SEND
                their ask through act() (chip-send contract). */}
            <MarketChart symbol={pair.symbol} height={300} onStats={setStats} onAsk={act} />
            <p className="mono mt-2 text-[10px] uppercase tracking-widest text-[color:var(--muted-2)]">sends the ask · your wallet signs</p>
          </div>
        )}
      </Sheet>
    )
  }

  // Entrance ONLY — an exit animation strands the invisible backdrop over the
  // whole page when rAF starves (busy real tabs, not just headless: the App
  // Mode ghost-panel lesson), and a stranded backdrop eats every click. Close
  // is instant unmount.
  return createPortal(
    <>
      {chartDetail && pair && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-[8vh] backdrop-blur-sm"
          onClick={close}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${pair.label} live chart`}
            className="jobdetail__panel w-full max-w-2xl rounded-2xl border border-[var(--line-2)] shadow-[0_24px_64px_rgba(0,0,0,0.35)]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* header */}
            <div className="flex items-center gap-2.5 border-b border-[var(--line)] px-4 pb-2.5 pt-3.5">
              <TokenIcon symbol={pair.symbol} size={24} {...markWhere} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="text-[13px] font-medium">{pair.label}</span>
                  <span className="mono text-[9.5px] uppercase tracking-wider text-[color:var(--muted-2)]">{feedLabel}</span>
                </div>
              </div>
              {stats?.last != null && (
                <div className="mr-1 text-right">
                  <span className="mono text-[15px] font-semibold tabular-nums">{priceSign}{fmtPrice(stats.last)}{priceTail}</span>
                  <span className={`tok__chg ml-2 !text-[11px] ${chgClass}`}>{chgLabel}</span>
                </div>
              )}
              <a
                href={`/t/${pair.symbol}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open the full chart page"
                title="Open the full chart page"
                className="grid h-7 w-7 place-items-center rounded-lg text-[color:var(--muted)] transition-colors hover:bg-[var(--surf-1)] hover:text-white [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <button
                onClick={close}
                aria-label="Close"
                className="grid h-7 w-7 place-items-center rounded-lg text-[color:var(--muted)] transition-colors hover:bg-[var(--surf-1)] hover:text-white [@media(hover:none)]:h-10 [@media(hover:none)]:w-10 [@media(hover:none)]:-mr-1.5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 px-4 py-3">
              {/* The engine: drawings on a level SEND their ask through the same
                  act() path the chips below use (chip-send contract). */}
              <MarketChart symbol={pair.symbol} height={340} onStats={setStats} onAsk={act} />

              {/* act on it — a chip click sends the ask; the wallet signs */}
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--line)] pt-2.5">
                {/* No venue can fill it, no button (lib/trade-venue-gate). */}
                {canTradeAsk(`Buy $50 of ${pair.symbol}`, tradable) && (
                <button
                  onClick={() => act(`Buy $50 of ${pair.symbol}`)}
                  className="rounded-lg border border-[var(--line-2)] px-2.5 py-1.5 text-[11px] font-medium text-[color:var(--accent)] transition-colors hover:bg-white/[0.04] [@media(hover:none)]:min-h-10 [@media(hover:none)]:text-[12px]"
                >
                  Buy {pair.symbol}
                </button>
                )}
                {/* Nothing to sell, no Sell: only a wallet that holds it (lib/sell-gate). */}
                {canSellAsk(`Sell $50 of ${pair.symbol}`, held) && canTradeAsk(`Sell $50 of ${pair.symbol}`, tradable) && (
                  <button
                    onClick={() => act(`Sell $50 of ${pair.symbol}`)}
                    className="rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-[11px] text-[color:var(--muted)] transition-colors hover:text-white [@media(hover:none)]:min-h-10 [@media(hover:none)]:text-[12px]"
                  >
                    Sell {pair.symbol}
                  </button>
                )}
                <span className="mono ml-auto text-[9.5px] uppercase tracking-widest text-[color:var(--muted-2)]">
                  {isChainCoinPair(pair) ? 'pool price · here to read · no trade built' : lookOnly ? 'index data · delayed · here to read' : 'sends the ask · your wallet signs'}
                </span>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </>,
    document.body,
  )
}
