import { NextRequest, NextResponse } from 'next/server'
import { runHlAutoSweep } from '@/lib/hl-auto-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// The auto trades heartbeat (squad hyper, lane `auto`): Vercel cron hits this
// every minute (vercel.json). Same auth as the guardian's: no CRON_SECRET set
// = route disabled (fail closed), never open. The sweep itself decides
// nothing here: practice or live is lib/hl-auto-store hlAutoLive() AND the
// rule's own signed mode, and no query or body can change either.
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return req.headers.get('authorization') === `Bearer ${secret}`
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
  try {
    const summary = await runHlAutoSweep()
    // `fired` keeps the stub's shape for anything that already reads it.
    return NextResponse.json({ ...summary, fired: summary.practiced + summary.filled })
  } catch (e) {
    console.error('[hl-auto] sweep failed:', (e as Error).message)
    return NextResponse.json({ error: 'The sweep failed. See the server log.' }, { status: 500 })
  }
}

export const POST = GET
