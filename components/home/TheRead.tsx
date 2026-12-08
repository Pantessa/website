'use client'

// THE READ — the home's lead (2026-11-09; rules in lib/read, pinned).
// A DESK OF TOKENS since 2026-11-20 (rules in lib/read-desk, pinned).
//
// SIMPLIFIED 2026-12-08 (Nate: "let's simplify the landing"): the sentence
// over the tiles and the chart of the pick are gone. The frame is now a wall
// of tiles, each a live day's chart and a link onto its market's own page:
// the visitor's OPEN WATCHLIST when it holds anything the app can chart, the
// crypto desk when it does not. Under the wall ride two rows of text (the
// macro backdrop, then what is moving off the wall, with the bell), and in
// the chart's old place sits the Called it shelf (`called`, a server
// component the page hands down; components/home/CalledShelf).
//
// It opens no stream: the tiles re-read cached routes every 30s while the tab
// is in view, and nothing here fires a turn or builds an order. Acting
// happens on the market's own page, one press away.
//
// The server renders the whole first frame from the snapshot the page read
// (the crypto desk's tiles, the backdrop, the shelf). Whose list it is and
// the clock words are the browser's and land after mount; a returning
// visitor's tiles open on what this browser last drew for them while the
// lists load. Every link out of the card is a SpineLink (the app's own door).

import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import SpineLink from '@/components/SpineLink'
import TokenIcon from '@/components/TokenIcon'
import { useWatchlists } from '@/components/markets/watchlist/useWatchlists'
import { fmtCountdown, sessionStripFor } from '@/lib/markets'
import { DEFAULT_LIST_NAME } from '@/lib/watchlists'
import { READ_REFRESH_MS, fmtReadChange, fmtReadPct, readChart, readTone, type ReadPoint, type ReadQuote, type ReadSnapshot } from '@/lib/read'
import { DESK_MEMORY_KEY, DESK_SOURCES_LINE, DESK_VIEW_KEY, deskBackdrop, deskFetchSymbols, deskMovers, deskPageHref, deskPlan, deskQuote, deskTileTag, fmtDeskValue, parseDeskMemory, type DeskItem } from '@/lib/read-desk'
import './read.css'

/** A tile's day as two paths in a stretched box: the line, and the same line closed to the floor. */
function tileSpark(points: readonly ReadPoint[]): { line: string; area: string } | null {
  if (points.length < 2) return null
  const step = Math.max(1, Math.ceil(points.length / 48))
  const thin = points.filter((_, i) => i % step === 0 || i === points.length - 1)
  const c = readChart(thin, null, 120, 36, 0.14)
  return c ? { line: c.line, area: c.area } : null
}

/** Columns the tile wall is laid on: one row to eight tiles, two rows past that (every row once "show all" is on). */
function wallCols(cells: number, all: boolean): number {
  if (all) return 8
  return cells <= 8 ? Math.max(cells, 4) : Math.ceil(cells / 2)
}

