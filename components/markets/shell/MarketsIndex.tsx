'use client'

// /markets — the index (SHELL), laid out like a trading terminal in full
// screen (2026-09-11, Nate: "similar to trading view full screen mode, no
// need for a header or tag"). No hero: the market data scrolls in the main
// column under a sticky tool strip (search + board tabs) while the watchlist
// stays docked on the right at full viewport height (≥1024px; below that it
// drops into the flow under the boards).
//
// MK2 (2026-09-15): the boards are terminal TABLES (sortable, j/k/Enter),
// the movers tape rides under the tool strip, the whole index can flip to
// VIZ's MarketMap (Map · List, remembered per browser), and "Trending on
// Pantessa" leads with what strangers actually asked about this week
// (fenced server read, app/markets/trending.ts). Every row is a link to the
// symbol page; numbers come from the quotes hook and read as dashes until a
// feed answers. Long boards fold behind "show all".

import { PERPS_HUB_PATH, STOCKS_HUB_PATH } from '@/lib/hub-seo'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { usePathname } from '@/lib/page-path'
import { LayoutGrid, Rows3 } from 'lucide-react'
import TokenIcon from '@/components/TokenIcon'
import {
  DEFAULT_MARKETS_VIEW,
  MARKETS_VIEW_KEY,
  marketSections,
  defaultMarketsView,
  parseMarketsView,
  symbolName,
  type MarketSection,
  type MarketSectionId,
  type MarketsView,
} from '@/lib/markets'
import { chgClass, fmtPct, fmtQuotePrice, useQuotes, type QuoteMap } from '@/lib/markets-quotes'
import { MACRO_ROWS, MACRO_SECTION, MACRO_SYMBOLS, macroBoardRows, macroRow, macroRowTag } from '@/lib/macro'
import MarketTable, { type TableRow } from '@/components/markets/shell/MarketTable'
import './macro.css'
import './sleek-markets.css' // the sleek re-dress of the tool strip and the boards (squad mobile-sleek)
import { SymbolSearchTrigger } from '@/components/markets/search/SymbolSearch'
import WatchlistSlot from '@/components/markets/shell/WatchlistSlot'
import MarketsSide from '@/components/markets/shell/MarketsSide'
import MarketMap from '@/components/markets/slots/MarketMap'
import EarnBoard from '@/components/markets/earn/EarnBoard'
import { useConnectToAct } from '@/lib/use-connect-to-act'
import { ARRIVAL_APP_HREF, writeArrivalIntent } from '@/lib/arrival-intent'
import type { TrendingRow } from '@/app/markets/trending'
import type { TradabilityMap } from '@/lib/tradability'
import { seedTradable } from '@/lib/tradable-read'
import type { MapSection } from '@/lib/viz/market-map'

/** A board tab's section as the heat map names it (the map says "stocks"). */
const mapSectionOf = (id: MarketSectionId): MapSection => (id === 'equities' ? 'stocks' : id)
const boardOfMap = (s: MapSection): MarketSectionId | null => (s === 'all' ? null : s === 'stocks' ? 'equities' : s)

/** Scroll an element in under the sticky tool strip — where the strip will
 *  sit once stuck (its sticky `top` + its height, read on press: the height
 *  changes with the posture), not where it sits before the page moves. */
function scrollUnderBar(el: Element | null) {
  if (!el) return
  const bar = document.querySelector('.mkt-frame__bar')
  const barBottom = bar ? (parseFloat(getComputedStyle(bar).top) || 0) + bar.getBoundingClientRect().height : 0
  const top = el.getBoundingClientRect().top + window.scrollY - barBottom - 12
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' })
}

// Rows before "show all" — a folded board leads with the household names.
const FOLD_AT = 24

const TAB_LABELS: Readonly<Record<MarketSectionId, string>> = {
  equities: 'Equities',
  crypto: 'Crypto',
  perps: 'Perps',
}

/** The crawlable door from a board to its public hub page (squad seo, lane
 *  wire): a plain link, never the sign-in door, so a crawler and a signed-out
 *  visitor both follow it. */
const SECTION_HUBS: Record<string, { href: string; label: string } | undefined> = {
  equities: { href: STOCKS_HUB_PATH, label: 'ALL STOCK TOKENS' },
  perps: { href: PERPS_HUB_PATH, label: 'ALL PERPS' },
}

