import { NextResponse } from 'next/server'
import { swapAllowlist } from '@/lib/app-swap'

// Wire C (squad app-transact): the static per-chain addresses a client pins
// at build time — the router, the approval spender, the treasury and the
// listed tokens — so a step from POST /api/swap/build can be checked against
// something the server cannot change on the fly.

export const dynamic = 'force-static'

export function GET() {
  return NextResponse.json(swapAllowlist())
}
