'use client'

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { useConnectModal } from '@rainbow-me/rainbowkit'
import { useConnect } from 'wagmi'
import { EMBEDDED_CONNECTOR_ID } from '@/lib/embedded-wallet'
import { useEmbeddedAuth } from '@/components/EmbeddedAuth'
import { Loader2, ArrowLeft, ArrowRight, X, Wallet } from 'lucide-react'
import { EMBEDDED_INIT_PATIENCE_MS, emailLaneHint, walletLaneChips } from '@/lib/wallet-lineup'
import { analytics } from '@/lib/analytics'
import { WALLET_MARKS } from '@/components/wallet-marks'
import { oauthAllowedIn, oauthRefusedCopy } from '@/lib/mobile-wallet'
import { armMetaMaskLaunch } from '@/lib/wallet-arm'
import { PantessaMark } from '@/components/Logo'
import { cn } from '@/lib/utils'
import { currentAppHref, signInLandingHere, useSession } from '@/lib/session'
import { OAUTH_INTENT_KEY, type OAuthIntent } from '@/components/EmbeddedOAuthReturn'
import { sameAppHref } from '@/lib/app-entry'
import { inAppBrowserOf, inAppEscapeCopy, type InAppBrowser } from '@/lib/inapp-browser'
import { useBackToClose } from '@/components/mobile/useBackToClose'
import type { DoorStart } from '@/components/app-connect/wire'
import { useSwipeToClose } from '@/components/mobile/useSwipeToClose'

// Social providers via Privy (components/EmbeddedAuth). Each is switched on,
// with its OAuth client id and secret, in Privy's dashboard (Authentication);
// the app needs only the app id (NEXT_PUBLIC_PRIVY_APP_ID).
//
// Google and email are the lanes today (Nate, 2026-12-10). Apple rides the
// same lane (`startOAuth('apple')`) and is OFF until
// NEXT_PUBLIC_EMBEDDED_APPLE_ENABLED=1, because the button only works once
// Apple is switched on for the app in Privy's dashboard. A person who signs in
// with Apple is a separate Privy user, so a separate wallet, from the same
// person's email or Google sign-in unless the methods are linked.
//
// 2026-12-10, later the same day: Nate switched Apple and X on in Privy's
// dashboard and asked for both on the door. Each is ON unless its switch is
// set to 0 (NEXT_PUBLIC_EMBEDDED_APPLE_ENABLED, NEXT_PUBLIC_EMBEDDED_X_ENABLED),
// which takes a broken provider off the door without a code change. X is
// `twitter` at Privy (components/EmbeddedAuth translates).
type OAuthProviderId = 'google' | 'apple' | 'x'
const APPLE_ENABLED = process.env.NEXT_PUBLIC_EMBEDDED_APPLE_ENABLED !== '0'
const X_ENABLED = process.env.NEXT_PUBLIC_EMBEDDED_X_ENABLED !== '0'
const OAUTH_PROVIDERS: ReadonlyArray<{ id: OAuthProviderId; label: string }> = [
  { id: 'google', label: 'Continue with Google' },
  ...(APPLE_ENABLED ? [{ id: 'apple' as const, label: 'Continue with Apple' }] : []),
  ...(X_ENABLED ? [{ id: 'x' as const, label: 'Continue with X' }] : []),
]
/** Whether the Apple lane is on in this build (other doors that list the
 *  lanes themselves, like /app/connect's, read the same switch). */
export const appleSignInEnabled = APPLE_ENABLED
export const xSignInEnabled = X_ENABLED
/** The app layout (/app/connect) lists Apple first: the person is on an iPhone. */
const APP_PROVIDERS = [...OAUTH_PROVIDERS].sort((a, b) => (a.id === 'apple' ? -1 : b.id === 'apple' ? 1 : 0))
const PROVIDER_NAME: Record<OAuthProviderId, string> = { google: 'Google', apple: 'Apple', x: 'X' }

