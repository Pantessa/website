'use client'

// The one door: type a handle, plot it (squad called-it, lane
// CHART). Two seats, one form:
//
//   variant="chart"   on the symbol page, inside the popover that the chart
//                     bar's "Plot a handle" button opens (PlotHandleButton,
//                     below). It plots in place through `onPlot`.
//   variant="page"    on /x (lane RECORD mounts it). It goes to the record's
//                     own page, and asks for the market when none is given.
//
// The form is two things and nothing else: the handle (`@name`, `name` or a
// pasted profile link) and Plot. Every plot is every call (the All · Bull ·
// Bear picker was removed 2026-12-09). Under it, handles that
// are already plotted (one tap, no scan) and "Plot yourself" (Verify with X,
// lane AUTH's button, mounted as it is). Enter plots.
//
// A NEW HANDLE NEEDS A CONNECTED WALLET (Nate, 2026-12-15; it was "an X account
// or a wallet" from 2026-12-10). A visitor with no wallet signed in who presses
// Plot on a handle nobody has plotted on this market gets the gate in place of
// the press: one button that opens the unified sign-in door (connect a wallet,
// or sign up and one is made) and comes straight back to the plot (the chart
// with the handle on it, or the record's page) with the scan already running.
// An X account alone is not enough. A handle already plotted still opens for
// everyone with no sign-in. The scan route refuses a scan with no wallet
// session anyway (budget walletNeededToScan); the gate says so before the
// press instead of after it.
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { AtSign, X } from 'lucide-react'
import ScanDoors from '@/components/called/ScanDoors'
import VerifyWithX from '@/components/called/VerifyWithX'
import CreateAccountButton, { xSignInEnabled } from '@/components/CreateAccountButton'
import { useEmbeddedAuth } from '@/components/EmbeddedAuth'
import { OAUTH_INTENT_KEY, type OAuthIntent } from '@/components/EmbeddedOAuthReturn'
import { inAppBrowserOf } from '@/lib/inapp-browser'
import { oauthAllowedIn } from '@/lib/mobile-wallet'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { useSession } from '@/lib/session'
import { chipsPastCap } from '@/app/x/_lib/rail-cap'
import { chartHref, normalizeHandle, recordHref, type CalledSide } from '@/lib/called-it/spec'
import { withComesBack } from '@/lib/called-it/next-path'
import { FROM_PLOT_PARAM, FROM_PLOT_VALUE } from '@/lib/campaign-landing'
import { PLOT_INTENT_KEY, plotIntentForSignIn, plotIntentValue, plotStatus, plottedFrom, plotUrl, useCalled, viewerFrom } from '@/lib/called-it/use-record'
import './called-chart.css'

export interface HandleDoorProps {
  /** The market to plot on. The page variant may leave it out and ask. */
  symbol?: string
  /** The market the page variant opens on when `symbol` is left out (the visitor can still change it). Default BTC. */
  initialMarket?: string
  initialHandle?: string
  /** Ignored: every plot is every call (kept so older callers still type-check). */
  side?: CalledSide
  /** `chart` lives on the symbol page and plots in place; `page` lives on /x and navigates to the record. */
  variant: 'chart' | 'page'
  /** Chart variant: called with a valid handle and side instead of navigating. */
  onPlot?: (handle: string, side: CalledSide) => void
  className?: string
  /** The page's one primary press is elsewhere (a record nobody has plotted offers Scan): Plot stays quiet while the handle is still the one the page prefilled. */
  quiet?: boolean
}

const MARKET_RE = /^[A-Za-z0-9.:^-]{1,24}$/

interface XDoor {
  known: boolean
  handle: string | null
  available: boolean
}

/**
 * What /api/x/me says, kept in step with a sign-in or sign-out on the page. `known` false until it answers; `answer`
 * settles when it has (a press made before then waits for it, so a fast Enter never slips past the gate).
 */
