'use client'

// The thank-you page's one island (app/pay/thanks/page.tsx). Reads the order's public view and nothing else, and
// keeps reading while the payment is still on its way, so a buyer who lands a moment early sees it arrive.

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Logo } from '@/components/Logo'
import OwnStoreLine from '@/components/checkout/OwnStoreLine'

interface PublicOrder {
  id: string
  merchant: string
  status: 'open' | 'funding' | 'processing' | 'paid' | 'expired' | 'failed'
  amountUsdc: string
  displayAmount: string
  displayCurrency: string
  chain: string | null
  converted?: boolean
}
type Seen = { kind: 'loading' } | { kind: 'none' } | { kind: 'unreachable' } | { kind: 'order'; order: PublicOrder }

const POLL_MS = 4000
const POLL_FOR_MS = 10 * 60 * 1000
const STILL_MOVING = new Set(['open', 'funding', 'processing'])

function money(amount: string, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(Number(amount))
  } catch {
    return `${amount} ${currency}`
  }
}

function Frame({ state, children }: { state: string; children: React.ReactNode }) {
  return (
    <div className="ckt">
      <header className="ckt__top">
        <Link href="/" className="ckt__home" aria-label="Pantessa home">
          <Logo size={16} />
        </Link>
      </header>
      <main className="ckt__col" data-cko-thanks={state}>
        {children}
      </main>
    </div>
  )
}

export default function ThanksView({ orderId }: { orderId: string | null }) {
  const [seen, setSeen] = useState<Seen>(orderId ? { kind: 'loading' } : { kind: 'none' })
  const started = useRef(Date.now())

  const read = useCallback(async (): Promise<Seen> => {
    if (!orderId) return { kind: 'none' }
    try {
      const res = await fetch(`/api/checkout/orders/${orderId}/public`, { cache: 'no-store' })
      if (res.status === 404) return { kind: 'none' }
      if (!res.ok) return { kind: 'unreachable' }
      const o = (await res.json()) as PublicOrder
      return o && typeof o.status === 'string' && typeof o.merchant === 'string' ? { kind: 'order', order: o } : { kind: 'unreachable' }
    } catch {
      return { kind: 'unreachable' }
    }
  }, [orderId])

  useEffect(() => {
    if (!orderId) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      const next = await read()
      if (!alive) return
      // A failed read never hides an order already shown.
      setSeen((prev) => (next.kind === 'unreachable' && prev.kind === 'order' ? prev : next))
      const moving = next.kind === 'unreachable' || (next.kind === 'order' && STILL_MOVING.has(next.order.status))
      if (moving && Date.now() - started.current < POLL_FOR_MS) timer = setTimeout(tick, POLL_MS)
    }
    void tick()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [orderId, read])

  if (seen.kind === 'loading') {
    return (
      <Frame state="loading">
        <p className="ckt__label mono">Payment</p>
        <h1 className="ckt__title">Checking your payment…</h1>
      </Frame>
    )
  }
  if (seen.kind === 'none') {
    return (
      <Frame state="unknown">
        <p className="ckt__label mono">Payment</p>
        <h1 className="ckt__title">We cannot find this payment</h1>
        <p className="ckt__box">The address may be cut short or mistyped. If you paid, your wallet keeps the record of it. Contact the store you paid and tell them what you see there.</p>
      </Frame>
    )
  }
  if (seen.kind === 'unreachable') {
    return (
      <Frame state="unreachable">
        <p className="ckt__label mono">Payment</p>
        <h1 className="ckt__title">We could not check this payment just now</h1>
        <p className="ckt__box">This says nothing about the payment itself. Try again in a minute.</p>
        <button type="button" className="btn btn--ghost ckt__btn" onClick={() => location.reload()}>
          Try again
        </button>
      </Frame>
    )
  }

  const o = seen.order
  const amount = money(o.displayAmount, o.displayCurrency)
  const usdc = `${o.amountUsdc} USDC${o.chain ? ` on ${o.chain}` : ''}`
  const ref = (
    <p className="ckt__ref mono">
      Order {o.id}
    </p>
  )

  if (o.status === 'paid') {
    return (
      <Frame state="paid">
        <p className="ckt__label mono">Paid to</p>
        <h1 className="ckt__title">{o.merchant}</h1>
        <p className="ckt__amount mono">{amount}</p>
        <p className="ckt__sub mono">Sent as {usdc}</p>
        <p className="ckt__box ckt__box--done">Paid. {o.merchant} has your payment.</p>
        <p className="ckt__fine">The money went from your wallet straight to {o.merchant}. Pantessa never held it. Keep the order number below if you need to ask {o.merchant} about it. A store picks its own name: Pantessa does not check who a store is.</p>
        {ref}
        <p className="ckt__fine">You can close this page.</p>
        {/* Paid, and only then: one line for the reader, last on the page. */}
        <OwnStoreLine className="ckt__own" />
      </Frame>
    )
  }
  if (o.status === 'processing') {
    return (
      <Frame state="processing">
        <p className="ckt__label mono">Paying</p>
        <h1 className="ckt__title">{o.merchant}</h1>
        <p className="ckt__amount mono">{amount}</p>
        <p className="ckt__box">Your payment was sent and is being confirmed. This page updates by itself.</p>
        {ref}
      </Frame>
    )
  }
  if (o.status === 'open' || o.status === 'funding') {
    return (
      <Frame state={o.status}>
        <p className="ckt__label mono">Not paid yet</p>
        <h1 className="ckt__title">{o.merchant}</h1>
        <p className="ckt__amount mono">{amount}</p>
        <p className="ckt__box">
          {o.status === 'funding'
            ? 'Your coins are being turned into digital dollars to pay this. The payment itself has not been sent yet. Go back to the payment to finish it.'
            : 'This payment is still waiting. Nothing has been sent to the store yet.'}
        </p>
        <a className="btn btn--solid ckt__btn" href={`/pay/${o.id}`}>
          Go to the payment
        </a>
        {ref}
      </Frame>
    )
  }
  if (o.status === 'expired') {
    return (
      <Frame state="expired">
        <p className="ckt__label mono">Not paid</p>
        <h1 className="ckt__title">{o.merchant}</h1>
        <p className="ckt__box">This payment ran out of time before it was sent, so nothing was paid to {o.merchant}.{o.converted ? ' If you turned coins into digital dollars for it, those dollars are still in your wallet.' : ''}</p>
        <p className="ckt__fine">To pay, open the link {o.merchant} sent you again.</p>
        {ref}
      </Frame>
    )
  }
  return (
    <Frame state="failed">
      <p className="ckt__label mono">Not paid</p>
      <h1 className="ckt__title">{o.merchant}</h1>
      <p className="ckt__box">This payment did not go through. If your wallet shows money leaving for it, contact {o.merchant} with the order number below.</p>
      {ref}
    </Frame>
  )
}
