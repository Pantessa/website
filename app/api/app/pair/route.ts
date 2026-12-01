import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { appError, createPairCode, mintRefusal, pairStatus, sameOriginJson } from '@/lib/app-device'

// Pair with your computer (squad ios-connect): a signed-in desktop mints an
// 8-character code (POST) and polls whether a phone used it (GET).
// SIWE session ONLY: a yf_ key or a yfa_ token must never mint a device.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'no-store' }

export async function POST(req: NextRequest) {
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json(appError('unauthorized'), { status: 401 })
  // JSON from our own page only (content type, and Origin when sent).
  if (!sameOriginJson(req.headers, req.nextUrl.protocol)) return NextResponse.json(appError('bad_request'), { status: 400 })
  const refused = await mintRefusal(addr)
  if (refused) return NextResponse.json(appError(refused), { status: refused === 'rate_limited' ? 429 : 400, headers: NO_STORE })
  const { pairId, code, expiresAt } = await createPairCode(addr)
  return NextResponse.json({ pairId, code, expiresAt: expiresAt.toISOString() }, { headers: NO_STORE })
}

export async function GET(req: NextRequest) {
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json(appError('unauthorized'), { status: 401 })
  const id = req.nextUrl.searchParams.get('id') ?? ''
  if (!id || id.length > 64) return NextResponse.json(appError('bad_request'), { status: 400 })
  const s = await pairStatus(id, addr)
  if (!s) return NextResponse.json(appError('not_found'), { status: 404 })
  return NextResponse.json(s, { headers: NO_STORE })
}
