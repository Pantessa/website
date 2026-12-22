// lib/checkout/spec.ts — Pantessa Checkout: the constants and the pure rules (2026-12-18).
//
// THE MODEL. A merchant takes a USDC payment on Base through Pantessa, and the money goes straight to the merchant's
// own address. The shape copies Stripe Checkout: the merchant's server makes an ORDER with its secret key, sends the
// buyer to the hosted pay page (/pay/<id>), and learns it was paid from a signed webhook or by reading the order.
// Pantessa never holds the money: the buyer signs one EIP-3009 authorization whose `to` is the merchant.
//
// THE ONE RULE. A page, a link or a request body NEVER names the receiving address (lib/content-origin fences the
// same thing for sentences). The payee is the merchant's payout address, set only from a signed-in session, and
// SNAPSHOTTED onto each order when the order is made. The payment challenge is built from the order's row.
//
// Pure and client-safe: no Node imports, no database.
import { isAddress } from 'viem'
import { OWNER_WALLETS } from '@/lib/admin'
import { PAY_TOKENS, fakePayOn, isMainnet, payToOf, testnetAllowed, type CryptoNetwork } from '@/lib/crypto-pay/spec'

type Env = Record<string, string | undefined>

/** Env names, in one place. */
export const CHECKOUT_ENV = {
  /** '1' opens Checkout on this deployment. Unset: every checkout route says it is not switched on. */
  enabled: 'CHECKOUT_ENABLED',
  /** 'base' (default) or 'base-sepolia'. Base Sepolia is a local drill: never on a Vercel deployment. */
  network: 'CHECKOUT_X402_NETWORK',
  /** '1' lets a local drill use http://localhost return and webhook addresses. Never on a Vercel deployment. */
  localUrls: 'CHECKOUT_LOCAL_URLS',
  /** Comma-separated wallets that may create a merchant. Unset: any signed-in wallet may. Set: only these. */
  merchants: 'CHECKOUT_MERCHANT_WALLETS',
} as const

/** The network orders are made on. Base Sepolia only off Vercel; anything else reads as Base mainnet. */
export function checkoutNetwork(env: Env = process.env): CryptoNetwork {
  const raw = (env[CHECKOUT_ENV.network] ?? 'base').trim().toLowerCase()
  return (raw === 'base-sepolia' || raw === 'eip155:84532') && testnetAllowed(env) ? 'eip155:84532' : 'eip155:8453'
}

/** Whether Checkout is switched on here. The payment double (never on Vercel) switches it on for the harness. */
export function checkoutOn(env: Env = process.env): boolean {
  return env[CHECKOUT_ENV.enabled] === '1' || fakePayOn(env)
}

export const NOT_ON = 'Pantessa Checkout is not switched on on this server.'

/** Local return and webhook addresses, for a drill on this machine. Off on every Vercel deployment whatever the env says. */
export function localUrlsOk(env: Env = process.env): boolean {
  return env[CHECKOUT_ENV.localUrls] === '1' && testnetAllowed(env)
}

