'use client'

// Buying on /pricing: one hook, used by the plan cards and by the scan offer
// (squad scan-gtm, lane pricing, 2026-12-01).
//
// A purchase is POST /api/billing/checkout, then Stripe's own page. The way
// back (`back`, a path the SERVER already validated and handed down as a prop)
// rides with it: the server builds Stripe's success and cancel addresses from
// it, so a paid visitor lands where they were and a cancelled one lands on
// /pricing still knowing the way. A 401 opens the unified sign-in door, which
// returns here to resume the same purchase with the same way back; a 503 (no
// Stripe key on this deployment) is said inline.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSession } from '@/lib/session'
import CreateAccountButton from '@/components/CreateAccountButton'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { LISTED_PLANS, type BillingInterval, type PlanId } from '@/lib/plans'
import { CHECKOUT_PARAM, pricingHref, resumeHref } from '@/lib/pricing-return'

export type Purchase = { kind: 'plan'; plan: PlanId; interval: BillingInterval } | { kind: 'pack' }
const keyOf = (p: Purchase) => (p.kind === 'pack' ? 'pack' : p.plan)

// A PURCHASE RESUMES ONLY AFTER A PRESS HERE (review, lane abuse). The address
// that resumes one (/pricing?checkout=plus&interval=year) is a plain link that
// anybody can write and send. So a press on a buy button leaves a mark in this
// tab's sessionStorage (it survives the sign-in round trip, the full-page
// OAuth bounce too), and the resume goes ahead only when the mark names the
// same purchase. Without it the address is cleaned and nothing opens.
const PRESSED_KEY = 'pantessa.pricing.pressed'
const markOf = (p: Purchase) => (p.kind === 'pack' ? 'pack' : `${p.plan}:${p.interval}`)
function markPressed(p: Purchase): void {
  try {
    window.sessionStorage.setItem(PRESSED_KEY, markOf(p))
  } catch {
    // Storage is blocked: the visitor presses the button once more after signing in.
  }
}

export function useCheckout(back: string | null, opts: { resume?: boolean } = {}) {
  const { address: sessionAddress, connectAndSignIn } = useSession()
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const signedIn = !!sessionAddress

  const checkout = async (p: Purchase) => {
    setBusy(keyOf(p))
    setNote(null)
    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(p.kind === 'pack' ? { pack: true } : { plan: p.plan, interval: p.interval }), ...(back ? { back } : {}) }),
      })
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
      if (res.status === 401) {
        // No account yet: the unified sign-in door, returning here to resume
        // this exact purchase, with the way back still on it.
        markPressed(p)
        connectAndSignIn(resumeHref(p, back))
        return
      }
      if (!res.ok || !data.url) {
        setNote(data.error ?? 'Checkout did not open. You were not charged. Try again in a minute.')
        return
      }
      window.location.href = data.url
    } catch {
      setNote('Checkout did not open. You were not charged. Check your connection and try again.')
    } finally {
      setBusy(null)
    }
  }

  // Resume after the sign-in door returns. The purchase rides in the address so
  // it survives connect, sign and redirect (the full-page OAuth bounce too). It
  // is taken out of the address before the purchase starts, so a refresh can
  // never fire it twice, and with the history API rather than a router
  // navigation: the router would remember /pricing under the address it was
  // first fetched at. Only the one island that asks for it resumes.
  const resumedRef = useRef(false)
  useEffect(() => {
    if (!opts.resume || resumedRef.current || !signedIn) return
    const q = new URLSearchParams(window.location.search)
    const wanted = q.get(CHECKOUT_PARAM)
    if (!wanted) return
    let purchase: Purchase | null = null
    if (wanted === 'pack') purchase = { kind: 'pack' }
    else {
      const plan = LISTED_PLANS.find((x) => x.id === wanted && x.priceUsd > 0)
      if (plan) purchase = { kind: 'plan', plan: plan.id, interval: q.get('interval') === 'year' ? 'year' : 'month' }
    }
    resumedRef.current = true
    window.history.replaceState(null, '', pricingHref(back))
    let pressed: string | null = null
    try {
      pressed = window.sessionStorage.getItem(PRESSED_KEY)
      window.sessionStorage.removeItem(PRESSED_KEY)
    } catch {
      pressed = null
    }
    if (!purchase) return
    if (pressed !== markOf(purchase)) return
    void checkout(purchase)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn])

  /** A buy button. Signed out, with the embedded wallet on, it IS the sign-in door, aimed back at this purchase. */
  const buyButton = (p: Purchase, label: ReactNode, solid: boolean) =>
    !signedIn && embeddedEnabled ? (
      // The wrapper sees the press before the door opens, and leaves the mark the resume asks for.
      <span className="pricing__ctawrap" onClickCapture={() => markPressed(p)}>
        <CreateAccountButton className={`btn ${solid ? 'btn--solid' : 'btn--ghost'} pricing__cta`} label={label} redirectTo={resumeHref(p, back)} />
      </span>
    ) : (
      <button className={`btn ${solid ? 'btn--solid' : 'btn--ghost'} pricing__cta`} disabled={busy !== null} onClick={() => void checkout(p)}>
        {busy === keyOf(p) ? 'Opening checkout…' : label}
      </button>
    )

  return { busy, note, signedIn, checkout, buyButton }
}
