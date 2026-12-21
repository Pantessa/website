// lib/checkout/change-spec.ts — the second step on a store's three guarded settings: the pure rules (2026-12-21).
//
// WHY. Where a store is paid, where its links ask their price and where its webhook goes each change from a signed-in
// session, and the first two also need a fresh signature from the owner's wallet. For an owner who signed in with
// email, Google or Apple that wallet signs with no prompt, so the signature is the same factor as the sign-in: whoever
// holds the sign-in, or a script running in the signed-in tab, can make it. The second step is the server's and
// neither of them can finish it alone:
//   1. EVERY change to one of the three is told to the owner by email: what changed, from what to what, when, and
//      what to do about it. With no email on the sign-in (a plain wallet) none is sent and the signature is the guard.
//   2. A change to the PAYOUT ADDRESS of a store that has a paid order is HELD for PAYOUT_HOLD_SECONDS. The store's
//      row keeps the old address until then, so every new order still snapshots the old one. One press cancels it.
//   3. The email's cancel link works with no sign-in and no wallet: a secret used once, good until the change takes
//      effect. It can only cancel. It never sets, restores or applies an address.
//
// Nothing here changes how an order is paid: the payee is still the store's row, set only from a signed-in session
// and snapshotted onto each order (./spec THE ONE RULE). This file is pure and client-safe; ./changes is the database.

/** How long a payout change waits on a store that has a paid order. The one place this number lives. */
export const PAYOUT_HOLD_SECONDS = 24 * 60 * 60

/** Changes to the three guarded settings one store may make in an hour. Each one can send an email. */
export const CHANGES_PER_STORE_HOURLY = 10

/** Tries one connection gets at the cancel link's route in an hour. */
export const CANCEL_CALLS_IP_HOURLY = 60

export type GuardedField = 'payoutAddress' | 'quoteUrl' | 'webhookUrl'
export const GUARDED_FIELDS: readonly GuardedField[] = ['payoutAddress', 'quoteUrl', 'webhookUrl']
export const FIELD_WORDS: Record<GuardedField, string> = { payoutAddress: 'payout address', quoteUrl: 'quote address', webhookUrl: 'webhook address' }

/** Whether a payout change waits: a store that has been paid at least once. */
export const payoutHeld = (paidOrders: number): boolean => paidOrders > 0

/** 0x52e1…9c40 */
export const shortAddress = (a: string): string => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a)

/** A URL as the record and the email keep it: its origin and path. A query can carry a secret, so it is never kept. */
export function shownUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    return `${u.origin}${u.pathname}${u.search ? ' (its query is not shown)' : ''}`
  } catch {
    return null
  }
}

/** What a change's record holds for a value: an address in full, a URL without its query, null for none. */
export const recordedValue = (field: GuardedField, value: string | null | undefined): string | null => (field === 'payoutAddress' ? (value ? value.toLowerCase() : null) : shownUrl(value))
/** What a person reads for a recorded value: an address shortened, a URL as recorded, "none". */
export const readValue = (field: GuardedField, recorded: string | null | undefined): string => (recorded ? (field === 'payoutAddress' ? shortAddress(recorded) : recorded) : 'none')

// ── The cancel link ─────────────────────────────────────────────────────

/** The page the email's link opens. Public: the secret in the link is the whole authority. */
export const CANCEL_PATH = '/checkout/change'
/** The secret's shape: 32 random bytes. Anything else is refused before the database is asked. */
export const CANCEL_TOKEN_RE = /^cc_[A-Za-z0-9_-]{43}$/
/**
 * The link. The secret rides in the FRAGMENT, which a browser never sends to a server: it is in no request line, no
 * access log, no referrer and no page-path record. The page reads it, takes it out of the address bar and posts it.
 */
export const cancelLink = (origin: string, token: string): string => `${origin.replace(/\/+$/, '')}${CANCEL_PATH}#${token}`

// ── The email ───────────────────────────────────────────────────────────

const when = (d: Date): string => `${d.toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} UTC`
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export interface ChangeNoticeInput {
  store: string
  field: GuardedField
  /** As recorded (recordedValue): an address in full, a URL without its query, null for none. */
  oldValue: string | null
  newValue: string | null
  at: Date
  /** Set for a held payout change: when it takes effect, and the link that cancels it. */
  held?: { effectiveAt: Date; cancelUrl: string } | null
  dashboardUrl: string
}

/** The email about one change. Pure: the same words whoever sends it. Addresses are shortened, URLs carry no query. */
export function changeNotice(n: ChangeNoticeInput): { subject: string; text: string; html: string } {
  const what = FIELD_WORDS[n.field]
  const rows: [string, string][] = [
    ['Store', n.store],
    ['Changed', what],
    ['Was', readValue(n.field, n.oldValue)],
    ['New', readValue(n.field, n.newValue)],
    [n.held ? 'Asked' : 'When', when(n.at)],
    ...(n.held ? ([['Takes effect', when(n.held.effectiveAt)]] as [string, string][]) : []),
  ]
  const lead = n.held
    ? `Someone signed in to Pantessa as the owner of ${n.store} and asked to change its ${what}. The change is waiting. It has not taken effect.`
    : `Someone signed in to Pantessa as the owner of ${n.store} and changed its ${what}. The change is in effect now.`
  const until = n.held ? 'Until it takes effect, every new order is still paid to the old address. Orders already made keep the address they were made with.' : n.field === 'payoutAddress' ? 'This store has no paid order yet, so the change did not wait. Orders already made keep the address they were made with.' : null
  const notYou = n.held
    ? 'If this was not you, cancel it with the link below. It needs no sign-in, works once, and stops working when the change takes effect.'
    : `If this was not you, sign in at ${n.dashboardUrl}, put the old value back and pause the store while you check. If you cannot sign in, reply to this email.`
  const after = 'Then change the password of the email or account you sign in to Pantessa with.'
  const subject = n.held ? `A change to your store's ${what} is waiting · Pantessa` : `Your store's ${what} was changed · Pantessa`

  const text = [lead, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', ...(until ? [until, ''] : []), 'If this was you, there is nothing to do.', '', notYou, ...(n.held ? [n.held.cancelUrl] : []), '', after, '', 'Pantessa Checkout'].join('\n')

  const cell = 'padding:4px 12px 4px 0;vertical-align:top'
  const html = `<div style="font-family:system-ui,sans-serif;max-width:520px;color:#0b0b0c;line-height:1.55">
    <p style="font-size:13px;font-weight:600;letter-spacing:-0.02em;margin:0 0 20px">pantessa</p>
    <p>${esc(lead)}</p>
    <table style="border-collapse:collapse;font-size:14px;margin:12px 0">${rows.map(([k, v]) => `<tr><td style="${cell};color:#666">${esc(k)}</td><td style="${cell};font-family:ui-monospace,monospace;word-break:break-all">${esc(v)}</td></tr>`).join('')}</table>
    ${until ? `<p>${esc(until)}</p>` : ''}
    <p>If this was you, there is nothing to do.</p>
    <p>${esc(notYou)}</p>
    ${n.held ? `<p><a href="${esc(n.held.cancelUrl)}" style="display:inline-block;background:#5B2FD6;color:#ffffff;padding:10px 18px;text-decoration:none;font-weight:600">Cancel this change</a></p>` : ''}
    <p>${esc(after)}</p>
    <p style="color:#888;font-size:12px">Pantessa Checkout sends this for every change to where a store is paid, where its links ask their price and where its webhook goes.</p>
  </div>`
  return { subject, text, html }
}
