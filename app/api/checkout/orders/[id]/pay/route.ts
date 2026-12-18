// POST /api/checkout/orders/:id/pay  →  pay an order with USDC on Base, through x402 (lib/checkout/pay).
//   No payment: 402 with the x402 challenge. Its payTo is the ORDER's snapshotted payout address and its amount is the
//   order's exact amount; both are read from the order's row. Nothing in the request can change either: the body is
//   not read at all.
//   With a PAYMENT-SIGNATURE header: verified, the order is taken, the payment is settled, the transfer is read from
//   the chain, the order is marked paid and the merchant's webhook is sent.
// Public: the payment signature is the proof, and no cookie or session is read.
import { after, type NextRequest } from 'next/server'
import { clientIpFrom } from '@/lib/turn-limits'
import { connectionKey } from '@/lib/called-it/connection'
import { challenge, json, paymentOf, receipt } from '@/lib/crypto-pay/http'
import { overPublicRate, payOrder, upkeep } from '@/lib/checkout/pay'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (await overPublicRate(connectionKey(clientIpFrom(req.headers)), 'pay')) return json({ status: 'refused', reason: 'Too many calls from this connection in the last hour. Nothing was charged. Try again within the hour.' }, 429)
  const payment = paymentOf(req)
  if (payment === 'bad') return json({ status: 'refused', reason: 'The PAYMENT-SIGNATURE header is not an x402 payment. Nothing was charged.' }, 400)
  const { id } = await ctx.params
  try {
    const answer = await payOrder(id, payment)
    if (answer.required) return challenge(answer.required)
    if (answer.followUp) after(() => upkeep(id))
    return json(answer.body, answer.http, receipt(answer.settle))
  } catch (err) {
    console.error(`[checkout] pay route threw for ${id}: ${err instanceof Error ? err.message.slice(0, 200) : 'unknown'}`)
    return json({ status: 'refused', reason: 'Something went wrong on our side. Do not pay again: if USDC left your wallet this page will show the order as paid, or write to hello@pantessa.com with the order id.' }, 500)
  }
}
