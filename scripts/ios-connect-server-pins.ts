// Pins for squad ios-connect, lane SERVER (2026-11-30): the phone's read-only
// device token (lib/app-device.ts) and the /api/app/* routes. This lane owns
// this file: the pure half runs anywhere, the served half against a built
// server (`next start`) on the TEST database.
//   npx tsx scripts/ios-connect-server-pins.ts                    (pure half)
//   BASE=http://localhost:PORT npx tsx scripts/ios-connect-server-pins.ts
// The served half signs in with fresh throwaway wallets (never PRIVATE_KEY)
// and signs nothing but SIWE messages. It sends its own Cookie headers.
// The expiry pin moves one of its own codes into the past on the TEST DB, so
// it needs DATABASE_URL in this process; without it that pin is skipped.
import { randomBytes } from 'node:crypto'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import { createSiweMessage } from 'viem/siwe'
import {
  CODE_MINTS_PER_WINDOW,
  DEVICE_TOKEN_RE,
  MAX_DEVICES_PER_ACCOUNT,
  PAIR_ALPHABET,
  PAIR_FAILS_GLOBAL_PER_WINDOW,
  TOKEN_TRIES_PER_WINDOW,
  TOKEN_WINDOW_MS,
  cleanDeviceName,
  codeHash,
  deviceTokenFromHeader,
  formatPairCode,
  generateDeviceToken,
  generatePairCode,
  generateSigninCode,
  ipv6Prefix64,
  isJsonContentType,
  normalizePairCode,
  normalizeSigninCode,
  pkceChallengeOf,
  pkceMatches,
  sameOriginJson,
  sha256Hex,
  tokenFenceIp,
  tokenWindowStart,
} from '../lib/app-device'

type Check = (name: string, ok: boolean, extra?: string) => void

