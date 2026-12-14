import { NextRequest, NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// The auto trades heartbeat (squad hyper, lane `auto`): Vercel cron hits this
// every minute (vercel.json). Same auth as the guardian's: no CRON_SECRET set
// = route disabled (fail closed), never open.
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return req.headers.get('authorization') === `Bearer ${secret}`
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
  return NextResponse.json({ checked: 0, fired: 0 })
}

export const POST = GET
