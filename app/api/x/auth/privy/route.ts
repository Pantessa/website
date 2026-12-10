// POST /api/x/auth/privy  { idToken, accessToken? }  →  { identity: XIdentity | null }
// A Privy sign-in with X also seats the site's X identity (the `pt_x` cookie
// "Verify with X" sets), so one trip to X makes the account and proves the
// handle. The tokens are checked against Privy's signing keys; nothing the
// browser says about the account is believed (lib/called-it/x-privy).
import { NextResponse } from 'next/server'
import { claimHandle } from '@/lib/called-it/store'
import { identityCookieName, identityCookieOptions } from '@/lib/called-it/x-auth'
import { seatXFromPrivy } from '@/lib/called-it/x-privy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'no-store, private' }

export async function POST(req: Request) {
  const url = new URL(req.url)
  // Only this site's own pages may seat an identity in this browser.
  const origin = req.headers.get('origin')
  if (origin && origin !== url.origin) return NextResponse.json({ identity: null }, { status: 403, headers: NO_STORE })
  const body = (await req.json().catch(() => null)) as { idToken?: unknown; accessToken?: unknown } | null
  const r = await seatXFromPrivy({ idToken: body?.idToken, accessToken: body?.accessToken, deps: { claimHandle } })
  if (r.kind !== 'seated') return NextResponse.json({ identity: null, reason: r.reason }, { status: r.reason === 'bad-token' ? 401 : 200, headers: NO_STORE })
  const res = NextResponse.json({ identity: r.identity }, { headers: NO_STORE })
  const name = identityCookieName(url.origin)
  res.cookies.set(name, r.identityToken, identityCookieOptions(name))
  return res
}
