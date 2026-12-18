// Unsigned-turn rate limiting — the #553 connect-to-act follow-up.
//
// /i, /chat and /embed run turns on wallet connect alone; house billing
// meters per WALLET (session ?? walletAddress), so a cycling burner mints a
// fresh free allowance per wallet, and anonymous native-build turns (quotes,
// funding scans) never touch billing at all. This is the abuse fence in
// front of PUBLIC link traffic: every unsigned, non-embed turn bumps an
// hourly window per client IP (hashed) and per wallet; either cap refuses
// the turn with a polite sign-in wall. Signed sessions and embed-key turns
// are exempt — their own plan gates already meter them.
//
// Trust boundary: the IP comes from platform-stamped headers (x-real-ip /
// x-forwarded-for on Vercel). Direct loopback traffic carries neither —
// that's local dev and the API harness — and skips the fence entirely; in
// production the proxy always stamps the header, so there is no unstamped
// path to the origin.
//
// Like lib/billing, every DB touch FAILS OPEN — a limiter hiccup must never
// take chat down.

import { createHash } from 'node:crypto'

/** Generous for a human on a spree; a wall for a script. Signed users are
 *  never touched by these — signing in IS the escape hatch. */
export const UNSIGNED_WALLET_HOURLY_CAP = 60
/** Higher than the wallet tier — one NAT/classroom IP covers many humans —
 *  but a hard stop for one machine cycling burner wallets. */
export const UNSIGNED_IP_HOURLY_CAP = 150

export function hourStartUTC(now = new Date()): Date {
  const d = new Date(now)
  d.setUTCMinutes(0, 0, 0)
  return d
}

/** Addresses that mean "this request never crossed the platform proxy" —
 *  `next start` stamps x-forwarded-for with the SOCKET address on direct
 *  connections, so loopback arrives as a header value, not an absent one.
 *  Live 2026-07-28: two same-hour harness runs walled their own tails —
 *  ::1 had quietly become a 169-count fence bucket in Neon. */
const LOOPBACK_IPS = new Set(['::1', '127.0.0.1', '::ffff:127.0.0.1'])

/** The platform-stamped client IP, or null for direct (loopback) traffic. */
export function clientIpFrom(headers: Headers): string | null {
  const real = headers.get('x-real-ip')?.trim()
  const fwd = headers.get('x-forwarded-for')
  const first = real || fwd?.split(',')[0]?.trim() || null
  return first && !LOOPBACK_IPS.has(first) ? first : null
}

/** Raw IPs never land in the DB — a salted hash prefix is the key. */
export function hashIp(ip: string): string {
  const salt = process.env.SESSION_SECRET ?? 'yf-turn-limits'
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 16)
}

/** Window keys for an unsigned turn: `i:<hash>` and/or `w:<address>`. */
export function limitKeysFor(ipHash: string | null, wallet: string | null | undefined, scope?: string): string[] {
  const keys: string[] = []
  const sc = scope ? `${scope}:` : ''
  if (ipHash) keys.push(`i:${sc}${ipHash}`)
  if (wallet) keys.push(`w:${sc}${wallet.toLowerCase()}`)
  return keys
}

/** Pure decision over post-increment counts: which tier tripped, if any.
 *  The IP tier outranks the wallet tier in the answer (it names the machine,
 *  not the wallet) when both trip at once. */
export function decideTurnLimit(counts: { key: string; count: number }[]): 'ip' | 'wallet' | null {
  let tripped: 'ip' | 'wallet' | null = null
  for (const { key, count } of counts) {
    if (key.startsWith('i:') && count > UNSIGNED_IP_HOURLY_CAP) return 'ip'
    if (key.startsWith('w:') && count > UNSIGNED_WALLET_HOURLY_CAP) tripped = 'wallet'
  }
  return tripped
}

/**
 * Bump this turn's windows and decide. Call ONLY for unsigned, non-embed
 * turns. Returns the tripped tier or null; null on any store hiccup (open).
 */
