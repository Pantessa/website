// GET /api/checkout/orders/:id  →  one order, as its merchant reads it (Bearer yf_…). The source of truth when a
// webhook is lost. Another merchant's order answers 404, the same as an order that does not exist.
import { after, type NextRequest } from 'next/server'
import { SITE_URL } from '@/lib/site-url'
import { json } from '@/lib/crypto-pay/http'
import { merchantCaller } from '@/lib/checkout/auth'
import { findOrder, needsUpkeep, upkeep } from '@/lib/checkout/pay'
import { describedOrder } from '@/lib/checkout/buyer-view'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const who = await merchantCaller(req)
  if (!who.ok) return json({ error: who.error }, who.http)
  const { id } = await ctx.params
  const order = await findOrder(id)
  if (!order || order.merchantId !== who.merchant.id) return json({ error: 'No such order.' }, 404)
  if (needsUpkeep(order)) after(() => upkeep(order.id))
  return json(describedOrder(order, SITE_URL), 200)
}