/**
 * "Create an account" — the dead-simple, no-extension onboarding path.
 *
 * A newcomer enters an email, gets a 6-digit code, and ends up with a
 * Privy embedded (non-custodial) wallet connected to wagmi — at which
 * point the rest of the app (SIWE sign-in, x402 signing, the dashboard) treats
 * them exactly like a MetaMask user. After the code verifies we connect the
 * embedded wagmi connector explicitly (it reuses the just-made Privy session,
 * so there's no second prompt), then sign them in: this is the account door (sign
 * in to keep, rule 6), the dashboard's gate needs a SIWE session, and the
 * embedded wallet signs the message without a prompt. Then they land on the
 * door's `redirectTo`, or, without one, stay on the page they're on (Markets
 * from the landing page). The Google lane does the same after its redirect
 * (EmbeddedOAuthReturn). A connect-only door (`walletConnectOnly`) stops at the
 * connect on every lane.
 *
 * Only mount this when `embeddedEnabled` (the email and Google lanes need the
 * Privy provider, which Providers.tsx only renders when
 * NEXT_PUBLIC_PRIVY_APP_ID is set).
 *
 * The trigger styling is caller-supplied (`className` + `label`) so the same
 * flow drops into the nav pill row and the hero CTA row unchanged.
 */
export default function CreateAccountButton({
  className,
  style,
  label = 'Create an account',
  redirectTo,
  walletConnectOnly = false,
  onOpenChange,
  variant,
}: {
  className?: string
  /** Inline trigger styling — branded /i splashes repaint the CTA in the
   *  creator's accent (brandCtaStyle). */
  style?: CSSProperties
  label?: ReactNode
  /** Where to land after a successful sign-in, when the door has a flow of
   *  its own (a SpineLink's target, a plan checkout). Leave it off and the
   *  sign-in keeps the visitor on the page they're on, or goes to Markets
   *  from the landing page (lib/app-entry signInLandingFor), read when they
   *  act. */
  redirectTo?: string
  /** Connect-to-act surfaces (/i, /chat's connect gate): every lane only
   *  CONNECTS — no SIWE request fires (the run is the guest lane; SIWE is
   *  offered post-receipt). The wallet lane skips connectAndSignIn, and the
   *  email and Google lanes skip the sign-in that otherwise follows their
   *  connect. */
  walletConnectOnly?: boolean
  /** Fires when the door opens/closes — a caller that armed something on
   *  the click (the chat's connect gate) needs to know the door went away
   *  WITHOUT a connection, or its "Connecting…" state never releases. */
  onOpenChange?: (open: boolean) => void
  /** See CreateAccountModal. */
  variant?: 'store'
}) {
  const [open, setOpenState] = useState(false)
  const setOpen = (next: boolean) => {
    setOpenState(next)
    onOpenChange?.(next)
  }
  return (
    <>
      <button type="button" className={className} style={style} onClick={() => setOpen(true)} data-sheet-open="door">
        {label}
      </button>
      {open && (
        <CreateAccountModal onClose={() => setOpen(false)} redirectTo={redirectTo} walletConnectOnly={walletConnectOnly} variant={variant} />
      )}
    </>
  )
}

type Step = 'email' | 'otp' | 'connecting'

/** The door's words for someone opening a store (`variant="store"`): they may
 *  not know what a wallet is, so the email comes first and the wallet is named
 *  only for the person who has one. */
const STORE_DOOR = {
  title: 'Open your store',
  promise: 'Sign in with your email, Google or Apple. That makes your account, and a wallet only you control. Pantessa never holds your money.',
  divider: 'or',
  wallet: 'I already have a wallet',
} as const

/** The door without its trigger button — for a caller whose trigger is
 *  something else (SpineLink opens it from a plain link). embeddedEnabled only:
 *  its email and Google lanes run on Privy. */
