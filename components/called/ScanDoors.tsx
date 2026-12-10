'use client'

// The doors of a scan that cannot run (squad scan-gtm, lane limits).
//
// A refusal used to end in "Dismiss" (the chart's note) or in links inside a
// sentence (the record page). Every refusal now offers ONE primary door as a
// real button, chosen by who the visitor is, and quieter ones beside it
// (lib/called-it/next-path scanDoors, pure and pinned):
//
//   the wallet has the answers   "Scan for 100 answers"   spends on this press, never before
//   nobody is signed in          "Sign in to scan"        the unified sign-in door (rule 6), back to this handle and market
//   signed in, paying opens it   "Get more scans"         /pricing?back=<this handle and market>
//   paying does not help         a handle already plotted
//
// The way back is built from the handle and the symbol, never from the address
// bar at render (handbook gotcha, 2026-09-16).
import { useEffect, useRef } from 'react'
import CreateAccountButton from '@/components/CreateAccountButton'
import VerifyWithX from '@/components/called/VerifyWithX'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { useSession } from '@/lib/session'
import { scanDoors, type ScanDoor, type ScanPlace, type ScanViewer } from '@/lib/called-it/next-path'
import { useXViewer } from '@/lib/called-it/use-record'
import type { CalledSide } from '@/lib/called-it/spec'
import './called-chart.css'

export interface ScanDoorsProps {
  handle: string
  symbol: string
  side?: CalledSide
  /** The surface the visitor is on: it decides the way back. */
  place: ScanPlace
  /** The refusal's own links, already checked as paths on this site. */
  next: readonly { label: string; href: string }[]
  pay?: { answers: number; have: number } | null
  /** Spend the answers: called only from a press on the pay button. */
  onPay?: () => void
  /** A scan is running: the pay button waits. */
  busy?: boolean
  /** `page` wears the record page's buttons; `chart` the chart's. */
  skin?: 'chart' | 'page'
  /** Only the primary door (a tight seat: the band over the strip). */
  only?: 'primary'
  /** The primary door's classes, when the seat has its own button (the band's). */
  goClassName?: string
  /** The visitor signed in (or verified with X) while these doors were up: the caller reads the allowance again. Never a scan. */
  onIdentity?: () => void
  className?: string
}

export default function ScanDoors({ handle, symbol, side = 'all', place, next, pay, onPay, busy = false, skin = 'chart', only, goClassName, onIdentity, className }: ScanDoorsProps) {
  const { status, connectAndSignIn } = useSession()
  const xViewer = useXViewer()
  const settled = status !== 'loading'
  const viewer: ScanViewer = status === 'authed' ? 'wallet' : xViewer ? 'x' : 'guest'

  // A sign-in that lands while the doors are up: tell the caller, once per change, so the note stops asking for one.
  // (The first moments are the page learning who is already here, not a sign-in: they tell nobody.)
  const was = useRef<ScanViewer | null>(null)
  const since = useRef(0)
  useEffect(() => {
    if (!settled) return
    if (!since.current) since.current = Date.now()
    if (was.current === 'guest' && viewer !== 'guest' && Date.now() - since.current > 1500) onIdentity?.()
    was.current = viewer
  }, [settled, viewer, onIdentity])

  const { primary, rest } = scanDoors({ next, pay, viewer, place, handle, symbol, side })
  const go = goClassName ?? (skin === 'page' ? 'xrc-btn xrc-btn--lead xcc-doors__go' : 'xcc-btn xcc-btn--go xcc-doors__go')

  const draw = (d: ScanDoor, lead: boolean) => {
    const cls = lead ? go : 'xcc-link'
    if (d.kind === 'pay') {
      return (
        <button key="pay" type="button" className={cls} onClick={() => onPay?.()} disabled={busy || !onPay} aria-busy={busy || undefined} data-door="pay" data-journey="called_scan_pay">
          {busy ? 'Scanning…' : d.label}
        </button>
      )
    }
    if (d.kind === 'pricing') {
      return (
        <a key="pricing" className={cls} href={d.href} data-door="pricing" data-journey="called_limit_pricing">
          {d.label}
        </a>
      )
    }
    if (d.kind === 'signin') {
      // The unified door (wallet, Google, email), aimed back at this handle and market. Never raw RainbowKit.
      return embeddedEnabled ? (
        <span key="signin" className="xcc-doors__door" data-door="signin" data-journey="called_limit_signin">
          <CreateAccountButton className={cls} label={d.label} redirectTo={d.back ?? undefined} />
        </span>
      ) : (
        <button key="signin" type="button" className={cls} onClick={() => void connectAndSignIn(d.back ?? undefined)} data-door="signin" data-journey="called_limit_signin">
          {d.label}
        </button>
      )
    }
    if (d.kind === 'verify') return <VerifyWithX key="verify" variant="line" next={d.back ?? undefined} symbol={symbol} className="xva-inrow" />
    return (
      <a key={`${d.href}:${d.label}`} className={cls} href={d.href} data-door="link">
        {d.label}
      </a>
    )
  }

  // Who the visitor is decides the first door: until the session has answered, only the plain links are drawn.
  if (!settled && !pay) {
    const links = rest.filter((d) => d.kind === 'link')
    if (only === 'primary' || links.length === 0) return null
    return (
      <span className={['xcc-doors', className].filter(Boolean).join(' ')} data-scan-doors="waiting">
        <span className="xcc-doors__rest">{links.map((d) => draw(d, false))}</span>
      </span>
    )
  }
  if (!primary) return null
  if (only === 'primary') return draw(primary, true)
  return (
    // Spans, not blocks: the record page seats these inside a paragraph.
    <span className={['xcc-doors', className].filter(Boolean).join(' ')} data-scan-doors={primary.kind} data-skin={skin}>
      {draw(primary, true)}
      {rest.length > 0 && <span className="xcc-doors__rest">{rest.map((d) => draw(d, false))}</span>}
    </span>
  )
}
