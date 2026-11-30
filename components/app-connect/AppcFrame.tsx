'use client'

// The frame both iPhone-app pages share (squad ios-connect, 2026-11-30): the
// mark, one card, and the account gate. The site's own nav is off on /app/*
// (components/Navigation): /app/connect shows inside iOS's sign-in sheet,
// where a way to wander off is a way to get lost.
//
// The gate follows the sign-in contract (CLAUDE.md rule 6): the unified door
// (CreateAccountButton), with NO redirectTo, so a finished sign-in refreshes
// this page in place and its query (challenge, state, name) is still there.

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { Logo } from '@/components/Logo'
import CreateAccountButton from '@/components/CreateAccountButton'
import { cdpEnabled } from '@/lib/cdp-embedded'
import { currentAppHref, useSession } from '@/lib/session'
import { shortAddress } from '@/lib/progress'
import './app-connect.css'

/** The one sentence that says what the phone can do. Same words on both pages. */
export const READ_ONLY_PROMISE = 'The iPhone app can read your link stats. It cannot trade or move money.'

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
export function AppcSignIn({ account, why }: { account: Extract<AppcAccount, { phase: 'out' | 'sign' }>; why: string }) {
  const { signIn, signingIn, connectAndSignIn, error } = useSession()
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
      ) : cdpEnabled ? (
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
