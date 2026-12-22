// /api/checkout/merchant/change-cancel  →  the cancel link in the email about a held payout change (lib/checkout/changes).
//
// PUBLIC ON PURPOSE: no session, no wallet, no API key. The owner whose sign-in is the thing that was taken must still
// be able to stop the change, so the link's own secret is the whole authority. It is single-use, it stops working when
// the change takes effect, and it can do exactly one thing: turn that one waiting change into a cancelled one. It
// never sets, restores or applies an address, so holding it moves no money anywhere.
//   POST { token, look: true }   what the link would cancel (store name, the two addresses, the time), changing nothing
//   POST { token }               cancel it
// POST only, with the secret in the body: a link checker that fetches the email's link cancels nothing, and the secret
// is in no URL this server sees. A link that does not work answers 404 whatever the reason. Nothing here is logged.
import type { NextRequest } from 'next/server'
import { clientIpFrom } from '@/lib/turn-limits'
import { connectionKey } from '@/lib/called-it/connection'
import { bodyOf, json } from '@/lib/crypto-pay/http'
import { cancelByToken, lookByToken, overCancelRate } from '@/lib/checkout/changes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const GONE = 'This link no longer works. It was already used, the change was cancelled or replaced, or it has taken effect.'

export async function POST(req: NextRequest) {
  if (await overCancelRate(connectionKey(clientIpFrom(req.headers)))) return json({ error: 'Too many tries from this connection in the last hour.' }, 429)
  const body = await bodyOf(req)
  if (!body) return json({ error: 'Send a JSON object.' }, 400)
  try {
    if (body.look === true) {
      const c = await lookByToken(body.token)
      if (!c) return json({ error: GONE }, 404)
      return json({ store: c.store, from: c.from, to: c.address, requestedAt: c.requestedAt.toISOString(), effectiveAt: c.effectiveAt.toISOString() }, 200)
    }
    const done = await cancelByToken(body.token)
    if (!done) return json({ error: GONE }, 404)
    return json({ cancelled: true, keeps: done.keeps }, 200)
  } catch {
    return json({ error: 'The change could not be read just now. Nothing was changed. Try the link again in a minute.' }, 503)
  }
}
