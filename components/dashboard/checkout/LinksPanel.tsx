'use client'

// Dashboard · Checkout · PAY LINKS: make a link, list the links, close or reopen one. Self-contained: it reads and
// writes /api/checkout/links itself and is handed only the merchant. Mounted by app/dashboard/checkout/page.tsx.

import { useCallback, useEffect, useState } from 'react'
import { field, heading, label, type Merchant, type PayLink } from './types'

export default function LinksPanel({ merchant: m }: { merchant: Merchant }) {
  const [links, setLinks] = useState<PayLink[]>([])
  const [draft, setDraft] = useState({ title: '', amount: '', currency: 'USD', params: '', successUrl: '', once: true })
  const [linkNote, setLinkNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const lr = await fetch('/api/checkout/links', { cache: 'no-store' }).catch(() => null)
    if (lr?.ok) setLinks(((await lr.json()) as { links: PayLink[] }).links)
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  // A pay link: what is paid for, and a fixed amount or none (then the quote address prices it each time).
  const makeLink = async () => {
    setLinkNote(null)
    let params: unknown = undefined
    if (draft.params.trim()) {
      try {
        params = JSON.parse(draft.params)
      } catch {
        setLinkNote('The details are not valid JSON. Write them like {"checkIn":"2027-03-12","checkOut":"2027-03-15","guests":2}.')
        return
      }
    }
    setBusy(true)
    try {
      const res = await fetch('/api/checkout/links', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: draft.title, successUrl: draft.successUrl, once: draft.once, params, ...(draft.amount.trim() ? { amount: draft.amount.trim(), currency: draft.currency } : {}) }) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; url?: string }
      if (!res.ok) setLinkNote(data.error ?? 'The link was not made.')
      else {
        setLinkNote(`Link made: ${data.url}`)
        setDraft((d) => ({ ...d, title: '', amount: '', params: '' }))
        await load()
      }
    } catch {
      setLinkNote('The link was not made. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  const setLinkActive = async (id: string, active: boolean) => {
    setBusy(true)
    try {
      const res = await fetch(`/api/checkout/links/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ active }) })
      setLinkNote(res.ok ? (active ? 'Link open again.' : 'Link closed: nobody can open it now. An order already made is untouched.') : 'That did not save.')
      await load()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2 className={heading}>Pay links</h2>
      <p className="text-sm text-[color:var(--muted)] max-w-xl">An address you can send to anyone. They see what it is for and the ways to pay from their wallet. Give it an amount, or leave the amount empty and your quote URL prices it each time it is opened.</p>
      <form
        className="max-w-xl"
        data-checkout-link-form
        onSubmit={(e) => {
          e.preventDefault()
          void makeLink()
        }}
      >
        <label className={label} htmlFor="cko-link-title">What it is for (the payer reads this)</label>
        <input id="cko-link-title" className={field} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={120} placeholder="Stay 12 to 15 March, 2 guests" required />
        <label className={label} htmlFor="cko-link-amount">Amount (leave empty to use your quote URL)</label>
        <div className="flex gap-2">
          <input id="cko-link-amount" className={field} value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} placeholder={m.quoteUrl ? 'priced by your quote URL' : '400.00'} inputMode="decimal" autoComplete="off" />
          <select className={field} style={{ width: 112 }} value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value })} aria-label="Currency">
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
          </select>
        </div>
        <label className={label} htmlFor="cko-link-params">Details for your server (optional JSON, never shown to the payer)</label>
        <textarea id="cko-link-params" className={field} rows={2} value={draft.params} onChange={(e) => setDraft({ ...draft, params: e.target.value })} placeholder={'{"checkIn":"2027-03-12","checkOut":"2027-03-15","guests":2}'} spellCheck={false} />
        <label className={label} htmlFor="cko-link-success">Where the payer goes after paying (https)</label>
        <input id="cko-link-success" className={field} value={draft.successUrl} onChange={(e) => setDraft({ ...draft, successUrl: e.target.value })} placeholder="https://yoursite.com/thanks" spellCheck={false} autoComplete="off" required />
        <label className="flex items-center gap-2 text-sm mt-4">
          <input type="checkbox" checked={draft.once} onChange={(e) => setDraft({ ...draft, once: e.target.checked })} />
          One payment and the link is done
        </label>
        <button type="submit" className="btn btn--solid mt-4" disabled={busy}>Make link</button>
      </form>
      {linkNote ? <p className="mono text-xs mt-3 break-all" role="status" data-checkout-link-note>{linkNote}</p> : null}
      {links.length ? (
        <div className="overflow-x-auto mt-4">
          <table className="w-full text-sm mono" data-checkout-links>
            <tbody>
              {links.map((l) => (
                <tr key={l.id} className="border-t border-[color:var(--line)]">
                  <td className="py-2 pr-3">{l.title}{l.livemode ? '' : ' (test)'}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">{l.priced === 'fixed' ? `${l.currency} ${l.amount}` : 'quoted'}{l.once ? ', once' : ''}</td>
                  <td className="py-2 pr-3 break-all"><a className="underline" href={l.url}>{l.url}</a></td>
                  <td className="py-2 whitespace-nowrap">
                    <button type="button" className="underline" disabled={busy} onClick={() => void setLinkActive(l.id, !l.active)}>{l.active ? 'Close' : 'Open again'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  )
}
