// Who stands in the app shell, and where a sign-in lands (2026-09-11, Nate:
// "if the user is inside markets, or App or anytime the left side bar is
// there and they are not logged in, let's take them to the root home page.
// Also on a fresh login let's take users to the markets page, not the
// setting / dashboard"). A fresh login means one from the landing page:
// anywhere else a sign-in keeps the visitor where they are (2026-09-16,
// signInLandingFor).
//
// The spine surfaces /chat, /wallet and the dashboard are the signed-in app.
// AppSpine sends a signed-out visitor home; the dashboard keeps its own
// stricter gate (a SIWE session, app/dashboard/layout.tsx). The markets
// surface (/markets, /t/<symbol>) mounts the spine too, but it is public
// (isPublicAppPath, 2026-09-14): looking needs no wallet, and an action there
// asks for one (lib/use-connect-to-act). Links INTO the signed-in app from
// outside it open the sign-in door instead of bouncing (components/SpineLink).
//
// "Signed out" is what the account slot means when it shows "Sign in": no
// wallet connected AND no session. A connected wallet without SIWE is in —
// connecting is enough to act (rule 6: connect to act, sign in to keep), and
// a connect-only door (/i, /chat's connect gate) connects the embedded
// wallet without a SIWE round-trip, so a SIWE-only gate would bounce the
// account holders it just made.
//
// Pure: the harness pins the decision table.

import { isMarketsPath } from '@/lib/markets'
import { isProgressPath } from '@/lib/progress'
import { isDialPath } from '@/lib/dial'
import { STORE_DASHBOARD_PATH, STORE_START_PATH } from '@/lib/checkout/start-path'

/** Where a fresh login with no page to come back to goes (signInLandingFor).
 *  The signed-in home (2026-11-19): `/` is the stranger's landing, /markets
 *  is the same index without the hero and the brochure. */
export const SIGN_IN_LANDING = '/markets'

/** THE SIGNED-IN HOME (2026-11-19, Nate: "anytime they hit logo and they are
 *  signed in it goes to that"): the markets index without the hero and the
 *  brochure (app/markets/page.tsx). */
export const SIGNED_IN_HOME = SIGN_IN_LANDING

/** Where a logo goes: /markets for anyone with a session or a connected
 *  wallet, `/` (the stranger's landing) otherwise — including while the
 *  session is still loading, so the server HTML and a stranger's first paint
 *  never name /markets. Pure, pinned. */
export function homeHrefFor(i: { authed: boolean; walletAddress?: string | null }): string {
  return i.authed || !!i.walletAddress ? SIGNED_IN_HOME : '/'
}

// ── Where a sign-in lands ────────────────────────────────────────────────
// 2026-09-16, Nate: "If the user is in a chat or anywhere else doing
// something, please do not redirect them to the markets page, keep them
// running on their task, only redirect if they are on the landing and not
// signed in or where it makes sense to not ruin their task process."

/** Base for resolving in-app hrefs; any href that resolves off it left the site. */
const APP_ORIGIN = 'https://pantessa.invalid'

/** Path and query of an in-app href. Null for anything that leaves the site. */
function appHrefParts(href: string): { path: string; search: string } | null {
  if (!href.startsWith('/') || href.startsWith('//') || href.includes('\\')) return null
  let u: URL
  try {
    u = new URL(href, APP_ORIGIN)
  } catch {
    return null
  }
  if (u.origin !== APP_ORIGIN) return null
  return { path: u.pathname, search: u.search }
}

/** The signed-in app pages that send a signed-out visitor home (AppSpine on
 *  /chat and /wallet, the dashboard's layout). Only these are come back to. */
const HOME_RETURN_PATH = /^\/(?:chat|wallet|dashboard)(?:\/|$)/
const HOME_RETURN_MAX_CHARS = 2048

/**
 * The page a signed-out visitor was sent home from, when it is worth coming
 * back to: one of the signed-in app pages above, on this site. Anything else
 * (another site, an API route, an over-long URL) is null.
 */
export function homeReturnHref(raw: string | null | undefined): string | null {
  if (!raw || raw.length > HOME_RETURN_MAX_CHARS) return null
  const parts = appHrefParts(raw)
  if (!parts || !HOME_RETURN_PATH.test(parts.path)) return null
  return parts.path + parts.search
}

