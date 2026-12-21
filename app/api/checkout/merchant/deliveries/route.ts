// /api/checkout/merchant/deliveries  →  what happened to the store's webhooks (2026-12-21). SESSION ONLY.
//   GET   { deliveries: the latest tries, newest first; orders: { <order id>: { deliveredAt, rounds, last } } }
//   POST  { resend: <order id> }  →  "Send again": the paid event of one of this store's paid orders, with the same
//         event id and body. Rate-limited per store. An API key is refused.
// The record holds no secret, no signature, no body and no URL path: only the host (lib/checkout/deliveries).
import type { NextRequest } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { bodyOf, json } from '@/lib/crypto-pay/http'
import { sameOrigin } from '@/lib/checkout/auth'
import { merchantOf } from '@/lib/checkout/pay'
import { NOT_ON, checkoutOn } from '@/lib/checkout/spec'
import { RESENDS_PER_STORE_HOURLY, listDeliveries, orderHooks, overSignalRate, resendPaid } from '@/lib/checkout/deliveries'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// One try is at most five seconds, a round of three at most about nineteen.
export const maxDuration = 30

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization')) return json({ error: 'Deliveries are read from your signed-in dashboard, not with an API key.' }, 403)
  const owner = await getSessionAddress()
  if (!owner) return json({ error: 'Not signed in.' }, 401)
  const merchant = await merchantOf(owner)
  if (!merchant) return json({ deliveries: [], orders: {} }, 200)
  const [deliveries, orders] = await Promise.all([listDeliveries(merchant.id, 20), orderHooks(merchant.id, 25)])
  return json({ deliveries, orders }, 200)
}

export async function POST(req: NextRequest) {
  if (req.headers.get('authorization')) return json({ error: 'Send again works from your signed-in dashboard, not with an API key.' }, 403)
  const owner = await getSessionAddress()
  if (!owner) return json({ error: 'Not signed in.' }, 401)
  if (!sameOrigin(req)) return json({ error: 'This request did not come from Pantessa.' }, 403)
  if (!checkoutOn()) return json({ error: NOT_ON }, 503)
  const merchant = await merchantOf(owner)
  if (!merchant) return json({ error: 'This wallet has no store yet.' }, 404)
  const body = await bodyOf(req)
  const orderId = typeof body?.resend === 'string' ? body.resend : ''
  if (!/^co_[a-z0-9]{24}$/.test(orderId)) return json({ error: 'Name the order to send again: { "resend": "co_..." }.' }, 400)
  if (await overSignalRate(merchant.id, 'resend')) return json({ error: `That is ${RESENDS_PER_STORE_HOURLY} sends this hour. Try again within the hour.` }, 429)
  const r = await resendPaid(merchant, orderId)
  if (!r.ok) return json({ error: r.error }, r.http)
  return json({ result: r.result }, 200)
}
