// lib/checkout/links.ts — a merchant's pay link: the reading, the quote call and the opening (2026-12-18).
// The rules are in ./link-spec. Everything here that reaches an amount reads the link's STORED row or the merchant's
// signed answer; openLink takes no body at all.
import prisma from '@/lib/db'
import { mintSlug } from '@/lib/intent-links'
import { SITE_URL } from '@/lib/site-url'
import { createOrder, type MerchantRow } from './pay'
import { localUrlsOk, statusOf, type OrderRow } from './spec'
import { buildDelivery, resolvesPublic, webhookUrlOf } from './webhook'
import { LINK_ID_RE, QUOTE_MAX_CHARS, QUOTE_TIMEOUT_MS, orderBodyFor, quoteAnswerSigned, quoteEvent, readQuote, type LinkState, type PayLinkRow, type Quote } from './link-spec'

type Env = Record<string, string | undefined>

export const findLink = async (id: string): Promise<PayLinkRow | null> => (LINK_ID_RE.test(id) ? ((await prisma.checkoutPayLink.findUnique({ where: { id } })) as PayLinkRow | null) : null)

/** The order a once-link already has: the paid (or being settled) one first, else its open one. */
async function standingOrder(link: PayLinkRow, now = Date.now()): Promise<{ paid: OrderRow | null; open: OrderRow | null }> {
  const rows = (await prisma.checkoutOrder.findMany({ where: { payLinkId: link.id, status: { in: ['paid', 'settling', 'open'] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 50 })) as OrderRow[]
  return { paid: rows.find((o) => o.status === 'paid' || o.status === 'settling') ?? null, open: rows.find((o) => statusOf(o, now) === 'open') ?? null }
}

export async function linkState(link: PayLinkRow, merchant: Pick<MerchantRow, 'paused'>): Promise<LinkState> {
  if (link.once && (await standingOrder(link)).paid) return 'paid'
  return link.active && !merchant.paused ? 'open' : 'closed'
}

// ── Asking the merchant for the price ───────────────────────────────────

export type Asked = { ok: true; quote: Quote } | { ok: false; why: 'unreachable' | 'unsigned' | 'malformed' | 'refused'; says?: string | null; detail?: string }

const isLocalDrillUrl = (u: URL) => u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')

/**
 * One signed POST to the merchant's quote address, behind the webhook's own fence (https, a public name, no
 * redirects, every resolved address public). The answer counts only when it is signed with the merchant's secret
 * over this request's id. Never throws.
 */
export async function askQuote(merchant: Pick<MerchantRow, 'quoteUrl' | 'webhookSecret'>, link: PayLinkRow, env: Env = process.env): Promise<Asked> {
  if (!merchant.quoteUrl) return { ok: false, why: 'unreachable', detail: 'the merchant has no quote address' }
  let target: URL
  try {
    target = new URL(merchant.quoteUrl)
  } catch {
    return { ok: false, why: 'unreachable', detail: 'the quote address is not a URL' }
  }
  if (!(localUrlsOk(env) && isLocalDrillUrl(target))) {
    if (!webhookUrlOf(merchant.quoteUrl, {}).ok) return { ok: false, why: 'unreachable', detail: 'the quote address is not a public https address' }
    if (!(await resolvesPublic(target.hostname))) return { ok: false, why: 'unreachable', detail: 'the quote address does not resolve to a public address' }
  }
  const requestId = `cq_${mintSlug(24)}`
  const { body, headers } = buildDelivery(merchant.webhookSecret, quoteEvent(link, requestId, Math.floor(Date.now() / 1000)), Math.floor(Date.now() / 1000))
  let status: number
  let text: string
  let signature: string | null
  try {
    const res = await fetch(target, { method: 'POST', headers: { ...headers, 'user-agent': 'Pantessa-Checkout-Quote/1' }, body, signal: AbortSignal.timeout(QUOTE_TIMEOUT_MS), redirect: 'error' })
    const declared = Number(res.headers.get('content-length') ?? 0)
    if (declared > QUOTE_MAX_CHARS * 4) return { ok: false, why: 'malformed', detail: 'the answer is too long' }
    status = res.status
    signature = res.headers.get('x-pantessa-signature')
    text = await res.text()
  } catch {
    return { ok: false, why: 'unreachable', detail: 'the quote address did not answer in time' }
  }
  if (text.length > QUOTE_MAX_CHARS) return { ok: false, why: 'malformed', detail: 'the answer is too long' }
  // Unsigned words are nobody's: neither a price nor a refusal is read from them.
  if (!quoteAnswerSigned(merchant.webhookSecret, signature, requestId, text, Math.floor(Date.now() / 1000))) return { ok: false, why: 'unsigned', detail: `the answer (HTTP ${status}) was not signed for this request` }
  const read = readQuote(status, text, env)
  if (read.ok) return read
  return read.why === 'refused' ? { ok: false, why: 'refused', says: read.says } : { ok: false, why: 'malformed', detail: read.detail }
}

// ── Opening a link: the press ───────────────────────────────────────────

export type Opened =
  | { ok: true; url: string; orderId: string; reused: boolean; description: string | null }
  | { ok: false; http: number; error: string; state?: LinkState; says?: string | null; log?: string }

/**
 * A visitor pressed continue. Takes the link and its merchant as stored, and NOTHING from the request. A once-link
 * hands back the order it already has (paid, or still open); otherwise the price is the link's own or the merchant's
 * signed quote, and one ordinary order is made, paid to the merchant's stored address like any other.
 */
export async function openLink(link: PayLinkRow, merchant: MerchantRow, internalRun: boolean, env: Env = process.env): Promise<Opened> {
  const urlOf = (id: string) => `${SITE_URL}/pay/${id}`
  if (link.merchantId !== merchant.id) return { ok: false, http: 404, error: 'There is no pay link at this address.' }
  if (link.once) {
    const standing = await standingOrder(link)
    if (standing.paid) return { ok: true, url: urlOf(standing.paid.id), orderId: standing.paid.id, reused: true, description: null }
    if (standing.open && link.active && !merchant.paused) return { ok: true, url: urlOf(standing.open.id), orderId: standing.open.id, reused: true, description: null }
  }
  if (!link.active) return { ok: false, http: 410, state: 'closed', error: `${merchant.name} closed this link. Nothing was charged.` }
  if (merchant.paused) return { ok: false, http: 403, state: 'closed', error: `${merchant.name} is not taking payments just now. Nothing was charged.` }

  let quote: Quote | null = null
  if (!link.amount) {
    const asked = await askQuote(merchant, link, env)
    if (!asked.ok) {
      if (asked.why === 'refused') return { ok: false, http: 409, says: asked.says ?? null, error: `${merchant.name} did not give a price for this, so no order was made. Nothing was charged.` }
      return { ok: false, http: 502, log: `${asked.why}: ${asked.detail ?? ''}`, error: `${merchant.name} could not be reached for the price just now, so no order was made. Nothing was charged. Try again in a minute.` }
    }
    quote = asked.quote
  }
  const body = orderBodyFor(link, quote)
  if (!body) return { ok: false, http: 502, error: 'This link has no price. Nothing was charged.' }
  const make = () => createOrder(merchant, body, internalRun || link.isInternal, { payLinkId: link.id })
  let made: Awaited<ReturnType<typeof make>>
  if (link.once) {
    // Two presses at the same moment: one at a time for this link (a lock held for this transaction only), and the
    // second finds the first one's order instead of making its own.
    const out = await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`checkout-pay-link:${link.id}`}))`
        const first = (await standingOrder(link)).open
        return first ? { first } : { made: await make() }
      },
      { maxWait: 10_000, timeout: 20_000 },
    )
    if ('first' in out && out.first) return { ok: true, url: urlOf(out.first.id), orderId: out.first.id, reused: true, description: null }
    made = (out as { made: Awaited<ReturnType<typeof make>> }).made
  } else {
    made = await make()
  }
  if (!made.ok) return { ok: false, http: made.http >= 500 ? made.http : 502, log: made.error, error: made.http >= 500 ? made.error : `${merchant.name}'s price could not be made into an order. Nothing was charged.` }
  return { ok: true, url: urlOf(made.order.id), orderId: made.order.id, reused: false, description: quote?.description ?? null }
}
