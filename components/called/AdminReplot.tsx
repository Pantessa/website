'use client'

// THE ADMIN'S REPLOT (Nate, 2026-12-08): "allow the admin to replot them when
// we enter again, just for admins."
//
// A record already plotted answered every new ask with itself: inside a day
// the record is fresh, after a day a scan reads only what was posted since.
// Nothing on the site read FURTHER BACK, so an account whose first scan
// stopped at its cap of posts stayed stopped there, months short of the year
// every scan is meant to cover. The deep setting (spec DEEP_SCAN: the whole
// year, 800 posts a pass) could only be run from a script.
//
// This is that read, on the record's own page, for an admin. The page mounts
// it only for a wallet session on the admin list (decided on the server; the
// browser is told nothing it could switch on), and the scan route refuses the
// flag from anybody else, so a button drawn by mistake still runs nothing.
//
// One press does what the batch script does for one pair:
//   1. the record is more than a day old: an ordinary scan reads the newer posts;
//   2. ONE deep pass reads the stretch between the year's start and what the finished scans reached;
//   3. the posts a pass had no time to label are finished (free: nothing is read from X).
// A pass that stops at its cap leaves the rest for the next press: the page
// reloads onto the record, says how far back it now reads, and offers this again.
//
// `auto`: the admin just typed this handle into the door and pressed Plot
// (lib/called-it/use-record plotIntent*: a mark in this tab's session, two
// minutes long, read once). That press is the ask, so the replot starts by
// itself. A page opened from a link, or from an "Already plotted" chip, never does.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RecordResponse } from '@/lib/called-it/spec'
import { asRecordResponse, beginScan, endScan, plotIntentMatches, PLOT_INTENT_KEY } from '@/lib/called-it/use-record'

export interface AdminReplotProps {
  handle: string
  symbol: string
  /** The record's last scan finished more than a day ago: the newer posts are read first. */
  stale: boolean
  /** Start by itself when the door's press brought the admin here. */
  auto?: boolean
}

/** Free finishing passes one press may take. Each labels what the last had no time for. */
export const REPLOT_FINISH_PASSES = 24

type Phase = { kind: 'idle' } | { kind: 'working'; note: string } | { kind: 'stopped'; reason: string }

export default function AdminReplot({ handle, symbol, stale, auto = false }: AdminReplotProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const busy = useRef(false)

  const start = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    // ONE scan per intent, as every scan control here: this browser already has this pair in flight.
    if (!beginScan(handle, symbol)) {
      busy.current = false
      return setPhase({ kind: 'stopped', reason: `A scan of @${handle} on ${symbol} is already running in this browser. Reload in a minute.` })
    }
    const say = (note: string) => setPhase({ kind: 'working', note })
    const ask = async (replot: boolean): Promise<RecordResponse | null> => {
      const res = await fetch('/api/x/scan', { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(replot ? { handle, sym: symbol, replot: true } : { handle, sym: symbol }) })
      return asRecordResponse(await res.json().catch(() => null))
    }
    // The scan runs inside its own request; its progress note is read beside it.
    const poll = setInterval(() => {
      void fetch(`/api/x/record?handle=${encodeURIComponent(handle)}&sym=${encodeURIComponent(symbol)}`, { cache: 'no-store', credentials: 'same-origin' })
        .then((r) => r.json())
        .then((b) => {
          const a = asRecordResponse(b)
          if (a?.status === 'scanning' && busy.current && a.progress) say(a.progress)
        })
        .catch(() => undefined)
    }, 2500)
    /** What stopped the run, or null to go on. A scan somebody else is running is followed by reloading onto it. */
    const stop = (a: RecordResponse | null): string | null => {
      if (!a) return 'The scan did not finish answering. What it read is kept. Reload to see the record.'
      if (a.status === 'refused') return a.reason
      if (a.status !== 'ready') return 'reload'
      return null
    }
    /** Finish the labels a pass had no time for. Ends when none are left, or when two passes in a row label nothing. */
    const drain = async (from: RecordResponse): Promise<string | null> => {
      let left = from.status === 'ready' ? (from.unlabeled ?? 0) : 0
      let stalls = 0
      for (let i = 0; left > 0 && stalls < 2 && i < REPLOT_FINISH_PASSES; i++) {
        say(`Labeling the posts it read. ${left} still to label`)
        const a = await ask(false)
        const why = stop(a)
        if (why) return why
        const now = a?.status === 'ready' ? (a.unlabeled ?? 0) : 0
        stalls = now >= left ? stalls + 1 : 0
        left = now
      }
      return null
    }
    try {
      let why: string | null = null
      if (stale) {
        say(`Reading what @${handle} has posted about ${symbol} since the last scan`)
        const a = await ask(false)
        why = stop(a) ?? (await drain(a!))
      }
      if (!why) {
        say(`Reading @${handle}'s older posts about ${symbol}`)
        const a = await ask(true)
        why = stop(a) ?? (await drain(a!))
      }
      if (why && why !== 'reload') return setPhase({ kind: 'stopped', reason: why })
      window.location.reload()
    } catch {
      setPhase({ kind: 'stopped', reason: 'The scan did not answer in time. If it is still running, the record will be here when you reload.' })
    } finally {
      clearInterval(poll)
      endScan(handle, symbol)
      busy.current = false
    }
  }, [handle, symbol, stale])

  useEffect(() => {
    if (!auto) return
    let raw: string | null = null
    try {
      raw = window.sessionStorage.getItem(PLOT_INTENT_KEY)
      if (raw && plotIntentMatches(raw, handle, symbol, Date.now())) window.sessionStorage.removeItem(PLOT_INTENT_KEY)
      else raw = null
    } catch {
      raw = null
    }
    if (raw) void start()
  }, [auto, handle, symbol, start])

  if (phase.kind === 'working') {
    const note = phase.note.trim().replace(/[.\s]+$/, '')
    return (
      <span className="xrc-scan" role="status" data-scan="running" data-replot="running">
        {note}. A pass takes up to a minute; keep this page open.
      </span>
    )
  }
  return (
    <span className="xrc-scan" data-scan={phase.kind === 'stopped' ? 'refused' : 'idle'} data-scan-variant="refresh" data-replot={phase.kind}>
      <button type="button" className="xrc-btn" onClick={() => void start()} data-journey="called_admin_replot">
        Replot back a year
      </button>
      {phase.kind === 'stopped' && (
        <span className="xrc-scan__why" role="alert" data-scan-reason="">
          {phase.reason}
        </span>
      )}
    </span>
  )
}
