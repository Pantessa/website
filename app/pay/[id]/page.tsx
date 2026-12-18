// /pay/<id> — Pantessa Checkout's hosted pay page (lib/checkout, 2026-12-18).
//
// Public, reached by redirect from a merchant's site. It draws only the order's public view (the merchant's name,
// the amount, the countdown, the status): never the metadata, the payer or the payout address. Not framed: the
// site-wide framing denial stays. Not indexed. An order that does not exist has its own plain screen.
import type { Metadata } from 'next'
import PayOrder from '@/components/checkout/PayOrder'
import '@/components/checkout/checkout.css'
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
      <main>
        <section className="cko cko--plain" data-cko-status="unknown">
          <p className="cko__to mono">Pantessa Checkout</p>
          <h1 className="cko__merchant">There is no order at this address</h1>
          <p className="cko__state">The link may be mistyped or cut short. Nothing was charged. Go back to the shop you came from and start again.</p>
        </section>
      </main>
    )
  }
  return (
    <main>
      <PayOrder order={publicOrder(order, merchant.name)} />
    </main>
  )
}
