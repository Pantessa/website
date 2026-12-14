import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { CROSS_SITE_REFUSAL, sameOrigin } from '@/lib/community/origin'
import { hlAutoOwnerCallOver, liftHlAutoFreeze } from '@/lib/hl-auto-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Lift the kill switch from the place its effect shows. Auto trades hold
// while ANY grant row of the wallet is frozen, an expired one included, and
// the dashboard only offers "Resume account" for the newest live grant. So
// the panel that says "your kill switch is on" must be able to lift it.
//
// Loosening is the OWNER's: the signed-in session only (never an API key),
// same origin only, fenced per session wallet. It thaws the account's own
// switch, so paid calls resume too; the panel's words say so.
//
// POST → { ok, thawed }

export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers)) return NextResponse.json(CROSS_SITE_REFUSAL, { status: 403 })
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (await hlAutoOwnerCallOver(addr)) {
    return NextResponse.json({ error: 'Too many requests from this account. Try again within the hour.' }, { status: 429 })
  }
  try {
    const thawed = await liftHlAutoFreeze(addr)
    return NextResponse.json({ ok: true, thawed })
  } catch (e) {
    console.error('[hl-auto] thaw failed:', (e as Error).message)
    return NextResponse.json({ error: 'The kill switch was not lifted. Try again.' }, { status: 500 })
  }
}
