// The X account a Privy sign-in proved, turned into the site's own X identity
// (the `pt_x` cookie "Verify with X" seats), so one trip to X does both: it
// makes the Pantessa account (Privy, with its wallet) and proves the handle.
//
// Nothing the browser says about itself is believed. The browser hands over
// Privy's IDENTITY token: a JWT Privy signs (ES256) with the app's key, whose
// public half Privy serves at its JWKS address, and whose `linked_accounts`
// claim lists the X account Privy confirmed through X's own OAuth. No secret
// is needed to check it. Where the token carries no accounts (identity tokens
// off in Privy's dashboard) and PRIVY_APP_SECRET is set, the access token is
// checked the same way and the account is read from Privy's API instead.
//
// The claim it writes is the same one the X callback writes (lib/called-it
// x-auth claimIdentity): Privy read the account from X. Only the name and the
// avatar ride along; followers and the blue mark are X's to say and are left
// as they were.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { normalizeXIdentity, signXIdentity, type XIdentity } from './x-auth'

export const PRIVY_ISSUER = 'privy.io'
const PRIVY_API_USERS = 'https://api.privy.io/v1/users'
const TIMEOUT_MS = 6000

function appId(): string {
  return process.env.NEXT_PUBLIC_PRIVY_APP_ID || process.env.PRIVY_APP_ID || ''
}

let jwks: { app: string; get: JWTVerifyGetKey } | null = null
function privyKeys(app: string): JWTVerifyGetKey {
  if (!jwks || jwks.app !== app) jwks = { app, get: createRemoteJWKSet(new URL(`https://auth.privy.io/api/v1/apps/${encodeURIComponent(app)}/jwks.json`)) }
  return jwks.get
}

type Linked = { type?: unknown; subject?: unknown; username?: unknown; name?: unknown; profile_picture_url?: unknown }

/** Privy's `linked_accounts`, as the identity token carries it (a JSON string) or the API answers it (an array). */
export function linkedAccountsOf(raw: unknown): Linked[] {
  let v = raw
  if (typeof v === 'string') {
    if (v.length > 20_000) return []
    try {
      v = JSON.parse(v)
    } catch {
      return []
    }
  }
  return Array.isArray(v) ? (v.filter((a) => a && typeof a === 'object') as Linked[]) : []
}

/** The X account in a Privy user's linked accounts, as the site's identity. Null when there is none or it reads wrong. */
export function xIdentityFromLinked(linked: readonly Linked[], nowMs: number): XIdentity | null {
  const x = linked.find((a) => a.type === 'twitter_oauth')
  if (!x) return null
  const sub = typeof x.subject === 'string' ? x.subject : null
  // X user ids are numbers; anything else is not an account X confirmed.
  if (!sub || !/^\d{1,25}$/.test(sub)) return null
  const avatar = typeof x.profile_picture_url === 'string' ? x.profile_picture_url.replace(/_normal(\.[a-z]+)$/i, '_400x400$1') : null
  return normalizeXIdentity({ xUserId: sub, handle: x.username, name: x.name, avatarUrl: avatar, at: nowMs })
}

export interface PrivySeatDeps {
  claimHandle: (handle: string, xUserId: string, profile?: { name?: string; avatarUrl?: string | null }) => Promise<void>
  /** Test seam: the key set the tokens are checked against. */
  keys?: JWTVerifyGetKey
  fetchImpl?: typeof fetch
  log?: { warn: (...args: unknown[]) => void }
  nowMs?: number
}

export type PrivySeatResult = { kind: 'seated'; identity: XIdentity; identityToken: string } | { kind: 'none'; reason: 'unavailable' | 'bad-token' | 'no-x' | 'store' }

async function verified(token: unknown, app: string, keys: JWTVerifyGetKey): Promise<Record<string, unknown> | null> {
  if (typeof token !== 'string' || !token || token.length > 20_000) return null
  try {
    const { payload } = await jwtVerify(token, keys, { issuer: PRIVY_ISSUER, audience: app, algorithms: ['ES256'] })
    return typeof payload.sub === 'string' && payload.sub.startsWith('did:privy:') ? (payload as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Check the Privy token(s) and, when they name an X account, write its claim and mint the `pt_x` token.
 * `idToken` first (no secret needed); `accessToken` only when the identity token carries no accounts and
 * PRIVY_APP_SECRET is set.
 */
export async function seatXFromPrivy(p: { idToken?: unknown; accessToken?: unknown; deps: PrivySeatDeps }): Promise<PrivySeatResult> {
  const app = appId()
  if (!app) return { kind: 'none', reason: 'unavailable' }
  const keys = p.deps.keys ?? privyKeys(app)
  const now = p.deps.nowMs ?? Date.now()
  const log = p.deps.log ?? console

  let identity: XIdentity | null = null
  let proven = false
  const id = await verified(p.idToken, app, keys)
  if (id) {
    proven = true
    identity = xIdentityFromLinked(linkedAccountsOf(id.linked_accounts), now)
  }
  const secret = process.env.PRIVY_APP_SECRET
  if (!identity && secret) {
    const access = await verified(p.accessToken, app, keys)
    // The access token and the identity token must be the same person when both are given.
    if (access && (!id || id.sub === access.sub)) {
      proven = true
      try {
        const doFetch = p.deps.fetchImpl ?? fetch
        const r = await doFetch(`${PRIVY_API_USERS}/${encodeURIComponent(String(access.sub))}`, {
          headers: { authorization: `Basic ${Buffer.from(`${app}:${secret}`).toString('base64')}`, 'privy-app-id': app },
          cache: 'no-store',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (r.ok) identity = xIdentityFromLinked(linkedAccountsOf(((await r.json()) as { linked_accounts?: unknown }).linked_accounts), now)
        else log.warn('[x/privy] Privy answered', r.status, 'reading the user')
      } catch (e) {
        log.warn('[x/privy] reading the user failed:', e instanceof Error ? e.name : 'unknown')
      }
    }
  }
  if (!proven) return { kind: 'none', reason: 'bad-token' }
  if (!identity) return { kind: 'none', reason: 'no-x' }
  try {
    await p.deps.claimHandle(identity.handle, identity.xUserId, { name: identity.name, ...(identity.avatarUrl ? { avatarUrl: identity.avatarUrl } : {}) })
  } catch (e) {
    log.warn('[x/privy] the claim was not written:', e instanceof Error ? e.message.slice(0, 160) : 'unknown error')
    // The cookie and the record must never disagree (as in the X callback).
    return { kind: 'none', reason: 'store' }
  }
  return { kind: 'seated', identity, identityToken: await signXIdentity(identity) }
}
