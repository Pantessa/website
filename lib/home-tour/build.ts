// THE TOUR · BUILD (lane SIDES-B; Pantessa Checkout since squad simplify, 2026-12-18). Rules: lib/home-tour/types.ts.
//
// Where each claim is implemented (checked 2026-12-18):
//   • "one order call with your secret key" — app/api/checkout/orders POST, lib/checkout/auth merchantCaller
//     (`Authorization: Bearer yf_…`, the one key on /dashboard/keys).
//   • "the buyer pays in USDC from whatever they hold" — lib/checkout/funding (sell or bridge into USDC on Base in
//     the buyer's own wallet, then one payment); components/checkout/WaysToPay.
//   • "the money goes straight to you" — lib/checkout/spec THE ONE RULE: the payee is the merchant's payout
//     address, snapshotted on the order; no request names it.
//   • "a signed webhook" — lib/checkout/webhook buildDelivery (`checkout.order.paid`, x-pantessa-signature).
// The venue and address counts are NOT typed here: the panel's foot links
// them to /docs/venues from the snapshot and drops the line when they are null.
import type { TourSideMeta } from './types'

export const meta: TourSideMeta = {
  id: 'build',
  label: 'Build',
  claim: 'Take a payment from anything your buyer holds.',
  line: 'One order call, a hosted pay page, a signed webhook.',
  body: 'Your server makes an order with your secret API key and sends the buyer to the pay page. They pay in USDC on Base, from USDC or from other things they hold, converted in their own wallet first. The money goes straight to your address, and a signed webhook tells your server it is paid.',
  facts: ['Pantessa never holds the money', 'No request can name where the money goes', 'The buyer approves the payment in their own wallet'],
  doors: [
    { label: 'Take a payment', href: '/docs/checkout', kind: 'primary' },
    { label: 'Set up Checkout', href: '/dashboard/checkout', kind: 'quiet' },
    { label: 'Embed the chat', href: '/docs/embed', kind: 'quiet' },
  ],
  asks: [],
}
