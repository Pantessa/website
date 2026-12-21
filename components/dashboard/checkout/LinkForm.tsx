'use client'

// Dashboard · Checkout · PAY LINKS · the form. Two fields make a link: what it is for, and the amount with its
// currency. Everything else (a return page, one payment or many, details for the store's own server, no fixed
// amount) waits under "More". The limits are said before the press, and the server says them again (link-spec).

import { useState } from 'react'
import { MAX_ORDER_CENTS, MIN_ORDER_CENTS } from '@/lib/checkout/spec'
import { field, label } from './types'

export interface LinkDraft {
  title: string
  amount: string
  currency: 'USD' | 'EUR'
  quoted: boolean
  successUrl: string
  once: boolean
  params: string
}
export const EMPTY_DRAFT: LinkDraft = { title: '', amount: '', currency: 'USD', quoted: false, successUrl: '', once: true, params: '' }

const MIN = MIN_ORDER_CENTS / 100
const MAX = (MAX_ORDER_CENTS / 100).toLocaleString('en-US')
const hint = 'mono text-[11px] leading-relaxed text-[color:var(--muted)] mt-1'

/** The amount as whole cents, or null when it is not a number with at most two decimals. */
export function centsIn(raw: string): number | null {
  const m = /^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(raw.trim())
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0') : null
}

/** The sentence a person reads when the amount cannot be paid, or null when it can. Euros are weighed about 1:1 here. */
export function amountProblem(raw: string, currency: 'USD' | 'EUR'): string | null {
  if (!raw.trim()) return 'Write the amount, like 40 or 40.50.'
  const cents = centsIn(raw)
  if (cents === null) return 'Write the amount as a number with at most two decimals, like 40 or 40.50.'
  const about = currency === 'EUR' ? ' (about the same in euros)' : ''
  if (cents < MIN_ORDER_CENTS) return `That amount is too small to pay. A payment is at least ${MIN} US dollar${about}.`
  if (cents > MAX_ORDER_CENTS) return `That amount is too large for one payment. A payment is at most ${MAX} US dollars${about}.`
  return null
}

export default function LinkForm({ draft, setDraft, busy, hasQuoteUrl, onSubmit }: { draft: LinkDraft; setDraft: (d: LinkDraft) => void; busy: boolean; hasQuoteUrl: boolean; onSubmit: () => void }) {
  const [touched, setTouched] = useState(false)
  const quoted = draft.quoted && hasQuoteUrl
  const problem = quoted ? null : amountProblem(draft.amount, draft.currency)
  const showProblem = touched && draft.amount.trim() !== '' && problem
  return (
    <form
      className="max-w-xl"
      data-checkout-link-form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        setTouched(true)
        onSubmit()
      }}
    >
      <label className={label} htmlFor="cko-link-title">What it is for</label>
      <input id="cko-link-title" className={field} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={120} placeholder="Example: Stay 12 to 15 March, 2 guests" autoComplete="off" />
      <p className={hint}>The payer reads this on the link.</p>

      {quoted ? (
        <p className="text-sm mt-4 p-3 border border-[color:var(--line)]" data-checkout-link-quoted>
          No fixed amount: your server sets the price each time the link is opened. Change this under More.
        </p>
      ) : (
        <>
          <label className={label} htmlFor="cko-link-amount">Amount</label>
          <div className="flex gap-2">
            <input
              id="cko-link-amount"
              className={field}
              value={draft.amount}
              onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
              onBlur={() => setTouched(true)}
              placeholder="40.00"
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={showProblem ? true : undefined}
              aria-describedby="cko-link-amount-hint"
            />
            <select className={field} style={{ width: 96, flex: 'none' }} value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value as 'USD' | 'EUR' })} aria-label="Currency">
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
            </select>
          </div>
          <p id="cko-link-amount-hint" className={hint} style={showProblem ? { color: 'var(--down, #ff3b47)' } : undefined} data-checkout-link-limit>
            {showProblem ? problem : `From ${MIN} to ${MAX} US dollars, or about the same in euros. The payer sends digital dollars (USDC).`}
          </p>
        </>
      )}

      <details className="mt-5 border-t border-[color:var(--line)] pt-3" data-checkout-link-more>
        <summary className="mono text-[12px] cursor-pointer select-none py-1">More</summary>

        <label className={label} htmlFor="cko-link-success">Your page after paying (optional)</label>
        <input id="cko-link-success" className={field} value={draft.successUrl} onChange={(e) => setDraft({ ...draft, successUrl: e.target.value })} placeholder="https://yoursite.com/thanks" spellCheck={false} autoComplete="off" inputMode="url" />
        <p className={hint}>Left empty, the payer sees a Pantessa page that says the payment arrived. Yours must start with https://.</p>

        <label className="flex items-start gap-2 text-sm mt-4">
          <input type="checkbox" className="mt-1" checked={draft.once} onChange={(e) => setDraft({ ...draft, once: e.target.checked })} />
          <span>
            One payment and the link is done
            <span className="block text-[12px] text-[color:var(--muted)]">{draft.once ? 'After one payment the link only shows that it is paid.' : 'Anyone with the link can pay it, again and again, until you close it.'}</span>
          </span>
        </label>

        <label className={label} htmlFor="cko-link-params">Details for your own server (optional)</label>
        <textarea id="cko-link-params" className={field} rows={2} value={draft.params} onChange={(e) => setDraft({ ...draft, params: e.target.value })} placeholder={'{"checkIn":"2027-03-12","guests":2}'} spellCheck={false} />
        <p className={hint}>Written as JSON. Kept on every order this link makes and never shown to the payer. Most stores leave it empty.</p>

        <p className={label}>No fixed amount</p>
        {hasQuoteUrl ? (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={draft.quoted} onChange={(e) => setDraft({ ...draft, quoted: e.target.checked })} data-checkout-link-quote-toggle />
            <span>
              Let my server set the price
              <span className="block text-[12px] text-[color:var(--muted)]">Each time the link is opened, Pantessa asks your quote address for the price. If your server does not answer, nobody can pay.</span>
            </span>
          </label>
        ) : (
          <p className="text-[13px] leading-relaxed text-[color:var(--muted)]" data-checkout-link-noquote>
            A link without an amount needs a quote address: a program on your own server that answers with the price each time the link is opened. This store has none, so give the link an amount. A developer can set one in your store settings.
          </p>
        )}
      </details>

      <button type="submit" className="btn btn--solid mt-5" disabled={busy} data-checkout-link-make>
        {busy ? 'Making the link…' : 'Make link'}
      </button>
    </form>
  )
}