function Board({ section, onAsk }: { section: MarketSection; onAsk?: (ask: string) => void }) {
  const [open, setOpen] = useState(false)
  const rows = open ? section.rows : section.rows.slice(0, FOLD_AT)
  const { quotes } = useQuotes(rows.map((r) => r.symbol))
  return (
    <section className="mkt-sec" id={section.id} aria-label={section.title}>
      <header className="mkt-sec__head">
        <div>
          <h2 className="mkt-sec__title">{section.title}</h2>
          <p className="mkt-sec__blurb">{section.blurb}</p>
          {SECTION_HUBS[section.id] && (
            <a className="mkt-sec__count mono" style={{ display: 'inline-block', gridColumn: '1 / -1', gridRow: 3, marginTop: 6 }} href={SECTION_HUBS[section.id]!.href}>
              {SECTION_HUBS[section.id]!.label} →
            </a>
          )}
        </div>
        <span className="mkt-sec__count mono">{section.rows.length} LISTED</span>
      </header>
      <div className="mk-board">
        <MarketTable rows={rows} quotes={quotes} section={section.id} onAsk={onAsk} />
      </div>
      {section.rows.length > FOLD_AT && (
        <button type="button" className="mkt-sec__more mono" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? 'SHOW FEWER' : `SHOW ALL ${section.rows.length}`}
        </button>
      )}
    </section>
  )
}

/**
 * THE MACRO BOARD (2026-11-09, Nate: "lacking view of many other stocks and
 * indexes like the US10Y"): the look-only indexes (the 10-year yield, the
 * VIX, the dollar index, the Nasdaq 100, the Dow, the Russell 2000) beside
 * the Hyperliquid macro markets the app already charted and listed nowhere
 * (the S&P 500, long Treasuries, the euro, the yen, gold, silver, crude,
 * natural gas). The same terminal table as the other boards, each row in its
 * own unit (a yield in percent, moved in basis points; a level with no
 * dollar sign), a word beside the name for what kind of number it is, and
 * every row the link to its full chart. The rows are static (lib/macro), so
 * the server and the browser render the same fourteen; a market the venue
 * stops listing leaves once the quotes read says so. Renders in both views:
 * the heat map sizes by liquidity, and an index has none.
 */
function MacroBoard({ onAsk }: { onAsk?: (ask: string) => void }) {
  const { quotes, unlisted } = useQuotes(MACRO_SYMBOLS)
  const rows = useMemo(() => macroBoardRows(unlisted), [unlisted])
  const tagFor = useCallback((row: TableRow, quote: QuoteMap[string]) => {
    const macro = macroRow(row.symbol)
    return macro ? macroRowTag(macro, quote?.session) : null
  }, [])
  return (
    <section className="mkt-sec" id={MACRO_SECTION.id} aria-label={MACRO_SECTION.title} data-board="macro">
      <header className="mkt-sec__head">
        <div>
          <h2 className="mkt-sec__title">{MACRO_SECTION.title}</h2>
          <p className="mkt-sec__blurb">{MACRO_SECTION.blurb}</p>
        </div>
        <span className="mkt-sec__count mono">{rows.length} LISTED</span>
      </header>
      <div className="mk-board">
        <MarketTable rows={rows} quotes={quotes} section={MACRO_SECTION.id} onAsk={onAsk} changeLabel="Change" tagFor={tagFor} />
      </div>
      <p className="mk-macro__legend mono">
        <b>Change</b>: over 24 hours for a market that never closes; since the last close for an index, or over its last session once it has closed. A yield moves in basis points.
      </p>
    </section>
  )
}

