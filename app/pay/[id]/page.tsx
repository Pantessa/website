// /pay/<id> — Pantessa Checkout's hosted pay page (lib/checkout, 2026-12-18).
//
// Public, reached by redirect from a merchant's site. It draws only the order's public view (the merchant's name,
// the amount, the countdown, the status): never the metadata, the payer or the payout address. Not framed: the
// site-wide framing denial stays. Not indexed. An order that does not exist has its own plain screen.
// Every state wears components/checkout/PayFrame: no app navigation, the mark and the wallet chip, one column.
import type { Metadata } from 'next'
import PayOrder from '@/components/checkout/PayOrder'
import PayFrame from '@/components/checkout/PayFrame'
import '@/components/checkout/checkout.css'
import { findLink } from '@/lib/checkout/links'
import { findMerchant, findOrder } from '@/lib/checkout/pay'
import { buyerOrder } from '@/lib/checkout/buyer-view'
import { orderDescription } from '@/lib/checkout/description'

export const dynamic = 'force-dynamic'

// The tab says who is being paid. Nothing else about the order is in the page's head: no amount, no description.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const order = await findOrder(id).catch(() => null)
  const merchant = order ? await findMerchant(order.merchantId).catch(() => null) : null
  return {
    title: merchant ? `Pay ${merchant.name} · Pantessa` : 'Pay with USDC · Pantessa',
    description: "Pay a store from your own wallet, straight to the store's own wallet. Pantessa never holds the money.",
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  }
}

export default async function PayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const order = await findOrder(id).catch(() => null)
  const merchant = order ? await findMerchant(order.merchantId).catch(() => null) : null
  if (!order || !merchant) {
    return (
      <PayFrame>
        <section className="cko cko--plain" data-cko-status="unknown">
          <p className="cko__to mono">Pantessa Checkout</p>
          <h1 className="cko__merchant">There is no order at this address</h1>
          <p className="cko__state">The link may be mistyped or cut short. Nothing was charged, and nothing can be paid from this page. Go back to the store you came from and start again: it will send you to a fresh page.</p>
        </section>
      </PayFrame>
    )
  }
  // What it is for: the order's own description, or, for an order opened from a pay link with none, the link's title.
  const link = !orderDescription(order) && order.payLinkId ? await findLink(order.payLinkId).catch(() => null) : null
  return (
    <PayFrame>
      <PayOrder order={buyerOrder(order, merchant, link && link.merchantId === merchant.id ? link.title : null)} />
    </PayFrame>
  )
}
