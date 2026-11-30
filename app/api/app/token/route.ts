import { NextRequest, NextResponse } from 'next/server'
import {
  PKCE_VERIFIER_RE,
  appError,
  bumpAndCheckTokenTry,
  bumpPairFail,
  cleanDeviceName,
  normalizePairCode,
  normalizeSigninCode,
  pairFenceClosed,
  redeemCode,
} from '@/lib/app-device'

// The phone swaps a one-use code for its read-only device token (squad
// ios-connect). No auth: the code IS the proof. Either
//   { code, verifier, deviceName }   a sign-in code + its PKCE verifier, or
//   { pairCode, deviceName }         a pair code (any case, dash optional).
// Wrong, used and expired all answer the same 400 invalid_or_expired, so a
// guesser learns nothing. Rate limited per IP (IPv6 by /64): 10 tries per
// 10 minutes; and failed pair-code tries from everyone together are capped
// per window (pair redemption then answers 429). An account at its phone cap
// gets 400 too_many_devices and keeps its code.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'no-store' }

export async function POST(req: NextRequest) {
  if (await bumpAndCheckTokenTry(req.headers)) {
    return NextResponse.json(appError('rate_limited'), { status: 429, headers: NO_STORE })
  }
  let body: { code?: unknown; verifier?: unknown; pairCode?: unknown; deviceName?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(appError('bad_request'), { status: 400 })
  }
  if (!body || typeof body !== 'object') return NextResponse.json(appError('bad_request'), { status: 400 })
  const deviceName = typeof body.deviceName === 'string' && body.deviceName.trim() ? cleanDeviceName(body.deviceName) : null

  let result: Awaited<ReturnType<typeof redeemCode>>
  if (body.pairCode !== undefined) {
    if (body.code !== undefined || typeof body.pairCode !== 'string') return NextResponse.json(appError('bad_request'), { status: 400 })
    if (await pairFenceClosed()) return NextResponse.json(appError('rate_limited'), { status: 429, headers: NO_STORE })
    const code = normalizePairCode(body.pairCode)
    // A malformed code is still just a wrong code to the caller.
    result = code ? await redeemCode({ kind: 'pair', code }, deviceName) : null
    if (!result) await bumpPairFail()
  } else if (body.code !== undefined) {
    if (typeof body.code !== 'string' || typeof body.verifier !== 'string' || !PKCE_VERIFIER_RE.test(body.verifier)) {
      return NextResponse.json(appError('bad_request'), { status: 400 })
    }
    const code = normalizeSigninCode(body.code)
    result = code ? await redeemCode({ kind: 'signin', code, verifier: body.verifier }, deviceName) : null
  } else {
    return NextResponse.json(appError('bad_request'), { status: 400 })
  }

  if (result === 'too_many_devices') return NextResponse.json(appError('too_many_devices'), { status: 400, headers: NO_STORE })
  if (!result) return NextResponse.json(appError('invalid_or_expired'), { status: 400, headers: NO_STORE })
  return NextResponse.json(result, { headers: NO_STORE })
}
