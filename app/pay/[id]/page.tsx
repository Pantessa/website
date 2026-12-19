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
import { publicOrder } from '@/lib/checkout/spec'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Pay with USDC · Pantessa',
  description: 'Pay a merchant in USDC on Base. One signature, no gas, straight to the merchant.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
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
          <p className="cko__state">The link may be mistyped or cut short. Nothing was charged. Go back to the shop you came from and start again.</p>
        </section>
      </PayFrame>
    )
  }
  // An order opened from a pay link says what it is for: the link's own title, as its merchant wrote it.
  const link = order.payLinkId ? await findLink(order.payLinkId).catch(() => null) : null
  return (
    <PayFrame>
      <PayOrder order={publicOrder(order, merchant.name)} what={link && link.merchantId === merchant.id ? link.title : null} />
    </PayFrame>
  )
}