function useXDoor(): XDoor & { answer: Promise<XDoor> } {
  const [me, setMe] = useState<XDoor>({ known: false, handle: null, available: true })
  const answer = useRef<{ p: Promise<XDoor>; done: (d: XDoor) => void } | null>(null)
  if (!answer.current) {
    let done: (d: XDoor) => void = () => undefined
    const p = new Promise<XDoor>((r) => (done = r))
    answer.current = { p, done }
  }
  useEffect(() => {
    let alive = true
    const settle = (d: XDoor) => {
      answer.current?.done(d)
      if (alive) setMe(d)
    }
    const take = (body: unknown, keepAvailable?: boolean) =>
      alive &&
      setMe((m) => ({ known: true, handle: viewerFrom(body)?.handle ?? null, available: keepAvailable ? m.available : (body as { available?: unknown } | null)?.available !== false }))
    fetch('/api/x/me', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => settle({ known: true, handle: viewerFrom(b)?.handle ?? null, available: (b as { available?: unknown } | null)?.available !== false }))
      .catch(() => settle({ known: true, handle: null, available: true }))
    const onChange = (e: Event) => take((e as CustomEvent<unknown>).detail, true)
    window.addEventListener('pantessa:x-identity', onChange)
    return () => {
      alive = false
      window.removeEventListener('pantessa:x-identity', onChange)
    }
  }, [])
  return { ...me, answer: answer.current.p }
}

/** Has anyone plotted this handle on this market? Unsure (the read failed) counts as yes: the scan route is the backstop. */
async function alreadyPlotted(handle: string, symbol: string): Promise<boolean> {
  try {
    const r = await fetch(`/api/x/handles?handle=${encodeURIComponent(handle)}&sym=${encodeURIComponent(symbol)}`, { credentials: 'same-origin' })
    if (!r.ok) return true
    return plottedFrom(await r.json()).some((p) => p.handle.toLowerCase() === handle.toLowerCase())
  } catch {
    return true
  }
}

interface Suggestion {
  handle: string
  symbol: string | null
  name: string | null
}