/** "Trending on Pantessa" — most-asked symbols this week, fenced upstream. */
function Trending({ rows }: { rows: TrendingRow[] }) {
  const { quotes } = useQuotes(rows.map((r) => r.symbol))
  if (rows.length === 0) return null
  return (
    <section className="mk-trend" aria-label="Trending on Pantessa" data-trending={rows.length}>
      <header className="mk-trend__head">
        <h2 className="mk-trend__title">Trending on Pantessa</h2>
        <span className="mk-trend__eyebrow mono">MOST ASKED · 7 DAYS · STRANGERS ONLY</span>
      </header>
      <ol className="mk-trend__list">
        {rows.map((r, i) => {
          const q = quotes[r.symbol]
          return (
            <li key={r.symbol}>
              <Link href={`/t/${r.symbol}`} className="mk-trend__row" data-symbol={r.symbol} data-mk-row>
                <span className="mk-trend__rank mono">{String(i + 1).padStart(2, '0')}</span>
                <TokenIcon symbol={r.symbol} size={22} />
                <span className="mk-trend__id">
                  <span className="mono mk-trend__sym">{r.symbol}</span>
                  <span className="mk-trend__name">{symbolName(r.symbol)}</span>
                </span>
                <span className={`mk-trend__chg mono mkt-chg ${chgClass(q?.chgPct)}`}>{q ? fmtPct(q.chgPct) : '—'}</span>
                <span className="mk-trend__last mono">{q ? `$${fmtQuotePrice(q.last)}` : '—'}</span>
                <span className="mk-trend__asks mono">
                  {r.asks} {r.asks === 1 ? 'ASK' : 'ASKS'}
                </span>
              </Link>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** The board under the tool strip — its tab lights as the data scrolls. */
/** A board the tab strip can light: the three market sections, the Macro board and the Earn board. */
type BoardId = MarketSectionId | 'macro' | 'earn'

/** The board tabs stick under the top strip on a phone. They used to stay
 *  stuck to the end of the page (their sticky range is the whole column), so
 *  they sat over "how it works" and the footer with no board under them
 *  (squad mobile-sleek, round 3). This says when every board that is drawn
 *  has scrolled above the strip; the strip's nav wears `data-past` then and a
 *  phone hides it (sleek-markets.css). One passive scroll listener (capture:
 *  the phone frame scrolls inside an element), read once a frame; an
 *  observer would miss a jump that carries a board past the strip unseen. */
const TABS_LINE = 104 // the top strip (52px) + the stuck tabs (≈52px)
function useBoardsPast(): boolean {
  const [past, setPast] = useState(false)
  useEffect(() => {
    let frame = 0
    const read = () => {
      frame = 0
      let bottom = -Infinity
      for (const el of Array.from(document.querySelectorAll('section.mkt-sec'))) {
        const r = el.getBoundingClientRect()
        if (r.height > 0) bottom = Math.max(bottom, r.bottom) // a board the tabs switched away has no box
      }
      setPast(bottom !== -Infinity && bottom <= TABS_LINE)
    }
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(read)
    }
    read()
    document.addEventListener('scroll', queue, { capture: true, passive: true })
    window.addEventListener('resize', queue)
    return () => {
      document.removeEventListener('scroll', queue, { capture: true })
      window.removeEventListener('resize', queue)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])
  return past
}

function useActiveBoard(ids: readonly BoardId[]) {
  const [active, setActive] = useState<BoardId | null>(ids[0] ?? null)
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const visible = new Set<string>()
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.add(e.target.id)
          else visible.delete(e.target.id)
        }
        const top = ids.find((id) => visible.has(id))
        if (top) setActive(top)
      },
      // The band just under the tool strip (the brochure nav is gone on the
      // markets surface), down to mid-screen.
      { rootMargin: '-100px 0px -50% 0px' },
    )
    for (const id of ids) {
      const el = document.getElementById(id)
      if (el) io.observe(el)
    }
    return () => io.disconnect()
  }, [ids])
  return [active, setActive] as const
}

/** Map · List, remembered per browser (localStorage; SSR = the list, so the
 *  server HTML always carries every row for crawlers and no-JS). */
function useMarketsView(): [MarketsView, (v: MarketsView) => void] {
  const [view, setViewState] = useState<MarketsView>(DEFAULT_MARKETS_VIEW)
  useEffect(() => {
    try {
      setViewState(defaultMarketsView(window.localStorage.getItem(MARKETS_VIEW_KEY), window.innerWidth))
    } catch {
      /* the default view */
    }
  }, [])
  const setView = useCallback((v: MarketsView) => {
    setViewState(v)
    try {
      window.localStorage.setItem(MARKETS_VIEW_KEY, v)
    } catch {
      /* not remembered, still shown */
    }
  }, [])
  return [view, setView]
}

/** Under 640px the map view keeps the map AND renders the ledger under it
 *  (the phone's fallback: the map is the summary, the rows are the data).
 *  SSR = not a phone. */
function usePhone(): boolean {
  const [phone, setPhone] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)')
    const on = () => setPhone(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return phone
}

/** j/k (↓/↑) walk every row link on the page; Enter follows the focused one
 *  (it IS a link, so Enter is the browser's own). Typing in a field never
 *  triggers the keys. */
function useRowKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      const down = e.key === 'j' || e.key === 'ArrowDown'
      const up = e.key === 'k' || e.key === 'ArrowUp'
      if (!down && !up) return
      const rows = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[data-mk-row]'))
      if (rows.length === 0) return
      const at = rows.findIndex((r) => r === document.activeElement)
      // The Checkout front sits above the boards on `/` (components/home/front). A key pressed on one of its
      // controls is that control's, and while the front is still on screen with no row picked, an arrow is the
      // page's own scroll: the rows take the keys once a row is focused or the front has scrolled away.
      const front = document.querySelector<HTMLElement>('[data-home-front] .hf__full')
      if (front && front.getClientRects().length > 0) {
        if (t && front.contains(t)) return
        if (at < 0 && front.getBoundingClientRect().bottom > 0) return
      }
      const next = at < 0 ? (down ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, at + (down ? 1 : -1)))
      e.preventDefault()
      rows[next].focus()
      rows[next].scrollIntoView({ block: 'nearest' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export default function MarketsIndex({
  trending = [],
  tradable,
  lead,
  guide,
  claim,
  stripLead,
  tour,
  how,
  close,
  suggest,
}: {
  trending?: TrendingRow[]
  /** The measured venue verdicts, read server-side so the index's chips are right on the FIRST paint (lib/tradability-store). */
  tradable?: TradabilityMap
  /** THE FRONT DOOR's seats (squad front-door, 2026-10-06; re-seated
   *  2026-11-09): `lead` renders under the tool strip (THE READ on the
   *  splash); `guide` renders under the market boards, above Earn (the apps
   *  row). The index never decides what fills them. */
  lead?: ReactNode
  guide?: ReactNode
  /** The splash's claim block (SPLASH lane, components/home/SplashClaim):
   *  renders FIRST in the main column, above the sticky tool strip, and
   *  carries the page's visible h1 — so when it is given, the index's own
   *  sr-only "Markets" h1 steps aside (one h1 per page). */
  claim?: ReactNode
  /** The left end of the ask + account strip (MarketsTopStrip `lead`): the
   *  home's eyebrow, so it shares the controls' row on a stranger's page. */
  stripLead?: ReactNode
  /** THE LANDING's seats (squad landing, 2026-11-10): `tour` renders under
   *  the lead and above the market data (components/home/tour/Tour — the
   *  nine sides of the product); `how` REPLACES the small "How a chart
   *  executes" card under the boards (components/home/HowItWorks); `close`
   *  renders last in the data column (components/home/ClosingDoors). */
  tour?: ReactNode
  how?: ReactNode
  close?: ReactNode
  /** Suggestions (2026-11-17, components/home/SuggestionsBoard): open and
   *  closed GitHub issues and the door to make one. Renders above `close`. */
  suggest?: ReactNode
}) {
  // Idempotent, and deliberately during render: QuickAct reads the shared
  // store synchronously, so seeding in an effect would flash a chip the
  // server already knew nothing can fill.
  seedTradable(tradable)
  const router = useRouter()
  const pathname = usePathname()
  const sections = useMemo(() => marketSections(), [])
  const ids = useMemo(() => sections.map((s) => s.id), [sections])
  const boardIds = useMemo<readonly BoardId[]>(() => [...ids, 'macro', 'earn'], [ids])
  const [active, setActive] = useActiveBoard(boardIds)
  const boardsPast = useBoardsPast()
  const [view, setView] = useMarketsView()
  const phone = usePhone()
  const showMap = view === 'map'
  // The ledgers (Equities · Crypto · Perps) render in BOTH views (2026-11-17,
  // Nate: "we used to have a crypto section here next to macro along with
  // stocks"). From 09-15 they rendered in the list only, and a wide screen
  // opens on the map, so the desktop home showed Macro and Earn with no stock
  // or crypto board under the map. Now the map is the summary on top and the
  // boards follow it, the way the phone has always had it; List only drops
  // the map.
  // The board tabs in MAP view on a desktop (2026-11-17, #1082): a tab
  // filters the heat map to its section and brings the map in under the
  // strip (the board itself is further down). In the list and on a phone the
  // tab stays a plain anchor to its board.
  const [mapSection, setMapSection] = useState<MapSection>('all')
  const boardsAreMapped = showMap && !phone
  const pickBoard = useCallback(
    (id: MarketSectionId, e?: { preventDefault: () => void }) => {
      setActive(id)
      if (!boardsAreMapped) return
      e?.preventDefault()
      setMapSection(mapSectionOf(id))
      try {
        window.history.replaceState(window.history.state, '', `#${id}`)
      } catch {
        /* the filter still applies */
      }
      scrollUnderBar(document.querySelector('.mk-map-seat'))
    },
    [boardsAreMapped, setActive],
  )
  // Arriving on /#crypto with the map remembered: the map opens on Crypto.
  useEffect(() => {
    if (!boardsAreMapped) return
    const id = window.location.hash.slice(1) as MarketSectionId
    if (ids.includes(id)) {
      setMapSection(mapSectionOf(id))
      setActive(id)
    }
  }, [boardsAreMapped, ids, setActive])
  const open = useCallback((symbol: string) => router.push(`/t/${symbol}`), [router])
  // ONE act door for the index: every board's and every row's QuickAct
  // chips (EXEC) run in the app the way the rail's own chips do —
  // a visitor with no wallet connects first (lib/use-connect-to-act, the
  // WatchlistRail pattern), and the tap itself is the SEND: the ask travels
  // out of band (lib/arrival-intent — same tab, 60s, one shot) and /chat
  // fires it on arrival. The URL stays a plain /chat, so nothing pasted
  // anywhere ever fires a turn. No storage / a fenced ask degrades to the
  // old `?prompt=` prefill, which the door's email + Google lanes keep
  // using anyway (they land after an OAuth round trip, past the TTL).
  const promptHref = (ask: string) => `/chat?prompt=${encodeURIComponent(ask)}`
  const handOff = useCallback(
    (ask: string) => {
      const handed = writeArrivalIntent({ text: ask, from: pathname ?? '' })
      router.push(handed ? ARRIVAL_APP_HREF : promptHref(ask))
    },
    [pathname, router],
  )
  const { act: indexAct, door: indexDoor } = useConnectToAct({ run: handOff, redirectFor: promptHref })
  useRowKeys()

  // Two grid items for the page's .mkt-frame: the data column and the side
  // column — the ask + account strip, then the docked watchlist rail
  // (app/markets/page.tsx adds the footer slot under the data).
  return (
    <>
      <main className="mkt-frame__main" data-view={view} data-map-fallback={view === 'map' && phone ? 'list' : undefined}>
        {claim ?? <h1 className="sr-only">Markets</h1>}

        {/* ── Tool strip: the search door (it opens the one pop-up panel, components/markets/search) + view toggle + board tabs, sticky at the top ── */}
        <div className="mkt-frame__bar">
          <SymbolSearchTrigger variant="bar" />
          <div className="mk-view" role="group" aria-label="Board view">
            <button type="button" className={`mk-view__btn${view === 'map' ? ' is-on' : ''}`} aria-pressed={view === 'map'} onClick={() => setView('map')} title="Heat map">
              <LayoutGrid className="mk-view__icon" aria-hidden />
              <span>Map</span>
            </button>
            <button type="button" className={`mk-view__btn${view === 'list' ? ' is-on' : ''}`} aria-pressed={view === 'list'} onClick={() => setView('list')} title="Terminal list">
              <Rows3 className="mk-view__icon" aria-hidden />
              <span>List</span>
            </button>
          </div>
          <nav className="mkt-frame__tabs" aria-label="Boards" data-past={boardsPast || undefined}>
            {sections.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                className={`mkt-frame__tab${active === s.id ? ' is-on' : ''}`}
                aria-current={active === s.id ? 'location' : undefined}
                onClick={(e) => pickBoard(s.id, e)}
                data-tab={s.id}
              >
                {TAB_LABELS[s.id]}
                <span className="mkt-frame__tabcount mono">{s.rows.length}</span>
              </a>
            ))}
            {/* Macro (2026-11-09): the indexes, the 10-year, the dollar and commodities. Its board renders in both views. */}
            <a href="#macro" className={`mkt-frame__tab${active === 'macro' ? ' is-on' : ''}`} aria-current={active === 'macro' ? 'location' : undefined} onClick={() => setActive('macro')} data-tab="macro">
              Macro
              <span className="mkt-frame__tabcount mono">{MACRO_ROWS.length}</span>
            </a>
            <a href="#earn" className={`mkt-frame__tab${active === 'earn' ? ' is-on' : ''}`} aria-current={active === 'earn' ? 'location' : undefined} onClick={() => setActive('earn')} data-tab="earn">
              Earn
              <span className="mkt-frame__tabcount mono">3</span>
            </a>
            {/* The live tape (2026-10-06): a page, not a board — the venue's fills as they land, every row a button. */}
            <Link href="/live" className="mkt-frame__tab mkt-frame__tab--live" data-tab="live" prefetch={false}>
              <span className="mk-dot mk-dot--open" aria-hidden />
              Live
            </Link>
          </nav>
        </div>

        {/* ── The lead seat: the live pulse on the splash (components/home) ── */}
        {lead && (
          <div className="mk-lead-seat" data-seat="Lead">
            {lead}
          </div>
        )}

        {/* ── The tour seat: everything it does, a door into each side (components/home/tour) ── */}
        {tour && (
          <div className="mk-tour-seat" data-seat="Tour">
            {tour}
          </div>
        )}

        {/* The session strip and the movers tape rode here until 2026-11-09: the
            lead (THE READ, components/home/TheRead) now says the bell in its
            eyebrow and names the day's movers in its own line, so the first
            screen is the read and then the map. */}

        {/* ── The market data ── */}
        <div className="mkt-frame__data">
          <Trending rows={trending} />
          {showMap && (
            <section className="mk-map-seat" data-seat="MarketMap" aria-label="Market map">
              <MarketMap
                section={mapSection}
                onOpen={open}
                onSectionChange={(next) => {
                  setMapSection(next)
                  const board = boardOfMap(next)
                  if (board) setActive(board)
                }}
              />
              <p className="mk-map-seat__hint mono">
                MAP · size by liquidity, colour by move · the boards follow · <button type="button" className="mk-map-seat__flip" onClick={() => setView('list')}>hide the map</button>
              </p>
            </section>
          )}
          {sections.map((s) => <Board key={s.id} section={s} onAsk={indexAct} />)}
          {/* MACRO — under the tradable boards, in BOTH views (the map sizes by liquidity; an index has none). */}
          <MacroBoard onAsk={indexAct} />
          {/* ── The guide seat (the apps row on the splash): under the markets,
              above the yield board — the markets lead, the apps follow (2026-11-09). ── */}
          {guide && (
            <div className="mk-guide-seat" data-seat="Guide">
              {guide}
            </div>
          )}
          {/* EARN — the yield board: where an asset earns across dapps, one chip per
              row through the same connect-to-act door as the ledgers. Renders in
              both views (the map has no rates). */}
          <EarnBoard onAsk={indexAct} />
          {/* ── The how seat (the landing's trust section) or the index's own small card ── */}
          {how ? (
            <div className="mk-how-seat" data-seat="How">
              {how}
            </div>
          ) : (
            <section className="mkt-card mkt-frame__how" aria-labelledby="mkt-how">
              <h2 id="mkt-how" className="mkt-card__title">
                How a chart executes
              </h2>
              <ol className="mkt-frame__steps">
                <li>Pick a symbol. The candles are live and keyless.</li>
                <li>Tap a chip or write the sentence — “Buy $10 of AAPL”.</li>
                <li>Pantessa builds the guarded transaction. No model writes calldata.</li>
                <li>Your wallet signs. That signature is the only gate.</li>
              </ol>
              <p className="mkt-card__note">
                Non-custodial. No broker account, no KYC to look. <Link href="/docs" className="mkt-link">How it works →</Link>
              </p>
            </section>
          )}
          {/* ── The suggest seat: what people asked us to build (components/home/SuggestionsBoard) ── */}
          {suggest && (
            <div className="mk-suggest-seat" data-seat="Suggest">
              {suggest}
            </div>
          )}
          {/* ── The close seat: the ways in, once more (components/home/ClosingDoors) ── */}
          {close && (
            <div className="mk-close-seat" data-seat="Close">
              {close}
            </div>
          )}
          <p className="mk-keys mono" aria-label="Keyboard">
            <kbd>j</kbd>
            <kbd>k</kbd> move · <kbd>↵</kbd> open · <kbd>⌘K</kbd> ask
          </p>
        </div>
      </main>

      {/* ── The side column: ask + account on top, the watchlist docked
          under it at full height ── */}
      <MarketsSide label="Your watchlist" lead={stripLead}>
        <WatchlistSlot />
      </MarketsSide>
      {indexDoor}
    </>
  )
}
