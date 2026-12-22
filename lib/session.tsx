'use client'

// ─────────────────────────────────────────────────────────────────────────
//  Client-side SIWE session.
//
//  The wallet "connection" (RainbowKit/wagmi) only proves the browser has a
//  wallet selected. To trust the address server-side we run Sign-In With
//  Ethereum: fetch a nonce, have the wallet sign an EIP-4361 message, and POST
//  it to /api/auth/verify which mints an httpOnly session cookie. After that
//  the server reads the address from the cookie (lib/auth.ts) and never trusts
//  the client. This context exposes that session to the UI.
// ─────────────────────────────────────────────────────────────────────────

import { analytics } from '@/lib/analytics'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useRouter } from 'next/navigation'
import { useConnectModal } from '@rainbow-me/rainbowkit'
import { useAccount, useChainId, useConfig, useSignMessage } from 'wagmi'
import { disconnect as wagmiDisconnect, getConnections } from 'wagmi/actions'
import { createSiweMessage } from 'viem/siwe'
import { getAddress } from 'viem'
import { useYeetfulStore } from '@/lib/store'
import { EMBEDDED_CONNECTOR_ID, embeddedEnabled, embeddedSignOut } from '@/lib/embedded-wallet'
import {
  SIGN_IN_RETURN_KEY,
  isSignedOut,
  pendingSignInStep,
  readSignInReturn,
  sameAppHref,
  signInLandingFor,
  signInReturnRecord,
  storeLandingFor,
  walletRemembered,
} from '@/lib/app-entry'
import { connectAskReleased, hasStoredWalletConnection } from '@/lib/wallet-reconnect'
import {
  clearSignOutHold,
  forgetWalletKeys,
  hasSignOutHold,
  setSignOutHold,
  signOutHoldStep,
} from '@/lib/sign-out-hold'
import { HOST_WALLET_CONNECTOR_ID } from '@/lib/host-wallet'
import { SIWE_STATEMENT } from '@/lib/siwe-message'
import { reportWalletRefusal, walletErrorWords } from '@/lib/wallet-refusal'

/**
 * When this tab last signed out on purpose (the account menu, the dashboard's
 * Sign out). The signed-in app's signed-out gates read it (signedOutJustNow):
 * a visitor who signs out goes home plain, while one who arrives signed out
 * leaves the page they opened to come back to (rememberSignInReturn). Module
 * scope, so it holds across whatever the sign-out re-renders or remounts; the
 * gate's replace can land after the sign-out's own push('/') and win.
 */
let signedOutAt = 0
const SIGNED_OUT_GRACE_MS = 10_000

/** True for a beat after a deliberate sign-out in this tab. Browser only. */
export function signedOutJustNow(now = Date.now()): boolean {
  return signedOutAt > 0 && now - signedOutAt < SIGNED_OUT_GRACE_MS
}

/** The page the visitor is on right now: path and query. Browser only. */
export function currentAppHref(): string {
  return window.location.pathname + window.location.search
}

/**
 * A signed-out gate is sending this visitor home from `here`: remember it, so
 * a sign-in on the landing lands back on it (lib/app-entry signInReturnRecord;
 * pages that aren't worth coming back to leave nothing). Browser only.
 */
export function rememberSignInReturn(here: string): void {
  const rec = signInReturnRecord(here, Date.now())
  try {
    if (rec) window.sessionStorage.setItem(SIGN_IN_RETURN_KEY, rec)
  } catch {
    // storage blocked: the landing's sign-in goes on to Markets
  }
}

function forgetSignInReturn(): void {
  try {
    window.sessionStorage.removeItem(SIGN_IN_RETURN_KEY)
  } catch {
    // storage blocked: nothing was kept
  }
}

/**
 * Where a sign-in with no destination of its own lands, read now
 * (lib/app-entry signInLandingFor): the page the visitor is on, or from the
 * landing page, the app page they were sent home from, else Markets. Call it
 * when the visitor acts, never while rendering. Browser only.
 */
