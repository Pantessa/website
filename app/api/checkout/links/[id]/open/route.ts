// POST /api/checkout/links/<id>/open  →  a visitor pressed continue on a pay link (lib/checkout/links). Public.
//
// NOTHING in the request is read but the link's id in the path (and the connection, for the meter): the amount is the link's
// own or the merchant's signed quote, the payee is the merchant's stored address, and the order is an ordinary one.
// Answer: { url } (the pay page of the order). A POST and never a GET, so a crawler or a link preview makes no order.
//
// When no order is made the answer says why in a buyer's words, with a `reason` the page can act on and the `next`
// step (lib/checkout/link-open openRefusal). Those are words only: the status and every check are the link's own.
import type { NextRequest } from 'next/server'
import { connectionKey } from '@/lib/called-it/connection'
import { clientIpFrom } from '@/lib/turn-limits'
import { json } from '@/lib/crypto-pay/http'
import { describeOrder } from '@/lib/checkout/description'
import { openRefusal } from '@/lib/checkout/link-open'
import { findLink, openLink } from '@/lib/checkout/links'
import { findMerchant, overPublicRate } from '@/lib/checkout/pay'
import { NOT_ON, checkoutOn } from '@/lib/checkout/spec'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const BUSY = 'This link was opened too many times in the last hour. Nothing was charged. Try again within the hour.'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!checkoutOn()) return json({ error: NOT_ON, reason: 'off', next: 'Try again later.' }, 503)
  const link = await findLink((await params).id).catch(() => null)
  const merchant = link ? await findMerchant(link.merchantId).catch(() => null) : null
  if (!link || !merchant) return json({ error: 'There is no pay link at this address.', reason: 'missing', next: 'Ask whoever sent this link for a new one.' }, 404)
  // A connection's own meter first. The link's shared meter is asked only when the merchant would be called or an
  // order made, so other people's presses cannot keep a payer from the order the link already has.
  if (await overPublicRate(connectionKey(clientIpFrom(req.headers)), 'link')) return json({ error: BUSY, reason: 'busy', next: 'Wait a few minutes and press again.' }, 429)
  const opened = await openLink(link, merchant, () => overPublicRate(null, 'link', link.id))
  if (!opened.ok) {
    if (opened.log) console.warn('[checkout] pay link not opened', link.id, opened.log)
    const told = openRefusal(opened, merchant.name)
    return json({ error: told.error, reason: told.reason, next: told.next, ...(opened.state ? { state: opened.state } : {}), ...(opened.says ? { says: opened.says } : {}) }, opened.http)
  }
  // What the order is for: the shop's signed quote's own words, else the link's title. Words only, written once,
  // and never a reason to fail the opening (lib/checkout/description).
  await describeOrder(opened.orderId, opened.description ?? link.title)
  return json({ url: opened.url, reused: opened.reused }, 200)
}
