import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { CROSS_SITE_REFUSAL, sameOrigin } from '@/lib/community/origin'
import { deleteHlAutoRule, hlAutoOwnerCallOver, setHlAutoRulePaused } from '@/lib/hl-auto-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// One auto trade, by its owner. Pause, resume and delete need only the
// session that owns the wallet: none of them can make a rule trade (a resume
// puts back a rule whose signature is still checked before every fire).
//
// PATCH  { paused: boolean } → { ok }
// DELETE                     → { ok }   the rule leaves the list; receipts stay.

// The owner's brakes are fenced per SESSION WALLET, never per network
// address: an office, a VPN exit or a phone carrier shares one address among
// strangers, and none of them may be able to use up the owner's Pause.
async function owner(req: NextRequest): Promise<{ addr: string } | NextResponse> {
  if (!sameOrigin(req.headers)) return NextResponse.json(CROSS_SITE_REFUSAL, { status: 403 })
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (await hlAutoOwnerCallOver(addr)) {
    return NextResponse.json({ error: 'Too many requests from this account. Try again within the hour.' }, { status: 429 })
  }
  return { addr }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const who = await owner(req)
  if (who instanceof NextResponse) return who
  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as { paused?: unknown }
  if (typeof body.paused !== 'boolean') return NextResponse.json({ error: 'paused (true or false) is required.' }, { status: 400 })
  const result = await setHlAutoRulePaused(who.addr, id, body.paused)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const who = await owner(req)
  if (who instanceof NextResponse) return who
  const { id } = await params
  const result = await deleteHlAutoRule(who.addr, id)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ ok: true })
}