export function iosConnectServerPins(check: Check) {
  const t = generateDeviceToken()
  check('app-device: a device token is yfa_ + 64 lowercase hex and only its sha256 is kept', DEVICE_TOKEN_RE.test(t.token) && t.hash === sha256Hex(t.token) && !t.hash.includes(t.token.slice(4)))
  check('app-device: a yfa_ token never matches the yf_ key pattern lib/api-key reads', !/^Bearer\s+(yf_[0-9a-f]{64})$/i.test(`Bearer ${t.token}`))
  check('app-device: the Bearer parser takes only yfa_ + 64 lowercase hex', deviceTokenFromHeader(`Bearer ${t.token}`) === t.token && deviceTokenFromHeader(`Bearer ${t.token.toUpperCase()}`) === null && deviceTokenFromHeader(`Bearer yf_${'a'.repeat(64)}`) === null && deviceTokenFromHeader(t.token) === null)
  const pcs = Array.from({ length: 200 }, generatePairCode)
  check('app-device: a pair code is 8 characters from the alphabet with no 0 O 1 I L U', pcs.every((c) => c.length === 8 && [...c].every((ch) => PAIR_ALPHABET.includes(ch))) && !/[0O1ILU]/.test(PAIR_ALPHABET) && PAIR_ALPHABET.length === 30)
  const pc = pcs[0]
  check('app-device: a pair code is shown XXXX-XXXX', /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(formatPairCode(pc)))
  check('app-device: a pair code is accepted with or without the dash, any case', normalizePairCode(formatPairCode(pc)) === pc && normalizePairCode(pc.toLowerCase()) === pc && normalizePairCode(formatPairCode(pc).toLowerCase()) === pc && normalizePairCode(` ${pc} `) === pc)
  check('app-device: a look-alike or wrong-length pair code is not a code', normalizePairCode('ABCD-EFG0') === null && normalizePairCode('ABCDEFG') === null && normalizePairCode('ABCDEFGHJ') === null && normalizePairCode(42) === null)
  const sc = generateSigninCode()
  check('app-device: a sign-in code is 64 hex, read in any case', /^[0-9a-f]{64}$/.test(sc) && normalizeSigninCode(sc.toUpperCase()) === sc && normalizeSigninCode('xyz') === null)
  check('app-device: code hashes are kind-scoped', codeHash('pair', pc) !== codeHash('signin', pc))
  // RFC 7636 appendix B test vector.
  const rfcV = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
  check('app-device: PKCE S256 matches the RFC 7636 vector', pkceChallengeOf(rfcV) === 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM' && pkceMatches(rfcV, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'))
  check('app-device: PKCE refuses a wrong verifier, a short verifier, a padded challenge', !pkceMatches(rfcV.slice(0, -1) + 'a', 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM') && !pkceMatches('short', pkceChallengeOf('short')) && !pkceMatches(rfcV, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM='))
  check('app-device: deviceName is trimmed, max 40, "iPhone" by default', cleanDeviceName('  Nate’s phone \n') === 'Nate’s phone' && cleanDeviceName('x'.repeat(60)).length === 40 && cleanDeviceName('   ') === 'iPhone' && cleanDeviceName(undefined) === 'iPhone')
  // ── Hardening (lane fix, 2026-11-30) ──
  check('app-device: an IPv6 address is fenced by its /64', ipv6Prefix64('2001:db8:1:2:3:4:5:6') === '2001:db8:1:2::/64' && ipv6Prefix64('2001:DB8:0001:0002::9') === '2001:db8:1:2::/64' && ipv6Prefix64('2001:db8::1') === '2001:db8:0:0::/64' && ipv6Prefix64('[2001:db8:1:2::1]') === '2001:db8:1:2::/64' && ipv6Prefix64('::ffff:198.51.100.7') === '198.51.100.7' && ipv6Prefix64('198.51.100.7') === null)
  const hdr = (ip: string) => new Headers(ip ? { 'x-real-ip': ip } : {})
  check('app-device: two addresses in one /64 share a token fence key; IPv4 keys as itself', tokenFenceIp(hdr('2001:db8:aa:bb::1'), false) === tokenFenceIp(hdr('2001:db8:aa:bb:ffff:1:2:3'), false) && tokenFenceIp(hdr('2001:db8:aa:bb::1'), false) !== tokenFenceIp(hdr('2001:db8:aa:bc::1'), false) && tokenFenceIp(hdr('203.0.113.9'), false) === '203.0.113.9' && tokenFenceIp(new Headers({ 'x-forwarded-for': '2001:db8:aa:bb::7, 10.0.0.1' }), false) === '2001:db8:aa:bb::/64')
  check('app-device: loopback (or no address) is exempt off Vercel only; on Vercel it is counted', tokenFenceIp(hdr('127.0.0.1'), false) === null && tokenFenceIp(hdr('::1'), false) === null && tokenFenceIp(hdr(''), false) === null && tokenFenceIp(hdr('127.0.0.1'), true) === '127.0.0.1' && tokenFenceIp(hdr('::1'), true) === '::1' && tokenFenceIp(hdr(''), true) === 'unknown')
  // Global fence on failed pair tries: at the cap, all day every day, against
  // ten live codes at once, the expected wins in a year stay far below one.
  const yearTries = PAIR_FAILS_GLOBAL_PER_WINDOW * ((365 * 24 * 3600_000) / TOKEN_WINDOW_MS)
  check('app-device: the global pair-fail fence makes guessing 30^8 codes hopeless (300 per 10 minutes)', PAIR_FAILS_GLOBAL_PER_WINDOW === 300 && TOKEN_WINDOW_MS === 600_000 && (yearTries * 10) / 30 ** 8 < 0.001, `expected wins a year ≈ ${((yearTries * 10) / 30 ** 8).toExponential(1)}`)
  check('app-device: an account holds at most 10 phones and mints at most 20 codes per 10 minutes', MAX_DEVICES_PER_ACCOUNT === 10 && CODE_MINTS_PER_WINDOW === 20)
  const H = (h: Record<string, string>) => new Headers({ host: 'www.pantessa.com', ...h })
  check('app-device: code minting takes JSON only', isJsonContentType('application/json') && isJsonContentType('Application/JSON; charset=utf-8') && !isJsonContentType('text/plain') && !isJsonContentType(null) && !isJsonContentType('application/x-www-form-urlencoded'))
  check('app-device: code minting takes no Origin or our own origin only', sameOriginJson(H({ 'content-type': 'application/json' }), 'https:') && sameOriginJson(H({ 'content-type': 'application/json', origin: 'https://www.pantessa.com' }), 'https:') && !sameOriginJson(H({ 'content-type': 'application/json', origin: 'https://evil.example' }), 'https:') && !sameOriginJson(H({ 'content-type': 'application/json', origin: 'https://pantessa.com' }), 'https:') && !sameOriginJson(H({ 'content-type': 'application/json', origin: 'http://www.pantessa.com' }), 'https:') && !sameOriginJson(H({ 'content-type': 'application/json', origin: 'null' }), 'https:') && !sameOriginJson(H({ 'content-type': 'text/plain', origin: 'https://www.pantessa.com' }), 'https:'))
  check('app-device: deviceName drops bidi controls, invisible format characters and separators', cleanDeviceName('Nate\u202Es phone') === 'Nates phone' && cleanDeviceName('a\u200Bb\u2066c\u2069\uFEFF') === 'abc' && cleanDeviceName('one\u2028two\u2029three') === 'one two three' && cleanDeviceName('x\u0085y\u009Bz') === 'x y z' && cleanDeviceName('\u202E\u200F') === 'iPhone')
  check('app-device: the token window is 10 fixed minutes', tokenWindowStart(new Date('2026-11-30T13:47:12Z')).toISOString() === '2026-11-30T13:40:00.000Z' && TOKEN_TRIES_PER_WINDOW === 10)
}