export function CreateAccountModal({
  onClose,
  redirectTo,
  walletConnectOnly,
  resumeAsk,
  layout,
  start,
  variant,
}: {
  onClose: () => void
  /** A flow target of the caller's own; see CreateAccountButton. */
  redirectTo?: string
  walletConnectOnly?: boolean
  /** An action held on a public page (lib/use-connect-to-act). The Google
   *  lane leaves the page, so the ask rides the OAuth intent and the page
   *  runs it once the wallet is back. */
  resumeAsk?: string
  /** `app`: the door inside the iPhone app's sign-in sheet (/app/connect).
   *  Apple, Google and email lead; the wallet lane follows, quieter, since a
   *  wallet app is a trip out of the sheet. Every other door leaves it off. */
  layout?: 'app'
  /** Open the door already on a lane (/app/connect's three buttons and its
   *  `start=` query): `apple`/`google` start the provider's redirect as soon
   *  as the sign-in SDK is ready, `email` focuses the email field, `wallet`
   *  runs the wallet lane. */
  start?: DoorStart | 'wallet'
  /** `store`: the same door in a store owner's words (/start). Opening a store
   *  is the heading, the email lane and the providers lead, and the wallet lane
   *  follows for someone who already has one. The lanes, where they land and
   *  the terms line are every door's. */
  variant?: 'store'
}) {
  const router = useRouter()
  const { connectAndSignIn, signInOnceConnected } = useSession()
  const { openConnectModal } = useConnectModal()
  const auth = useEmbeddedAuth()
  const isInitialized = auth.ready
  const { connectAsync, connectors } = useConnect()

  // Where this door's sign-in lands, read when the visitor acts: the caller's
  // flow target, else the page they're on (Markets from the landing page).
  const landing = () => redirectTo ?? signInLandingHere()

  // Social sign-in is a full-page redirect to the provider. Persist the intent
  // so EmbeddedOAuthReturn can connect wagmi, sign in (unless this door is
  // connect-only), hand a held action back to its page, and route once the
  // browser comes back. The provider returns to this very page.
  function startOAuth(provider: OAuthProviderId) {
    // Inside an app's embedded WebView (X, LinkedIn, a bare WKWebView) Google
    // refuses OAuth outright (`disallowed_useragent`); the lane would leave
    // and come back to Google's error page. Say so here, on the door, and
    // point at the lane that works there (lib/mobile-wallet oauthAllowedIn;
    // the reading is LINKS's lib/inapp-browser).
    const browser = inAppBrowserOf(navigator.userAgent)
    if (!oauthAllowedIn(browser)) {
      setError(oauthRefusedCopy(inAppEscapeCopy(browser)))
      return
    }
    analytics.signInDoor('lane', { lane: provider })
    const intent: OAuthIntent = { redirectTo: landing(), signIn: !walletConnectOnly }
    if (resumeAsk) intent.resumeAsk = resumeAsk
    try {
      sessionStorage.setItem(OAUTH_INTENT_KEY, JSON.stringify(intent))
    } catch {
      /* storage blocked — the return handler falls back to the sign-in landing */
    }
    // Leaves the page for the provider. A start that fails (the provider is
    // off in Privy's dashboard, the network dropped) stays here and says so.
    auth.startOAuth(provider).catch((err) => {
      try {
        sessionStorage.removeItem(OAUTH_INTENT_KEY)
      } catch {
        /* ignore */
      }
      setError(messageFrom(err, `Could not open ${PROVIDER_NAME[provider]}. Try again, or use the email code.`))
    })
  }

  function runWalletLane() {
    analytics.signInDoor('lane', { lane: 'wallet' })
    if (walletConnectOnly) openConnectModal?.()
    else connectAndSignIn(landing())
    onClose()
  }

  const [mounted, setMounted] = useState(false)
  // The browser this door is being read in, resolved ONCE after mount. Never
  // at render: the server has no UA, and a value that differs between the two
  // passes is a hydration mismatch (CONNECT's contract, squad
  // mobile-onboarding 2026-09-23).
  const [browser, setBrowser] = useState<InAppBrowser | null>(null)
  const [step, setStep] = useState<Step>('email')
  const [email, setEmail] = useState('')
  const [otp, setOtp] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // On a phone the door closes the ways every sheet does (squad
  // mobile-native, 2026-09-24): the back gesture (one history entry, shared
  // with the Sheet's coordinator, so a handoff INTO the door, like the menu
  // sheet's Sign in, takes over that sheet's entry) and a swipe down on the
  // grab band at its top. The band is the only drag surface: the fields and
  // lanes scroll and type, never dismiss. The door isn't a Sheet: its
  // keyboard-up fit (squad mobile-onboarding) is its own layout.
  const panelRef = useRef<HTMLDivElement>(null)
  useBackToClose(true, () => onClose(), 'door')
  const { handleProps } = useSwipeToClose(panelRef, () => onClose(), 'bottom')

  useEffect(() => {
    setMounted(true)
    setBrowser(inAppBrowserOf(navigator.userAgent))
  }, [])

  // The door's own story, for the journey log (lib/journey.ts): it opened,
  // and anything it told the visitor went wrong. A stranger who backs out
  // here is otherwise indistinguishable from one who never tried.
  useEffect(() => {
    analytics.signInDoor('open', { connectOnly: walletConnectOnly === true })
  }, [walletConnectOnly])
  // On a phone the MetaMask lane is the MetaMask SDK, whose app launch waits
  // on a relay socket ack (+0.8s after the tap) — a continuation WebKit never
  // treats as user-initiated. Arm it the moment the door opens: the SDK's
  // connection starts now with the launch held, and the MetaMask tap then
  // navigates synchronously to the link it built (lib/wallet-arm).
  useEffect(() => {
    void armMetaMaskLaunch(connectors)
  }, [connectors])
  useEffect(() => {
    if (error) analytics.signInDoor('error', { message: error.slice(0, 120), step })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one row per message, not per step change
  }, [error])

  // Privy (the Google + email lanes) starts with a cross-origin config
  // fetch; when a blocker or a filter kills it, the lanes would spin
  // forever. After EMBEDDED_INIT_PATIENCE_MS the door says so and points at the
  // wallet lane, which works on its own (lib/wallet-lineup emailLaneHint).
  const [initTimedOut, setInitTimedOut] = useState(false)
  useEffect(() => {
    if (isInitialized) return
    const t = setTimeout(() => {
      setInitTimedOut(true)
      // The event keeps its Coinbase-era name so the journey log stays one series.
      analytics.signInDoor('cdp_timeout')
    }, EMBEDDED_INIT_PATIENCE_MS)
    return () => clearTimeout(t)
  }, [isInitialized])

  // A door opened on a lane starts it once. Apple and Google wait for the
  // sign-in SDK (their redirect needs it) and then leave the page with no
  // second tap; a page navigation needs no gesture. Until then the lane's
  // button holds focus and says it is on its way, and one tap still works.
  const startedRef = useRef(false)
  const startBtnRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!mounted || startedRef.current || !start || start === 'email') return
    if (start === 'wallet') {
      startedRef.current = true
      runWalletLane()
      return
    }
    startBtnRef.current?.focus()
    if (!isInitialized) return
    startedRef.current = true
    startOAuth(start)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the SDK is ready
  }, [mounted, start, isInitialized])

  // Close on Escape; lock body scroll while open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [onClose])

  // Focus the active input as steps change.
  useEffect(() => {
    // A door started on Apple or Google keeps focus on that lane's button.
    if (step === 'email' && (start === 'apple' || start === 'google')) return
    inputRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- per step
  }, [step])
  // A door started on email (/app/connect) lands with the cursor in the field.
  // The step effect above runs before the portal mounts, so it cannot.
  useEffect(() => {
    if (mounted && start === 'email') inputRef.current?.focus()
  }, [mounted, start])

  async function sendCode(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const addr = email.trim()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) {
      setError('Enter a valid email address.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await auth.sendEmailCode(addr)
      analytics.signInDoor('code_sent')
      setOtp('')
      setStep('otp')
    } catch (err) {
      setError(messageFrom(err, 'Could not send the code. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const code = otp.trim()
    if (code.length < 6) {
      setError('Enter the 6-digit code from your email.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await auth.loginWithEmailCode(code)
      // Signed in with Privy — now hand the embedded wallet to wagmi so the
      // whole app sees a normal connected account (no second prompt). A first
      // sign-in makes the wallet here, which the connector waits for.
      setStep('connecting')
      const connector = connectors.find((c) => c.id === EMBEDDED_CONNECTOR_ID)
      if (!connector) throw new Error('Embedded wallet connector unavailable.')
      await connectAsync({ connector })
      if (walletConnectOnly) {
        // Connect to act: the connection is the whole step on this door. It
        // writes no session, so staying on this page needs no refresh.
        const to = landing()
        onClose()
        if (!sameAppHref(to, currentAppHref())) router.push(to)
      } else {
        // Sign in to keep: mint the SIWE session the account surfaces gate
        // on (the dashboard sent every account made here home without one).
        // The embedded wallet signs without a prompt, in the session rather
        // than this door: the connect can swap the door's host for the
        // account pill (the nav's does) and take the door with it, and the
        // sign-in still lands where it was headed. A slow one shows the silent
        // "Signing you in…" card.
        await signInOnceConnected(landing())
        onClose()
      }
    } catch (err) {
      setError(messageFrom(err, 'That code did not verify. Try again.'))
      setStep('otp')
    } finally {
      setBusy(false)
    }
  }

  if (!mounted) return null

  // Inside an app's own browser (X, LinkedIn, a bare WebView) two of the
  // three lanes cannot work and the door used to say nothing: Google refuses
  // OAuth there outright (`disallowed_useragent`, its documented policy) and
  // no `metamask://` launch can bring a wallet app forward. So the door
  // re-reads itself: email leads, the other two carry a caption saying what
  // is in the way and how to get out. Nothing is disabled here — CONNECT owns
  // whether a lane fires; this is the layout and the words (squad
  // mobile-onboarding, 2026-09-23).
  // A wallet's OWN browser is the good case (`canLaunchApps`): the wallet is
  // injected, signing happens in-page, and the wallet lane is exactly right
  // there. `walled` is the other kind.
  const walled = !!browser && browser.inApp && !browser.canLaunchApps
  const escape = inAppEscapeCopy(browser ?? { inApp: false, vendor: null, canLaunchApps: true, walletInjected: false, platform: 'other' })
  // One reading for the Google lane, shared with the connect behaviour that
  // refuses the redirect (lib/mobile-wallet oauthAllowedIn).
  const oauthOk = !browser || oauthAllowedIn(browser)
  const app = layout === 'app' && !walled
  const providers = app ? APP_PROVIDERS : OAUTH_PROVIDERS
  // The store wording. In an app's own browser the walled order (email first,
  // the wallet lane last) already is this one, so only the words change there.
  const store = variant === 'store' && !walletConnectOnly
  const starting = start === 'apple' || start === 'google' ? start : null

  return createPortal(
    <div className="ca" data-sheet="door">
      <button className="ca__backdrop" aria-label="Close" onClick={onClose} />
      {/* The stone's light — behind the panel, unclipped, so the door reads as
          lit from within rather than pasted onto black. */}
      <div className="ca__glow" aria-hidden="true" />
      <div ref={panelRef} className="ca__panel" role="dialog" aria-modal="true" aria-label={store ? STORE_DOOR.title : 'Sign in or create an account'}>
        {/* The swipe handle: a 44px band over the panel's top padding (no
            layout, so the keyboard-up fit is untouched), phone only. It sits
            before the close button, which paints over it. */}
        <div className="ca__grab" data-swipe-handle aria-hidden {...handleProps} />
        <button className="ca__close" aria-label="Dismiss" onClick={onClose}>
          <X width={16} height={16} />
        </button>

        {step === 'email' && (
          <form onSubmit={sendCode} className={`ca__form${walled ? ' ca__form--walled' : ''}${app ? ' ca__form--app' : ''}${store && !walled ? ' ca__form--store' : ''}`}>
            {/* The stone leads. An emerald cut is nested step facets around an
                open table — the flat plane where a signature lands — which is
                what this door is, so the mark carries the header instead of a
                stock envelope glyph. */}
            <div className="ca__crest">
              <PantessaMark size={68} className="ca__gem" />
            </div>
            {/* Connect-to-act surfaces (/i) never say "sign in": connecting IS
                the whole step there (rule 6). */}
            <h2 className="ca__title">{store ? STORE_DOOR.title : walletConnectOnly ? 'Connect a wallet' : 'Sign in to Pantessa'}</h2>
            {/* The security model, stated on the door itself. A first-time
                visitor's real question is "is this safe?", and answering it
                before anything is clicked is the whole point of this line. */}
            <p className="ca__promise">
              {store ? STORE_DOOR.promise : <><strong>Your wallet is the only signer.</strong> We never hold your funds or your keys.</>}
            </p>
            {walled && (
              <p className="ca__inapp" role="status">
                You&rsquo;re in {escape.app}&rsquo;s built-in browser, which can&rsquo;t open a wallet app or
                Google sign-in. Email works here &mdash; or {escape.where} to use the rest.
              </p>
            )}

            {/* Lane 1 — connect an existing wallet. It wears the accent fill
                because it IS the product's front door (rule 6: wallet lead).
                Closes this modal and opens the wagmi connect modal. Default:
                connectAndSignIn fires SIWE once connected. walletConnectOnly
                (connect-to-act surfaces): connect IS the whole step — no
                signature request. */}
            <button
              type="button"
              className={app ? 'ca__wallet ca__wallet--app' : 'ca__wallet ca__wallet--lead'}
              onClick={runWalletLane}
            >
              <Wallet width={17} height={17} /> {store ? STORE_DOOR.wallet : 'Connect a wallet'}
              <ArrowRight className="ca__walletarrow" width={15} height={15} />
            </button>
            {/* Which wallets actually sign here — as their own logos, which
                are read at a glance where a row of names has to be parsed.
                Lanes come from walletLineup() via walletLaneChips, so the
                lineup keeps its ONE source: with a WC project id the QR lanes
                join and their logos appear for free. Decorative to the eye,
                named to a screen reader. */}
            {!app && <ul className="ca__lanes" aria-label="Wallets you can sign in with">
              {walletLaneChips(process.env.NEXT_PUBLIC_WC_PROJECT_ID).map(({ id, name }) => {
                const Mark = WALLET_MARKS[id]
                return (
                  <li key={id} className="ca__lane" title={name}>
                    <Mark size={26} />
                    <span className="sr-only">{name}</span>
                  </li>
                )
              })}
            </ul>}
            {walled && (
              <p className="ca__lanenote">Opening a wallet app from here is blocked by {escape.app}.</p>
            )}

            {/* ONE divider, and it names which half is yours — the wallet lane
                assumes you have one; everything below MAKES you one. Two bare
                "OR"s read as three competing choices. */}
            <div className="ca__or"><span />{store ? STORE_DOOR.divider : walled || app ? 'have a wallet app?' : 'new here?'}<span /></div>

            {/* Lane 2 — social sign-in (Privy). Redirects to the provider. */}
            <div className="ca__providers">
              {providers.map((p) => (
                <button
                  key={p.id}
                  ref={p.id === starting ? startBtnRef : undefined}
                  type="button"
                  className="ca__oauth"
                  onClick={() => startOAuth(p.id)}
                  disabled={!isInitialized}
                  aria-disabled={!oauthOk || undefined}
                  aria-label={p.label}
                  title={!oauthOk ? oauthRefusedCopy(escape) : initTimedOut && !isInitialized ? 'Unavailable right now — the sign-in provider is unreachable. Connect a wallet instead.' : p.label}
                >
                  {/* Two providers sit side by side as logos alone (Nate,
                      2026-11-30); the name stays on aria-label and title. A
                      LONE provider keeps its words: by itself the logo read as
                      a wide empty button (375px stranger drill, 2026-08-18). */}
                  {p.id === 'google' ? <GoogleGlyph /> : p.id === 'apple' ? <AppleGlyph /> : <XGlyph />}
                  {OAUTH_PROVIDERS.length === 1 && <span>{p.label}</span>}
                </button>
              ))}
              {starting && !error && (
                <p className="ca__fine" role="status" data-ca-starting={starting}>
                  {isInitialized ? `Opening ${PROVIDER_NAME[starting]}…` : `Getting ${PROVIDER_NAME[starting]} ready…`}
                </p>
              )}
              {/* The shared refusal line (lib/mobile-wallet oauthRefusedCopy)
                  names the email code without a direction — in this layout the
                  email row LEADS — so the caption states the fact and the full
                  line stays on the button's title. */}
              {!oauthOk && <p className="ca__lanenote">{OAUTH_PROVIDERS.length > 1 ? `${OAUTH_PROVIDERS.slice(0, -1).map((p) => PROVIDER_NAME[p.id]).join(', ')} and ${PROVIDER_NAME[OAUTH_PROVIDERS[OAUTH_PROVIDERS.length - 1].id]}` : 'Google'} won&rsquo;t sign you in inside {escape.app}&rsquo;s browser.</p>}
            </div>

            {/* Lane 3 — email OTP, as ONE row (field + accent submit) rather
                than label/field/full-width-button stacked. Same reach, ~120px
                less door. The submit still carries the SDK-boot loading state:
                a spinner + "preparing" copy below, never a disabled button
                stuck on "Starting…" (that read as broken). */}
            <div className="ca__emailrow">
              <label className="sr-only" htmlFor="ca-email">Email</label>
              <input
                ref={inputRef}
                id="ca-email"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="ca__input"
                aria-describedby="ca-email-hint"
              />
              <button
                type="submit"
                className="ca__go"
                disabled={busy || !isInitialized}
                aria-busy={busy || !isInitialized}
                aria-label="Continue with email"
                title="Continue with email"
              >
                {busy || (!isInitialized && !initTimedOut)
                  ? <Loader2 className="ca__spin" width={17} height={17} />
                  : <ArrowRight width={18} height={18} />}
              </button>
            </div>
            {error && <p className="ca__error" role="alert">{error}</p>}
            <p id="ca-email-hint" className="ca__fine" role={initTimedOut && !isInitialized ? 'status' : undefined}>
              {emailLaneHint({ initialized: isInitialized, busy, timedOut: initTimedOut, walletBelow: store || undefined })}
            </p>

            <p className="ca__consent">
              By continuing you agree to our{' '}
              <a href="/docs/terms" target="_blank" rel="noopener noreferrer">Terms</a> and{' '}
              <a href="/docs/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
            </p>
          </form>
        )}

        {step === 'otp' && (
          <form onSubmit={verify}>
            <button type="button" className="ca__back" onClick={() => { setStep('email'); setError(null) }}>
              <ArrowLeft width={14} height={14} /> Back
            </button>
            <div className="ca__crest">
              <PantessaMark size={40} className="ca__gem" />
            </div>
            <h2 className="ca__title">Check your email</h2>
            <p className="ca__promise">
              We sent a 6-digit code to <strong>{email}</strong>.
            </p>
            <label className="sr-only" htmlFor="ca-otp">Verification code</label>
            <input
              ref={inputRef}
              id="ca-otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              className="ca__input ca__input--otp ca__input--spaced"
              aria-describedby="ca-otp-hint"
            />
            <p id="ca-otp-hint" className="ca__fine">Enter it here to finish — the code expires shortly.</p>
            {error && <p className="ca__error" role="alert">{error}</p>}
            <button type="submit" className="ca__submit" disabled={busy}>
              {busy ? <Loader2 className="ca__spin" width={16} height={16} /> : null}
              {busy ? 'Verifying…' : 'Verify & continue'}
            </button>
            <button type="button" className="ca__resend" onClick={sendCode} disabled={busy}>
              Resend code
            </button>
          </form>
        )}

        {step === 'connecting' && (
          <div className="ca__connecting">
            <PantessaMark size={44} className="ca__gem ca__gem--pulse" />
            <p className="ca__sub">Setting up your wallet…</p>
            <Loader2 className="ca__spin" width={18} height={18} />
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

/** Apple's mark, one path in the text colour (Apple's button rules: a plain
 *  black or white logo), sized like the G. */
function AppleGlyph() {
  return (
    <svg width={20} height={20} viewBox="3 2.5 18 19.5" aria-hidden="true" focusable="false" className="ca__appleglyph">
      <path
        fill="currentColor"
        d="M16.37 12.73c-.02-2.2 1.8-3.26 1.88-3.31-1.02-1.5-2.62-1.7-3.19-1.72-1.36-.14-2.65.8-3.34.8-.69 0-1.75-.78-2.88-.76-1.48.02-2.85.86-3.61 2.19-1.54 2.67-.39 6.62 1.11 8.79.73 1.06 1.6 2.25 2.75 2.2 1.1-.04 1.52-.71 2.85-.71 1.33 0 1.71.71 2.88.69 1.19-.02 1.94-1.08 2.66-2.14.84-1.23 1.19-2.42 1.21-2.48-.03-.01-2.32-.89-2.34-3.53ZM14.18 6.27c.61-.74 1.02-1.76.91-2.78-.88.04-1.94.59-2.57 1.32-.56.65-1.06 1.69-.93 2.69.98.08 1.98-.5 2.59-1.23Z"
      />
    </svg>
  )
}

/** X's mark, one path in the text colour, sized like the G. */
function XGlyph() {
  return (
    <svg width={17} height={17} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  )
}

/** The official multi-color Google "G" mark — the OAuth button is now icon-only. */
function GoogleGlyph() {
  return (
    <svg width={20} height={20} viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615Z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z"
      />
    </svg>
  )
}

function messageFrom(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const m = (err as { message?: unknown }).message
    if (typeof m === 'string' && m.length > 0 && m.length < 200) return m
  }
  return fallback
}
