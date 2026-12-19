// POST /api/checkout/orders/:id/stock  →  pay an order with the shares themselves (lib/checkout/stock-direct, 2026-12-19).
// Only for a merchant who opted in to receive Robinhood Chain stock tokens, on a server where stocks are offered.
//   { payer, select, stockNoticeSeen: true }  →  the server reads what the wallet holds and each share's price, prices
//       the order in the shares picked, writes those amounts on the order, and answers with what the wallet is asked
//       to send. The address the shares go to is the ORDER's snapshotted payout address, read from its row: nothing in
//       the request can name one, and no amount or price is taken from the request.
//   { txHash }  →  the page says which transaction it sent. The receipt is read from the chain, and the order is marked
//       paid only when that one transaction holds every quoted transfer, exactly, to the order's payee.
// Public, like the pay door: the order id is the unguessable part, and the chain is the proof.
import { after, type NextRequest } from 'next/server'
import { clientIpFrom } from '@/lib/turn-limits'
import { connectionKey } from '@/lib/called-it/connection'
import { json } from '@/lib/crypto-pay/http'
import { findMerchant, findOrder, overPublicRate, upkeep } from '@/lib/checkout/pay'
import { claimDirect, quoteDirect } from '@/lib/checkout/stock-direct-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const order = await findOrder(id)
  if (!order) return json({ status: 'unknown' }, 404)
  if (await overPublicRate(connectionKey(clientIpFrom(req.headers)), 'fund', order.id)) return json({ status: 'refused', reason: 'Too many calls for this order in the last hour. Nothing was sent. If you already sent shares, this page still shows the order as paid once they arrive.' }, 429)
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return json({ status: 'refused', reason: 'Send a JSON body.' }, 400)
  try {
    const answer = raw.txHash !== undefined ? await claimDirect(order, raw.txHash) : await quoteDirect(order, await findMerchant(order.merchantId), raw)
    if (answer.paid) after(() => upkeep(id))
    return json(answer.body, answer.http)
  } catch (err) {
    console.error(`[checkout] stock route threw for ${id}: ${err instanceof Error ? err.message.slice(0, 200) : 'unknown'}`)
    return json({ status: 'refused', reason: 'Something went wrong on our side. Do not send again: if shares left your wallet this page will show the order as paid, or write to hello@pantessa.com with the order id.' }, 500)
  }
}
