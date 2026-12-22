// GET /api/checkout/orders/:id/public  →  what the hosted pay page draws, and nothing more: the merchant's name, the
// amount, what it is for, the expiry, the status, the way back. Never the metadata, the reference, the payer, the
// payout address or the transaction.
// Public: the order id is the unguessable part.
import { after, type NextRequest } from 'next/server'
import { clientIpFrom } from '@/lib/turn-limits'
import { connectionKey } from '@/lib/called-it/connection'
import { json } from '@/lib/crypto-pay/http'
import { findMerchant, findOrder, needsUpkeep, overPublicRate, upkeep } from '@/lib/checkout/pay'
import { buyerOrder } from '@/lib/checkout/buyer-view'
import { orderDescription } from '@/lib/checkout/description'
import { findLink } from '@/lib/checkout/links'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (await overPublicRate(connectionKey(clientIpFrom(req.headers)), 'read')) return json({ error: 'Too many calls from this connection in the last hour.' }, 429)
  const { id } = await ctx.params
  const order = await findOrder(id)
  const merchant = order ? await findMerchant(order.merchantId) : null
  if (!order || !merchant) return json({ status: 'unknown' }, 404)
  if (needsUpkeep(order)) after(() => upkeep(order.id))
  // An order opened from a pay link with no words of its own is for what the link's title says.
  const link = !orderDescription(order) && order.payLinkId ? await findLink(order.payLinkId).catch(() => null) : null
  return json(buyerOrder(order, merchant, link && link.merchantId === merchant.id ? link.title : null), 200)
}
