// The iPhone app's connect pages: the pure parts (squad ios-connect,
// 2026-11-30). What the app hands /app/connect, the pair code's shape, and
// the words for each way a request can fail. No React here, so the harness
// can pin it.

/** What the app puts on /app/connect. `challenge` is base64url(sha256(verifier))
 *  with no padding: always 43 characters. `state` is the app's own value; it
 *  only accepts a return that carries the same one. */
export type ConnectAsk = { challenge: string; state: string; name: string }

const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/
const STATE_RE = /^[A-Za-z0-9._~-]{8,200}$/
export const DEVICE_NAME_MAX = 40

/** A device name as the server keeps it: trimmed, one line, 40 characters. */
export function cleanDeviceName(raw: string | null | undefined): string {
  const s = (raw ?? '')
    .replace(/[\p{Cc}\u2028\u2029]/gu, ' ')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  return [...s].slice(0, DEVICE_NAME_MAX).join('').trim()
}

/** Read the ask off the page's query. Null when the page was not opened by
 *  the app (no challenge, or one that is not a PKCE S256 challenge). */
export function readConnectAsk(q: { get: (k: string) => string | null }): ConnectAsk | null {
  const challenge = q.get('challenge') ?? ''
  const state = q.get('state') ?? ''
  if (!CHALLENGE_RE.test(challenge) || !STATE_RE.test(state)) return null
  return { challenge, state, name: cleanDeviceName(q.get('name')) }
}

/** The address the page returns to the app at. */
export function connectReturnHref(code: string, state: string): string {
  return `pantessa://connect?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`
}

/** What the QR on /app/pair holds. */
export function pairQrValue(code: string): string {
  // The bare 8 characters: the server may hand the code already grouped.
  return `pantessa://pair?code=${code.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}`
}

/** `ABCDEFGH` → `ABCD-EFGH`: two groups read across a desk and type easily. */
export function groupPairCode(code: string): string {
  const c = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c
}

/** A wire `expiresAt` (ISO text, epoch ms or epoch seconds) as epoch ms. */
export function expiryMs(raw: unknown, fallbackTtlMs: number, now: number): number {
  let t = NaN
  if (typeof raw === 'number') t = raw < 1e12 ? raw * 1000 : raw
  else if (typeof raw === 'string') t = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw)
  return Number.isFinite(t) && t > now ? t : now + fallbackTtlMs
}

/** Seconds as `m:ss`. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** `gone` is a 404: a pair code or a phone that is not there any more.
 *  `too_many_devices`: the account holds the most phones it may (10). */
export type WireFailure = 'signed_out' | 'rate_limited' | 'offline' | 'gone' | 'too_many_devices' | 'failed'

/** Which failure a response is. 401 means the session went away. */
export function failureOf(status: number | null): WireFailure {
  if (status === null) return 'offline'
  if (status === 401) return 'signed_out'
  if (status === 429) return 'rate_limited'
  if (status === 404) return 'gone'
  return 'failed'
}

/** One plain sentence per failure. `doing` finishes "Could not …". */
export function failureWords(f: WireFailure, doing: string): string {
  if (f === 'signed_out') return 'Your sign-in ran out. Sign in again.'
  if (f === 'rate_limited') return 'Too many tries. Wait a minute, then try again.'
  if (f === 'too_many_devices') return 'This account already has 10 phones connected, the most it can have. Remove one on the pair page, then try again.'
  if (f === 'offline') return `Could not ${doing}. Check your connection and try again.`
  return `Could not ${doing}. Try again.`
}

/** POST/GET/DELETE JSON to our own API. Never throws. */
export async function wire<T>(
  path: string,
  init?: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown },
): Promise<{ ok: true; data: T } | { ok: false; failure: WireFailure }> {
  try {
    const res = await fetch(path, {
      method: init?.method ?? 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    })
    if (!res.ok) {
      if (res.status === 400) {
        const b = (await res.json().catch(() => null)) as { error?: unknown } | null
        if (b?.error === 'too_many_devices') return { ok: false, failure: 'too_many_devices' }
      }
      return { ok: false, failure: failureOf(res.status) }
    }
    return { ok: true, data: (await res.json()) as T }
  } catch {
    return { ok: false, failure: failureOf(null) }
  }
}

/** "30 Nov 2026" in the reader's own locale. Browser only (client data). */
export function dayWords(iso: string | null | undefined): string | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(t)
}

/** "just now", "5 minutes ago", "3 days ago", else the day. */
export function agoWords(iso: string | null | undefined, now: number): string | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  const s = Math.max(0, (now - t) / 1000)
  if (s < 90) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`
  if (s < 5400) return 'an hour ago'
  if (s < 86400) return `${Math.round(s / 3600)} hours ago`
  if (s < 172800) return 'yesterday'
  if (s < 30 * 86400) return `${Math.round(s / 86400)} days ago`
  return dayWords(iso)
}