export function signInLandingHere(): string {
  let homeReturn: string | null = null
  try {
    homeReturn = readSignInReturn(window.sessionStorage.getItem(SIGN_IN_RETURN_KEY), Date.now())
  } catch {
    // storage blocked: no way back to offer
  }
  return signInLandingFor(currentAppHref(), homeReturn)
}

/**
 * Where a sign-in on the start page (/start) lands: the store dashboard, or
 * the exact store dashboard address the visitor was sent from (lib/app-entry
 * storeLandingFor). Call it when the visitor acts. Browser only.
 */
export function storeLandingHere(): string {
  try {
    return storeLandingFor(readSignInReturn(window.sessionStorage.getItem(SIGN_IN_RETURN_KEY), Date.now()))
  } catch {
    // storage blocked: no way back to offer
    return storeLandingFor(null)
  }
}

type Status = 'loading' | 'authed' | 'guest'

interface SessionValue {
  /** Lowercased, SIWE-verified address from the session cookie, or null. */
  address: string | null
  status: Status
  /** True while a sign-in round-trip is in flight. */
  signingIn: boolean
  /** True if a wallet is connected but no SIWE session exists yet. */
  needsSignIn: boolean
  /** Live connected wallet address (lowercased), independent of the SIWE session. */
  walletAddress: string | null
  /**
   * True when a prior SIWE session exists but the connected wallet now reports a
   * DIFFERENT address — i.e. the user switched accounts in MetaMask. Drives the
   * global re-sign banner; `signIn()` re-mints the cookie for the new account
   * without disconnecting.
   */
  switchedAccount: boolean
  /**
   * Nobody is here: no wallet connected and no session (lib/app-entry
   * isSignedOut). False while the session is loading or a stored wallet
   * connection is being restored — never a mid-hydration guess. The app
   * shell sends this visitor home.
   */
  signedOut: boolean
  error: string | null
  /** Run SIWE on the already-connected wallet; optionally land on
   *  `redirectTo` on success. Every `redirectTo` here lands the same way: the
   *  page the visitor is already on refreshes in place, another page is a
   *  navigation (lib/app-entry sameAppHref). A door with no destination of
   *  its own passes signInLandingHere(). */
  signIn: (redirectTo?: string) => Promise<void>
  /**
   * One-shot connect → sign. If a wallet is already connected, signs straight
   * away (preserving the click gesture). Otherwise opens the wallet modal and,
   * once connected AND the session has hydrated, fires the signature exactly
   * once. Never auto-signs on passive auto-reconnect (guarded by an explicit
   * intent flag). Optionally redirects on success.
   */
  connectAndSignIn: (redirectTo?: string) => void
  /**
   * Sign in once a connect the caller just made has landed: the door's email
   * and Google lanes call it after the embedded wallet connects. It opens no
   * wallet modal (the connect already happened, and the embedded wallet signs
   * without a prompt). `signIn` can't be called there, since it holds the
   * disconnected state its caller rendered with; this hands the signature to
   * the post-connect effect, which reads the wallet state the connect
   * produced. Lands on `redirectTo` whether or not the signature goes through
   * (the account connected either way, and the app shell runs on the
   * connection), then resolves.
   */
  signInOnceConnected: (redirectTo?: string) => Promise<void>
  signOut: () => Promise<void>
  refresh: () => Promise<void>
}

