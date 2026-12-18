'use client'

// AdvancedChart — the symbol page's chart on TradingView's Advanced Charts.
//
// The library draws the bars, owns the frames, the indicators and a hundred
// drawing tools. Pantessa supplies everything around it:
//
//   the data      lib/tv/datafeed: our candles endpoint, the older pages a
//                 zoom-out pulls in, and the instrument's own prints on the
//                 forming bar
//   the plan      lib/tv/plan: every drawing that names a price (a level, a
//                 zone, a fib, a Long / Short Position box) is read into the
//                 sentences that act on it, under the chart, one tap each
//   the memory    lib/tv/store: drawings per symbol, the layout for all
//   the bridge    lib/tv/shapes: what you drew, in the small schema a call,
//                 a post and Ask the chart still speak; and what THEY draw
//                 (a fork, the AI's levels) put back on this chart
//
// It is mounted only by ChartMount, only when the build ships the library
// (lib/tv/config). Any failure to load calls `onFail` and the built-in
// chart takes over: a visitor never sees an empty box.
//
// LICENCE: Advanced Charts is free "provided that the TradingView
// attribution remains visible". The library's own logo on the plot is that
// attribution and nothing here hides it; the foot names TradingView too.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChartCandlestick, Grid3x3, Layers2, Minus, RectangleHorizontal, Rows3, ScrollText, Share2, TrendingDown, TrendingUp, X } from 'lucide-react'
import { CHART_FEED_LABELS, DEFAULT_CHART_TF, chartPairFor, chartUnitOf, isHip3Pair, isLookOnlyPair, isPrintTf, sourceHasTf, type ChartTf } from '@/lib/charts'
import { COIN_LOOK_VENUE } from '@/lib/robinhood-coins'
import { PRINT_BAR_SPACING } from '@/lib/chart-viewport'
import { chartLiveFeed, livePriceStats, tailIsLive, tailWords } from '@/lib/chart-live'
import { CHART_STATE_MAX_LINES, serializeChartState, type ChartLine, type ChartState } from '@/lib/chart-state'
import { DEFAULT_ACTION_USD, missingActionNote, type LineActionOffer } from '@/lib/chart-actions'
import { fillsOnLine, isLimitAsk, limitRestChain, poolNowFrom, type LimitRest } from '@/lib/fills-on'
import { useRoutesNow } from '@/lib/use-routes-now'
import { poolChainById, poolFeedChain, poolFeedWords, poolHostUrl, type PoolInfo } from '@/lib/pool-feed'
import { setChartPool } from '@/lib/chart-pool-store'
import { useYeetfulStore } from '@/lib/store'
import { fillLabel, type FillMarker } from '@/lib/chart-fills'
import { watermarkUrl } from '@/lib/chart-share'
import { syncTfParam, type ChartView } from '@/lib/markets'
import { seriesVar } from '@/lib/markets-look'
import { SCENARIO_DISCLAIMER, recordLine, scenarioDrawing, scenarioOffered, scenarioTfOk, scenarioView, type Scenario, type ScenarioMode, type ScenarioRecord, type ScenarioView } from '@/lib/scenario'
import { loadScenarioCandles } from '@/lib/scenario-read'
import { canSellAsk, heldChainIdsOf } from '@/lib/sell-gate'
import { canTradeAsk } from '@/lib/trade-venue-gate'
import { useHeld } from '@/lib/use-held'
import { useTradable } from '@/lib/use-tradable'
import type { FeedStatus } from '@/lib/tape-feed'
import { fmtPrice, type ChartStats } from '@/components/CandleChart'
import { TV_IFRAME_FEATURES, TV_LIBRARY_PATH, TV_READY_TIMEOUT_MS } from '@/lib/tv/config'
import { createPantessaDatafeed, type PantessaDatafeed } from '@/lib/tv/datafeed'
import { loadTvLibrary } from '@/lib/tv/loader'
import { planFor, type PlanItem } from '@/lib/tv/plan'
import { pageTfOfResolution, resolutionsForSource, tvResolution, TF_SECONDS } from '@/lib/tv/resolution'
import { linesFromShapes, sameLines, shapeFromLine, type ShapeSnapshot } from '@/lib/tv/shapes'
import { externalApplied, layoutForChart, legacyMoved, markExternalApplied, markLegacyMoved, readStoredLayout, writeStoredLayout } from '@/lib/tv/store'
import { TV_FONT_CSS_URL, TV_FONT_FAMILY, tvCssProperties, tvOverrides, tvPhoneOverrides, tvPriceFormat, tvStudyOverrides } from '@/lib/tv/theme'
import type { TvChartApi, TvWidget } from '@/lib/tv/types'
import CallFocus from '@/components/called/CallFocus'
import { useCalledPins } from '@/lib/called-it/use-record'
import { withCalledMarks, withoutCalled } from '@/lib/tv/called-pins'
import { stampMarks } from '@/lib/tv/called-overlay'
import { PICTURE_ATTRIBUTION, composeChartPicture, needsComposedPicture } from '@/lib/tv/picture'
import { readTokens, type Tokens } from './chart-tokens'
import ChartShare from './ChartShare'
import { useHeatYear } from './PositionHeat'
import './advanced-chart.css'

/** The legend's venue name ("Coinbase") is true of the venue's candles only: off while a pool is drawn (the foot names the pool). */
function showLegendVenue(widget: TvWidget | null, show: boolean): void {
  try {
    widget?.applyOverrides({ 'mainSeriesProperties.statusViewStyle.showExchange': show })
  } catch {
    /* the legend keeps what it shows; the foot and the header name the feed */
  }
}

/** `?feed=pool` on the page's address: the link opens on the pool feed. */
function feedParamAsksPool(): boolean {
  if (typeof window === 'undefined') return false
  return new URLSearchParams(window.location.search).get('feed') === 'pool'
}

/** Keep `?feed=pool` in step with what the chart draws, so the address can be shared (the ?tf= idiom). */
function syncFeedParam(pool: boolean): void {
  if (typeof window === 'undefined') return
  const { pathname, search, hash } = window.location
  const q = new URLSearchParams(search)
  if (pool) q.set('feed', 'pool')
  else q.delete('feed')
  const qs = q.toString()
  const next = `${pathname}${qs ? `?${qs}` : ''}`
  if (next === `${pathname}${search}`) return
  window.history.replaceState(null, '', `${next}${hash}`)
}

const LIVE_EMIT_MS = 250
const LIVE_PRINT_FRESH_MS = 60_000
const SYNC_MS = 140

export interface AdvancedChartProps {
  /** The engine choice is settled: load the library and build the chart.
   *  Until then only the shell renders (it is what the server sends). */
  armed: boolean
  symbol: string
  height?: number | 'fill'
  defaultTf?: ChartTf
  urlTf?: boolean
  /** Drawings from outside: a fork, or the lines Ask the chart proposes. */
  state?: ChartState | null
  /** The viewer's drawings from the built-in chart, moved over once. */
  legacy?: ChartState | null
  onStateChange?: (s: ChartState) => void
  markers?: { t: number; label: string; url?: string }[]
  onAsk?: (ask: string) => void
  askHref?: (ask: string) => string
  onStats?: (s: ChartStats) => void
  controlsRight?: ReactNode
  resizeKey?: string | number | boolean
  actionUsd?: number
  onViewport?: (v: { from: number; to: number; tf: ChartTf }) => void
  compare?: string | null
  fills?: FillMarker[]
  /** Offer the other views (Depth, Heatmap, Tape) beside the chart. */
  battlefield?: boolean
  /** A view only the built-in chart draws was picked. */
  onView?: (view: ChartView) => void
  /** The library could not start: hand the page to the built-in chart. */
  onFail: (reason: string) => void
  /** The frame the chart is on (the built-in chart opens on it after a switch). */
  onTf?: (tf: ChartTf) => void
}

/** Is a background this dark? (the library has two base themes; ours are tokens) */
function isDark(hex: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return true
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5
}

/** The chart entities the last scenario drew, per symbol: a second press replaces them. */
const SCENARIO_SHAPES_KEY = 'pantessa.scenario.shapes.v1'
function readScenarioShapes(symbol: string): string[] {
  try {
    const all = JSON.parse(localStorage.getItem(SCENARIO_SHAPES_KEY) ?? '{}') as Record<string, unknown>
    const ids = all[symbol]
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string').slice(0, 12) : []
  } catch {
    return []
  }
}
function writeScenarioShapes(symbol: string, ids: string[]): void {
  try {
    const all = JSON.parse(localStorage.getItem(SCENARIO_SHAPES_KEY) ?? '{}') as Record<string, unknown>
    if (ids.length) all[symbol] = ids
    else delete all[symbol]
    localStorage.setItem(SCENARIO_SHAPES_KEY, JSON.stringify(all))
  } catch {
    /* the lines stay on the chart as ordinary drawings */
  }
}

