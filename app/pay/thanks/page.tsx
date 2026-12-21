// /pay/thanks?order=<id> — where a buyer lands after paying through a pay link that names no return page of its own
// (lib/checkout/link-spec thanksUrlOf; the pay page adds `?order=<id>` to every success address).
//
// It reads ONE thing: the order's public view, /api/checkout/orders/<id>/public, from the browser. That view never
// carries the metadata, the reference, the payer or the payout address, so neither can this page. Every state has its
// own honest screen: paid, still being confirmed, not paid yet, ran out of time, did not go through, not found.
// Not indexed, sends no referrer, carries no app navigation (components/Navigation returns null on /pay/).
import type { Metadata } from 'next'
import ThanksView from './ThanksView'
import './thanks.css'

export const metadata: Metadata = {
  title: 'Payment · Pantessa',
  description: 'Whether a payment made through a Pantessa pay link has arrived.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

const ORDER_ID_RE = /^co_[a-z0-9]{24}$/

export default async function ThanksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).order
  const order = typeof raw === 'string' && ORDER_ID_RE.test(raw) ? raw : null
  return <ThanksView orderId={order} />
}
