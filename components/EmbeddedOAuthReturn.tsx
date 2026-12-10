'use client'

// Completes a social (Google, later Apple) sign-in after the OAuth redirect.
//
// startOAuth() sends the browser to the provider, which redirects back to the
// app (a full page load). On return Privy redeems the code (inside
// components/EmbeddedAuth, the one place its OAuth hook is mounted) and the
// account reads signed in. At that point we still have to hand the embedded
// wallet to wagmi — exactly like the email flow's connectAsync — then, like the
// email lane, sign in and land where the door said: the provider returns to
// the page the door was opened on, so that is usually a refresh in place, and
// a door on the landing page goes on to Markets (lib/app-entry
// signInLandingFor). The sign-in is the account door's (sign in to
// keep, rule 6): the dashboard's gate needs a SIWE session, and the embedded
// wallet signs without a prompt. A connect-only door's intent
// (walletConnectOnly: /i, /chat's connect gate) stops at the connect; the
// connected embedded wallet is enough for the app shell (connect to act).
//
// Guarded by a sessionStorage intent set right before the redirect, so this only
// runs when the user actually started a social sign-in (never on a normal load).
// Mounted only when embeddedEnabled.

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useAccount, useConnect } from 'wagmi'
import { EMBEDDED_CONNECTOR_ID } from '@/lib/embedded-wallet'
import { useEmbeddedAuth } from '@/components/EmbeddedAuth'
import { ACT_RESUME_EVENT, ACT_RESUME_KEY, actResumeRecord } from '@/lib/act-gate'
import { sameAppHref } from '@/lib/app-entry'
import { currentAppHref, signInLandingHere, useSession } from '@/lib/session'

export const OAUTH_INTENT_KEY = 'yf_oauth_signin'

/** What the door leaves for the return trip. An intent written before the
 *  door carried `signIn` (a tab mid-redirect across the deploy) connects
 *  only, as it always did. `resumeAsk` is an action held on a public page
 *  (lib/use-connect-to-act): once the wallet is connected, it is left for
 *  the page this routes to (lib/act-gate). */
export type OAuthIntent = {
  redirectTo?: string
  signIn?: boolean
  resumeAsk?: string
  /** Open `redirectTo` with a full page load once everything is in place (the
   *  account connected, X seated, signed in), so the page renders with the new
   *  account from its first read. The Plot gate's "Connect X and plot" uses it:
   *  the plot page scans the handle only if the visitor is proven when it loads. */
  load?: boolean
}

export default function EmbeddedOAuthReturn() {
  const router = useRouter()
  const auth = useEmbeddedAuth()
  const isInitialized = auth.ready
  const isSignedIn = auth.authenticated
  const oauthStatus = auth.oauth.status
  const seatX = auth.seatX
  const { isConnected, connector: activeConnector } = useAccount()
  const { connectAsync, connectors } = useConnect()
  const { signInOnceConnected } = useSession()
  const handled = useRef(false)

  useEffect(() => {
    if (handled.current) return
    let intent: OAuthIntent | null = null
    try {
      const raw = sessionStorage.getItem(OAUTH_INTENT_KEY)
      if (raw) intent = JSON.parse(raw)
    } catch {
      /* private mode / blocked storage — nothing to resume */
    }
    if (!intent) return

    // The provider bounced back with an error → clear the intent, don't loop.
    if (oauthStatus === 'error') {
      handled.current = true
      try {
        sessionStorage.removeItem(OAUTH_INTENT_KEY)
      } catch {
        /* ignore */
      }
      return
    }

    // Wait for Privy to finish redeeming the provider's code.
    if (!isInitialized) return
    if (!isSignedIn) {
      // Privy is up, nobody is signed in, and this page load carries no code
      // to redeem: the visitor came back from the provider empty-handed (the
      // back button, a closed consent screen). Drop the intent, or a later
      // email sign-in in this tab would be routed as this Google one.
      let returning = false
      try {
        returning = new URLSearchParams(window.location.search).has('privy_oauth_code')
      } catch {
        /* no URL to read */
      }
      if (!returning && oauthStatus === 'initial') {
        handled.current = true
        try {
          sessionStorage.removeItem(OAUTH_INTENT_KEY)
        } catch {
          /* ignore */
        }
      }
      return
    }

    handled.current = true
    void (async () => {
      // The embedded wallet has to be the ACTIVE connection before anything
      // signs. A browser that connected MetaMask before can have it restored
      // first on this page load (isConnected alone reads true), and signing
      // in on that one would pop MetaMask's signer over a Google sign-in.
      let connected = isConnected && activeConnector?.id === EMBEDDED_CONNECTOR_ID
      try {
        if (!connected) {
          const connector = connectors.find((c) => c.id === EMBEDDED_CONNECTOR_ID)
          if (connector) {
            await connectAsync({ connector })
            connected = true
          }
        }
      } catch (err) {
        // wagmi's page-load reconnect can land the embedded wallet first, and
        // that failure means connected. Any other one still routes, unsigned.
        connected = err instanceof Error && err.name === 'ConnectorAlreadyConnectedError'
      }
      try {
        sessionStorage.removeItem(OAUTH_INTENT_KEY)
      } catch {
        /* ignore */
      }
      // The door always names where it lands (read when the visitor pressed
      // Google); an intent without one gets the same rule, read now.
      const target = intent?.redirectTo || signInLandingHere()
      // An action held on a public page rides the intent: leave it for the
      // page this routes to, which runs it on the wallet that just connected.
      // Nothing is left when the connect failed.
      if (connected && intent?.resumeAsk) {
        try {
          sessionStorage.setItem(ACT_RESUME_KEY, actResumeRecord(target, intent.resumeAsk, Date.now()))
        } catch {
          /* storage blocked — the ask is lost, never run twice */
        }
        window.dispatchEvent(new Event(ACT_RESUME_EVENT))
      }
      // An account that signed in with X also proves that handle to the site
      // (the X identity "Verify with X" seats): one trip to X, both done.
      // Before the sign-in below, which may move the page.
      await seatX()
      if (intent?.load) {
        if (connected && intent.signIn) await signInOnceConnected()
        window.location.assign(target)
        return
      }
      if (connected && intent?.signIn) await signInOnceConnected(target)
      else if (!sameAppHref(target, currentAppHref())) router.push(target)
    })()
  }, [isInitialized, isSignedIn, oauthStatus, isConnected, activeConnector, connectAsync, connectors, signInOnceConnected, router, seatX])

  return null
}
