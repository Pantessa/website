'use client'

// The splash's one line for a visitor the app just sent here (lib/app-entry
// sentHomeNotice). They opened /chat, /wallet or the dashboard without a
// wallet; the signed-out gate brought them home and remembered the way back.
// This says so and offers the door. A sign-in from the landing already lands
// on the remembered page (lib/session signInLandingHere), so the button
// passes no destination of its own.
//
// It is the first thing in the home's front row (2026-12-22, app/page.tsx),
// above the Checkout front. It used to ride in the markets' lead seat, which
// the front pushed thousands of pixels down the page: a visitor sent here saw
// no reason at all.

import { useEffect, useState } from 'react'
import CreateAccountButton from '@/components/CreateAccountButton'
import { useSession } from '@/lib/session'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { SIGN_IN_RETURN_KEY, readSignInReturn, sentHomeNotice, type SentHomeNotice as Notice } from '@/lib/app-entry'

export default function SentHomeNotice() {
  const { signedOut, connectAndSignIn } = useSession()
  const [notice, setNotice] = useState<Notice | null>(null)
  useEffect(() => {
    try {
      setNotice(sentHomeNotice(readSignInReturn(window.sessionStorage.getItem(SIGN_IN_RETURN_KEY), Date.now())))
    } catch {
      // storage blocked: nothing was remembered, nothing to say
    }
  }, [])
  if (!notice || !signedOut) return null
  const dismiss = () => {
    setNotice(null)
    try {
      window.sessionStorage.removeItem(SIGN_IN_RETURN_KEY)
    } catch {
      // nothing kept
    }
  }
  const cta = 'btn btn--solid'
  return (
    <div
      role="status"
      data-sent-home
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--line)] bg-[var(--surf-1)] px-[var(--mkt-pad-l,18px)] py-2.5 text-[13px] leading-snug text-[color:var(--muted)]"
    >
      <span className="min-w-[16rem] flex-1">
        {notice.ask ? (
          <>
            <b className="text-[color:var(--fg)]">&ldquo;{notice.ask}&rdquo;</b> needs a wallet to run. Sign in and it is waiting for you; nothing
            moves until you sign.
          </>
        ) : (
          <>You need to be signed in to open {notice.what}. Sign in and you land right back there.</>
        )}
      </span>
      {embeddedEnabled ? (
        <CreateAccountButton className={cta} label="Sign in" />
      ) : (
        <button type="button" className={cta} onClick={() => connectAndSignIn()}>
          Sign in
        </button>
      )}
      <button type="button" className="underline underline-offset-2" onClick={dismiss}>
        Not now
      </button>
    </div>
  )
}
