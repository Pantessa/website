// POST /api/x402/scan { handle, sym }  →  one Called it scan, paid for by the calling wallet through x402 (lib/crypto-pay/doors paidScan).
//   · A record scanned in the last day comes back free, with no payment asked.
//   · Otherwise: 402 with the challenge; with a PAYMENT-SIGNATURE header the scan runs for the wallet that signed.
//     A wallet that already holds enough answers spends those and its payment is not taken.
//   · A scan that can be known not to run (limits, the day's fuse, an account that cannot be read) is refused BEFORE
//     the payment is taken. One that fails after it leaves its answers on the paying wallet, and says so.
// Built for agents: no cookie, no session, any origin. The site's own scan button is POST /api/x/scan.
import { clientIpFrom, bumpAndCheckCryptoPay } from '@/lib/turn-limits'
import { isInternalRun } from '@/lib/internal-run'
import { connectionKey } from '@/lib/called-it/connection'
import { ABOUT, SCAN_DESCRIPTION, scanHttpDiscovery } from '@/lib/crypto-pay/discovery'
import { paidScan, payOptions, priceList } from '@/lib/crypto-pay/doors'
import { facilitatorChoice } from '@/lib/crypto-pay/facilitator'
import { bodyOf, challenge, json, paymentOf, receipt, resourceFor, transportFor } from '@/lib/crypto-pay/http'
import { networkOf } from '@/lib/crypto-pay/spec'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const PATH = '/api/x402/scan'

export async function GET() {
  const open = facilitatorChoice().kind !== 'none'
  return json({ open, pay: 'x402 v2, USDC or USDT by EIP-3009 authorization', network: networkOf(), tokens: payOptions(), method: 'POST', body: { handle: 'an X handle', sym: 'a market ticker, like BTC' }, ...priceList().scan, description: SCAN_DESCRIPTION, ...ABOUT }, 200)
}

export async function POST(req: Request) {
  // The time budget runs from the start of the request: the function is killed at maxDuration.
  const startedAt = Date.now()
  if (await bumpAndCheckCryptoPay(connectionKey(clientIpFrom(req.headers)))) return json({ status: 'refused', reason: 'Too many calls from this connection in the last hour. Nothing was charged. Try again within the hour.', next: [] }, 429)
  const payment = paymentOf(req)
  if (payment === 'bad') return json({ status: 'refused', reason: 'The PAYMENT-SIGNATURE header is not an x402 payment. Nothing was charged.', next: [] }, 400)
  // A body that is not a JSON object, on a call with no payment, is read as no input: the door then says its price
  // (lib/crypto-pay/doors paidScan), which is what a catalog's probe is asking. With a payment it is refused.
  const body = (await bodyOf(req)) ?? (payment == null ? {} : null)
  if (!body) return json({ status: 'refused', reason: 'Send the handle and the market as JSON: { "handle": "...", "sym": "BTC" }.', next: [] }, 400)
  try {
    const answer = await paidScan({ handle: body.handle, sym: body.sym, startedAt, payment, resource: resourceFor(PATH, SCAN_DESCRIPTION), internal: isInternalRun(req.headers), extensions: scanHttpDiscovery(), transport: transportFor(req, PATH) })
    if (answer.required) return challenge(answer.required)
    return json(answer.body, answer.http, receipt(answer.settle))
  } catch {
    // Every money step answers for itself inside the door; this is a throw nobody expected, said without a guess.
    return json({ status: 'refused', reason: 'Something went wrong on our side. If USDC or USDT left your wallet and no answers were added, send the same payment again (nothing more is charged) or write to hello@pantessa.com.', next: [] }, 500)
  }
}