export default function HandleDoor({ symbol, initialMarket, initialHandle = '', variant, onPlot, className, quiet = false }: HandleDoorProps) {
  const [value, setValue] = useState(initialHandle ? `@${initialHandle}` : '')
  // Every plot is every call.
  const side: CalledSide = 'all'
  const [market, setMarket] = useState(symbol ?? initialMarket ?? 'BTC')
  // The visitor chose the market themself: the page they are on names it, or they typed in the market field. A market the
  // door merely opened on (BTC) is not a choice, and a scan is not spent on it without a second press.
  const [marketChosen, setMarketChosen] = useState(false)
  const [plotted, setPlotted] = useState<Suggestion[]>([])
  // The account this browser proved with X, if any: "Plot yourself" is then one tap. It is a shortcut to that
  // handle's plot and claims nothing: whether a plot is verified is the record's to say.
  const xdoor = useXDoor()
  const me = xdoor.handle
  // A new scan needs a wallet: only a wallet session passes the gate (the scan route asks the same). X alone does not.
  const session = useSession()
  const proven = !!session.address
  // Read at each step of a press's wait, not at the press (a closure would keep the press's copy).
  const sessionRef = useRef(session)
  sessionRef.current = session
  // The handle a press is waiting on: set when a visitor with no wallet pressed Plot on a handle nobody has plotted here.
  const [gate, setGate] = useState<{ handle: string; symbol: string; sure: boolean } | null>(null)
  const [checking, setChecking] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  // The page door's rail of plotted handles: how many sit past its right end (the cap says "+N"; rail-cap.ts).
  const railRef = useRef<HTMLSpanElement | null>(null)
  const [pastCap, setPastCap] = useState(0)
  const id = useId()
  const handle = normalizeHandle(value)
  const sym = (symbol ?? market).trim().toUpperCase()
  const marketOk = MARKET_RE.test(sym)
  const typed = value.trim().length > 0
  // The accent fill is for a handle the visitor can plot, unless the page keeps its primary elsewhere for this very handle.
  const filled = !!handle && marketOk && !(quiet && handle === normalizeHandle(initialHandle))

  useEffect(() => {
    let alive = true
    // Handles somebody already plotted (on this market, when the door knows it): a tap draws them at once, no scan.
    fetch(`/api/x/handles${symbol ? `?sym=${encodeURIComponent(symbol)}` : ''}`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => alive && setPlotted(plottedFrom(body)))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [symbol])

  useEffect(() => {
    const rail = railRef.current
    if (variant !== 'page' || !rail) return
    const measure = () => {
      const box = rail.getBoundingClientRect()
      const atEnd = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1
      const chips = Array.from(rail.children, (c) => {
        const r = c.getBoundingClientRect()
        return [r.left, r.right] as const
      })
      setPastCap(chipsPastCap(chips, box.right, atEnd))
    }
    measure()
    rail.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      rail.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  }, [variant, plotted.length])

  // `mark` false: a tap on an "Already plotted" chip. It opens a record that is there and asks for no scan, so it leaves
  // no mark: the mark is the door's Plot press, and on a plotted record an admin's replot starts on it (AdminReplot).
  const go = (h: string, s: CalledSide, on: string, sure = !!symbol || marketChosen, mark = true) => {
    if (onPlot) return onPlot(h, s)
    if (variant === 'page' && mark) {
      // The press IS the ask: the record's page scans a handle nobody has scanned without a second button (ScanNow reads this
      // once). Only when the market was the visitor's choice: on the door's default market the page asks first (`sure` false).
      try {
        window.sessionStorage.setItem(PLOT_INTENT_KEY, plotIntentValue(h, on, Date.now(), sure))
      } catch {
        /* no session storage: the page offers the Scan button */
      }
    }
    window.location.href = variant === 'chart' ? chartHref(h, on, s) : recordHref(h, on, s)
  }

  /** Where the visitor lands after connecting: this chart with the handle plotted, or the record's own page. */
  const backTo = (h: string, on: string): string => {
    if (variant !== 'chart') return recordHref(h, on)
    const q = new URLSearchParams(window.location.search)
    q.delete('xauth')
    const s = q.toString()
    // The chart door lives on /t/<SYM>: keep the page's frame and the rest of its address, put the handle on it.
    return window.location.pathname.startsWith('/t/') ? plotUrl({ handle: h, side: 'all', pins: [] }, window.location.pathname, s ? `?${s}` : '') : chartHref(h, on)
  }

  // A press from a visitor not (yet) known to be proven. A handle already plotted here plots at once; a new one meets the gate.
  const gateOrGo = async (h: string, on: string) => {
    const sure = !!symbol || marketChosen
    setChecking(true)
    // Pressed before the session answered: wait for it (a wallet already signed in goes straight through).
    const until = Date.now() + 4000
    while (sessionRef.current.status === 'loading' && Date.now() < until) await new Promise((r) => setTimeout(r, 100))
    if (sessionRef.current.address) {
      setChecking(false)
      return go(h, side, on, sure)
    }
    const known = await alreadyPlotted(h, on)
    setChecking(false)
    if (known || sessionRef.current.address) return go(h, side, on, sure)
    // The press waits through the sign-in: the page it comes back to plots and scans this handle (read once).
    try {
      window.sessionStorage.setItem(PLOT_INTENT_KEY, plotIntentForSignIn(h, on, Date.now(), sure))
    } catch {
      /* no session storage: the plot opens on the way back and its Scan button is one press */
    }
    setGate({ handle: h, symbol: on, sure })
  }

  // A wallet signed in while the gate is up (the door's wallet lane keeps the visitor on this page): the press goes through.
  useEffect(() => {
    if (gate && proven) {
      setGate(null)
      go(gate.handle, side, gate.symbol, gate.sure)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, proven])

  const rail = (
    <span className="xcc-door__chips sk-rail" ref={railRef}>
      {plotted.map((p) => (
        <button key={p.handle} type="button" className="xcc-chip" title={p.name ? `${p.name} (@${p.handle})` : `@${p.handle}`} onClick={() => go(p.handle, side, symbol ? sym : (p.symbol ?? sym), undefined, false)} data-journey="called_plot_suggested">
          @{p.handle}
        </button>
      ))}
    </span>
  )

  return (
    <form
      className={['xcc-door', `xcc-door--${variant}`, className].filter(Boolean).join(' ')}
      data-variant={variant}
      onSubmit={(e) => {
        e.preventDefault()
        // The button is always live: with nothing to plot yet, the press puts the cursor where the handle goes.
        if (!handle || !marketOk) return inputRef.current?.focus()
        // No wallet signed in (or not known yet): a new handle waits on one.
        if (!proven) return void gateOrGo(handle, sym)
        go(handle, side, sym)
      }}
    >
      <div className="xcc-door__row">
        <label className="xcc-door__field" htmlFor={`${id}-h`}>
          <AtSign className="xcc-door__at" aria-hidden />
          <input
            id={`${id}-h`}
            ref={inputRef}
            className="xcc-door__input"
            value={value.replace(/^@/, '')}
            onChange={(e) => {
              setValue(e.target.value)
              if (gate) setGate(null)
            }}
            placeholder="handle"
            aria-label="X handle"
            aria-invalid={typed && !handle ? true : undefined}
            aria-describedby={typed && !handle ? `${id}-e` : undefined}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            inputMode="text"
            enterKeyHint="go"
            data-called-input=""
          />
        </label>
        {!symbol && (
          <label className="xcc-door__on">
            <span>on</span>
            <input className="xcc-door__market mono" value={market} onChange={(e) => {
                setMarket(e.target.value.toUpperCase())
                setMarketChosen(true)
              }} aria-label="Market" aria-invalid={!marketOk || undefined} autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} size={6} maxLength={24} />
          </label>
        )}
        {/* The kit's button: the accent fill once there is a handle to plot, quiet (and still live) before. */}
        <button type="submit" className={`xcc-btn xcc-btn--go sk-btn${filled && !gate ? '' : ' sk-btn--quiet'}`} data-ready={filled && !gate ? 'yes' : 'no'} aria-busy={checking || undefined} disabled={checking} data-journey="called_plot">
          Plot
        </button>
      </div>
      {typed && !handle ? (
        <p className="xcc-door__err" id={`${id}-e`} role="status">
          A handle is 1 to 15 letters, numbers or underscores. A link must be an x.com profile.
        </p>
      ) : null}
      {gate ? <PlotGate gate={gate} next={backTo(gate.handle, gate.symbol)} where={variant === 'chart' ? 'chart' : 'record'} onCancel={() => setGate(null)} /> : null}
      {plotted.length > 0 && !gate && (
        <div className="xcc-door__more">
          <span className="xcc-door__k mono">Already plotted</span>
          {/* One row that scrolls sideways (the kit's rail): hard chips a thumb can hit. On the page door a hard cap at its end says how many more ("+N") and steps the rail on. */}
          {variant === 'page' ? (
            <span className="xrc-chiprail" data-past={pastCap}>
              {rail}
              {pastCap > 0 && (
                <button type="button" className="xrc-chiprail__cap" aria-label={`${pastCap} more plotted ${pastCap === 1 ? 'handle' : 'handles'}: scroll the row`} onClick={() => railRef.current?.scrollBy({ left: Math.max(120, (railRef.current?.clientWidth ?? 240) - 64), behavior: 'smooth' })} data-journey="called_plot_suggested_more">
                  +{pastCap}
                </button>
              )}
            </span>
          ) : (
            rail
          )}
        </div>
      )}
      {/* On /x the page gives "Plot yourself" a block of its own beside this form (lane RECORD mounts Verify with X there). */}
      {variant === 'chart' ? (
        <div className="xcc-door__more" style={gate ? { display: 'none' } : undefined}>
          <span className="xcc-door__k mono">Plot yourself</span>
          <span className="xcc-door__you">
            {me ? (
              <button type="button" className="xcc-chip xcc-chip--you" onClick={() => go(me, side, sym)} data-journey="called_plot_self">
                @{me} on {sym}
              </button>
            ) : null}
            <VerifyWithX variant="line" symbol={marketOk ? sym : undefined} className="xcc-door__verify xva-boxed" />
          </span>
        </div>
      ) : null}
    </form>
  )
}

/**
 * The gate: a new handle needs a connected wallet (Nate, 2026-12-15). ONE primary press, the unified sign-in door
 * (rule 6): a wallet connects and signs in on this page and the press goes through; an email or Google sign-up makes
 * the account and its wallet and comes back to `next` with the plot open and its scan running.
 *
 * X IS STILL ONE TRIP, WHERE IT MAKES A WALLET (Nate, 2026-12-10): where the embedded sign-in (Privy) has X, a quiet
 * second press is Privy's "Continue with X" with no door in between: the same trip to X makes the Pantessa account
 * and its wallet, signs it in, and seats the X identity (components/EmbeddedOAuthReturn seatX). The site's own X
 * sign-in is no longer offered here: it proves an X account and makes no wallet, so it does not open a scan.
 */
function PlotGate({ gate, next, where, onCancel }: { gate: { handle: string; symbol: string }; next: string; where: 'chart' | 'record'; onCancel: () => void }) {
  // The return carries `from=plot`: the campaign landing (proxy.ts) would otherwise read the trip back from a sign-up as
  // a stranger arriving and move a phone off the chart, or a desktop off the record. The page drops the marker once read.
  const back = `${next}${next.includes('?') ? '&' : '?'}${FROM_PLOT_PARAM}=${FROM_PLOT_VALUE}`
  const auth = useEmbeddedAuth()
  // Read at each step of the wait below, not at the press (a closure would keep the press's copy).
  const authRef = useRef(auth)
  authRef.current = auth
  const [leaving, setLeaving] = useState(false)
  const [viaPrivy, setViaPrivy] = useState(false)
  // Inside an app's own browser a provider may refuse the sign-in: no X press there, the door has the other lanes.
  useEffect(() => setViaPrivy(embeddedEnabled && xSignInEnabled && oauthAllowedIn(inAppBrowserOf(navigator.userAgent))), [])
  const withX = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault()
    if (leaving) return
    setLeaving(true)
    const intent: OAuthIntent = { redirectTo: back, signIn: true, load: true }
    try {
      window.sessionStorage.setItem(OAUTH_INTENT_KEY, JSON.stringify(intent))
    } catch {
      /* no storage: the return still signs in through Privy; the plot opens with one more press */
    }
    // Privy may still be starting (its config is a cross-origin read): give it a moment.
    const begin = async () => {
      const until = Date.now() + 4000
      while (!authRef.current.ready && Date.now() < until) await new Promise((r) => setTimeout(r, 150))
      await authRef.current.startOAuth('x')
    }
    begin().catch(() => {
      // The trip did not start: the press is live again, and the wallet door beside it still works.
      try {
        window.sessionStorage.removeItem(OAUTH_INTENT_KEY)
      } catch {
        /* ignore */
      }
      setLeaving(false)
    })
  }
  return (
    <div className="xcc-gate" role="status" data-called-gate={gate.handle}>
      <p className="xcc-gate__line">
        Nobody has plotted <b>@{gate.handle}</b> on {gate.symbol} yet. Connect a wallet to plot them{viaPrivy ? ', or sign in with X and one is made for you' : embeddedEnabled ? ', or sign up with email or Google and one is made for you' : ''}. You come straight back {where === 'chart' ? 'to this chart' : 'to their record'}, and the scan starts on its own.
      </p>
      <div className="xcc-gate__acts">
        {embeddedEnabled ? (
          <span className="xcc-gate__seat" data-journey="called_gate_wallet">
            <CreateAccountButton className="xcc-btn xcc-btn--go sk-btn xcc-gate__go" label="Connect a wallet and plot" redirectTo={back} />
          </span>
        ) : (
          <SignInLink next={back} />
        )}
        {/* X as a sign-in of its own, beside the wallet: one trip to X makes the account and its wallet (Privy). */}
        {viaPrivy ? (
          <button type="button" className="xcc-btn sk-btn xcc-gate__go xcc-gate__xgo" onClick={withX} aria-busy={leaving || undefined} aria-label={leaving ? 'Opening X' : 'Sign in with X'} data-journey="called_gate_x">
            {leaving ? 'Opening X…' : <>Sign in with <XMark className="xcc-gate__x" /></>}
          </button>
        ) : null}
      </div>
      <button type="button" className="xcc-link xcc-gate__cancel" onClick={onCancel} data-journey="called_gate_cancel">
        Not now
      </button>
    </div>
  )
}

