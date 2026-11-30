import { NextRequest, NextResponse } from 'next/server'
import { appError } from '@/lib/app-device'
import { bumpAndCheckSiweNonceTry, createAppSiweNonce } from '@/lib/app-siwe'

// Wire B, step 1 (squad app-transact): a one-use nonce for the address the
// app's own wallet will sign with. No auth: a nonce proves nothing until a
// signature over it comes back to /api/app/siwe/token. Five minutes, bound to
// this address. Rate limited per IP (IPv6 by /64): 20 per 10 minutes.
//   body { address }  →  { nonce, expiresAt }

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'no-store' }

export async function POST(req: NextRequest) {
  if (await bumpAndCheckSiweNonceTry(req.headers)) {
    return NextResponse.json(appError('rate_limited'), { status: 429, headers: NO_STORE })
  }
  let body: { address?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(appError('bad_request'), { status: 400 })
  }
  if (!body || typeof body !== 'object' || typeof body.address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(body.address)) {
    return NextResponse.json(appError('bad_request'), { status: 400 })
  }
  const { nonce, expiresAt } = await createAppSiweNonce(body.address)
  return NextResponse.json({ nonce, expiresAt: expiresAt.toISOString() }, { headers: NO_STORE })
}
