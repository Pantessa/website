'use client'

// MarketChart — the chart that executes. TradingView's open-source engine
// (lightweight-charts, Apache-2.0 — attribution rendered under the chart,
// as the licence requires) drawing the same /api/charts/candles series the
// hand-rolled CandleChart draws, plus everything a trading chart needs and
// a screenshot never has: drawings that become orders, news pinned to bars,
// overlays computed from the bars on screen, and — for Robinhood Chain
// stocks — the POOL price next to the tape.
//
// Theme: the canvas reads the site's CSS tokens (--accent / --sell / --fg /
// --bg / --line / --muted-2) at mount and re-reads them on every theme flip
// (the bootstrap script owns html[data-theme]; a MutationObserver watches
// it). CandleChart.tsx stays for OG cards / server render.
//
// Contracts it speaks:
//   state / onStateChange  — lib/chart-state (COMM stores it on posts)
//   markers                — { t, label, url? }[] (COMM feeds /api/news)
//   onAsk                  — the chip-send path (ChartOverlay's onAsk); with
//                            no onAsk the chips become prefill links
//   onStats                — the header numbers, same shape as CandleChart

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  PriceScaleMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Logical,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import { ChartCandlestick, ChevronsRight, Layers2, Magnet, Minus, MousePointer2, Plus, RectangleHorizontal, Redo2, RotateCcw, Rows3, Ruler, ScrollText, Scaling, SeparatorVertical, Share2, StickyNote, SquareDashedMousePointer, Swords, Trash2, TrendingUp, Undo2, Grid3x3 } from 'lucide-react'
import { CHART_TFS, DEFAULT_CHART_TF, chartPairFor, chartUnitOf, isHip3Pair, isLookOnlyPair, isPrintTf, sourceHasTf, tfsForSource, type Candle, type ChartTf } from '@/lib/charts'
import { COIN_LOOK_VENUE } from '@/lib/robinhood-coins'
import { PRINT_KEEP_MS, applyPrint, barsFromPrints, chartLiveFeed, livePriceStats, pickLivePrice, printOf, seedThenPrints, tailIsLive, tailWords, type LiveSources, type Print } from '@/lib/chart-live'
import { topQuoteKey, type DepthVenue } from '@/lib/depth'
import { bookProductFor, openTopOfBook } from '@/lib/depth-feed'
import { publishTopQuote } from '@/lib/top-quote'
import { syncTfParam } from '@/lib/markets'
import type { TapeFill } from '@/lib/tape'
import { openDuneTape, type FeedStatus } from '@/lib/tape-feed'
import { newLineId, serializeChartState, type ChartLine, type ChartState } from '@/lib/chart-state'
import { composeLineActions, composeZoneActions, missingActionNote, type LineActionOffer } from '@/lib/chart-actions'
import { bollinger, ema, hasVolume, mergeHistory, onWindow, OVERLAYS, prependHistory, sma, vwap, type LinePoint, type OverlayKey } from '@/lib/chart-indicators'
import { PRINT_BAR_SPACING, clampToFirstBar, engineRightOffset, fitMarginBars, printOpeningView, wantsOlderBars } from '@/lib/chart-viewport'
import { equitySession, extendedRuns, FRAME_SEC, sessionsApply, type EquitySession } from '@/lib/chart-sessions'
import { poolPremiumPct, type PoolPrice } from '@/lib/pool-price-shape'
import { fmtPrice, type ChartStats } from '@/components/CandleChart'
import '@/components/markets/look.css'
import { readTokens, type Tokens } from './chart-tokens'
import DrawingLayer, { type ChartGeom } from './DrawingLayer'
import ChartShare from './ChartShare'
import { emptyUndo, nearestOhlc, recordUndo, redo as redoLines, toolForKey, undo as undoLines, type DrawTool, type UndoStacks } from '@/lib/chart-draw'
import { wheelScale, type FocusView } from '@/lib/chart-focus'
import { composeShareImage } from '@/lib/chart-share'
import { SessionBands } from './session-bands'
import { fillLabel, type FillMarker } from '@/lib/chart-fills'
import { useChartHover } from '@/lib/markets-ai-hover'
import { seriesVar } from '@/lib/markets-look'
import { VolumeProfile } from './volume-profile'
import ChartLegend from './ChartLegend'
import { awayFromLive, chartKey, markPlusHintSeen, plusHintSeen, tidyPrice, zoomedFrom } from '@/lib/chart-legend'
import FrontBoard from './FrontBoard'
import HeatView, { useHeatYear } from './PositionHeat'
import TheWall, { marginBarsFor, type WallStatus } from './TheWall'
import { rememberWallHidden, wallHiddenHere, withWall } from '@/lib/wall'
import { parseBoardParam, parseViewParam, syncViewParam, type BoardMode, type ChartView } from '@/lib/markets'
import { hasPerpCold } from '@/lib/symbol-venues'
import DepthChart from './DepthChart'
import TapeView from './TapeView'
import { DEFAULT_DEPTH_SETTINGS, parseDepthSettings, type DepthSettings } from '@/lib/depth'
import { canSellAsk, heldChainIdsOf } from '@/lib/sell-gate'
import { useHeld } from '@/lib/use-held'
import { canTradeAsk } from '@/lib/trade-venue-gate'
import { useTradable } from '@/lib/use-tradable'

const POLL_MS: Record<ChartTf, number> = { '10s': 30_000, '1m': 5_000, '15m': 8_000, '1h': 15_000, '4h': 20_000, '1d': 30_000 }
const POOL_POLL_MS = 30_000
/** The header re-states a live price (the book's center, a print) at most this often (ms). */
const LIVE_EMIT_MS = 250
/** Bars the chart holds for one symbol + frame: the live window (180), its
 *  warm-up (200), and the older pages a zoom-out pulls in. Past it the chart
 *  stops paging, and a zoom-out stops where every drawn bar fits the plot. */
const HISTORY_CAP = 2_200
/** A print frame's window: three minutes of second bars (MAX_CANDLES's twin). */
const PRINT_WINDOW = 180
/** How often a print frame re-reads the venue's trade tape until Dune's first print takes over. */
const VENUE_TRADES_POLL_MS = 5_000
/** At the cap the oldest bars stay off the canvas as the rolling lines'
 *  warm-up, so an SMA 200 still starts at the first candle on screen. Only a
 *  feed with nothing older shows a line starting partway in. */
const CAP_WARMUP = 200
/** A missing warm-up (the deep feed missed) is asked for again at most this often. */
const WARMUP_RETRY_MS = 60_000
/** A failed older page is asked for again after this long. */
const PAGE_RETRY_MS = 5_000
/** The right margin, in bars, between the latest candle and the price scale. */
const RIGHT_OFFSET = 4
// The loading state: ghost bars on a fixed walk ([height %, top %]), so the
// plot has its shape before the first candle (never a line of text in a box).
const SKELETON_BARS: [number, number][] = Array.from({ length: 36 }, (_, i) => {
  const drift = 46 - 26 * Math.sin(i / 5.2) - i * 0.35
  const wobble = 7 * Math.sin(i * 1.9) + 4 * Math.cos(i * 0.7)
  return [Math.round(9 + 7 * Math.abs(Math.sin(i * 2.3))), Math.round(Math.max(6, Math.min(74, drift + wobble)))]
})
/** A stock's extended-hours candles draw at this share of the up/down color:
 *  present and readable, a step behind the regular session's. */
const QUIET_CANDLE_ALPHA = 0.5

export interface ChartMarker {
  /** Unix seconds — pinned to the last bar that opened at or before it. */
  t: number
  label: string
  url?: string
}

export interface MarketChartProps {
  symbol: string
  /** Fixed pixel height, or 'fill' to take the flex parent's remaining space. */
  height?: number | 'fill'
  defaultTf?: ChartTf
  /** Mirror the frame into `?tf=` as it changes (the symbol page only). */
  urlTf?: boolean
  /** Initial / replayed drawings. Re-applied whenever a DIFFERENT state
   *  arrives (a fork), never on the echo of our own onStateChange. */
  state?: ChartState | null
  onStateChange?: (s: ChartState) => void
  markers?: ChartMarker[]
  /** Chip-send: a level's chip SENDS this ask. Absent → prefill links. */
  onAsk?: (ask: string) => void
  /** Prefill link builder when there is no send path (default /chat?prompt=). */
  askHref?: (ask: string) => string
  onStats?: (s: ChartStats) => void
  controlsRight?: ReactNode
  resizeKey?: string | number | boolean
  /** Drawing tools on (default) or a read-only replay (a post's chart). */
  tools?: boolean
  /** Dollar size for the level chips (default $25). */
  actionUsd?: number
  /** Overlays lit at mount. */
  defaultOverlays?: OverlayKey[]
  /** The visible window (bar open times + frame) after every range change —
   *  the AI lane reads "what's on screen" off it. Throttled to one per frame. */
  onViewport?: (v: { from: number; to: number; tf: ChartTf }) => void
  /** A second symbol drawn as a % line on the LEFT scale — indexed to the
   *  first bar on screen (the engine's percentage mode), so two tapes with
   *  different prices compare honestly. Same frame as the chart. */
  compare?: string | null
  /** The connected wallet's own signed executions on this symbol — a receipt
   *  glyph per fill on its bar, in the venue's series ink (lib/chart-fills). */
  fills?: FillMarker[]
  /** Drawn over the plot, inside the canvas wrapper — so it positions against
   *  the plot and the time axis, never the footer, whose height changes (a
   *  stock's session legend wraps it to two lines). Must be
   *  pointer-transparent: the chart keeps its gestures. The landing's
   *  rehearsal strip rides here. */
  overlay?: ReactNode
  /** Offer the chart's other views beside the candles (the symbol page):
   *  the Depth chart on the switch, the Battlefield by its `?view=` deep
   *  link. The candles are always the view a chart opens on. */
  battlefield?: boolean
  /** The Depth chart's act: a level clicked → aim the page's order ticket
   *  at a limit order resting at that price (lib/order-size useOrderAim). */
  onLimit?: (side: 'buy' | 'sell', price: number) => void
  /** A view was picked on the switch (ChartMount hands "Candles" back to
   *  the Advanced chart where the build has it). */
  onView?: (view: ChartView) => void
}

interface CandlesResponse {
  symbol: string
  label: string | null
  source: string | null
  feed?: string | null
  tf: ChartTf
  candles: Candle[]
  /** ?warmup=1 only: the bars before `candles`, for the rolling lines. */
  warmup?: Candle[]
  last?: number | null
  changePct24h?: number | null
  error?: string
}

/** ?before= — one older page: the bars that opened before `before`. */
interface OlderPageResponse {
  feed?: string | null
  older?: Candle[]
  /** The feed holds nothing older. Absent on a retryable miss. */
  exhausted?: boolean
  error?: string
}


/** Wick ink relative to the body ("luminous cores, quiet wicks"). */
const WICK_ALPHA = 0.62

const alpha = (hex: string, a: number) => `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}`

/**
 * The ink of a plotted handle's call on the built-in chart, read from the mark's own label (the verdict's glyph leads
 * it): the market's green for a call that came true, its red for a miss, gold for "too early to say", grey for no real
 * move. Null for any other marker (a news item).
 */
function calledInk(label: string, tokens: { up: string; down: string; muted: string }): string | null {
  const glyph = label.trimStart().charAt(0)
  if (glyph === '\u2713') return tokens.up
  if (glyph === '\u2715') return tokens.down
  if (glyph === '?') {
    try {
      const gold = getComputedStyle(document.documentElement).getPropertyValue('--gold').trim()
      return gold || tokens.muted
    } catch {
      return tokens.muted
    }
  }
  if (glyph === '\u2013') return tokens.muted
  return null
}

/** Nearest-bar snap for markers: the last bar opened at or before t. */
function barTimeFor(candles: Candle[], t: number): number | null {
  if (!candles.length) return null
  if (t <= candles[0].t) return candles[0].t
  let lo = 0
  let hi = candles.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (candles[mid].t <= t) lo = mid
    else hi = mid - 1
  }
  return candles[lo].t
}

/** Time → fractional logical index (the engine's x space), extrapolated
 *  past both ends with the bar width so off-screen endpoints still map. */
function timeToLogical(candles: Candle[], t: number): number | null {
  const n = candles.length
  if (n === 0) return null
  const bar = n > 1 ? Math.max(1, candles[n - 1].t - candles[n - 2].t) : 3600
  if (t <= candles[0].t) return (t - candles[0].t) / bar
  if (t >= candles[n - 1].t) return n - 1 + (t - candles[n - 1].t) / bar
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (candles[mid].t <= t) lo = mid
    else hi = mid - 1
  }
  const span = Math.max(1, candles[lo + 1].t - candles[lo].t)
  return lo + (t - candles[lo].t) / span
}

