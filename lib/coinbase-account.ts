// ─────────────────────────────────────────────────────────────────────────
//  THE DIAL · the Coinbase account, the pure half (2026-12-08).
//
//  Coinbase is a custodial venue: the money stays in the person's Coinbase
//  account and an API key says what a caller may do with it. Two rules of
//  Coinbase's own shape this file:
//
//    1. An API key is for the key owner's OWN account. A third party that
//       acts for other people's accounts does it through Coinbase's OAuth,
//       which Coinbase opens to approved apps only. So this reads ONE key,
//       the site owner's, from the server's environment. There is no door
//       here for a visitor to hand over a key.
//    2. A key carries three permissions: view, trade, transfer. Transfer
//       moves money out. A key that can transfer is refused outright, before
//       any balance is read: the most this site may ever be able to do on a
//       Coinbase account is trade inside it.
//
//  Everything here is pure (no env, no network), so the pins check it with a
//  throwaway key. The I/O half is lib/coinbase-account-server.ts. Nothing in
//  either half places, changes or cancels an order.
// ─────────────────────────────────────────────────────────────────────────

/** `organizations/{org_id}/apiKeys/{key_id}`: the name Coinbase prints beside the key. */
export const CB_KEY_NAME_RE = /^organizations\/[0-9a-fA-F-]{8,}\/apiKeys\/[0-9a-fA-F-]{8,}$/

/** Coinbase App and Advanced Trade take ECDSA keys only (ES256). */
const CB_PEM_RE = /^-----BEGIN (EC )?PRIVATE KEY-----[\s\S]+-----END (EC )?PRIVATE KEY-----\s*$/

export const CB_API_HOST = 'api.coinbase.com'
export const CB_JWT_SECONDS = 120

/** An env value keeps its line breaks as the two characters `\n`. */
export function cbNormalizePem(raw: string | undefined | null): string {
  return (raw ?? '').replace(/\\n/g, '\n').trim()
}

export type CbKeyState = 'off' | 'malformed' | 'ready'

/** Is there a key to try at all? Says nothing about what the key may do. */
export function cbKeyState(name: string | undefined | null, pem: string | undefined | null): { state: CbKeyState; why: string | null } {
  const n = (name ?? '').trim()
  const p = cbNormalizePem(pem)
  if (!n && !p) return { state: 'off', why: null }
  if (!n || !p) return { state: 'malformed', why: 'Half a key is set. Both the key name and the private key are needed.' }
  if (!CB_KEY_NAME_RE.test(n)) return { state: 'malformed', why: 'The key name is not in Coinbase’s form: organizations/…/apiKeys/…' }
  if (!CB_PEM_RE.test(p)) return { state: 'malformed', why: 'The private key is not an ECDSA key in PEM form. Coinbase’s trading API does not take Ed25519 keys.' }
  return { state: 'ready', why: null }
}

/** The last four characters of the key id: enough to tell two keys apart, useless to anyone else. */
export function cbKeyTail(name: string): string {
  return name.trim().slice(-4)
}

/** The claims Coinbase asks for. `uri` is METHOD, a space, host and path: no scheme, no query. */
export function cbJwtParts(keyName: string, method: string, path: string, nowSec: number, nonce: string) {
  const bare = path.split('?')[0]
  return {
    header: { alg: 'ES256' as const, typ: 'JWT' as const, kid: keyName, nonce },
    payload: { sub: keyName, iss: 'cdp', nbf: nowSec, exp: nowSec + CB_JWT_SECONDS, uri: `${method.toUpperCase()} ${CB_API_HOST}${bare}` },
  }
}

export interface CbPermissions {
  can_view?: boolean
  can_trade?: boolean
  can_transfer?: boolean
  portfolio_uuid?: string
  portfolio_type?: string
}

export interface CbVerdict {
  ok: boolean
  canTrade: boolean
  refusal: string | null
}

/**
 * What the key may do decides whether it is used at all. Anything that is not
 * a plain `false` on transfer counts as "can transfer": a missing field is
 * never read as safe.
 */
export function cbVerdict(p: CbPermissions | null | undefined): CbVerdict {
  if (!p || typeof p !== 'object') return { ok: false, canTrade: false, refusal: 'Coinbase did not say what this key may do, so it is not used.' }
  if (p.can_transfer !== false) {
    return { ok: false, canTrade: false, refusal: 'This key can move money out of the account, so it is not used. Make a key with View and Trade only.' }
  }
  if (p.can_view !== true) return { ok: false, canTrade: false, refusal: 'This key cannot view the account. Make a key with View and Trade.' }
  return { ok: true, canTrade: p.can_trade === true, refusal: null }
}

export interface CbAccount {
  currency?: string
  available_balance?: { value?: string; currency?: string }
  hold?: { value?: string; currency?: string }
  active?: boolean
  type?: string
}

export interface CbHolding {
  coin: string
  available: number
  onHold: number
}

const num = (v: unknown): number => {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Dollars and dollar coins both count as cash on this venue. */
export const CB_CASH = ['USD', 'USDC'] as const

/**
 * What the account holds of the basket, and its cash. A coin the account does
 * not hold is listed at zero, so the list always matches the basket asked for.
 */
export function cbHoldings(accounts: CbAccount[], coins: string[]): { coins: CbHolding[]; cash: CbHolding[] } {
  const by = new Map<string, CbHolding>()
  for (const a of accounts) {
    const cur = (a.currency ?? '').toUpperCase()
    if (!cur || a.active === false) continue
    const h = by.get(cur) ?? { coin: cur, available: 0, onHold: 0 }
    h.available += num(a.available_balance?.value)
    h.onHold += num(a.hold?.value)
    by.set(cur, h)
  }
  const pick = (c: string): CbHolding => by.get(c.toUpperCase()) ?? { coin: c.toUpperCase(), available: 0, onHold: 0 }
  return { coins: coins.map(pick), cash: CB_CASH.map(pick) }
}

export type CbAccountAnswer =
  | { state: 'off' }
  | { state: 'malformed'; why: string }
  | { state: 'refused'; keyTail: string; why: string }
  | { state: 'unreachable'; keyTail: string; why: string }
  | { state: 'ok'; keyTail: string; canTrade: boolean; portfolioType: string | null; coins: CbHolding[]; cash: CbHolding[]; readAt: string }
