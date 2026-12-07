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
import {
  APP_SIWE_MESSAGE_MAX,
  APP_SIWE_NONCE_RE,
  APP_SIWE_STATEMENT,
  SIWE_NONCE_TRIES_PER_WINDOW,
  checkAppSiweMessage,
  generateAppSiweNonce,
} from '../lib/app-siwe'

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

  // ── Wire B (squad app-transact): a phone token from a signed message ──
  check('app-siwe: the statement is exactly the contract sentence', APP_SIWE_STATEMENT === 'Connect this iPhone to Pantessa. This lets the app read your account. It cannot trade or move money on its own.')
  const nonces = Array.from({ length: 50 }, generateAppSiweNonce)
  check('app-siwe: a nonce is 48 lowercase hex, fresh each time', nonces.every((n) => APP_SIWE_NONCE_RE.test(n)) && new Set(nonces).size === 50)
  check('app-siwe: a nonce is kind-scoped in app_codes (siwe ≠ signin ≠ pair hash)', codeHash('siwe', nonces[0]) !== codeHash('signin', nonces[0]) && codeHash('siwe', nonces[0]) !== codeHash('pair', nonces[0]))
  const sAddr = '0x1111111111111111111111111111111111111111' as const
  const ctx = { host: 'www.pantessa.com', origin: 'https://www.pantessa.com', now: new Date('2026-11-30T18:00:00Z') }
  const msg = (o: Partial<Parameters<typeof createSiweMessage>[0]> = {}) =>
    createSiweMessage({ address: sAddr, chainId: 8453, domain: 'www.pantessa.com', uri: 'https://www.pantessa.com', version: '1', nonce: nonces[0], statement: APP_SIWE_STATEMENT, issuedAt: new Date('2026-11-30T17:59:00Z'), ...o })
  const good = checkAppSiweMessage(msg(), ctx)
  check('app-siwe: a well-formed message passes the pure checks (address lowercased, nonce read)', good.ok && good.address === sAddr && good.nonce === nonces[0], JSON.stringify(good))
  const why = (m: string) => {
    const r = checkAppSiweMessage(m, ctx)
    return r.ok ? 'ok' : r.why
  }
  check('app-siwe: a different statement is refused', why(msg({ statement: 'Sign in to Pantessa.' })) === 'statement' && why(msg({ statement: APP_SIWE_STATEMENT + ' ' })) === 'statement' && why(msg({ statement: undefined })) === 'statement')
  check('app-siwe: a message for another domain is refused', why(msg({ domain: 'pantessa.com' })) === 'domain' && why(msg({ domain: 'evil.example' })) === 'domain')
  check('app-siwe: a uri that is not the request origin is refused', why(msg({ uri: 'https://evil.example' })) === 'uri' && why(msg({ uri: 'http://www.pantessa.com' })) === 'uri')
  check('app-siwe: a chain other than 8453 is refused', why(msg({ chainId: 1 })) === 'chain' && why(msg({ chainId: 84532 })) === 'chain')
  check('app-siwe: a nonce not of our shape is refused', why(msg({ nonce: 'abcdefgh12345678' })) === 'nonce')
  check('app-siwe: an expired message and a not-yet-valid one are refused', why(msg({ expirationTime: new Date('2026-11-30T17:59:59Z') })) === 'expired' && why(msg({ notBefore: new Date('2026-11-30T18:05:00Z') })) === 'not_yet' && why(msg({ expirationTime: new Date('2026-11-30T18:04:00Z') })) === 'ok')
  check('app-siwe: garbage, a non-string and an oversize message are refused', why('hello') !== 'ok' && !checkAppSiweMessage(42, ctx).ok && why(msg() + '\n' + 'x'.repeat(APP_SIWE_MESSAGE_MAX)) === 'unparsable')
  check('app-siwe: the nonce fence is 20 per IP per 10 minutes', SIWE_NONCE_TRIES_PER_WINDOW === 20)
  // fix-web (finding 1): Issued At within the last 10 minutes, at most a minute ahead.
  check(
    'app-siwe: an Issued At older than 10 minutes, more than a minute ahead, or missing is refused; 9 minutes old and 30 s ahead pass',
    why(msg({ issuedAt: new Date('2026-11-30T17:49:59Z') })) === 'issued_at' &&
      why(msg({ issuedAt: new Date('2026-11-30T18:01:01Z') })) === 'issued_at' &&
      why(msg().replace(/\nIssued At: .*$/m, '')) !== 'ok' &&
      why(msg({ issuedAt: new Date('2026-11-30T17:51:00Z') })) === 'ok' &&
      why(msg({ issuedAt: new Date('2026-11-30T18:00:30Z') })) === 'ok',
    [why(msg({ issuedAt: new Date('2026-11-30T17:49:59Z') })), why(msg({ issuedAt: new Date('2026-11-30T18:01:01Z') })), why(msg().replace(/\nIssued At: .*$/m, ''))].join(','),
  )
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

  // ── The one thing a phone writes: the asset chat (/api/app/chat, 2026-12-07) ──
  // Every write here is marked internal, so a pin's message never shows in a public room.
  const chatLine = `pin ${Date.now().toString(36)}`
  const chatPost = await post('/api/app/chat', { symbol: 'btc', body: `  ${chatLine}\nsecond line  `, internalRun: true }, T1)
  const chatB = (await j(chatPost)) as { message?: { id?: string; author?: string; body?: string; at?: number }; internal?: boolean }
  check(
    'app chat (served): a device token posts one clean line in the room, as its own account (201)',
    chatPost.status === 201 && chatB.message?.author === addr && chatB.message?.body === `${chatLine} second line` && typeof chatB.message?.id === 'string' && chatB.internal === true,
    show(chatPost, chatB),
  )
  const chatAnon = await post('/api/app/chat', { symbol: 'BTC', body: 'gm', internalRun: true })
  const chatKey = await post('/api/app/chat', { symbol: 'BTC', body: 'gm', internalRun: true }, K)
  const chatSession = await post('/api/app/chat', { symbol: 'BTC', body: 'gm', internalRun: true }, S)
  check('app chat (served): no token, a yf_ key and a site session are all 401 there (a phone token only)', chatAnon.status === 401 && chatKey.status === 401 && chatSession.status === 401, `${chatAnon.status} ${chatKey.status} ${chatSession.status}`)
  const chatLong = await post('/api/app/chat', { symbol: 'BTC', body: 'x'.repeat(501), internalRun: true }, T1)
  const chatEmpty = await post('/api/app/chat', { symbol: 'BTC', body: '   ', internalRun: true }, T1)
  const chatNowhere = await post('/api/app/chat', { symbol: 'NOTAMARKETZZ', body: 'gm', internalRun: true }, T1)
  const chatPlain = await fetch(`${base}/api/app/chat`, { method: 'POST', headers: { 'content-type': 'text/plain', ...T1 }, body: JSON.stringify({ symbol: 'BTC', body: 'gm' }) })
  check(
    'app chat (served): over 500 characters, an empty line and a non-JSON body are 400; an uncharted symbol is 404',
    chatLong.status === 400 && chatEmpty.status === 400 && chatPlain.status === 400 && chatNowhere.status === 404,
    `${chatLong.status} ${chatEmpty.status} ${chatPlain.status} ${chatNowhere.status}`,
  )
  const chatSiteWrite = await post('/api/symbol-chat', { symbol: 'BTC', body: 'gm', internalRun: true }, T1)
  check("app chat (served): the site's own chat route still refuses a device token (401)", chatSiteWrite.status === 401, `${chatSiteWrite.status}`)
  const chatDelKey = await fetch(`${base}/api/app/chat?id=${chatB.message?.id}`, { method: 'DELETE', headers: K })
  const chatDelBad = await fetch(`${base}/api/app/chat?id=nope`, { method: 'DELETE', headers: T1 })
  const chatDel = await fetch(`${base}/api/app/chat?id=${chatB.message?.id}`, { method: 'DELETE', headers: T1 })
  const chatDelAgain = await fetch(`${base}/api/app/chat?id=${chatB.message?.id}`, { method: 'DELETE', headers: T1 })
  check(
    'app chat (served): the author takes its message down once (200, then 404); a yf_ key cannot (401); an unknown id is 404',
    chatDel.status === 200 && chatDelAgain.status === 404 && chatDelKey.status === 401 && chatDelBad.status === 404,
    `${chatDel.status} ${chatDelAgain.status} ${chatDelKey.status} ${chatDelBad.status}`,
  )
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
  const afterDelChat = await post('/api/app/chat', { symbol: 'BTC', body: 'gm', internalRun: true }, T2)
  check("app chat (served): a removed phone's token cannot post (401)", afterDelChat.status === 401, `${afterDelChat.status}`)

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

  await siweServedPins(check, base, { j, post, show })
}

