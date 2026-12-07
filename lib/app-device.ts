// The iPhone app's read-only device token (squad ios-connect, 2026-11-30).
//
// A phone never holds a key that can act. It holds `yfa_` + 64 hex: a token
// that reads the account's identity and link stats and nothing else. Only its
// sha256 is stored (app_devices). Two ways to get one, both one-use codes in
// app_codes:
//   - sign in on the phone: /app/connect → POST /api/app/authorize mints a
//     64-hex code bound to a PKCE S256 challenge (2 minutes);
//   - pair with a computer: POST /api/app/pair mints an 8-character code from
//     PAIR_ALPHABET (5 minutes), shown as XXXX-XXXX.
//   - sign a message in the app's own wallet: POST /api/app/siwe/nonce mints
//     a one-use nonce for an address (5 minutes, kind 'siwe');
//     POST /api/app/siwe/token checks the EIP-4361 message (lib/app-siwe),
//     verifies the signature and spends the nonce here (redeemCode).
// POST /api/app/token spends either code in ONE statement (UPDATE … WHERE
// used_at IS NULL, then INSERT the device from what it returned), so a second
// use finds nothing.
//
// Where a yfa_ token is accepted: getReadAddress (the GET handlers of
// /api/intent-links and /api/intent-links/handle) and /api/app/me. It never
// passes lib/api-key getAuthAddress, whose Bearer pattern is `yf_` + hex, so
// every write route refuses it. Minting another device (authorize, pair,
// devices) takes the SIWE session ONLY.
//
// ONE EXCEPTION (2026-12-07): /api/app/chat. A phone may post a message in a
// market's open chat as its account, and take its own message down. That is
// words under the account's name, never money, a link, a key or a setting,
// and the pages that hand out a token say so (READ_ONLY_PROMISE). A second
// write for this token is a new decision, not a pattern to copy.
//
// The pure half (generation, hashing, normalising, PKCE) has no database and
// is pinned directly by scripts/ios-connect-server-pins.ts.

import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'
import type { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { getSessionAddress } from '@/lib/auth'
import { getBearerAddress } from '@/lib/api-key'
import { hashIp } from '@/lib/turn-limits'

// ── Pure ───────────────────────────────────────────────────────────────────

export const DEVICE_TOKEN_PREFIX = 'yfa_'
export const DEVICE_TOKEN_RE = /^yfa_[0-9a-f]{64}$/
/** No 0 O 1 I L U: nothing a person can misread off a screen. */
export const PAIR_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
export const PAIR_CODE_LENGTH = 8
export const PAIR_CODE_TTL_MS = 5 * 60 * 1000
export const SIGNIN_CODE_TTL_MS = 2 * 60 * 1000
export const SIGNIN_CODE_RE = /^[0-9a-f]{64}$/
/** base64url(sha256(x)) without padding is always 43 characters. */
export const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/
/** RFC 7636 §4.1: 43 to 128 unreserved characters. */
export const PKCE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/
export const DEVICE_NAME_MAX = 40
export const DEVICE_NAME_DEFAULT = 'iPhone'
/** POST /api/app/token: tries per IP per window. Pair codes are short. */
export const TOKEN_TRIES_PER_WINDOW = 10
export const TOKEN_WINDOW_MS = 10 * 60 * 1000
/** POST /api/app/token: failed pair-code tries from ALL addresses together per
 *  window. Far above any real launch; at this rate 30^8 codes are out of reach.
 *  Sign-in codes (64 hex plus a PKCE verifier) stay outside it. */
export const PAIR_FAILS_GLOBAL_PER_WINDOW = 300
/** Live (not revoked) phones one account may hold. */
export const MAX_DEVICES_PER_ACCOUNT = 10
/** Codes (sign-in and pair together) one account may mint per window. */
export const CODE_MINTS_PER_WINDOW = 20
export const CODE_MINT_WINDOW_MS = 10 * 60 * 1000

export function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex')
}

/** A fresh device token. The plaintext goes to the phone once and is never stored. */
export function generateDeviceToken(): { token: string; hash: string } {
  const token = DEVICE_TOKEN_PREFIX + randomBytes(32).toString('hex')
  return { token, hash: sha256Hex(token) }
}

