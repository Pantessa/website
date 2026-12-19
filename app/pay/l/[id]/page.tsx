// /pay/l/<id> — a merchant's PAY LINK (lib/checkout/link-spec, 2026-12-18).
//
// Public, handed out by the merchant. It draws the merchant's name, what is being paid for, and a fixed amount when
// the link has one. Loading it makes nothing: the order is made when the visitor presses continue (a POST), so a
// crawler or a link preview holds nothing at the merchant. Not framed, not indexed, like the pay page.
// Every state wears components/checkout/PayFrame: no app navigation, the mark and the wallet chip, one column.
import type { Metadata } from 'next'
import OpenPayLink from '@/components/checkout/OpenPayLink'
import PayFrame from '@/components/checkout/PayFrame'
import '@/components/checkout/checkout.css'
import { findLink, linkState } from '@/lib/checkout/links'
import { publicLink } from '@/lib/checkout/link-spec'
import { findMerchant } from '@/lib/checkout/pay'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Pay with USDC or what you hold · Pantessa',
  description: 'Pay a merchant through Pantessa Checkout: USDC on Base, or convert what your wallet holds.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default async function PayLinkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const link = await findLink(id).catch(() => null)
  const merchant = link ? await findMerchant(link.merchantId).catch(() => null) : null
  if (!link || !merchant) {
    return (
      <PayFrame>
        <section className="cko cko--plain" data-cko-link="unknown">
          <p className="cko__to mono">Pantessa Checkout</p>
          <h1 className="cko__merchant">There is no pay link at this address</h1>
          <p className="cko__state">The link may be mistyped or cut short. Nothing was charged. Ask whoever sent it for a new one.</p>
        </section>
      </PayFrame>
    )
  }
  const state = await linkState(link, merchant).catch(() => 'open' as const)
  return (
    <PayFrame>
      <OpenPayLink link={publicLink(link, merchant.name, state)} />
    </PayFrame>
  )
}