/** The no-embedded-wallet fallback: the session's own connect-and-sign-in, aimed at the plot. */
function SignInLink({ next }: { next: string }) {
  const { connectAndSignIn } = useSession()
  return (
    <button type="button" className="xcc-btn xcc-btn--go sk-btn xcc-gate__go" onClick={() => void connectAndSignIn(next)} data-journey="called_gate_wallet">
      Connect a wallet and plot
    </button>
  )
}

/**
 * The door's seat on the symbol page's chart: one button on the chart's own
 * bar, beside Compare. It opens the form in a small popover; with a handle
 * plotted it names the handle instead, so the bar says what is on the chart.
 */
export function PlotHandleButton({ symbol }: { symbol: string }) {
  const plot = useCalled((s) => (s.symbol === symbol ? s.plot : null))
  // What the plot is doing, said ON the chart's bar: the pill names the state, and a note under it explains a plot with
  // nothing to pin (reading posts, no calls found, not scanned, refused). Without these a plot with no pins looked like
  // nothing had happened: every word about it was in the strip under the chart.
  const phase = useCalled((s) => s.phase)
  const response = useCalled((s) => s.response)
  const record = useCalled((s) => s.record)
  const scanning = useCalled((s) => s.scanning)
  const progress = useCalled((s) => s.progress)
  const status = plotStatus({ plot, symbol: plot ? symbol : null, phase, response, record, scanning, progress })
  const noteKey = plot ? `${plot.handle}|${plot.side}|${status.kind}` : ''
  // The scan cannot run as a plain press: it was refused, the look says it cannot start, or it has a price on it.
  const blocked = !!plot && (status.kind === 'refused' || (status.kind === 'unscanned' && (!status.canScan || !!status.pay)))
  const [dismissed, setDismissed] = useState('')
  const [open, setOpen] = useState(false)
  const seatRef = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    if (!open) return
    const input = seatRef.current?.querySelector<HTMLInputElement>('[data-called-input]')
    input?.focus()
    input?.select()
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null
      // The gate's sign-in door (and the wallet list it opens) is drawn in a portal, outside this seat. A press in it is
      // still this door's: closing here unmounted the gate and its modal mid-press, so X, Apple, Google and the email
      // field did nothing from a plot (Nate, 2026-12-16).
      if (t?.closest?.(SIGN_IN_LAYER)) return
      if (seatRef.current && !seatRef.current.contains(t)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    // The chart is an iframe: a press inside it never reaches this document, so losing focus to it closes the door too.
    const onBlur = () => setTimeout(() => document.activeElement?.tagName === 'IFRAME' && setOpen(false), 0)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', onBlur)
    }
  }, [open])

  return (
    <span className="xcc-seat" ref={seatRef} data-called-door={plot ? 'plotted' : 'empty'} data-called-status={status.kind}>
      <button
        type="button"
        className={`xcc-open mono${plot ? ' is-on' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={plot ? `@${plot.handle}'s calls are on this chart. Scan another X account.` : "Scan an X account and pin its calls on this chart: every post where the account took a side, on the day it was posted"}
        onClick={() => setOpen((o) => !o)}
        data-journey="called_door"
      >
        {/* The door always says what it does. The plotted handle and its count are on the record card above the chart, so
            the button never names them; while a scan runs, the pill says so, so a press never looks like nothing happened. */}
        <XMark />
        <span className="xcc-open__label">Scan account</span>
        {plot && status.pill && (status.kind === 'scanning' || status.kind === 'loading') && (
          // A partial read's scope rides with the bare count: on hover, and for a screen reader (the band under the chart says it in words).
          <span className="xcc-open__state" aria-live="polite" title={status.scope ? `${status.pill}, ${status.scope}` : undefined} data-scope={status.scope || undefined}>
            {status.pill}
            {status.scope ? <span className="xch-sr">, {status.scope}</span> : null}
          </span>
        )}
      </button>
      {plot && !open && status.line && dismissed !== noteKey && (
        <div className="xcc-note" role="status" data-called-note={status.kind}>
          {/* "At 00:00 UTC" is also said in the visitor's terms ("in about 3 hours"); the note is drawn in the browser, after the look. */}
          <p className="xcc-note__line">{blocked ? withComesBack(status.line, Date.now()) : status.line}</p>
          {/* A scan that cannot run is never a dead end: ONE primary door that fits the visitor (pricing with the way back to
              this chart and handle, a sign-in, or the price the wallet can pay), and the quieter ones under it. */}
          {blocked && (
            <ScanDoors
              handle={plot.handle}
              symbol={symbol}
              side={plot.side}
              place="chart"
              next={status.next}
              pay={status.pay}
              busy={scanning}
              onPay={() => void useCalled.getState().scan({ pay: true })}
              onIdentity={() => useCalled.getState().retry()}
            />
          )}
          <div className="xcc-note__acts">
            {status.kind === 'unscanned' && status.canScan && !status.pay && (
              <button type="button" className="xcc-btn xcc-btn--go" onClick={() => void useCalled.getState().scan()} data-journey="called_scan_note">
                Scan @{plot.handle}
              </button>
            )}
            {status.kind === 'failed' && (
              <button type="button" className="xcc-btn" onClick={() => useCalled.getState().retry()}>
                Try again
              </button>
            )}
            {/* The scan cannot run, and one post can still be pinned by its link: the form is in the strip under this chart. */}
            {blocked && !status.pay && (
              <button
                type="button"
                className="xcc-link"
                onClick={() => {
                  setDismissed(noteKey)
                  document.querySelector<HTMLElement>('section.xcc')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                }}
                data-journey="called_note_paste"
              >
                Paste one of their posts
              </button>
            )}
            {status.kind === 'empty' && (
              <button
                type="button"
                className="xcc-btn"
                onClick={() => {
                  setDismissed(noteKey)
                  document.querySelector<HTMLElement>('section.xcc')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                }}
              >
                Add a post by its link
              </button>
            )}
            {!blocked &&
              status.next.map((n) => (
                <a key={n.href} className="xcc-link" href={n.href}>
                  {n.label}
                </a>
              ))}
            {status.kind !== 'scanning' && (
              <button type="button" className="xcc-link" onClick={() => setDismissed(noteKey)}>
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}
      {open && (
        <div className="xcc-pop" role="dialog" aria-label="Plot a handle">
          <div className="xcc-pop__head">
            <p className="xcc-pop__title">Called it</p>
            <button type="button" className="xcc-pop__x" onClick={() => setOpen(false)} aria-label="Close">
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
          <p className="xcc-pop__lede">
            Type an X handle. Every post where the account took a side on {symbol} is pinned to the day it was posted and judged by what the price did next.
          </p>
          <HandleDoor
            variant="chart"
            symbol={symbol}
            initialHandle={plot?.handle ?? ''}
            side={plot?.side ?? 'all'}
            onPlot={(h, s) => {
              useCalled.getState().plotHandle(h, s)
              setOpen(false)
            }}
          />
        </div>
      )}
    </span>
  )
}

/** The layers a sign-in from the gate opens over the page: the unified door, the wallet list, any modal dialog. */
const SIGN_IN_LAYER = '[data-sheet="door"], [data-rk], [aria-modal="true"]'

/** The X logo, drawn in the button's own colour. */
function XMark({ className = 'xcc-open__icon' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.66l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  )
}