function logicalToTime(candles: Candle[], l: number): number | null {
  const n = candles.length
  if (n === 0) return null
  const bar = n > 1 ? Math.max(1, candles[n - 1].t - candles[n - 2].t) : 3600
  if (l <= 0) return Math.round(candles[0].t + l * bar)
  if (l >= n - 1) return Math.round(candles[n - 1].t + (l - (n - 1)) * bar)
  const i = Math.floor(l)
  const span = Math.max(1, candles[i + 1].t - candles[i].t)
  return Math.round(candles[i].t + (l - i) * span)
}

const toLineData = (pts: LinePoint[]) => pts.filter((p) => p.v !== null).map((p) => ({ time: p.t as UTCTimestamp, value: p.v as number }))

export default function MarketChart({
  symbol,
  height: heightProp = 360,
  defaultTf = DEFAULT_CHART_TF,
  urlTf = false,
  state,
  onStateChange,
  markers,
  onAsk,
  askHref,
  onStats,
  controlsRight,
  resizeKey,
  tools = true,
  actionUsd,
  defaultOverlays,
  onViewport,
  compare,
  fills,
  overlay,
  battlefield: battlefieldProp = false,
  onLimit,
  onView,
}: MarketChartProps) {
  const onViewRef = useRef(onView)
  onViewRef.current = onView
  const fill = heightProp === 'fill'
  const pair = useMemo(() => chartPairFor(symbol), [symbol])
  // A look-only index (lib/charts isLookOnlyPair) has no book, no prints and
  // no positions: the Depth, Tape and Heatmap views and the Wall never mount
  // for it, whatever the page asks.
  const lookOnly = isLookOnlyPair(pair)
  const battlefield = battlefieldProp && !lookOnly
  // A level's price as the page prints it: dollars for a token, the bare
  // number for an index level or a yield.
  const levelPrefix = chartUnitOf(pair) === 'usd' ? '$' : ''
  // The crosshair's "+" is wired once per chart: it reads this, not a stale closure.
  const lookOnlyRef = useRef(lookOnly)
  lookOnlyRef.current = lookOnly
  const [tf, setTf] = useState<ChartTf>(state?.tf ?? defaultTf)
  // The live tail (lib/chart-live): Dune's prints of this instrument move
  // the engine's LAST bar between polls on 1m · 15m · 1H; the venue's own
  // bar lands over it on the next poll. The status prints in the foot.
  const [tailStatus, setTailStatus] = useState<FeedStatus>('idle')
  const tailRef = useRef<Candle | null>(null)
  const printLineRef = useRef<IPriceLine | null>(null)
  // A PRINT frame (10s): the bars are built from the prints alone — the
  // relay's backfill plus every live print — and re-derived once a second
  // so the lines and the volume follow; the venue is polled for the header's
  // numbers only. No venue serves a second bar.
  const printFrame = isPrintTf(tf)
  const printsRef = useRef<TapeFill[]>([])
  // …and the HISTORY before Dune's first print: the venue's own trade tape
  // (/api/charts/trades), so the frame opens full instead of waiting minutes
  // for a thin coin's next print (lib/chart-live seedThenPrints).
  const venuePrintsRef = useRef<Print[]>([])
  const rebuildPrintsRef = useRef<() => void>(() => {})
  /** The frame is a shareable address on the symbol page (`?tf=`). */
  useEffect(() => {
    if (urlTf) syncTfParam(tf, DEFAULT_CHART_TF)
  }, [tf, urlTf])
  const [data, setData] = useState<CandlesResponse | null>(null)
  const [stale, setStale] = useState(false)
  const [tokens, setTokens] = useState<Tokens | null>(null)
  const [overlays, setOverlays] = useState<Set<OverlayKey>>(() => new Set(defaultOverlays ?? []))
  // The rolling lines' history: the warm-up plus every polled window merged in.
  const [history, setHistory] = useState<Candle[]>([])
  const [lines, setLines] = useState<ChartLine[]>(state?.lines ?? [])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tool, setTool] = useState<DrawTool>('none')
  // The magnet: trend / fib ends and notes take the bar's O/H/L/C (default on).
  const [magnet, setMagnet] = useState(true)
  // The price axis is scaled by hand (a focus, a wheel over the axis, an axis
  // drag) rather than fitted to the bars on screen. The engine owns the mode
  // (priceScale autoScale); this mirrors it for the "auto" pill and Esc.
  const [scaleManual, setScaleManual] = useState(false)
  const syncScale = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    const manual = chart.priceScale('right').options().autoScale === false
    setScaleManual((cur) => (cur === manual ? cur : manual))
  }, [])
  const syncScaleRef = useRef(syncScale)
  syncScaleRef.current = syncScale
  // Undo: every finished edit records the lines it replaced; a drag records once.
  const [undoStacks, setUndoStacks] = useState<UndoStacks>(emptyUndo)
  const [shareOpen, setShareOpen] = useState(false)
  const [geomTick, setGeomTick] = useState(0)
  const [pool, setPool] = useState<PoolPrice | null>(null)
  const [noteDraft, setNoteDraft] = useState<{ t: number; price: number; text: string } | null>(null)
  // The other views: the Depth chart (DepthChart, 2026-10-13) on the switch,
  // the Battlefield (FrontBoard) by its deep link. Never remembered: every
  // chart opens on its candles.
  const [view, setView] = useState<ChartView>('candles')
  // The board the Battlefield shows; null = its own default. `?view=battlefield&board=spot`
  // opens straight onto it (a shared link), and the switch mirrors into the URL.
  const [board, setBoard] = useState<BoardMode | null>(null)
  // The Depth view's window · unit · overlay: read from the URL on mount and
  // mirrored on every switch, so a shared link opens on the exact picture.
  const [depthSettings, setDepthSettings] = useState<DepthSettings>(DEFAULT_DEPTH_SETTINGS)
  // The Wall on the right margin needs room: while it draws, the chart keeps
  // enough bars right of the last candle for its pixels (lib/wall
  // marginBarsFor) instead of RIGHT_OFFSET. The margin is a bar count in the
  // engine, so every range change re-asks at the current bar spacing.
  const [wallStatus, setWallStatus] = useState<WallStatus | null>(null)
  const wallOn = battlefield && view === 'candles' && overlays.has('wall')
  // Hidden by hand stays hidden on this browser (Nate, 2026-11-04: "a trash
  // to get rid of it and a way to add it back on"). Read after mount, in the
  // same commit as the theme tokens, so the Wall never mounts to be removed;
  // the trash and the WALL chip both write it, a reset does not.
  useEffect(() => {
    if (battlefield && wallHiddenHere()) setOverlays((cur) => (cur.has('wall') ? withWall(cur, false) : cur))
  }, [battlefield])
  // The trash's receipt: "hidden" with Undo where the key was, for a moment.
  const [wallNote, setWallNote] = useState(false)
  const setWall = useCallback((on: boolean, note = false) => {
    setOverlays((cur) => withWall(cur, on))
    rememberWallHidden(!on)
    setWallNote(!on && note)
  }, [])
  const hideWall = useCallback(() => setWall(false, true), [setWall])
  const indRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!wallNote) return
    // A phone scrolls the overlay row sideways: bring the WALL chip into it.
    const row = indRef.current
    const chip = row?.querySelector<HTMLElement>('[data-overlay="wall"]')
    if (row && chip && row.scrollWidth > row.clientWidth) {
      const r = row.getBoundingClientRect()
      const c = chip.getBoundingClientRect()
      row.scrollTo({ left: row.scrollLeft + (c.left - r.left) - (row.clientWidth - c.width) / 2, behavior: 'smooth' })
    }
    const t = setTimeout(() => setWallNote(false), 9_000)
    return () => clearTimeout(t)
  }, [wallNote])
  const wallPxRef = useRef(0)
  wallPxRef.current = wallOn && wallStatus?.active ? wallStatus.px : 0
  const marginRef = useRef(RIGHT_OFFSET)
  const drawnRef = useRef(0) // bars in the engine's series right now
  const syncMargin = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    const ts = chart.timeScale()
    const want = marginBarsFor(wallPxRef.current, ts.options().barSpacing, RIGHT_OFFSET)
    // The memory alone lied: the engine drops an offset written in the same
    // frame as a range write (the guard's fit, the opening view, a zoom key),
    // and the Wall's margin stayed at a zoomed-out count for good
    // (2026-10-13). Ask the engine what it holds before trusting the memory.
    const view = ts.getVisibleLogicalRange()
    const held = view ? engineRightOffset(view, drawnRef.current) : null
    if (want === marginRef.current && (held === null || Math.abs(held - want) < 1)) return
    marginRef.current = want
    chart.applyOptions({ timeScale: { rightOffset: want } })
  }, [])
  const syncMarginRef = useRef(syncMargin)
  syncMarginRef.current = syncMargin
  useEffect(() => {
    syncMargin()
  }, [wallOn, wallStatus, syncMargin])
  const viewMirroredRef = useRef(false)
  useEffect(() => {
    if (!battlefield) return
    const v = parseViewParam(window.location.search)
    const b = parseBoardParam(window.location.search)
    if (v !== 'candles') setView(v)
    if (b) setBoard(b)
    setDepthSettings(parseDepthSettings(window.location.search))
  }, [battlefield])
  useEffect(() => {
    if (!battlefield) return
    if (!viewMirroredRef.current) {
      viewMirroredRef.current = true
      return
    }
    syncViewParam(view, view === 'field' ? board : null, view === 'depth' ? depthSettings : null)
  }, [battlefield, view, board, depthSettings])

  // The newest bar has left the view: the plot offers a way back ("Live").
  const [away, setAway] = useState(false)
  // The "+" on the price axis follows the crosshair. Its place and price are
  // written straight to the DOM (a pointer move must not re-render the chart).
  const plusRef = useRef<HTMLButtonElement | null>(null)
  const plusPriceRef = useRef<number | null>(null)
  // Keys act on the chart the pointer is over (or the one holding focus).
  const overRef = useRef(false)
  // The one-line pointer to the "+" shows until it has been used once.
  const [plusHint, setPlusHint] = useState<string | null>(null)

  const wrapRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const overlayRefs = useRef<Map<string, ISeriesApi<'Line'>>>(new Map())
  const markerApiRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  // The extended-hours shading on a stock's intraday frames (lib/chart-sessions).
  const bandsRef = useRef<SessionBands | null>(null)
  const vpRef = useRef<VolumeProfile | null>(null)
  const compareRef = useRef<ISeriesApi<'Line'> | null>(null)
  const [cmp, setCmp] = useState<{ symbol: string; tf: ChartTf; candles: Candle[] } | null>(null)
  const poolLineRef = useRef<IPriceLine | null>(null)
  const hLineRefs = useRef<Map<string, IPriceLine>>(new Map())
  // Every bar the chart holds, for the engine callbacks (hover/click time, the viewport guard).
  const barsRef = useRef<Candle[]>([])
  const onStatsRef = useRef(onStats)
  onStatsRef.current = onStats
  // THE HEADER IS THE BOOK'S CENTER (2026-11-10; it followed the prints from
  // 2026-10-20). What the header can follow — the venue's mid (the light
  // top-of-book feed, or the depth view's own MID while it draws), the
  // newest print — stamped with the symbol it was read for, so a soft
  // navigation never paints one coin's price under another's name. The poll
  // still brings the 24h change, the label and the feed; lib/chart-live
  // pickLivePrice decides, livePriceStats re-bases the change. One trailing
  // timer: a busy book re-states the header at most four times a second.
  const symRef = useRef(pair?.symbol ?? symbol)
  symRef.current = pair?.symbol ?? symbol
  const liveRef = useRef<{ sym: string; book: number | null; depth: number | null; print: LiveSources['print'] }>({ sym: '', book: null, depth: null, print: null })
  const depthOnRef = useRef(false)
  const emittedStatsRef = useRef<{ sym: string; stats: ChartStats } | null>(null)
  const liveEmitRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** This symbol's sources (a new symbol starts with none). */
  const liveOf = useCallback(() => {
    if (liveRef.current.sym !== symRef.current) liveRef.current = { sym: symRef.current, book: null, depth: null, print: null }
    return liveRef.current
  }, [])
  /** The price the header shows now, or null (the poll's close stands). */
  const livePrice = useCallback(() => {
    const l = liveOf()
    // In the depth view the header is the MID the chart draws, to the digit.
    const mid = depthOnRef.current && l.depth != null ? l.depth : l.book
    return pickLivePrice({ mid, print: l.print }, Date.now())
  }, [liveOf])
  const emitPollStats = useCallback((s: ChartStats) => {
    const p = livePrice()
    const next = p != null && s.last != null ? livePriceStats(s, p) : s
    emittedStatsRef.current = { sym: symRef.current, stats: next }
    onStatsRef.current?.(next)
  }, [livePrice])
  const scheduleLive = useCallback(() => {
    if (liveEmitRef.current) return
    liveEmitRef.current = setTimeout(() => {
      liveEmitRef.current = null
      const prev = emittedStatsRef.current
      // Nothing to re-state until this symbol's poll has named its change.
      if (!prev || prev.sym !== symRef.current) return
      const p = livePrice()
      if (p == null) return
      const next = livePriceStats(prev.stats, p)
      if (next === prev.stats) return
      emittedStatsRef.current = { sym: prev.sym, stats: next }
      onStatsRef.current?.(next)
    }, LIVE_EMIT_MS)
  }, [livePrice])
  const emitLivePrice = useCallback((price: number) => {
    if (!(price > 0)) return
    liveOf().print = { price, at: Date.now() }
    scheduleLive()
  }, [liveOf, scheduleLive])
  /** A venue mid for `sym` (null = that feed dropped). A late call for a
   *  symbol the chart has left is dropped. */
  const emitMid = useCallback((kind: 'book' | 'depth', sym: string, mid: number | null) => {
    if (sym !== symRef.current) return
    liveOf()[kind] = mid != null && mid > 0 ? mid : null
    scheduleLive()
  }, [liveOf, scheduleLive])
  const onDepthMid = useCallback((sym: string, mid: number | null) => emitMid('depth', sym, mid), [emitMid])
  useEffect(() => () => {
    if (liveEmitRef.current) clearTimeout(liveEmitRef.current)
  }, [])
  const linesRef = useRef(lines)
  linesRef.current = lines
  const undoRef = useRef(undoStacks)
  undoRef.current = undoStacks
  const markUndo = useCallback(() => setUndoStacks((u) => recordUndo(u, linesRef.current)), [])
  /** A finished edit: remember what it replaced, then apply it. */
  const edit = useCallback(
    (next: ChartLine[]) => {
      markUndo()
      setLines(next)
    },
    [markUndo],
  )
  const stepUndo = useCallback((dir: 'undo' | 'redo') => {
    const r = dir === 'undo' ? undoLines(undoRef.current, linesRef.current) : redoLines(undoRef.current, linesRef.current)
    if (!r) return
    setUndoStacks(r.stacks)
    setLines(r.lines)
    setSelectedId(null)
  }, [])
  // Aim the chart at a box (both axes) or at a drawing (the price axis).
  // The price axis enters the engine's MANUAL mode at that range, so every
  // gesture the engine already has keeps working on it: a vertical drag
  // pans, an axis drag scales, a double-click on the axis fits again.
  const focusView = useCallback((view: FocusView | { price: FocusView['price'] }) => {
    const chart = chartRef.current
    if (!chart) return
    if ('logical' in view) chart.timeScale().setVisibleLogicalRange({ from: view.logical.from as Logical, to: view.logical.to as Logical })
    chart.priceScale('right').setVisibleRange({ from: view.price.from, to: view.price.to })
    setScaleManual(true)
    setGeomTick((n) => n + 1)
  }, [])
  const resetScale = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    chart.priceScale('right').setAutoScale(true)
    setScaleManual(false)
    setGeomTick((n) => n + 1)
  }, [])
  const lastEmittedRef = useRef<string | null>(null)
  const lastAppliedRef = useRef<string | null>(state ? serializeChartState(state) : null)
  const markersRef = useRef(markers)
  markersRef.current = markers
  // The symbol:tf on screen — a response for one the chart already left is dropped.
  const keyRef = useRef('')
  const warmRef = useRef<{ key: string; warmed: boolean; triedAt: number; inflight: boolean }>({ key: '', warmed: false, triedAt: 0, inflight: false })
  // Older pages for the frame on screen: one in flight, a failed one waits
  // PAGE_RETRY_MS, and `exhausted` (nothing older, or a full history) ends it.
  const pageRef = useRef<{ key: string; loading: boolean; exhausted: boolean; retryAt: number; lastBefore: number | null }>({ key: '', loading: false, exhausted: false, retryAt: 0, lastBefore: null })
  const historyRef = useRef<Candle[]>([])
  historyRef.current = history
  // The feed that drew the live window: a page from any other tape is dropped.
  const feedRef = useRef<string | null>(null)

  const candles = data?.candles ?? []
  // What the engine draws (`bars`) and what the rolling lines read
  // (`lineSrc`): every held bar (older pages, the warm-up, the merged polls)
  // once the history spans the live window, the window alone until then. At
  // the cap the oldest CAP_WARMUP stay off the canvas but in the lines.
  const { bars, lineSrc } = useMemo(() => {
    const covers = history.length > 0 && candles.length > 0 && history[0].t <= candles[0].t && history[history.length - 1].t >= candles[candles.length - 1].t
    if (!covers) return { bars: candles, lineSrc: candles }
    return { bars: history.length >= HISTORY_CAP ? history.slice(CAP_WARMUP) : history, lineSrc: history }
  }, [history, candles])
  barsRef.current = bars
  const last = candles.length ? candles[candles.length - 1].c : null

  // ── Theme tokens (mount + every flip) ─────────────────────────────────────
  useEffect(() => {
    setTokens(readTokens())
    const mo = new MutationObserver(() => setTokens(readTokens()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onMq = () => setTokens(readTokens())
    mq.addEventListener?.('change', onMq)
    return () => {
      mo.disconnect()
      mq.removeEventListener?.('change', onMq)
    }
  }, [])

  // ── Candles ───────────────────────────────────────────────────────────────
  // The viewport guard. Every visible-range change (a zoom, a pan, a resize,
  // bars landing) runs it once, after the engine settles and before it
  // paints: the plot never shows time before the first held bar
  // (clampToFirstBar), and while less than a screen of held bars sits left
  // of the view the chart asks for an older page (wantsOlderBars). The why
  // is in lib/chart-viewport.
  const loadOlderRef = useRef<() => Promise<void>>(async () => {})
  const guardQueuedRef = useRef(false)
  // The visible window as bar open times, once per animation frame at most.
  const tfRef = useRef(tf)
  tfRef.current = tf
  const viewportRafRef = useRef<number | null>(null)
  const onViewportRef = useRef(onViewport)
  onViewportRef.current = onViewport
  const emitViewport = useCallback(
    (view: { from: number; to: number }) => {
      if (!onViewportRef.current || viewportRafRef.current != null) return
      viewportRafRef.current = requestAnimationFrame(() => {
        viewportRafRef.current = null
        const bars = barsRef.current
        if (!bars.length || !onViewportRef.current) return
        const lo = Math.max(0, Math.min(bars.length - 1, Math.floor(view.from)))
        const hi = Math.max(0, Math.min(bars.length - 1, Math.ceil(view.to)))
        onViewportRef.current({ from: bars[lo].t, to: bars[hi].t, tf: tfRef.current })
      })
    },
    [],
  )
  const requestGuard = useCallback(() => {
    if (guardQueuedRef.current) return
    guardQueuedRef.current = true
    queueMicrotask(() => {
      guardQueuedRef.current = false
      const chart = chartRef.current
      const drawn = drawnRef.current
      if (!chart || drawn === 0) return
      const ts = chart.timeScale()
      const view = ts.getVisibleLogicalRange()
      if (!view) return
      // A print frame holds the relay's minutes and nothing older: nothing
      // to page, and a zoom-out past its first print shows the time before
      // it EMPTY — never a fit onto a handful of bars (lib/chart-viewport
      // printOpeningView). The right edge is the engine's.
      if (isPrintTf(tfRef.current)) {
        emitViewport(view)
        return
      }
      let clamped = clampToFirstBar(view, drawn, marginRef.current)
      if (clamped && clamped.to === drawn - 1 + marginRef.current) {
        // The fit: every held bar plus the Wall's room at the FITTED spacing
        // (fitMarginBars), not at the zoomed-out one the view is leaving.
        const margin = fitMarginBars(drawn, RIGHT_OFFSET, wallPxRef.current, ts.width())
        marginRef.current = margin
        clamped = { from: 0, to: drawn - 1 + margin }
      }
      if (clamped) ts.setVisibleLogicalRange({ from: clamped.from as Logical, to: clamped.to as Logical })
      if (wantsOlderBars(clamped ?? view, drawn)) void loadOlderRef.current()
      emitViewport(clamped ?? view)
    })
  }, [emitViewport])

  // Warm-up: the bars before the window, once per symbol + frame (asked again
  // at most once a minute while the deep feed misses). The rolling lines read
  // them, so an SMA 200 has its 200 bars and every line starts at the first
  // candle instead of `period` bars in. The engine draws them too, off-screen
  // left of the opening view: the first range a zoom-out shows.
  const loadWarmup = useCallback(async () => {
    if (isPrintTf(tf)) return
    const key = `${symbol}:${tf}`
    const w = warmRef.current
    if (w.key === key && (w.warmed || w.inflight || Date.now() - w.triedAt < WARMUP_RETRY_MS)) return
    warmRef.current = { key, warmed: false, triedAt: Date.now(), inflight: true }
    let landed = false
    try {
      const res = await fetch(`/api/charts/candles?symbol=${encodeURIComponent(symbol)}&tf=${tf}&warmup=1`, { cache: 'no-store' })
      if (!res.ok) return
      const d = (await res.json()) as CandlesResponse
      if (keyRef.current !== key || !Array.isArray(d.warmup) || d.candles.length === 0) return
      warmRef.current = { key, warmed: true, triedAt: Date.now(), inflight: false }
      landed = true
      const warmed = [...d.warmup, ...d.candles]
      // Polls that landed first are the newer tape: they win where the two
      // overlap, and the warm-up only adds what is older.
      setHistory((cur) => {
        const m = mergeHistory(warmed, cur, HISTORY_CAP)
        if (m.gap) warmRef.current = { key, warmed: false, triedAt: Date.now(), inflight: false }
        return m.bars
      })
    } catch {
      // The lines draw over the window alone until a retry lands.
    } finally {
      if (warmRef.current.key === key) warmRef.current.inflight = false
      // Older pages wait for the warm-up (it is the first page). One that
      // landed re-runs the guard through the engine's range change; a miss
      // re-runs it here, so paging doesn't wait out the retry minute.
      if (!landed) requestGuard()
    }
  }, [symbol, tf, requestGuard])

  // Older pages: the bars before the first one held, while a zoom-out or a
  // pan nears it. One page at a time, after the warm-up. A feed with nothing
  // older, or a full history, ends the asking, and the guard's clamp then
  // fits what the chart holds.
  const loadOlder = useCallback(async () => {
    const key = `${symbol}:${tf}`
    if (keyRef.current !== key || isPrintTf(tf)) return
    const page = pageRef.current.key === key ? pageRef.current : (pageRef.current = { key, loading: false, exhausted: false, retryAt: 0, lastBefore: null })
    const w = warmRef.current
    if (page.loading || page.exhausted || Date.now() < page.retryAt || (w.key === key && w.inflight)) return
    const held = historyRef.current
    if (held.length === 0 || feedRef.current === null) return
    if (held.length >= HISTORY_CAP) {
      page.exhausted = true
      return
    }
    const before = held[0].t
    // That page already landed; its bars are waiting on a render.
    if (page.lastBefore === before) return
    page.loading = true
    const later = () => {
      page.retryAt = Date.now() + PAGE_RETRY_MS
      window.setTimeout(requestGuard, PAGE_RETRY_MS + 50)
    }
    try {
      const res = await fetch(`/api/charts/candles?symbol=${encodeURIComponent(symbol)}&tf=${tf}&before=${before}`, { cache: 'no-store' })
      const d = (await res.json()) as OlderPageResponse
      if (pageRef.current !== page) return
      // A retryable miss, or a page from another tape (a Yahoo history under
      // a Robinhood window): splice nothing, ask again later.
      if (!res.ok || d.error || !Array.isArray(d.older) || (d.feed ?? null) !== feedRef.current) {
        later()
        return
      }
      const older = d.older
      page.lastBefore = before
      if (d.exhausted || older.length === 0) page.exhausted = true
      if (older.length === 0) return
      setHistory((cur) => {
        // The history moved on (a gap restarted it): this page no longer joins it.
        if (cur[0]?.t !== before) return cur
        const m = prependHistory(older, cur, HISTORY_CAP)
        if (m.full) page.exhausted = true
        return m.bars
      })
    } catch {
      if (pageRef.current === page) later()
    } finally {
      page.loading = false
    }
  }, [symbol, tf, requestGuard])
  loadOlderRef.current = loadOlder

  const load = useCallback(async () => {
    const key = `${symbol}:${tf}`
    try {
      const res = await fetch(`/api/charts/candles?symbol=${encodeURIComponent(symbol)}&tf=${isPrintTf(tf) ? '1m' : tf}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      const d = (await res.json()) as CandlesResponse
      // A response for the symbol or frame the chart just left never paints
      // (nor leaks its bars into the new frame's history).
      if (keyRef.current !== key) return
      if (isPrintTf(tf)) {
        // The bars are the prints'; the venue only names the price and the day's move.
        if (d.candles.length > 0) {
          setStale(false)
          emitPollStats({ last: d.last ?? d.candles[d.candles.length - 1].c, changePct24h: d.changePct24h ?? null, label: d.label, source: d.source, feed: 'dune prints' })
        }
        return
      }
      if (d.candles.length > 0) {
        setData(d)
        feedRef.current = d.feed ?? null
        setStale(false)
        setHistory((cur) => {
          const m = mergeHistory(cur, d.candles, HISTORY_CAP)
          // The tab slept through a whole window: bars in between are gone,
          // so the history restarts from this window, warms up, and pages again.
          if (m.gap) {
            warmRef.current = { key, warmed: false, triedAt: 0, inflight: false }
            pageRef.current = { key, loading: false, exhausted: false, retryAt: 0, lastBefore: null }
          }
          return m.bars
        })
        void loadWarmup()
        emitPollStats({
          last: d.last ?? d.candles[d.candles.length - 1].c,
          changePct24h: d.changePct24h ?? null,
          label: d.label,
          source: d.source,
          feed: d.feed ?? d.source,
        })
      } else if (d.error) {
        setStale(true)
        setData((cur) => cur ?? d)
      }
    } catch {
      if (keyRef.current === key) setStale(true)
    }
  }, [symbol, tf, loadWarmup, emitPollStats])

  // A stock's tape has no minute bar: a 1m frame asked by a URL or a memory falls to 15m.
  useEffect(() => {
    if (pair?.source === 'robinhood' && tf === '1m') setTf('15m')
    // Index data has no minute bar and no print frame: either falls to 15m.
    if (pair?.source === 'index' && !sourceHasTf('index', tf)) setTf('15m')
    // A pool-charted coin is polled: it has every venue frame and no print frame.
    if (pair?.source === 'rhcoin' && !sourceHasTf('rhcoin', tf)) setTf('15m')
  }, [pair?.source, tf])

  useEffect(() => {
    if (!pair) return
    keyRef.current = `${symbol}:${tf}`
    pageRef.current = { key: keyRef.current, loading: false, exhausted: false, retryAt: 0, lastBefore: null }
    feedRef.current = null
    setData(null)
    setHistory([])
    void load()
    const timer = setInterval(() => void load(), POLL_MS[tf])
    return () => clearInterval(timer)
  }, [symbol, tf, pair, load])

  // ── Pool price (Robinhood Chain stocks only) ──────────────────────────────
  useEffect(() => {
    if (pair?.source !== 'robinhood') {
      setPool(null)
      return
    }
    let alive = true
    const tick = async () => {
      try {
        const res = await fetch(`/api/charts/pool-price?symbol=${encodeURIComponent(pair.symbol)}`, { cache: 'no-store' })
        const body = (await res.json()) as { pool: PoolPrice | null }
        if (alive) setPool(body.pool ?? null)
      } catch {
        if (alive) setPool(null)
      }
    }
    void tick()
    const timer = setInterval(() => void tick(), POOL_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [pair])

  // ── Engine lifecycle ──────────────────────────────────────────────────────
  useEffect(() => {
    const el = wrapRef.current
    if (!el || !tokens || !pair) return
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: tokens.bg },
        textColor: tokens.muted2,
        // No in-chart TV logo: the footer below carries the license's
        // attribution (the NOTICE line + a link to tradingview.com) instead.
        attributionLogo: false,
        fontFamily: "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: 10,
      },
      grid: { vertLines: { color: tokens.grid }, horzLines: { color: tokens.grid } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: tokens.crosshair, labelBackgroundColor: tokens.surf }, horzLine: { color: tokens.crosshair, labelBackgroundColor: tokens.surf } },
      rightPriceScale: { borderColor: alpha(tokens.line, 0.6), scaleMargins: { top: 0.08, bottom: 0.22 } },
      // A zoom holds the right edge (the latest bar stays put) instead of the
      // bar under the cursor: a zoom-out from mid-plot used to push the latest
      // candle left into empty time. The left edge is the viewport guard's.
      timeScale: { borderColor: alpha(tokens.line, 0.6), timeVisible: tf !== '1d', secondsVisible: isPrintTf(tf), rightOffset: RIGHT_OFFSET, rightBarStaysOnScroll: true },
      localization: { priceFormatter: (p: number) => fmtPrice(p) },
      handleScale: { axisPressedMouseMove: true },
      // A touch screen shares its scroll with the chart (squad mobile-native,
      // 2026-09-24): a vertical swipe is the SCREEN's, a horizontal one pans
      // the bars, a pinch zooms them. The engine's default claimed every
      // vertical drag and called preventDefault, so on a phone the chart was
      // a 300px dead zone for scrolling (a CDP touch swipe moved the page
      // 0px). `.mkt-chart__engine`'s `touch-action: pan-y` (x402-design.css)
      // is the other half: the browser scrolls natively and never takes a
      // pinch for a page zoom. Mouse input is unaffected.
      handleScroll: { vertTouchDrag: false },
    })
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: tokens.up,
      downColor: tokens.down,
      borderVisible: false,
      // Luminous cores, quiet wicks: the body carries the ink, the wick sits back.
      wickUpColor: alpha(tokens.up, WICK_ALPHA),
      wickDownColor: alpha(tokens.down, WICK_ALPHA),
      priceLineVisible: true,
      priceLineStyle: LineStyle.Dashed,
      lastValueVisible: true,
    })
    const volSeries = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false })
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })
    chartRef.current = chart
    candleRef.current = candleSeries
    volRef.current = volSeries
    markerApiRef.current = createSeriesMarkers(candleSeries, [])
    // The session tint rides the candle series on the engine's bottom layer:
    // under the grid and every candle. The data effect hands it the runs.
    const bands = new SessionBands()
    candleSeries.attachPrimitive(bands)
    bandsRef.current = bands
    const vp = new VolumeProfile()
    candleSeries.attachPrimitive(vp)
    vpRef.current = vp

    const bump = () => setGeomTick((n) => n + 1)
    // Every range change repaints the drawings and runs the viewport guard.
    const hidePlus = () => plusRef.current?.classList.remove('is-on')
    const onRange = () => {
      bump()
      syncMarginRef.current()
      syncScaleRef.current()
      requestGuard()
      const view = chart.timeScale().getVisibleLogicalRange()
      setAway(awayFromLive(view ? (view.to as number) : null, drawnRef.current))
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange)
    const ro = new ResizeObserver(bump)
    ro.observe(el)
    // A wheel over the PRICE AXIS scales the price range about the price
    // under the pointer (TradingView's gesture); Alt + wheel does the same
    // anywhere on the plot. The engine's own wheel zooms time, so this runs
    // in the capture phase on the wrapper, ahead of the engine's listener,
    // and swallows the event. Native, not React: React's wheel is passive.
    const onWheel = (e: WheelEvent) => {
      const rect = el.getBoundingClientRect()
      const x = e.clientX - rect.left
      const overAxis = x > chart.timeScale().width()
      if (!overAxis && !e.altKey) return
      e.preventDefault()
      e.stopPropagation()
      const ps = chart.priceScale('right')
      const range = ps.getVisibleRange()
      if (!range) return
      const at = candleSeries.coordinateToPrice(e.clientY - rect.top)
      const next = wheelScale(range, at === null ? null : Number(at), e.deltaY)
      if (!next) return
      ps.setVisibleRange(next)
      syncScaleRef.current()
      bump()
    }
    el.addEventListener('wheel', onWheel, { capture: true, passive: false })

    // The bar under the crosshair is shared with the AI lane's ask box
    // ("Explain the 14:00 bar" follows the cursor): one store write per bar
    // change, null when the cursor leaves the plot.
    let hoverBarT: number | null = null
    const reportHoverBar = (logical: number | null) => {
      const held = barsRef.current
      const i = logical === null ? -1 : Math.round(logical)
      const bar = i >= 0 && i < held.length ? held[i] : null
      const t = bar?.t ?? null
      if (t === hoverBarT) return
      hoverBarT = t
      useChartHover.getState().setHoverBar(symbol, bar ? { t: bar.t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v } : null)
    }
    const onMove = (p: MouseEventParams<Time>) => {
      if (!p.point) {
        // The "+" stays where it was: the pointer left the canvas FOR it (the
        // button sits over the plot). The canvas's own pointerleave hides it.
        reportHoverBar(null)
        return
      }
      const logical = chart.timeScale().coordinateToLogical(p.point.x)
      reportHoverBar(logical === null ? null : (logical as number))
      const plus = plusRef.current
      if (plus) {
        const plotW = chart.timeScale().width()
        const price = p.point.x <= plotW ? tidyPrice(candleSeries.coordinateToPrice(p.point.y)) : null
        plusPriceRef.current = price
        if (price === null) hidePlus()
        else {
          plus.style.left = `${Math.max(0, plotW - 26)}px`
          plus.style.top = `${Math.round(p.point.y) - 11}px`
          plus.title = lookOnlyRef.current ? `Put a level at ${fmtPrice(price)}: a line or a note` : `Put a level at $${fmtPrice(price)}: an order, a stop or a note`
          plus.classList.add('is-on')
        }
      }
    }
    chart.subscribeCrosshairMove(onMove)

    const onClick = (p: MouseEventParams<Time>) => {
      // A news marker under the cursor opens its story.
      if (p.hoveredObjectId) {
        const m = (markersRef.current ?? []).find((mk, i) => `news-${i}-${mk.t}` === p.hoveredObjectId)
        if (m?.url) {
          window.open(m.url, '_blank', 'noopener,noreferrer')
          return
        }
      }
      // Placing a drawing is the drawing layer's (its capture surface takes
      // the plot while a tool is armed), so a click here is only ever a marker.
    }
    chart.subscribeClick(onClick)

    return () => {
      ro.disconnect()
      el.removeEventListener('wheel', onWheel, { capture: true })
      chart.unsubscribeCrosshairMove(onMove)
      reportHoverBar(null)
      chart.unsubscribeClick(onClick)
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      volRef.current = null
      markerApiRef.current = null
      bandsRef.current = null
      vpRef.current = null
      compareRef.current = null
      poolLineRef.current = null
      overlayRefs.current.clear()
      hLineRefs.current.clear()
    }
    // Recreate only when the pair changes; theme + tf changes apply via options.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pair, tokens !== null])

  // Theme flip → repaint the existing chart.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !tokens) return
    chart.applyOptions({
      layout: { background: { type: ColorType.Solid, color: tokens.bg }, textColor: tokens.muted2 },
      grid: { vertLines: { color: tokens.grid }, horzLines: { color: tokens.grid } },
      crosshair: { vertLine: { color: tokens.crosshair, labelBackgroundColor: tokens.surf }, horzLine: { color: tokens.crosshair, labelBackgroundColor: tokens.surf } },
      rightPriceScale: { borderColor: alpha(tokens.line, 0.6) },
      timeScale: { borderColor: alpha(tokens.line, 0.6) },
    })
    candleRef.current?.applyOptions({ upColor: tokens.up, downColor: tokens.down, wickUpColor: alpha(tokens.up, WICK_ALPHA), wickDownColor: alpha(tokens.down, WICK_ALPHA) })
    setGeomTick((n) => n + 1)
  }, [tokens])

  useEffect(() => {
    chartRef.current?.applyOptions({ timeScale: { timeVisible: tf !== '1d', secondsVisible: isPrintTf(tf) } })
  }, [tf])

  const fieldOn = battlefield && view === 'field'
  const depthOn = battlefield && view === 'depth'
  depthOnRef.current = depthOn
  // The header's price: the venue's light top-of-book feed (lib/depth-feed
  // openTopOfBook), open on every frame and every view while a header
  // listens or the depth view wants its last trade — the instrument's OWN
  // venue only (a Coinbase coin reads Coinbase, a perp its own book); a
  // stock and a look-only index have no book and keep the prints / the poll.
  const topVenue: DepthVenue | null = lookOnly || !pair ? null : pair.source === 'coinbase' ? 'coinbase' : pair.source === 'hyperliquid' ? 'hyperliquid' : null
  const topProduct = topVenue && pair ? bookProductFor(topVenue, pair) : null
  const wantsTop = !!onStats || depthOn
  useEffect(() => {
    if (!topVenue || !topProduct || !pair || !wantsTop) return
    const sym = pair.symbol
    const key = topQuoteKey(topVenue, topProduct)
    const h = openTopOfBook(topVenue, pair, (q) => {
      publishTopQuote(key, q)
      emitMid('book', sym, q?.mid ?? null)
    })
    return () => {
      h.close()
      publishTopQuote(key, null)
      emitMid('book', sym, null)
    }
    // pair follows topProduct (one product per pair)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topVenue, topProduct, wantsTop, emitMid])
  const tapeOn = battlefield && view === 'tape'
  // Any other view: the candles' own chrome (tools, legend, drawings) steps aside.
  const heatOn = battlefield && view === 'heat'
  const altOn = fieldOn || depthOn || tapeOn || heatOn
  // The Heatmap (2026-11-10) takes the Tape's seat on the switch wherever the
  // coin has a year of positioning to show: offered while the year is being
  // read, withdrawn (the Tape returns) once the read says there is none.
  const heatCandidate = battlefield && !!pair && pair.source !== 'robinhood' && !isHip3Pair(pair)
  const heatYear = useHeatYear(pair?.symbol ?? symbol, heatCandidate)
  const heatTab = heatCandidate && (heatYear.derivs ? heatYear.cells.some((c) => c.long !== null) : !heatYear.failed)
  // The Depth chart and the Tape take the prints off the chart's one relay stream.
  const depthPrintRef = useRef<((fills: readonly TapeFill[]) => void) | null>(null)
  const tapePrintRef = useRef<((fills: readonly TapeFill[]) => void) | null>(null)
  const switchView = useCallback((next: ChartView) => {
    if (next !== 'candles') {
      setTool('none')
      setNoteDraft(null)
      setSelectedId(null)
    }
    setView(next)
    onViewRef.current?.(next)
  }, [])

  // Parent-announced layout change (expand/collapse).
  useEffect(() => {
    setGeomTick((n) => n + 1)
  }, [resizeKey])

  // Sessions: which of a stock's intraday bars are quiet hours
  // (lib/chart-sessions). Null for crypto, perps and daily bars.
  const sessions = useMemo<EquitySession[] | null>(() => (sessionsApply(pair?.source, tf) ? bars.map((c) => equitySession(c.t, FRAME_SEC[tf])) : null), [bars, pair?.source, tf])

  // Data → series. The engine draws every held bar; the view opens on the
  // live window, the older bars waiting off-screen left for a zoom-out.
  const fitOnceRef = useRef<string>('')
  useEffect(() => {
    const cs = candleRef.current
    const vs = volRef.current
    const chart = chartRef.current
    if (!cs || !vs || !chart || !tokens) return
    // The render that switches frames still carries the frame it left (the
    // key effect clears it a beat later). Drawing that would mark the NEW
    // frame fitted with the old bars, and the new frame would open at the old
    // one's zoom: AAPL on 4H opened with the left half of the plot empty.
    if (!bars.length && isPrintTf(tf) && data?.tf === tf && data.symbol === pair?.symbol) {
      // A print frame with nothing yet: the frame it left must not stay on the canvas.
      cs.setData([])
      vs.setData([])
      return
    }
    if (!bars.length || data?.tf !== tf || data.symbol !== pair?.symbol) return
    // A stock's extended hours: the candles and their volume go quiet and the
    // bands shade the stretch behind them, so an hour of pre-market dust reads
    // as a quiet session instead of a hole in the tape.
    const quiet = (i: number) => sessions !== null && sessions[i] !== 'regular'
    cs.setData(bars.map((c, i) => {
      const bar = { time: c.t as UTCTimestamp, open: c.o, high: c.h, low: c.l, close: c.c }
      if (!quiet(i)) return bar
      const color = alpha(c.c >= c.o ? tokens.up : tokens.down, QUIET_CANDLE_ALPHA)
      return { ...bar, color, wickColor: color, borderColor: color }
    }))
    vs.setData(bars.map((c, i) => ({ time: c.t as UTCTimestamp, value: c.v, color: alpha(c.c >= c.o ? tokens.up : tokens.down, quiet(i) ? 0.14 : 0.28) })))
    // The live tail: the venue's bars win where they reach; a bar the prints
    // opened past the poll's last stays on the engine instead of vanishing
    // until the next print (lib/chart-live).
    const live = tailRef.current
    tailRef.current = bars[bars.length - 1] ?? null
    if (live && tailRef.current && live.t > tailRef.current.t) {
      tailRef.current = live
      cs.update({ time: live.t as UTCTimestamp, open: live.o, high: live.h, low: live.l, close: live.c })
      vs.update({ time: live.t as UTCTimestamp, value: live.v, color: alpha(live.c >= live.o ? tokens.up : tokens.down, 0.28) })
    }
    bandsRef.current?.update(sessions ? extendedRuns(sessions) : [], tokens.session)
    // The Wall absorbs the profile while it draws (a grey underlay per rung).
    vpRef.current?.update(overlays.has('vp') && !wallOn && hasVolume(bars) ? bars : [], alpha(tokens.muted2, 0.28), alpha(tokens.up, 0.55))
    drawnRef.current = bars.length
    const key = `${symbol}:${tf}`
    if (fitOnceRef.current !== key) {
      const ts = chart.timeScale()
      const older = bars.length - candles.length
      if (isPrintTf(tf)) {
        // A print frame opens at PRINT_BAR_SPACING with the newest bar at the
        // right, however few bars the ring holds — fitContent() on the first
        // print froze one bar across the plot (lib/chart-viewport).
        const margin = marginBarsFor(wallPxRef.current, PRINT_BAR_SPACING, RIGHT_OFFSET)
        const open = printOpeningView(bars.length, margin, ts.width())
        if (open) {
          marginRef.current = margin
          ts.setVisibleLogicalRange({ from: open.from as Logical, to: open.to as Logical })
        }
      } else if (older > 0) ts.setVisibleLogicalRange({ from: older as Logical, to: (bars.length - 1 + marginRef.current) as Logical })
      else ts.fitContent()
      fitOnceRef.current = key
    }
    setGeomTick((n) => n + 1)
  }, [bars, sessions, candles.length, data?.tf, data?.symbol, pair?.symbol, symbol, tf, tokens, overlays, wallOn])

  // The prints: one relay stream filtered to this instrument's own markets,
  // open only on a live frame. Each print stretches the engine's last bar in
  // place (never a setData) and moves the dotted "print" line; a frame or an
  // instrument that polls opens nothing, and the foot says so.
  const liveFeed = useMemo(() => chartLiveFeed(pair), [pair])
  // A print frame's bars: the venue's trade tape up to Dune's first print,
  // Dune's prints from there (seedThenPrints) — re-derived once a second so
  // the lines and the volume follow.
  rebuildPrintsRef.current = () => {
    if (!isPrintTf(tf) || !pair) return
    const handedOff = printsRef.current.length > 0
    const bars = barsFromPrints(seedThenPrints(venuePrintsRef.current, printsRef.current.map(printOf), Date.now()), FRAME_SEC[tf])
    if (bars.length) emitLivePrice(bars[bars.length - 1].c)
    setHistory(bars)
    setData({ symbol: pair.symbol, label: pair.label, source: pair.source, feed: handedOff ? 'dune prints' : `${pair.source} trades`, tf, candles: bars.slice(-PRINT_WINDOW) })
  }
  const pairKey = pair ? `${pair.source}:${pair.symbol}` : ''
  useEffect(() => {
    if (!isPrintTf(tf) || !pairKey) return
    const symbolNow = pairKey.slice(pairKey.indexOf(':') + 1)
    venuePrintsRef.current = []
    let dead = false
    const pull = async () => {
      // Dune holds the live edge once it has printed: the history it hands off from is already here.
      if (liveFeed && printsRef.current.length > 0 && venuePrintsRef.current.length > 0) return
      try {
        const res = await fetch(`/api/charts/trades?symbol=${encodeURIComponent(symbolNow)}`, { cache: 'no-store' })
        const d = (await res.json()) as { prints?: Print[] }
        if (dead || !Array.isArray(d.prints) || d.prints.length === 0) return
        venuePrintsRef.current = d.prints
        rebuildPrintsRef.current()
      } catch {
        // the next pull tries again; Dune's prints still draw
      }
    }
    void pull()
    const poll = setInterval(pull, VENUE_TRADES_POLL_MS)
    const ticker = setInterval(() => rebuildPrintsRef.current(), 1_000)
    return () => {
      dead = true
      clearInterval(poll)
      clearInterval(ticker)
    }
  }, [pairKey, tf, liveFeed])
  useEffect(() => {
    // The Depth view and the Tape want the prints on every frame (they land
    // on the book / as rows, not on a bar); the candles only on a live frame.
    if (!liveFeed || !(tailIsLive(tf, liveFeed) || depthOn || tapeOn)) {
      setTailStatus('idle')
      return
    }
    const tailLive = tailIsLive(tf, liveFeed)
    const tfSec = FRAME_SEC[tf]
    const print = isPrintTf(tf)
    printsRef.current = []
    const handle = openDuneTape(liveFeed.markets, {
      onStatus: (s) => setTailStatus(s),
      onBackfill: (fills) => {
        if (!print) return
        // One backfill per venue: merge them (each used to REPLACE the last,
        // so only the final venue's minutes survived), never a print twice.
        const floor = Date.now() - PRINT_KEEP_MS
        const seen = new Set(printsRef.current.map((f) => f.id))
        printsRef.current = [...printsRef.current, ...fills.filter((f) => f.at >= floor && !seen.has(f.id))].sort((a, b) => a.at - b.at)
        rebuildPrintsRef.current()
      },
      onFills: (batch) => {
        depthPrintRef.current?.(batch)
        tapePrintRef.current?.(batch)
        if (!tailLive) return
        if (print) {
          const floor = Date.now() - PRINT_KEEP_MS
          const ring = printsRef.current
          ring.push(...batch)
          let cut = 0
          while (cut < ring.length && ring[cut].at < floor) cut++
          if (cut) ring.splice(0, cut)
        }
        const cs = candleRef.current
        const vs = volRef.current
        if (!cs || !vs || !tokens) return
        let last: number | null = null
        for (const f of [...batch].sort((a, b) => a.at - b.at)) {
          const r = applyPrint(tailRef.current, printOf(f), tfSec)
          if (!r) continue
          tailRef.current = r.bar
          try {
            cs.update({ time: r.bar.t as UTCTimestamp, open: r.bar.o, high: r.bar.h, low: r.bar.l, close: r.bar.c })
            vs.update({ time: r.bar.t as UTCTimestamp, value: r.bar.v, color: alpha(r.bar.c >= r.bar.o ? tokens.up : tokens.down, 0.28) })
          } catch {
            // the engine refused a bar behind its own last (a poll landed between): the next print re-seeds
            continue
          }
          last = f.price
        }
        if (last === null) return
        emitLivePrice(last)
        if (!printLineRef.current) printLineRef.current = cs.createPriceLine({ price: last, color: alpha(tokens.accent, 0.9), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: 'print' })
        else printLineRef.current.applyOptions({ price: last })
      },
    }, { venues: liveFeed.venues, filter: true, backfill: print })
    return () => {
      handle.close()
      const cs = candleRef.current
      if (cs && printLineRef.current) {
        try {
          cs.removePriceLine(printLineRef.current)
        } catch {
          // the series is already gone
        }
      }
      printLineRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveFeed, tf, tokens, symbol, depthOn, tapeOn])

  // Compare: a second symbol's candles at the chart's frame, drawn as a line
  // on the LEFT scale in percentage mode (indexed to the first bar on screen).
  const cmpPair = useMemo(() => (compare ? chartPairFor(compare) : null), [compare])
  useEffect(() => {
    if (!cmpPair || cmpPair.symbol === pair?.symbol) {
      setCmp(null)
      return
    }
    let alive = true
    const load = async () => {
      try {
        // ?warmup=1: the second feed's bars BEFORE its window too, so the line
        // reaches back as far as the chart's own warmed history instead of
        // starting mid-plot on 1H.
        const res = await fetch(`/api/charts/candles?symbol=${encodeURIComponent(cmpPair.symbol)}&tf=${tf}&warmup=1`, { cache: 'no-store' })
        const body = (await res.json()) as CandlesResponse
        if (alive && body.candles?.length) setCmp({ symbol: cmpPair.symbol, tf, candles: [...(body.warmup ?? []), ...body.candles] })
      } catch {
        /* the compare line simply stays off */
      }
    }
    void load()
    const timer = setInterval(() => void load(), 60_000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [cmpPair, pair?.symbol, tf])
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !tokens) return
    const want = cmp && cmp.tf === tf && cmp.candles.length > 1
    if (!want) {
      if (compareRef.current) {
        chart.removeSeries(compareRef.current)
        compareRef.current = null
        chart.applyOptions({ leftPriceScale: { visible: false } })
      }
      return
    }
    if (!compareRef.current) {
      compareRef.current = chart.addSeries(LineSeries, { priceScaleId: 'left', lineWidth: 2, color: tokens.compare, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: true, title: cmp.symbol })
      chart.applyOptions({ leftPriceScale: { visible: true, mode: PriceScaleMode.Percentage, borderColor: alpha(tokens.line, 0.6) } })
    } else compareRef.current.applyOptions({ color: tokens.compare, title: cmp.symbol })
    compareRef.current.setData(cmp.candles.map((c) => ({ time: c.t as UTCTimestamp, value: c.c })))
  }, [cmp, tf, tokens])

  // Overlays → line series. The rolling lines read every held bar (older
  // pages, the warm-up, merged polls) and are cut back to the bars on the
  // canvas, so each starts at the first candle on screen unless the feed has
  // nothing older. VWAP stays a statistic of the live window.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !tokens) return
    const want = new Map<string, { data: LinePoint[]; color: string; width: 1 | 2; style?: LineStyle }>()
    if (bars.length) {
      const src = lineSrc
      const cut = (pts: LinePoint[]) => (src === bars ? pts : onWindow(pts, bars))
      if (overlays.has('sma20')) want.set('sma20', { data: cut(sma(src, 20)), color: tokens.up, width: 1 })
      // The slow pair draws 2px: at 1px the yellow antialiases into a muddy
      // gold on a dark canvas, and these are the trend lines the page opens on.
      if (overlays.has('sma50')) want.set('sma50', { data: cut(sma(src, 50)), color: tokens.ma50, width: 2 })
      if (overlays.has('sma200')) want.set('sma200', { data: cut(sma(src, 200)), color: tokens.ma200, width: 2 })
      if (overlays.has('ema20')) want.set('ema20', { data: cut(ema(src, 20)), color: alpha(tokens.fg, 0.7), width: 1 })
      if (overlays.has('bb')) {
        const bb = bollinger(src, 20, 2)
        want.set('bb:u', { data: cut(bb.upper), color: alpha(tokens.muted2, 0.8), width: 1, style: LineStyle.Dotted })
        want.set('bb:m', { data: cut(bb.middle), color: alpha(tokens.muted2, 0.5), width: 1, style: LineStyle.Dotted })
        want.set('bb:l', { data: cut(bb.lower), color: alpha(tokens.muted2, 0.8), width: 1, style: LineStyle.Dotted })
      }
      if (overlays.has('vwap') && hasVolume(candles)) want.set('vwap', { data: vwap(candles), color: alpha(tokens.down, 0.75), width: 1, style: LineStyle.Dashed })
    }
    for (const [key, series] of overlayRefs.current) {
      if (!want.has(key)) {
        chart.removeSeries(series)
        overlayRefs.current.delete(key)
      }
    }
    for (const [key, spec] of want) {
      let series = overlayRefs.current.get(key)
      if (!series) {
        series = chart.addSeries(LineSeries, { lineWidth: spec.width, color: spec.color, lineStyle: spec.style ?? LineStyle.Solid, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
        overlayRefs.current.set(key, series)
      } else {
        series.applyOptions({ color: spec.color, lineStyle: spec.style ?? LineStyle.Solid })
      }
      series.setData(toLineData(spec.data))
    }
    // Candles paint above every line (the engine draws a pane's series in
    // order): a 2px average laid over a quiet bar hid it whole, and the gap
    // read as a missing candle. The price scale keeps localization's formatter.
    const cs = candleRef.current
    const top = overlayRefs.current.size + 1
    if (cs && cs.seriesOrder() < top) cs.setSeriesOrder(top)
  }, [overlays, bars, lineSrc, candles, tokens])

  // News markers + the wallet's own fills → the bars. A fill is a receipt
  // glyph in its venue's series ink: an up-arrow under the bar for a buy, a
  // down-arrow over it for a sell; the legend under the chart carries the words.
  useEffect(() => {
    const api = markerApiRef.current
    if (!api || !tokens) return
    if (!bars.length || (!markers?.length && !fills?.length)) {
      api.setMarkers([])
      return
    }
    const out: SeriesMarker<Time>[] = []
    markers?.forEach((m, i) => {
      const bt = barTimeFor(bars, m.t)
      if (bt === null) return
      // A plotted handle's call (its label opens with the verdict's glyph): a square in the verdict's ink, the brand's
      // hard edge, and no words on the bars (sixty labels made a heap; the hover and the strip under the chart say them).
      const ink = calledInk(m.label, tokens)
      if (ink) {
        out.push({ time: bt as UTCTimestamp, position: 'aboveBar', shape: 'square', color: ink, size: 1, id: `news-${i}-${m.t}` })
        return
      }
      out.push({ time: bt as UTCTimestamp, position: 'aboveBar', shape: 'circle', color: alpha(tokens.fg, 0.75), size: 1, id: `news-${i}-${m.t}`, text: m.label.length > 28 ? `${m.label.slice(0, 27)}…` : m.label })
    })
    fills?.forEach((f) => {
      // A fill before the first held bar has no bar to sit on; it stays in the legend.
      if (f.t < bars[0].t) return
      const bt = barTimeFor(bars, f.t)
      if (bt === null) return
      const slot = Number((seriesVar(f.venueId).match(/--mk-series-(\d)/) ?? [])[1] ?? 8) - 1
      const ink = tokens.series[slot] ?? tokens.fg
      const amt = f.usd != null && Number.isFinite(f.usd) ? `$${f.usd >= 100 ? Math.round(f.usd).toLocaleString('en-US') : f.usd.toFixed(2)}` : ''
      out.push({ time: bt as UTCTimestamp, position: f.side === 'buy' ? 'belowBar' : 'aboveBar', shape: f.side === 'buy' ? 'arrowUp' : 'arrowDown', color: ink, size: 1.6, id: `fill-${f.id}`, text: `${f.side === 'buy' ? 'Bought' : 'Sold'} ${amt}`.trim() })
    })
    out.sort((a, b) => (a.time as number) - (b.time as number))
    api.setMarkers(out)
  }, [markers, fills, bars, tokens])

  // Pool price → dotted line on the price scale.
  useEffect(() => {
    const cs = candleRef.current
    if (!cs || !tokens) return
    if (poolLineRef.current) {
      cs.removePriceLine(poolLineRef.current)
      poolLineRef.current = null
    }
    if (pool) {
      poolLineRef.current = cs.createPriceLine({ price: pool.usdPerToken, color: alpha(tokens.fg, 0.55), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: 'pool' })
    }
  }, [pool, tokens])

  // Horizontal levels also get the engine's axis tag (the SVG layer draws
  // the line + pill; the tag rides the price scale like a real order line).
  useEffect(() => {
    const cs = candleRef.current
    if (!cs || !tokens) return
    const wanted = new Map(lines.filter((l): l is Extract<ChartLine, { kind: 'h' }> => l.kind === 'h').map((l) => [l.id, l]))
    for (const [id, pl] of hLineRefs.current) {
      if (!wanted.has(id)) {
        cs.removePriceLine(pl)
        hLineRefs.current.delete(id)
      }
    }
    for (const [id, l] of wanted) {
      const color = l.action ? (l.action.kind === 'sell' || (l.action.kind === 'limit' && /sell/.test(l.action.ask)) || l.action.kind === 'stop' ? tokens.down : tokens.up) : tokens.muted
      const existing = hLineRefs.current.get(id)
      if (existing) existing.applyOptions({ price: l.price, color, title: l.action ? l.action.kind : '' })
      else hLineRefs.current.set(id, cs.createPriceLine({ price: l.price, color, lineWidth: 1, lineStyle: LineStyle.Solid, lineVisible: false, axisLabelVisible: true, title: l.action ? l.action.kind : '' }))
    }
  }, [lines, tokens])

  // ── State in / out ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!state) return
    const ser = serializeChartState(state)
    if (ser === lastAppliedRef.current || ser === lastEmittedRef.current) return
    lastAppliedRef.current = ser
    setLines(state.lines)
    if (state.tf !== tf) setTf(state.tf)
    setSelectedId(null)
  }, [state, tf])

  useEffect(() => {
    if (!onStateChange || !pair) return
    const next: ChartState = { v: 1, symbol: pair.symbol, tf, lines }
    const ser = serializeChartState(next)
    if (ser === lastEmittedRef.current) return
    if (lastAppliedRef.current === ser) {
      lastEmittedRef.current = ser
      return
    }
    lastEmittedRef.current = ser
    onStateChange(next)
  }, [lines, tf, pair, onStateChange])

  // Esc cancels a tool / selection / note draft; Delete removes the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (e.key === 'Escape') {
        if (noteDraft) setNoteDraft(null)
        else if (shareOpen) setShareOpen(false)
        else if (tool !== 'none') setTool('none')
        else if (selectedId) setSelectedId(null)
        else if (scaleManual && overRef.current) resetScale()
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && tools) {
        edit(linesRef.current.filter((l) => l.id !== selectedId))
        setSelectedId(null)
      }
      if (tools && (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        stepUndo(e.shiftKey ? 'redo' : 'undo')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [noteDraft, shareOpen, tool, selectedId, tools, edit, stepUndo, scaleManual, resetScale])

  // One letter arms one tool while the pointer is over the chart (lib/chart-draw
  // TOOL_KEYS: H level · R zone · T trend · N note · F fib · V vertical · Z zoom
  // · M measure); A fits the price axis again; S flips the magnet. Never while
  // typing, never with a modifier, never on a read-only chart or the Battlefield.
  useEffect(() => {
    if (!tools) return
    const onKey = (e: KeyboardEvent) => {
      if (!overRef.current || e.defaultPrevented || altOn) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key === 'a') {
        e.preventDefault()
        resetScale()
        return
      }
      if (key === 's') {
        e.preventDefault()
        setMagnet((m) => !m)
        return
      }
      const next = toolForKey(e)
      if (!next) return
      e.preventDefault()
      setNoteDraft(null)
      setSelectedId(null)
      setTool((cur) => (cur === next ? 'none' : next))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tools, altOn, resetScale])

  const goLive = useCallback(() => chartRef.current?.timeScale().scrollToRealTime(), [])

  // Back to plain candles: no drawings, no indicators, the price axis fitted,
  // the newest bar in view. The drawings go through `edit`, so undo restores them.
  const chartDirty = lines.length > 0 || overlays.size > 0 || scaleManual || view !== 'candles'
  const resetChart = useCallback(() => {
    setTool('none')
    setNoteDraft(null)
    setSelectedId(null)
    if (lines.length > 0) edit([])
    setOverlays(new Set())
    setView('candles')
    resetScale()
    chartRef.current?.timeScale().resetTimeScale()
  }, [lines.length, edit, resetScale])

  // Keys over the chart (lib/chart-legend chartKey): 1-4 pick the frame, the
  // left and right arrows walk the bars, + and - zoom about the right edge, L
  // or End returns to the newest bar. Only while the pointer is over this
  // chart (or it holds focus), never while typing, never with a modifier.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!overRef.current || e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      const chart = chartRef.current
      if (!chart) return
      const ts = chart.timeScale()
      const view = ts.getVisibleLogicalRange()
      const act = chartKey(e, tfsForSource(pair?.source).map((t) => t.key), view ? (view.to as number) - (view.from as number) : 0)
      if (!act) return
      e.preventDefault()
      if (act.kind === 'tf') setTf(act.tf)
      else if (act.kind === 'live') ts.scrollToRealTime()
      else if (act.kind === 'pan') ts.scrollToPosition(ts.scrollPosition() + act.bars, false)
      else if (act.kind === 'zoom' && view) ts.setVisibleLogicalRange({ from: zoomedFrom(view.from as number, view.to as number, act.factor) as Logical, to: view.to })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The pointer to the "+": shown until it has been used once in this browser.
  useEffect(() => {
    if (!tools) return
    if (plusHintSeen()) return
    const touch = window.matchMedia?.('(hover: none)').matches
    // On a look-only index the "+" drops a level (a line, a note) — never an order.
    const what = lookOnly ? 'a level' : 'an order'
    setPlusHint(touch ? `tap a price, then + to put ${what} there` : `point at a price, then + to put ${what} there`)
  }, [tools, lookOnly])
  const dropLevel = useCallback(() => {
    const price = plusPriceRef.current
    if (price === null) return
    const id = newLineId('h')
    edit([...linesRef.current, { id, kind: 'h', price }])
    setSelectedId(id)
    plusRef.current?.classList.remove('is-on')
    setPlusHint(null)
    markPlusHintSeen()
  }, [edit])

  // ── Geometry for the drawing layer (one object per tick) ──────────────────
  const geom = useMemo<ChartGeom | null>(() => {
    void geomTick
    const chart = chartRef.current
    const cs = candleRef.current
    const el = wrapRef.current
    if (!chart || !cs || !el || !bars.length) return null
    const box = el.getBoundingClientRect()
    const plotRight = chart.timeScale().width()
    return {
      width: Math.round(box.width),
      height: Math.round(box.height),
      plotRight,
      priceToY: (p) => {
        const y = cs.priceToCoordinate(p)
        return y === null ? null : Number(y)
      },
      barSec: FRAME_SEC[tf],
      tf,
      xToLogical: (x) => {
        const l = chart.timeScale().coordinateToLogical(x)
        return l === null ? null : Number(l)
      },
      yToPrice: (y) => {
        const p = cs.coordinateToPrice(y)
        return p === null ? null : Number(p)
      },
      // The engine answers a pixel with a whole bar index, so a point's time
      // is always a bar's open: a line drawn here lands on bars.
      xToTime: (x) => {
        const l = chart.timeScale().coordinateToLogical(x)
        return l === null ? null : logicalToTime(bars, l as number)
      },
      snap: (x, y) => {
        const l = chart.timeScale().coordinateToLogical(x)
        const bar = l === null ? undefined : bars[Math.round(l as number)]
        if (!bar) return null
        const price = nearestOhlc(bar, y, (p) => {
          const py = cs.priceToCoordinate(p)
          return py === null ? null : Number(py)
        })
        return price === null ? null : { t: bar.t, price }
      },
      timeToX: (t) => {
        const l = timeToLogical(bars, t)
        if (l === null) return null
        // The engine converts whole bar indices only (5.2.1 answers a
        // fractional logical with x = 0), and a drawing's time lands between
        // bars once the frame changes: a trend line drawn on 15m and viewed
        // on 1H pinned its end to the left edge. Interpolate between neighbours.
        const ts = chart.timeScale()
        const i = Math.floor(l)
        const x0 = ts.logicalToCoordinate(i as Logical)
        const x1 = ts.logicalToCoordinate((i + 1) as Logical)
        return x0 === null || x1 === null ? null : Number(x0) + (Number(x1) - Number(x0)) * (l - i)
      },
    }
  }, [geomTick, bars, tf])

  // A level's Sell chips ("Sell here", "Sell ETH now") show only while the
  // connected wallet holds the symbol (lib/sell-gate): nothing to sell, no chip.
  const held = useHeld()
  // …and only while a venue can fill it (lib/trade-venue-gate): a level on a
  // chart nothing can trade is a note to yourself, not an order.
  const tradable = useTradable()
  const offersFor = useCallback(
    (line: ChartLine): LineActionOffer[] => {
      if (!pair || last === null) return []
      const offers =
        line.kind === 'h'
          ? composeLineActions({ symbol: pair.symbol, source: pair.source, price: line.price, last, usd: actionUsd, heldChainIds: heldChainIdsOf(held, pair.symbol) })
          : line.kind === 'zone'
            ? composeZoneActions({ symbol: pair.symbol, source: pair.source, p1: line.p1, p2: line.p2, last, usd: actionUsd, heldChainIds: heldChainIdsOf(held, pair.symbol) })
            : []
      return offers.filter((o) => canSellAsk(o.action.ask, held) && canTradeAsk(o.action.ask, tradable))
    },
    [pair, last, actionUsd, held, tradable],
  )

  // The lit averages' values for the on-plot readout: each reads at the bar
  // the readout is on, in the color its line draws with.
  const legendLines = useMemo(() => {
    if (!lineSrc.length) return []
    const rolling: [OverlayKey, () => LinePoint[]][] = [
      ['sma20', () => sma(lineSrc, 20)],
      ['sma50', () => sma(lineSrc, 50)],
      ['sma200', () => sma(lineSrc, 200)],
      ['ema20', () => ema(lineSrc, 20)],
    ]
    return rolling
      .filter(([key]) => overlays.has(key))
      .map(([key, points]) => {
        const spec = OVERLAYS.find((o) => o.key === key)
        return { key, label: spec?.label ?? key, swatch: spec?.swatch ?? 'currentColor', at: new Map(points().map((pt) => [pt.t, pt.v])) }
      })
  }, [lineSrc, overlays])

  const premium = poolPremiumPct(pool, last)
  const feedLabel = data?.feed ?? pair?.source ?? ''

  if (!pair) {
    return (
      <div className="rounded-xl border border-[var(--line)] px-4 py-6 text-center text-[12px] text-[color:var(--muted-2)]">
        No live chart for {symbol.toUpperCase()} yet.
      </div>
    )
  }

  const toolBtn = (key: DrawTool, Icon: typeof Minus, title: string) => (
    <button
      key={key}
      type="button"
      className={`mkt-tool${tool === key ? ' is-active' : ''}`}
      aria-pressed={tool === key}
      title={title}
      aria-label={title}
      onClick={() => {
        setNoteDraft(null)
        setSelectedId(null)
        setTool(tool === key ? 'none' : key)
      }}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  )

  return (
    <div className={fill ? 'mkt-chart min-h-0 flex-1' : 'mkt-chart'} data-tail={liveFeed && tailIsLive(tf, liveFeed) ? tailStatus : 'polled'}>
      {/* Row 1: timeframes · overlays · tools · live badge */}
      <div className="mkt-chart__bar">
        <div className="tok__tf">
          {tfsForSource(pair?.source).map((t, i) => (
            <button key={t.key} type="button" className={`tok__tfbtn mono${tf === t.key ? ' is-active' : ''}`} aria-pressed={tf === t.key} title={`${t.label} bars (press ${i + 1} over the chart)`} onClick={() => setTf(t.key)}>
              {t.label}
            </button>
          ))}
        </div>
        {battlefield && (
          <div className="mkt-view" role="group" aria-label="Chart view">
            <button type="button" className={`mkt-view__btn mono${view === 'candles' ? ' is-active' : ''}`} aria-pressed={view === 'candles'} title="Candles" onClick={() => switchView('candles')}>
              <ChartCandlestick className="h-3.5 w-3.5" />
              <span>Candles</span>
            </button>
            <button type="button" className={`mkt-view__btn mono${view === 'depth' ? ' is-active' : ''}`} aria-pressed={view === 'depth'} title="Depth — the resting order book as a curve: bids stacking left of the mid, asks right, the prints landing on it live" onClick={() => switchView('depth')}>
              <Layers2 className="h-3.5 w-3.5" />
              <span>Depth</span>
            </button>
            {/* The Tape (2026-10-20): this instrument's prints as rows, a
                button on each. A stock has no prints to list. */}
            {heatTab && (
              <button type="button" className={`mkt-view__btn mono${view === 'heat' ? ' is-active' : ''}`} aria-pressed={view === 'heat'} title="Heatmap — a year of longs vs shorts, one cell a day, inked against this coin's own usual day" onClick={() => switchView('heat')}>
                <Grid3x3 className="h-3.5 w-3.5" />
                <span>Heatmap</span>
              </button>
            )}
            {/* The Tape keeps its seat where there is no heatmap to take it,
                and shows while its `?view=tape` link has it open. */}
            {(!heatTab || view === 'tape') && (pair?.source === 'coinbase' || pair?.source === 'hyperliquid' || liveFeed) && (
              <button type="button" className={`mkt-view__btn mono${view === 'tape' ? ' is-active' : ''}`} aria-pressed={view === 'tape'} title="Tape — this market's trades as they print, newest first, with the sentence that does the same on every row" onClick={() => switchView('tape')}>
                <ScrollText className="h-3.5 w-3.5" />
                <span>Tape</span>
              </button>
            )}
            {/* The Battlefield left the switch when Depth arrived (Nate,
                2026-10-13: "remove the battlefield tab but keep the code");
                its `?view=battlefield` deep link still opens it, and while
                it is open its button shows so the view can be left. */}
            {view === 'field' && (
              <button type="button" className="mkt-view__btn mono is-active" aria-pressed title="Battlefield — the same bars as a field: buyers hold the ground under the price, sellers the ground over it" onClick={() => switchView('field')}>
                <Swords className="h-3.5 w-3.5" />
                <span>Battlefield</span>
              </button>
            )}
          </div>
        )}
        {!altOn && <div ref={indRef} className="mkt-chart__ind" role="group" aria-label="Overlays">
          {OVERLAYS.filter((o) => (o.key !== 'vwap' || hasVolume(candles)) && (o.key !== 'wall' || battlefield) && (o.key !== 'vp' || !wallOn)).map((o) => (
            <button
              key={o.key}
              type="button"
              className={`mkt-ind mono${overlays.has(o.key) ? ' is-active' : ''}${o.key === 'wall' && wallNote ? ' is-hint' : ''}`}
              aria-pressed={overlays.has(o.key)}
              data-overlay={o.key}
              title={o.title}
              style={{ '--ind-sw': o.swatch } as CSSProperties}
              onClick={() =>
                // The Wall's chip remembers like its trash does.
                o.key === 'wall'
                  ? setWall(!overlays.has('wall'))
                  : setOverlays((cur) => {
                      const next = new Set(cur)
                      if (next.has(o.key)) next.delete(o.key)
                      else next.add(o.key)
                      return next
                    })
              }
            >
              <span className="mkt-ind__sw" aria-hidden="true" />
              {o.label}
            </button>
          ))}
        </div>}
        {tools && !altOn && (
          <div className="mkt-chart__tools" role="group" aria-label="Drawing tools">
            {toolBtn('none', MousePointer2, 'Select (Esc)')}
            {toolBtn('h', Minus, 'Horizontal level — click a price (H)')}
            {toolBtn('zone', RectangleHorizontal, 'Zone — drag across a price range (R)')}
            {toolBtn('trend', TrendingUp, 'Trend line — drag from one point to another (T)')}
            {toolBtn('fib', Rows3, 'Fibonacci retracement — drag the swing, low to high or high to low (F)')}
            {toolBtn('vline', SeparatorVertical, 'Vertical line — click a time (V)')}
            {toolBtn('note', StickyNote, 'Note — click where you noticed it (N)')}
            <span className="mkt-tools__sep" aria-hidden="true" />
            {toolBtn('measure', Ruler, 'Measure — drag a box: percent, dollars, bars, time (M)')}
            {toolBtn('zoom', SquareDashedMousePointer, 'Zoom to a box — drag around what you want to see; both axes follow (Z)')}
            <button
              type="button"
              className={`mkt-tool mkt-tool--magnet${magnet ? ' is-on' : ''}`}
              aria-pressed={magnet}
              title={magnet ? 'Magnet on — ends and notes snap to the bar’s open, high, low, close (S)' : 'Magnet off — ends and notes land exactly where you put them (S)'}
              aria-label="Magnet"
              onClick={() => setMagnet((m) => !m)}
            >
              <Magnet className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <span className="mkt-chart__right">
          {pool && premium !== null && (
            <span className="mkt-pool mono" title={`${pool.via} · $${pool.quoteUsd} buys ${pool.tokenOut.toFixed(4)} ${pair.symbol}`}>
              pool ~${fmtPrice(pool.usdPerToken)} <span className={premium > 0.05 ? 'mkt-pool__prem--up' : premium < -0.05 ? 'mkt-pool__prem--down' : ''}>({premium >= 0 ? '+' : '−'}{Math.abs(premium).toFixed(2)}% vs tape)</span>
            </span>
          )}
          <span className="mono flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[color:var(--muted-2)]">
            {stale ? (
              'feed stalled — retrying'
            ) : lookOnly ? (
              // Index data is delayed up to 15 minutes: the badge says so, and does not pulse. A pool-charted coin is polled.
              <>
                <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: 'var(--muted-2)' }} />
                {pair?.source === 'rhcoin' ? 'polled' : 'delayed'}
              </>
            ) : (
              <>
                <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: 'var(--accent)' }} />
                live
              </>
            )}
          </span>
          {tools && candles.length > 0 && chartDirty && (
            <button type="button" className="mkt-sharebtn mono" data-chart-reset title="Reset the chart to plain candles — drawings, indicators and zoom cleared (undo brings the drawings back)" onClick={resetChart}>
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          )}
          {tools && candles.length > 0 && (
            <button type="button" className="mkt-sharebtn mono" aria-haspopup="dialog" aria-expanded={shareOpen} title="Share this chart — image, link, or a stamped call on X" onClick={() => setShareOpen(true)}>
              <Share2 className="h-3 w-3" /> Share
            </button>
          )}
          {controlsRight}
        </span>
      </div>

      {/* Canvas: the engine owns the bars; the SVG layer owns the drawings. */}
      <div
        className={`mkt-chart__canvas${tool !== 'none' ? ' is-drawing' : ''}${fieldOn ? ' is-field' : depthOn ? ' is-depth' : tapeOn ? ' is-tape' : heatOn ? ' is-heat' : ''}${fill ? ' min-h-0 flex-1' : ''}`}
        style={fill ? undefined : { height: heightProp }}
        onPointerEnter={() => {
          overRef.current = true
        }}
        onPointerLeave={(e) => {
          // A finger lifting is not the pointer leaving: the "+" stays at the tapped price.
          if (e.pointerType === 'touch') return
          overRef.current = false
          plusRef.current?.classList.remove('is-on')
        }}
        onPointerDown={() => {
          overRef.current = true
        }}
        onPointerUp={syncScale}
        onDoubleClick={syncScale}
      >
        <div ref={wrapRef} className="mkt-chart__engine" />
        {candles.length > 0 && tool === 'none' && !noteDraft && !altOn && <ChartLegend symbol={pair.symbol} tf={tf} bars={bars} lines={legendLines} hint={tools && !selectedId ? plusHint : null} />}
        {tools && tool === 'none' && !noteDraft && !selectedId && !altOn && (
          <button ref={plusRef} type="button" className="mkt-plus" data-draw-handle aria-label="Put a level at this price" onClick={dropLevel}>
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
        {/* Undo, redo and clear float over the plot. In the bar above they
            widened the tools group the moment a first drawing landed, the bar
            wrapped, and the canvas (with the level just placed) jumped down a row. */}
        {tools && !altOn && (undoStacks.past.length > 0 || undoStacks.future.length > 0 || lines.length > 0) && (
          <div className="mkt-chart__tools mkt-chart__edit" role="group" aria-label="Edit drawings">
            {(undoStacks.past.length > 0 || undoStacks.future.length > 0) && (
              <>
                <button type="button" className="mkt-tool" title="Undo (⌘Z)" aria-label="Undo" disabled={undoStacks.past.length === 0} onClick={() => stepUndo('undo')}>
                  <Undo2 className="h-3.5 w-3.5" />
                </button>
                <button type="button" className="mkt-tool" title="Redo (⇧⌘Z)" aria-label="Redo" disabled={undoStacks.future.length === 0} onClick={() => stepUndo('redo')}>
                  <Redo2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            {lines.length > 0 && (
              <button
                type="button"
                className="mkt-tool mkt-tool--clear mono"
                title="Delete every drawing on this chart (undo brings them back)"
                aria-label="Delete all drawings"
                onClick={() => {
                  edit([])
                  setSelectedId(null)
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear all
              </button>
            )}
          </div>
        )}
        {away && candles.length > 0 && !altOn && (
          <button type="button" className="mkt-live mono" title="Back to the newest bar (L)" onClick={goLive}>
            Live <ChevronsRight className="h-3 w-3" />
          </button>
        )}
        {/* The price axis is yours (a focus, a wheel over the axis, an axis
            drag): one press fits it to the bars again. Sits on the axis itself. */}
        {scaleManual && candles.length > 0 && !altOn && (
          <button type="button" className="mkt-scale mono" data-scale-manual title="Price axis scaled by hand — fit it to the bars again (A, Esc, or double-click the axis)" onClick={resetScale}>
            <Scaling className="h-3 w-3" /> auto
          </button>
        )}
        {/* Over the plot, never above it: a hint that pushed the canvas down moved the bars under the cursor. */}
        {tool !== 'none' && !altOn && (
          <p className="mkt-chart__hint mono">
            {tool === 'h' && 'click a price to place a level — it can carry an order'}
            {tool === 'zone' && 'drag across the range — or click its two edges'}
            {tool === 'trend' && `drag from the first point to the second — or click both${magnet ? ' · ends snap to the bar' : ''}`}
            {tool === 'fib' && `drag the swing, from where it started to where it ended${magnet ? ' · ends snap to the bar' : ''}`}
            {tool === 'vline' && 'click a time to mark it'}
            {tool === 'note' && 'click where you noticed it'}
            {tool === 'measure' && 'drag a box to measure it · the readout stays until the next press'}
            {tool === 'zoom' && 'drag a box around what you want to see · A or double-click the axis fits it back'}
            {' · esc cancels'}
          </p>
        )}
        {candles.length === 0 && (
          <div className={`mkt-chart__empty${data?.error || stale || (isPrintTf(tf) && data?.tf === tf) ? '' : ' is-loading'}`} role="status" aria-label={data?.error || stale ? undefined : 'Loading candles'} data-fetch-failed={data?.error || stale ? '' : undefined}>
            {/* stale with no bars = the read failed outright (a 5xx answers no
                `candles` at all): say so instead of a skeleton forever (pre-gtm POLISH r3). */}
            {isPrintTf(tf) && data?.tf === tf ? (
              <span className="text-[12px] text-[color:var(--muted-2)]">Waiting for the first trade — the bars build as they print.</span>
            ) : data?.error || stale ? (
              <span className="text-[12px] text-[color:var(--muted-2)]">Couldn’t read the candles — retrying on its own.</span>
            ) : (
              <span className="mkt-skel" aria-hidden="true">
                {SKELETON_BARS.map((b, i) => (
                  <i key={i} style={{ '--sk-h': `${b[0]}%`, '--sk-y': `${b[1]}%`, '--sk-i': i } as CSSProperties} />
                ))}
              </span>
            )}
          </div>
        )}
        {fieldOn && tokens && <FrontBoard symbol={pair.symbol} pair={pair} tf={tf} bars={candles} tokens={tokens} onAsk={onAsk} canAsk={(ask) => canTradeAsk(ask, tradable)} board={board} onBoard={setBoard} />}
        {depthOn && tokens && <DepthChart symbol={pair.symbol} pair={pair} tokens={tokens} last={last} perpListed={hasPerpCold(pair.symbol)} printSink={depthPrintRef} printStatus={liveFeed ? tailStatus : null} printLabel={liveFeed?.label ?? null} onLevel={onLimit} settings={depthSettings} onSettings={setDepthSettings} onMid={onDepthMid} />}
        {heatOn && pair && <HeatView year={heatYear} mark={last} />}
        {tapeOn && <TapeView symbol={pair.symbol} pair={pair} printSink={tapePrintRef} printStatus={liveFeed ? tailStatus : null} printLabel={liveFeed?.label ?? null} onAsk={onAsk} canAsk={(ask) => canTradeAsk(ask, tradable)} />}
        {wallOn && tokens && <TheWall geom={geom} bars={bars} symbol={pair.symbol} pair={pair} tf={tf} tokens={tokens} last={last} hostRef={wrapRef} onStatus={setWallStatus} onHide={hideWall} />}
        {!altOn && <DrawingLayer
          geom={geom}
          lines={lines}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onChange={edit}
          onDragStart={markUndo}
          onDrag={setLines}
          tool={tools ? tool : 'none'}
          onToolDone={() => setTool('none')}
          onNote={(at) => setNoteDraft({ ...at, text: '' })}
          onFocus={focusView}
          magnet={magnet}
          offersFor={offersFor}
          missingNote={missingActionNote(pair.symbol, pair.source)}
          priceSign={levelPrefix}
          ordersHere={!lookOnly}
          onAct={onAsk}
          askHref={askHref}
          readOnly={!tools}
        />}
        {overlay}
        {noteDraft && !altOn && (
          <form
            className="mkt-pop mkt-pop--note"
            style={{ left: 12, top: 12 }}
            onSubmit={(e) => {
              e.preventDefault()
              const text = noteDraft.text.trim().slice(0, 280)
              if (!text) return
              const id = newLineId('n')
              edit([...linesRef.current, { id, kind: 'note', t: noteDraft.t, price: noteDraft.price, text }])
              setNoteDraft(null)
            }}
          >
            <span className="mono mkt-pop__kind">note · {levelPrefix}{fmtPrice(noteDraft.price)}</span>
            <input autoFocus className="mkt-pop__label" value={noteDraft.text} maxLength={280} placeholder="What you noticed…" onChange={(e) => setNoteDraft({ ...noteDraft, text: e.target.value })} />
            <div className="flex gap-1.5">
              <button type="submit" className="mkt-pop__chip mkt-pop__chip--buy">
                <span className="mkt-pop__chiplabel">Pin note</span>
              </button>
              <button type="button" className="mkt-pop__chip" onClick={() => setNoteDraft(null)}>
                <span className="mkt-pop__chiplabel">Cancel</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* The Wall asked for and every read failed: say so (pre-gtm POLISH r2). */}
      {wallOn && !wallStatus?.active && wallStatus?.failed && (
        <p className="wall-legend mono" data-fetch-failed>
          <b>THE WALL</b>
          <span>couldn&rsquo;t read the order books or positioning · retrying on its own</span>
        </p>
      )}
      {/* The Wall's key, under the plot, only while it draws. */}
      {wallOn && wallStatus?.active && (
        <p className="wall-legend mono">
          <b>THE WALL</b>
          <span>
            <i className="wall-legend__solid" />
            resting orders · {[wallStatus.sources.spot && 'Coinbase', wallStatus.sources.perp && 'Hyperliquid'].filter(Boolean).join(' · ') || 'no book read'} · live
          </span>
          <span>
            <i className="wall-legend__hatch" />
            liquidation clusters · estimated
          </span>
          <span>
            <i className="wall-legend__traded" />
            traded at that price · the bars on screen
          </span>
          <span>bursts on the bars = clusters a bar&rsquo;s range reached · est.</span>
        </p>
      )}
      {/* Just hidden by its trash: say where it went, and undo it. */}
      {battlefield && !wallOn && wallNote && view === 'candles' && (
        <p className="wall-legend mono" role="status" data-wall-hidden>
          <b>THE WALL</b>
          <span>hidden on this browser · the WALL chip above brings it back</span>
          <button type="button" className="wall-legend__undo" onClick={() => setWall(true)}>
            Undo
          </button>
        </p>
      )}

      {/* Your fills — the glyphs on the bars; the receipt words + explorer link live here. */}
      {fills && fills.length > 0 && pair && (
        <ul className="mkt-markers mk-fills" aria-label="Your fills on this chart">
          {fills.slice(-6).map((f) => {
            const label = fillLabel(f, pair.symbol)
            return (
              <li key={f.id} className={`mk-fills__row mk-fills__row--${f.side}`}>
                <i className="mk-fills__glyph" style={{ background: seriesVar(f.venueId) }} aria-hidden="true" />
                {f.txUrl ? (
                  <a href={f.txUrl} target="_blank" rel="noopener noreferrer nofollow" title={label}>
                    {label}
                  </a>
                ) : (
                  <span title={label}>{label}</span>
                )}
              </li>
            )
          })}
          {fills.length > 6 ? <li className="mk-fills__more">+{fills.length - 6} earlier</li> : null}
        </ul>
      )}
      {/* Marker legend — the bars carry a dot; the story is one click here. */}
      {markers && markers.length > 0 && candles.length > 0 && (
        <ul className="mkt-markers">
          {markers.slice(0, 6).map((m, i) => (
            <li key={`${m.t}-${i}`}>
              {m.url ? (
                <a href={m.url} target="_blank" rel="noopener noreferrer nofollow" title={m.label}>
                  {m.label}
                </a>
              ) : (
                <span title={m.label}>{m.label}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {shareOpen && (
        <ChartShare
          symbol={pair.symbol}
          tf={tf}
          view={battlefield ? view : 'candles'}
          board={fieldOn ? board : null}
          depth={depthOn ? depthSettings : null}
          lines={lines}
          onClose={() => setShareOpen(false)}
          capture={async () => {
            const chart = chartRef.current
            if (!chart || !geom || !tokens) return null
            return composeShareImage({
              shot: chart.takeScreenshot(),
              cssWidth: geom.width,
              cssHeight: geom.height,
              geom,
              lines,
              symbol: pair.symbol,
              label: pair.label,
              tfLabel: CHART_TFS.find((t) => t.key === tf)?.label ?? tf,
              last,
              changePct: data?.changePct24h ?? null,
              tokens,
            })
          }}
        />
      )}

      {/* Attribution — the engine's license wants TradingView's NOTICE line and
          a link to tradingview.com on the page. With attributionLogo off this
          footer is the ONLY credit: never drop it. */}
      <div className="mkt-chart__foot mono">
        {cmp && cmp.tf === tf ? <span>vs {cmp.symbol} · % since the first bar on screen (left scale) · </span> : null}
        {lookOnly ? (
          // An index is delayed data with no live tail: the foot says so in the page's own words.
          <span>{pair?.source === 'rhcoin' ? `feed · ${COIN_LOOK_VENUE} · the coin's own pool trades · polled each minute · no order here` : 'feed · index data · delayed up to 15 minutes · closes with its exchange'}</span>
        ) : (
          <span>
            {feedLabel ? `feed · ${String(feedLabel)}` : ''}
            {feedLabel ? ` · tail · ${tailWords(tailStatus, liveFeed, tf)}` : ''}
            {sessions && feedLabel ? ' · shaded = pre/post-market' : ''}
          </span>
        )}
        <a className="mkt-attrib" href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer nofollow">
          Charts by TradingView Lightweight Charts™ · <span className="mkt-attrib__notice">© 2025 TradingView, Inc.</span>
        </a>
      </div>
    </div>
  )
}
