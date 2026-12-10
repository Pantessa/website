'use client'

// The scan, started from the share landing (squad called-it, 2026-11-12).
//
// The landing used to answer a handle nobody had scanned with a LINK to the
// live chart, where a second control started the scan: type a handle, press
// Plot, read "Nobody has plotted…", follow a link, press again. Nate, on
// /x/brian_armstrong/BTC: "does it scan through their tweets or do people
// need to plot it going forward? It should just scan."
//
// It scans here now. The button reads the account's posts and reloads the
// page onto the record. And when the visitor arrived by pressing Plot in the
// door a moment ago, the press already was the ask, so the scan starts by
// itself (lib/called-it/use-record plotIntent*: a mark in this tab's session,
// two minutes long, read once). A page opened from a link carries no such
// mark and never scans on load.
//
// THE LIMIT (squad scan-gtm, 2026-12-01). One new scan a day is free, so:
//   · the button LOOKS before it is pressed (GET /api/x/record, which reads
//     nothing from X and spends nothing): a scan that cannot run shows its
//     doors at once (sign in, pricing with the way back here, or the price the
//     wallet can pay) instead of a button that refuses;
//   · a refusal is never a sentence with links in it: components/called/ScanDoors;
//   · the scan starts by itself only when the visitor chose the market and
//     the look says it is free. On the door's default market the page asks
//     first, and a scan that costs answers is always its own press;
//   · one scan per intent: a second press, a second button or a second tab
//     starts nothing while the first is in flight (use-record beginScan);
//   · `variant="refresh"` is the control on a record scanned more than a day
//     ago: the page says what a new scan reads and what it costs before the press.
import { useCallback, useEffect, useRef, useState } from 'react'
import ScanDoors from '@/components/called/ScanDoors'
import { PAID_LOOK_EVENT, PAID_SCAN_EVENT, type PaidLookDetail, type PaidScanDetail } from '@/components/called/PaidReturn'
import { FREE_SCANS_PER_DAY, SCAN_ANSWER_PRICE, type RecordResponse } from '@/lib/called-it/spec'
import { withComesBack } from '@/lib/called-it/next-path'
import { asRecordResponse, beginScan, clearScanMark, dropFromPlotMarker, endScan, finishLabels, finishNote, plotIntentAsks, plotIntentMatches, PLOT_INTENT_KEY, safeNextHref, scanTail } from '@/lib/called-it/use-record'

export interface ScanNowProps {
  handle: string
  symbol: string
  /** The button's words ("Scan @handle on BTC", "Finish"). */
  label: string
  /** `lead` is the page's main button; `link` sits inside a sentence; `refresh` is the quiet control on a record scanned a while ago. */
  variant?: 'lead' | 'link' | 'refresh'
  /** Start by itself when the door's press brought the visitor here. */
  auto?: boolean
}

type Doors = { label: string; href: string }[]
type Phase = { kind: 'idle' } | { kind: 'scanning'; note: string } | { kind: 'refused'; reason: string; next: Doors; pay?: { answers: number; have: number } }
/** What the look said about a scan nobody has run: whether it can start, why not, the doors, the price. */
type Look = { canScan: boolean; reason: string | null; next: Doors; pay: { answers: number; have: number } | null }

const safe = (next: readonly { label: string; href: string }[] | undefined): Doors => (next ?? []).map((n) => ({ label: n.label, href: safeNextHref(n.href) ?? '' })).filter((n) => n.href)

/** What a look says about starting a scan, or null when the answer is not about that (a record is there, a scan is running). */
function lookOf(a: RecordResponse | null): Look | null {
  if (a?.status !== 'unscanned') return null
  return { canScan: a.canScan, reason: a.reason ?? null, next: safe(a.next), pay: a.pay ?? null }
}

