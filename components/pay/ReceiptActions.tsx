'use client'

// The two things a payer does on /receipt/<id> (2026-12-18): have the receipt mailed, and go on.
//
// THE EMAIL IS OPTIONAL and typed here, after the payment: nothing is asked before a wallet pays. The address goes to
// POST /api/receipt/<id>/email for this one message and is not stored (lib/crypto-pay/receipt).
//
// WHAT THE BUY BUTTON LEAVES. components/PayWithUsdc opens this page the moment a payment settles, and leaves two
// things for it in this tab's sessionStorage, under this receipt's id: the wallet's new balance (said once, to the
// tab that paid; the page itself never reads a balance out to whoever holds the link), and the way back for a payer
// who came to /pricing from somewhere (a scan that hit its limit). The way back is a path the server already
// validated (lib/pricing-return), read again here as a same-site path.

import { useEffect, useState } from 'react'
import Link from 'next/link'

export const RECEIPT_BACK_KEY = 'pantessa.receipt.back'

/** Leave the new balance and the way back for the receipt page this tab is about to open. */
export function leaveForReceipt(id: string, o: { left?: number | null; backHref?: string | null; backLabel?: string }): void {
  try {
    window.sessionStorage.setItem(RECEIPT_BACK_KEY, JSON.stringify({ id, left: o.left ?? null, href: o.backHref ?? null, label: o.backLabel ?? null }))
  } catch {
    // Storage is blocked: the receipt page offers Markets and pricing, as for anyone.
  }
}

type Left = { holds: number | null; back: { href: string; label: string } | null }

function readLeft(id: string): Left {
  try {
    const raw = window.sessionStorage.getItem(RECEIPT_BACK_KEY)
    if (!raw) return { holds: null, back: null }
    const v = JSON.parse(raw) as { id?: unknown; left?: unknown; href?: unknown; label?: unknown }
    if (v.id !== id) return { holds: null, back: null }
    const holds = typeof v.left === 'number' && Number.isInteger(v.left) && v.left >= 0 ? v.left : null
    // Same site only: one leading slash, never "//" or a scheme.
    const back = typeof v.href === 'string' && /^\/(?![/\\])/.test(v.href) ? { href: v.href, label: typeof v.label === 'string' && v.label.length <= 60 ? v.label : 'Go back' } : null
    return { holds, back }
  } catch {
    return { holds: null, back: null }
  }
}

export default function ReceiptActions({ id, mail }: { id: string; mail: boolean }) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ sent: boolean; words: string } | null>(null)
  const [{ holds, back }, setLeft] = useState<Left>({ holds: null, back: null })

  // After hydration: the server has no sessionStorage.
  useEffect(() => setLeft(readLeft(id)), [id])

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || !email.trim()) return
    setBusy(true)
    setNote(null)
    try {
      const res = await fetch(`/api/receipt/${id}/email`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: email.trim() }) })
      const data = (await res.json().catch(() => ({}))) as { status?: string; reason?: string }
      const sent = res.ok && data.status === 'sent'
      setNote({ sent, words: data.reason ?? (sent ? 'The receipt is on its way.' : 'The receipt could not be mailed just now. Try again in a moment.') })
      if (sent) setEmail('')
    } catch {
      setNote({ sent: false, words: 'The receipt could not be mailed just now. Try again in a moment.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {holds !== null ? (
        <p className="receipt__holds" data-receipt-holds={holds}>
          This wallet now holds <strong className="mono">{holds.toLocaleString('en-US')}</strong> answers.
        </p>
      ) : null}
      {mail ? (
        <form className="receipt__mail" onSubmit={send} data-receipt-mail>
          <label className="receipt__maillabel" htmlFor="receipt-email">
            Want a copy by email?
          </label>
          <div className="receipt__mailrow">
            <input id="receipt-email" className="receipt__input" type="email" inputMode="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} />
            <button type="submit" className="btn btn--ghost" disabled={busy || !email.trim()}>
              {busy ? 'Sending…' : 'Email the receipt'}
            </button>
          </div>
          <p className="receipt__mailfine">Optional. Used for this one email and not kept.</p>
          {note ? (
            <p className={`receipt__note${note.sent ? ' receipt__note--sent' : ''}`} role="status">
              {note.words}
            </p>
          ) : null}
        </form>
      ) : null}
      <div className="receipt__next">
        {back ? (
          <a className="btn btn--solid" href={back.href} data-receipt-back>
            {back.label}
          </a>
        ) : null}
        <Link className={`btn ${back ? 'btn--ghost' : 'btn--solid'}`} href="/markets">
          Open Markets
        </Link>
        <Link className="btn btn--ghost" href="/pricing">
          Back to pricing
        </Link>
      </div>
    </>
  )
}
