// POST /api/intent-links/:slug/ways  →  the ways a wallet can pay for a link's buy (lib/link-pay/server, 2026-12-18).
//   Body: { payer, select?, start?, stockNoticeSeen? }. `payer` is the connected wallet, `select` the ids of the
//   holdings picked. The SERVER reads what the link buys (its stored ask), what that wallet holds and what it is
//   worth, and composes the plan and its sentences: no amount, price, token or address is taken from the request.
//   With `start: true` and a plan that covers the buy, the answer carries the sentence the link's runtime runs as one
//   job: the conversions into USDC on Base in the wallet's own hands, then the buy.
// Public, like the link itself. It moves nothing and writes nothing. A link that is not a dollar buy on Base, or
// that sends value to somebody else, answers `available: false` and the landing runs the usual way.
import { type NextRequest } from 'next/server'
import { clientIpFrom } from '@/lib/turn-limits'
import { connectionKey } from '@/lib/called-it/connection'
import { json } from '@/lib/crypto-pay/http'
import { overPublicRate } from '@/lib/checkout/pay'
import { findLiveLink, planLinkWays } from '@/lib/link-pay/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params
  const link = await findLiveLink(slug).catch(() => null)
  if (!link) return json({ available: false, reason: 'This link is not live.' }, 404)
  // The same hourly meter per connection as Checkout's list: both make the same wallet read.
  if (await overPublicRate(connectionKey(clientIpFrom(req.headers)), 'fund')) return json({ available: false, reason: 'Too many plans were asked for in the last hour. Nothing was sold.' }, 429)
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return json({ available: false, reason: 'Send a JSON body with the wallet address.' }, 400)
  try {
    const answer = await planLinkWays(link, raw)
    return json(answer.body, answer.http)
  } catch (err) {
    console.error(`[link-pay] ways route threw for ${slug}: ${err instanceof Error ? err.message.slice(0, 200) : 'unknown'}`)
    return json({ available: false, reason: 'Something went wrong on our side. Nothing was sold.' }, 500)
  }
}