/** One of Pantessa's own wallets: the code's owner list (lib/admin) plus ADMIN_WALLETS where it is set. */
export function isOwnerWallet(wallet: string, env: Env = process.env): boolean {
  const w = wallet.trim().toLowerCase()
  if (!w) return false
  const more = (env.ADMIN_WALLETS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  return (OWNER_WALLETS as readonly string[]).some((o) => o.toLowerCase() === w) || more.includes(w)
}

/**
 * Whether this wallet may create a merchant. OPEN (Nate, 2026-12-18: "No one is hitting the site, let's just leave it
 * open"): with CHECKOUT_MERCHANT_WALLETS unset, any signed-in wallet may. Setting the list closes it again to the
 * wallets on it, and a list that is set is the whole answer, even against an owner. The review's worry stands (a pay
 * page on pantessa.com under a name anyone types can be used to phish): what holds it now is merchantNameOf's refusal
 * of names a buyer already trusts, and this list as the way to shut the door. `live` no longer changes the answer.
 */
export function mayCreateMerchant(wallet: string, _live: boolean, env: Env = process.env): boolean {
  const w = wallet.trim().toLowerCase()
  if (!w) return false
  const list = (env[CHECKOUT_ENV.merchants] ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  return list.length ? list.includes(w) : true
}

/** USDC on the network, from the one table the browser also signs under. */
export function usdcOn(network: string) {
  return PAY_TOKENS.find((t) => t.symbol === 'USDC' && t.network === network) ?? null
}

/** An order that counts for nothing public: a harness run, the double, or a testnet. */
export function orderIsInternal(o: { internalRun: boolean; fake: boolean; network: string }): boolean {
  return o.internalRun || o.fake || !isMainnet(o.network)
}

// ── The merchant ─────────────────────────────────────────────────────────

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/
const ZERO = '0x0000000000000000000000000000000000000000'

/**
 * A payout address as an owner may set it: 40 hex characters; written in mixed case its EIP-55 checksum must hold
 * (one mistyped character refuses instead of paying an address nobody holds); never the zero address and never a
 * token contract this product pays in (USDC sent to the USDC contract is gone).
 */
export function payoutAddressOf(raw: unknown, env: Env = process.env, opts: { treasuryOk?: boolean } = {}): { ok: true; address: `0x${string}` } | { ok: false; reason: string } {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!ADDR_RE.test(s) || !isAddress(s)) return { ok: false, reason: 'The payout address is not a valid address. Paste the full address; if it is written in mixed case its checksum must be right.' }
  const lower = s.toLowerCase()
  if (lower === ZERO || lower === '0x000000000000000000000000000000000000dead') return { ok: false, reason: 'The payout address cannot be the zero or the burn address.' }
  if (PAY_TOKENS.some((t) => t.address.toLowerCase() === lower)) return { ok: false, reason: 'The payout address is a token contract. Use a wallet you control on Base.' }
  // Pantessa's own treasury is a payout address only for Pantessa's own merchant (`treasuryOk`, an owner wallet).
  // One authorization can then be shown to the credits door and to an order: lib/checkout/pay creditsDoorHolds is
  // what keeps it from counting twice.
  if (!opts.treasuryOk && [env.CREDITS_PAY_TO, env.CREDITS_PAY_TO_ARBITRUM].some((t) => (t ?? '').trim().toLowerCase() === lower)) return { ok: false, reason: 'The payout address cannot be Pantessa\'s own address.' }
  return { ok: true, address: lower as `0x${string}` }
}

/** How long a signed payout change is good for. */
export const PAYOUT_CHANGE_WINDOW_SECONDS = 600

/**
 * The payout address offered in the create-merchant form: Pantessa's own USDC address on Base (CREDITS_PAY_TO), to
 * one of Pantessa's own wallets, where it is set and valid. A DEFAULT IN A FORM and nothing more: the owner saves an
 * address on the merchant row, each order snapshots that row, and nothing reads this at order or pay time.
 */
export function suggestedPayoutFor(wallet: string, env: Env = process.env): `0x${string}` | null {
  if (!isOwnerWallet(wallet, env)) return null
  const to = payToOf(env)
  if (!to) return null
  const ok = payoutAddressOf(to, env, { treasuryOk: true })
  return ok.ok ? to : null
}

/**
 * What the owner's wallet signs to change where a merchant is paid (review 2026-12-18: a session cookie alone must
 * not be able to redirect a merchant's money). Pure ASCII, like everything a wallet is asked to sign.
 */
export function payoutChangeMessage(merchantId: string, address: string, issuedAt: number): string {
  return `Pantessa Checkout\n\nSet the payout address of merchant ${merchantId} to ${address.toLowerCase()}.\nOrders made from now on are paid to it.\n\nIssued at: ${issuedAt}`
}

/**
 * What the owner's wallet signs to change where a merchant's pay links ask their price (2026-12-18, Nate: a session
 * cookie alone must not be able to repoint it, because whoever answers there sets prices and return addresses for
 * that merchant's links). Pure ASCII, or null: an address that is not plain ASCII is never put before a wallet.
 */
export function quoteUrlChangeMessage(merchantId: string, url: string, issuedAt: number): string | null {
  if (!/^[\x21-\x7e]+$/.test(url)) return null
  return `Pantessa Checkout\n\nSet the quote URL of merchant ${merchantId} to ${url}\nPay links with no amount ask their price there from now on.\n\nIssued at: ${issuedAt}`
}

export function merchantNameOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  // Printable, one line: the name is drawn on the pay page beside the amount. No control or invisible format
  // characters (a right-to-left override, a zero-width joiner), and never a name that reads as Pantessa or as a
  // payment brand a buyer already trusts.
  const s = raw.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>]|\p{Cf}/gu, ' ').replace(/\s+/g, ' ').trim()
  if (s.length < 2 || s.length > 60) return null
  const bare = s.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (RESERVED_NAMES.some((n) => bare === n || bare.startsWith(n))) return null
  // A long brand name is refused anywhere in the name ("Official Pantessa Support"), and so is a name that mixes
  // Latin letters with Cyrillic or Greek ones, which is how a look-alike is written.
  if (RESERVED_ANYWHERE.some((n) => bare.includes(n))) return null
  if (/\p{Script=Latin}/u.test(s) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(s)) return null
  return s
}
const RESERVED_ANYWHERE = ['pantessa', 'yeetful', 'coinbase', 'metamask', 'mastercard', 'applepay', 'googlepay', 'binance', 'paypal']
const RESERVED_NAMES = ['pantessa', 'yeetful', 'coinbase', 'circle', 'usdc', 'stripe', 'paypal', 'metamask', 'privy', 'visa', 'mastercard', 'applepay', 'googlepay', 'binance', 'kraken', 'tether']