const SCENARIO_MODES: { mode: ScenarioMode; label: string; title: string }[] = [
  { mode: 'bull', label: 'Bull', title: 'Draw the bull setup: in at the price now, wrong under the last swing low, aiming at the swing highs above.' },
  { mode: 'bear', label: 'Bear', title: 'Draw the bear setup: in at the price now, wrong over the last swing high, aiming at the swing lows below.' },
  { mode: 'both', label: 'Both', title: 'Draw the two levels that decide it: over one the bull case is in play, under the other the bear case.' },
]
const SCENARIO_ROLE: Record<Scenario['levels'][number]['role'], string> = { entry: 'Entry', stop: 'Stop', passing: 'On the way', target: 'Target', beyond: 'Then' }

type ScenarioState =
  | { status: 'idle' }
  | { status: 'loading'; mode: ScenarioMode }
  | { status: 'error'; mode: ScenarioMode; error: string }
  | { status: 'ready'; view: ScenarioView; tf: ChartTf; bars: number }

/** The library's own chrome a phone does without (see the widget's options). */
const PHONE_OFF_FEATURES = ['header_widget', 'timeframes_toolbar', 'left_toolbar', 'control_bar', 'legend_context_menu', 'edit_buttons_in_legend']
/** The bar sizes a phone is offered, in its own row under the plot. */
const PHONE_TFS: ChartTf[] = ['1m', '15m', '1h', '4h', '1d']

const QUICK_TOOLS: { tool: string; label: string; title: string; Icon: typeof Minus }[] = [
  { tool: 'horizontal_line', label: 'Level', title: 'A level: click a price. It can carry a buy, a sell or a stop.', Icon: Minus },
  { tool: 'rectangle', label: 'Zone', title: 'A zone: drag a box. Buy at its floor, sell at its ceiling.', Icon: RectangleHorizontal },
  { tool: 'fib_retracement', label: 'Fib', title: 'A retracement: drag the swing. Each level can rest an order.', Icon: Rows3 },
  { tool: 'long_position', label: 'Long', title: 'A long position: entry, stop and target in one box, built as one trade.', Icon: TrendingUp },
  { tool: 'short_position', label: 'Short', title: 'A short position: entry, stop and target in one box.', Icon: TrendingDown },
]

