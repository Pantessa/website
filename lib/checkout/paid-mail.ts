// lib/checkout/paid-mail.ts — one email to a store's owner when an order is paid (2026-12-22).
//
// A store with a server hears of a payment from its webhook. A store that only sends pay links has no server, so its
// owner is told by email. ./pay upkeep calls mailPaid after the webhook, on an order the database already says is paid.
//
// IT TOUCHES NOTHING ABOUT THE PAYMENT. It writes one column (paid_mail_at), never the order's status or its webhook
// marks, it stops waiting after PAID_MAIL_TIMEOUT_MS, and it never throws.
//
// ONCE AN ORDER. paid_mail_at is taken with one conditional UPDATE before anything else happens, so the follow-up of
// a payment, a read of the order and the cron can all arrive and one of them sends. The mark is never given back: a
// send that failed may still have been delivered, so the choice here is no email over two. The dashboard is the record.
//
// WHAT IT NEVER HOLDS: a secret, a link that signs anyone in, the payout address in full, the buyer's wallet at all.
// Nothing is logged but a failure's class.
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
}

/** How long a caller waits for the email, the address lookup included. */
export const PAID_MAIL_TIMEOUT_MS = 8_000
/** An order paid longer ago than this is not written about: the news is old, and the owner has seen the dashboard. */
export const PAID_MAIL_WINDOW_MS = 6 * 60 * 60 * 1000

// ── The words ───────────────────────────────────────────────────────────

const when = (d: Date): string => `${d.toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} UTC`
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** The email about one paid order. Pure: the same words whoever sends it. */
export function paidNotice(store: string, o: OrderRow, origin: string): { subject: string; text: string; html: string } {
  const inShares = paidWithOf(o) === 'stock'
  const price = `${usdOfAtomic(o.amountAtomic).toFixed(2)} USDC${o.displayCurrency !== 'USD' && o.displayCurrency !== 'USDC' ? ` (${o.displayCurrency} ${o.displayAmount})` : ''}`
  // The dashboard's own words for what came in (OrdersPanel): amount, symbol, chain. No dollar value is put on shares.
  const arrived = (receivedFor(o) ?? []).map((r) => `${r.amount} ${r.symbol}${r.chain ? ` on ${r.chain}` : ''}`).join(' + ')
  const what = orderDescription(o)
  const url = `${origin.replace(/\/+$/, '')}${STORE_DASHBOARD_PATH}#cko-orders`
  const rows: [string, string][] = [
    ['Store', store],
    [inShares ? 'Order price' : 'Amount', price],
    ['Arrived', arrived],
    ...(what ? ([['For', what]] as [string, string][]) : []),
    ['Order', o.id],
    ['Paid', when(o.paidAt ?? new Date())],
    ['Paid to', shortAddress(o.payoutAddress)],
  ]
  const lead = o.isInternal ? `A test order at ${store} was paid.` : `An order at ${store} was paid.`
  const money = o.isInternal ? 'This was a test order, not a sale.' : `${inShares ? 'The shares' : 'The money'} went straight to your payout address. Pantessa never holds your money.`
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
  emailsOf: (owner: string) => Promise<string[]>
  send: (mail: Mail) => Promise<boolean>
  origin: string
  timeoutMs: number
}

/**
 * The drive's double for the address lookup and the mail service: a JSON file on THIS machine,
 * `{ "<owner>": ["a@shop.example"] }`, named by CHECKOUT_MAIL_FAKE_FILE and read only while the payment double is on
 * (never on a Vercel deployment). What would have been sent is appended to `<file>.sent`, one JSON line an email.
 */
function mailDouble(env: Env = process.env): Pick<PaidMailDeps, 'emailsOf' | 'send'> | null {
  const file = env.CHECKOUT_MAIL_FAKE_FILE
  if (!file || !fakePayOn(env)) return null
  return {
    emailsOf: async (owner) => {
      const mine = (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>)[owner.toLowerCase()]
      return Array.isArray(mine) ? mine.map(String) : []
    },
    send: async (mail) => {
      fs.appendFileSync(`${file}.sent`, `${JSON.stringify(mail)}\n`)
      return true
    },
  }
}
const realDeps = (): PaidMailDeps => ({ emailsOf: (owner) => ownerEmails(owner), send: sendEmail, origin: SITE_URL, timeoutMs: PAID_MAIL_TIMEOUT_MS, ...(mailDouble() ?? {}) })

export type PaidMailOutcome = 'sent' | 'not-due' | 'off' | 'no-address' | 'not-sent' | 'timeout' | 'error'

async function tell(id: string, deps: PaidMailDeps): Promise<PaidMailOutcome> {
  try {
    // The claim: a paid order, recently paid, that nobody has taken up. Everything else ends here with nothing written.
    const now = new Date()
    const claim = await prisma.checkoutOrder.updateMany({ where: { id, status: 'paid', paidMailAt: null, paidAt: { gt: new Date(now.getTime() - PAID_MAIL_WINDOW_MS) } }, data: { paidMailAt: now } })
    if (claim.count !== 1) return 'not-due'
    const order = (await prisma.checkoutOrder.findUnique({ where: { id } })) as OrderRow | null
    const merchant = order ? await prisma.checkoutMerchant.findUnique({ where: { id: order.merchantId }, select: { name: true, owner: true, paidEmail: true } }) : null
    if (!order || !merchant?.paidEmail) return 'off'
    const to = await deps.emailsOf(merchant.owner)
    if (!to.length) return 'no-address'
    const mail = paidNotice(merchant.name, order, deps.origin)
    const sent = await Promise.all(to.map((address) => deps.send({ to: address, ...mail }).catch(() => false)))
    return sent.some(Boolean) ? 'sent' : 'not-sent'
  } catch (e) {
    console.error('[checkout] the owner could not be emailed about a paid order:', (e as Error)?.name ?? 'unknown')
    return 'error'
  }
}

/** Email the owner about a paid order, once. Never throws, and the caller waits at most the timeout. */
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

// ── Whether there is anywhere to send it ────────────────────────────────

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
  // ownerEmails answers an empty list for "none" and for "could not ask" alike, so the answer's status is read here.
  let answered = false
  const watched: typeof fetch = async (...args) => {
    const res = await fetcher(...args)
    answered = res.ok || res.status === 404
    return res
  }
  const found = (await ownerEmails(owner, env, watched)).length > 0
  const value = found ? true : answered ? false : null
  if (onFile.size >= 500) onFile.clear()
  onFile.set(w, { value, until: Date.now() + (value === null ? UNREAD_MS : KNOWN_MS) })
  return value
}
