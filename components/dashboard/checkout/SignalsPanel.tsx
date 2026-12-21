'use client'

// Dashboard · Checkout · SIGNALS: how the store learns of a payment. The webhook address in use, a test event
// (`checkout.test`, never `checkout.order.paid`) sent through the same fence and signer as a real one, the latest
// deliveries with their outcome, and "Send again" for a paid event that did not land. Mounted by
// app/dashboard/checkout/page.tsx under the settings form. Reads /api/checkout/merchant/deliveries and
// /api/checkout/merchant/webhook-test, both session only.

import { useState } from 'react'
import { heading, type Merchant } from './types'
import { PAID_EVENT, TEST_EVENT, nudgeDeliveries, outcomeWords, useDeliveries, when, type DeliveryView, type SignalResult } from './SignalsShared'

function Outcome({ r }: { r: { status: number | null; error: string | null; ms: number | null } }) {
  const w = outcomeWords(r)
  return (
    <div>
      <p className="text-sm" style={{ color: w.ok ? 'var(--done)' : 'var(--fail)' }}>{w.line}</p>
      {w.checks.length ? (
        <>
          <p className="text-xs text-[color:var(--muted)] mt-2">Two things to check:</p>
          <ol className="text-xs text-[color:var(--muted)] list-decimal pl-5 mt-1 space-y-1">
            {w.checks.map((c) => <li key={c}>{c}</li>)}
          </ol>
        </>
      ) : null}
    </div>
  )
}

const short = (r: DeliveryView) => {
  if (r.status !== null && r.status >= 200 && r.status < 300) return { ok: true, text: `${r.status}${r.ms !== null ? `, ${r.ms} ms` : ''}` }
  if (r.status !== null) return { ok: false, text: `answered ${r.status}` }
  const words: Record<string, string> = { timeout: 'no answer in 5 s', redirect: 'redirect refused', not_public: 'not a public address', bad_url: 'address not allowed', network: 'could not reach' }
  return { ok: false, text: words[r.error ?? 'network'] ?? 'could not reach' }
}