const SessionContext = createContext<SessionValue | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const { address: walletAddress, isConnected, status: walletStatus, connector } = useAccount()
  const chainId = useChainId()
  const { signMessageAsync } = useSignMessage()
  const config = useConfig()
  const { openConnectModal, connectModalOpen } = useConnectModal()
  const router = useRouter()

  // Where a finished sign-in goes. Another page is a navigation. The page
  // the visitor is already on is a refresh: the server parts that read the
  // session render again, and nothing else moves (no history entry, no
  // scroll jump, client state kept). A sign-in that lands also ends any way
  // back from home (rememberSignInReturn): its visitor is in.
  const land = useCallback(
    (redirectTo?: string) => {
      forgetSignInReturn()
      if (!redirectTo) return
      if (sameAppHref(redirectTo, currentAppHref())) router.refresh()
      else router.push(redirectTo)
    },
    [router],
  )

  const [address, setAddress] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [signingIn, setSigningIn] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Explicit "the user asked to sign in" intent. The post-connect sign-in
  // effect only fires when this is set — so auto-reconnect on a plain refresh
  // can NEVER trigger a signature (the bug that got the old one-click reverted).
  // `settle` marks signInOnceConnected's: its caller is waiting on the attempt.
  const pendingSignInRef = useRef<{ redirectTo?: string; settle?: () => void } | null>(null)
  // signInOnceConnected bumps this so the effect runs on a fresh render: a ref
  // write renders nothing, and when the caller's connect left the wallet
  // state as it was (already connected), nothing else would.
  const [signInRequests, setSignInRequests] = useState(0)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' })
      const data = await res.json()
      const addr = typeof data.address === 'string' ? data.address.toLowerCase() : null
      setAddress(addr)
      setStatus(addr ? 'authed' : 'guest')
    } catch {
      setAddress(null)
      setStatus('guest')
    }
  }, [])

  // Hydrate the session on mount.
  useEffect(() => {
    refresh()
  }, [refresh])

  // If the connected wallet switches to a different address than the session,
  // drop the stale session so the UI prompts a fresh sign-in.
  useEffect(() => {
    if (address && walletAddress && walletAddress.toLowerCase() !== address) {
      setStatus('guest')
    }
  }, [address, walletAddress])

  const signIn = useCallback(async (redirectTo?: string) => {
    if (!isConnected || !walletAddress) {
      setError('Connect a wallet first.')
      return
    }
    setSigningIn(true)
    setError(null)
    try {
      const nonceRes = await fetch('/api/auth/nonce', { cache: 'no-store' })
      const { nonce } = await nonceRes.json()
      if (!nonce) throw new Error('Could not get a sign-in nonce.')

      const message = createSiweMessage({
        domain: window.location.host,
        address: getAddress(walletAddress),
        statement: SIWE_STATEMENT,
        uri: window.location.origin,
        version: '1',
        chainId,
        nonce,
      })

      // Only the WALLET's refusal is a wallet refusal: our own nonce/verify
      // failures fall to the outer catch and book no row.
      let signature: `0x${string}`
      try {
        signature = await signMessageAsync({ message })
      } catch (err) {
        // A sign-in was the one signature in the app that reported NOTHING
        // when it failed: the takeover card closes with `signingIn`, and
        // `error` is rendered only by AccountSwitchBanner — so a wallet that
        // refused this message left no trace anywhere, which is exactly why
        // Phantom's dismissal (lib/siwe-message) took a live report to find.
        // A human "no" is still not a failure; the beacon drops those itself.
        reportWalletRefusal({
          wallet: walletAddress,
          artifact: 'siwe',
          ask: 'Sign in to Pantessa',
          detail: walletErrorWords(err),
          connector: connector?.id,
          chainId,
        })
        throw err
      }

      const verifyRes = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, signature }),
      })
      if (verifyRes.ok && walletAddress) analytics.signedIn(walletAddress.toLowerCase())
      if (!verifyRes.ok) {
        const body = await verifyRes.json().catch(() => ({}))
        throw new Error(body.error || 'Sign-in verification failed.')
      }
      await refresh()
      land(redirectTo)
    } catch (err) {
      // The wallet's own words, not viem's wrapper (lib/wallet-refusal).
      const msg = walletErrorWords(err)
      const declined = /rejected|denied|User rejected/i.test(msg)
      // A sign-in that didn't happen leaves no row anywhere else: a newcomer
      // who declines the signature just looks like someone who left.
      analytics.signInFailed(declined ? 'declined in the wallet' : msg)
      setError(declined ? null : msg)
    } finally {
      setSigningIn(false)
    }
  }, [isConnected, walletAddress, chainId, signMessageAsync, refresh, land, connector])

  // One-shot connect → sign (see the interface doc). Connected? sign now, in the
  // same gesture. Disconnected? record intent + open the modal; the effect below
  // signs once the wallet connects.
  const connectAndSignIn = useCallback(
    (redirectTo?: string) => {
      if (isConnected && walletAddress) {
        void signIn(redirectTo)
        return
      }
      pendingSignInRef.current = { redirectTo }
      openConnectModal?.()
    },
    [isConnected, walletAddress, signIn, openConnectModal],
  )

  // Sign in once a connect the caller made has landed (see the interface doc).
  // One pending sign-in at a time; a waiter this replaces isn't left hanging.
  const signInOnceConnected = useCallback(
    (redirectTo?: string) =>
      new Promise<void>((settle) => {
        const replaced = pendingSignInRef.current
        pendingSignInRef.current = { redirectTo, settle }
        replaced?.settle?.()
        setSignInRequests((n) => n + 1)
      }),
    [],
  )

  // Fires the pending signature: connectAndSignIn's once the modal's wallet
  // connects, signInOnceConnected's on the render it asks for. The decision
  // is lib/app-entry pendingSignInStep. Guards:
  //  • pendingSignInRef set        → never runs on passive auto-reconnect/refresh
  //  • status !== 'loading'        → wait for session hydration before deciding
  //                                   (the race that made the old version pop the
  //                                   signer on every reload)
  //  • a session for THIS wallet   → just honor the redirect, don't re-sign
  useEffect(() => {
    const intent = pendingSignInRef.current
    if (!intent) return
    const step = pendingSignInStep({
      sessionStatus: status,
      sessionAddress: address,
      walletAddress: isConnected ? (walletAddress ?? null) : null,
      signingIn,
      callerWaits: !!intent.settle,
    })
    if (step === 'wait') return
    pendingSignInRef.current = null
    const { redirectTo, settle } = intent
    if (settle) {
      // Land whether or not the signature went through, then let the caller go.
      void (step === 'sign' ? signIn() : Promise.resolve()).then(() => {
        land(redirectTo)
        settle()
      })
    } else if (step === 'land') {
      land(redirectTo)
    } else if (step === 'sign') {
      void signIn(redirectTo)
    }
  }, [status, address, isConnected, walletAddress, signingIn, signIn, land, signInRequests])

  // A pending sign-in whose wallet list was dismissed is dropped. The list
  // connectAndSignIn opened has been up and is gone, with no wallet connected
  // and nothing still connecting (lib/wallet-reconnect connectAskReleased,
  // the chat connect gate's rule): the visitor said no. Kept, the intent
  // waited for ANY later connect, so a connect-to-act press minutes later (a
  // Buy chip on a symbol page, an /i run) fired a signature nobody asked for
  // and carried the visitor off to where this sign-in was headed. A caller
  // that waits (signInOnceConnected) made its own connect, so it's not
  // this list's to drop.
  const listSeenOpen = useRef(false)
  useEffect(() => {
    const intent = pendingSignInRef.current
    if (!intent || intent.settle) {
      listSeenOpen.current = false
      return
    }
    if (connectModalOpen) {
      listSeenOpen.current = true
      return
    }
    if (!listSeenOpen.current) return
    let stored = false
    try {
      stored = hasStoredWalletConnection(window.localStorage)
    } catch {
      // storage blocked: nothing stored to wait for
    }
    const released = connectAskReleased({
      pending: true,
      hasAddress: isConnected && !!walletAddress,
      doorOpen: false,
      listOpen: false,
      walletStatus,
      storedConnection: stored,
      handshakeInFlight: false,
    })
    if (!released) return
    pendingSignInRef.current = null
    listSeenOpen.current = false
  }, [connectModalOpen, isConnected, walletAddress, walletStatus, signInRequests])

  const endSession = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } finally {
      // An embedded-wallet session lives in Privy, independent of wagmi:
      // disconnecting the connector alone leaves the browser signed in to
      // Privy, so the next "Create an account" silently resumes the old
      // account and the connector reconnects on reload. Clear it too. A
      // no-op for MetaMask and other wallets (nobody is signed in to Privy).
      if (embeddedEnabled) {
        try {
          await embeddedSignOut()
        } catch {
          // Privy not started, or already signed out: nothing to clear.
        }
      }
      // Sign-out means GONE: drop the wallet connection too, so the UI
      // returns to the exact state a brand-new visitor sees.
      //
      // Do it deterministically. The old fire-and-forget disconnect() (followed
      // by an immediate router.push) could be interrupted before wagmi finished
      // clearing its active-connection state, leaving `state.current` set. The
      // next sign-in then tripped ConnectorAlreadyConnectedError deep in wagmi's
      // connect action — which RainbowKit's modal swallows silently — so
      // reconnecting MetaMask appeared to do nothing until a full page reload
      // rebuilt wagmi from scratch. Await a full teardown of EVERY connection so
      // the next connect always starts from a clean, truly-disconnected state.
      //
      // wagmi's disconnect only forgets the wallet on OUR side, and gives the
      // wallet 100ms to revoke the site's permission before the page moves
      // on (lib/sign-out-hold says why that brought the wallet back). Ask
      // each wallet to revoke first, with time to answer, then disconnect
      // each connection on its own so one connector's refusal cannot leave
      // the next one connected.
      for (const connection of getConnections(config)) {
        // Extension wallets only: over WalletConnect the request would land on
        // the visitor's phone as a prompt. The host wallet is the host's.
        if (connection.connector.type === 'injected' && connection.connector.id !== HOST_WALLET_CONNECTOR_ID) {
          await revokeSitePermission(connection.connector)
        }
        try {
          await wagmiDisconnect(config, { connector: connection.connector })
        } catch {
          // A connector (e.g. injected MetaMask) can reject on disconnect; the
          // app session is cleared regardless, and we tore down what we could.
        }
      }
      try {
        forgetWalletKeys(
          window.localStorage,
          config.connectors.map((c) => c.id).filter((id) => id !== HOST_WALLET_CONNECTOR_ID),
        )
      } catch {
        // storage blocked: nothing was remembered there either
      }
      setAddress(null)
      setStatus('guest')
    }
  }, [config])

  // A sign-out someone asked for. The orphan effect below ends a session too,
  // but nobody chose that one: its visitor still goes home carrying the page.
  const signOut = useCallback(async () => {
    signedOutAt = Date.now()
    forgetSignInReturn()
    try {
      setSignOutHold(window.localStorage, Date.now())
    } catch {
      // storage blocked: the revoke and the disconnect still run
    }
    await endSession()
    signedOutAt = Date.now()
  }, [endSession])

  // A SIWE session without a wallet behind it is an orphan — every authed
  // surface re-gates on the wallet anyway, so the only thing it can do is
  // strand the UI in portal mode (Dashboard tab + / redirect) after a
  // disconnect. End it. wagmi reports 'connecting'/'reconnecting' during
  // page-load auto-reconnect, so this only fires once the wallet state has
  // settled on truly disconnected.
  useEffect(() => {
    if (status === 'authed' && walletStatus === 'disconnected') {
      void endSession()
    }
  }, [status, walletStatus, endSession])

  // The sign-out hold (lib/sign-out-hold): after a sign-out, a wallet that
  // reconnects on its own (a page-load reconnect, or the provider emitting
  // connect / accountsChanged) is disconnected again until the visitor opens
  // the connect list. Read on every change, never at render.
  useEffect(() => {
    const unsubscribe = config.subscribe(
      (state) => state.status,
      (next) => {
        let held = false
        try {
          held = hasSignOutHold(window.localStorage)
        } catch {
          return
        }
        const current = config.state.current
        const connector = current ? config.state.connections.get(current)?.connector : undefined
        const step = signOutHoldStep({
          held,
          next,
          connectorId: connector?.id ?? null,
          exemptConnectorIds: [HOST_WALLET_CONNECTOR_ID, EMBEDDED_CONNECTOR_ID],
        })
        if (step === 'drop' && connector) {
          // The injected connector's accountsChanged path removes its own
          // `<id>.disconnected` shim AFTER it connects, i.e. after this drop
          // wrote it: write it again once that has run.
          void wagmiDisconnect(config, { connector })
            .catch(() => {})
            .finally(() => {
              setTimeout(() => {
                try {
                  forgetWalletKeys(window.localStorage, [connector.id])
                } catch {
                  // storage blocked: nothing to write back
                }
              }, 250)
            })
        }
      },
    )
    return unsubscribe
  }, [config])
  // Opening the connect list is the visitor asking for a wallet: the hold ends.
  useEffect(() => {
    if (!connectModalOpen) return
    try {
      clearSignOutHold(window.localStorage)
    } catch {
      // storage blocked: nothing was held
    }
  }, [connectModalOpen])

  const needsSignIn = status === 'guest' && isConnected && !!walletAddress
  const sessionMatchesWallet =
    !address || !walletAddress || walletAddress.toLowerCase() === address

  // Keep the chat store in sync with the live session: load the wallet's chats
  // from the DB when signed in, clear them on sign-out / wallet mismatch.
  const effectiveAddress = sessionMatchesWallet ? address : null
  const setAuthedAddress = useYeetfulStore((s) => s.setAuthedAddress)
  const loadChats = useYeetfulStore((s) => s.loadChats)
  const adoptLocalChat = useYeetfulStore((s) => s.adoptLocalChat)
  const resetChats = useYeetfulStore((s) => s.resetChats)
  const loadShortlist = useYeetfulStore((s) => s.loadShortlist)
  useEffect(() => {
    setAuthedAddress(effectiveAddress)
    if (effectiveAddress) {
      // "Connect to act, sign in to keep": a guest thread built before this
      // sign-in (the /i run, a /chat guest ask) gets promoted into the DB
      // first, so the post-sign-in load lists it instead of ignoring it.
      // adoptLocalChat no-ops unless the current chat is local with a real
      // user message in it.
      void adoptLocalChat().finally(() => {
        void loadChats()
      })
      void loadShortlist() // pull the wallet's saved shortlist from the DB
    } else {
      resetChats()
    }
  }, [effectiveAddress, setAuthedAddress, adoptLocalChat, loadChats, resetChats, loadShortlist])

  // Did this browser connect a wallet before (and not disconnect it)? Read
  // once from wagmi's storage on mount — it decides whether isSignedOut
  // waits out wagmi's page-load connector probe (lib/app-entry).
  const [remembered, setRemembered] = useState(false)
  useEffect(() => {
    try {
      setRemembered(walletRemembered((key) => window.localStorage.getItem(key)))
    } catch {
      // storage blocked — nothing is remembered, so nothing is waited for
    }
  }, [])

  const value: SessionValue = {
    address: sessionMatchesWallet ? address : null,
    status,
    signingIn,
    needsSignIn: needsSignIn || (!!address && !sessionMatchesWallet),
    walletAddress: walletAddress ? walletAddress.toLowerCase() : null,
    switchedAccount: !!address && !sessionMatchesWallet,
    signedOut: isSignedOut({
      sessionStatus: status,
      sessionAddress: address,
      walletStatus,
      walletAddress: walletAddress ?? null,
      walletRemembered: remembered,
    }),
    error,
    signIn,
    connectAndSignIn,
    signInOnceConnected,
    signOut,
    refresh,
  }

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

/**
 * Ask the wallet to forget this site (MetaMask's MIP-2, copied by Rabby and
 * others). wagmi does the same with a 100ms timeout and the page navigates
 * right after, so the request rarely finished. A wallet that does not know
 * the method rejects or never answers; either way the timeout lets sign-out go on.
 */
async function revokeSitePermission(connector: { getProvider: () => Promise<unknown> }): Promise<void> {
  try {
    const provider = (await connector.getProvider()) as
      | { request?: (args: { method: string; params?: unknown[] }) => Promise<unknown> }
      | undefined
    if (!provider?.request) return
    await Promise.race([
      provider.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ])
  } catch {
    // not supported, or refused: the disconnect and the hold still run
  }
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error('useSession must be used within <SessionProvider>.')
  return ctx
}