export default function ScanNow({ handle, symbol, label, variant = 'lead', auto = false }: ScanNowProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [look, setLook] = useState<Look | null>(null)
  // The door's press brought the visitor here on a market they did not choose: the page asks before it scans.
  const [asks, setAsks] = useState(false)
  const busy = useRef(false)
  const recordUrl = `/api/x/record?handle=${encodeURIComponent(handle)}&sym=${encodeURIComponent(symbol)}`

  const readRecord = useCallback(async (): Promise<RecordResponse | null> => {
    try {
      const res = await fetch(recordUrl, { cache: 'no-store', credentials: 'same-origin' })
      return asRecordResponse(await res.json().catch(() => null))
    } catch {
      return null
    }
  }, [recordUrl])

  const start = useCallback(
    async (pay = false) => {
      if (busy.current) return
      busy.current = true
      setPhase({ kind: 'scanning', note: '' })
      // ONE scan per intent: this browser already has this scan in flight (another button here, another tab). Follow it.
      if (!beginScan(handle, symbol)) {
        let running = false
        for (let i = 0; i < 30; i++) {
          const a = await readRecord()
          if (a?.status === 'scanning') {
            running = true
            setPhase({ kind: 'scanning', note: a.progress })
          } else if (a?.status === 'ready' || running) return window.location.reload()
          else if (a) break
          await new Promise((r) => setTimeout(r, 2500))
        }
        // Nothing is running after all (the other press was refused, or its tab closed): this press is the ask.
        clearScanMark(handle, symbol)
        if (!beginScan(handle, symbol)) {
          busy.current = false
          return setPhase({ kind: 'idle' })
        }
      }
      // The scan runs inside its own request; its progress note is read beside it.
      const poll = setInterval(() => {
        void readRecord().then((a) => {
          if (a?.status === 'scanning' && busy.current) setPhase({ kind: 'scanning', note: a.progress })
        })
      }, 2500)
      try {
        const post = async (paid: boolean): Promise<RecordResponse | null> => {
          const res = await fetch('/api/x/scan', { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(paid ? { handle, sym: symbol, pay: true } : { handle, sym: symbol }) })
          return asRecordResponse(await res.json().catch(() => null))
        }
        const answer = await post(pay)
        if (answer?.status === 'refused') {
          setPhase({ kind: 'refused', reason: answer.reason, next: safe(answer.next), pay: answer.pay })
          return
        }
        if (!answer) {
          setPhase({ kind: 'refused', reason: 'The scan did not finish. Nothing was plotted. Try again in a moment.', next: [] })
          return
        }
        // A large scan kept posts it had no time to label: this press finishes them with ordinary asks (free, nothing
        // more is read from X, never `pay`) so the page reloads onto the whole record. What cannot be finished stays
        // behind the page's own "Finish".
        if (answer.status === 'ready' && answer.unlabeled) await finishLabels(answer, () => post(false), (left) => setPhase({ kind: 'scanning', note: finishNote(left) }))
        // Ready, or still running for somebody else: the page itself draws either one.
        window.location.reload()
      } catch {
        setPhase({ kind: 'refused', reason: 'The scan did not answer in time. If it is still running, the record will be here when you reload.', next: [] })
      } finally {
        clearInterval(poll)
        endScan(handle, symbol)
        busy.current = false
      }
    },
    [handle, symbol, readRecord],
  )

  /** Look again (after a sign-in landed while the doors were up). It never scans. */
  const relook = useCallback(async () => {
    const a = await readRecord()
    setLook(lookOf(a))
    setPhase((p) => (p.kind === 'refused' ? { kind: 'idle' } : p))
  }, [readRecord])

  // THE LOOK, and the door's press. The look reads nothing from X and spends nothing; the scan follows by itself only
  // when the visitor pressed Plot a moment ago on a market they chose AND the look says the scan is free.
  useEffect(() => {
    if (variant !== 'lead') return
    dropFromPlotMarker()
    let alive = true
    let raw: string | null = null
    if (auto) {
      try {
        raw = window.sessionStorage.getItem(PLOT_INTENT_KEY)
        if (raw) window.sessionStorage.removeItem(PLOT_INTENT_KEY)
      } catch {
        /* no session storage: the button is still there */
      }
    }
    const now = Date.now()
    const pressed = auto && plotIntentMatches(raw, handle, symbol, now)
    if (auto && plotIntentAsks(raw, handle, symbol, now)) setAsks(true)
    void readRecord().then((a) => {
      if (!alive) return
      const l = lookOf(a)
      setLook(l)
      if (pressed && l?.canScan && !l.pay) void start()
    })
    return () => {
      alive = false
    }
  }, [auto, variant, handle, symbol, start, readRecord])

  // Back from pricing (components/called/PaidReturn): its look is this button's look, and its offer is this button's press.
  useEffect(() => {
    if (variant !== 'lead') return
    const mine = (d: { handle?: string; symbol?: string } | undefined) => d?.handle === handle && d?.symbol === symbol
    const onLook = (e: Event) => {
      const d = (e as CustomEvent<PaidLookDetail>).detail
      if (mine(d)) setLook(lookOf(d.answer))
    }
    const onScan = (e: Event) => {
      const d = (e as CustomEvent<PaidScanDetail>).detail
      if (mine(d)) void start(d.pay === true)
    }
    window.addEventListener(PAID_LOOK_EVENT, onLook)
    window.addEventListener(PAID_SCAN_EVENT, onScan)
    return () => {
      window.removeEventListener(PAID_LOOK_EVENT, onLook)
      window.removeEventListener(PAID_SCAN_EVENT, onScan)
    }
  }, [variant, handle, symbol, start])

  if (phase.kind === 'scanning') {
    const note = phase.note.trim().replace(/[.\s]+$/, '')
    return (
      <span className="xrc-scan" role="status" data-scan="running">
        Reading @{handle}&apos;s posts about {symbol}. {note && !/^(reading|starting)\b/i.test(note) ? `${note}. ` : ''}{scanTail(note)}
      </span>
    )
  }

  // What stands between the visitor and the scan: a refusal of the press, or a look that says it cannot start (or has a price).
  const refusal = phase.kind === 'refused' ? phase : null
  const held = !refusal && look && (!look.canScan || look.pay) ? look : null
  const reason = refusal?.reason ?? held?.reason ?? null
  const next = refusal?.next ?? held?.next ?? []
  const pay = refusal?.pay ?? held?.pay ?? null
  // The doors stand in for the plain button whenever there is one to draw. A refusal with none (the scan failed) keeps the button: it is the retry.
  const doors = !!reason && (next.length > 0 || !!pay)
  const btnClass = variant === 'lead' ? 'xrc-btn xrc-btn--lead' : variant === 'refresh' ? 'xrc-btn' : 'xrc-scan__link'
  // What a press costs, said before it (the lead button on a scan that can start; the refresh control's own words are the page's).
  const cost =
    variant === 'lead' && !doors && phase.kind === 'idle' && look?.canScan
      ? asks
        ? `Scan @${handle} on ${symbol}? You did not pick a market, so this is ${symbol}. It uses today's free scan (${FREE_SCANS_PER_DAY} new scan a day is free).`
        : `${FREE_SCANS_PER_DAY} new scan a day is free. More cost ${SCAN_ANSWER_PRICE} answers each.`
      : null

  return (
    <span className="xrc-scan" data-scan={phase.kind} data-scan-variant={variant} data-scan-look={look ? (look.pay ? 'pay' : look.canScan ? 'free' : 'held') : undefined} data-scan-asks={asks || undefined}>
      {!doors && (
        <button type="button" className={btnClass} onClick={() => void start()} data-journey={variant === 'refresh' ? 'called_scan_refresh' : 'called_scan_here'}>
          {label}
        </button>
      )}
      {cost && (
        <span className="xrc-scan__why" data-scan-cost="">
          {cost}
        </span>
      )}
      {reason && (
        <span className="xrc-scan__why" role={refusal ? 'alert' : 'status'} data-scan-reason="">
          {withComesBack(reason, Date.now())}
        </span>
      )}
      {doors && (
        <span className="xcc-doors-row">
          <ScanDoors handle={handle} symbol={symbol} place="record" skin="page" next={next} pay={pay} onPay={() => void start(true)} onIdentity={() => void relook()} />
        </span>
      )}
    </span>
  )
}
