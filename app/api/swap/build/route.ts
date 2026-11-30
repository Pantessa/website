import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { bumpAndCheckUnsignedTurn, clientIpFrom } from '@/lib/turn-limits'
import { buildAppSwap, parseAppSwapBody } from '@/lib/app-swap'

// Wire C (squad app-transact): one spot swap on Base through Uniswap v3, as
// unsigned steps for the caller's own wallet to check and sign. Nothing is
// signed or sent here. No auth, like the chat fast path: the steps pay `from`
// and only `from` can sign them. See lib/app-swap for the shape.
// Metered like an unsigned chat turn (60 per wallet, 150 per IP per hour) in
// this route's own `sb` windows; a SIWE session passes, loopback is exempt.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const NO_STORE = { 'cache-control': 'no-store' }

export async function POST(req: NextRequest) {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    raw = undefined
  }
  // Meter first (before any validation), so a script cannot probe for free.
  const meterFrom =
    raw && typeof raw === 'object' && typeof (raw as { from?: unknown }).from === 'string' && /^0x[0-9a-fA-F]{40}$/.test((raw as { from: string }).from)
      ? (raw as { from: string }).from
      : null
  if (!(await getSessionAddress())) {
    const limited = await bumpAndCheckUnsignedTurn(clientIpFrom(req.headers), meterFrom, 'sb')
    if (limited) return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: NO_STORE })
  }
  const parsed = parseAppSwapBody(raw)
  if (!parsed.ok) return NextResponse.json({ error: 'bad_request', detail: parsed.detail }, { status: 400, headers: NO_STORE })
  const out = await buildAppSwap(parsed.input)
  return NextResponse.json(out.body, { status: out.status, headers: NO_STORE })
}