export default function AdvancedChart({
  armed,
  symbol,
  height: heightProp = 'fill',
  defaultTf = DEFAULT_CHART_TF,
  urlTf = false,
  state,
  legacy,
  onStateChange,
  markers,
  onAsk,
  askHref,
  onStats,
  controlsRight,
  resizeKey,
  actionUsd,
  onViewport,
  compare,
  fills,
  battlefield = false,
  onView,
  onFail,
  onTf,
}: AdvancedChartProps) {
  const fill = heightProp === 'fill'
  const pair = useMemo(() => chartPairFor(symbol), [symbol])
  const lookOnly = isLookOnlyPair(pair)
  const priceSign = chartUnitOf(pair) === 'usd' ? '$' : ''
  const startTf: ChartTf = pair && sourceHasTf(pair.source, state?.tf ?? defaultTf) ? (state?.tf ?? defaultTf) : pair && sourceHasTf(pair.source, defaultTf) ? defaultTf : '15m'
  const [tf, setTf] = useState<ChartTf>(startTf)
  const [ready, setReady] = useState(false)
  const [tailStatus, setTailStatus] = useState<FeedStatus>('idle')
  const [feedLabel, setFeedLabel] = useState<string | null>(null)
  // THE POOL FEED (lib/pool-feed). The chart can draw one Uniswap v3 pool on
  // the chain its limits rest on, in place of the venue's candles: the highs
  // and lows a limit is placed from are then the ones it fills against.
  // `poolHome` is that chain (null: this symbol has no pool feed);
  // `poolOffered` is the server's word that a pool worth drawing exists;
  // `poolChainId` is what the chart draws now (null: the venue).
  const poolHome = useMemo(() => (pair && !isLookOnlyPair(pair) ? poolFeedChain(pair.symbol) : null), [pair])
  const [poolOfferedFor, setPoolOfferedFor] = useState<string | null>(null)
  const poolOffered = !!pair && poolOfferedFor === pair.symbol
  const [poolChainId, setPoolChainId] = useState<number | null>(null)
  const [poolInfo, setPoolInfo] = useState<PoolInfo | null>(null)
  const [poolNote, setPoolNote] = useState<string | null>(null)
  const [last, setLast] = useState<number | null>(null)
  const [shapes, setShapes] = useState<ShapeSnapshot[]>([])
  const [lines, setLines] = useState<ChartLine[]>([])
  const [focusId, setFocusId] = useState<string | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  // What your drawings can do starts folded to its one-line title (its how-to is behind that press); it opens by
  // itself the first time there is a drawing to act on, and when one is made or a scenario is drawn.
  const [planOpen, setPlanOpen] = useState(false)
  const planSeenRef = useRef(false)
  const [scn, setScn] = useState<ScenarioState>({ status: 'idle' })

  const hostRef = useRef<HTMLDivElement | null>(null)
  const seatRef = useRef<HTMLDivElement | null>(null)
  const dockRef = useRef<HTMLElement | null>(null)
  // Wide enough for the opened call to stand beside the plot instead of on it.
  const [wide, setWide] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(min-width: 1100px)')
    const on = () => setWide(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  const widgetRef = useRef<TvWidget | null>(null)
  const chartRef = useRef<TvChartApi | null>(null)
  const feedRef = useRef<PantessaDatafeed | null>(null)
  const tokensRef = useRef<Tokens | null>(null)
  const tfRef = useRef(tf)
  tfRef.current = tf

  // Everything the long-lived widget reads goes through refs: it is built once per symbol.
  const fillsRef = useRef(fills)
  fillsRef.current = fills
  const markersRef = useRef(markers)
  markersRef.current = markers
  const onStatsRef = useRef(onStats)
  onStatsRef.current = onStats
  const onStateRef = useRef(onStateChange)
  onStateRef.current = onStateChange
  const onViewportRef = useRef(onViewport)
  onViewportRef.current = onViewport
  const onFailRef = useRef(onFail)
  onFailRef.current = onFail
  const onTfRef = useRef(onTf)
  onTfRef.current = onTf
  const stateRef = useRef(state)
  stateRef.current = state
  const legacyRef = useRef(legacy)
  legacyRef.current = legacy

  // ── The header follows the prints (the built-in chart's rule, lib/chart-live) ──
  const emittedRef = useRef<ChartStats | null>(null)
  const livePrintRef = useRef<{ price: number; at: number } | null>(null)
  const liveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const emitWindow = useCallback((s: ChartStats) => {
    const lp = livePrintRef.current
    const next = lp && lp.at > Date.now() - LIVE_PRINT_FRESH_MS && s.last != null ? livePriceStats(s, lp.price) : s
    emittedRef.current = next
    onStatsRef.current?.(next)
    setLast(next.last)
  }, [])
  const emitPrint = useCallback((price: number) => {
    if (!(price > 0)) return
    livePrintRef.current = { price, at: Date.now() }
    if (liveTimerRef.current) return
    liveTimerRef.current = setTimeout(() => {
      liveTimerRef.current = null
      const prev = emittedRef.current
      const lp = livePrintRef.current
      if (!prev || !lp) return
      const next = livePriceStats(prev, lp.price)
      if (next === prev) return
      emittedRef.current = next
      onStatsRef.current?.(next)
      setLast(next.last)
    }, LIVE_EMIT_MS)
  }, [])
  useEffect(
    () => () => {
      if (liveTimerRef.current) clearTimeout(liveTimerRef.current)
    },
    [],
  )

  // ── Drawings: the chart's own → our schema, and the store ─────────────────
  const lastEmittedRef = useRef<string>('')
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const applyingRef = useRef(false)
  const sym = pair?.symbol ?? symbol.toUpperCase()

  // CALLED IT: a plotted X handle's calls, drawn as the library's own shapes
  // (lib/tv/called-pins). They are the plot's, not the viewer's drawings: they
  // are left out of the plan, the bridge and the saved layout.
  const called = useCalledPins(sym)

  const syncNow = useCallback(() => {
    const chart = chartRef.current
    if (!chart || applyingRef.current) return
    let snap: ShapeSnapshot[] = []
    try {
      snap = withoutCalled(chart.getAllShapes(), called.owns).flatMap(({ id, name }) => {
        try {
          const api = chart.getShapeById(id)
          return [{ id, name, points: api.getPoints(), props: api.getProperties() ?? {} }]
        } catch {
          return []
        }
      })
    } catch {
      return
    }
    setShapes(snap)
    const next = linesFromShapes(snap, CHART_STATE_MAX_LINES)
    setLines((cur) => (sameLines(cur, next) ? cur : next))
    const st: ChartState = { v: 1, symbol: sym, tf: tfRef.current, lines: next }
    const key = serializeChartState(st)
    if (key !== lastEmittedRef.current) {
      lastEmittedRef.current = key
      onStateRef.current?.(st)
    }
  }, [sym, called])
  const scheduleSync = useCallback(() => {
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current)
    syncTimerRef.current = setTimeout(syncNow, SYNC_MS)
  }, [syncNow])
  /** Keep the layout (it carries the drawings). The library asks for a save
   *  two seconds after a change; a drawing is also kept right away, so one
   *  made just before leaving the page is not lost. */
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveLayout = useCallback(() => {
    try {
      widgetRef.current?.save((s) => writeStoredLayout(called.cleanLayout(s)))
    } catch {
      /* nothing saved this time */
    }
  }, [called])
  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(saveLayout, 600)
  }, [saveLayout])

  /** Put stored lines on the chart as the library's own shapes. */
  const drawLines = useCallback(async (chart: TvChartApi, list: readonly ChartLine[]) => {
    const now = Math.floor(Date.now() / 1000)
    const barSec = TF_SECONDS[tfRef.current]
    for (const line of list) {
      const spec = shapeFromLine(line, now, barSec)
      try {
        if (spec.points.length === 1) await chart.createShape(spec.points[0], spec.options)
        else await chart.createMultipointShape(spec.points, spec.options)
      } catch {
        /* a line the chart refuses is skipped; the rest still draw */
      }
    }
  }, [])

  // ── The widget: one per symbol ────────────────────────────────────────────
  useEffect(() => {
    const host = hostRef.current
    if (!armed || !host || !pair) return
    let dead = false
    let widget: TvWidget | null = null
    let themeWatch: MutationObserver | null = null
    let readyTimer: ReturnType<typeof setTimeout> | null = null
    const tokens = readTokens()
    tokensRef.current = tokens

    const feed = createPantessaDatafeed({
      mainSymbol: pair.symbol,
      initialTf: startTf,
      onWindow: (w) => {
        if (dead) return
        setFeedLabel(w.feed)
        emitWindow({ last: w.last, changePct24h: w.changePct24h, label: w.label, source: w.source, feed: w.feed })
      },
      onPrint: (p) => !dead && emitPrint(p),
      onTail: (s) => !dead && setTailStatus(s),
      onPool: (p) => {
        if (dead) return
        setPoolInfo(p)
        setChartPool(pair.symbol, p)
      },
      // Nothing to draw: back to the venue, and say why. Deferred: this is
      // called from inside a history answer the library is still waiting on.
      onPoolMiss: (why) => {
        setTimeout(() => {
          if (!dead) showFeedRef.current(null, why === 'no pool' ? `No Uniswap pool deep enough to chart ${pair.symbol} there. Back on ${CHART_FEED_LABELS[pair.source]}.` : `The pool feed did not answer. Back on ${CHART_FEED_LABELS[pair.source]}.`)
        }, 0)
      },
      onGap: () => {
        try {
          chartRef.current?.resetData()
        } catch {
          /* the next poll tries again */
        }
      },
      fills: () => fillsRef.current ?? [],
      news: () => markersRef.current ?? [],
      inks: () => {
        const t = tokensRef.current ?? tokens
        return { up: t.up, down: t.down, fg: t.fg, bg: t.bg, accent: t.accent }
      },
    })
    // The plot's marks (the calls that have no card) ride beside the feed's own.
    withCalledMarks(feed, called.marks)
    feedRef.current = feed

    const phone = typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches
    let tz = 'Etc/UTC'
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || tz
    } catch {
      /* UTC */
    }

    loadTvLibrary()
      .then((tv) => {
        if (dead) return
        const layout = layoutForChart(readStoredLayout(), pair.symbol, tvResolution(startTf))
        widget = new tv.widget({
          container: host,
          datafeed: feed,
          symbol: pair.symbol,
          interval: tvResolution(startTf),
          library_path: TV_LIBRARY_PATH,
          locale: 'en',
          autosize: true,
          theme: isDark(tokens.bg) ? 'dark' : 'light',
          timezone: tz,
          // The page IS the symbol (its header, its ticket, its tabs): the
          // chart does not navigate. Layouts are kept by us, not a dialog.
          // The market-status badge is off because every market is described
          // as round-the-clock (lib/tv/symbol): it would read "open" on a Sunday.
          // A phone's chart is the candles and the calls: the library's top bar, its range row underneath, its drawing rail
          // and its floating zoom buttons are off there (the bar sizes sit in a row of our own under the plot, in reach of a
          // thumb; pinch and drag do the rest). That gives the plot about 90px back.
          disabled_features: ['header_symbol_search', 'symbol_search_hot_key', 'header_saveload', 'display_market_status', 'popup_hints', 'header_quick_search', 'study_templates', ...(phone ? PHONE_OFF_FEATURES : [])],
          enabled_features: ['seconds_resolution', ...TV_IFRAME_FEATURES, ...(phone ? ['hide_left_toolbar_by_default'] : [])],
          overrides: { ...tvOverrides(tokens), ...(phone ? tvPhoneOverrides() : {}) },
          studies_overrides: tvStudyOverrides(tokens),
          custom_font_family: TV_FONT_FAMILY,
          // The scale prints no tick below zero (lib/tv/theme `tvPriceFormat`). Volume and percent keep the library's own.
          custom_formatters: {
            priceFormatterFactory: (info) => (info && info.format === 'price' && info.pricescale > 0 ? { format: (price: number) => tvPriceFormat(price, info.pricescale) } : null),
          },
          loading_screen: { backgroundColor: tokens.bg, foregroundColor: tokens.accent },
          favorites: { intervals: resolutionsForSource(pair.source) },
          time_frames: [
            { text: '1d', resolution: '15', description: '1 day in 15 minute bars' },
            { text: '5d', resolution: '60', description: '5 days in 1 hour bars' },
            { text: '1m', resolution: '240', description: '1 month in 4 hour bars' },
            { text: '6m', resolution: '1D', description: '6 months in daily bars' },
            { text: '1y', resolution: '1D', description: '1 year in daily bars' },
            { text: '5y', resolution: '1W', description: '5 years in weekly bars' },
            // The library's own spelling of "everything": a period longer than any market's history.
            { text: '1000y', resolution: '1W', description: 'All history in weekly bars', title: 'All' },
          ],
          auto_save_delay: 2,
          ...(layout ? { saved_data: layout } : {}),
        })
        widgetRef.current = widget
        const w = widget

        // The script loaded, but the chart inside its frame may never start
        // (an in-app browser that blocks the frame, a bundle that 404s on a
        // stale deploy). Without this the plot stayed black for good.
        readyTimer = setTimeout(() => {
          if (!dead && !chartRef.current) onFailRef.current('chart did not start')
        }, TV_READY_TIMEOUT_MS)

        const applyTheme = (t: Tokens) => {
          try {
            w.applyOverrides({ ...tvOverrides(t), ...tvStudyOverrides(t), ...(phone ? tvPhoneOverrides() : {}) })
            for (const [k, v] of Object.entries(tvCssProperties(t))) w.setCSSCustomProperty(k, v)
          } catch {
            /* the widget is going away */
          }
        }

        w.onChartReady(() => {
          if (readyTimer) clearTimeout(readyTimer)
          if (dead) return
          const chart = w.activeChart()
          chartRef.current = chart
          applyTheme(tokens)
          // The scales' face: the frame has its own document, so it is handed the page's mono, and the chart is
          // drawn again once the face is in (until then, and if it never comes, the system's mono).
          try {
            const doc = host.querySelector('iframe')?.contentDocument
            if (doc && !doc.querySelector('link[data-tvx-font]')) {
              const link = doc.createElement('link')
              link.rel = 'stylesheet'
              link.href = TV_FONT_CSS_URL
              link.setAttribute('data-tvx-font', '')
              doc.head.appendChild(link)
              link.addEventListener('load', () => {
                void doc.fonts
                  ?.load("12px 'Geist Mono'")
                  .then(() => !dead && applyTheme(tokensRef.current ?? tokens))
                  .catch(() => undefined)
              })
            }
          } catch {
            /* the system's mono stands */
          }

          // A saved layout remembers the symbol and frame it was saved on: this page decides both.
          try {
            if (chart.symbol().split(':').pop()?.toUpperCase() !== pair.symbol.toUpperCase()) void chart.setSymbol(pair.symbol)
            if (pageTfOfResolution(chart.resolution()) !== startTf || chart.resolution() !== tvResolution(startTf)) void chart.setResolution(tvResolution(startTf))
          } catch {
            /* the constructor's own symbol and interval stand */
          }

          // A print frame holds minutes, not months: at the bar width a daily
          // chart was left on, its bars are hairs against the right edge. It
          // opens at the built-in chart's readable width instead.
          const readablePrints = (resolution: string) => {
            if (!isPrintTf(pageTfOfResolution(resolution))) return
            try {
              const scale = chart.getTimeScale()
              if (scale.barSpacing() < PRINT_BAR_SPACING) scale.setBarSpacing(PRINT_BAR_SPACING)
            } catch {
              /* the chart keeps the width it has */
            }
          }
          readablePrints(tvResolution(startTf))
          // A vertical drag turns the price axis's auto-scale off, and the
          // saved layout keeps it off: the chart then reopened on that old
          // range with every candle outside it cut off. Opening the chart and
          // changing its frame fit the price axis to the candles again.
          const fitPrices = () => {
            try {
              const panes = chart.getPanes()
              const scale = (panes.find((p) => p.hasMainSeries()) ?? panes[0])?.getMainSourcePriceScale()
              if (scale?.setAutoScale && !scale.isAutoScale?.()) scale.setAutoScale(true)
            } catch {
              /* the axis keeps the range it has */
            }
          }
          // The chart opens on the venue's candles (a layout saved on a pool chart kept the venue's name hidden).
          showLegendVenue(w, true)
          fitPrices()
          chart.onIntervalChanged().subscribe(null, (interval) => {
            const next = pageTfOfResolution(interval)
            setTf(next)
            onTfRef.current?.(next)
            // The ten-second frame is built from a venue's prints: a pool has none.
            if (isPrintTf(next) && feed.poolChain() !== null) showFeedRef.current(null, `A pool has no 10-second bars. Back on ${CHART_FEED_LABELS[pair.source]}.`)
            readablePrints(interval)
            fitPrices()
          })
          // A range from the bottom bar (1y, 5y, All) can keep the same frame: fit it too.
          w.subscribe('timeframe_interval', (() => fitPrices()) as never)
          chart.onVisibleRangeChanged().subscribe(null, (range) => {
            if (range && Number.isFinite(range.from) && Number.isFinite(range.to)) onViewportRef.current?.({ from: Math.floor(range.from), to: Math.floor(range.to), tf: tfRef.current })
          })

          w.subscribe('drawing_event', ((id: string, type: string) => {
            // A pin of the plot: its click goes to the Calls strip, and it is never synced or saved.
            if (called.event(id, type)) return
            if (type === 'click') setFocusId(id)
            if (type === 'create') {
              setFocusId(id)
              setPlanOpen(true)
            }
            scheduleSync()
            scheduleSave()
          }) as never)
          // The "+" on the price axis drops a level at that price: it shows up in the plan, ready to act on.
          w.subscribe('onPlusClick', ((p: { price: number }) => {
            if (!(p?.price > 0)) return
            void chart.createShape({ time: Math.floor(Date.now() / 1000), price: p.price }, { shape: 'horizontal_line' })
          }) as never)
          w.subscribe('onAutoSaveNeeded', (() => saveLayout()) as never)

          // Drawings come back with the layout (the library binds each to
          // its symbol). Two things are drawn on top: the ones made on the
          // built-in chart, moved over once, and whatever arrived from
          // outside (a fork).
          const restore = async () => {
            applyingRef.current = true
            try {
              if (!legacyMoved(pair.symbol)) {
                if (legacyRef.current?.lines.length) await drawLines(chart, legacyRef.current.lines)
                markLegacyMoved(pair.symbol)
              }
              // A fork is drawn once on this browser, then it lives in the
              // layout: the same link reloaded does not draw it again.
              const outside = stateRef.current
              if (outside?.lines.length) {
                const key = serializeChartState(outside)
                if (!externalApplied(pair.symbol, key)) {
                  await drawLines(chart, outside.lines)
                  markExternalApplied(pair.symbol, key)
                }
              }
            } catch {
              /* a line the chart refuses is left behind */
            } finally {
              applyingRef.current = false
            }
            if (stateRef.current) lastEmittedRef.current = serializeChartState(stateRef.current)
            if (!dead) {
              syncNow()
              setReady(true)
              called.attach(w, chart, host)
            }
          }
          void restore()
        })

        // The site's theme flips (html[data-theme]): re-read the tokens, re-ink the chart.
        themeWatch = new MutationObserver(() => {
          const t = readTokens()
          tokensRef.current = t
          void w
            .changeTheme(isDark(t.bg) ? 'dark' : 'light', { disableUndo: true })
            .catch(() => undefined)
            .then(() => {
              applyTheme(t)
              called.retheme()
            })
        })
        themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })
      })
      .catch((err: unknown) => {
        if (!dead) onFailRef.current(err instanceof Error ? err.message : 'chart library failed')
      })

    return () => {
      dead = true
      if (readyTimer) clearTimeout(readyTimer)
      themeWatch?.disconnect()
      called.detach()
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current)
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        try {
          widget?.save((s) => writeStoredLayout(called.cleanLayout(s)))
        } catch {
          /* the last save stands */
        }
      }
      feed.dispose()
      setChartPool(pair.symbol, null)
      setPoolChainId(null)
      setPoolInfo(null)
      setPoolNote(null)
      feedRef.current = null
      chartRef.current = null
      widgetRef.current = null
      try {
        widget?.remove()
      } catch {
        /* already gone */
      }
    }
    // One widget per symbol: everything else reaches it through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armed, pair?.symbol, pair?.source])

  // A PHONE'S PLOT FITS THE FIRST SCREEN. The plot and the bar-size row under it end above the page's docked act
  // bar on the page as it loads (scroll 0), with a handle's band above the card or without one: the row of bar
  // sizes is never cut by the act bar. Measured from the layout itself (what stands above the plot is other lanes'
  // and changes), never under 260px. Until it is measured the stylesheet's own sum stands (`--sym-chart-room`).
  const rootRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const root = rootRef.current
    const seat = seatRef.current
    if (!root || !seat || typeof window === 'undefined' || typeof ResizeObserver === 'undefined') return
    const mq = window.matchMedia('(max-width: 640px)')
    let last = ''
    const measure = () => {
      if (!mq.matches || root.closest('.tchart--expanded')) {
        if (last) root.style.removeProperty('--tvx-plot-h')
        last = ''
        return
      }
      const dock = document.querySelector<HTMLElement>('.sym__exec:has(.sym__act-chips), .sk-dock')
      // Where the plot's top is on the first screen, before any scroll.
      // (Whatever scrolls the page, the frame's own column or the window: add back every ancestor's scroll, so a
      // re-measure after a scroll gives the same answer.)
      let scrolled = window.scrollY
      for (let p = seat.parentElement; p; p = p.parentElement) scrolled += p.scrollTop
      const plotTop = seat.getBoundingClientRect().top + scrolled
      const dockTop = dock && getComputedStyle(dock).position === 'fixed' ? dock.getBoundingClientRect().top : window.innerHeight - 110
      const tfRow = root.querySelector<HTMLElement>('.tvx-tf')?.offsetHeight ?? 44
      // A phone with a handle plotted sets the tool bar under the plot (advanced-chart.css): it is room the plot gives up too.
      const bar = root.querySelector<HTMLElement>(':scope > .mkt-chart__bar')
      const barUnder = bar && bar.getBoundingClientRect().top > seat.getBoundingClientRect().top ? bar.offsetHeight + 8 : 0
      const h = Math.max(260, Math.min(560, Math.floor(dockTop - plotTop - tfRow - barUnder - 20)))
      const next = `${h}px`
      if (next !== last) {
        last = next
        root.style.setProperty('--tvx-plot-h', next)
      }
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(document.documentElement)
    const column = root.closest('.sym') ?? root.parentElement
    if (column) watch.observe(column)
    mq.addEventListener('change', measure)
    const late = setTimeout(measure, 1200)
    return () => {
      watch.disconnect()
      mq.removeEventListener('change', measure)
      clearTimeout(late)
    }
  }, [])

  // THE OPENED CALL'S CARD OVER THE PLOT'S FOOT (a phone's bottom dock): the pins are told how much of the pane it
  // covers, so the opened call's tile, its bar and the candles around it stay on the part still in sight.
  useEffect(() => {
    const seat = seatRef.current
    const host = hostRef.current
    if (!seat || !host || typeof MutationObserver === 'undefined' || typeof ResizeObserver === 'undefined') return
    let sizes: ResizeObserver | null = null
    const measure = () => {
      const card = Array.from(seat.children).find((el) => el !== host) as HTMLElement | undefined
      if (!card) return called.setCover(0)
      const plot = host.getBoundingClientRect()
      const box = card.getBoundingClientRect()
      // A card across the whole plot is a bottom dock; one beside the bars (a tablet) covers no foot.
      called.setCover(box.width >= plot.width * 0.8 ? Math.max(0, Math.min(plot.height, plot.bottom - Math.max(box.top, plot.top))) : 0)
    }
    const rewatch = () => {
      sizes?.disconnect()
      sizes = new ResizeObserver(measure)
      sizes.observe(host)
      for (const el of Array.from(seat.children)) if (el !== host) sizes.observe(el)
      measure()
    }
    const kids = new MutationObserver(rewatch)
    kids.observe(seat, { childList: true })
    rewatch()
    // The card is fixed to the screen and the plot is not: as the page scrolls under it, what it covers changes. Read
    // once a frame while a card is up (two rects; the pins ignore a change under 4px), and once more when it rests.
    let settle: ReturnType<typeof setTimeout> | null = null
    let frame = 0
    const onScroll = () => {
      if (seat.children.length > 1 && !frame) {
        frame = requestAnimationFrame(() => {
          frame = 0
          measure()
        })
      }
      if (settle) clearTimeout(settle)
      settle = setTimeout(measure, 260)
    }
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })
    return () => {
      kids.disconnect()
      sizes?.disconnect()
      if (frame) cancelAnimationFrame(frame)
      if (settle) clearTimeout(settle)
      window.removeEventListener('scroll', onScroll, { capture: true })
      called.setCover(0)
    }
  }, [called, wide])

  // The frame is a shareable address on the symbol page.
  useEffect(() => {
    if (urlTf) syncTfParam(tf, DEFAULT_CHART_TF)
  }, [tf, urlTf])

  // Drawings from outside AFTER mount (Ask the chart proposes levels, a post is forked):
  // draw the ones this chart does not have yet. Our own echo is ignored.
  useEffect(() => {
    const chart = chartRef.current
    if (!ready || !chart || !state) return
    const key = serializeChartState(state)
    if (key === lastEmittedRef.current) return
    lastEmittedRef.current = key
    markExternalApplied(sym, key)
    const have = new Set(lines.map((l) => l.id))
    const fresh = state.lines.filter((l) => !have.has(l.id))
    const gone = lines.filter((l) => !state.lines.some((x) => x.id === l.id))
    void (async () => {
      applyingRef.current = true
      try {
        for (const l of gone) {
          const entity = shapes.find((s) => `tv_${s.id}` === l.id)?.id
          if (entity) chart.removeEntity(entity)
        }
        await drawLines(chart, fresh)
      } finally {
        applyingRef.current = false
        syncNow()
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, ready])

  // Fills and news marks are read when the library asks: ask again when they change.
  useEffect(() => {
    if (!ready) return
    try {
      chartRef.current?.clearMarks()
      chartRef.current?.refreshMarks()
    } catch {
      /* the next range change redraws them */
    }
  }, [fills, markers, ready])

  // The page's Compare control (?vs=): the second symbol as a % line.
  const compareIdRef = useRef<string | null>(null)
  useEffect(() => {
    const chart = chartRef.current
    if (!ready || !chart) return
    if (compareIdRef.current) {
      try {
        chart.removeEntity(compareIdRef.current)
      } catch {
        /* already removed in the chart's own legend */
      }
      compareIdRef.current = null
    }
    const vs = compare ? chartPairFor(compare)?.symbol : null
    if (!vs) return
    let alive = true
    void chart
      .createStudy('Compare', false, false, { source: 'close', symbol: vs })
      .then((id) => {
        if (alive) compareIdRef.current = id
        else if (id) chart.removeEntity(id)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [compare, ready])

  // ── The plan: what the drawings can do ────────────────────────────────────
  const held = useHeld()
  const tradable = useTradable()
  const plan = useMemo<(Omit<PlanItem, 'rows'> & { rows: (PlanItem['rows'][number] & { needsHolding: boolean })[] })[]>(() => {
    if (!pair || last === null || lookOnly) return []
    const ok = (o: LineActionOffer) => canSellAsk(o.action.ask, held) && canTradeAsk(o.action.ask, tradable)
    return planFor(shapes, { symbol: pair.symbol, source: pair.source, last, usd: actionUsd, pricescale: feedRef.current?.pricescale() ?? 10_000, heldChainIds: heldChainIdsOf(held, pair.symbol) })
      .map((it) => ({
        ...it,
        whole: it.whole && ok(it.whole) ? it.whole : undefined,
        // A row whose orders all need the token in the wallet says so, instead of "no order here".
        rows: it.rows.map((r) => ({ ...r, offers: r.offers.filter(ok), needsHolding: r.offers.length > 0 && r.offers.every((o) => !canSellAsk(o.action.ask, held)) })),
      }))
      .filter((it) => it.kind !== 'level' || it.rows.some((r) => r.offers.length > 0))
  }, [shapes, pair, last, lookOnly, actionUsd, held, tradable])
  useEffect(() => {
    if (plan.length > 0 && !planSeenRef.current) {
      planSeenRef.current = true
      setPlanOpen(true)
    }
  }, [plan.length])
  const missing = pair ? missingActionNote(pair.symbol, pair.source) : null

  // ── Where a limit fills (lib/fills-on) ────────────────────────────────────
  // The chart draws one market and a resting order fills in another: each card
  // that offers a limit says which chain it rests on, and what that chain's
  // best pool pays right now. The chain is the one the sentence names (the
  // coin's own, lib/chart-actions chartLimitChain); a coin the home table
  // does not list has a chainless sentence, which rests where the chat route
  // puts it: the chain picker's chain, else the default.
  const pickedChainId = useYeetfulStore((s) => s.selectedChainId)
  const restByShape = useMemo(() => {
    const out = new Map<string, LimitRest>()
    for (const it of plan) {
      const offers = [...(it.whole ? [it.whole] : []), ...it.rows.flatMap((r) => r.offers)]
      // One line per card: when a card's limits rest on different chains (a
      // buy on the coin's own chain, a sell where the wallet holds it), no
      // single line is true for the card, so it carries none.
      const rests = offers.filter((o) => isLimitAsk(o.action.ask)).map((o) => limitRestChain(o.action.ask, pickedChainId))
      const rest = rests[0]
      if (rest && rests.every((r) => r?.chainId === rest.chainId)) out.set(it.shapeId, rest)
    }
    return out
  }, [plan, pickedChainId])
  const routesNow = useRoutesNow(pair?.symbol ?? symbol, actionUsd ?? DEFAULT_ACTION_USD, last, planOpen && restByShape.size > 0)

  /** Draw the pool on this chain (or the venue, null) in place of what the chart draws now. Drawings stay. */
  const showFeed = useCallback((chainId: number | null, note?: string) => {
    const feed = feedRef.current
    const chart = chartRef.current
    if (!feed || !chart) return
    if (feed.poolChain() === chainId) return
    try {
      // A pool has no ten-second frame: it opens on the minute.
      if (chainId !== null && isPrintTf(tfRef.current)) void chart.setResolution(tvResolution('1m'))
    } catch {
      /* the frame stands; the pool answers it empty and the chart goes back */
    }
    if (!feed.setPool(chainId)) return
    // The header stops following the venue's prints.
    livePrintRef.current = null
    setPoolChainId(chainId)
    setPoolInfo(null)
    setPoolNote(note ?? null)
    setChartPool(feed.mainSymbol, null)
    syncFeedParam(chainId !== null)
    showLegendVenue(widgetRef.current, chainId === null)
    try {
      chart.resetData()
    } catch {
      /* the next poll draws it */
    }
  }, [])
  const showFeedRef = useRef(showFeed)
  showFeedRef.current = showFeed

  // Is there a pool to offer? Asked once per symbol, after the chart is up:
  // the answer is a chain read the server keeps, never a candle read.
  useEffect(() => {
    if (!ready || !poolHome || !pair) return
    let dead = false
    const ctl = new AbortController()
    const timer = setTimeout(() => {
      fetch(`/api/charts/pool?symbol=${encodeURIComponent(pair.symbol)}&info=1`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((body: { pool?: PoolInfo | null } | null) => {
          if (dead || !body?.pool) return
          setPoolOfferedFor(pair.symbol)
          // A link that asks for the pool (?feed=pool) opens on it.
          if (feedParamAsksPool()) showFeedRef.current(body.pool.chainId)
        })
        .catch(() => undefined)
    }, 400)
    return () => {
      dead = true
      clearTimeout(timer)
      ctl.abort()
    }
  }, [ready, poolHome, pair])

  // The pool was asked for and has not drawn: ask the chart to load again
  // once, then give up and go back to the venue. Never a plot left empty.
  useEffect(() => {
    if (poolChainId === null || poolInfo || !pair) return
    const again = setTimeout(() => {
      try {
        chartRef.current?.resetData()
      } catch {
        /* the second timer covers it */
      }
    }, 9_000)
    const giveUp = setTimeout(() => showFeedRef.current(null, `The pool feed did not answer. Back on ${CHART_FEED_LABELS[pair.source]}.`), 20_000)
    return () => {
      clearTimeout(again)
      clearTimeout(giveUp)
    }
  }, [poolChainId, poolInfo, pair])

  // A note about the feed (why the chart went back) is read, then gone.
  useEffect(() => {
    if (!poolNote) return
    const timer = setTimeout(() => setPoolNote(null), 9_000)
    return () => clearTimeout(timer)
  }, [poolNote])

  const pickTf = useCallback((next: ChartTf) => {
    try {
      void chartRef.current?.setResolution(tvResolution(next))
    } catch {
      /* the chart keeps the frame it has */
    }
  }, [])
  const pickTool = useCallback((tool: string) => {
    try {
      void widgetRef.current?.selectLineTool(tool)
    } catch {
      /* the toolbar still has it */
    }
  }, [])
  const selectShape = useCallback((id: string) => {
    setFocusId(id)
    try {
      const sel = chartRef.current?.selection()
      sel?.clear()
      sel?.add(id)
    } catch {
      /* the row is still highlighted */
    }
  }, [])
  const removeShape = useCallback((id: string) => {
    try {
      chartRef.current?.removeEntity(id)
    } catch {
      /* gone already */
    }
    scheduleSync()
  }, [scheduleSync])

  // ── A scenario: one side's setup, drawn by rules (lib/scenario) ───────────
  // The lines are ordinary drawings once they are on the chart: the plan
  // above reads them into orders, the layout keeps them, the viewer can move
  // or delete each one. Only the ids are remembered, so the next press
  // replaces the last scenario instead of stacking on it.
  const scnAbortRef = useRef<AbortController | null>(null)
  const clearScenarioShapes = useCallback(() => {
    const chart = chartRef.current
    for (const id of readScenarioShapes(sym)) {
      try {
        chart?.removeEntity(id)
      } catch {
        /* the viewer already deleted it */
      }
    }
    writeScenarioShapes(sym, [])
  }, [sym])
  const runScenario = useCallback(
    async (mode: ScenarioMode) => {
      const chart = chartRef.current
      if (!chart || !pair) return
      scnAbortRef.current?.abort()
      const abort = new AbortController()
      scnAbortRef.current = abort
      const frame = tfRef.current
      setScn({ status: 'loading', mode })
      setPlanOpen(true)
      try {
        const candles = await loadScenarioCandles(pair.symbol, frame, abort.signal)
        if (abort.signal.aborted) return
        const view = scenarioView(candles, mode, TF_SECONDS[frame])
        if (!view.bull && !view.bear) {
          setScn({ status: 'error', mode, error: 'Not enough bars on this frame to read swing highs and lows. Try a longer frame.' })
          return
        }
        const drawing = scenarioDrawing(view, feedRef.current?.pricescale() ?? 10_000)
        const t = readTokens()
        const ids: string[] = []
        applyingRef.current = true
        try {
          clearScenarioShapes()
          if (drawing.box) {
            const id = await chart.createMultipointShape([{ time: drawing.box.time, price: drawing.box.entry }], {
              shape: drawing.box.side === 'long' ? 'long_position' : 'short_position',
              overrides: { stopLevel: drawing.box.stopTicks, profitLevel: drawing.box.profitTicks },
            })
            if (id) ids.push(id)
          }
          const now = Math.floor(Date.now() / 1000)
          for (const l of drawing.levels) {
            const ink = l.label.startsWith('Bull') ? t.up : t.down
            const id = await chart.createShape({ time: now, price: l.price }, { shape: 'horizontal_line', text: l.label, overrides: { showLabel: true, linecolor: ink, textcolor: ink, linestyle: 2 } })
            if (id) ids.push(id)
          }
        } finally {
          applyingRef.current = false
          writeScenarioShapes(sym, ids)
          syncNow()
          scheduleSave()
        }
        setScn({ status: 'ready', view, tf: frame, bars: candles.length })
      } catch (err) {
        if (abort.signal.aborted) return
        setScn({ status: 'error', mode, error: err instanceof Error && err.message ? err.message : 'The scenario could not be read. Try again.' })
      }
    },
    [pair, sym, clearScenarioShapes, syncNow, scheduleSave],
  )
  const clearScenario = useCallback(() => {
    scnAbortRef.current?.abort()
    clearScenarioShapes()
    setScn({ status: 'idle' })
    scheduleSync()
    scheduleSave()
  }, [clearScenarioShapes, scheduleSync, scheduleSave])
  // Another symbol's scenario is not this one's.
  useEffect(() => {
    scnAbortRef.current?.abort()
    setScn({ status: 'idle' })
  }, [sym])
  const scenarioOn = scenarioOffered(pair) && !lookOnly
  const scenarioFrame = scenarioTfOk(tf)

  // The other views live on the built-in chart; the switch looks the same on both.
  const heatCandidate = battlefield && !!pair && pair.source !== 'robinhood' && !isHip3Pair(pair) && !lookOnly
  const heatYear = useHeatYear(pair?.symbol ?? symbol, heatCandidate)
  const heatTab = heatCandidate && (heatYear.derivs ? heatYear.cells.some((c) => c.long !== null) : !heatYear.failed)
  const liveFeed = useMemo(() => chartLiveFeed(pair), [pair])
  const tapeTab = !heatTab && !!pair && (pair.source === 'coinbase' || pair.source === 'hyperliquid' || !!liveFeed)

  if (!pair) {
    return <div className="rounded-xl border border-[var(--line)] px-4 py-6 text-center text-[12px] text-[color:var(--muted-2)]">No live chart for {symbol.toUpperCase()} yet.</div>
  }

  const chip = (o: LineActionOffer, primary = false) =>
    onAsk ? (
      <button key={o.action.ask} type="button" className={`tvx-chip${primary ? ' tvx-chip--primary' : ''}`} title={o.hint} onClick={() => onAsk(o.action.ask)}>
        {o.label}
      </button>
    ) : (
      <a key={o.action.ask} className={`tvx-chip${primary ? ' tvx-chip--primary' : ''}`} title={o.hint} href={(askHref ?? ((a: string) => `/chat?prompt=${encodeURIComponent(a)}`))(o.action.ask)}>
        {o.label}
      </a>
    )

  return (
    <div ref={rootRef} className={fill ? 'mkt-chart tvx min-h-0 flex-1' : 'mkt-chart tvx'} data-engine="advanced" data-feed={poolChainId !== null ? 'pool' : 'venue'} data-tail={liveFeed && tailIsLive(tf, liveFeed) ? tailStatus : 'polled'} data-ready={ready ? '' : undefined} data-resize={String(resizeKey ?? '')}>
      <div className="mkt-chart__bar">
        {battlefield && !lookOnly && (
          <div className="mkt-view" role="group" aria-label="Chart view">
            <button type="button" className="mkt-view__btn mono is-active" aria-pressed title="Candles">
              <ChartCandlestick className="h-3.5 w-3.5" />
              <span>Candles</span>
            </button>
            <button type="button" className="mkt-view__btn mono" aria-pressed={false} title="Depth: the resting order book as a curve, the prints landing on it live" onClick={() => onView?.('depth')}>
              <Layers2 className="h-3.5 w-3.5" />
              <span>Depth</span>
            </button>
            {heatTab && (
              <button type="button" className="mkt-view__btn mono" aria-pressed={false} title="Heatmap: a year of longs vs shorts, one cell a day" onClick={() => onView?.('heat')}>
                <Grid3x3 className="h-3.5 w-3.5" />
                <span>Heatmap</span>
              </button>
            )}
            {tapeTab && (
              <button type="button" className="mkt-view__btn mono" aria-pressed={false} title="Tape: this market's trades as they print, newest first" onClick={() => onView?.('tape')}>
                <ScrollText className="h-3.5 w-3.5" />
                <span>Tape</span>
              </button>
            )}
          </div>
        )}
        <span className="mkt-chart__right">
          <span className="mono flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[color:var(--muted-2)]">
            {lookOnly ? (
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
          {ready && (
            <button type="button" className="mkt-sharebtn mono" aria-haspopup="dialog" aria-expanded={shareOpen} title="Share this chart: image, link, or a stamped call on X" onClick={() => setShareOpen(true)}>
              <Share2 className="h-3 w-3" /> Share
            </button>
          )}
          {controlsRight}
        </span>
      </div>

      {/* The body: the plot and, at 1100px and wider, a side column that holds the opened call in normal flow, so the
          card never covers a candle or a picked card. The plot resizes by itself when the column opens. Narrower than
          that the call card is docked over the plot's foot (the band lane's own bottom dock). */}
      <div className={`tvx__body${fill ? ' min-h-0 flex-1' : ''}`} style={fill ? undefined : { height: heightProp }}>
        <div ref={seatRef} className="mkt-chart__canvas tvx__canvas">
          {/* Until the chart has drawn, the pane says so (on a slow phone the library takes many seconds to arrive): under
              the host, so the chart's own frame covers it the moment it exists. */}
          {!ready && (
            <p className="tvx__wait mono" role="status">
              Loading the chart
            </p>
          )}
          <div ref={hostRef} className="tvx__host" />
          {/* One call, opened on the chart: a dot or a bubble pressed never scrolls the page. */}
          {!wide && <CallFocus symbol={sym} />}
        </div>
        <aside ref={dockRef} className="tvx__dock" data-call-dock="side" aria-label="The opened call">
          {wide && <CallFocus symbol={sym} />}
        </aside>
      </div>

      {/* A phone's bar sizes: the library's own top bar is off there, so they sit here, under the plot. */}
      <div className="tvx-tf sk-seg" role="group" aria-label="Bar size">
        {PHONE_TFS.filter((k) => sourceHasTf(pair.source, k)).map((k) => (
          <button key={k} type="button" className="mono" aria-pressed={tf === k} disabled={!ready} onClick={() => pickTf(k)}>
            {TF_WORDS[k]}
          </button>
        ))}
      </div>

      {/* THE PLAN: what you drew, as things you can do. */}
      {!lookOnly && (
        <section className={`tvx-plan${planOpen ? '' : ' is-folded'}`} aria-label="What your drawings can do">
          <header className="tvx-plan__head">
            <button type="button" className="tvx-plan__title mono" aria-expanded={planOpen} onClick={() => setPlanOpen((o) => !o)}>
              Your drawings{plan.length ? ` · ${plan.length}` : ''}
            </button>
            {scenarioOn && (
              <div className="tvx-scn__pick" role="group" aria-label="Draw a scenario">
                <span className="tvx-scn__lead mono">Scenario</span>
                {SCENARIO_MODES.map(({ mode, label, title }) => (
                  <button
                    key={mode}
                    type="button"
                    className={`tvx-tool tvx-tool--${mode} mono`}
                    data-scenario-pick={mode}
                    aria-pressed={(scn.status === 'ready' && scn.view.mode === mode) || (scn.status === 'loading' && scn.mode === mode)}
                    title={scenarioFrame ? title : 'A scenario reads swing highs and lows: pick the 15m frame or a longer one.'}
                    disabled={!ready || !scenarioFrame || scn.status === 'loading'}
                    onClick={() => void runScenario(mode)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div className="tvx-plan__tools" role="group" aria-label="Draw something that can act">
              {QUICK_TOOLS.map(({ tool, label, title, Icon }) => (
                <button key={tool} type="button" className="tvx-tool mono" title={title} onClick={() => pickTool(tool)} disabled={!ready}>
                  <Icon className="h-3 w-3" />
                  {label}
                </button>
              ))}
            </div>
          </header>
          {planOpen && scn.status !== 'idle' && (
            <ScenarioCard state={scn} symbol={pair.symbol} priceSign={priceSign} onClear={clearScenario} />
          )}
          {planOpen &&
            (plan.length === 0 ? (
              <p className="tvx-plan__empty">
                Draw a level, a zone, a fib or a Long / Short Position and it shows up here as orders you can build in one tap. The <b>+</b> on the price axis drops a level where you point.
                {scenarioOn ? ' Or press Bull, Bear or Both and the setup is drawn for you from this chart\'s swing highs and lows.' : ''}
                {missing ? ` ${missing}` : ''}
              </p>
            ) : (
              <ul className="tvx-plan__list">
                {plan.map((it) => (
                  <li key={it.shapeId} className={`tvx-card tvx-card--${it.kind}${focusId === it.shapeId ? ' is-focus' : ''}`} data-plan-kind={it.kind}>
                    <div className="tvx-card__head">
                      <button type="button" className="tvx-card__title mono" title="Select this drawing on the chart" onClick={() => selectShape(it.shapeId)}>
                        {it.title}
                        {it.label ? <span className="tvx-card__label">{it.label}</span> : null}
                      </button>
                      <button type="button" className="tvx-card__x" aria-label={`Remove this ${it.title.toLowerCase()} from the chart`} title="Remove from the chart" onClick={() => removeShape(it.shapeId)}>
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    {it.whole ? <div className="tvx-card__whole">{chip(it.whole, true)}</div> : null}
                    <ul className="tvx-card__rows">
                      {it.rows.map((r) => (
                        <li key={`${r.name}:${r.price}`} className="tvx-row">
                          <span className="tvx-row__name mono">{r.name}</span>
                          <span className="tvx-row__price mono">
                            {priceSign}
                            {fmtPrice(r.price)}
                          </span>
                          <span className="tvx-row__chips">{r.offers.length ? r.offers.slice(0, it.kind === 'level' ? 5 : 2).map((o) => chip(o)) : <span className="tvx-row__none">{r.needsHolding ? `once you hold ${pair.symbol}` : 'no order here'}</span>}</span>
                        </li>
                      ))}
                    </ul>
                    {(() => {
                      const rest = restByShape.get(it.shapeId)
                      if (!rest) return null
                      // The pool is being read: what the chart is cannot be said for a moment.
                      if (poolChainId !== null && !poolInfo) return null
                      const f = fillsOnLine({ symbol: pair.symbol, feed: pair.source, rest, last, pool: poolNowFrom(routesNow, rest.chainId), chartPool: poolChainId !== null ? poolInfo : null })
                      // The chart can draw the market this order fills on: one press.
                      const canShow = poolChainId === null && poolOffered && poolHome?.id === rest.chainId
                      return (
                        <p className="tvx-card__note tvx-card__fills" data-fills-on={f.chainId} data-fills-pool={f.pool ? '1' : '0'}>
                          {f.text}
                          {canShow ? (
                            <>
                              {' '}
                              <button type="button" className="tvx-card__feed" onClick={() => showFeed(rest.chainId)}>
                                Show the {rest.chain} pool on this chart
                              </button>
                            </>
                          ) : null}
                        </p>
                      )
                    })()}
                    {it.note ? <p className="tvx-card__note">{it.note}</p> : null}
                  </li>
                ))}
              </ul>
            ))}
        </section>
      )}

      {fills && fills.length > 0 && (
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

      {shareOpen && (
        <ChartShare
          symbol={pair.symbol}
          tf={tf}
          view="candles"
          lines={lines}
          onClose={() => setShareOpen(false)}
          capture={async () => {
            try {
              // A dense screen (every phone): the library's own screenshot draws its scales at twice the plot's size
              // there, so the picture is composed from the chart's canvases instead (lib/tv/picture), the marks layer
              // of a plotted handle among them. One device pixel per CSS pixel: the library's, with the layer stamped in.
              const t = tokensRef.current
              const dense = needsComposedPicture(hostRef.current?.querySelector('iframe')?.contentWindow?.devicePixelRatio ?? 1)
              const composed = dense && t ? composeChartPicture(hostRef.current, { bg: t.bg, fg: t.fg, muted: t.muted, line: t.line }, "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif") : null
              const shot = composed ?? (await widgetRef.current?.takeClientScreenshot()) ?? null
              if (!composed) stampMarks(shot, hostRef.current)
              const ctx = shot?.getContext('2d')
              if (shot && ctx) {
                const mono = 'ui-monospace, SFMono-Regular, Menlo, monospace'
                // The page the picture came from, at the right of the last line; on a composed picture the attribution
                // at its left (the library's own screenshot carries its logo).
                const size = composed ? Math.round(shot.height * 0.026) : Math.max(12, Math.round(shot.height * 0.024))
                const base = shot.height - Math.round(size * 0.9)
                ctx.font = `${size}px ${mono}`
                ctx.textBaseline = 'alphabetic'
                ctx.fillStyle = t?.muted ?? '#8a8f98'
                ctx.textAlign = 'right'
                ctx.fillText(watermarkUrl(pair.symbol), shot.width - size, base)
                if (composed) {
                  ctx.textAlign = 'left'
                  ctx.fillText(PICTURE_ATTRIBUTION, size, base)
                }
                // A phone's pane carries the short tally: the picture still says the record's standing, in its own words.
                const note = called.shareNote()
                if (note) {
                  const small = Math.max(10, Math.round(size * 0.86))
                  ctx.font = `${small}px ${mono}`
                  ctx.textAlign = 'left'
                  // Whole, on up to two lines (a composed picture's foot has the room); the library's own screenshot has one.
                  const room = shot.width - 2 * size
                  const lines: string[] = []
                  for (const word of note.split(' ')) {
                    const last = lines[lines.length - 1]
                    if (last !== undefined && ctx.measureText(`${last} ${word}`).width <= room) lines[lines.length - 1] = `${last} ${word}`
                    else lines.push(word)
                  }
                  const keep = lines.slice(0, composed ? 2 : 1)
                  if (lines.length > keep.length) {
                    let cut = keep[keep.length - 1]
                    while (cut.length > 12 && ctx.measureText(`${cut}\u2026`).width > room) cut = cut.slice(0, -2).trimEnd()
                    keep[keep.length - 1] = `${cut}\u2026`
                  }
                  keep.forEach((line, i) => ctx.fillText(line, size, base - Math.round(size * 1.4) - Math.round((keep.length - 1 - i) * small * 1.25)))
                }
              }
              return shot
            } catch {
              return null
            }
          }}
        />
      )}

      <div className="mkt-chart__foot mono">
        {lookOnly ? (
          <span>{pair?.source === 'rhcoin' ? `feed · ${COIN_LOOK_VENUE} · the coin's own pool trades · polled each minute · no order here` : 'feed · index data · delayed up to 15 minutes · closes with its exchange'}</span>
        ) : (
          <span>
            {poolChainId !== null
              ? poolInfo
                ? `feed · ${poolFeedWords(poolInfo)} · polled each minute`
                : 'feed · reading the pool'
              : `${feedLabel ? `feed · ${feedLabel}` : ''}${feedLabel ? ` · tail · ${tailWords(tailStatus, liveFeed, tf)}` : ''}`}
          </span>
        )}
        {pair && poolHome && (poolOffered || poolChainId !== null) ? (
          <span className="tvx-feed" role="group" aria-label="What the chart draws" data-feed={poolChainId !== null ? 'pool' : 'venue'}>
            <button type="button" className="tvx-feed__opt" aria-pressed={poolChainId === null} onClick={() => showFeed(null)}>
              {CHART_FEED_LABELS[pair.source]}
            </button>
            <button
              type="button"
              className="tvx-feed__opt"
              aria-pressed={poolChainId !== null}
              title={`Draw the Uniswap v3 pool on ${(poolChainById(poolChainId) ?? poolHome).word}: the market a limit from this chart fills on`}
              onClick={() => showFeed(poolChainId ?? poolHome.id)}
            >
              {(poolChainById(poolChainId) ?? poolHome).word} pool
            </button>
          </span>
        ) : null}
        {poolNote ? (
          <span className="tvx-feed__note" role="status">
            {poolNote}
          </span>
        ) : null}
        {(() => {
          const tvCredit = (
            <a className="mkt-attrib" href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" data-tv-attribution>
              Charts by TradingView
            </a>
          )
          const poolUrl = poolChainId !== null && poolInfo ? poolHostUrl(poolInfo) : null
          if (!poolUrl) return tvCredit
          // The pool's candles have their own source: credited beside the chart's, the two kept together.
          return (
            <span className="tvx-credits">
              <a className="mkt-attrib" href={poolUrl} target="_blank" rel="noopener noreferrer nofollow" data-pool-attribution>
                Pool candles by GeckoTerminal
              </a>
              {tvCredit}
            </span>
          )
        })()}
      </div>
    </div>
  )
}

const TF_WORDS: Record<ChartTf, string> = { '10s': '10s', '1m': '1m', '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1D' }

function ScenarioSide({ s, record, symbol, tfLabel, priceSign }: { s: Scenario; record: ScenarioRecord | null; symbol: string; tfLabel: string; priceSign: string }) {
  const stopPct = (Math.abs(s.entry - s.stop) / s.entry) * 100
  return (
    <div className={`tvx-scn__side tvx-scn__side--${s.bias} tvx-scn__side--split`} data-scenario-side={s.bias}>
      <ul className="tvx-scn__rows">
        {s.levels.map((l) => (
          <li key={`${l.role}:${l.price}`} className="tvx-scn__row">
            <span className="tvx-row__name mono">{SCENARIO_ROLE[l.role]}</span>
            <span className="tvx-row__price mono">
              {priceSign}
              {fmtPrice(l.price)}
            </span>
            <span className="tvx-scn__why">{l.why}</span>
          </li>
        ))}
      </ul>
      <div className="tvx-scn__read">
        <p className="tvx-card__note">
          Reward to risk {s.rr >= 10 ? s.rr.toFixed(0) : s.rr.toFixed(1)} : 1 · stop {stopPct.toFixed(1)}% from entry
          {s.rr < 1 ? ' · this setup risks more than it aims to make' : ''}
        </p>
        {record ? <p className="tvx-scn__record">{recordLine(record, symbol, tfLabel)}</p> : null}
      </div>
    </div>
  )
}

function ScenarioBreak({ s, record, symbol, tfLabel, priceSign }: { s: Scenario; record: ScenarioRecord | null; symbol: string; tfLabel: string; priceSign: string }) {
  const bull = s.bias === 'bull'
  const b = s.breakout
  return (
    <div className={`tvx-scn__side tvx-scn__side--${s.bias}`} data-scenario-side={s.bias}>
      <p className="tvx-scn__case">
        <b>{bull ? 'Bull case' : 'Bear case'}</b>{' '}
        {b ? (
          <>
            in play on a close {bull ? 'over' : 'under'}{' '}
            <span className="mono">
              {priceSign}
              {fmtPrice(b.trigger)}
            </span>{' '}
            ({b.triggerWhy})
            {b.target !== null ? (
              <>
                , aiming at{' '}
                <span className="mono">
                  {priceSign}
                  {fmtPrice(b.target)}
                </span>{' '}
                ({b.targetWhy})
              </>
            ) : null}
            .
          </>
        ) : (
          <>has no line to clear: this window holds no swing {bull ? 'high over' : 'low under'} the price.</>
        )}
      </p>
      {record ? <p className="tvx-scn__record">{recordLine(record, symbol, tfLabel)}</p> : null}
    </div>
  )
}

/** What the scenario drew and why, how the same rules did before, and what it is not. */
function ScenarioCard({ state, symbol, priceSign, onClear }: { state: Exclude<ScenarioState, { status: 'idle' }>; symbol: string; priceSign: string; onClear: () => void }) {
  const mode = state.status === 'ready' ? state.view.mode : state.mode
  const name = mode === 'both' ? 'Both cases' : mode === 'bull' ? 'Bull scenario' : 'Bear scenario'
  const tfLabel = state.status === 'ready' ? TF_WORDS[state.tf] : ''
  return (
    <div className="tvx-scn" data-scenario={mode} data-scenario-status={state.status} role="region" aria-label={`${name} on ${symbol}`}>
      <div className="tvx-scn__head">
        <span className="tvx-scn__title mono">
          {name} · {symbol}
          {tfLabel ? ` ${tfLabel}` : ''}
        </span>
        <button type="button" className="tvx-scn__clear mono" onClick={onClear} title="Take the scenario's lines off the chart">
          Clear
        </button>
      </div>
      {state.status === 'loading' ? <p className="tvx-scn__wait">Reading the swing highs and lows…</p> : null}
      {state.status === 'error' ? <p className="tvx-scn__wait">{state.error}</p> : null}
      {state.status === 'ready' ? (
        <>
          <div className="tvx-scn__sides">
            {state.view.mode === 'both' ? (
              <>
                {state.view.bull ? <ScenarioBreak s={state.view.bull} record={state.view.bullRecord} symbol={symbol} tfLabel={tfLabel} priceSign={priceSign} /> : null}
                {state.view.bear ? <ScenarioBreak s={state.view.bear} record={state.view.bearRecord} symbol={symbol} tfLabel={tfLabel} priceSign={priceSign} /> : null}
              </>
            ) : state.view.mode === 'bull' && state.view.bull ? (
              <ScenarioSide s={state.view.bull} record={state.view.bullRecord} symbol={symbol} tfLabel={tfLabel} priceSign={priceSign} />
            ) : state.view.bear ? (
              <ScenarioSide s={state.view.bear} record={state.view.bearRecord} symbol={symbol} tfLabel={tfLabel} priceSign={priceSign} />
            ) : null}
          </div>
          <p className="tvx-scn__fine">{SCENARIO_DISCLAIMER}</p>
        </>
      ) : null}
    </div>
  )
}
