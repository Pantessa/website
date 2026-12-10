'use client'

// "Sign-in methods" (wire D, squad app-transact 2026-11-30). One block on the
// dashboard overview: which of email, Google, Apple and X this account can sign
// in with, and a way to add the others, so the same wallet opens from any of
// them (on this site and in the iPhone app). Linking is Privy's, through
// components/EmbeddedAuth: Google and Apple leave for the provider and come
// back here (the same call as a sign-in; Privy links because someone is
// already signed in), email is a code.
//
// Only for accounts made here: the connected wallet must be the embedded
// one. Someone who signs in with their own wallet gets one plain line.
//
// Mount only when embeddedEnabled.
// The iPhone app links here: /dashboard#sign-in-methods.

import { useEffect, useRef, useState } from 'react'
import { useAccount } from 'wagmi'
import { EMBEDDED_CONNECTOR_ID } from '@/lib/embedded-wallet'
import { useEmbeddedAuth } from '@/components/EmbeddedAuth'
import { inAppBrowserOf, inAppEscapeCopy } from '@/lib/inapp-browser'
import { oauthAllowedIn } from '@/lib/mobile-wallet'
import { appleSignInEnabled, xSignInEnabled } from '@/components/CreateAccountButton'
import { METHOD_LABEL, linkFailureOf, linkFailureWords, methodRows, methodsOf, type MethodId } from './words'
import './sign-in-methods.css'
import { MethodsPanel, type EmailStep, type MethodsNote } from './MethodsPanel'

const LINKING_KEY = 'pantessa.linkingMethod'


export default function SignInMethods() {
  const { connector, isConnected } = useAccount()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted || !isConnected) return null
  if (connector?.id !== EMBEDDED_CONNECTOR_ID) return <MethodsPanel view={{ state: 'external' }} />
  return <EmbeddedMethods />
}

function EmbeddedMethods() {
  const auth = useEmbeddedAuth()
  const isInitialized = auth.ready
  const oauthState = auth.oauth

  const [busy, setBusy] = useState<MethodId | null>(null)
  const [confirm, setConfirm] = useState<MethodId | null>(null)
  const [note, setNote] = useState<MethodsNote>(null)
  const [emailStep, setEmailStep] = useState<EmailStep>('closed')
  const [email, setEmail] = useState('')
  const [otp, setOtp] = useState('')
  const fieldRef = useRef<HTMLInputElement>(null)

  const has = methodsOf(auth.methods)
  const rows = methodRows(appleSignInEnabled, xSignInEnabled)

  // Back from Google, Apple or X: say how it went, once.
  const reported = useRef(false)
  useEffect(() => {
    if (reported.current || !isInitialized) return
    let pending: MethodId | null = null
    try {
      pending = window.sessionStorage.getItem(LINKING_KEY) as MethodId | null
    } catch {
      return
    }
    if (pending !== 'google' && pending !== 'apple' && pending !== 'x') return
    if (oauthState.status === 'loading') return
    reported.current = true
    try {
      window.sessionStorage.removeItem(LINKING_KEY)
    } catch {
      // nothing kept
    }
    if (oauthState.status === 'error') setNote({ kind: 'err', text: linkFailureWords(linkFailureOf(oauthState.error), pending) })
    else if (has[pending].on) setNote({ kind: 'ok', text: `${METHOD_LABEL[pending]} added. You can sign in with it now.` })
  }, [isInitialized, oauthState, has])

  useEffect(() => {
    if (emailStep !== 'closed') fieldRef.current?.focus()
  }, [emailStep])

  async function addOAuth(method: 'google' | 'apple' | 'x') {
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
      await auth.startOAuth(method)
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
      await auth.sendLinkEmailCode(addr)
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
      await auth.linkEmailWithCode(otp.trim())
      setEmailStep('closed')
      setNote({ kind: 'ok', text: 'Email added. You can sign in with it now.' })
    } catch (err) {
      const f = linkFailureOf(err)
      setNote({ kind: 'err', text: f === 'failed' ? 'That code did not work. Check it and try again.' : linkFailureWords(f, 'email') })
    } finally {
      setBusy(null)
    }
  }

  if (!isInitialized || !auth.methods) return <MethodsPanel view={{ state: 'loading' }} />
  return (
    <MethodsPanel
      view={{ state: 'ready', rows, has, busy, note, emailStep, email, otp, confirm }}
      on={{
        // First press asks; the link starts only on the second (onConfirm).
        onAdd: (id) => {
          setNote(null)
          setEmailStep('closed')
          setConfirm(id)
        },
        onCancel: () => setConfirm(null),
        onConfirm: (id) => {
          setConfirm(null)
          if (id === 'email') {
            setNote(null)
            setEmailStep('address')
          } else void addOAuth(id)
        },
        onEmail: setEmail,
        onOtp: setOtp,
        onSendCode: (e) => void sendEmailCode(e),
        onVerify: (e) => void verifyEmailCode(e),
        fieldRef,
      }}
    />
  )
}
