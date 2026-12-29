// lib/checkout/paid-mail.ts — one email to a store's owner when an order is paid (2026-12-22).
//
// A store with a server hears of a payment from its webhook. A store that only sends pay links has no server, so its
// owner is told by email. ./pay upkeep calls mailPaid after the webhook, on an order the database already says is paid.
//
// IT TOUCHES NOTHING ABOUT THE PAYMENT. It writes its own three columns (paid_mail_*), never the order's status or its
// webhook marks, it stops waiting after PAID_MAIL_TIMEOUT_MS, and it never throws.
//
// ONCE AN ORDER. Each try is taken with one conditional UPDATE before anything else happens, so the follow-up of a
// payment, a read of the order and the cron can all arrive and one of them sends.
//
// TRIED AGAIN WHEN IT FAILED (2026-12-29). Taking a try also writes down when the next one may start, and an outcome
// that is final (sent, turned off, nobody to write to) clears that. So a refusal, an error, a timeout and a server that
// stopped halfway all leave a next try behind, up to PAID_MAIL_TRIES_MAX, and only inside PAID_MAIL_WINDOW_MS.
//
// NEVER TWO. A send that timed out may have been delivered, and nobody here can tell. Every try of an order therefore
// carries the same idempotency key for the same address (paidMailKey): the mail service keeps a key for 24 hours, which
// is longer than the window, and answers a repeat with the first result instead of a second email. When the words
// changed between tries (the store was renamed) it refuses the repeat, which is no second email either.
//
// WHAT IT NEVER HOLDS: a secret, a link that signs anyone in, the payout address in full, the buyer's wallet at all.
// Nothing is logged but a failure's class.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import prisma from '@/lib/db'
import { sendEmail } from '@/lib/email'
import { fakePayOn } from '@/lib/crypto-pay/spec'
import { SITE_URL } from '@/lib/site-url'
import { shortAddress } from './change-spec'
import { orderDescription } from './description'
import { ownerEmails } from './owner-mail'
import { paidWithOf, receivedFor, usdOfAtomic, type OrderRow } from './spec'
import { STORE_DASHBOARD_PATH } from './start-path'

type Env = Record<string, string | undefined>
export interface Mail {
  to: string
  subject: string
  text: string
  html: string
  /** The same for every try of one order to one address: the mail service sends it once. */
  idempotencyKey: string
}

/** How long a caller waits for the email, the address lookup included. */
export const PAID_MAIL_TIMEOUT_MS = 8_000
/** An order paid longer ago than this is not written about: the news is old, and the owner has seen the dashboard. */
export const PAID_MAIL_WINDOW_MS = 6 * 60 * 60 * 1000
/** Minutes from the start of one try until the next may start. Every gap is far longer than a try can take. */
export const PAID_MAIL_RETRY_GAPS_MIN = [4, 20, 60]
/** The first try and one after each gap. */
export const PAID_MAIL_TRIES_MAX = PAID_MAIL_RETRY_GAPS_MIN.length + 1
/** The key every try of this order's email to this address carries. The address is hashed: a key may be logged. */
export const paidMailKey = (orderId: string, to: string): string => `checkout-paid/${orderId}/${createHash('sha256').update(to.trim().toLowerCase()).digest('hex').slice(0, 24)}`

// ── The words ───────────────────────────────────────────────────────────

