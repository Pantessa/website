// lib/checkout/link-spec.ts — a merchant's PAY LINK: the pure rules (Pantessa Checkout, 2026-12-18).
//
// A pay link is an address a merchant can hand to anyone (`/pay/l/<id>`). It holds what is being paid for and either
// a fixed amount or none. With none, the link is DYNAMIC: when a visitor presses continue, this server asks the
// merchant's own quote address for the price, server to server, and makes an ordinary Checkout order from the answer.
// From there it is the pay page as it already is: the ways to pay, one payment, the paid webhook.
//
// The rules, each pinned in scripts/checkout-link-pins.ts:
//   · a link never holds a receiving address, and neither does a quote: an order is paid to the merchant's stored
//     payout address, snapshotted by createOrder like any other order
//   · the price is the merchant's SERVER talking to ours. The request is signed with the merchant's webhook secret;
//     the answer must be signed with it too, over this request's own id, so an old answer cannot be replayed
//   · nothing a visitor sends reaches the amount, the currency, the parameters or the return address
//   · an order is made on a PRESS, never on a page load, and a once-link reuses its open order, so pressing twice
//     holds nothing twice
//   · nothing is paid without the visitor's own press on the pay page
//
// No I/O here: the reading and the calling are in ./links.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { MAX_ORDER_CENTS, METADATA_MAX_KEYS, MIN_ORDER_CENTS, centsOf, currencyOf, lifetimeOf, metadataOf, moneyText, referenceOf, returnUrlOf, usdcCentsFor, type DisplayCurrency } from './spec'

type Env = Record<string, string | undefined>

export const LINK_ID_RE = /^pl_[a-z0-9]{16}$/
export const QUOTE_EVENT = 'checkout.link.quote'
/** The most a quote answer may weigh. */
export const QUOTE_MAX_CHARS = 4096
/** How far the answer's signed clock may sit from ours. */
export const QUOTE_CLOCK_SECONDS = 300
export const QUOTE_TIMEOUT_MS = 6000
/** How often a link may be opened: per connection, and per link whoever asks. */
export const LINK_OPENS_IP_HOURLY = 30
export const LINK_OPENS_LINK_HOURLY = 60
export const LINKS_PER_MERCHANT = 500

export interface PayLinkRow {
  id: string
  merchantId: string
  title: string
  params: unknown
  amount: string | null
  currency: string | null
  successUrl: string
  cancelUrl: string | null
  once: boolean
  active: boolean
  isInternal: boolean
  createdAt: Date
}

// ── Words a merchant gives that a visitor reads ─────────────────────────

