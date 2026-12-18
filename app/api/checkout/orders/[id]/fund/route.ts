// POST /api/checkout/orders/:id/fund  →  pay with anything you hold (lib/checkout/fund-server, step 3).
//   Body: { payer, select?, start?, stockNoticeSeen? }. `payer` is the connected wallet, `select` the ids of the
//   holdings ticked. The SERVER reads what that wallet holds and what it is worth, and composes the plan and its
//   sentences from the order's own row: no amount, price or address is taken from the request.
//   With `start: true` and a plan that covers the order, the order moves to `funding` (its hold is extended once) and
//   the answer carries the sentence the chat runs as one job: the conversions, then "pay order co_...".
// Public, like the pay door: the order id is the unguessable part. It marks nothing paid and names no payee.
import { type NextRequest } from 'next/server'
import { clientIpFrom } from '@/lib/turn-limits'
import { connectionKey } from '@/lib/called-it/connection'
import { json } from '@/lib/crypto-pay/http'
import { findOrder, overPublicRate } from '@/lib/checkout/pay'
import { fundOrder } from '@/lib/checkout/fund-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const order = await findOrder(id)
  if (!order) return json({ status: 'unknown' }, 404)
  if (await overPublicRate(connectionKey(clientIpFrom(req.headers)), 'fund', order.id)) return json({ status: 'refused', reason: 'Too many plans were asked for in the last hour. Nothing was charged. You can still pay with USDC on Base.' }, 429)
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return json({ status: 'refused', reason: 'Send a JSON body with the wallet address.' }, 400)
  try {
    const answer = await fundOrder(order, raw)
    return json(answer.body, answer.http)
  } catch (err) {
    console.error(`[checkout] fund route threw for ${id}: ${err instanceof Error ? err.message.slice(0, 200) : 'unknown'}`)
    return json({ status: 'refused', reason: 'Something went wrong on our side. Nothing was charged and nothing was sold.' }, 500)
  }
}
