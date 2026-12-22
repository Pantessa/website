// lib/checkout/webhook.ts — the signed `checkout.order.paid` webhook (2026-12-18), built on lib/broker-webhook.
//
// The URL is the merchant's, and we POST to it from our own network, so it passes the same SSRF fence as an agent's
// callback (https, a public hostname, no credentials, no IP literals), and at delivery its name is resolved and
// refused when ANY address it resolves to is private or local. The response is never read back to anyone. Residual:
// a name that answers public here and private a moment later (DNS rebinding between this check and the fetch).
//
// Signature: `X-Pantessa-Signature: t=<unix seconds>,v1=<hex>`, where v1 = HMAC-SHA256(secret, "<t>.<raw body>").
// The timestamp is signed, so a captured delivery cannot be replayed later.
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { mintCallbackSecret, signWebhook, validateCallbackUrl } from '@/lib/broker-webhook'
import { localUrlsOk } from './spec'

export const mintWebhookSecret = mintCallbackSecret

type Env = Record<string, string | undefined>

const isLocalDrillUrl = (u: URL) => u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')

/** A webhook URL as an owner may set it. */
export function webhookUrlOf(raw: unknown, env: Env = process.env): { ok: true; url: string | null } | { ok: false; reason: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, url: null }
  if (typeof raw !== 'string' || raw.length > 600) return { ok: false, reason: 'The webhook URL must be an https address of at most 600 characters.' }
  try {
    if (localUrlsOk(env) && isLocalDrillUrl(new URL(raw.trim()))) return { ok: true, url: new URL(raw.trim()).toString() }
  } catch {
    // Falls through to the fence, which says why.
  }
  const v = validateCallbackUrl(raw)
  return v.ok ? { ok: true, url: v.url } : { ok: false, reason: 'The webhook URL must be https, on a public hostname, with no credentials or port.' }
}

/** An address a webhook must never be sent to: loopback, private, link-local, carrier NAT, multicast, unspecified. Pure. */
export function privateAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) {
    const [a, b] = ip.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  if (kind === 6) {
    const s = ip.toLowerCase()
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s)
    if (mapped) return privateAddress(mapped[1])
    if (/^::\d+\.\d+\.\d+\.\d+$/.test(s)) return true
    return s === '::' || s === '::1' || s.startsWith('fec') || s.startsWith('fed') || s.startsWith('fee') || s.startsWith('fef') || s.startsWith('2002:') || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb') || s.startsWith('ff') || s.startsWith('64:ff9b:') || s.startsWith('::ffff:')
  }
  return true
}

export async function resolvesPublic(host: string): Promise<boolean> {
  try {
    const all = await lookup(host, { all: true })
    return all.length > 0 && all.every((a) => !privateAddress(a.address))
  } catch {
    return false
  }
}

/** The signed request for one delivery. Pure but for the clock handed in. */
export function buildDelivery(secret: string, event: { id: string; type: string }, nowSec: number): { body: string; headers: Record<string, string> } {
  const body = JSON.stringify(event)
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Pantessa-Checkout-Webhook/1',
      'x-pantessa-event': event.type,
      'x-pantessa-delivery': event.id,
      'x-pantessa-signature': `t=${nowSec},v1=${signWebhook(secret, `${nowSec}.${body}`)}`,
    },
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** One try of a delivery, as the record keeps it: the status the store answered, or one word for why none came. */
export interface TryOutcome {
  attempt: number
  status: number | null
  error: 'http' | 'timeout' | 'network' | 'redirect' | 'not_public' | 'bad_url' | null
  ms: number
}
export interface DeliveryOutcome {
  ok: boolean
  /** The URL's host only (never its path or query). */
  host: string | null
  tries: TryOutcome[]
}
/** Who a delivery is for, when the caller knows. A paid event with none is looked up from its order (./deliveries). */
export interface DeliveryContext {
  merchantId?: string
  orderId?: string | null
  round?: number | null
  /** Sent by the owner's press ("Send again"), not by the rounds. */
  manual?: boolean
  /** Stop after this many tries (a test event is one try). Never more than the three a round makes. */
  maxTries?: number
}

function errorWord(e: unknown): TryOutcome['error'] {
  const name = (e as { name?: string })?.name ?? ''
  if (name === 'TimeoutError' || name === 'AbortError') return 'timeout'
  const text = `${(e as { message?: string })?.message ?? ''} ${String((e as { cause?: unknown })?.cause ?? '')}`
  return /redirect/i.test(text) ? 'redirect' : 'network'
}

/**
 * One delivery round with what happened on each try: up to three tries with a short backoff and a five-second limit
 * each. Never throws. Every try is recorded (./deliveries); a failure to record never fails the delivery.
 */
export async function deliverWithOutcome(url: string, secret: string, event: { id: string; type: string }, env: Env = process.env, ctx: DeliveryContext = {}): Promise<DeliveryOutcome> {
  const out: DeliveryOutcome = { ok: false, host: null, tries: [] }
  let target: URL | null = null
  try {
    target = new URL(url)
    out.host = target.hostname
  } catch {
    out.tries.push({ attempt: 1, status: null, error: 'bad_url', ms: 0 })
  }
  if (target) {
    const local = localUrlsOk(env) && isLocalDrillUrl(target)
    let fenced = false
    if (!local) {
      if (!webhookUrlOf(url, {}).ok) {
        out.tries.push({ attempt: 1, status: null, error: 'bad_url', ms: 0 })
        fenced = true
      } else if (!(await resolvesPublic(target.hostname))) {
        out.tries.push({ attempt: 1, status: null, error: 'not_public', ms: 0 })
        fenced = true
      }
    }
    if (!fenced) {
      let attempt = 0
      const most = Math.max(1, Math.min(3, ctx.maxTries ?? 3))
      for (const wait of [0, 750, 3000]) {
        if (attempt >= most) break
        if (wait) await sleep(wait)
        attempt++
        const { body, headers } = buildDelivery(secret, event, Math.floor(Date.now() / 1000))
        const started = Date.now()
        try {
          const res = await fetch(target, { method: 'POST', headers, body, signal: AbortSignal.timeout(5000), redirect: 'error' })
          const ok = res.status >= 200 && res.status < 300
          out.tries.push({ attempt, status: res.status, error: ok ? null : 'http', ms: Date.now() - started })
          // The answer's body is never read back to anyone; drain it so the connection is freed.
          void res.body?.cancel().catch(() => {})
          if (ok) {
            out.ok = true
            break
          }
          if (res.status >= 400 && res.status < 500 && res.status !== 429) break
        } catch (e) {
          // A network error, a timeout or a refused redirect: tried again.
          out.tries.push({ attempt, status: null, error: errorWord(e), ms: Date.now() - started })
        }
      }
    }
  }
  try {
    const { recordDeliveries } = await import('./deliveries')
    await recordDeliveries(event, out, ctx)
  } catch {
    // The record is a convenience for the owner; the delivery stands without it.
  }
  return out
}

/** One delivery round. Never throws. True when a 2xx landed. (The signature and body real events use are unchanged.) */
export async function deliver(url: string, secret: string, event: { id: string; type: string }, env: Env = process.env, ctx: DeliveryContext = {}): Promise<boolean> {
  return (await deliverWithOutcome(url, secret, event, env, ctx)).ok
}