// ── Wire B served (squad app-transact): /api/app/siwe/nonce + /api/app/siwe/token ──
// Throwaway viem keys only; the only thing signed is the app's SIWE message.
async function siweServedPins(
  check: Check,
  base: string,
  h: {
    j: (r: Response) => Promise<Record<string, unknown>>
    post: (path: string, body: unknown, headers?: Record<string, string>) => Promise<Response>
    show: (r: Response, b: unknown) => string
  },
) {
  const { j, post, show } = h
  const host = new URL(base).host
  const origin = new URL(base).origin
  const nonceFor = async (address: string) => {
    const r = await post('/api/app/siwe/nonce', { address })
    return { r, b: await j(r) }
  }
  const message = (account: PrivateKeyAccount, nonce: string, o: Partial<Parameters<typeof createSiweMessage>[0]> = {}) =>
    createSiweMessage({ address: account.address, chainId: 8453, domain: host, uri: origin, version: '1', nonce, statement: APP_SIWE_STATEMENT, issuedAt: new Date(), ...o })
  const redeem = async (signer: PrivateKeyAccount, msg: string, deviceName = 'Siwe phone') => {
    const r = await post('/api/app/siwe/token', { message: msg, signature: await signer.signMessage({ message: msg }), deviceName })
    return { r, b: await j(r) }
  }
  const isInvalid = (x: { r: Response; b: Record<string, unknown> }) => x.r.status === 400 && x.b.error === 'invalid_or_expired' && Object.keys(x.b).length === 1

  const a = privateKeyToAccount(generatePrivateKey())
  const b = privateKeyToAccount(generatePrivateKey())
  const addr = a.address.toLowerCase()

  const n1 = await nonceFor(a.address)
  check('siwe (served): nonce returns 48 hex and an expiry about 5 minutes out', n1.r.status === 200 && APP_SIWE_NONCE_RE.test(String(n1.b.nonce)) && Math.abs(Date.parse(String(n1.b.expiresAt)) - Date.now() - 300_000) < 15_000, show(n1.r, n1.b))
  const badAddr = await post('/api/app/siwe/nonce', { address: 'nope' })
  const noBody = await fetch(`${base}/api/app/siwe/nonce`, { method: 'POST', body: 'x' })
  check('siwe (served): nonce for a malformed address or no JSON is 400 bad_request', badAddr.status === 400 && (await j(badAddr)).error === 'bad_request' && noBody.status === 400)
  const nonce1 = String(n1.b.nonce)

  // Every refusal first, all with nonce1 — none of them may spend it.
  const wrongStatement = await redeem(a, message(a, nonce1, { statement: 'Sign in to Pantessa.' }))
  const wrongDomain = await redeem(a, message(a, nonce1, { domain: 'www.pantessa.com' === host ? 'evil.example' : 'www.pantessa.com' }))
  const wrongUri = await redeem(a, message(a, nonce1, { uri: 'https://evil.example' }))
  const wrongChain = await redeem(a, message(a, nonce1, { chainId: 1 }))
  const expiredMsg = await redeem(a, message(a, nonce1, { expirationTime: new Date(Date.now() - 1000) }))
  const badSig = await redeem(b, message(a, nonce1)) // a's message, signed by b
  const garbageSig = await post('/api/app/siwe/token', { message: message(a, nonce1), signature: '0x' + '11'.repeat(65), deviceName: 'x' })
  const garbageSigB = { r: garbageSig, b: await j(garbageSig) }
  const otherNonce = await redeem(b, message(b, nonce1)) // b signs its own message with a's nonce
  const unknownNonce = await redeem(a, message(a, generateAppSiweNonce()))
  const refusals = { wrongStatement, wrongDomain, wrongUri, wrongChain, expiredMsg, badSig, garbageSigB, otherNonce, unknownNonce }
  check(
    'siwe (served): wrong statement, domain, uri, chain, an expired message, a bad or foreign signature, another address\'s nonce and an unknown nonce all answer the same 400 { error: invalid_or_expired }',
    Object.values(refusals).every(isInvalid),
    Object.entries(refusals).map(([k, v]) => `${k}=${v.r.status}:${JSON.stringify(v.b)}`).join(' '),
  )
  // fix-web (finding 1): a stale or future Issued At is refused the same way, and does not spend the nonce.
  const staleIssued = await redeem(a, message(a, nonce1, { issuedAt: new Date(Date.now() - 11 * 60_000) }))
  const futureIssued = await redeem(a, message(a, nonce1, { issuedAt: new Date(Date.now() + 5 * 60_000) }))
  check('siwe (served): an app message issued over 10 minutes ago, or 5 minutes in the future, is 400 invalid_or_expired at /api/app/siwe/token', isInvalid(staleIssued) && isInvalid(futureIssued), `${show(staleIssued.r, staleIssued.b)} ${show(futureIssued.r, futureIssued.b)}`)

  // fix-web (finding 1): the app's message never signs anyone in to the site,
  // even with a fresh site nonce cookie carrying the message's own nonce.
  {
    const siteNonceRes = await fetch(`${base}/api/auth/nonce`)
    const siteCookie = getCookie(siteNonceRes, 'yf_siwe_nonce')
    const { nonce: siteNonce } = (await siteNonceRes.json()) as { nonce: string }
    const appMsg = message(a, siteNonce)
    const v = await fetch(`${base}/api/auth/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(siteCookie ? { cookie: siteCookie } : {}) },
      body: JSON.stringify({ message: appMsg, signature: await a.signMessage({ message: appMsg }) }),
    })
    const vB = await j(v)
    check('siwe (served): the app message + a fresh site nonce cookie at /api/auth/verify is refused (401, the bad-signature answer) and sets no session', v.status === 401 && vB.error === 'Signature verification failed.' && !getCookie(v, 'yf_session'), show(v, vB))
    const appNonceMsg = message(a, nonce1)
    const v2 = await fetch(`${base}/api/auth/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `yf_siwe_nonce=${nonce1}` },
      body: JSON.stringify({ message: appNonceMsg, signature: await a.signMessage({ message: appNonceMsg }) }),
    })
    check('siwe (served): the app message with a cookie set to its own app nonce is refused at /api/auth/verify (no session)', v2.status === 401 && !getCookie(v2, 'yf_session'), `${v2.status}`)
    const site = await signIn(base, a)
    check('siwe (served): a normal site sign-in (the harness message) still returns a session', /^yf_session=/.test(site))
  }

  const badShape = await post('/api/app/siwe/token', { message: 42, signature: 'zz' })
  check('siwe (served): token with a non-string message or a non-hex signature is 400 bad_request', badShape.status === 400 && (await j(badShape)).error === 'bad_request')

  const ok = await redeem(a, message(a, nonce1), '  Siwe phone 1 ')
  check('siwe (served): the right message, signed by its address, returns a yfa_ token, the lowercase address and a device id (the refusals above did not spend the nonce)', ok.r.status === 200 && DEVICE_TOKEN_RE.test(String(ok.b.token)) && ok.b.address === addr && typeof ok.b.deviceId === 'string', show(ok.r, { ...ok.b, token: String(ok.b.token).slice(0, 8) + '…' }))
  const reused = await redeem(a, message(a, nonce1))
  check('siwe (served): a spent nonce is refused the same way (400 invalid_or_expired)', isInvalid(reused), show(reused.r, reused.b))

  // Racing redemptions of one nonce: exactly one wins.
  const n2 = String((await nonceFor(a.address)).b.nonce)
  const m2 = message(a, n2)
  const sig2 = await a.signMessage({ message: m2 })
  const race = await Promise.all([1, 2, 3, 4].map(() => post('/api/app/siwe/token', { message: m2, signature: sig2, deviceName: 'Siwe race' })))
  check('siwe (served): four racing redemptions of one nonce: exactly one wins', race.filter((r) => r.status === 200).length === 1, race.map((r) => r.status).join(','))

  // Stale: move one of our own nonces into the past (TEST DB only).
  if (process.env.DATABASE_URL) {
    const { PrismaClient } = await import('@prisma/client')
    const prisma = new PrismaClient()
    try {
      const n3 = String((await nonceFor(a.address)).b.nonce)
      await prisma.appCode.updateMany({ where: { codeHash: codeHash('siwe', n3), kind: 'siwe' }, data: { expiresAt: new Date(Date.now() - 1000) } })
      const stale = await redeem(a, message(a, n3))
      check('siwe (served): a nonce past its 5 minutes is refused the same way', isInvalid(stale), show(stale.r, stale.b))
    } finally {
      await prisma.$disconnect()
    }
  } else console.log('  ⚪ siwe (served): stale-nonce pin skipped (no DATABASE_URL in this process)')

  // ── The token is the SAME read-only token ──
  const T = { authorization: `Bearer ${ok.b.token}` }
  const me = await fetch(`${base}/api/app/me`, { headers: T })
  const meB = (await j(me)) as { address?: string; device?: { name?: string } }
  check('siwe (served): /api/app/me reads with the SIWE-minted token (address, device name cleaned)', me.status === 200 && meB.address === addr && meB.device?.name === 'Siwe phone 1', show(me, meB))
  const reads = await Promise.all(['/api/intent-links', '/api/intent-links/handle', '/api/watchlists'].map((p) => fetch(`${base}${p}`, { headers: T })))
  check('siwe (served): the three reads (intent-links, intent-links/handle, watchlists) answer 200 with it', reads.every((r) => r.status === 200), reads.map((r) => r.status).join(','))
  const writes = await Promise.all([
    post('/api/intent-links', { ask: 'Buy $5 of ETH on Base' }, T),
    post('/api/intent-links/handle', { handle: `siwe${Date.now()}` }, T),
    post('/api/keys', { label: 'from a phone' }, T),
    post('/api/watchlists', { name: 'from a phone', symbols: ['BTC'] }, T),
    fetch(`${base}/api/watchlists`, { method: 'PATCH', headers: { 'content-type': 'application/json', ...T }, body: JSON.stringify({ id: 'x', name: 'y' }) }),
    fetch(`${base}/api/watchlists?id=x`, { method: 'DELETE', headers: T }),
    post('/api/app/authorize', { challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM' }, T),
    post('/api/app/pair', {}, T),
    fetch(`${base}/api/app/devices`, { headers: T }),
  ])
  check('siwe (served): every write route (intent-links, handle, keys, watchlists POST/PATCH/DELETE, authorize, pair, devices) answers 401 to it', writes.every((r) => r.status === 401), writes.map((r) => r.status).join(','))

  // ── The 10-phone cap, shared with the other two paths ──
  const capper = privateKeyToAccount(generatePrivateKey())
  const capStatuses: number[] = []
  for (let i = 0; i < MAX_DEVICES_PER_ACCOUNT; i++) {
    const n = String((await nonceFor(capper.address)).b.nonce)
    capStatuses.push((await redeem(capper, message(capper, n), `Cap ${i + 1}`)).r.status)
  }
  const n11 = String((await nonceFor(capper.address)).b.nonce)
  const eleventh = await redeem(capper, message(capper, n11), 'Cap 11')
  check('siwe (served): ten phones by SIWE, then the 11th is 400 too_many_devices', capStatuses.every((s) => s === 200) && eleventh.r.status === 400 && eleventh.b.error === 'too_many_devices', `${capStatuses.join(',')} | ${show(eleventh.r, eleventh.b)}`)
  // The cap holds across paths: the pair route sees the SIWE-minted phones.
  const C = { cookie: await signIn(base, capper) }
  const capPair = await post('/api/app/pair', {}, C)
  check('siwe (served): SIWE-minted phones count toward the same cap (pair at 10 answers 400 too_many_devices)', capPair.status === 400 && (await j(capPair)).error === 'too_many_devices', `${capPair.status}`)
  const list = (await j(await fetch(`${base}/api/app/devices`, { headers: C }))) as { devices?: { id: string }[] }
  await fetch(`${base}/api/app/devices/${list.devices?.[0]?.id}`, { method: 'DELETE', headers: C })
  const kept = await redeem(capper, message(capper, n11), 'Cap later')
  check('siwe (served): a nonce refused for too_many_devices was not spent (works once a phone is removed)', kept.r.status === 200, show(kept.r, { ...kept.b, token: String(kept.b.token).slice(0, 8) + '…' }))
  const all = (await j(await fetch(`${base}/api/app/devices`, { headers: C }))) as { devices?: { id: string }[] }
  for (const d of all.devices ?? []) await fetch(`${base}/api/app/devices/${d.id}`, { method: 'DELETE', headers: C })

  // A stranger minting nonces for an address does not touch that account's code window.
  const victim = privateKeyToAccount(generatePrivateKey())
  for (let i = 0; i < CODE_MINTS_PER_WINDOW + 5; i++) await nonceFor(victim.address)
  const victimPair = await post('/api/app/pair', {}, { cookie: await signIn(base, victim) })
  check('siwe (served): 25 nonces minted by a stranger for an address leave its own code window open (pair still 200)', victimPair.status === 200, `${victimPair.status}`)

  // ── Rate limits: nonce 20 per IP per 10 minutes; token shares /api/app/token's 10 ──
  const ip = `198.51.100.${1 + Math.floor(Math.random() * 254)}`
  const ns: number[] = []
  for (let i = 0; i < SIWE_NONCE_TRIES_PER_WINDOW + 1; i++) ns.push((await post('/api/app/siwe/nonce', { address: victim.address }, { 'x-real-ip': ip })).status)
  check('siwe (served): the 21st nonce from one IP in 10 minutes is 429 rate_limited', ns.slice(0, SIWE_NONCE_TRIES_PER_WINDOW).every((s) => s === 200) && ns[SIWE_NONCE_TRIES_PER_WINDOW] === 429, ns.join(','))
  const ip2 = `198.51.100.${1 + Math.floor(Math.random() * 254)}`
  const ts: number[] = []
  let last: Record<string, unknown> = {}
  for (let i = 0; i < TOKEN_TRIES_PER_WINDOW + 1; i++) {
    const r = await post('/api/app/siwe/token', { message: 'x', signature: '0x00', deviceName: 'x' }, { 'x-real-ip': ip2 })
    ts.push(r.status)
    last = await j(r)
  }
  check('siwe (served): the 11th token try from one IP is 429 rate_limited (the /api/app/token fence)', ts.slice(0, TOKEN_TRIES_PER_WINDOW).every((s) => s === 400) && ts[TOKEN_TRIES_PER_WINDOW] === 429 && last.error === 'rate_limited', ts.join(','))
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
