// lib/checkout/buyer-view.ts — an order as each side reads it, with what was added after ./spec was written (2026-12-21).
//
// ./spec publicOrder and merchantOrder are unchanged and every field they give keeps its meaning. These add:
//   · description   what the order is for, in the shop's words (./description). Both sides.
//   · paidAt        when it was paid, for the buyer's receipt. A time names nobody.
//   · paused        the shop is not taking payments just now, so the pay page says so before a press, not after.
//   · stocks        the server's stocks switch, so the page names shares only where they can be used.
//   · restartUrl    for an order opened from a pay link that can no longer be paid: the link, to start again.
// Still never in the buyer's view: the metadata, the reference, the payer, the payout address, the transaction.
import { orderDescription, descriptionFrom } from './description'
import { merchantOrder, publicOrder, stockSourcesOn, type OrderRow } from './spec'

export function buyerOrder(o: OrderRow, merchant: { name: string; paused?: boolean }, linkTitle: string | null = null, now: number = Date.now()) {
  const base = publicOrder(o, merchant.name, now)
  const open = base.status === 'open' || base.status === 'funding'
  const over = base.status === 'expired' || base.status === 'failed'
  return {
    ...base,
    // The order's own words first; an order opened from a pay link falls back to the link's title.
    description: orderDescription(o) ?? descriptionFrom(linkTitle),
    paidAt: base.status === 'paid' && o.paidAt ? o.paidAt.toISOString() : null,
    paused: open && !!merchant.paused,
    stocks: stockSourcesOn(),
    restartUrl: over && o.payLinkId && /^[a-z0-9_]+$/i.test(o.payLinkId) ? `/pay/l/${o.payLinkId}` : null,
  }
}

/** The order as its merchant reads it: ./spec merchantOrder and the description. */
export function describedOrder(o: OrderRow, origin: string, now: number = Date.now()) {
  return { ...merchantOrder(o, origin, now), description: orderDescription(o) }
}
