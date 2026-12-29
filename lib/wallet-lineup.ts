// lib/wallet-lineup.ts — the ONE decision about which wallet lanes exist
// (doors run, 2026-09-01). Pure + dependency-free so the harness pins the
// exact lineup for both env states without importing RainbowKit:
//
//   · NEXT_PUBLIC_WC_PROJECT_ID absent  → EXACTLY the injected lanes
//     (injected, MetaMask, Coinbase-EOA, Phantom) — pinned.
//   · present → the WalletConnect v2 lanes join (WalletConnect QR + Rainbow),
//     with the site's own metadata on the pairing screen.
//
// Phantom (2026-09-16, Nate: "add phantom wallet to our onboarding") rides
// RainbowKit's phantomWallet: an INJECTED lane (`window.phantom.ethereum`,
// EIP-6963 rdns `app.phantom`) with no WalletConnect dependency, so it sits
// in the base lineup and shows in both env states. Phantom's EVM side signs
// the same way MetaMask does (eth_sendTransaction / signTypedData_v4 /
// personal_sign); what it does NOT do is add a custom network on request, so
// a Robinhood Chain (4663) build on Phantom ends at the wallet's own refusal
// (surfaced as a wallet-refused beacon) — see WALLET-MATRIX.md.
//
// Ledger (2026-11-24, Nate) rides RainbowKit's ledgerWallet: a WalletConnect
// lane that pairs with Ledger Live (desktop or phone), so it joins only when a
// WC project id is set. Someone whose Ledger sits behind MetaMask or Rabby
// already signs through those lanes; this one is for Ledger Live users.
// Signing on the device itself (blind signing, one press per step) is in
// WALLET-MATRIX.md.
//
// Why gated: WC wallets init the WC SignClient, which touches browser-only
// indexedDB during SSR (fatal under Next 16) and needs a real project id.
// The Coinbase gotchas (CLAUDE.md) are untouched: eoaOnly stays pinned in
// lib/wagmi.ts (popup-after-await breaks Smart-Wallet second signatures).

export type WalletLaneId = 'injected' | 'metaMask' | 'coinbase' | 'phantom' | 'rainbow' | 'ledger' | 'walletConnect'

/** A real WC Cloud project id — set AND not the placeholder. */
export function wcConfigured(projectId: string | null | undefined): boolean {
  return !!projectId && projectId !== 'YOUR_WALLETCONNECT_PROJECT_ID'
}

/** The wallet lineup for the RainbowKit modal, in display order. */
export function walletLineup(projectId: string | null | undefined): WalletLaneId[] {
  const base: WalletLaneId[] = ['injected', 'metaMask', 'coinbase', 'phantom']
  return wcConfigured(projectId) ? [...base, 'rainbow', 'ledger', 'walletConnect'] : base
}

/** The unified sign-in modal's wallet-lane subtitle (rule 6 — the lane lives
 *  INSIDE CreateAccountButton; this line is the only thing that changes when
 *  WC arrives, so env-absent stays byte-identical). */
export function walletLaneHint(projectId: string | null | undefined): string {
  return wcConfigured(projectId)
    ? 'MetaMask, Coinbase, Phantom, Rainbow, Ledger — or scan the QR with any mobile wallet (WalletConnect).'
    : 'MetaMask, Coinbase, Phantom, or any installed browser wallet.'
}

/** Human names for the lanes. The sign-in door shows each lane as its brand
 *  LOGO (components/wallet-marks) — a logo is read at a glance where a name
 *  has to be parsed — so these carry the accessible name behind the mark. */
export const WALLET_LANE_NAMES: Record<WalletLaneId, string> = {
  metaMask: 'MetaMask',
  coinbase: 'Coinbase Wallet',
  phantom: 'Phantom',
  rainbow: 'Rainbow',
  ledger: 'Ledger',
  walletConnect: 'WalletConnect',
  injected: 'Any browser wallet',
}

/** The lanes the sign-in door draws as a logo strip, in display order.
 *  Derived from walletLineup() so the lineup keeps ONE source: adding a lane
 *  adds its logo for free. */
export function walletLaneChips(
  projectId: string | null | undefined,
): { id: WalletLaneId; name: string }[] {
  const lanes = walletLineup(projectId)
  const branded = lanes.filter((id) => id !== 'injected')
  // WalletConnect already means "any wallet", so the injected catch-all beside
  // it is redundant. Without WC the catch-all is load-bearing — it is how
  // someone on a non-MetaMask extension knows their wallet works here.
  const withCatchAll = lanes.includes('injected') && !lanes.includes('walletConnect')
  const ids: WalletLaneId[] = withCatchAll ? [...branded, 'injected'] : branded
  return ids.map((id) => ({ id, name: WALLET_LANE_NAMES[id] }))
}

/** WC pairing-screen metadata — the site's own identity, single source. */
export const WC_APP_METADATA = {
  appName: 'Pantessa',
  appDescription:
    'Say what should happen; sign what it builds. Guarded transactions — your wallet is the only signer.',
  appUrl: 'https://www.pantessa.com',
  appIcon: 'https://www.pantessa.com/icon.png',
} as const

/** How long the door waits for Privy (the Google + email lanes) before
 *  it stops pretending the lane is coming. Its config fetch is a
 *  cross-origin call to api.cdp.coinbase.com — an ad/privacy blocker, a
 *  corporate proxy, or a Privy outage kills it silently, and the door then
 *  showed a spinner captioned "Preparing the email lane…" FOREVER with the
 *  Google button disabled and nothing saying why (squad gtm 2026-09-08,
 *  reproduced on every headless drive where that origin is blocked). */
export const EMBEDDED_INIT_PATIENCE_MS = 8000

export type EmailLaneState = {
  /** Privy reports ready (the lane can send a code). */
  initialized: boolean
  /** A code is being sent right now. */
  busy: boolean
  /** EMBEDDED_INIT_PATIENCE_MS elapsed without initialization. */
  timedOut: boolean
  /** The door lists its wallet lane under the email lane (the store wording). */
  walletBelow?: boolean
}

/** The one line under the email field — every state names what is true. The
 *  timed-out line points at the lane that DOES work instead of leaving a
 *  spinner to be read as "this site is broken". */
export function emailLaneHint(s: EmailLaneState): string {
  if (s.initialized) {
    return s.busy ? 'Sending your code…' : "We'll email you a 6-digit code — no password, no extension."
  }
  if (s.timedOut) {
    return 'The email and Google lanes can’t reach their provider right now (a blocker or a network filter, usually). ' +
      (s.walletBelow ? 'A wallet you already have still works, just below.' : 'Connect a wallet above — it works on its own.')
  }
  return 'Preparing the email lane…'
}