/**
 * A facilitator's "not settled" that names a check made BEFORE anything is submitted: nothing moved and nothing can.
 * Any other failure may be a transfer that was broadcast and not yet seen (`settlement_pending`, a timeout on send),
 * so the order is NOT reopened on it: the chain decides (review 2026-12-18).
 */
export function definiteRefusal(reason: string | undefined | null): boolean {
  return !!reason && (/^invalid_/.test(reason) || reason === 'insufficient_funds' || reason === 'kyt_risk_detected')
}

/** One connection's hourly allowance on the public checkout calls. Their own buckets, never the credits door's. */
export const PAY_CALLS_IP_HOURLY = 120
/** Plans a connection may ask for in an hour (each can read a wallet on every chain), and one order's own cap. */
export const FUND_CALLS_IP_HOURLY = 90
export const FUND_CALLS_ORDER_HOURLY = 60
export const PUBLIC_READS_IP_HOURLY = 2000

// ── An address a buyer is sent back to ──────────────────────────────────

const PRIVATE_HOST = (host: string) => host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.') || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[')

/** A return address (success or cancel): https, a public hostname, no credentials. A local drill may use http://localhost. */
export function returnUrlOf(raw: unknown, env: Env = process.env): { ok: true; url: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string' || raw.length > 600) return { ok: false, reason: 'must be a URL of at most 600 characters' }
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return { ok: false, reason: 'is not a URL' }
  }
  if (u.username || u.password) return { ok: false, reason: 'must not carry credentials' }
  const host = u.hostname.toLowerCase()
  if (localUrlsOk(env) && u.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1')) return { ok: true, url: u.toString() }
  if (u.protocol !== 'https:') return { ok: false, reason: 'must be https' }
  if (PRIVATE_HOST(host)) return { ok: false, reason: 'must be a public hostname' }
  return { ok: true, url: u.toString() }
}

/** The address a paid buyer is sent to: the order's success address with `order=<id>` added. */
export function successRedirect(successUrl: string, orderId: string): string {
  try {
    const u = new URL(successUrl)
    u.searchParams.set('order', orderId)
    return u.toString()
  } catch {
    return successUrl
  }
}

// ── The amount ──────────────────────────────────────────────────────────

export type DisplayCurrency = 'USD' | 'EUR'
export const currencyOf = (raw: unknown): DisplayCurrency | null => (raw === 'USD' || raw === 'usd' ? 'USD' : raw === 'EUR' || raw === 'eur' ? 'EUR' : null)

/** The smallest and largest order, in cents of USDC. */
export const MIN_ORDER_CENTS = 100
export const MAX_ORDER_CENTS = 50_000_00

/** An amount as a merchant sends it ("120", "120.50", 120.5) as whole cents, or null. Never more than two decimals. */
export function centsOf(raw: unknown): number | null {
  const s = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : typeof raw === 'string' ? raw.trim() : ''
  const m = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return null
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0')
}

