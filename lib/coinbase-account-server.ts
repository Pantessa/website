// ─────────────────────────────────────────────────────────────────────────
//  THE DIAL · the Coinbase account, the I/O half (2026-12-08).
//
//  Reads the site owner's own Coinbase account with the owner's own API key,
//  taken from the server's environment (COINBASE_API_KEY_NAME and
//  COINBASE_API_PRIVATE_KEY). Two GETs and nothing else:
//
//    /api/v3/brokerage/key_permissions   what the key may do (checked FIRST;
//                                        a key that can transfer stops here)
//    /api/v3/brokerage/accounts          what the account holds
//
//  The key never reaches a response, a log line or an error. This file sends
//  no order and holds no path that could; lib/coinbase-orders-server.ts is the
//  one other module that signs with the key.
// ─────────────────────────────────────────────────────────────────────────

import { createPrivateKey, randomBytes } from 'node:crypto'
import { SignJWT } from 'jose'
import {
  CB_API_HOST,
  cbHoldings,
  cbJwtParts,
  cbKeyState,
  cbKeyTail,
  cbNormalizePem,
  cbVerdict,
  type CbAccount,
  type CbAccountAnswer,
  type CbPermissions,
} from '@/lib/coinbase-account'

const TIMEOUT_MS = 8_000
const MAX_PAGES = 4

/** A fresh two-minute token for ONE request, as Coinbase asks. */
export async function cbSignRequest(keyName: string, pem: string, method: 'GET' | 'POST', path: string, nowMs = Date.now()): Promise<string> {
  const { header, payload } = cbJwtParts(keyName, method, path, Math.floor(nowMs / 1000), randomBytes(16).toString('hex'))
  return new SignJWT(payload).setProtectedHeader(header).sign(createPrivateKey(pem))
}

async function cbGet<T>(keyName: string, pem: string, path: string, query = ''): Promise<{ ok: true; body: T } | { ok: false; status: number }> {
  const jwt = await cbSignRequest(keyName, pem, 'GET', path)
  const res = await fetch(`https://${CB_API_HOST}${path}${query}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${jwt}`, accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) return { ok: false, status: res.status }
  return { ok: true, body: (await res.json()) as T }
}

const statusWords = (status: number): string =>
  status === 401 || status === 403
    ? 'Coinbase refused the key. It may be deleted, or limited to another network address.'
    : `Coinbase did not answer (HTTP ${status}). Try again in a moment.`

function envKey(): { name: string; pem: string } {
  return { name: (process.env.COINBASE_API_KEY_NAME ?? '').trim(), pem: cbNormalizePem(process.env.COINBASE_API_PRIVATE_KEY) }
}

/**
 * The owner's key for another server module to sign with, or null when there
 * is no whole key. Server-only: no route returns it and nothing logs it.
 */
export function cbOwnerKey(): { name: string; pem: string } | null {
  const k = envKey()
  return cbKeyState(k.name, k.pem).state === 'ready' ? k : null
}

/** The owner's account, read for the basket asked for. Never throws; never carries the key. */
export async function readCoinbaseAccount(coins: string[]): Promise<CbAccountAnswer> {
  const { name, pem } = envKey()
  const key = cbKeyState(name, pem)
  if (key.state === 'off') return { state: 'off' }
  if (key.state === 'malformed') return { state: 'malformed', why: key.why ?? 'The key is not in a form Coinbase accepts.' }
  const keyTail = cbKeyTail(name)
  try {
    const perms = await cbGet<CbPermissions>(name, pem, '/api/v3/brokerage/key_permissions')
    if (!perms.ok) return { state: 'unreachable', keyTail, why: statusWords(perms.status) }
    const verdict = cbVerdict(perms.body)
    if (!verdict.ok) return { state: 'refused', keyTail, why: verdict.refusal ?? 'This key is not used.' }

    const accounts: CbAccount[] = []
    let cursor = ''
    for (let page = 0; page < MAX_PAGES; page++) {
      const q = `?limit=250${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const got = await cbGet<{ accounts?: CbAccount[]; has_next?: boolean; cursor?: string }>(name, pem, '/api/v3/brokerage/accounts', q)
      if (!got.ok) return { state: 'unreachable', keyTail, why: statusWords(got.status) }
      accounts.push(...(got.body.accounts ?? []))
      if (!got.body.has_next || !got.body.cursor) break
      cursor = got.body.cursor
    }
    const held = cbHoldings(accounts, coins)
    return {
      state: 'ok',
      keyTail,
      canTrade: verdict.canTrade,
      portfolioType: typeof perms.body.portfolio_type === 'string' ? perms.body.portfolio_type : null,
      coins: held.coins,
      cash: held.cash,
      readAt: new Date().toISOString(),
    }
  } catch {
    // The message of a signing or network error can quote its input. None is passed on.
    return { state: 'unreachable', keyTail, why: 'Coinbase could not be read. Check the key, then try again.' }
  }
}