function getCookie(res: Response, name: string): string | null {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const m = c.match(new RegExp(`^${name}=([^;]+)`))
    if (m) return `${name}=${m[1]}`
  }
  return null
}

async function signIn(base: string, account: PrivateKeyAccount): Promise<string> {
  const nonceRes = await fetch(`${base}/api/auth/nonce`)
  const nonceCookie = getCookie(nonceRes, 'yf_siwe_nonce')
  const { nonce } = (await nonceRes.json()) as { nonce: string }
  const message = createSiweMessage({ address: account.address, chainId: 8453, domain: new URL(base).host, nonce, uri: base, version: '1' })
  const signature = await account.signMessage({ message })
  const res = await fetch(`${base}/api/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(nonceCookie ? { cookie: nonceCookie } : {}) },
    body: JSON.stringify({ message, signature }),
  })
  const session = getCookie(res, 'yf_session')
  if (!session) throw new Error(`SIWE sign-in failed (${res.status})`)
  return session
}

const b64url = (b: Buffer) => b.toString('base64url')

export async function iosConnectServerPinsServed(check: Check, base: string) {
  const j = async (r: Response) => {
    const text = await r.text()
    try {
      return JSON.parse(text) as Record<string, unknown>
    } catch {
      return { raw: text.slice(0, 120) } as Record<string, unknown>
    }
  }
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const show = (r: Response, b: unknown) => `${r.status} ${JSON.stringify(b).slice(0, 160)}`

  const owner = privateKeyToAccount(generatePrivateKey())
  const other = privateKeyToAccount(generatePrivateKey())
  const addr = owner.address.toLowerCase()
  const session = await signIn(base, owner)
  const otherSession = await signIn(base, other)
  const S = { cookie: session }

  // ── Sign in on this iPhone: authorize → token (PKCE) ──
  const verifier = b64url(randomBytes(32))
  const challenge = pkceChallengeOf(verifier)
  const anonAuth = await post('/api/app/authorize', { challenge })
  check('app (served): authorize without a session is 401 unauthorized', anonAuth.status === 401 && (await j(anonAuth)).error === 'unauthorized')
  const badChal = await post('/api/app/authorize', { challenge: 'not-a-challenge' }, S)
  check('app (served): authorize with a malformed challenge is 400 bad_request', badChal.status === 400 && (await j(badChal)).error === 'bad_request')
  const auth = await post('/api/app/authorize', { challenge, deviceName: 'Pin phone' }, S)
  const authB = await j(auth)
  check('app (served): authorize returns a 64-hex code and an expiry about 2 minutes out', auth.status === 200 && /^[0-9a-f]{64}$/.test(String(authB.code)) && Math.abs(Date.parse(String(authB.expiresAt)) - Date.now() - 120_000) < 15_000, show(auth, authB))
  const code = String(authB.code)

  const wrongV = await post('/api/app/token', { code, verifier: b64url(randomBytes(32)), deviceName: 'Thief' })
  const wrongVB = await j(wrongV)
  check('app (served): token with a wrong verifier is 400 invalid_or_expired', wrongV.status === 400 && wrongVB.error === 'invalid_or_expired', show(wrongV, wrongVB))
  const tok = await post('/api/app/token', { code, verifier, deviceName: '  Pin phone 1  ' })
  const tokB = await j(tok)
  check('app (served): token with the right verifier returns yfa_ token, the lowercase address and a device id', tok.status === 200 && DEVICE_TOKEN_RE.test(String(tokB.token)) && tokB.address === addr && typeof tokB.deviceId === 'string', show(tok, { ...tokB, token: String(tokB.token).slice(0, 8) + '…' }))
  const reuse = await post('/api/app/token', { code, verifier, deviceName: 'Again' })
  const reuseB = await j(reuse)
  check('app (served): a spent sign-in code is refused the same way (400 invalid_or_expired)', reuse.status === 400 && reuseB.error === 'invalid_or_expired', show(reuse, reuseB))
  const T1 = { authorization: `Bearer ${tokB.token}` }

  // Two redemptions at once: the UPDATE … WHERE used_at IS NULL lets exactly one through.
  const v2 = b64url(randomBytes(32))
  const a2 = await j(await post('/api/app/authorize', { challenge: pkceChallengeOf(v2) }, S))
  const race = await Promise.all([1, 2, 3, 4].map(() => post('/api/app/token', { code: a2.code, verifier: v2, deviceName: 'Race' })))
  const raceOk = race.filter((r) => r.status === 200).length
  check('app (served): four racing redemptions of one code: exactly one wins', raceOk === 1, `${race.map((r) => r.status).join(',')}`)

  // ── /me ──
  const me = await fetch(`${base}/api/app/me`, { headers: T1 })
  const meB = (await j(me)) as { address?: string; handle?: unknown; device?: { id?: string; name?: string; createdAt?: string } }
  check('app (served): /me with the device token reads address, handle and the device', me.status === 200 && meB.address === addr && meB.handle === null && meB.device?.id === tokB.deviceId && meB.device?.name === 'Pin phone 1' && !!meB.device?.createdAt, show(me, meB))
  const meAnon = await fetch(`${base}/api/app/me`)
  check('app (served): /me without a token is 401', meAnon.status === 401)
  const meSession = await fetch(`${base}/api/app/me`, { headers: S })
  check('app (served): /me takes the device token only, not a session', meSession.status === 401)

  // ── Pair with your computer ──
  const anonPair = await post('/api/app/pair', {})
  check('app (served): pair without a session is 401', anonPair.status === 401)
  const pair = await post('/api/app/pair', {}, S)
  const pairB = await j(pair)
  check('app (served): pair returns a pairId, an XXXX-XXXX code and an expiry about 5 minutes out', pair.status === 200 && typeof pairB.pairId === 'string' && /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(String(pairB.code)) && Math.abs(Date.parse(String(pairB.expiresAt)) - Date.now() - 300_000) < 15_000, show(pair, pairB))
  const waiting = await j(await fetch(`${base}/api/app/pair?id=${pairB.pairId}`, { headers: S }))
  check('app (served): a fresh pair code polls "waiting"', waiting.status === 'waiting', JSON.stringify(waiting))
  const notMine = await fetch(`${base}/api/app/pair?id=${pairB.pairId}`, { headers: { cookie: otherSession } })
  check('app (served): another account cannot poll my pair code', notMine.status === 404)
  const typed = String(pairB.code).replace('-', '').toLowerCase()
  const ptok = await post('/api/app/token', { pairCode: typed, deviceName: 'Pin phone 2' })
  const ptokB = await j(ptok)
  check('app (served): a pair code typed lowercase without the dash returns a token', ptok.status === 200 && DEVICE_TOKEN_RE.test(String(ptokB.token)) && ptokB.address === addr, show(ptok, { ...ptokB, token: String(ptokB.token).slice(0, 8) + '…' }))
  const preuse = await post('/api/app/token', { pairCode: String(pairB.code), deviceName: 'Again' })
  const preuseB = await j(preuse)
  check('app (served): a spent pair code is refused (400 invalid_or_expired)', preuse.status === 400 && preuseB.error === 'invalid_or_expired', show(preuse, preuseB))
  const paired = await j(await fetch(`${base}/api/app/pair?id=${pairB.pairId}`, { headers: S }))
  check('app (served): the desktop then polls "paired" with the device name', paired.status === 'paired' && paired.deviceName === 'Pin phone 2', JSON.stringify(paired))
  const pair2 = await j(await post('/api/app/pair', {}, S))
  const dashed = await post('/api/app/token', { pairCode: String(pair2.code), deviceName: 'Pin phone 3' })
  check('app (served): a pair code with the dash, as shown, returns a token', dashed.status === 200)
  const unknown = await post('/api/app/token', { pairCode: 'ZZZZ-ZZZZ', deviceName: 'x' })
  check('app (served): an unknown pair code is 400 invalid_or_expired', unknown.status === 400 && (await j(unknown)).error === 'invalid_or_expired')
  const neither = await post('/api/app/token', { deviceName: 'x' })
  check('app (served): token with neither code is 400 bad_request', neither.status === 400 && (await j(neither)).error === 'bad_request')

  // Expired: move one of our own codes into the past (TEST DB only).
  if (process.env.DATABASE_URL) {
    const { PrismaClient } = await import('@prisma/client')
    const prisma = new PrismaClient()
    try {
      const pair3 = await j(await post('/api/app/pair', {}, S))
      await prisma.appCode.update({ where: { id: String(pair3.pairId) }, data: { expiresAt: new Date(Date.now() - 1000) } })
      const exp = await post('/api/app/token', { pairCode: String(pair3.code), deviceName: 'Late' })
      const expPoll = await j(await fetch(`${base}/api/app/pair?id=${pair3.pairId}`, { headers: S }))
      check('app (served): an expired pair code is refused the same way and polls "expired"', exp.status === 400 && (await j(exp)).error === 'invalid_or_expired' && expPoll.status === 'expired', JSON.stringify(expPoll))
    } finally {
      await prisma.$disconnect()
    }
  } else console.log('  ⚪ app (served): expiry pin skipped (no DATABASE_URL in this process)')

  // ── Where a yfa_ token reads, and where it never writes ──
  const ilGet = await fetch(`${base}/api/intent-links`, { headers: T1 })
  const ilGetB = await j(ilGet)
  check('app (served): GET /api/intent-links reads with the device token (200)', ilGet.status === 200 && Array.isArray(ilGetB.links), show(ilGet, ilGetB))
  const hGet = await fetch(`${base}/api/intent-links/handle`, { headers: T1 })
  check('app (served): GET /api/intent-links/handle reads with the device token (200)', hGet.status === 200, `${hGet.status}`)
  const ilPost = await post('/api/intent-links', { ask: 'Buy $5 of ETH on Base' }, T1)
  check('app (served): POST /api/intent-links with the device token is 401', ilPost.status === 401, `${ilPost.status}`)
  const hPost = await post('/api/intent-links/handle', { handle: `pin${Date.now()}` }, T1)
  check('app (served): POST /api/intent-links/handle with the device token is 401', hPost.status === 401, `${hPost.status}`)
  const keysPost = await post('/api/keys', { label: 'from a phone' }, T1)
  check('app (served): POST /api/keys with the device token is 401', keysPost.status === 401, `${keysPost.status}`)
  // The phone shows the account's watchlists; it never changes them.
  const wlGet = await fetch(`${base}/api/watchlists`, { headers: T1 })
  const wlGetB = await j(wlGet)
  check('app (served): GET /api/watchlists reads with the device token (200)', wlGet.status === 200 && Array.isArray(wlGetB.lists), show(wlGet, wlGetB))
  const wlPost = await post('/api/watchlists', { name: 'from a phone', symbols: ['BTC'] }, T1)
  const wlPatch = await fetch(`${base}/api/watchlists`, { method: 'PATCH', headers: { 'content-type': 'application/json', ...T1 }, body: JSON.stringify({ id: 'x', name: 'y' }) })
  const wlDelete = await fetch(`${base}/api/watchlists?id=x`, { method: 'DELETE', headers: T1 })
  check('app (served): POST, PATCH and DELETE /api/watchlists with the device token are 401', wlPost.status === 401 && wlPatch.status === 401 && wlDelete.status === 401, `${wlPost.status} ${wlPatch.status} ${wlDelete.status}`)

  // A yfa_ token or a yf_ key can never mint another device.
  const minted = await j(await post('/api/keys', { label: 'ios-connect pin' }, S))
  const K = { authorization: `Bearer ${minted.secret}` }
  for (const [name, h] of [['device token', T1], ['yf_ key', K]] as const) {
    const a = await post('/api/app/authorize', { challenge }, h)
    const p = await post('/api/app/pair', {}, h)
    const pg = await fetch(`${base}/api/app/pair?id=${pairB.pairId}`, { headers: h })
    const d = await fetch(`${base}/api/app/devices`, { headers: h })
    const dd = await fetch(`${base}/api/app/devices/${ptokB.deviceId}`, { method: 'DELETE', headers: h })
    check(`app (served): a ${name} cannot call authorize, pair or devices (all 401)`, [a, p, pg, d, dd].every((r) => r.status === 401), [a, p, pg, d, dd].map((r) => r.status).join(','))
  }
  const ilKey = await fetch(`${base}/api/intent-links`, { headers: K })
  check('app (served): the GET handlers still read with a yf_ key', ilKey.status === 200)
  await fetch(`${base}/api/keys/${minted.id}`, { method: 'DELETE', headers: S }).catch(() => null)

  // ── Devices list and removal ──
  const list = (await j(await fetch(`${base}/api/app/devices`, { headers: S }))) as { devices?: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[] }
  const names = (list.devices ?? []).map((d) => d.name)
  check('app (served): devices lists this account\'s phones (id, name, createdAt, lastUsedAt)', ['Pin phone 1', 'Pin phone 2', 'Pin phone 3'].every((n) => names.includes(n)) && (list.devices ?? []).every((d) => d.id && d.createdAt && 'lastUsedAt' in d), JSON.stringify(names))
  const otherList = (await j(await fetch(`${base}/api/app/devices`, { headers: { cookie: otherSession } }))) as { devices?: unknown[] }
  check('app (served): another account sees none of them', Array.isArray(otherList.devices) && otherList.devices.length === 0)
  const stealDel = await fetch(`${base}/api/app/devices/${ptokB.deviceId}`, { method: 'DELETE', headers: { cookie: otherSession } })
  check('app (served): another account cannot remove my phone (404)', stealDel.status === 404)
  const T2 = { authorization: `Bearer ${ptokB.token}` }
  const del = await fetch(`${base}/api/app/devices/${ptokB.deviceId}`, { method: 'DELETE', headers: S })
  check('app (served): the owner removes a phone (200 ok)', del.status === 200 && (await j(del)).ok === true)
  const afterDel = await fetch(`${base}/api/app/me`, { headers: T2 })
  const afterDelIl = await fetch(`${base}/api/intent-links`, { headers: T2 })
  check('app (served): a removed phone\'s token gets 401 on its next request (/me and intent-links)', afterDel.status === 401 && afterDelIl.status === 401, `${afterDel.status},${afterDelIl.status}`)

  // ── Sign out from the phone ──
  const out = await fetch(`${base}/api/app/me`, { method: 'DELETE', headers: T1 })
  check('app (served): DELETE /me signs this phone out ({ ok: true })', out.status === 200 && (await j(out)).ok === true)
  const afterOut = await fetch(`${base}/api/app/me`, { headers: T1 })
  check('app (served): the signed-out token gets 401', afterOut.status === 401)
  const listAfter = (await j(await fetch(`${base}/api/app/devices`, { headers: S }))) as { devices?: { name: string }[] }
  check('app (served): revoked phones leave the list', !(listAfter.devices ?? []).some((d) => d.name === 'Pin phone 1' || d.name === 'Pin phone 2'), JSON.stringify((listAfter.devices ?? []).map((d) => d.name)))

  // ── Rate limit: 10 tries per IP per 10 minutes on /api/app/token ──
  // A random TEST-NET-3 address per run, so reruns in one window do not collide.
  const ip = `203.0.113.${1 + Math.floor(Math.random() * 254)}`
  const tries: number[] = []
  for (let i = 0; i < TOKEN_TRIES_PER_WINDOW + 1; i++) {
    const r = await post('/api/app/token', { pairCode: 'ZZZZ-ZZZZ', deviceName: 'x' }, { 'x-real-ip': ip })
    tries.push(r.status)
    if (i === TOKEN_TRIES_PER_WINDOW) check('app (served): the 11th token try from one IP in 10 minutes is 429 rate_limited', r.status === 429 && (await j(r)).error === 'rate_limited', tries.join(','))
  }
  check('app (served): the first 10 tries were answered (400), not limited', tries.slice(0, TOKEN_TRIES_PER_WINDOW).every((s) => s === 400), tries.join(','))

  // ── Hardening (lane fix, 2026-11-30) ──
  // IPv6 by /64: two addresses in one random documentation /64 share ten tries.
  const hex = () => Math.floor(Math.random() * 0xffff).toString(16)
  const net = `2001:db8:${hex()}:${hex()}`
  const v6: number[] = []
  for (let i = 0; i < TOKEN_TRIES_PER_WINDOW + 1; i++) {
    const r = await post('/api/app/token', { pairCode: 'ZZZZ-ZZZZ', deviceName: 'x' }, { 'x-real-ip': `${net}::${i < 6 ? 1 : 2}` })
    v6.push(r.status)
  }
  check('app (served): two IPv6 addresses in one /64 share one fence (11th try is 429)', v6.slice(0, TOKEN_TRIES_PER_WINDOW).every((s) => s === 400) && v6[TOKEN_TRIES_PER_WINDOW] === 429, v6.join(','))

  // Frame headers: /app/* may not be framed; /embed still may.
  for (const path of ['/app/pair', `/app/connect?challenge=${challenge}&state=abcdefgh12`]) {
    const r = await fetch(`${base}${path}`, { redirect: 'manual' })
    check(`app (served): ${path.split('?')[0]} answers frame-ancestors 'none' and X-Frame-Options DENY`, (r.headers.get('content-security-policy') ?? '').includes("frame-ancestors 'none'") && r.headers.get('x-frame-options') === 'DENY', `${r.status} csp=${r.headers.get('content-security-policy')} xfo=${r.headers.get('x-frame-options')}`)
    await r.body?.cancel()
  }
  const emb = await fetch(`${base}/embed`, { redirect: 'manual' })
  check('app (served): /embed keeps frame-ancestors * and no X-Frame-Options', (emb.headers.get('content-security-policy') ?? '').includes('frame-ancestors *') && !emb.headers.get('x-frame-options'), `${emb.status} csp=${emb.headers.get('content-security-policy')} xfo=${emb.headers.get('x-frame-options')}`)
  await emb.body?.cancel()

  // Origin and content type on the two minting routes.
  const oc = { cookie: await signIn(base, privateKeyToAccount(generatePrivateKey())) }
  const ownOrigin = new URL(base).origin
  const evilA = await post('/api/app/authorize', { challenge }, { ...oc, origin: 'https://evil.example' })
  const evilP = await post('/api/app/pair', {}, { ...oc, origin: 'https://evil.example' })
  const plainA = await fetch(`${base}/api/app/authorize`, { method: 'POST', headers: { ...oc, 'content-type': 'text/plain' }, body: JSON.stringify({ challenge }) })
  const plainP = await fetch(`${base}/api/app/pair`, { method: 'POST', headers: oc })
  check('app (served): authorize and pair refuse a foreign Origin or a non-JSON body (400 bad_request)', [evilA, evilP, plainA, plainP].every((r) => r.status === 400) && (await j(evilA)).error === 'bad_request' && (await j(plainP)).error === 'bad_request', [evilA, evilP, plainA, plainP].map((r) => r.status).join(','))
  const ownA = await post('/api/app/authorize', { challenge }, { ...oc, origin: ownOrigin })
  const ownP = await post('/api/app/pair', {}, { ...oc, origin: ownOrigin })
  check('app (served): authorize and pair take our own Origin (200)', ownA.status === 200 && ownP.status === 200, `${ownA.status},${ownP.status}`)

  // Phone cap: 10 live phones; an 11th redemption keeps its code; racing redemptions stop at 10.
  const capOwner = privateKeyToAccount(generatePrivateKey())
  const C = { cookie: await signIn(base, capOwner) }
  const capCodes: string[] = []
  for (let i = 0; i < MAX_DEVICES_PER_ACCOUNT + 2; i++) capCodes.push(String((await j(await post('/api/app/pair', {}, C))).code))
  const first8: number[] = []
  for (const c of capCodes.slice(0, 8)) first8.push((await post('/api/app/token', { pairCode: c, deviceName: 'Cap phone' })).status)
  const capRace = await Promise.all(capCodes.slice(8, 12).map((c) => post('/api/app/token', { pairCode: c, deviceName: 'Cap race' })))
  const capRaceB = await Promise.all(capRace.map(j))
  const capList = (await j(await fetch(`${base}/api/app/devices`, { headers: C }))) as { devices?: { id: string }[] }
  check('app (served): four racing redemptions at 8 phones end at exactly 10 (2 win, 2 too_many_devices)', first8.every((s) => s === 200) && capRace.filter((r) => r.status === 200).length === 2 && capRaceB.filter((b) => b.error === 'too_many_devices').length === 2 && capList.devices?.length === 10, `${first8.join(',')} | ${capRace.map((r) => r.status).join(',')} | live=${capList.devices?.length}`)
  const capA = await post('/api/app/authorize', { challenge }, C)
  const capP = await post('/api/app/pair', {}, C)
  check('app (served): at 10 phones authorize and pair answer 400 too_many_devices', capA.status === 400 && (await j(capA)).error === 'too_many_devices' && capP.status === 400 && (await j(capP)).error === 'too_many_devices', `${capA.status},${capP.status}`)
  const loser = capCodes.slice(8, 12).find((_, i) => capRaceB[i].error === 'too_many_devices')
  await fetch(`${base}/api/app/devices/${capList.devices?.[0]?.id}`, { method: 'DELETE', headers: C })
  const kept = await post('/api/app/token', { pairCode: String(loser), deviceName: 'Cap later' })
  check('app (served): a code refused for too_many_devices was not spent (works once a phone is removed)', kept.status === 200, `${kept.status}`)
  const capAll = (await j(await fetch(`${base}/api/app/devices`, { headers: C }))) as { devices?: { id: string }[] }
  for (const d of capAll.devices ?? []) await fetch(`${base}/api/app/devices/${d.id}`, { method: 'DELETE', headers: C })

  // Mint fence: 20 codes (authorize + pair together) per account per 10 minutes.
  const M = { cookie: await signIn(base, privateKeyToAccount(generatePrivateKey())) }
  const mints: number[] = []
  for (let i = 0; i < CODE_MINTS_PER_WINDOW; i++) {
    const r = i % 2 ? await post('/api/app/pair', {}, M) : await post('/api/app/authorize', { challenge }, M)
    mints.push(r.status)
  }
  const over = await post('/api/app/pair', {}, M)
  const overA = await post('/api/app/authorize', { challenge }, M)
  check('app (served): the 21st code an account mints in 10 minutes is 429 rate_limited', mints.every((s) => s === 200) && over.status === 429 && (await j(over)).error === 'rate_limited' && overA.status === 429, `${mints.join(',')} | ${over.status},${overA.status}`)
}

if (process.argv[1]?.endsWith('ios-connect-server-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    iosConnectServerPins(check)
    if (process.env.BASE) await iosConnectServerPinsServed(check, process.env.BASE)
    console.log(failed ? `\n${failed} of ${n} ios-connect server pins failed` : `\nall ${n} ios-connect server pins green${process.env.BASE ? '' : ' (pure half only)'}`)
    process.exit(failed ? 1 : 0)
  })()
}
