'use client'

// "Sign-in methods" (wire D, squad app-transact 2026-11-30). One block on the
// dashboard overview: which of email, Google and Apple this account can sign
// in with, and a way to add the others, so the same wallet opens from any of
// them (on this site and in the iPhone app). Linking is CDP's
// (useLinkGoogle / useLinkApple / useLinkEmail + useVerifyEmailOTP).
//
// Only for accounts made here: the connected wallet must be the CDP embedded
// one. Someone who signs in with their own wallet gets one plain line.
//
// Mount only when cdpEnabled (the CDP hooks need CDPHooksProvider).
// The iPhone app links here: /dashboard#sign-in-methods.

import { useEffect, useRef, useState } from 'react'
import { useAccount } from 'wagmi'
import { CDP_CONNECTOR_ID } from '@coinbase/cdp-wagmi'
import {
  useCurrentUser,
  useIsInitialized,
  useLinkApple,
  useLinkEmail,
  useLinkGoogle,
  useVerifyEmailOTP,
} from '@coinbase/cdp-hooks'
import { Check, Loader2, Mail } from 'lucide-react'
import { Card } from '@/lib/dashboard-ui'
import { inAppBrowserOf, inAppEscapeCopy } from '@/lib/inapp-browser'
import { oauthAllowedIn } from '@/lib/mobile-wallet'
import { appleSignInEnabled } from '@/components/CreateAccountButton'
import './sign-in-methods.css'
import { METHOD_LABEL, linkFailureOf, linkFailureWords, methodRows, methodsOf, type MethodId } from './words'

const LINKING_KEY = 'pantessa.linkingMethod'

type Note = { kind: 'ok' | 'err'; text: string } | null

export default function SignInMethods() {
  const { connector, isConnected } = useAccount()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted || !isConnected) return null
  if (connector?.id !== CDP_CONNECTOR_ID) {
    return (
      <Card className="mt-6">
        <div id="sign-in-methods" className="scroll-mt-24" data-signin-methods="external">
          <p className="text-sm font-semibold text-white">Sign-in methods</p>
          <p className="text-xs text-[color:var(--muted-2)] mt-1">
            You sign in with your own wallet. Email, Google and Apple sign-in are for accounts made here.
          </p>
        </div>
      </Card>
    )
  }
  return <EmbeddedMethods />
}

