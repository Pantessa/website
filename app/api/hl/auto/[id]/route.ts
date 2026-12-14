import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { bumpAndCheckBrokerCall, clientIpFrom } from '@/lib/turn-limits'
import { deleteHlAutoRule, setHlAutoRulePaused } from '@/lib/hl-auto-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// One auto trade, by its owner. Pause, resume and delete need only the
// session that owns the wallet: none of them can make a rule trade (a resume
// puts back a rule whose signature is still checked before every fire).
//
// PATCH  { paused: boolean } → { ok }
// DELETE                     → { ok }   the rule leaves the list; receipts stay.

async function owner(req: NextRequest): Promise<{ addr: string } | NextResponse> {
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (await bumpAndCheckBrokerCall(clientIpFrom(req.headers))) {
    return NextResponse.json({ error: 'Too many requests from this network. Try again within the hour.' }, { status: 429 })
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