// ── The way back from home ───────────────────────────────────────────────
// The signed-in app sends a visitor who arrives signed out home (AppSpine,
// the dashboard's layout). The page they opened was their task, so the gate
// leaves this record in sessionStorage (this tab only) and a sign-in on the
// landing lands back on it instead of on Markets. It isn't a `?next=` on the
// landing URL: Next 16.2's client router caches a route under its pathname
// with the URL it was first fetched at, so every later soft navigation to /
// in that tab (the logo, a sign-out) came back wearing the stale ?next=.

export const SIGN_IN_RETURN_KEY = 'pantessa.signInReturn'
export const SIGN_IN_RETURN_TTL_MS = 30 * 60_000

/** The record a signed-out gate leaves for `here`, or null when `here` isn't
 *  a page to come back to. */
export function signInReturnRecord(here: string, now: number): string | null {
  const href = homeReturnHref(here)
  return href ? JSON.stringify({ href, at: now }) : null
}

/** The page a stored record names: fresh (under SIGN_IN_RETURN_TTL_MS) and
 *  still a page to come back to. Null for anything else. */
export function readSignInReturn(raw: string | null, now: number): string | null {
  if (!raw) return null
  let rec: unknown
  try {
    rec = JSON.parse(raw)
  } catch {
    return null
  }
  const { href, at } = (rec ?? {}) as { href?: unknown; at?: unknown }
  if (typeof href !== 'string' || typeof at !== 'number' || !Number.isFinite(at)) return null
  if (at > now || now - at > SIGN_IN_RETURN_TTL_MS) return null
  return homeReturnHref(href)
}

/**
 * Where a sign-in lands when its door names no destination of its own: the
 * brochure nav, the account menu, AuthButton, the unified door's default,
 * and every door on a page the visitor is working in (a chat, an intent
 * link, a symbol page).
 *
 *  · On the landing page there is no task to come back to. A fresh login
 *    goes to Markets, or to the app page the visitor was sent home from
 *    (`homeReturn`, the record above): they were already on their way there.
 *  · Anywhere else the sign-in stays: `here` comes back, and lib/session
 *    refreshes that page in place (sameAppHref), with no navigation.
 *
 * `here` is the path and query at the moment the visitor acts. Never read it
 * while rendering: an in-app navigation renders the new page before the
 * router writes the URL, so `window.location` at render can still name the
 * previous page. An /i sign-up landed back on that page that way (#758).
 *
 * A door with a flow of its own (a SpineLink's target, a plan checkout, the
 * mint handoff) passes that target and never asks.
 */
export function signInLandingFor(here: string, homeReturn: string | null = null): string {
  const parts = appHrefParts(here)
  if (!parts) return SIGN_IN_LANDING
  if (parts.path !== '/') return parts.path + parts.search
  return homeReturnHref(homeReturn) ?? SIGN_IN_LANDING
}

/**
 * True when two in-app hrefs name the same page: path (a trailing slash
 * doesn't count) and query, exactly. A sign-in that lands on the page the
 * visitor is already on refreshes it instead of navigating: no history
 * entry, no scroll jump, and the server parts that read the session render
 * again.
 */
export function sameAppHref(a: string, b: string): boolean {
  const pa = appHrefParts(a)
  const pb = appHrefParts(b)
  if (!pa || !pb) return false
  const norm = (p: string) => p.replace(/\/+$/, '') || '/'
  return norm(pa.path) === norm(pb.path) && pa.search === pb.search
}

/**
 * The app surfaces open to a signed-out visitor (2026-09-14, Nate: "I don't
 * think the user should have to connect wallet to view the charts and market,
 * but only on an action item 'buy $10 of APPLE'"): the markets index and every
 * symbol page. AppSpine leaves a visitor there, SpineLink links there plainly,
 * and signing out there stays put. Takes a path or an in-app href; the query
 * and hash don't count.
 *
 * The chat surface joined them on 2026-10-13 (Nate: "allow users to click
 * apps without needing to sign into the wallet"): the bare /chat — its apps
 * drawer, its empty composer, its deep links (`?tab=`, `?mcps=`, `?prompt=`)
 * — is open to look at, and a send asks for the wallet (the chat's own
 * connect gate, rule 6: connect to act). An OPEN chat (/chat/<id>) is its
 * owner's and stays behind the gate; /wallet and the dashboard too.
 */