export default function TheRead({ initial, called }: { initial: ReadSnapshot; called?: ReactNode }) {
  const [snap, setSnap] = useState<ReadSnapshot>(initial)
  // Clock words are the browser's: null on the server and the first paint.
  const [now, setNow] = useState<Date | null>(null)

  // ── Whose desk: the open watchlist, or the crypto desk ──
  // A second instance of the rail's hook (it reads no holdings; the rail's
  // writes reach it, components/markets/watchlist/useWatchlists announceLists).
  const wl = useWatchlists({ holdings: false })
  // What this browser last drew as YOURS, read after mount (the server has no memory).
  const [memory, setMemory] = useState<string[]>([])
  // 'desk': the visitor chose the crypto desk over their own list (remembered).
  const [view, setView] = useState<'auto' | 'desk'>('auto')
  const [all, setAll] = useState(false)
  // Loaded for this visitor AND the open list chosen (one render sits between the two).
  const listReady = wl.ready && (wl.lists.length === 0 || wl.active !== null)
  const listSymbols = listReady ? (wl.active?.symbols ?? null) : memory
  const mine = useMemo(() => deskPlan(listSymbols, { all }), [listSymbols, all])
  const hasList = mine.mode === 'yours'
  const plan = useMemo(() => (view === 'desk' && hasList ? deskPlan(null) : mine), [view, hasList, mine])
  const inList = useMemo(() => new Set(mine.owned.map((i) => i.key)), [mine])
  const backdrop = useMemo(() => deskBackdrop(plan), [plan])

  useEffect(() => {
    try {
      setMemory(parseDeskMemory(window.localStorage.getItem(DESK_MEMORY_KEY)))
      if (window.localStorage.getItem(DESK_VIEW_KEY) === 'desk') setView('desk')
    } catch {
      /* a per-browser convenience only */
    }
  }, [])
  const listKey = listReady ? (wl.active?.symbols ?? []).join(',') : null
  useEffect(() => {
    if (listKey === null) return
    try {
      window.localStorage.setItem(DESK_MEMORY_KEY, JSON.stringify(listKey ? listKey.split(',') : []))
    } catch {
      /* a per-browser convenience only */
    }
  }, [listKey])
  const chooseView = useCallback((next: 'auto' | 'desk') => {
    setView(next)
    try {
      if (next === 'desk') window.localStorage.setItem(DESK_VIEW_KEY, 'desk')
      else window.localStorage.removeItem(DESK_VIEW_KEY)
    } catch {
      /* a per-browser convenience only */
    }
  }, [])
  // A suggested token joins the open list (the first one makes the list).
  const watch = useCallback(
    (symbol: string) => {
      if (!listReady) return
      if (wl.active) void wl.addSymbols(wl.active.id, [symbol])
      else void wl.createList(DEFAULT_LIST_NAME, [symbol])
    },
    [listReady, wl],
  )

  const [extra, setExtra] = useState<Record<string, ReadQuote>>({})
  const quoteOf = useCallback((item: DeskItem) => deskQuote(item, snap, extra), [snap, extra])

  // ── The clock + the refresh (only while the tab is in view) ──
  useEffect(() => {
    setNow(new Date())
    let stopped = false
    const pull = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const res = await fetch('/api/markets/read', { cache: 'no-store' })
        if (!res.ok) return
        const next = (await res.json()) as ReadSnapshot
        if (!stopped && next && next.asOf && Object.keys(next.quotes ?? {}).length > 0) setSnap((prev) => (next.asOf >= prev.asOf ? next : prev))
      } catch {
        /* the tiles keep the last read */
      }
    }
    // A snapshot the server could not fill, or one a cache held for a while, is re-read at once.
    if (Object.keys(initial.quotes).length === 0 || Date.now() - initial.asOf > READ_REFRESH_MS) void pull()
    const id = setInterval(() => {
      setNow(new Date())
      void pull()
    }, READ_REFRESH_MS)
    const onVis = () => {
      if (document.visibilityState === 'visible') void pull()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      stopped = true
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [initial])

  // ── The list's own quotes: one cached read for every tile the snapshot does not carry ──
  const fetchKey = useMemo(() => deskFetchSymbols(plan, snap).join(','), [plan, snap])
  useEffect(() => {
    if (!fetchKey) return
    let stopped = false
    const pull = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const res = await fetch(`/api/markets/read?symbols=${encodeURIComponent(fetchKey)}`, { cache: 'no-store' })
        if (!res.ok) return
        const body = (await res.json()) as { quotes?: Record<string, ReadQuote> }
        if (!stopped && body.quotes) setExtra((prev) => ({ ...prev, ...body.quotes }))
      } catch {
        /* the tiles keep the last read */
      }
    }
    void pull()
    const id = setInterval(() => void pull(), READ_REFRESH_MS)
    const onVis = () => {
      if (document.visibilityState === 'visible') void pull()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      stopped = true
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [fetchKey])

  const session = now ? sessionStripFor(now) : null
  const movers = useMemo(() => deskMovers(snap, plan), [snap, plan])
  const moverRows = [...movers.tokens, ...movers.stocks]
  const cells = plan.tiles.length + (plan.hidden > 0 ? 1 : 0)

  return (
    <section className="read" data-read data-mode={plan.mode} data-quotes={Object.keys(snap.quotes).length} aria-label={plan.mode === 'yours' ? 'Your read: your watchlist, live' : 'The read: the crypto desk, live'}>
      <header className="read__eyebrow mono">
        <span className="read__kicker">{plan.mode === 'yours' ? 'Your read' : 'The read'}</span>
        {/* Whose read: a visitor with a list can flip to the crypto desk and back (remembered per browser). The list's
            own name is its tab, so the eyebrow says it once. The bell sits under the tiles (QUIET, 2026-12-01). */}
        {hasList && (
          <span className="read__views" role="group" aria-label="Whose read">
            <button type="button" className={`read__view${view === 'auto' ? ' is-on' : ''}`} aria-pressed={view === 'auto'} onClick={() => chooseView('auto')} data-journey="Read view: yours">
              <span className="read__viewname">{wl.active?.name ?? 'Yours'}</span> · {mine.owned.length}
            </button>
            <button type="button" className={`read__view${view === 'desk' ? ' is-on' : ''}`} aria-pressed={view === 'desk'} onClick={() => chooseView('desk')} data-journey="Read view: crypto desk">
              Crypto desk
            </button>
          </span>
        )}
      </header>

      {/* The wall: one tile a token, each a live day's chart and the way onto that market's own page (Nate, 2026-11-25). */}
      <div className="read__tiles" role="group" aria-label={plan.mode === 'yours' ? 'Your watchlist on the read' : 'The crypto desk'} data-cells={cells} style={{ '--read-cols': wallCols(cells, all) } as CSSProperties}>
        {plan.tiles.map(({ item: i, own }) => {
          const tq = quoteOf(i)
          const tag = deskTileTag(i, tq)
          const spark = tq ? tileSpark(tq.points) : null
          const href = deskPageHref(i)
          const cls = `read__tile is-${readTone(tq?.chg, i.unit)}`
          const face = (
            <>
              <span className="read__tilehead">
                {i.icon && (
                  <span className="read__tileicon" aria-hidden>
                    <TokenIcon symbol={i.icon} size={18} />
                  </span>
                )}
                <span className="read__tilelabel">{i.label}</span>
                {tag && <i className={`read__tag read__tag--${tag === '24/7' ? 'always' : 'closed'}`} title={tag === '24/7' ? 'Trades around the clock' : 'Closed: the last session’s close'} aria-hidden />}
                {tag === 'closed' && <span className="sr-only"> (closed)</span>}
              </span>
              <span className="read__tilelast mono">{fmtDeskValue(i, tq?.last)}</span>
              <span className="read__tilechg mono">{fmtReadChange(i, tq?.chg)}</span>
              <svg className="read__spark" viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden>
                {spark && (
                  <>
                    <path className="read__sparkarea" d={spark.area} />
                    <path className="read__sparkline" d={spark.line} vectorEffect="non-scaling-stroke" />
                  </>
                )}
              </svg>
            </>
          )
          return (
            <div key={i.key} className={`read__cell${own || plan.mode === 'desk' ? '' : ' is-suggested'}`}>
              {/* A market with no page of its own is still read here; it is just not a door. */}
              {href ? (
                <SpineLink href={href} prefetch={false} className={cls} data-read-tile={i.key} data-kind={i.kind} data-journey={`Read tile ${i.key}`}>
                  {face}
                </SpineLink>
              ) : (
                <div className={`${cls} is-still`} data-read-tile={i.key} data-kind={i.kind}>
                  {face}
                </div>
              )}
              {/* A token the desk suggests is one press from the visitor's list (the first press makes the list). */}
              {!inList.has(i.key) && listReady && (
                <button type="button" className="read__watch" onClick={() => watch(i.key)} aria-label={`Add ${i.key} to your watchlist`} title={`Add ${i.key} to your watchlist`} data-read-watch={i.key} data-journey={`Read watch ${i.key}`}>
                  +
                </button>
              )}
            </div>
          )
        })}
        {plan.hidden > 0 && (
          <button type="button" className="read__more mono" onClick={() => setAll(true)} data-journey="Read: show all">
            +{plan.hidden} more
            <span className="read__morehint">on your list</span>
          </button>
        )}
      </div>

      {/* The rest of the market, as two ruled lines of text under the wall: the macro backdrop (each a link onto its
          market's page), then what is moving that the wall does not hold, with the bell at the row's end. */}
      <div className="read__context">
        {backdrop.length > 0 && (
          <div className="read__backdrop" role="group" aria-label="The backdrop: stocks, rates, the dollar and commodities">
            <span className="read__backlab mono">Backdrop</span>
            <span className="read__backrow">
              {backdrop.map((i) => {
                const bq = quoteOf(i)
                const href = deskPageHref(i)
                const cls = `read__back is-${readTone(bq?.chg, i.unit)}`
                const face = (
                  <>
                    <span className="read__backname">{i.label}</span>
                    <span className="read__backlast mono">{fmtDeskValue(i, bq?.last)}</span>
                    <span className="read__backchg mono">{fmtReadChange(i, bq?.chg)}</span>
                  </>
                )
                return href ? (
                  <SpineLink key={i.key} href={href} prefetch={false} className={cls} data-read-back={i.key} data-journey={`Read: ${i.label}`}>
                    {face}
                  </SpineLink>
                ) : (
                  <span key={i.key} className={`${cls} is-still`} data-read-back={i.key}>
                    {face}
                  </span>
                )
              })}
            </span>
          </div>
        )}
        <div className="read__under">
          {moverRows.length > 0 && (
            <p className="read__movers">
              <span className="read__moverslab mono">{plan.mode === 'yours' ? 'Off your list' : 'Also moving'}</span>
              <span className="read__moverrow">
                {moverRows.map((m) => (
                  <SpineLink key={m.symbol} href={`/t/${m.symbol}`} className={`read__mover is-${m.chgPct > 0 ? 'up' : 'down'}`} prefetch={false} data-journey={`Read mover ${m.symbol}`}>
                    <b>{m.symbol}</b> <span className="mono">{fmtReadPct(m.chgPct)}</span>
                  </SpineLink>
                ))}
              </span>
            </p>
          )}
          <span className="read__clock mono">
            <span className="read__always">
              <i className="mk-dot mk-dot--always" aria-hidden />
              tokens and perps here trade 24/7
            </span>
            <span className="read__session" data-nyse={session ? (session.nyse.open ? 'open' : 'closed') : undefined} suppressHydrationWarning>
              {session && (
                <>
                  <i className={`mk-dot ${session.nyse.open ? 'mk-dot--open' : 'mk-dot--closed'}`} aria-hidden />
                  {session.nyse.label} · {session.nyse.bell === 'closes' ? 'closes in' : 'opens in'} {fmtCountdown(session.nyse.minsToBell)}
                </>
              )}
            </span>
          </span>
        </div>
      </div>

      {/* Who called it, in the chart's old place (2026-12-08): the page's own server component, handed down whole.
          No featured record → no stage and no rule left behind. */}
      {called && (
        <div className="read__called" data-read-called>
          {called}
        </div>
      )}

      <footer className="read__foot mono">{DESK_SOURCES_LINE}</footer>
    </section>
  )
}
