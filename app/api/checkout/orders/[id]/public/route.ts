// GET /api/checkout/orders/:id/public  →  what the hosted pay page draws, and nothing more: the merchant's name, the
// amount, the expiry, the status, the way back. Never the metadata, the reference, the payer or the payout address.
// Public: the order id is the unguessable part.
import { after, type NextRequest } from 'next/server'
import { clientIpFrom } from '@/lib/turn-limits'
import { connectionKey } from '@/lib/called-it/connection'
import { json } from '@/lib/crypto-pay/http'
import { findMerchant, findOrder, needsUpkeep, overPublicRate, upkeep } from '@/lib/checkout/pay'
import { publicOrder } from '@/lib/checkout/spec'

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
  return json(publicOrder(order, merchant.name), 200)
}