const when = (d: Date): string => `${d.toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} UTC`
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** The email about one paid order. Pure: the same words whoever sends it. */
export function paidNotice(store: string, o: OrderRow, origin: string): { subject: string; text: string; html: string } {
  const inShares = paidWithOf(o) === 'stock'
  const price = `${usdOfAtomic(o.amountAtomic).toFixed(2)} USDC${o.displayCurrency !== 'USD' && o.displayCurrency !== 'USDC' ? ` (${o.displayCurrency} ${o.displayAmount})` : ''}`
  // The dashboard's own words for what came in (OrdersPanel): amount, symbol, chain.
  const arrived = (receivedFor(o) ?? []).map((r) => `${r.amount} ${r.symbol}${r.chain ? ` on ${r.chain}` : ''}`).join(' + ')
  const worth = (receivedFor(o) ?? []).map((r) => (typeof r.valueUsd === 'number' && Number.isFinite(r.valueUsd) ? `${r.symbol} ${r.valueUsd.toFixed(2)} USD` : '')).filter(Boolean).join(' + ')
  const what = orderDescription(o)
  const url = `${origin.replace(/\/+$/, '')}${STORE_DASHBOARD_PATH}#cko-orders`
  const rows: [string, string][] = [
    ['Store', store],
    [inShares ? 'Order price' : 'Amount', price],
    ['Arrived', arrived],
    // Shares: what each holding was worth at the price read when the buyer paid, as the order holds it. Not a price now.
    ...(inShares && worth ? ([['Worth at the price read for this payment', worth]] as [string, string][]) : []),
    ...(what ? ([['For', what]] as [string, string][]) : []),
    ['Order', o.id],
    ['Paid', when(o.paidAt ?? new Date())],
    ['Paid to', shortAddress(o.payoutAddress)],
  ]
  const lead = o.isInternal ? `A test order at ${store} was paid.` : `An order at ${store} was paid.`
  const money = o.isInternal ? 'This was a test order, not a sale.' : inShares ? 'The shares went straight to your payout address on Robinhood Chain. No USDC was sent for this order: the order price is what the shares were sent to cover. Their worth moves with the market after they arrive. Pantessa never holds your money or your shares.' : 'The money went straight to your payout address. Pantessa never holds your money.'
  const stop = 'To stop these emails, turn them off in the store settings on your dashboard.'
  const subject = `${o.isInternal ? 'Test order paid' : 'Order paid'}: ${inShares ? arrived : price} · ${store}`

  const text = [lead, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', money, '', `See your orders: ${url}`, '', stop, '', 'Pantessa Checkout'].join('\n')
  const cell = 'padding:4px 12px 4px 0;vertical-align:top'
  const html = `<div style="font-family:system-ui,sans-serif;max-width:520px;color:#0b0b0c;line-height:1.55">
    <p style="font-size:13px;font-weight:600;letter-spacing:-0.02em;margin:0 0 20px">pantessa</p>
    <p>${esc(lead)}</p>
    <table style="border-collapse:collapse;font-size:14px;margin:12px 0">${rows.map(([k, v]) => `<tr><td style="${cell};color:#666;white-space:nowrap">${esc(k)}</td><td style="${cell};font-family:ui-monospace,monospace;word-break:break-word">${esc(v)}</td></tr>`).join('')}</table>
    <p>${esc(money)}</p>
    <p><a href="${esc(url)}" style="display:inline-block;background:#5B2FD6;color:#ffffff;padding:10px 18px;text-decoration:none;font-weight:600">See your orders</a></p>
    <p style="color:#888;font-size:12px">${esc(stop)}</p>
  </div>`
  return { subject, text, html }
}

// ── The sending ─────────────────────────────────────────────────────────

export interface PaidMailDeps {
  /** The owner's addresses; null when they could not be read, which is not the same as having none. */
  emailsOf: (owner: string) => Promise<string[] | null>
  send: (mail: Mail) => Promise<boolean>
  origin: string
  timeoutMs: number
}

/**
 * The drive's double for the address lookup and the mail service: a JSON file on THIS machine,
 * `{ "<owner>": ["a@shop.example"] }`, named by CHECKOUT_MAIL_FAKE_FILE and read only while the payment double is on
 * (never on a Vercel deployment). What would have been sent is appended to `<file>.sent`, one JSON line an email.
 * While a file `<file>.fail` exists, the mail service refuses.
 */
function mailDouble(env: Env = process.env): { emailsOf: (owner: string) => Promise<string[]>; send: PaidMailDeps['send'] } | null {
  const file = env.CHECKOUT_MAIL_FAKE_FILE
  if (!file || !fakePayOn(env)) return null
  return {
    emailsOf: async (owner) => {
      const mine = (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>)[owner.toLowerCase()]
      return Array.isArray(mine) ? mine.map(String) : []
    },
    send: async (mail) => {
      if (fs.existsSync(`${file}.fail`)) return false
      fs.appendFileSync(`${file}.sent`, `${JSON.stringify(mail)}\n`)
      return true
    },
  }
}
const realDeps = (): PaidMailDeps => ({
  emailsOf: async (owner) => {
    const r = await askOwnerEmails(owner)
    return r.answered ? r.emails : null
  },
  send: sendEmail,
  // This deployment's own public address (NEXT_PUBLIC_SITE_URL), or www: the constant the change emails use too.
  origin: SITE_URL,
  timeoutMs: PAID_MAIL_TIMEOUT_MS,
  ...(mailDouble() ?? {}),
})

export type PaidMailOutcome = 'sent' | 'not-due' | 'off' | 'no-address' | 'not-sent' | 'timeout' | 'error'

async function tell(id: string, deps: PaidMailDeps): Promise<PaidMailOutcome> {
  try {
    // The claim: a paid order, recently paid, that nobody has taken up, or whose next try is due. Everything else ends
    // here with nothing written. `tries` is the lock: of the callers that read the same count, one gets the try.
    const now = new Date()
    const row = await prisma.checkoutOrder.findUnique({ where: { id }, select: { paidMailAt: true, paidMailTries: true } })
    if (!row || row.paidMailTries >= PAID_MAIL_TRIES_MAX) return 'not-due'
    const gap = PAID_MAIL_RETRY_GAPS_MIN[row.paidMailTries]
    const next = gap === undefined ? null : new Date(now.getTime() + gap * 60_000)
    const claim = await prisma.checkoutOrder.updateMany({
      where: { id, status: 'paid', paidAt: { gt: new Date(now.getTime() - PAID_MAIL_WINDOW_MS) }, paidMailTries: row.paidMailTries, ...(row.paidMailAt ? { paidMailRetryAt: { lte: now } } : { paidMailAt: null }) },
      data: { paidMailAt: row.paidMailAt ?? now, paidMailTries: row.paidMailTries + 1, paidMailRetryAt: next },
    })
    if (claim.count !== 1) return 'not-due'
    // Final: nothing more is owed for this order, whichever try says so and however late.
    const final = async (outcome: PaidMailOutcome): Promise<PaidMailOutcome> => {
      await prisma.checkoutOrder.updateMany({ where: { id }, data: { paidMailRetryAt: null } })
      return outcome
    }
    const order = (await prisma.checkoutOrder.findUnique({ where: { id } })) as OrderRow | null
    const merchant = order ? await prisma.checkoutMerchant.findUnique({ where: { id: order.merchantId }, select: { name: true, owner: true, paidEmail: true } }) : null
    if (!order || !merchant?.paidEmail) return await final('off')
    const to = await deps.emailsOf(merchant.owner)
    if (!to) return 'not-sent'
    if (!to.length) return await final('no-address')
    const mail = paidNotice(merchant.name, order, deps.origin)
    const sent = await Promise.all(to.map((address) => deps.send({ to: address, ...mail, idempotencyKey: paidMailKey(id, address) }).catch(() => false)))
    // One address reached is the owner told: the others are not tried again.
    return sent.some(Boolean) ? await final('sent') : 'not-sent'
  } catch (e) {
    console.error('[checkout] the owner could not be emailed about a paid order:', (e as Error)?.name ?? 'unknown')
    return 'error'
  }
}

/** Email the owner about a paid order: once, and again only when that failed and the next try is due. Never throws, and the caller waits at most the timeout. */
export async function mailPaid(id: string, deps: PaidMailDeps = realDeps()): Promise<PaidMailOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<PaidMailOutcome>((done) => {
    timer = setTimeout(() => done('timeout'), deps.timeoutMs)
  })
  const out = await Promise.race([tell(id, deps), late])
  clearTimeout(timer)
  if (out === 'timeout' || out === 'not-sent') console.error(`[checkout] an order's paid email: ${out}`)
  return out
}

