// /api/checkout/merchant/webhook-test  →  send a signed TEST event to the store's saved webhook address (2026-12-21).
// SESSION ONLY (the SIWE cookie, from Pantessa's own page). An API key is refused: a test is the owner's press.
//   POST  {}  →  { result: { ok, eventId, eventType: 'checkout.test', host, last: { status, error, ms }, tries } }
// The event type is `checkout.test`, never `checkout.order.paid`. It goes through the same fence and signer as a real
// event (lib/checkout/webhook deliverWithOutcome), and is recorded like one (lib/checkout/deliveries).
import type { NextRequest } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { json } from '@/lib/crypto-pay/http'
import { sameOrigin } from '@/lib/checkout/auth'
import { merchantOf } from '@/lib/checkout/pay'
import { NOT_ON, checkoutOn } from '@/lib/checkout/spec'
import { TESTS_PER_STORE_HOURLY, overSignalRate, sendTest } from '@/lib/checkout/deliveries'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// One try is at most five seconds, a round of three at most about nineteen.
export const maxDuration = 30

export async function POST(req: NextRequest) {
  if (req.headers.get('authorization')) return json({ error: 'A test event is sent from your signed-in dashboard, not with an API key.' }, 403)
  const owner = await getSessionAddress()
  if (!owner) return json({ error: 'Not signed in.' }, 401)
  if (!sameOrigin(req)) return json({ error: 'This request did not come from Pantessa.' }, 403)
  if (!checkoutOn()) return json({ error: NOT_ON }, 503)
  const merchant = await merchantOf(owner)
  if (!merchant) return json({ error: 'This wallet has no store yet.' }, 404)
  if (!merchant.webhookUrl) return json({ error: 'Add a webhook address first, then send a test.' }, 409)
  if (await overSignalRate(merchant.id, 'test')) return json({ error: `That is ${TESTS_PER_STORE_HOURLY} tests this hour. Try again within the hour.` }, 429)
  const result = await sendTest(merchant)
  if (!result) return json({ error: 'Add a webhook address first, then send a test.' }, 409)
  return json({ result }, 200)
}
