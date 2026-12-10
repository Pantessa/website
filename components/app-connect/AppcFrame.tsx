'use client'

// The frame both iPhone-app pages share (squad ios-connect, 2026-11-30): the
// mark, one card, and the account gate. The site's own nav is off on /app/*
// (components/Navigation): /app/connect shows inside iOS's sign-in sheet,
// where a way to wander off is a way to get lost.
//
// The gate follows the sign-in contract (CLAUDE.md rule 6): the unified door
// (CreateAccountButton), with NO redirectTo, so a finished sign-in refreshes
// this page in place and its query (challenge, state, name) is still there.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Loader2, Mail } from 'lucide-react'
import { Logo } from '@/components/Logo'
import CreateAccountButton, { CreateAccountModal, appleSignInEnabled } from '@/components/CreateAccountButton'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { currentAppHref, useSession } from '@/lib/session'
import { shortAddress } from '@/lib/progress'
import type { DoorStart } from './wire'
import './app-connect.css'

/** The one sentence that says what the phone can do. Same words on both pages. */
// Since 2026-12-07 a phone may also post in a market's open chat (/api/app/chat): the one thing it writes.
export const READ_ONLY_PROMISE = 'The iPhone app can read your link stats and post in market chats as you. It cannot trade or move money.'

export function AppcFrame({ wide = false, homeLink = false, children }: { wide?: boolean; homeLink?: boolean; children: ReactNode }) {
  return (
    <main className={`appc${wide ? ' appc--wide' : ''}`}>
      <header className="appc-head">
        {homeLink ? (
          <Link href="/" className="appc-brand" aria-label="Pantessa home">
            <Logo size={26} />
          </Link>
        ) : (
          <span className="appc-brand">
            <Logo size={26} />
          </span>
        )}
        <span className="sk-label">iPhone app</span>
      </header>
      {children}
    </main>
  )
}

export function AppcBusy({ children }: { children: ReactNode }) {
  return (
    <p className="appc-busy" role="status">
      <Loader2 className="appc-spin" width={16} height={16} aria-hidden />
      {children}
    </p>
  )
}

export type AppcAccount =
  | { phase: 'loading' }
  | { phase: 'out' }
  /** A wallet is connected but has not signed in on this site yet. */
  | { phase: 'sign'; wallet: string }
  | { phase: 'in'; address: string }

/** Who is here, settled. Never a guess during hydration. */
export function useAppcAccount(): AppcAccount {
  const { address, status, needsSignIn, walletAddress } = useSession()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted || status === 'loading') return { phase: 'loading' }
  if (status === 'authed' && address) return { phase: 'in', address }
  if (needsSignIn && walletAddress) return { phase: 'sign', wallet: walletAddress }
  return { phase: 'out' }
}

/**
 * The signed-out half of both pages: the unified door, staying on this page.
 * `why` says what signing in is for, in one sentence.
 */
export function AppcSignIn({
  account,
  why,
  lanes = false,
  autoStart = null,
}: {
  account: Extract<AppcAccount, { phase: 'out' | 'sign' }>
  why: string
  /** /app/connect: the lanes on the page itself (Apple, Google, email, then
   *  a quiet wallet line), each opening the unified door already on it. */
  lanes?: boolean
  /** The page's `start=` (wire A): open the door on that lane once. */
  autoStart?: DoorStart | null
}) {
  const { signIn, signingIn, connectAndSignIn, error } = useSession()
  const [door, setDoor] = useState<DoorStart | 'wallet' | null>(null)
  const autoRan = useRef(false)
  useEffect(() => {
    if (!lanes || !embeddedEnabled || !autoStart || autoRan.current || account.phase !== 'out') return
    autoRan.current = true
    setDoor(autoStart)
  }, [lanes, autoStart, account.phase])
  return (
    <div className="appc-stack" data-appc-state={account.phase === 'sign' ? 'needs-sign-in' : 'signed-out'}>
      <p className="appc-text">{why}</p>
      {account.phase === 'sign' ? (
        <>
          <p className="appc-text appc-text--quiet">
            <span className="sk-num appc-strong">{shortAddress(account.wallet)}</span> is connected here. Sign in once to
            show it is yours. It costs nothing and moves no money.
          </p>
          <button
            type="button"
            className="sk-btn sk-btn--block appc-btn"
            disabled={signingIn}
            // This page, read on press (lib/app-entry signInLandingFor): the query stays.
            onClick={() => void signIn(currentAppHref())}
          >
            {signingIn ? <Loader2 className="appc-spin" width={16} height={16} aria-hidden /> : null}
            {signingIn ? 'Waiting for your wallet…' : 'Sign in'}
          </button>
          {error && <p className="appc-alert" role="alert">{error}</p>}
        </>
      ) : embeddedEnabled && lanes ? (
        <>
          <div className="appc-lanes" data-appc-lanes="">
            {appleSignInEnabled && (
              <button type="button" className="appc-lane" onClick={() => setDoor('apple')} data-appc-lane="apple">
                <AppleMark /> Continue with Apple
              </button>
            )}
            <button type="button" className="appc-lane" onClick={() => setDoor('google')} data-appc-lane="google">
              <GoogleMark /> Continue with Google
            </button>
            <button type="button" className="appc-lane" onClick={() => setDoor('email')} data-appc-lane="email">
              <Mail width={18} height={18} aria-hidden /> Continue with email
            </button>
          </div>
          <button type="button" className="appc-quietlane" onClick={() => setDoor('wallet')} data-appc-lane="wallet">
            Connect a wallet instead
          </button>
          {door && (
            <CreateAccountModal layout="app" start={door} onClose={() => setDoor(null)} />
          )}
        </>
      ) : embeddedEnabled ? (
        <>
          <CreateAccountButton className="sk-btn sk-btn--block appc-btn" label="Sign in to Pantessa" />
          <p className="appc-text appc-text--quiet">New here? An email address is enough to make an account.</p>
        </>
      ) : (
        <button type="button" className="sk-btn sk-btn--block appc-btn" onClick={() => connectAndSignIn(currentAppHref())}>
          Sign in to Pantessa
        </button>
      )}
    </div>
  )
}

/** Apple's mark for the page's Apple row: one path, the text colour. */
function AppleMark() {
  return (
    <svg width={18} height={18} viewBox="3 2.5 18 19.5" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M16.37 12.73c-.02-2.2 1.8-3.26 1.88-3.31-1.02-1.5-2.62-1.7-3.19-1.72-1.36-.14-2.65.8-3.34.8-.69 0-1.75-.78-2.88-.76-1.48.02-2.85.86-3.61 2.19-1.54 2.67-.39 6.62 1.11 8.79.73 1.06 1.6 2.25 2.75 2.2 1.1-.04 1.52-.71 2.85-.71 1.33 0 1.71.71 2.88.69 1.19-.02 1.94-1.08 2.66-2.14.84-1.23 1.19-2.42 1.21-2.48-.03-.01-2.32-.89-2.34-3.53ZM14.18 6.27c.61-.74 1.02-1.76.91-2.78-.88.04-1.94.59-2.57 1.32-.56.65-1.06 1.69-.93 2.69.98.08 1.98-.5 2.59-1.23Z"
      />
    </svg>
  )
}

/** Google's four-colour G, as the door draws it. */
function GoogleMark() {
  return (
    <svg width={18} height={18} viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z" />
      <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z" />
    </svg>
  )
}