/** One line of plain text: no control characters, no markup, whitespace collapsed. Null when empty or too long. */
export function plainLine(raw: unknown, max: number, min = 1): string | null {
  if (typeof raw !== 'string') return null
  // Compatibility forms folded, then every control, format (direction marks, joiners, tag characters) and private-use
  // character gone, like a merchant's name (spec merchantNameOf).
  const s = raw.normalize('NFKC').replace(/[\p{Cc}\p{Cf}\p{Co}\u2028\u2029]/gu, ' ').replace(/<[^<>]{0,200}>/g, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim()
  return s.length >= min && s.length <= max ? s : null
}
export const TITLE_MAX = 120
export const titleOf = (raw: unknown): string | null => plainLine(raw, TITLE_MAX, 2)
export const DESCRIPTION_MAX = 160
export const REFUSAL_MAX = 200

// ── Making a link ───────────────────────────────────────────────────────

export type LinkDraft = { ok: true; data: { title: string; params: Record<string, string | number | boolean | null> | null; amount: string | null; currency: DisplayCurrency | null; successUrl: string; cancelUrl: string | null; once: boolean } } | { ok: false; error: string }

/** Where a buyer ends when the link names no return page of its own: Pantessa's thank-you page (app/pay/thanks). */
export const THANKS_PATH = '/pay/thanks'
export const thanksUrlOf = (origin: string): string => `${origin.replace(/\/+$/, '')}${THANKS_PATH}`
/** True when a stored success address is the thank-you page on one of the given origins (this site's own). */
export function isThanksUrl(url: string, origins: string[]): boolean {
  try {
    const u = new URL(url)
    return u.pathname === THANKS_PATH && !u.search && origins.some((o) => o.replace(/\/+$/, '') === u.origin)
  } catch {
    return false
  }
}

/**
 * The order limits, said when the link is MADE, so a link nobody could pay is never handed out. A euro amount is
 * weighed at `usdPerEur` when the server has a rate; with none it is weighed as if a euro were a dollar. The order
 * itself is still weighed again, at the day's rate, when it is made (createOrder).
 */
export function linkAmountFits(cents: number, currency: DisplayCurrency, usdPerEur: number | null): { ok: true } | { ok: false; error: string } {
  const usdc = currency === 'EUR' && usdPerEur !== null ? usdcCentsFor(cents, currency, usdPerEur) ?? cents : cents
  const min = `${MIN_ORDER_CENTS / 100}`
  const max = (MAX_ORDER_CENTS / 100).toLocaleString('en-US')
  if (usdc < MIN_ORDER_CENTS) return { ok: false, error: `That amount is too small to pay. A payment is at least ${min} US dollar${currency === 'EUR' ? ' (about the same in euros)' : ''}.` }
  if (usdc > MAX_ORDER_CENTS) return { ok: false, error: `That amount is too large for one payment. A payment is at most ${max} US dollars${currency === 'EUR' ? ' (about the same in euros)' : ''}.` }
  return { ok: true }
}

export interface LinkDraftOptions {
  /** The success address used when the body gives none: the thank-you page on this site (thanksUrlOf(origin)). */
  thanksUrl?: string
  /** Dollars per euro, to weigh a euro amount against the limits. */
  usdPerEur?: number | null
}

/**
 * A link as its merchant may make it. `hasQuoteUrl`: a link with no amount needs somewhere to ask the price.
 * An empty or missing successUrl means the thank-you page (`opts.thanksUrl`), decided here, on the server.
 */
export function linkDraftOf(body: Record<string, unknown>, hasQuoteUrl: boolean, env: Env = process.env, opts: LinkDraftOptions = {}): LinkDraft {
  const bad = (error: string): LinkDraft => ({ ok: false, error })
  const title = titleOf(body.title)
  if (!title) return bad(`title is what the visitor reads: plain text of 2 to ${TITLE_MAX} characters.`)
  const params = metadataOf(body.params)
  if (!params.ok) return bad(params.reason.replace(/^metadata/, 'params').replace(/ metadata /g, ' params '))
  // One key is kept for the link's own id on the order's metadata.
  if (params.value && Object.keys(params.value).length > METADATA_MAX_KEYS - 1) return bad(`params takes at most ${METADATA_MAX_KEYS - 1} keys.`)
  if (params.value && 'payLink' in params.value) return bad('params may not use the key "payLink": the order carries the link\'s id there.')
  let amount: string | null = null
  let currency: DisplayCurrency | null = null
  if (body.amount !== undefined && body.amount !== null && body.amount !== '') {
    const cents = centsOf(body.amount)
    if (cents === null) return bad('amount must be a number with at most two decimals, like 120 or "120.50". Leave it out for a link priced by your quote address.')
    currency = currencyOf(body.currency)
    if (!currency) return bad('currency must be "USD" or "EUR" when an amount is given.')
    const fits = linkAmountFits(cents, currency, opts.usdPerEur ?? null)
    if (!fits.ok) return bad(fits.error)
    amount = moneyText(cents)
  } else if (!hasQuoteUrl) {
    return bad('A link with no amount is priced by your quote address (your own server), and this store has none. Give the link an amount, or set a quote address on /dashboard/checkout.')
  }
  const givenSuccess = body.successUrl !== undefined && body.successUrl !== null && !(typeof body.successUrl === 'string' && body.successUrl.trim() === '')
  if (!givenSuccess && !opts.thanksUrl) return bad('successUrl must be a URL of at most 600 characters.')
  const success = returnUrlOf(givenSuccess ? body.successUrl : opts.thanksUrl, env)
  if (!success.ok) return bad(`successUrl ${success.reason}.`)
  let cancelUrl: string | null = null
  if (body.cancelUrl !== undefined && body.cancelUrl !== null && body.cancelUrl !== '') {
    const cancel = returnUrlOf(body.cancelUrl, env)
    if (!cancel.ok) return bad(`cancelUrl ${cancel.reason}.`)
    cancelUrl = cancel.url
  }
  if (body.once !== undefined && typeof body.once !== 'boolean') return bad('once is true (one payment and the link is done) or false (the link can be paid again and again).')
  return { ok: true, data: { title, params: params.value, amount, currency, successUrl: success.url, cancelUrl, once: body.once !== false } }
}

// ── The quote: what we ask, and what we take ────────────────────────────

/** The event sent to the merchant's quote address. It names the link and carries the merchant's own params back. */
export function quoteEvent(link: Pick<PayLinkRow, 'id' | 'params' | 'isInternal'>, requestId: string, nowSec: number) {
  return { id: requestId, type: QUOTE_EVENT, created: nowSec, livemode: !link.isInternal, data: { link: link.id, params: link.params ?? null } }
}

/** What the merchant's ANSWER is signed over: its clock, THIS request's id, and its exact body. */
export const quoteAnswerPayload = (t: number | string, requestId: string, body: string): string => `${t}.${requestId}.${body}`
export const signQuoteAnswer = (secret: string, t: number, requestId: string, body: string): string => createHmac('sha256', secret).update(quoteAnswerPayload(t, requestId, body)).digest('hex')

/** True when the answer's `X-Pantessa-Signature: t=<seconds>,v1=<hex>` is the merchant's, for this request, now. */
export function quoteAnswerSigned(secret: string, header: string | null, requestId: string, body: string, nowSec: number): boolean {
  if (!header || header.length > 200) return false
  const t = /(?:^|,)\s*t=(\d{1,12})(?:,|$)/.exec(header)?.[1]
  const v1 = /(?:^|,)\s*v1=([0-9a-f]{64})(?:,|$)/.exec(header)?.[1]
  if (!t || !v1) return false
  if (Math.abs(nowSec - Number(t)) > QUOTE_CLOCK_SECONDS) return false
  const want = Buffer.from(signQuoteAnswer(secret, Number(t), requestId, body), 'hex')
  const got = Buffer.from(v1, 'hex')
  return want.length === got.length && timingSafeEqual(want, got)
}

export interface Quote {
  amount: string
  currency: DisplayCurrency
  reference: string | null
  description: string | null
  metadata: Record<string, string | number | boolean | null> | null
  successUrl: string | null
  cancelUrl: string | null
  expiresInSeconds: number | null
}
export type QuoteRead = { ok: true; quote: Quote } | { ok: false; why: 'refused'; says: string | null } | { ok: false; why: 'malformed'; detail: string }

/**
 * A SIGNED answer, read. A 2xx is a price; any other status is the merchant saying no, with an optional line of its
 * own words for the visitor. Every field is checked by the same rules an order made with an API key meets, and there
 * is no field for an address to be paid: one in the answer is ignored like any unknown key.
 */
export function readQuote(status: number, body: string, env: Env = process.env): QuoteRead {
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return { ok: false, why: 'malformed', detail: 'the answer is not JSON' }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: 'malformed', detail: 'the answer is not a JSON object' }
  const a = raw as Record<string, unknown>
  if (status < 200 || status >= 300) return { ok: false, why: 'refused', says: plainLine(a.error, REFUSAL_MAX) }
  const cents = centsOf(a.amount)
  if (cents === null) return { ok: false, why: 'malformed', detail: 'amount is not a number with at most two decimals' }
  const currency = currencyOf(a.currency)
  if (!currency) return { ok: false, why: 'malformed', detail: 'currency is not "USD" or "EUR"' }
  const reference = referenceOf(a.reference)
  if (!reference.ok) return { ok: false, why: 'malformed', detail: 'reference is not text of at most 200 characters' }
  const metadata = metadataOf(a.metadata)
  if (!metadata.ok) return { ok: false, why: 'malformed', detail: metadata.reason }
  // One key is the link's own id on the order: a quote that would lose a key says so here, not silently later.
  if (metadata.value && Object.keys(metadata.value).filter((k) => k !== 'payLink').length > METADATA_MAX_KEYS - 1) return { ok: false, why: 'malformed', detail: `metadata takes at most ${METADATA_MAX_KEYS - 1} keys on a pay link` }
  let successUrl: string | null = null
  if (a.successUrl !== undefined && a.successUrl !== null && a.successUrl !== '') {
    const s = returnUrlOf(a.successUrl, env)
    if (!s.ok) return { ok: false, why: 'malformed', detail: `successUrl ${s.reason}` }
    successUrl = s.url
  }
  let cancelUrl: string | null = null
  if (a.cancelUrl !== undefined && a.cancelUrl !== null && a.cancelUrl !== '') {
    const c = returnUrlOf(a.cancelUrl, env)
    if (!c.ok) return { ok: false, why: 'malformed', detail: `cancelUrl ${c.reason}` }
    cancelUrl = c.url
  }
  let expiresInSeconds: number | null = null
  if (a.expiresInSeconds !== undefined && a.expiresInSeconds !== null) {
    expiresInSeconds = lifetimeOf(a.expiresInSeconds)
    if (expiresInSeconds === null) return { ok: false, why: 'malformed', detail: 'expiresInSeconds is not a whole number from 60 to 1800' }
  }
  return { ok: true, quote: { amount: moneyText(cents), currency, reference: reference.value, description: plainLine(a.description, DESCRIPTION_MAX), metadata: metadata.value, successUrl, cancelUrl, expiresInSeconds } }
}