/** A fresh sign-in code: 64 lowercase hex. */
export function generateSigninCode(): string {
  return randomBytes(32).toString('hex')
}

/** A fresh pair code, 8 characters from PAIR_ALPHABET, no dash. */
export function generatePairCode(): string {
  let out = ''
  for (let i = 0; i < PAIR_CODE_LENGTH; i++) out += PAIR_ALPHABET[randomInt(PAIR_ALPHABET.length)]
  return out
}

/** How a pair code is shown: XXXX-XXXX. */
export function formatPairCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

/** A typed or scanned pair code in canonical form (8 upper-case alphabet
 *  characters), or null. Accepts any case, with or without the dash, and
 *  ignores spaces. Never "fixes" a look-alike (0 → O): an ambiguous character
 *  is simply not a code. */
export function normalizePairCode(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const s = input.replace(/[\s-]/g, '').toUpperCase()
  if (s.length !== PAIR_CODE_LENGTH) return null
  for (const ch of s) if (!PAIR_ALPHABET.includes(ch)) return null
  return s
}

/** A sign-in code in canonical form (lowercase), or null. */
export function normalizeSigninCode(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const s = input.trim().toLowerCase()
  return SIGNIN_CODE_RE.test(s) ? s : null
}

/** What is stored for a code: kind-scoped so a pair code can never collide with a sign-in code. */
export function codeHash(kind: 'signin' | 'pair' | 'siwe', canonical: string): string {
  return sha256Hex(`${kind}:${canonical}`)
}

/** base64url(sha256(verifier)), no padding: the S256 challenge. */
export function pkceChallengeOf(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url')
}

