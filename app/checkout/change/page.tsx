// /checkout/change#<secret> — where the cancel link in the email about a held payout change lands
// (lib/checkout/change-spec). Public: no sign-in and no wallet, because the owner's sign-in may be the thing that was
// taken. The secret is in the link's FRAGMENT, so this server never sees it in a request for the page; ChangeView reads
// it in the browser, takes it out of the address bar and posts it to /api/checkout/merchant/change-cancel.
// Not indexed, sends no referrer.
import type { Metadata } from 'next'
import ChangeView from './ChangeView'
import './change.css'

export const metadata: Metadata = {
  title: 'Cancel a payout change · Pantessa',
  description: 'Cancel a change to a Pantessa Checkout store\'s payout address that is waiting to take effect.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default function ChangePage() {
  return <ChangeView />
}