export function isPublicAppPath(href: string): boolean {
  const path = href.split(/[?#]/)[0]
  // …and the public progress pages (/leaderboard, /analytics — 2026-10-15).
  // …and the policy pool's public ledger (/policy-pool — squad policy-pool, 2026-11-02).
  // …and the community: the feed, every room, and Telegram's Mini App entry (squad community, 2026-11-09).
  // …and Called it: the door, every account and every record (squad called-it, 2026-11-11).
  // …and the dial's paper run (/dial — 2026-12-08): it only replays rules on past prices.
  return isDialPath(path) || isMarketsPath(path) || isProgressPath(path) || isCommunityPath(path) || isTelegramEntryPath(path) || isCalledPath(path) || isFramedReadPath(path) || path === '/chat' || path === '/chat/' || path === '/policy-pool' || path === '/policy-pool/'
}

// ── Called it (squad called-it, 2026-11-11) ─────────────────────────────
// /x (the door), /x/<handle> (an account) and /x/<handle>/<SYMBOL> (a record)
// are share landings: a stranger arrives from X with no wallet and no session,
// so a link to them is always a plain link and nothing there sends a visitor
// home. Exactly `/x` and what is under it: `/x402`, `/xyz` are not it. Pure;
// pinned in scripts/called-record-pins.ts.

export const CALLED_HREF = '/x'

// /docs and /blog stand in the app frame for everyone (2026-12-10,
// components/app-frame/AppFrame): the brochure nav hides there, the DOCS and
// BLOG seats light by path, and the spine's gate never sends a reader home.
export const BLOG_HREF = '/blog'
const underPath = (pathname: string, root: string) => {
  const path = pathname.split(/[?#]/)[0]
  return path === root || path.startsWith(`${root}/`)
}
export function isDocsPath(pathname: string): boolean {
  return underPath(pathname, '/docs')
}
export function isBlogPath(pathname: string): boolean {
  return underPath(pathname, BLOG_HREF)
}
export function isFramedReadPath(pathname: string): boolean {
  return isDocsPath(pathname) || isBlogPath(pathname)
}

export function isCalledPath(pathname: string): boolean {
  const path = pathname.split(/[?#]/)[0]
  return path === CALLED_HREF || path.startsWith(`${CALLED_HREF}/`)
}

// ── The community surface (squad community, 2026-11-09) ─────────────────
// The feed (/community) and the rooms (/g, /g/<slug>, /g/new) are public to
// LOOK at, like the markets pages: reading needs no wallet, joining needs a
// proven identity (never a wallet), and an action asks at the action. The
// spine is their navigation (the COMMUNITY seat lights by this path, whatever
// frame mounts it) and the brochure nav hides (components/Navigation).
// /tg is Telegram's Mini App entry: a member arriving from a group has
// Telegram's signature and no wallet, so the spine's gate must never send
// them home. Pure; pinned in scripts/community-feed-pins.ts.

export const COMMUNITY_HREF = '/community'

/** /community (+ anything under it) and every room path: /g, /g/<slug>, /g/new. */
export function isCommunityPath(pathname: string): boolean {
  const path = pathname.split(/[?#]/)[0]
  return path === COMMUNITY_HREF || path.startsWith(`${COMMUNITY_HREF}/`) || path === '/g' || path.startsWith('/g/')
}

/** Telegram's Mini App entry (/tg, with its start parameter in the query). */
export function isTelegramEntryPath(pathname: string): boolean {
  const path = pathname.split(/[?#]/)[0]
  return path === '/tg' || path.startsWith('/tg/')
}

export type SessionStatus = 'loading' | 'authed' | 'guest'
/** wagmi's account status. */
export type WalletStatus = 'connected' | 'connecting' | 'reconnecting' | 'disconnected'

/**
 * True once nobody is here: the session cookie (/api/auth/me) answered with
 * no one, no wallet address is on hand, and no wallet is about to come back.
 *
 * "About to come back" is the hard part. At page load wagmi resets its
 * persisted connection (createConfig sets the initial state before it
 * rehydrates), then probes every connector for whoever still authorizes the
 * site: 'connecting' the whole time, with no address, for a returning wallet
 * and a stranger alike. The probe loads each connector's provider first (the
 * embedded wallet's waits on the CDP SDK's network init), and a full pass
 * measured ~9s in headless Chrome. Waiting it out for everyone left a
 * stranger looking at the app that long before the bounce, and let their
 * clicks into the shell through. So the probe is waited for only when this
 * browser connected a wallet before and hasn't disconnected it since
 * (walletRemembered) — a returning account, email and Google ones included:
 * the embedded wallet restores only once the CDP SDK loads, and those
 * accounts may have no SIWE session to go on. A wallet that still
 * authorizes the site with nothing remembered (storage cleared) lands home
 * and is connected there.
 *
 * The session covers the first beat: wagmi reads 'disconnected' until its
 * mount effect starts the probe, and the session fetch — a network
 * round-trip — can't answer before that.
 */
export function isSignedOut(s: {
  sessionStatus: SessionStatus
  sessionAddress: string | null
  walletStatus: WalletStatus
  walletAddress: string | null
  walletRemembered: boolean
}): boolean {
  if (s.sessionStatus === 'loading') return false
  if (s.sessionAddress || s.walletAddress) return false
  if (s.walletStatus === 'disconnected') return true
  return !s.walletRemembered
}

/**
 * wagmi's own storage says a wallet was connected in this browser and not
 * disconnected since. wagmi writes `recentConnectorId` on every explicit
 * connect (the door, RainbowKit, the embedded wallet's connectAsync) and
 * never clears it; a disconnect sets the injected connectors'
 * `<id>.disconnected` shim. Keys carry wagmi's 'wagmi.' prefix and values
 * are JSON; `read` is localStorage.getItem.
 */
export function walletRemembered(read: (key: string) => string | null): boolean {
  let id: unknown
  try {
    id = JSON.parse(read('wagmi.recentConnectorId') ?? 'null')
  } catch {
    return false
  }
  if (typeof id !== 'string' || !id) return false
  return read(`wagmi.${id}.disconnected`) !== 'true'
}

/**
 * What a pending sign-in does on this render: lib/session.tsx's post-connect
 * effect asks for both kinds.
 *
 *  · connectAndSignIn leaves one while RainbowKit's modal connects a wallet.
 *  · signInOnceConnected leaves one right after the embedded wallet's connect
 *    (the door's email and Google lanes), and its caller waits for the
 *    attempt to settle (`callerWaits`).
 *
 * 'wait' keeps it: the session hasn't hydrated, no wallet is connected yet,
 * or a sign-in is already running and the caller is waiting (that sign-in's
 * answer is the caller's). 'land': a session for THIS wallet exists, so
 * there's nothing to sign. One for another address doesn't count; it's stale
 * (the wallet switched), and session.tsx drops it to 'guest' a render later.
 * 'drop': connectAndSignIn's while a sign-in is already running, which never
 * starts a second one. 'sign': run SIWE for the connected wallet.
 */
export type PendingSignInStep = 'wait' | 'land' | 'sign' | 'drop'

export function pendingSignInStep(s: {
  sessionStatus: SessionStatus
  sessionAddress: string | null
  /** The connected wallet's address; null while none is connected. */
  walletAddress: string | null
  signingIn: boolean
  callerWaits: boolean
}): PendingSignInStep {
  if (s.sessionStatus === 'loading' || !s.walletAddress) return 'wait'
  if (s.sessionStatus === 'authed' && s.sessionAddress?.toLowerCase() === s.walletAddress.toLowerCase()) return 'land'
  if (s.signingIn) return s.callerWaits ? 'wait' : 'drop'
  return 'sign'
}

/**
 * May this browser read the session-keyed lists (jobs, schedules,
 * protections)? Only with a session cookie. A stranger and a
 * connected-not-signed-in wallet both answer 401 there, and a poll that
 * 401s paints the console red on every public page that mounts the spine.
 * 'loading' is not a yes: wait for the session to answer.
 */
export function sessionReadsAllowed(sessionStatus: SessionStatus): boolean {
  return sessionStatus === 'authed'
}

// ── Sent home: say why ──────────────────────────────────────────────────────
// A stranger who opens /chat?prompt=Buy%20%2450%20of%20AAPL (a shared link, a
// bookmark, a docs example) is sent to the landing page by the signed-out
// gate. The way back is remembered, but the landing said nothing: the visitor
// asked for one page and silently got another. The landing reads this and
// puts up one line with the door (components/SentHomeNotice).

export interface SentHomeNotice {
  /** What they were after, in a few words. */
  what: string
  /** The ask their link carried, when it carried one (shown in quotes). */
  ask: string | null
}

/** The notice for a remembered way back, or null when there is none. Pure. */
export function sentHomeNotice(homeReturn: string | null): SentHomeNotice | null {
  if (!homeReturn || !homeReturn.startsWith('/')) return null
  const [path, query = ''] = homeReturn.split('?')
  let ask: string | null = null
  try {
    const raw = new URLSearchParams(query).get('prompt')
    const one = raw ? raw.replace(/\s+/g, ' ').trim() : ''
    if (one) ask = one.length > 120 ? `${one.slice(0, 117)}...` : one
  } catch {
    ask = null
  }
  const what = path.startsWith('/wallet') ? 'your wallet page' : path.startsWith('/dashboard') ? 'your dashboard' : ask ? 'that ask' : 'the app'
  return { what, ask }
}

// ── The dashboard's gate (2026-11-17) ────────────────────────────────────
// Nate, pressing SETTINGS with a wallet connected but not signed in: "it just
// goes home and not to main dashboard … give the user a path to sign then to
// dashboard". The dashboard (settings: creator page, keys, billing) reads the
// SIWE session, so a connected wallet alone can't open it — but it used to be
// sent home like a stranger, with no word why. Now it stays and is asked for
// the one signature, in place; the dashboard opens when the session lands.
//
//  · 'wait' — the session or a remembered wallet is still settling (never a
//    mid-hydration guess), or an orphaned session is being ended.
//  · 'home' — nobody is here (isSignedOut): no wallet, no session.
//  · 'sign' — a wallet is connected with no session for it (never signed, or
//    the wallet switched accounts): the in-place sign-in card.
//  · 'open' — a session for the connected wallet: the dashboard.
//
// WHERE 'home' IS (2026-12-22): a visitor who opens the store's dashboard
// signed out wants to open a store, so they go to the page that says what that
// takes and signs them in (dashboardExitFor, app/start). Every other dashboard
// page still goes to the landing.
export type DashboardGate = 'wait' | 'home' | 'sign' | 'open'

export function dashboardGate(s: {
  mounted: boolean
  sessionStatus: SessionStatus
  /** The session's address as useSession() hands it: null when it isn't the connected wallet's. */
  sessionAddress: string | null
  /** useSession().needsSignIn: a wallet CONNECTED (not merely reconnecting:
   *  a signature asked of a wallet wagmi is still restoring answers "Connect
   *  a wallet first.") with no session for it. */
  needsSignIn: boolean
  signedOut: boolean
}): DashboardGate {
  if (!s.mounted || s.sessionStatus === 'loading') return 'wait'
  if (s.sessionAddress) return 'open'
  if (s.needsSignIn) return 'sign'
  return s.signedOut ? 'home' : 'wait'
}

/** Is this in-app href the store's dashboard, or a page under it? */
function isStoreDashboardHref(href: string): boolean {
  const parts = appHrefParts(href)
  return !!parts && (parts.path === STORE_DASHBOARD_PATH || parts.path.startsWith(`${STORE_DASHBOARD_PATH}/`))
}

/** Where the dashboard sends a visitor who is signed out on `here`. The
 *  store's dashboard goes to the start page; the rest go to the landing. One
 *  who just pressed Sign out (`left`) goes to the landing from anywhere: they
 *  are leaving, not opening a store. */
export function dashboardExitFor(here: string, left: boolean): string {
  return !left && isStoreDashboardHref(here) ? STORE_START_PATH : '/'
}

/** Where a sign-in on the start page lands: the store dashboard address this
 *  visitor was sent from, query and all (an email's link to one order), else
 *  the store dashboard. `homeReturn` is the record above; a page that is not
 *  the store's never wins here. */
export function storeLandingFor(homeReturn: string | null): string {
  const back = homeReturnHref(homeReturn)
  return back && isStoreDashboardHref(back) ? back : STORE_DASHBOARD_PATH
}
