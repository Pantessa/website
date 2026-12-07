'use client'

// Back from pricing (squad scan-gtm, lane limits).
//
// A visitor who met a scan limit went to /pricing?back=<this handle and
// market>, paid, and landed here with `?paid=pack` (or `plus`) on the
// address (lib/pricing-return backWithPaid). This says what the account now
// holds in one line, offers the scan again with its price, and takes the key
// out of the address. FOUR RULES:
//
//   0. The key proves nothing: anybody can write it on a link. It only means
//      "go and check". No sentence here says a payment happened; what is said
//      is what the server's look shows. A visitor who is not signed in, or
//      whose scan is closed for a reason paying does not change, sees the
//      page's own words and doors and nothing from this.
//   1. Answers are never spent without a press. Arriving here starts nothing:
//      the scan is a button, and the button says what it costs.
//   2. A payment takes a moment to land (the card processor tells the site
//      afterwards). Until the answers are on the account this says so and
//      asks again by itself, then offers "Check again". Never a dead end.
//   3. The balance and the price are the server's (GET /api/x/record, the
//      look every scan button reads). Nothing here is typed in.
import { useCallback, useEffect, useRef, useState } from 'react'
import { paidFromSearch, paidLook, withoutPaidParam, type PaidLook } from '@/lib/called-it/next-path'
import { asRecordResponse } from '@/lib/called-it/use-record'
import type { RecordResponse } from '@/lib/called-it/spec'
import './called-chart.css'

/** The look's answer, told to the page around this (the record page's Scan button listens: components/called/ScanNow). */
export const PAID_LOOK_EVENT = 'pantessa:called-paid-look'
/** The offer's press, when no `onScan` was handed in: the page's own Scan button runs it. */
export const PAID_SCAN_EVENT = 'pantessa:called-paid-scan'
export interface PaidLookDetail {
  handle: string
  symbol: string
  answer: RecordResponse
}
export interface PaidScanDetail {
  handle: string
  symbol: string
  pay: boolean
}

/** How often, and how many times, the page asks by itself whether the answers have landed. */
export const PAID_RECHECK_MS = 3000
export const PAID_RECHECKS = 10

type Phase =
  | { kind: 'checking' }
  | Exclude<PaidLook, { kind: 'waiting' }>
  /** Answers are short and paying opens the scan. `auto`: the page is still asking by itself. */
  | { kind: 'waiting'; auto: boolean }

export interface PaidReturnProps {
  handle: string
  symbol: string
  /** A scan is running: the offer's button waits. */
  busy?: boolean
  /** Start the scan. `pay` true spends the answers the offer named. Called only from a press. Absent: the press is told to the page (PAID_SCAN_EVENT). */
  onScan?: (pay: boolean) => void
  /** Each look's answer, so the page around this can show the same truth (its own doors, its own button). */
  onLook?: (answer: RecordResponse) => void
  className?: string
}