/**
 * Cents of USDC for an amount in the display currency. A dollar is a USDC. A euro amount is converted at `usdPerEur`
 * and rounded UP to the cent, so the merchant is never a fraction short. Integer arithmetic on a rate scaled to 1e6.
 */
export function usdcCentsFor(cents: number, currency: DisplayCurrency, usdPerEur: number | null): number | null {
  if (currency === 'USD') return cents
  if (usdPerEur === null || !(usdPerEur > 0.5 && usdPerEur < 2)) return null
  const scaled = BigInt(cents) * BigInt(Math.round(usdPerEur * 1_000_000))
  const whole = scaled / BigInt(1_000_000)
  return Number(scaled % BigInt(1_000_000) === BigInt(0) ? whole : whole + BigInt(1))
}

/** Cents as USDC's atomic units (six decimals), as a string. */
export const atomicOfCents = (cents: number): string => (BigInt(cents) * BigInt(10_000)).toString()
/** Atomic USDC as dollars. Orders are whole cents, so this is exact to the cent. */
export const usdOfAtomic = (atomic: string): number => Number(BigInt(atomic) / BigInt(10_000)) / 100
export const moneyText = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`

// ── What rides on an order ──────────────────────────────────────────────

export const REFERENCE_MAX = 200
export function referenceOf(raw: unknown): { ok: true; value: string | null } | { ok: false } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null }
  if (typeof raw !== 'string' || raw.length > REFERENCE_MAX) return { ok: false }
  return { ok: true, value: raw }
}

export const METADATA_MAX_CHARS = 2000
export const METADATA_MAX_KEYS = 20
/** Metadata is the merchant's own small, flat note: up to 20 keys of text, numbers, booleans or null, 2,000 characters in all. */
export function metadataOf(raw: unknown): { ok: true; value: Record<string, string | number | boolean | null> | null } | { ok: false; reason: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'metadata must be an object' }
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > METADATA_MAX_KEYS) return { ok: false, reason: `metadata takes at most ${METADATA_MAX_KEYS} keys` }
  const out: Record<string, string | number | boolean | null> = {}
  for (const [k, v] of entries) {
    if (k.length > 40 || k === '__proto__' || k === 'constructor' || k === 'prototype') return { ok: false, reason: 'a metadata key is not allowed' }
    if (v !== null && typeof v !== 'string' && typeof v !== 'boolean' && !(typeof v === 'number' && Number.isFinite(v))) return { ok: false, reason: 'metadata values must be text, numbers, booleans or null' }
    out[k] = v as string | number | boolean | null
  }
  if (JSON.stringify(out).length > METADATA_MAX_CHARS) return { ok: false, reason: `metadata takes at most ${METADATA_MAX_CHARS} characters` }
  return { ok: true, value: out }
}

export const DEFAULT_LIFETIME_SECONDS = 900
export const MAX_LIFETIME_SECONDS = 1800
export const MIN_LIFETIME_SECONDS = 60
export function lifetimeOf(raw: unknown): number | null {
  if (raw === undefined || raw === null) return DEFAULT_LIFETIME_SECONDS
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < MIN_LIFETIME_SECONDS || raw > MAX_LIFETIME_SECONDS) return null
  return raw
}

/** How many orders one key may make in an hour. */
export const ORDERS_PER_KEY_HOURLY = 120

// ── Reading an order ────────────────────────────────────────────────────

/** What a merchant and a buyer are told. `processing`: one payment took the order and its outcome is not final yet. */
export type OrderStatus = 'open' | 'processing' | 'paid' | 'expired' | 'failed'
/** What the pay page draws: an open order whose buyer is converting holdings into USDC reads `funding`. */
export type BuyerStatus = OrderStatus | 'funding'

export interface OrderRow {
  id: string
  merchantId: string
  payoutAddress: string
  network: string
  asset: string
  amountAtomic: string
  displayCurrency: string
  displayAmount: string
  fxRate: number | null
  reference: string | null
  metadata: unknown
  successUrl: string
  cancelUrl: string | null
  status: string
  expiresAt: Date
  payer: string | null
  payKey: string | null
  validBefore: number | null
  txHash: string | null
  paidAt: Date | null
  settlingAt: Date | null
  checkedAt: Date | null
  note: string | null
  webhookAttempts: number
  webhookLastAt: Date | null
  webhookDeliveredAt: Date | null
  isInternal: boolean
  createdAt: Date
  /** Step 3: set once, when the buyer started converting holdings. Absent on rows read before the column existed. */
  fundingAt?: Date | null
  /** The pay link this order was opened from (./link-spec), when there was one. */
  payLinkId?: string | null
  fundingPayer?: string | null
  /** Share payments (./stock-direct): the amounts the server priced, when the first was priced, and what arrived. */
  stockQuotes?: unknown
  stockQuotedAt?: Date | null
  received?: unknown
}

/** The status as of `now`: an open order past its time is expired whether or not anything has written that down. */
export function statusOf(o: Pick<OrderRow, 'status' | 'expiresAt'>, now: number = Date.now()): OrderStatus {
  if (o.status === 'settling') return 'processing'
  if (o.status === 'paid' || o.status === 'failed' || o.status === 'expired') return o.status
  return o.expiresAt.getTime() <= now ? 'expired' : 'open'
}

// ── Funding: pay with anything you hold (step 3) ────────────────────────
/**
 * A 15 minute order cannot survive a swap and a bridge. When the buyer starts converting, the order's hold is
 * extended ONCE, to this long after the order was MADE (never after the press: pressing again buys no more time).
 */
export const FUNDING_CEILING_SECONDS = 45 * 60
/** Until when a funding order is held. A fixed point in time for a given order. */
export function fundingDeadline(o: Pick<OrderRow, 'createdAt'>): Date {
  return new Date(o.createdAt.getTime() + FUNDING_CEILING_SECONDS * 1000)
}
/** An order still awaiting payment whose buyer started converting. Only ever true of an open, unexpired order. */
export function isFunding(o: Pick<OrderRow, 'status' | 'expiresAt' | 'fundingAt'>, now: number = Date.now()): boolean {
  return statusOf(o, now) === 'open' && !!o.fundingAt
}
/** Selling a tokenized stock inside a checkout is OFF unless CHECKOUT_STOCK_SOURCES=1 (a lawyer has not read it). */
export function stockSourcesOn(env: Env = process.env): boolean {
  return env.CHECKOUT_STOCK_SOURCES === '1'
}

const chainNameOf = (network: string) => usdcOn(network)?.chainName ?? network

/**
 * What arrived for a paid order: token, amount, chain, transaction. An order is no longer always paid in USDC on
 * Base: a merchant who opted in may have been sent shares on Robinhood Chain (./stock-direct), and then this is the
 * list read from that transaction. Null until the order is paid.
 */
export function receivedFor(o: OrderRow): Record<string, unknown>[] | null {
  if (o.status !== 'paid') return null
  if (Array.isArray(o.received) && o.received.length > 0) return o.received as Record<string, unknown>[]
  const token = usdcOn(o.network)
  return [{ symbol: 'USDC', token: o.asset, decimals: 6, amountAtomic: o.amountAtomic, amount: usdOfAtomic(o.amountAtomic).toFixed(2), chain: chainNameOf(o.network), chainId: token?.chainId ?? null, txHash: o.txHash }]
}
/** How a paid order was paid: `usdc`, or `stock` when shares were received as they are. */
export const paidWithOf = (o: OrderRow): 'usdc' | 'stock' | null => (o.status !== 'paid' ? null : Array.isArray(o.received) && o.received.length > 0 ? 'stock' : 'usdc')

/** What the pay page draws, and nothing more: never the metadata, the reference, the payer or the payout address. */
export function publicOrder(o: OrderRow, merchantName: string, now: number = Date.now()) {
  const status = statusOf(o, now)
  const buyerStatus: BuyerStatus = status === 'open' && o.fundingAt ? 'funding' : status
  return {
    id: o.id,
    merchant: merchantName,
    status: buyerStatus,
    amountUsdc: usdOfAtomic(o.amountAtomic).toFixed(2),
    displayAmount: o.displayAmount,
    displayCurrency: o.displayCurrency,
    chain: chainNameOf(o.network),
    chainId: usdcOn(o.network)?.chainId ?? null,
    expiresAt: o.expiresAt.toISOString(),
    // The buyer started converting holdings into USDC at some point: an expired order then says where that USDC is.
    converted: !!o.fundingAt,
    // A paid order: what the shop received, in words only (never the transaction or the payer).
    ...(status === 'paid' ? { received: (receivedFor(o) ?? []).map((r) => ({ symbol: String(r.symbol ?? ''), amount: String(r.amount ?? ''), chain: String(r.chain ?? '') })) } : {}),
    // Where the buyer goes next, by status. A paid order: the merchant's success address. Otherwise the way back.
    returnUrl: status === 'paid' ? successRedirect(o.successUrl, o.id) : (o.cancelUrl ?? null),
  }
}

/** The order as its merchant reads it. */
export function merchantOrder(o: OrderRow, origin: string, now: number = Date.now()) {
  return {
    id: o.id,
    url: `${origin}/pay/${o.id}`,
    status: statusOf(o, now),
    // The buyer is converting what they hold into USDC to pay this (step 3). The status stays `open`: the order is
    // still awaiting payment, and a shop that holds stock for open orders must keep holding it.
    funding: isFunding(o, now),
    fundingStartedAt: o.fundingAt ? o.fundingAt.toISOString() : null,
    amountUsdc: usdOfAtomic(o.amountAtomic).toFixed(2),
    displayAmount: o.displayAmount,
    displayCurrency: o.displayCurrency,
    fxRate: o.fxRate,
    network: o.network,
    reference: o.reference,
    metadata: o.metadata ?? null,
    // The pay link it was opened from. Absent on an order a server made directly.
    ...(o.payLinkId ? { payLink: o.payLinkId } : {}),
    successUrl: o.successUrl,
    cancelUrl: o.cancelUrl,
    payer: o.payer && (o.status === 'paid' || o.status === 'settling') ? o.payer : null,
    txHash: o.status === 'paid' ? o.txHash : null,
    // What was received: token, amount, chain, transaction. USDC on Base, or shares on Robinhood Chain for a merchant who takes them.
    paidWith: paidWithOf(o),
    received: receivedFor(o),
    paidAt: o.paidAt ? o.paidAt.toISOString() : null,
    expiresAt: o.expiresAt.toISOString(),
    createdAt: o.createdAt.toISOString(),
    livemode: !o.isInternal,
  }
}

// ── The webhook ─────────────────────────────────────────────────────────

export const WEBHOOK_EVENT = 'checkout.order.paid'

/** The event a merchant receives. The id is the same on every retry, so a merchant handles it once. */
export function paidEvent(o: OrderRow) {
  return {
    id: `evt_${o.id}`,
    type: WEBHOOK_EVENT,
    created: (o.paidAt ?? new Date()).toISOString(),
    data: {
      id: o.id,
      reference: o.reference,
      metadata: o.metadata ?? null,
      amountUsdc: usdOfAtomic(o.amountAtomic).toFixed(2),
      displayAmount: o.displayAmount,
      displayCurrency: o.displayCurrency,
      network: o.network,
      payer: o.payer,
      txHash: o.txHash,
      // What was received: token, amount, chain, transaction. `amountUsdc` above is the order's PRICE in dollars;
      // when `paidWith` is `stock` no USDC moved, and `received` lists the shares and the price each was valued at.
      paidWith: paidWithOf(o),
      received: receivedFor(o),
      paidAt: o.paidAt ? o.paidAt.toISOString() : null,
      livemode: !o.isInternal,
    },
  }
}

/** Minutes to wait before delivery round n+1 (each round is three quick tries). After the last, the order's GET is the record. */
export const WEBHOOK_ROUND_GAPS_MIN = [0, 1, 5, 15, 60, 360] as const
export function webhookDue(o: Pick<OrderRow, 'status' | 'webhookAttempts' | 'webhookLastAt' | 'webhookDeliveredAt'>, now: number = Date.now()): boolean {
  if (o.status !== 'paid' || o.webhookDeliveredAt) return false
  if (o.webhookAttempts >= WEBHOOK_ROUND_GAPS_MIN.length) return false
  if (!o.webhookLastAt) return true
  return now - o.webhookLastAt.getTime() >= WEBHOOK_ROUND_GAPS_MIN[o.webhookAttempts] * 60_000
}
