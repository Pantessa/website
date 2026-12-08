// GET /api/desk/log — the public desk log as JSON: the trades agents brought to the desk
// that a wallet signed and a receipt verified. The same rows /desk draws, for an agent or a
// dashboard that would rather read them than scrape them.
//
// Public, no key, read-only. What a row can and cannot carry is lib/desk-public's header:
// closed-vocabulary words and verified dollars only, never an ask, a wallet, a hash or an id.

import { NextResponse } from 'next/server'
import { readPublicDeskLog } from '@/lib/desk-public-read'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const log = await readPublicDeskLog()
  return NextResponse.json(log, { status: log.ok ? 200 : 503, headers: { 'Cache-Control': log.ok ? 'public, s-maxage=60, stale-while-revalidate=300' : 'no-store' } })
}
