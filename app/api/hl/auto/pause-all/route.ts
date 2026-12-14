import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { CROSS_SITE_REFUSAL, sameOrigin } from '@/lib/community/origin'
import { hlAutoOwnerCallOver, pauseAllHlAutoRules } from '@/lib/hl-auto-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// "Pause all": the wallet-level stop for auto trades. One call pauses every
// watching rule of the SESSION's wallet. It needs no spend grant and no
// signature, and it can only stop things: each rule stays paused until its
// owner resumes it by hand. Fenced per session wallet, never per address.
//
// POST → { ok, paused }   how many rules it paused.

export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers)) return NextResponse.json(CROSS_SITE_REFUSAL, { status: 403 })
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (await hlAutoOwnerCallOver(addr)) {
    return NextResponse.json({ error: 'Too many requests from this account. Try again within the hour.' }, { status: 429 })
  }
  try {
    const paused = await pauseAllHlAutoRules(addr)
    return NextResponse.json({ ok: true, paused })
  } catch (e) {
    console.error('[hl-auto] pause all failed:', (e as Error).message)
    return NextResponse.json({ error: 'Pause all did not go through. Try again, or pause each rule.' }, { status: 500 })
  }
}