export default function PaidReturn({ handle, symbol, busy = false, onScan: onScanProp, onLook, className }: PaidReturnProps) {
  const onScan = (pay: boolean) => {
    if (onScanProp) return onScanProp(pay)
    window.dispatchEvent(new CustomEvent<PaidScanDetail>(PAID_SCAN_EVENT, { detail: { handle, symbol, pay } }))
    // The page's own button shows the scan from here on.
    setPaid(null)
  }
  const [paid, setPaid] = useState<'pack' | 'plus' | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' })
  const tries = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const alive = useRef(true)
  const onLookRef = useRef(onLook)
  onLookRef.current = onLook

  const look = useCallback(
    async (auto: boolean) => {
      let answer: RecordResponse | null = null
      try {
        const res = await fetch(`/api/x/record?handle=${encodeURIComponent(handle)}&sym=${encodeURIComponent(symbol)}`, { cache: 'no-store', credentials: 'same-origin' })
        answer = asRecordResponse(await res.json().catch(() => null))
      } catch {
        /* the next look says */
      }
      if (!alive.current) return
      if (answer) {
        onLookRef.current?.(answer)
        window.dispatchEvent(new CustomEvent<PaidLookDetail>(PAID_LOOK_EVENT, { detail: { handle, symbol, answer } }))
      }
      const seen = paidLook(answer)
      if (seen && seen.kind !== 'waiting') return setPhase(seen)
      // Answers are short (or the look did not answer): ask again by itself for a while, then leave a button.
      const more = auto && ++tries.current < PAID_RECHECKS
      setPhase({ kind: 'waiting', auto: more })
      if (more) timer.current = setTimeout(() => void look(true), PAID_RECHECK_MS)
    },
    [handle, symbol],
  )

  useEffect(() => {
    alive.current = true
    // Read on arrival (an effect, never at render), then take the key out of the address: a reload or a shared link says nothing was paid.
    const { pathname, search, hash } = window.location
    const got = paidFromSearch(search)
    if (got) {
      setPaid(got)
      const clean = withoutPaidParam(pathname, search, hash)
      if (clean !== `${pathname}${search}${hash}`) window.history.replaceState(window.history.state, '', clean)
      void look(true)
    }
    return () => {
      alive.current = false
      if (timer.current) clearTimeout(timer.current)
    }
  }, [look])

  // Nobody signed in, or the scan is closed for a reason paying does not change: the page's own words and doors say it.
  if (!paid || phase.kind === 'quiet') return null
  const who = `@${handle}`
  const close = (
    <button type="button" className="xcc-link xcc-paid__x" onClick={() => setPaid(null)} data-journey="called_paid_close">
      Close
    </button>
  )
  // NO SENTENCE HERE SAYS A PAYMENT HAPPENED. The key on the address is something anybody can write on a link; what is
  // said is what the server's look shows (the balance, the price), and "if you just paid" where a payment may be landing.
  return (
    <div className={['xcc-paid', className].filter(Boolean).join(' ')} role="status" data-paid-return={phase.kind} data-paid={paid}>
      {phase.kind === 'checking' && <p className="xcc-paid__line">Back from pricing. Checking your answers.</p>}
      {phase.kind === 'offer' && (
        <>
          <p className="xcc-paid__line">
            You have <b>{phase.have.toLocaleString('en-US')} answers</b>. Scanning {who} on {symbol} costs {phase.answers}.
          </p>
          <div className="xcc-paid__acts">
            <button type="button" className="xcc-btn xcc-btn--go xcc-doors__go" onClick={() => onScan(true)} disabled={busy} aria-busy={busy || undefined} data-journey="called_paid_scan">
              {busy ? 'Scanning…' : `Scan ${who} for ${phase.answers} answers`}
            </button>
            {close}
          </div>
          <p className="xcc-paid__fine">Nothing is spent until you say so.</p>
        </>
      )}
      {phase.kind === 'free' && (
        <>
          <p className="xcc-paid__line">
            Today&rsquo;s free scan is still here, so scanning {who} on {symbol} costs no answers.
          </p>
          <div className="xcc-paid__acts">
            <button type="button" className="xcc-btn xcc-btn--go xcc-doors__go" onClick={() => onScan(false)} disabled={busy} aria-busy={busy || undefined} data-journey="called_paid_scan_free">
              {busy ? 'Scanning…' : `Scan ${who} on ${symbol}`}
            </button>
            {close}
          </div>
        </>
      )}
      {phase.kind === 'waiting' && (
        <>
          <p className="xcc-paid__line">
            {phase.auto
              ? 'If you just paid, the answers can take a minute to land. This page is checking again.'
              : 'No new answers have arrived on this account yet. If you just paid, they can take a minute to land.'}
          </p>
          <div className="xcc-paid__acts">
            <button
              type="button"
              className="xcc-btn xcc-doors__go"
              onClick={() => {
                if (timer.current) clearTimeout(timer.current)
                tries.current = 0
                setPhase({ kind: 'checking' })
                void look(true)
              }}
              data-journey="called_paid_recheck"
            >
              Check again
            </button>
            <a className="xcc-link" href="/dashboard/plan" data-journey="called_paid_plan">
              See your plan and answers
            </a>
            {close}
          </div>
          <p className="xcc-paid__fine">Nothing is spent until you say so.</p>
        </>
      )}
      {phase.kind === 'record' && (
        <>
          <p className="xcc-paid__line">
            Back from pricing. {who} on {symbol} is already on this page. A new scan costs answers only when you press its button.
          </p>
          <div className="xcc-paid__acts">{close}</div>
        </>
      )}
    </div>
  )
}
