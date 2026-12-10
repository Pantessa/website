'use client'

// "Who called it on <SYM>": the X accounts scanned on this market, as one calm
// row right under the chart (squad asset-page, lane `called`).
//
// One read, the board's own: GET /api/x/board?sym=<SYM> → { entries, failed },
// already ranked (never re-sorted here). A cell is one account: who, the whole
// tally as one bar and its counts (a miss count is always printed beside the
// hits), and one press that plots the account on the chart above. The press is
// made in place: the address takes `?x=<handle>` and a state-less popstate
// tells the page's own reader (lib/called-it/use-record useCalledAddress) to
// open it. That path never starts a scan. A new tab, or a browser without
// scripts, follows the same address as a link.
//
// States: a reserved line while the read is out (the height of the empty
// state, so the common case does not move the page); one quiet line with the
// door when nobody has been plotted; nothing at all when the read failed;
// nothing while the chart is parked. Every number is the entry's own. A
// display name is a text node.

import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import Link from 'next/link'
import type { BoardEntry } from '@/lib/called-it/gtm'
import { VERDICT_WORDS, headlineScope } from '@/lib/called-it/spec'
import { initialOf } from '@/lib/called-it/card-layout'
import { useCalled } from '@/lib/called-it/use-record'
import HandleDoor from '@/components/called/HandleDoor'
import ScoreBar from '@/components/sleek/ScoreBar'
import VerdictTile from '@/components/sleek/VerdictTile'
import {
  avatarSrc,
  boardHref,
  boardView,
  displayName,
  handleLine,
  isOnChart,
  plotHref,
  stripCounts,
  stripEntries,
  stripNoneLine,
  stripPlotAddress,
  stripSpoken,
  stripStanding,
  stripTitle,
} from '@/components/markets/community/called-board-rules'
import './scanned-strip.css'

export type ScannedStripProps = {
  symbol: string
  /** The chart is parked (a tab without it): the strip parks with it. */
  parked?: boolean
  /**
   * Optional, from the server: how many accounts it already knows are scanned on this market. The strip only uses it
   * to hold the right height while its own read is out (a row when there are some, the one line when there are none).
   * It is never drawn as a number. Left out, the strip holds the one line.
   */
  expect?: number
}

const KEY = ['right', 'wrong', 'flat', 'open'] as const

type Read = { entries: BoardEntry[]; failed: boolean } | 'loading' | 'error'

