'use client'

// A pay link's one island (Pantessa Checkout, lib/checkout/link-spec, 2026-12-18).
//
// It shows who is paid and what for, and one button. The press asks the SERVER to open the link: the server reads
// the link's stored row, asks the merchant for the price when the link has none of its own, makes an ordinary order
// and answers with its pay page. This component sends nothing but the press: no amount, no wallet, no parameters.
// Nothing is paid here. The pay page is where the visitor connects, picks a way to pay and signs.

import { useState } from 'react'
import './checkout.css'

export interface PublicLink {
  id: string
  merchant: string
  title: string
  state: 'open' | 'closed' | 'paid'
  amount: string | null
  currency: string | null
  once: boolean
}

const money = (amount: string, currency: string | null) => `${currency === 'EUR' ? '€' : '$'}${amount}`
/** Only an address on this site's own pay page is followed. */
const payPath = (url: unknown): string | null => {
  if (typeof url !== 'string') return null
  try {
    const u = new URL(url, window.location.origin)
    return /^\/pay\/co_[a-z0-9]{24}$/.test(u.pathname) ? u.pathname : null
  } catch {
    return null
  }
}

export default function OpenPayLink({ link }: { link: PublicLink }) {
  const [busy, setBusy] = useState(false)
  const [state, setState] = useState(link.state)
  const [note, setNote] = useState<string | null>(null)
  const [says, setSays] = useState<string | null>(null)

  const open = async () => {
    if (busy) return
    setBusy(true)
    setNote(null)
    setSays(null)
    try {
      const res = await fetch(`/api/checkout/links/${link.id}/open`, { method: 'POST', cache: 'no-store' })
      const data = (await res.json().catch(() => ({}))) as { url?: unknown; error?: string; state?: 'closed' | 'paid'; says?: string }
      const path = res.ok ? payPath(data.url) : null
      if (path) {
        window.location.assign(path)
        return
      }
      if (data.state) setState(data.state)
      setNote(data.error ?? 'The payment could not be opened just now. Nothing was charged. Try again in a minute.')
      if (typeof data.says === 'string' && data.says) setSays(data.says)
    } catch {
      setNote('The payment could not be opened. Check your connection and try again. Nothing was charged.')
    }
    setBusy(false)
  }

  return (
    <section className="cko" data-cko-link={state} data-cko-link-priced={link.amount ? 'fixed' : 'quote'}>
      <p className="cko__to mono">Pay</p>
      <h1 className="cko__merchant cko__merchant--what">{link.merchant}</h1>
      <p className="cko__what" data-cko-what>{link.title}</p>
      {link.amount ? <p className="cko__amount" data-cko-link-amount>{money(link.amount, link.currency)}</p> : null}

      {state === 'open' ? (
        <>
          {!link.amount ? (
            <p className="cko__usdc" data-cko-link-quote>
              {link.merchant} confirms the price when you continue.
            </p>
          ) : (
            <p className="cko__usdc mono">Paid in USDC on Base</p>
          )}
          <button type="button" className="btn btn--solid cko__pay" onClick={() => void open()} disabled={busy} data-cko-link-open>
            {busy ? 'Opening the payment...' : link.amount ? 'Continue to payment' : 'Get the price and continue'}
          </button>
          <p className="cko__fine">Nothing is charged by continuing. On the next screen you see the amount and the ways to pay it from your wallet: USDC on Base, or other things you hold, converted for you. You approve the payment yourself.</p>
        </>
      ) : state === 'paid' ? (
        <>
          <p className="cko__state cko__state--done" role="status">This was paid. There is nothing more to pay on this link.</p>
          <button type="button" className="cko__link cko__back" onClick={() => void open()} disabled={busy} data-cko-link-open>
            See the payment
          </button>
        </>
      ) : (
        <p className="cko__state" role="status">{link.merchant} closed this link, so it cannot be paid. Nothing was charged. Ask them for a new one.</p>
      )}

      {note ? (
        <p className="cko__note mono" role="status" data-cko-link-note>
          {note}
        </p>
      ) : null}
      {says ? (
        <p className="cko__says" data-cko-link-says>
          {link.merchant} says: {says}
        </p>
      ) : null}
      <p className="cko__foot mono">Link {link.id}. Payments by Pantessa: the money goes straight to {link.merchant}, never through us.</p>
    </section>
  )
}
