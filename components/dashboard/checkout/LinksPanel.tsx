'use client'

// Dashboard · Checkout · PAY LINKS: make a link, see it large with its QR code, list the links, close or reopen one.
// Self-contained: it reads and writes /api/checkout/links itself and is handed only the merchant. Mounted by
// app/dashboard/checkout/page.tsx. The parts: LinkForm (two fields, the rest under More), LinkMade, LinkList.

import { useCallback, useEffect, useState } from 'react'
import LinkForm, { EMPTY_DRAFT, amountProblem, type LinkDraft } from './LinkForm'
import LinkList from './LinkList'
import LinkMade from './LinkMade'
import { heading, type Merchant, type PayLink } from './types'

export default function LinksPanel({ merchant: m }: { merchant: Merchant }) {
  const [links, setLinks] = useState<PayLink[]>([])
  const [loaded, setLoaded] = useState(false)
  const [draft, setDraft] = useState<LinkDraft>(EMPTY_DRAFT)
  const [made, setMade] = useState<PayLink | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const hasQuoteUrl = !!m.quoteUrl

  const load = useCallback(async () => {
    const lr = await fetch('/api/checkout/links', { cache: 'no-store' }).catch(() => null)
    if (lr?.ok) setLinks(((await lr.json()) as { links: PayLink[] }).links)
    setLoaded(true)
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const makeLink = async () => {
    setNote(null)
    if (draft.title.trim().length < 2) return setNote('Say what the link is for, in a few words. The buyer reads it.')
    const quoted = draft.quoted && hasQuoteUrl
    if (!quoted) {
      const problem = amountProblem(draft.amount, draft.currency)
      if (problem) return setNote(problem)
    }
    let params: unknown = undefined
    if (draft.params.trim()) {
      try {
        params = JSON.parse(draft.params)
      } catch {
        return setNote('The details for your server are not valid JSON. Write them like {"checkIn":"2027-03-12","guests":2}, or leave them empty.')
      }
    }
    setBusy(true)
    try {
      const body = {
        title: draft.title,
        once: draft.once,
        params,
        // Empty: the server makes it Pantessa's thank-you page.
        ...(draft.successUrl.trim() ? { successUrl: draft.successUrl.trim() } : {}),
        ...(quoted ? {} : { amount: draft.amount.trim().replace(',', '.'), currency: draft.currency }),
      }
      const res = await fetch('/api/checkout/links', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const data = (await res.json().catch(() => ({}))) as PayLink & { error?: string }
      if (!res.ok) setNote(data.error ?? 'The link was not made. Try again.')
      else {
        setMade(data)
        setDraft(EMPTY_DRAFT)
        // Listed at once, so the page never says "No links yet" under a link it has just made.
        setLinks((prev) => (prev.some((l) => l.id === data.id) ? prev : [data, ...prev]))
        await load()
        // The page's checklist ("First pay link") reads its counts from the server: tell it to read again.
        window.dispatchEvent(new Event('pantessa:checkout-links'))
      }
    } catch {
      setNote('The link was not made. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const setLinkActive = async (id: string, active: boolean) => {
    setBusy(true)
    try {
      const res = await fetch(`/api/checkout/links/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ active }) })
      setNote(res.ok ? (active ? 'The link is open again.' : 'Link closed: nobody can open it now. A payment already started is not touched.') : 'That did not save. Try again.')
      await load()
      if (res.ok) window.dispatchEvent(new Event('pantessa:checkout-links'))
    } catch {
      setNote('That did not save. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section data-checkout-links-panel>
      <h2 className={heading}>Pay links</h2>
      <p className="text-sm text-[color:var(--muted)] max-w-xl">
        A link you can send to anyone, by message, email or a QR code. They open it, see what it is for, and pay from their own wallet. You need no website and no code.
      </p>
      {made ? (
        <LinkMade
          link={made}
          onAnother={() => {
            setMade(null)
            setNote(null)
          }}
        />
      ) : (
        <LinkForm draft={draft} setDraft={setDraft} busy={busy} hasQuoteUrl={hasQuoteUrl} onSubmit={() => void makeLink()} />
      )}
      {note ? (
        <p className="text-sm mt-3 max-w-xl" role="status" data-checkout-link-note>
          {note}
        </p>
      ) : null}
      <LinkList links={links} loaded={loaded} busy={busy} onActive={(id, active) => void setLinkActive(id, active)} />
    </section>
  )
}