export default function ScannedStrip({ symbol, parked, expect }: ScannedStripProps) {
  const [read, setRead] = useState<Read>('loading')
  const [all, setAll] = useState(false)
  const [door, setDoor] = useState(false)
  const id = useId()
  const formRef = useRef<HTMLDivElement | null>(null)
  // The handle on the chart now, from the page's own store (null until the page has read its address).
  const plotted = useCalled((s) => (s.symbol === symbol ? (s.plot?.handle ?? null) : null))

  useEffect(() => {
    let dead = false
    setRead('loading')
    setAll(false)
    setDoor(false)
    readBoard(symbol).then((r) => !dead && setRead(r))
    return () => {
      dead = true
    }
  }, [symbol])

  // A handle scanned just now (through a door on this page) is on the chart and not in the row yet: the row is read
  // once more, past the browser's own half-minute hold. Once per handle; a failed second read keeps the row it had.
  const scannedNow = useCalled((s) => (s.symbol === symbol && s.plot && s.response?.status === 'ready' && s.record?.scanned ? s.plot.handle : null))
  const reread = useRef<string | null>(null)
  useEffect(() => {
    if (!scannedNow || typeof read !== 'object' || reread.current === `${symbol}|${scannedNow}`) return
    if (read.entries.some((e) => isOnChart(e, scannedNow))) return
    reread.current = `${symbol}|${scannedNow}`
    let dead = false
    readBoard(symbol, 'reload').then((r) => !dead && typeof r === 'object' && !r.failed && setRead(r))
    return () => {
      dead = true
    }
  }, [scannedNow, read, symbol])

  // A handle plotted through the door closes the door: the chart above is the answer.
  useEffect(() => {
    if (plotted) setDoor(false)
  }, [plotted])
  // The door opened: the cursor goes where the handle is typed (as the chart bar's own door does).
  useEffect(() => {
    if (door) formRef.current?.querySelector<HTMLInputElement>('[data-called-input]')?.focus({ preventScroll: true })
  }, [door])

  if (parked) return null
  const view = boardView(read)
  if (view === 'hidden') return null
  if (view === 'loading') return <div className="scn scn--wait" data-scanned="loading" data-hold={expect && expect > 0 ? 'row' : 'line'} aria-hidden />

  // The door's form, in place: the same one the chart's bar opens (it plots on this chart, and a handle nobody has
  // scanned is the form's own business, as it is there).
  const form = door && (
    <div className="scn__form" id={`${id}-door`} ref={formRef}>
      <HandleDoor variant="chart" symbol={symbol} onPlot={(h, s) => useCalled.getState().plotHandle(h, s)} />
    </div>
  )

  if (view === 'none') {
    return (
      <div className="scn scn--none" data-scanned="0">
        <p className="scn__noneline">
          {stripNoneLine(symbol)}{' '}
          <button type="button" className="scn__nonedoor" aria-expanded={door} aria-controls={`${id}-door`} onClick={() => setDoor((o) => !o)} data-journey="scanned_strip_door">
            Plot a handle
          </button>
        </p>
        {form}
      </div>
    )
  }

  const entries = typeof read === 'object' ? read.entries : []
  const { shown, hidden } = stripEntries(entries, all)

  return (
    <section className="scn" aria-labelledby={`${id}-t`} data-scanned={String(entries.length)}>
      <h2 className="scn__title sk-display" id={`${id}-t`}>
        {stripTitle(symbol)}
      </h2>
      <ul className="scn__rail sk-rail">
        {shown.map((e) => (
          <li key={`${e.handle}:${e.symbol}`}>
            <Cell entry={e} on={isOnChart(e, plotted)} />
          </li>
        ))}
        {hidden > 0 && (
          <li>
            <More rest={entries.slice(shown.length)} onPress={() => setAll(true)} />
          </li>
        )}
        <li>
          <button type="button" className="scn-end scn-end--door" aria-expanded={door} aria-controls={`${id}-door`} onClick={() => setDoor((o) => !o)} data-journey="scanned_strip_door">
            <b aria-hidden>@</b>
            <span>{plotted ? 'Plot another handle' : 'Plot a handle'}</span>
          </button>
        </li>
      </ul>
      {form}
      <div className="scn__foot">
        {/* The key to the marks, once for the row: the same four tiles the chart pins a call with. */}
        <ul className="scn__key">
          {KEY.map((v) => (
            <li key={v}>
              <VerdictTile verdict={v} size={12} bare />
              {VERDICT_WORDS[v]}
            </li>
          ))}
        </ul>
        <p className="scn__fine">
          {stripStanding}{' '}
          <Link href="/x" className="scn__how">
            How it is judged
          </Link>
        </p>
      </div>
    </section>
  )
}

/** The board's own read for one market. Never throws: a read that did not come back whole is 'error'. */
function readBoard(symbol: string, cache?: RequestCache): Promise<Exclude<Read, 'loading'>> {
  return fetch(boardHref(symbol), cache ? { cache } : undefined)
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { entries?: BoardEntry[]; failed?: boolean } | null): Exclude<Read, 'loading'> => (d && Array.isArray(d.entries) ? { entries: d.entries, failed: d.failed === true } : 'error'))
    .catch((): 'error' => 'error')
}

/** How many faces the "see more" end shows before it says "+N". */
const MORE_FACES = 4

/**
 * The row's "see more" end: the faces of the accounts it holds back, overlapped, and their handles under them, so the
 * press says who is waiting. A face whose picture does not load falls back to its initial, as a cell's does.
 */