export default function SignalsPanel({ merchant: m }: { merchant: Merchant }) {
  const { deliveries, orders } = useDeliveries()
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<{ kind: 'test' | 'resend'; r: SignalResult } | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const post = async (url: string, body: unknown, kind: 'test' | 'resend', key: string) => {
    setBusy(key)
    setNote(null)
    setResult(null)
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; result?: SignalResult }
      if (!res.ok || !data.result) setNote(data.error ?? 'That did not go through. Try again in a moment.')
      else setResult({ kind, r: data.result })
    } catch {
      setNote('That did not go through. Check your connection and try again.')
    } finally {
      setBusy(null)
      nudgeDeliveries()
    }
  }

  // The newest try of each message, newest first: one line per message, not one per try.
  const latest: DeliveryView[] = []
  const tries: Record<string, number> = {}
  for (const d of deliveries ?? []) {
    tries[d.eventId] = (tries[d.eventId] ?? 0) + 1
    if (!latest.some((x) => x.eventId === d.eventId)) latest.push(d)
  }

  return (
    <section data-checkout-signals>
      <h2 className={heading}>Payment messages</h2>
      <p className="text-sm text-[color:var(--muted)] max-w-xl">A webhook is a message Pantessa sends to your server the moment an order is paid, so your site can confirm it without anyone checking. Each one is signed with your webhook secret.</p>

      <div className="max-w-xl mt-4 border border-[color:var(--line)] p-3">
        <p className="mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] mb-1">Sending to</p>
        {m.webhookUrl ? (
          <code className="text-sm break-all" data-checkout-webhook-url>{m.webhookUrl}</code>
        ) : (
          <p className="text-sm" data-checkout-webhook-url>None yet. Add a webhook address in your store settings if your site should hear of payments by itself. Without one, paid orders still show under Recent orders.</p>
        )}
        <div className="flex flex-wrap items-center gap-3 mt-3">
          <button type="button" className="btn btn--ghost" style={{ padding: '10px 18px' }} disabled={!m.webhookUrl || busy !== null} onClick={() => void post('/api/checkout/merchant/webhook-test', {}, 'test', 'test')} data-checkout-test-send>
            {busy === 'test' ? 'Sending...' : 'Send a test event'}
          </button>
          <span className="text-xs text-[color:var(--muted)] min-w-0 flex-1" style={{ flexBasis: 220 }}>Type <code>{TEST_EVENT}</code>. It names no order and moves no money, so a handler that acts on <code>{PAID_EVENT}</code> leaves it alone.</span>
        </div>
        {result ? (
          <div className="mt-3 border-t border-[color:var(--line)] pt-3" role="status" data-checkout-test-result={result.r.ok ? 'ok' : 'failed'}>
            <p className="mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] mb-1 break-all">{result.kind === 'test' ? 'Test event' : 'Sent again'}{result.r.host ? ` to ${result.r.host}` : ''}{result.r.tries > 1 ? `, ${result.r.tries} tries` : ''}</p>
            {result.r.last ? <Outcome r={result.r.last} /> : <p className="text-sm">Nothing was sent.</p>}
          </div>
        ) : null}
        {note ? <p className="text-sm mt-3" role="status" style={{ color: 'var(--fail)' }} data-checkout-signals-note>{note}</p> : null}
      </div>

      <p className="mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] mt-6 mb-2">Latest messages</p>
      {deliveries === null ? (
        <p className="text-sm text-[color:var(--muted)]">Reading...</p>
      ) : latest.length === 0 ? (
        <p className="text-sm text-[color:var(--muted)] max-w-xl" data-checkout-deliveries-empty>Nothing sent yet. {m.webhookUrl ? 'Send a test event to see one arrive.' : 'Add a webhook address, then send a test event.'}</p>
      ) : (
        <ul className="max-w-xl" data-checkout-deliveries>
          {latest.slice(0, 10).map((d) => {
            const s = short(d)
            const hook = d.orderId ? orders[d.orderId] : undefined
            const canResend = d.eventType === PAID_EVENT && !s.ok && !!d.orderId && !hook?.deliveredAt && !!m.webhookUrl
            return (
              <li key={d.id} className="border-t border-[color:var(--line)] py-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm" data-checkout-delivery={s.ok ? 'ok' : 'failed'}>
                <span className="mono text-xs text-[color:var(--muted)] whitespace-nowrap">{when(d.at)}</span>
                <span className="mono text-xs break-all">{d.eventType === TEST_EVENT ? 'Test' : d.eventType === PAID_EVENT ? `Paid order ${d.orderId ?? ''}` : d.eventType}</span>
                <span className="mono text-xs" style={{ color: s.ok ? 'var(--done)' : 'var(--fail)' }}>{s.ok ? 'delivered' : 'not delivered'}: {s.text}{tries[d.eventId] > 1 ? ` (${tries[d.eventId]} tries)` : ''}</span>
                {d.host ? <span className="mono text-xs text-[color:var(--muted)] break-all">{d.host}</span> : null}
                {canResend ? (
                  <button type="button" className="underline text-xs inline-flex items-center min-h-[44px] sm:min-h-0" disabled={busy !== null} onClick={() => void post('/api/checkout/merchant/deliveries', { resend: d.orderId }, 'resend', d.id)} data-checkout-resend>
                    {busy === d.id ? 'Sending...' : 'Send again'}
                  </button>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
      {latest.some((d) => d.eventType === PAID_EVENT) ? <p className="text-xs text-[color:var(--muted)] mt-2 max-w-xl">Send again uses the same event id and body, so a handler that remembers event ids does the work once. Pantessa also sends a paid message again by itself, a few times over the next hours, until your server answers 2xx.</p> : null}
    </section>
  )
}