/**
 * The body createOrder is handed for a link. Built from the link's STORED row and, for a dynamic link, the merchant's
 * signed quote. There is no parameter for anything a visitor sent.
 */
export function orderBodyFor(link: PayLinkRow, quote: Quote | null): Record<string, unknown> | null {
  const amount = quote ? quote.amount : link.amount
  const currency = quote ? quote.currency : link.currency
  if (!amount || !currency) return null
  const base = quote?.metadata ?? (link.params && typeof link.params === 'object' && !Array.isArray(link.params) ? (link.params as Record<string, unknown>) : {})
  const metadata: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(base).slice(0, METADATA_MAX_KEYS - 1)) if (k !== 'payLink') metadata[k] = v
  metadata.payLink = link.id
  return {
    amount,
    currency,
    reference: quote?.reference ?? link.id,
    metadata,
    successUrl: quote?.successUrl ?? link.successUrl,
    cancelUrl: quote?.cancelUrl ?? link.cancelUrl ?? undefined,
    ...(quote?.expiresInSeconds ? { expiresInSeconds: quote.expiresInSeconds } : {}),
  }
}

// ── What each side reads ────────────────────────────────────────────────

export type LinkState = 'open' | 'closed' | 'paid'

/** What the link's page draws, and nothing more: never the params, the return addresses or anything about a payer. */
export function publicLink(link: PayLinkRow, merchantName: string, state: LinkState) {
  return {
    id: link.id,
    merchant: merchantName,
    title: link.title,
    state,
    // A fixed link says its amount. A dynamic one has none to say until the merchant is asked.
    amount: link.amount,
    currency: link.currency,
    once: link.once,
  }
}

/** The link as its merchant reads it. `paidCount`, when the caller counted it: orders paid through this link. */
export function merchantLink(link: PayLinkRow, origin: string, paidCount?: number) {
  return {
    id: link.id,
    url: `${origin}/pay/l/${link.id}`,
    title: link.title,
    params: link.params ?? null,
    amount: link.amount,
    currency: link.currency,
    priced: link.amount ? ('fixed' as const) : ('quote' as const),
    successUrl: link.successUrl,
    cancelUrl: link.cancelUrl,
    once: link.once,
    active: link.active,
    createdAt: link.createdAt.toISOString(),
    livemode: !link.isInternal,
    // The buyer ends on Pantessa's own thank-you page (no return page was given).
    thanksPage: isThanksUrl(link.successUrl, [origin]),
    ...(paidCount !== undefined ? { paidCount } : {}),
  }
}
