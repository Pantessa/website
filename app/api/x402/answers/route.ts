// POST /api/x402/answers  →  buy the answer pack with USDC on Base, through x402 (lib/crypto-pay).
//   No payment: 402 with the x402 challenge (what to sign). With a PAYMENT-SIGNATURE header: the payment settles and
//   the pack's answers are added to THE WALLET THAT PAID. The person on /pricing and an agent use this same call.
// GET  /api/x402/answers  →  what is sold here and for how much. Free, no payment read.
// Answers any origin on purpose: the payment signature is the proof, and no cookie or session is read.
import { clientIpFrom, bumpAndCheckCryptoPay } from '@/lib/turn-limits'
import { isInternalRun } from '@/lib/internal-run'
import { ANSWERS_DESCRIPTION, answersHttpDiscovery } from '@/lib/crypto-pay/discovery'
import { buyAnswers, priceList } from '@/lib/crypto-pay/doors'
import { facilitatorChoice } from '@/lib/crypto-pay/facilitator'
import { challenge, json, paymentOf, receipt, resourceFor, transportFor } from '@/lib/crypto-pay/http'
import { networkOf } from '@/lib/crypto-pay/spec'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const PATH = '/api/x402/answers'

export async function GET() {
  const open = facilitatorChoice().kind !== 'none'
  return json({ open, pay: 'x402 v2, USDC by EIP-3009 authorization', network: networkOf(), method: 'POST', ...priceList().answers, description: ANSWERS_DESCRIPTION }, 200)
}

export async function POST(req: Request) {
  if (await bumpAndCheckCryptoPay(clientIpFrom(req.headers))) return json({ status: 'refused', reason: 'Too many calls from this connection in the last hour. Nothing was charged. Try again within the hour.', next: [] }, 429)
  const payment = paymentOf(req)
  if (payment === 'bad') return json({ status: 'refused', reason: 'The PAYMENT-SIGNATURE header is not an x402 payment. Nothing was charged.', next: [] }, 400)
  const answer = await buyAnswers({ payment, resource: resourceFor(PATH, ANSWERS_DESCRIPTION), internal: isInternalRun(req.headers), extensions: answersHttpDiscovery(), transport: transportFor(req, PATH) })
  if (answer.required) return challenge(answer.required)
  return json(answer.body, answer.http, receipt(answer.settle))
}