export async function bumpAndCheckUnsignedTurn(
  ip: string | null,
  wallet: string | null | undefined,
  /** Own windows for a non-chat caller, same caps: 'sb' = POST
   *  /api/swap/build, 'tr' = POST /api/tx/refresh (squad app-transact).
   *  Omitted = the chat turn's windows, unchanged. */
  scope?: 'sb' | 'tr',
): Promise<'ip' | 'wallet' | null> {
  // Direct traffic (no platform-stamped IP) skips the fence ENTIRELY — the
  // module contract above: that's local dev and the API harness, and in
  // prod there is no unstamped path to the origin. Counting only the wallet
  // tier here made harness dummy wallets accumulate walls across runs in
  // the shared DB (live 2026-07-28).
  if (!ip) return null
  const keys = limitKeysFor(hashIp(ip), wallet, scope)
  if (keys.length === 0) return null
  try {
    // Lazy so the module stays import-safe for the pure helpers (the API
    // harness imports them without a DATABASE_URL in its process).
    const { default: prisma } = await import('@/lib/db')
    const windowStart = hourStartUTC()
    const counts = await prisma.$queryRaw<{ key: string; count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      SELECT unnest(${keys}::text[]), ${windowStart}, 1
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING key, count
    `
    // Lazy sweep: old windows are dead weight; clear them occasionally,
    // fire-and-forget.
    if (Math.random() < 0.02) {
      void prisma
        .$executeRaw`DELETE FROM unsigned_turn_windows WHERE (window_start < now() - interval '3 hours' AND key NOT LIKE 'f:%' AND key NOT LIKE 't:%') OR window_start < now() - interval '3 days'`.catch(
        () => {},
      )
    }
    return decideTurnLimit(counts.map((c) => ({ key: c.key, count: Number(c.count) })))
  } catch {
    return null
  }
}

/** The agent broker desk (/api/broker/mcp) is unauthenticated by design —
 *  any agent can negotiate — so an hourly per-IP fence keeps one machine
 *  from spamming intent rows or amplifying the real multi-chain funding scan
 *  broker_open runs on a caller-named wallet. Its own bucket (`b:<hash>`),
 *  generous for a busy agent, a hard stop for a script. Loopback (harness,
 *  local dev) is exempt, exactly like the unsigned-turn fence. */
export const BROKER_IP_HOURLY_CAP = 200

/** Bump this IP's broker window and report whether it tripped the cap.
 *  Returns false on loopback (no platform IP) and on any store hiccup —
 *  fail-open, like the rest of this module. */
export async function bumpAndCheckBrokerCall(ip: string | null): Promise<boolean> {
  if (!ip) return false
  const key = `b:${hashIp(ip)}`
  try {
    const { default: prisma } = await import('@/lib/db')
    const windowStart = hourStartUTC()
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${key}, ${windowStart}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    if (Math.random() < 0.02) {
      void prisma
        .$executeRaw`DELETE FROM unsigned_turn_windows WHERE (window_start < now() - interval '3 hours' AND key NOT LIKE 'f:%' AND key NOT LIKE 't:%') OR window_start < now() - interval '3 days'`.catch(
        () => {},
      )
    }
    return Number(rows[0]?.count ?? 0) > BROKER_IP_HOURLY_CAP
  } catch {
    return false
  }
}

/** The crypto pay doors (/api/x402/*, lib/crypto-pay) answer anyone: the payment is the proof. An unpaid ask costs a
 *  database read and, with a payment header, a facilitator check, so one connection is fenced by the hour. Its own
 *  bucket (`cp:<hash>`). Loopback is exempt and a store hiccup fails open, like the rest of this module. */
export const CRYPTO_PAY_IP_HOURLY_CAP = 240

export async function bumpAndCheckCryptoPay(ip: string | null): Promise<boolean> {
  if (!ip) return false
  const key = `cp:${hashIp(ip)}`
  try {
    const { default: prisma } = await import('@/lib/db')
    const windowStart = hourStartUTC()
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${key}, ${windowStart}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > CRYPTO_PAY_IP_HOURLY_CAP
  } catch {
    return false
  }
}

/** Minting an on-ramp session is wallet-proof authenticated (#671: the empty
 *  wallet personal_signs a consent naming itself), so this fence is no longer
 *  the only thing standing there — it is defence in depth against a caller
 *  who owns one throwaway wallet and a loop, since every call burns provider
 *  quota. A real person funds once or twice; this cap only ever catches a
 *  script. Its own bucket (`o:<hash>`), separate from the broker's. */
export const ONRAMP_IP_HOURLY_CAP = 30

/** Bump this IP's on-ramp window and report whether it tripped the cap.
 *  Loopback exempt and fail-open, exactly like the broker fence. */
export async function bumpAndCheckOnrampSession(ip: string | null): Promise<boolean> {
  if (!ip) return false
  const key = `o:${hashIp(ip)}`
  try {
    const { default: prisma } = await import('@/lib/db')
    const windowStart = hourStartUTC()
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${key}, ${windowStart}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > ONRAMP_IP_HOURLY_CAP
  } catch {
    return false
  }
}

/** A Wallet-panel send builds a guarded transfer for whatever `from` the
 *  caller names — only that wallet can sign it, so nothing is at risk, but
 *  every call is two RPC reads (balance + decimals) plus a price probe and
 *  an ENS lookup. Defence in depth against a loop, like the on-ramp fence:
 *  a person reviewing a send a few times is nowhere near this. Own bucket
 *  (`s:<hash>`). */
export const WALLET_SEND_IP_HOURLY_CAP = 60

/** Bump this IP's wallet-send window and report whether it tripped the cap.
 *  Loopback exempt and fail-open, exactly like the on-ramp fence. */
export async function bumpAndCheckWalletSend(ip: string | null): Promise<boolean> {
  if (!ip) return false
  const key = `s:${hashIp(ip)}`
  try {
    const { default: prisma } = await import('@/lib/db')
    const windowStart = hourStartUTC()
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${key}, ${windowStart}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > WALLET_SEND_IP_HOURLY_CAP
  } catch {
    return false
  }
}

/** The polite wall — a reply, never a bare 429. Signing in lifts the guest
 *  caps (a signed session rides its own plan limits), which also feeds the
 *  keep-this-thread loop. */
export function turnLimitReply(scope: 'ip' | 'wallet'): string {
  return scope === 'wallet'
    ? `🚦 That's a lot of turns for an unsigned wallet in one hour. **Sign in** (one free signature) and your own plan takes over — no hourly guest cap. Anything already signed, plus standing jobs and receipts, keeps running. Otherwise the guest lane reopens within the hour.`
    : `🚦 This connection has hit the hourly guest cap. **Sign in** (one free signature) and your own plan takes over — no guest caps. Anything already signed, plus standing jobs and receipts, keeps running. Otherwise the guest lane reopens within the hour.`
}

/** Saving a bring-your-own model key makes one outbound call to the model
 *  provider with a caller-supplied credential. Session-gated already; this
 *  keeps the route from ever being a key-testing oracle. Own buckets
 *  (`k:<hash>` per connection, `k:w:<wallet>` per account). */
export const AI_KEY_WRITE_HOURLY_CAP = 10

export async function bumpAndCheckAiKeyWrite(ip: string | null, wallet: string): Promise<boolean> {
  const keys = [`k:w:${wallet.toLowerCase()}`, ...(ip ? [`k:${hashIp(ip)}`] : [])]
  try {
    const { default: prisma } = await import('@/lib/db')
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      SELECT unnest(${keys}::text[]), ${hourStartUTC()}, 1
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return rows.some((r) => Number(r.count) > AI_KEY_WRITE_HOURLY_CAP)
  } catch {
    return false
  }
}

/** A cross-chain sign card watches its own settlement (components/
 *  XchainSettlement): one poll per 10s while the venue is mid-flight, then
 *  per 20s, for at most ~45 minutes. That's up to ~360 calls an hour for a
 *  single swap in a single tab, so the fence sits well above it — it exists
 *  to stop a loop pointed at the venue through us, not to ration a watcher.
 *  Own bucket (`x:<hash>`). */
export const XCHAIN_STATUS_IP_HOURLY_CAP = 900

/** Bump this IP's settlement-watch window; true when it tripped the cap.
 *  Loopback exempt and fail-open, like every other fence here. */
export async function bumpAndCheckXchainStatus(ip: string | null): Promise<boolean> {
  if (!ip) return false
  const key = `x:${hashIp(ip)}`
  try {
    const { default: prisma } = await import('@/lib/db')
    const windowStart = hourStartUTC()
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${key}, ${windowStart}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > XCHAIN_STATUS_IP_HOURLY_CAP
  } catch {
    return false
  }
}

/** The landing page's email signup is unauthenticated and SENDS MAIL, so it
 *  is fenced twice: per address (a confirm link is re-issued on every call,
 *  which without a cap is a mail-bomb aimed at whoever owns the address) and
 *  per IP (distinct addresses would otherwise write rows and send without
 *  bound). The per-address cap holds on loopback too. */
export const SUBSCRIBE_EMAIL_HOURLY_CAP = 3
export const SUBSCRIBE_IP_HOURLY_CAP = 10

/** Pure: is this signup over either cap? `null` = that window was not counted. */
export function subscribeOver(counts: { email: number | null; ip: number | null }): boolean {
  return (counts.email ?? 0) > SUBSCRIBE_EMAIL_HOURLY_CAP || (counts.ip ?? 0) > SUBSCRIBE_IP_HOURLY_CAP
}

/** Bump this signup's windows and say whether it is over a cap. Fail-open on
 *  a store hiccup, like the rest of this module. */
export async function bumpAndCheckSubscribe(ip: string | null, email: string, opts: { neverMailed?: boolean } = {}): Promise<boolean> {
  // An address that is never mailed (a reserved test domain) has nobody to
  // mail-bomb: it is fenced by IP alone, so a fixture address does not wall
  // the harness that re-uses it.
  if (opts.neverMailed && !ip) return false
  const keys = [opts.neverMailed ? null : `se:${hashIp(email.toLowerCase())}`, ip ? `si:${hashIp(ip)}` : null]
  try {
    const { default: prisma } = await import('@/lib/db')
    const windowStart = hourStartUTC()
    const counts: (number | null)[] = []
    for (const key of keys) {
      if (!key) {
        counts.push(null)
        continue
      }
      const rows = await prisma.$queryRaw<{ count: number }[]>`
        INSERT INTO unsigned_turn_windows (key, window_start, count)
        VALUES (${key}, ${windowStart}, 1)
        ON CONFLICT (key, window_start)
        DO UPDATE SET count = unsigned_turn_windows.count + 1
        RETURNING count
      `
      counts.push(Number(rows[0]?.count ?? 0))
    }
    return subscribeOver({ email: counts[0] ?? null, ip: counts[1] ?? null })
  } catch {
    return false
  }
}

/** Mailing a receipt (POST /api/receipt/[id]/email) is open to whoever holds the receipt's link and SENDS MAIL to an
 *  address they type, so it is fenced twice: a receipt is mailed a few times in its whole life (its window never
 *  rolls over: the key's window_start is the epoch), and one connection asks for a handful an hour. */
export const RECEIPT_EMAIL_LIFETIME_CAP = 3
export const RECEIPT_EMAIL_IP_HOURLY_CAP = 6

/** Pure: which cap this request is over, if any. `null` = that window was not counted. */
export function receiptEmailOver(counts: { receipt: number | null; ip: number | null }): 'receipt' | 'ip' | null {
  if ((counts.ip ?? 0) > RECEIPT_EMAIL_IP_HOURLY_CAP) return 'ip'
  if ((counts.receipt ?? 0) > RECEIPT_EMAIL_LIFETIME_CAP) return 'receipt'
  return null
}

/** Bump this request's windows and say which cap it is over. The connection is counted first, and a connection over
 *  its cap does not use up one of the receipt's sends. FAILS CLOSED on a store hiccup: unlike a chat turn, a mail
 *  nobody counted is one a stranger can repeat. */
export async function bumpAndCheckReceiptEmail(ip: string | null, receiptId: string): Promise<'receipt' | 'ip' | 'unknown' | null> {
  try {
    const { default: prisma } = await import('@/lib/db')
    const bump = async (key: string, windowStart: Date) => {
      const rows = await prisma.$queryRaw<{ count: number }[]>`
        INSERT INTO unsigned_turn_windows (key, window_start, count)
        VALUES (${key}, ${windowStart}, 1)
        ON CONFLICT (key, window_start)
        DO UPDATE SET count = unsigned_turn_windows.count + 1
        RETURNING count
      `
      return Number(rows[0]?.count ?? 0)
    }
    const ipCount = ip ? await bump(`ri:${hashIp(ip)}`, hourStartUTC()) : null
    if (receiptEmailOver({ receipt: null, ip: ipCount })) return 'ip'
    return receiptEmailOver({ receipt: await bump(`rm:${receiptId}`, new Date(0)), ip: ipCount })
  } catch {
    return 'unknown'
  }
}
