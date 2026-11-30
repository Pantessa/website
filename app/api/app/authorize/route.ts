import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { PKCE_CHALLENGE_RE, appError, cleanDeviceName, createSigninCode } from '@/lib/app-device'

// Sign in on this iPhone (squad ios-connect): /app/connect posts the app's
// PKCE challenge here and gets a one-use code to hand back to the app.
// SIWE session ONLY: a yf_ key or a yfa_ token must never mint a device.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json(appError('unauthorized'), { status: 401 })
  let body: { challenge?: unknown; deviceName?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(appError('bad_request'), { status: 400 })
  }
  if (typeof body?.challenge !== 'string' || !PKCE_CHALLENGE_RE.test(body.challenge)) {
    return NextResponse.json(appError('bad_request'), { status: 400 })
  }
  const deviceName = body.deviceName === undefined ? null : cleanDeviceName(body.deviceName)
  const { code, expiresAt } = await createSigninCode(addr, body.challenge, deviceName)
  return NextResponse.json({ code, expiresAt: expiresAt.toISOString() }, { headers: { 'cache-control': 'no-store' } })
}
