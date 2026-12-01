import { NextRequest, NextResponse } from 'next/server'
import { appError, bumpAndCheckTokenTry, cleanDeviceName, redeemCode } from '@/lib/app-device'
import { checkAppSiweMessage } from '@/lib/app-siwe'
import { publicClient, verifySiweMessage } from '@/lib/auth'

// Wire B, step 2 (squad app-transact): swap a signed EIP-4361 message for the
// phone's read-only device token, with no web page.
//   body { message, signature, deviceName }  →  { token, address, deviceId }
// The message must carry EXACTLY the app statement, domain = this request's
// host, uri = its origin, chain 8453, and a live nonce minted for the signing
// address (lib/app-siwe). The signature is checked by the site's SIWE
// verifier (EOAs and smart wallets). The nonce is spent and the device
// created in one transaction under the per-account lock and the 10-phone cap
// (lib/app-device redeemCode). Every failure of the message, the signature or
// the nonce answers the same 400 invalid_or_expired, so a caller learns
// nothing. Same per-IP fence as /api/app/token (they share its window).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'no-store' }

export async function POST(req: NextRequest) {
  if (await bumpAndCheckTokenTry(req.headers)) {
    return NextResponse.json(appError('rate_limited'), { status: 429, headers: NO_STORE })
  }
  let body: { message?: unknown; signature?: unknown; deviceName?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(appError('bad_request'), { status: 400 })
  }
  if (!body || typeof body !== 'object' || typeof body.message !== 'string' || typeof body.signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(body.signature)) {
    return NextResponse.json(appError('bad_request'), { status: 400 })
  }
  const deviceName = typeof body.deviceName === 'string' && body.deviceName.trim() ? cleanDeviceName(body.deviceName) : null
  const invalid = () => NextResponse.json(appError('invalid_or_expired'), { status: 400, headers: NO_STORE })

  // The Host header itself (as /api/auth/verify reads it), never a
  // forwarded-host a caller could set: a message signed for another site
  // must never match.
  const host = req.headers.get('host')?.trim().toLowerCase()
  if (!host) return invalid()
  const proto = (req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || req.nextUrl.protocol).replace(/:$/, '')
  const origin = `${proto}://${host}`
  const check = checkAppSiweMessage(body.message, { host, origin })
  if (!check.ok) return invalid()

  const valid = await verifySiweMessage(publicClient, {
    message: body.message,
    signature: body.signature as `0x${string}`,
    address: check.address as `0x${string}`,
    domain: host,
    nonce: check.nonce,
  }).catch(() => false)
  if (!valid) return invalid()

  const result = await redeemCode({ kind: 'siwe', code: check.nonce, address: check.address }, deviceName)
  if (result === 'too_many_devices') return NextResponse.json(appError('too_many_devices'), { status: 400, headers: NO_STORE })
  if (!result) return invalid()
  return NextResponse.json(result, { headers: NO_STORE })
}