/** The orders whose email failed and is due again, for the cron: a store whose webhook got through has no other upkeep left. */
export async function sweepPaidMail(limit = 10): Promise<number> {
  try {
    const now = new Date()
    const due = await prisma.checkoutOrder.findMany({ where: { status: 'paid', paidAt: { gt: new Date(now.getTime() - PAID_MAIL_WINDOW_MS) }, paidMailRetryAt: { lte: now } }, orderBy: { paidMailRetryAt: 'asc' }, take: limit, select: { id: true } })
    await Promise.all(due.map((o) => mailPaid(o.id)))
    return due.length
  } catch (e) {
    console.error('[checkout] the paid emails due again could not be read:', (e as Error)?.name ?? 'unknown')
    return 0
  }
}

// ── Whether there is anywhere to send it ────────────────────────────────

/**
 * The owner's addresses, and whether they were really read. ownerEmails answers an empty list for "none" and for "could
 * not ask" alike, so the answer's status is read here.
 */
async function askOwnerEmails(owner: string, env: Env = process.env, fetcher: typeof fetch = fetch): Promise<{ emails: string[]; answered: boolean }> {
  let answered = false
  const watched: typeof fetch = async (...args) => {
    const res = await fetcher(...args)
    answered = res.ok || res.status === 404
    return res
  }
  const emails = await ownerEmails(owner, env, watched)
  return { emails, answered: answered || emails.length > 0 }
}

const KNOWN_MS = 5 * 60_000
const UNREAD_MS = 30_000
const onFile = new Map<string, { value: boolean | null; until: number }>()

/**
 * Whether the owner's sign-in has an email address: true, false, or null when that could not be read (Privy did not
 * answer, or this server has no key for it). The address itself never leaves here. Kept a few minutes in memory.
 */
export async function ownerEmailOnFile(owner: string, env: Env = process.env, fetcher: typeof fetch = fetch): Promise<boolean | null> {
  const w = owner.toLowerCase()
  const double = mailDouble(env)
  if (double) return double.emailsOf(w).then((e) => e.length > 0, () => null)
  const kept = onFile.get(w)
  if (kept && kept.until > Date.now()) return kept.value
  const { emails, answered } = await askOwnerEmails(owner, env, fetcher)
  const value = emails.length > 0 ? true : answered ? false : null
  if (onFile.size >= 500) onFile.clear()
  onFile.set(w, { value, until: Date.now() + (value === null ? UNREAD_MS : KNOWN_MS) })
  return value
}
