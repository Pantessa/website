// A phone token from a signed message (squad app-transact, wire B).
//
// For a wallet that lives IN the app: no web page at all. The phone asks for
// a nonce for its address (POST /api/app/siwe/nonce), signs an EIP-4361
// message carrying it (personal_sign), and swaps message + signature for the
// SAME read-only `yfa_` device token the other two paths mint
// (POST /api/app/siwe/token). Nonces live in app_codes (kind 'siwe', the
// kind-scoped sha256 in code_hash, owner_address = the address), five
// minutes, one use; lib/app-device redeemCode spends one and creates the
// device in one transaction under the per-account lock and the 10-phone cap.
//
// Signing this message never gives a phone write access: the token still
// passes only getReadAddress.
//
// The pure half (statement, message checks, nonce shape) has no database and
// is pinned directly by scripts/ios-connect-server-pins.ts.

import { randomBytes } from 'node:crypto'
import { parseSiweMessage } from 'viem/siwe'
import { randomUUID } from 'node:crypto'
import prisma from '@/lib/db'
import { codeHash, tokenFenceIp, tokenWindowStart } from '@/lib/app-device'
import { hashIp } from '@/lib/turn-limits'

// ── Pure ───────────────────────────────────────────────────────────────────

/** The statement the phone signs, exactly. Anything else is refused. */
export const APP_SIWE_STATEMENT =
  'Connect this iPhone to Pantessa. This lets the app read your account. It cannot trade or move money on its own.'
export const APP_SIWE_CHAIN_ID = 8453
export const APP_SIWE_NONCE_TTL_MS = 5 * 60 * 1000
/** Our nonces: 48 lowercase hex (EIP-4361 wants at least 8 alphanumerics). */
export const APP_SIWE_NONCE_RE = /^[0-9a-f]{48}$/
/** A real message is a few hundred characters; refuse anything far beyond. */
export const APP_SIWE_MESSAGE_MAX = 2048
/** POST /api/app/siwe/nonce: mints per IP (IPv6 by /64) per 10-minute window. */
export const SIWE_NONCE_TRIES_PER_WINDOW = 20
/** The message's `Issued At` must be this recent (the nonce lives 5 minutes). */
export const APP_SIWE_ISSUED_MAX_AGE_MS = 10 * 60 * 1000
/** Clock skew allowed for an `Issued At` a little in the future. */
export const APP_SIWE_ISSUED_SKEW_MS = 60 * 1000

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/

export function generateAppSiweNonce(): string {
  return randomBytes(24).toString('hex')
}

export type AppSiweCheck =
  | { ok: true; address: string; nonce: string }
  | { ok: false; why: 'unparsable' | 'statement' | 'domain' | 'uri' | 'chain' | 'version' | 'nonce' | 'address' | 'expired' | 'not_yet' | 'issued_at' }

/**
 * Everything about the message that needs no database and no signature:
 * the exact statement, domain = the request's own host, uri = its origin,
 * chain 8453, version 1, a nonce of our shape, a valid address, and any
 * expirationTime / notBefore honoured. The caller still verifies the
 * signature (lib/auth verifySiweMessage) and spends the nonce for THIS
 * address (redeemCode). `why` is for logs and pins only; the route answers
 * every failure with the same 400 invalid_or_expired.
 */
export function checkAppSiweMessage(message: unknown, ctx: { host: string; origin: string; now?: Date }): AppSiweCheck {
  if (typeof message !== 'string' || message.length === 0 || message.length > APP_SIWE_MESSAGE_MAX) return { ok: false, why: 'unparsable' }
  let m: ReturnType<typeof parseSiweMessage>
  try {
    m = parseSiweMessage(message)
  } catch {
    return { ok: false, why: 'unparsable' }
  }
  const now = ctx.now ?? new Date()
  if (!m.address || !ADDR_RE.test(m.address)) return { ok: false, why: 'address' }
  if (m.statement !== APP_SIWE_STATEMENT) return { ok: false, why: 'statement' }
  if (!m.domain || m.domain.toLowerCase() !== ctx.host.toLowerCase()) return { ok: false, why: 'domain' }
  if (!m.uri || m.uri.toLowerCase() !== ctx.origin.toLowerCase()) return { ok: false, why: 'uri' }
  if (m.chainId !== APP_SIWE_CHAIN_ID) return { ok: false, why: 'chain' }
  if (m.version !== '1') return { ok: false, why: 'version' }
  if (!m.nonce || !APP_SIWE_NONCE_RE.test(m.nonce)) return { ok: false, why: 'nonce' }
  // Issued At is required, within the last 10 minutes and not beyond a small
  // skew in the future: a signed message is never a lasting credential.
  const issued = m.issuedAt?.getTime()
  if (issued === undefined || !Number.isFinite(issued)) return { ok: false, why: 'issued_at' }
  if (issued < now.getTime() - APP_SIWE_ISSUED_MAX_AGE_MS || issued > now.getTime() + APP_SIWE_ISSUED_SKEW_MS) return { ok: false, why: 'issued_at' }
  if (m.expirationTime && !(m.expirationTime.getTime() > now.getTime())) return { ok: false, why: 'expired' }
  if (m.notBefore && m.notBefore.getTime() > now.getTime()) return { ok: false, why: 'not_yet' }
  return { ok: true, address: m.address.toLowerCase(), nonce: m.nonce }
}

// ── Database ───────────────────────────────────────────────────────────────

/** A fresh one-use nonce for `address`, five minutes. */
export async function createAppSiweNonce(address: string): Promise<{ nonce: string; expiresAt: Date }> {
  await prisma.$executeRaw`DELETE FROM app_codes WHERE created_at < now() - interval '1 day'`.catch(() => {})
  for (let attempt = 0; ; attempt++) {
    const nonce = generateAppSiweNonce()
    const expiresAt = new Date(Date.now() + APP_SIWE_NONCE_TTL_MS)
    try {
      await prisma.appCode.create({
        data: { id: randomUUID(), kind: 'siwe', codeHash: codeHash('siwe', nonce), ownerAddress: address.toLowerCase(), expiresAt },
      })
      return { nonce, expiresAt }
    } catch (e) {
      if (attempt < 3 && (e as { code?: string })?.code === 'P2002') continue
      throw e
    }
  }
}

/** Bump this IP's nonce window; true when it is over the cap. Same table and
 *  same exemptions as the /api/app/token fence (its own `an:` keys). */
export async function bumpAndCheckSiweNonceTry(headers: Headers, now = new Date()): Promise<boolean> {
  const ip = tokenFenceIp(headers)
  if (!ip) return false
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${`an:${hashIp(ip)}`}, ${tokenWindowStart(now)}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > SIWE_NONCE_TRIES_PER_WINDOW
  } catch {
    return false
  }
}
