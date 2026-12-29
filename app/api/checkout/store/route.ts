// GET /api/checkout/store  →  what the store's own secret key may read about the store (Pantessa Checkout, lib/checkout).
//   Merchant side: Authorization: Bearer yf_…, checked exactly as GET /api/checkout/orders checks it. A signed-in
//   session does not open this: a cookie is never read here.
//   Answer: { name, paused, livemode, stocks: { offered, shares } } and nothing else (lib/checkout/store-view).
//     stocks.offered   this server lets a buyer pay from tokenized stocks (sold for USDC in the buyer's own wallet).
//     stocks.shares    this store receives shares as they are: it opted in AND the server offers stocks.
//     livemode         what `livemode` will be on an order made by this same call.
//   There is no POST, PATCH or DELETE: a key reads the store and can never change it.
import type { NextRequest } from 'next/server'
import { isInternalRun } from '@/lib/internal-run'
import { json } from '@/lib/crypto-pay/http'
import { merchantCaller } from '@/lib/checkout/auth'
import { checkoutChoice } from '@/lib/checkout/door'
import { stockSourcesOn } from '@/lib/checkout/spec'
import { livemodeFor, storeView } from '@/lib/checkout/store-view'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const who = await merchantCaller(req)
  if (!who.ok) return json({ error: who.error }, who.http)
  // No order can be made on a server with no way to take a payment, so there is no `livemode` to tell: the same
  // answer an order's POST gives.
  const choice = checkoutChoice()
  if (choice.kind === 'none') return json({ error: choice.reason }, 503)
  return json(storeView(who.merchant, { stocksOffered: stockSourcesOn(), livemode: livemodeFor(choice, isInternalRun(req.headers)) }), 200)
}