function More({ rest, onPress }: { rest: BoardEntry[]; onPress: () => void }) {
  const faces = rest.slice(0, MORE_FACES)
  const extra = rest.length - faces.length
  const handles = rest.slice(0, 2).map((e) => `@${e.handle}`)
  const word = rest.length === 1 ? 'account' : 'accounts'
  return (
    <button type="button" className="scn-more" onClick={onPress} aria-label={`See ${rest.length} more ${word}: ${rest.map((e) => `@${e.handle}`).join(', ')}`} data-journey="scanned_strip_more">
      <span className="scn-more__faces" aria-hidden>
        {faces.map((e) => (
          <Face key={e.handle} entry={e} />
        ))}
        {extra > 0 && <span className="scn-more__face scn-more__face--n sk-num">+{extra}</span>}
      </span>
      <span className="scn-more__handles" aria-hidden>
        {handles.join(' \u00b7 ')}
        {rest.length > handles.length ? ` +${rest.length - handles.length}` : ''}
      </span>
      <span className="scn-more__go" aria-hidden>
        See {rest.length} more
      </span>
    </button>
  )
}

function Face({ entry: e }: { entry: BoardEntry }) {
  const [ok, setOk] = useState(true)
  const src = avatarSrc(e.avatarUrl)
  return <span className="scn-more__face">{src && ok ? <img src={src} alt="" width={30} height={30} loading="lazy" referrerPolicy="no-referrer" onError={() => setOk(false)} /> : initialOf(e.name, e.handle)}</span>
}

function Cell({ entry: e, on }: { entry: BoardEntry; on: boolean }) {
  const [imgOk, setImgOk] = useState(true)
  const src = avatarSrc(e.avatarUrl)
  const name = displayName(e)
  const scope = headlineScope(e.headline)
  const spoken = stripSpoken(e.tally, VERDICT_WORDS)

  const press = (ev: MouseEvent<HTMLAnchorElement>) => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return
    // The page's store is not on this market (it has not read its address yet): the link itself is the press.
    if (useCalled.getState().symbol !== e.symbol) return
    ev.preventDefault()
    if (!on) {
      window.history.pushState(null, '', stripPlotAddress(e, window.location.pathname, window.location.search))
      // Next's router ignores a popstate with no state; the page's own readers (the plot, the tab) take it.
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
    }
    // The chart is the answer: bring it on screen.
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  return (
    <a className="scn-cell" href={plotHref(e)} onClick={press} aria-current={on ? 'true' : undefined} aria-label={`${name}, @${e.handle}. ${spoken}${scope ? `, ${scope}` : ''}. ${on ? 'On the chart now.' : 'Plot on the chart.'}`} data-journey="scanned_strip_plot">
      <span className="scn-cell__avatar" aria-hidden>
        {src && imgOk ? <img src={src} alt="" width={36} height={36} loading="lazy" referrerPolicy="no-referrer" onError={() => setImgOk(false)} /> : initialOf(e.name, e.handle)}
      </span>
      <span className="scn-cell__who">
        <span className="scn-cell__name">
          <bdi>{name}</bdi>
          {e.verified && <span className="scn-cell__verified">Verified</span>}
          <span className="scn-cell__go">{on ? 'On chart' : 'Plot'}</span>
        </span>
        <span className="scn-cell__handle">{handleLine(e)}</span>
      </span>
      {/* The whole tally: one bar, then every count it is made of. A zero beside "missed" is printed, never left out. */}
      <ScoreBar counts={e.tally} words={VERDICT_WORDS} bare className="scn-cell__bar" />
      <span className="scn-cell__nums" aria-hidden>
        {stripCounts(e.tally).map((c) => (
          <span key={c.verdict} className="scn-cell__n" title={`${c.n} ${VERDICT_WORDS[c.verdict]}`}>
            <VerdictTile verdict={c.verdict} size={14} />
            <b className="sk-num">{c.n}</b>
          </span>
        ))}
      </span>
      {/* The total, and beside it the scope of a record read in part (the board's rule: a partial tally says so). */}
      <span className="scn-cell__total">
        {e.tally.total} {e.tally.total === 1 ? 'call' : 'calls'}
        {scope ? `, ${scope}` : ''}
      </span>
    </a>
  )
}