/** True when `verifier` is well formed and hashes to `challenge` (constant time). */
export function pkceMatches(verifier: unknown, challenge: unknown): boolean {
  if (typeof verifier !== 'string' || typeof challenge !== 'string') return false
  if (!PKCE_VERIFIER_RE.test(verifier) || !PKCE_CHALLENGE_RE.test(challenge)) return false
  const a = Buffer.from(pkceChallengeOf(verifier))
  const b = Buffer.from(challenge)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Trimmed, at most 40 characters; "iPhone" when empty. Control characters
 *  and line/paragraph separators become spaces; invisible format characters
 *  (Unicode Cf: bidi controls, zero-width marks) are dropped. */
export function cleanDeviceName(input: unknown): string {
  if (typeof input !== 'string') return DEVICE_NAME_DEFAULT
  const s = input
    .replace(/[\p{Cc}\u2028\u2029]/gu, ' ')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  return s ? [...s].slice(0, DEVICE_NAME_MAX).join('').trim() : DEVICE_NAME_DEFAULT
}

/** The device token in an Authorization header, or null. Only `yfa_` + 64 lowercase hex. */
export function deviceTokenFromHeader(header: string | null | undefined): string | null {
  const m = /^Bearer\s+(\S+)$/.exec((header ?? '').trim())
  return m && DEVICE_TOKEN_RE.test(m[1]) ? m[1] : null
}

/** Start of the fixed 10-minute window `now` falls in. */
export function tokenWindowStart(now = new Date()): Date {
  return new Date(Math.floor(now.getTime() / TOKEN_WINDOW_MS) * TOKEN_WINDOW_MS)
}

/** The 64-bit network prefix of an IPv6 address (one home line or one server
 *  owns a whole /64), or null when `ip` is not IPv6. An IPv4-mapped address is
 *  not a prefix: it is returned as its IPv4 form. */
export function ipv6Prefix64(ip: string): string | null {
  const bare = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase()
  if (!isIPv6(bare)) return null
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(bare)
  if (mapped && isIPv4(mapped[1])) return mapped[1]
  // Expand "::" and any trailing dotted quad into eight hextets.
  let s = bare
  const quad = /(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (quad) {
    const [a, b, c, d] = quad[1].split('.').map(Number)
    s = s.slice(0, -quad[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head, tail] = s.includes('::') ? s.split('::') : [s, null]
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const groups = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t]
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64'
}

const LOOPBACK_IPS = new Set(['::1', '127.0.0.1', '::ffff:127.0.0.1'])

/** The /api/app/token fence key for a request, or null when it is exempt.
 *  IPv6 is keyed by its /64. Loopback (and no address at all) is exempt only
 *  off Vercel, i.e. local dev and the harness; on Vercel every request is
 *  counted, a loopback-looking or missing header included. */
export function tokenFenceIp(headers: Headers, onVercel = !!process.env.VERCEL): string | null {
  const real = headers.get('x-real-ip')?.trim()
  const first = real || headers.get('x-forwarded-for')?.split(',')[0]?.trim() || ''
  if (!first || LOOPBACK_IPS.has(first)) return onVercel ? first || 'unknown' : null
  return ipv6Prefix64(first) ?? first
}

/** A content type that is JSON (any parameters after `;` ignored). */
export function isJsonContentType(ct: string | null | undefined): boolean {
  return (ct ?? '').split(';')[0].trim().toLowerCase() === 'application/json'
}

/** The request's own origin, from the host it was sent to. */
export function ownOrigin(headers: Headers, fallbackProto: string): string | null {
  const host = (headers.get('x-forwarded-host') ?? headers.get('host'))?.split(',')[0]?.trim()
  if (!host) return null
  const proto = (headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || fallbackProto).replace(/:$/, '')
  return `${proto}://${host}`.toLowerCase()
}

/** Session-only POSTs that mint codes take JSON from our own pages: the
 *  content type must be JSON, and an Origin header, when sent, must be this
 *  site. True when the request passes. */
export function sameOriginJson(headers: Headers, fallbackProto: string): boolean {
  if (!isJsonContentType(headers.get('content-type'))) return false
  const origin = headers.get('origin')
  if (origin === null) return true
  const own = ownOrigin(headers, fallbackProto)
  return !!own && origin.trim().toLowerCase() === own
}

export type AppErrorCode = 'unauthorized' | 'invalid_or_expired' | 'bad_request' | 'rate_limited' | 'not_found' | 'too_many_devices'
export const appError = (error: AppErrorCode) => ({ error })

// ── Database ───────────────────────────────────────────────────────────────

export interface AppDeviceInfo {
  id: string
  address: string
  name: string
  createdAt: Date
}

/** The live (not revoked) device behind `Authorization: Bearer yfa_…`, or null. Touches lastUsedAt. */
export async function getDevice(req: NextRequest): Promise<AppDeviceInfo | null> {
  const token = deviceTokenFromHeader(req.headers.get('authorization'))
  if (!token) return null
  const row = await prisma.appDevice.findUnique({ where: { tokenHash: sha256Hex(token) } })
  if (!row || row.revokedAt) return null
  prisma.appDevice
    .update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {}) // telemetry only
  return { id: row.id, address: row.ownerAddress.toLowerCase(), name: row.name, createdAt: row.createdAt }
}

/** The wallet a live device token reads for, or null. */
export async function getDeviceAddress(req: NextRequest): Promise<string | null> {
  return (await getDevice(req))?.address ?? null
}

/** Who may READ: SIWE session, else a `yf_` key, else a `yfa_` device token.
 *  For GET handlers only. A write route keeps lib/api-key getAuthAddress. */
export async function getReadAddress(req: NextRequest): Promise<string | null> {
  return (await getSessionAddress()) ?? (await getBearerAddress(req)) ?? (await getDeviceAddress(req))
}

/** Bump this IP's /api/app/token window; true when it is over the cap.
 *  Shares the unsigned_turn_windows table with lib/turn-limits (its own
 *  `at:` keys, 10-minute window starts). IPv6 counts by /64; loopback is
 *  exempt off Vercel only (tokenFenceIp); a store hiccup fails open. */
export async function bumpAndCheckTokenTry(headers: Headers, now = new Date()): Promise<boolean> {
  const ip = tokenFenceIp(headers)
  if (!ip) return false
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${`at:${hashIp(ip)}`}, ${tokenWindowStart(now)}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > TOKEN_TRIES_PER_WINDOW
  } catch {
    return false
  }
}

const PAIR_FAIL_KEY = 'at:pair-fail'

/** True when failed pair-code tries from all addresses together have reached
 *  the window's cap: pair redemption then answers 429 until the window ends.
 *  Fails open on a store hiccup (the redemption needs the same store). */
export async function pairFenceClosed(now = new Date()): Promise<boolean> {
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      SELECT count FROM unsigned_turn_windows WHERE key = ${PAIR_FAIL_KEY} AND window_start = ${tokenWindowStart(now)}
    `
    return Number(rows[0]?.count ?? 0) >= PAIR_FAILS_GLOBAL_PER_WINDOW
  } catch {
    return false
  }
}

/** Count one failed pair-code try against the global window. */
export async function bumpPairFail(now = new Date()): Promise<void> {
  try {
    await prisma.$executeRaw`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${PAIR_FAIL_KEY}, ${tokenWindowStart(now)}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
    `
  } catch {
    /* fail open */
  }
}

/** How many live (not revoked) phones the account holds. */
export async function liveDeviceCount(ownerAddress: string): Promise<number> {
  return prisma.appDevice.count({ where: { ownerAddress: ownerAddress.toLowerCase(), revokedAt: null } })
}

/** Why an account may not mint a code right now, or null when it may:
 *  it holds MAX_DEVICES_PER_ACCOUNT phones already, or it minted
 *  CODE_MINTS_PER_WINDOW codes in the last 10 minutes. */
export async function mintRefusal(ownerAddress: string): Promise<'too_many_devices' | 'rate_limited' | null> {
  const owner = ownerAddress.toLowerCase()
  if ((await liveDeviceCount(owner)) >= MAX_DEVICES_PER_ACCOUNT) return 'too_many_devices'
  // SIWE nonces (kind 'siwe') are minted without a session, for any address:
  // counting them here would let a stranger fill another account's window.
  const recent = await prisma.appCode.count({
    where: { ownerAddress: owner, kind: { in: ['signin', 'pair'] }, createdAt: { gt: new Date(Date.now() - CODE_MINT_WINDOW_MS) } },
  })
  return recent >= CODE_MINTS_PER_WINDOW ? 'rate_limited' : null
}

/** Store a fresh code. Retries on the (vanishingly rare) hash collision. */
async function insertCode(
  kind: 'signin' | 'pair',
  ownerAddress: string,
  extra: { challenge?: string; deviceName?: string | null },
): Promise<{ id: string; code: string; expiresAt: Date }> {
  const ttl = kind === 'pair' ? PAIR_CODE_TTL_MS : SIGNIN_CODE_TTL_MS
  // Housekeeping: spent and expired codes are dead after minutes; drop any
  // older than a day. Cheap, and never in the way of the mint.
  await prisma.$executeRaw`DELETE FROM app_codes WHERE created_at < now() - interval '1 day'`.catch(() => {})
  for (let attempt = 0; ; attempt++) {
    const code = kind === 'pair' ? generatePairCode() : generateSigninCode()
    const expiresAt = new Date(Date.now() + ttl)
    try {
      const row = await prisma.appCode.create({
        data: {
          id: randomUUID(),
          kind,
          codeHash: codeHash(kind, code),
          ownerAddress: ownerAddress.toLowerCase(),
          challenge: extra.challenge ?? null,
          deviceName: extra.deviceName ?? null,
          expiresAt,
        },
      })
      return { id: row.id, code, expiresAt }
    } catch (e) {
      if (attempt < 3 && (e as { code?: string })?.code === 'P2002') continue
      throw e
    }
  }
}

export async function createSigninCode(ownerAddress: string, challenge: string, deviceName: string | null) {
  return insertCode('signin', ownerAddress, { challenge, deviceName })
}

export async function createPairCode(ownerAddress: string) {
  const r = await insertCode('pair', ownerAddress, {})
  return { pairId: r.id, code: formatPairCode(r.code), expiresAt: r.expiresAt }
}

/** Spend a code and create its device in ONE statement. The UPDATE only
 *  matches an unused, unexpired code (and, for a sign-in code, the challenge
 *  the verifier hashes to), so a second use, a wrong verifier, an expired or
 *  an unknown code all find no row: null.
 *  An account at MAX_DEVICES_PER_ACCOUNT gets 'too_many_devices' and the code
 *  stays unspent. The count and the insert run under a per-account advisory
 *  lock, so racing redemptions cannot pass the cap together. */
export async function redeemCode(
  input:
    | { kind: 'signin'; code: string; verifier: string }
    | { kind: 'pair'; code: string }
    | { kind: 'siwe'; code: string; address: string },
  deviceName: string | null,
): Promise<{ token: string; address: string; deviceId: string } | 'too_many_devices' | null> {
  const hash = codeHash(input.kind, input.code)
  const challenge = input.kind === 'signin' ? pkceChallengeOf(input.verifier) : null
  // A SIWE nonce is bound to the address it was minted for: the signed
  // message's address must be that one, or the nonce is simply not found.
  const mustOwn = input.kind === 'siwe' ? input.address.toLowerCase() : null
  const owner = await prisma.$queryRaw<{ owner_address: string }[]>`
    SELECT owner_address FROM app_codes
     WHERE code_hash = ${hash} AND kind = ${input.kind} AND used_at IS NULL AND expires_at > now()
       AND (${mustOwn}::text IS NULL OR owner_address = ${mustOwn}::text)
  `
  if (!owner[0]) return null
  const ownerAddress = owner[0].owner_address.toLowerCase()
  const deviceId = randomUUID()
  const { token, hash: tokenHash } = generateDeviceToken()
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`app-devices:${ownerAddress}`}::text))`
    const live = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM app_devices WHERE owner_address = ${ownerAddress} AND revoked_at IS NULL
    `
    if (Number(live[0]?.n ?? 0) >= MAX_DEVICES_PER_ACCOUNT) return 'too_many_devices' as const
    const rows = await tx.$queryRaw<{ id: string; owner_address: string }[]>`
    WITH spent AS (
      UPDATE app_codes
         SET used_at = now(), device_id = ${deviceId}, device_name = COALESCE(${deviceName}::text, device_name, ${DEVICE_NAME_DEFAULT})
       WHERE code_hash = ${hash}
         AND kind = ${input.kind}
         AND used_at IS NULL
         AND expires_at > now()
         AND (${challenge}::text IS NULL OR challenge = ${challenge}::text)
         AND (${mustOwn}::text IS NULL OR owner_address = ${mustOwn}::text)
      RETURNING owner_address, device_name
    )
    INSERT INTO app_devices (id, owner_address, name, token_hash, created_at)
    SELECT ${deviceId}, owner_address, device_name, ${tokenHash}, now() FROM spent
    RETURNING id, owner_address
  `
    const row = rows[0]
    if (!row) return null
    return { token, address: row.owner_address.toLowerCase(), deviceId: row.id }
  })
}

/** Status of a pair code its owner minted, or null when it is not theirs. */
export async function pairStatus(
  pairId: string,
  ownerAddress: string,
): Promise<{ status: 'waiting' | 'paired' | 'expired'; deviceName?: string } | null> {
  const row = await prisma.appCode.findUnique({ where: { id: pairId } })
  if (!row || row.kind !== 'pair' || row.ownerAddress !== ownerAddress.toLowerCase()) return null
  if (row.usedAt) return { status: 'paired', deviceName: row.deviceName ?? DEVICE_NAME_DEFAULT }
  if (row.expiresAt.getTime() <= Date.now()) return { status: 'expired' }
  return { status: 'waiting' }
}

/** Revoke a live device. `ownerAddress` scopes it to its owner. True when a row changed. */
export async function revokeDevice(id: string, ownerAddress: string): Promise<boolean> {
  const r = await prisma.appDevice.updateMany({
    where: { id, ownerAddress: ownerAddress.toLowerCase(), revokedAt: null },
    data: { revokedAt: new Date() },
  })
  return r.count === 1
}

export async function listDevices(ownerAddress: string) {
  return prisma.appDevice.findMany({
    where: { ownerAddress: ownerAddress.toLowerCase(), revokedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, name: true, createdAt: true, lastUsedAt: true },
  })
}