function EmbeddedMethods() {
  const { isInitialized } = useIsInitialized()
  const { currentUser } = useCurrentUser()
  const { linkGoogle, oauthState } = useLinkGoogle()
  const { linkApple } = useLinkApple()
  const { linkEmail } = useLinkEmail()
  const { verifyEmailOTP } = useVerifyEmailOTP()

  const [busy, setBusy] = useState<MethodId | null>(null)
  const [note, setNote] = useState<Note>(null)
  const [emailStep, setEmailStep] = useState<'closed' | 'address' | 'code'>('closed')
  const [email, setEmail] = useState('')
  const [flowId, setFlowId] = useState('')
  const [otp, setOtp] = useState('')
  const fieldRef = useRef<HTMLInputElement>(null)

  const has = methodsOf(currentUser?.authenticationMethods)
  const rows = methodRows(appleSignInEnabled)

  // Back from Google or Apple: say how it went, once.
  const reported = useRef(false)
  useEffect(() => {
    if (reported.current || !isInitialized) return
    let pending: MethodId | null = null
    try {
      pending = window.sessionStorage.getItem(LINKING_KEY) as MethodId | null
    } catch {
      return
    }
    if (pending !== 'google' && pending !== 'apple') return
    if (oauthState?.status === 'pending') return
    reported.current = true
    try {
      window.sessionStorage.removeItem(LINKING_KEY)
    } catch {
      // nothing kept
    }
    if (oauthState?.status === 'error') setNote({ kind: 'err', text: linkFailureWords(linkFailureOf(oauthState), pending) })
    else if (has[pending].on) setNote({ kind: 'ok', text: `${METHOD_LABEL[pending]} added. You can sign in with it now.` })
  }, [isInitialized, oauthState, has])

  useEffect(() => {
    if (emailStep !== 'closed') fieldRef.current?.focus()
  }, [emailStep])

  async function addOAuth(method: 'google' | 'apple') {
    setNote(null)
    const browser = inAppBrowserOf(navigator.userAgent)
    if (!oauthAllowedIn(browser)) {
      const esc = inAppEscapeCopy(browser)
      setNote({ kind: 'err', text: `${METHOD_LABEL[method]} will not open inside ${esc.app}'s browser. Open this page in ${esc.browser} to add it.` })
      return
    }
    setBusy(method)
    try {
      window.sessionStorage.setItem(LINKING_KEY, method)
    } catch {
      // the result line is lost; the row still shows the truth on return
    }
    try {
      // Leaves the page for the provider and comes back here.
      await (method === 'google' ? linkGoogle() : linkApple())
    } catch (err) {
      try {
        window.sessionStorage.removeItem(LINKING_KEY)
      } catch {
        // nothing kept
      }
      setNote({ kind: 'err', text: linkFailureWords(linkFailureOf(err), method) })
      setBusy(null)
    }
  }

  async function sendEmailCode(e: React.FormEvent) {
    e.preventDefault()
    const addr = email.trim()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) {
      setNote({ kind: 'err', text: 'Enter a valid email address.' })
      return
    }
    setBusy('email')
    setNote(null)
    try {
      const r = await linkEmail(addr)
      setFlowId(r.flowId)
      setOtp('')
      setEmailStep('code')
    } catch (err) {
      setNote({ kind: 'err', text: linkFailureWords(linkFailureOf(err), 'email') })
    } finally {
      setBusy(null)
    }
  }

  async function verifyEmailCode(e: React.FormEvent) {
    e.preventDefault()
    if (otp.trim().length < 6) {
      setNote({ kind: 'err', text: 'Enter the 6-digit code from your email.' })
      return
    }
    setBusy('email')
    setNote(null)
    try {
      await verifyEmailOTP({ flowId, otp: otp.trim() })
      setEmailStep('closed')
      setNote({ kind: 'ok', text: 'Email added. You can sign in with it now.' })
    } catch (err) {
      const f = linkFailureOf(err)
      setNote({ kind: 'err', text: f === 'failed' ? 'That code did not work. Check it and try again.' : linkFailureWords(f, 'email') })
    } finally {
      setBusy(null)
    }
  }

  const loading = !isInitialized || !currentUser

  return (
    <Card className="mt-6">
      <div id="sign-in-methods" className="scroll-mt-24 signin-methods" data-signin-methods={loading ? 'loading' : 'embedded'}>
        <p className="text-sm font-semibold text-white">Sign-in methods</p>
        <p className="text-xs text-[color:var(--muted-2)] mt-1">
          Each one opens this same wallet, here and in the iPhone app. Add the ones you use.
        </p>
        {loading ? (
          <p className="mt-3 text-xs text-[color:var(--muted)] flex items-center gap-2" role="status">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> Checking your sign-in methods…
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--line)] border-y border-[var(--line)]">
            {rows.map((id) => {
              const m = has[id]
              return (
                <li key={id} className="flex items-center justify-between gap-3 py-2.5 min-h-[52px]" data-signin-method={id} data-on={m.on ? '1' : '0'}>
                  <span className="min-w-0">
                    <span className="block text-sm text-white">{METHOD_LABEL[id]}</span>
                    <span className="block text-xs text-[color:var(--muted-2)] truncate">
                      {m.on ? m.detail ?? 'On' : 'Not added'}
                    </span>
                  </span>
                  {m.on ? (
                    <span className="flex items-center gap-1 text-xs text-[color:var(--up)]">
                      <Check className="w-4 h-4" aria-hidden /> On
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="signin-methods__add"
                      disabled={busy !== null}
                      aria-busy={busy === id}
                      onClick={() => (id === 'email' ? (setNote(null), setEmailStep('address')) : void addOAuth(id))}
                    >
                      {busy === id ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : null}
                      Add {METHOD_LABEL[id]}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {emailStep === 'address' && (
          <form onSubmit={sendEmailCode} className="mt-3 flex gap-2">
            <label className="sr-only" htmlFor="sim-email">Email</label>
            <input
              ref={fieldRef}
              id="sim-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="signin-methods__input"
            />
            <button type="submit" className="signin-methods__add" disabled={busy !== null}>
              {busy === 'email' ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Mail className="w-4 h-4" aria-hidden />}
              Send code
            </button>
          </form>
        )}
        {emailStep === 'code' && (
          <form onSubmit={verifyEmailCode} className="mt-3 flex gap-2">
            <label className="sr-only" htmlFor="sim-otp">Code from your email</label>
            <input
              ref={fieldRef}
              id="sim-otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="6-digit code"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              className="signin-methods__input"
            />
            <button type="submit" className="signin-methods__add" disabled={busy !== null}>
              {busy === 'email' ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : null}
              Add email
            </button>
          </form>
        )}
        {note && (
          <p className={note.kind === 'err' ? 'mt-3 text-xs text-[color:var(--danger)]' : 'mt-3 text-xs text-[color:var(--fg)]'} role={note.kind === 'err' ? 'alert' : 'status'}>
            {note.text}
          </p>
        )}
      </div>
    </Card>
  )
}
