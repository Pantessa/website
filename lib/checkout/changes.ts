// lib/checkout/changes.ts — the second step on a store's guarded settings: the record, the hold, the cancel, the email (2026-12-21).
//
// The rules are ./change-spec. This file is the database side (checkout_merchant_changes,
// prisma/ddl/2026-12-21-checkout-store-changes.sql) and the sending.
//
// THE HOLD. A held payout change is a `pending` row here and NOTHING on the store's row: checkout_merchants keeps the
// old address until the change's time has come, so the one snapshot line in ./pay createOrder keeps reading the old
// one with no rule of its own to get wrong. applyDuePayout moves a due change onto the store's row, in one statement,
// and is called where the row is about to be read for money or shown to its owner (createOrder, the store's GET and
// PATCH) and by the cron for the store nobody reads. If it cannot run, the store's row is left as it is: the old address.
//
// THE CANCEL SECRET is made here, handed to the one caller that writes the email, and never stored: the row keeps its
// SHA-256. It is single-use and good until the change takes effect, and both are one conditional UPDATE (cancelByToken).
// It can only turn a pending change into a cancelled one. No path from it writes an address anywhere.
//
// Nothing in this file is logged but a failure's class. Never a secret, an address or an email.
import { createHash, randomBytes } from 'node:crypto'
import prisma from '@/lib/db'
import { sendEmail } from '@/lib/email'
import { mintSlug } from '@/lib/intent-links'
import { SITE_URL } from '@/lib/site-url'
import { hashIp, hourStartUTC } from '@/lib/turn-limits'
import { CANCEL_CALLS_IP_HOURLY, CANCEL_TOKEN_RE, CHANGES_PER_STORE_HOURLY, PAYOUT_HOLD_SECONDS, cancelLink, changeNotice, payoutHeld, recordedValue, type GuardedField } from './change-spec'
import { ownerEmails } from './owner-mail'
import type { MerchantRow } from './pay'

const ADDRESS_RE = /^0x[0-9a-f]{40}$/

export const mintCancelToken = (): string => `cc_${randomBytes(32).toString('base64url')}`
export const cancelHashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

/** A held payout change as the dashboard and the cancel page read it. */
export interface PendingPayout {
  id: string
  /** What the store pays now, and until effectiveAt. */
  from: string
  /** What it pays from effectiveAt on. */
  address: string
  requestedAt: Date
  effectiveAt: Date
  /** An email about it was handed to the mail service. */
  notified: boolean
}
interface PendingRow {
  id: string
  old_value: string | null
  new_value: string | null
  created_at: Date
  effective_at: Date
  notified: boolean
}
const pendingOf = (r: PendingRow): PendingPayout => ({ id: r.id, from: r.old_value ?? '', address: r.new_value ?? '', requestedAt: r.created_at, effectiveAt: r.effective_at, notified: r.notified })
export const pendingView = (p: PendingPayout | null) => (p ? { address: p.address, requestedAt: p.requestedAt.toISOString(), effectiveAt: p.effectiveAt.toISOString(), notified: p.notified } : null)

/** The store's held payout change, if one is waiting. THROWS when the record cannot be read: a caller deciding what to do with money must not take "unreadable" for "none". */
export async function pendingPayout(merchantId: string): Promise<PendingPayout | null> {
  const rows = await prisma.$queryRaw<PendingRow[]>`
    SELECT id, old_value, new_value, created_at, effective_at, notified
    FROM checkout_merchant_changes
    WHERE merchant_id = ${merchantId} AND field = 'payoutAddress' AND status = 'pending'
    LIMIT 1
  `
  return rows[0] ? pendingOf(rows[0]) : null
}

/**
 * A held payout change whose time has come becomes the store's payout address. ONE statement: the change is marked
 * applied and the store's row is written together or not at all, and two callers racing apply it once. Returns the
 * store as it now stands. On any failure the store is returned unchanged: it keeps paying the old address.
 */
export async function applyDuePayout<M extends Pick<MerchantRow, 'id' | 'payoutAddress'>>(merchant: M): Promise<M> {
  try {
    const rows = await prisma.$queryRaw<{ payout_address: string }[]>`
      WITH due AS (
        UPDATE checkout_merchant_changes c
        SET status = 'applied', settled_at = now()
        WHERE c.merchant_id = ${merchant.id} AND c.field = 'payoutAddress' AND c.status = 'pending' AND c.effective_at <= now() AND c.new_value ~ '^0x[0-9a-f]{40}$'
        RETURNING c.merchant_id, c.new_value
      )
      UPDATE checkout_merchants m
      SET payout_address = due.new_value, changed_at = now()
      FROM due
      WHERE m.id = due.merchant_id
      RETURNING m.payout_address
    `
    return rows[0] ? { ...merchant, payoutAddress: rows[0].payout_address } : merchant
  } catch (e) {
    console.error('[checkout] a due payout change could not be applied:', (e as Error).name)
    return merchant
  }
}

/** The same, for every store with a due change (the cron: the store nobody reads). Returns how many were applied. */
export async function applyDuePayouts(): Promise<number> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH due AS (
      UPDATE checkout_merchant_changes c
      SET status = 'applied', settled_at = now()
      WHERE c.field = 'payoutAddress' AND c.status = 'pending' AND c.effective_at <= now() AND c.new_value ~ '^0x[0-9a-f]{40}$'
      RETURNING c.merchant_id, c.new_value
    )
    UPDATE checkout_merchants m
    SET payout_address = due.new_value, changed_at = now()
    FROM due
    WHERE m.id = due.merchant_id
    RETURNING m.id
  `
  return rows.length
}

/** True when this store is over its hourly allowance of guarded changes. Fails CLOSED: a change is never urgent. */
export async function overChangeRate(merchantId: string): Promise<boolean> {
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${`cmc:${merchantId}`}, ${hourStartUTC()}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > CHANGES_PER_STORE_HOURLY
  } catch {
    return true
  }
}

/** True when this connection is over its hourly tries at the cancel link's route. Fails OPEN: an owner must be able to cancel. */
export async function overCancelRate(ip: string | null): Promise<boolean> {
  if (!ip) return false
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${`cmx:${hashIp(ip)}`}, ${hourStartUTC()}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > CANCEL_CALLS_IP_HOURLY
  } catch {
    return false
  }
}

/** What a caller is handed for a new held change. `token` goes into the owner's email and nowhere else. */
export interface Held {
  id: string
  token: string
  pending: PendingPayout
}

/**
 * Hold a payout change: the store's row is NOT touched. A change already waiting is replaced (its cancel link dies
 * with it) and the wait starts again from now, on the database's clock. Throws when the record cannot be written, so
 * the caller changes nothing.
 */
export async function holdPayout(merchant: Pick<MerchantRow, 'id' | 'payoutAddress'>, address: string): Promise<Held> {
  const to = address.toLowerCase()
  if (!ADDRESS_RE.test(to)) throw new Error('not an address')
  const id = `cmc_${mintSlug(20)}`
  const token = mintCancelToken()
  const [, rows] = await prisma.$transaction([
    prisma.$executeRaw`
      UPDATE checkout_merchant_changes SET status = 'replaced', settled_at = now()
      WHERE merchant_id = ${merchant.id} AND field = 'payoutAddress' AND status = 'pending'
    `,
    prisma.$queryRaw<PendingRow[]>`
      INSERT INTO checkout_merchant_changes (id, merchant_id, field, old_value, new_value, status, effective_at, cancel_hash)
      VALUES (${id}, ${merchant.id}, 'payoutAddress', ${merchant.payoutAddress.toLowerCase()}, ${to}, 'pending', now() + (${PAYOUT_HOLD_SECONDS}::int * interval '1 second'), ${cancelHashOf(token)})
      RETURNING id, old_value, new_value, created_at, effective_at, notified
    `,
  ])
  return { id, token, pending: pendingOf(rows[0]) }
}

/**
 * What becomes of a payout change the owner's wallet has signed for. THE ONE DECISION:
 *   · `now`      the store has never been paid: the caller writes the new address to the store's row, as before
 *   · `held`     the store has a paid order: the change waits (holdPayout) and the store's row is not touched
 *   · `waiting`  the store has a paid order and this very address is already waiting: nothing new, no second email
 * The count of paid orders and the record are read here; if either cannot be read this throws, and nothing changes.
 */
export async function payoutChangeFor(merchant: Pick<MerchantRow, 'id' | 'payoutAddress'>, address: string): Promise<{ kind: 'now' } | { kind: 'held'; held: Held } | { kind: 'waiting'; pending: PendingPayout }> {
  const paidOrders = await prisma.checkoutOrder.count({ where: { merchantId: merchant.id, status: 'paid' } })
  if (!payoutHeld(paidOrders)) return { kind: 'now' }
  const waiting = await pendingPayout(merchant.id)
  if (waiting && waiting.address === address.toLowerCase()) return { kind: 'waiting', pending: waiting }
  return { kind: 'held', held: await holdPayout(merchant, address) }
}

/** Write down a change that took effect at once. Best effort: the change already happened; null when the record could not be written. */
export async function recordApplied(merchantId: string, field: GuardedField, oldValue: string | null, newValue: string | null): Promise<string | null> {
  const id = `cmc_${mintSlug(20)}`
  try {
    await prisma.$executeRaw`
      INSERT INTO checkout_merchant_changes (id, merchant_id, field, old_value, new_value, status, settled_at)
      VALUES (${id}, ${merchantId}, ${field}, ${recordedValue(field, oldValue)}, ${recordedValue(field, newValue)}, 'applied', now())
    `
    return id
  } catch (e) {
    console.error('[checkout] a store change could not be written to the record:', (e as Error).name)
    return null
  }
}

/** The dashboard's press: the store's waiting payout change is cancelled. True when one was. */
export async function cancelPendingPayout(merchantId: string): Promise<boolean> {
  const n = await prisma.$executeRaw`
    UPDATE checkout_merchant_changes SET status = 'cancelled', cancelled_via = 'dashboard', settled_at = now()
    WHERE merchant_id = ${merchantId} AND field = 'payoutAddress' AND status = 'pending'
  `
  return n > 0
}

/** What the cancel page shows for a link that still works: the store's name and the change. Null for any other link. */
export async function lookByToken(token: unknown): Promise<{ store: string; from: string; address: string; requestedAt: Date; effectiveAt: Date } | null> {
  if (typeof token !== 'string' || !CANCEL_TOKEN_RE.test(token)) return null
  const rows = await prisma.$queryRaw<(PendingRow & { name: string })[]>`
    SELECT c.id, c.old_value, c.new_value, c.created_at, c.effective_at, c.notified, m.name
    FROM checkout_merchant_changes c JOIN checkout_merchants m ON m.id = c.merchant_id
    WHERE c.cancel_hash = ${cancelHashOf(token)} AND c.field = 'payoutAddress' AND c.status = 'pending' AND c.cancel_used_at IS NULL AND c.effective_at > now()
    LIMIT 1
  `
  const r = rows[0]
  return r ? { store: r.name, from: r.old_value ?? '', address: r.new_value ?? '', requestedAt: r.created_at, effectiveAt: r.effective_at } : null
}

/**
 * The email's link: cancel the waiting change it was made for. SINGLE-USE AND EXPIRING in one conditional UPDATE: it
 * matches only a change that is still pending, whose secret was never used, before its time. It writes this row and
 * no other: the store keeps the address it has. Null when the link does not work (used, cancelled, replaced, in
 * effect, or never real), and the answer does not say which.
 */
export async function cancelByToken(token: unknown): Promise<{ keeps: string } | null> {
  if (typeof token !== 'string' || !CANCEL_TOKEN_RE.test(token)) return null
  const rows = await prisma.$queryRaw<{ old_value: string | null }[]>`
    UPDATE checkout_merchant_changes
    SET status = 'cancelled', cancelled_via = 'email', cancel_used_at = now(), settled_at = now()
    WHERE cancel_hash = ${cancelHashOf(token)} AND field = 'payoutAddress' AND status = 'pending' AND cancel_used_at IS NULL AND effective_at > now()
    RETURNING old_value
  `
  return rows[0] ? { keeps: rows[0].old_value ?? '' } : null
}

// ── Telling the owner ───────────────────────────────────────────────────

/** One change to tell the owner about. `held` carries the cancel secret from holdPayout to the email and stops there. */
export interface ChangeToTell {
  /** The record's row, when it was written. */
  id: string | null
  field: GuardedField
  oldValue: string | null
  newValue: string | null
  held?: { token: string; effectiveAt: Date } | null
}

export interface TellDeps {
  emailsOf: (owner: string) => Promise<string[]>
  send: (mail: { to: string; subject: string; html: string; text: string }) => Promise<boolean>
  origin: string
}
const REAL: TellDeps = { emailsOf: (owner) => ownerEmails(owner), send: sendEmail, origin: SITE_URL }

/**
 * Email the owner about each change, at every address on their sign-in. Returns whether an email was handed to the
 * mail service for every change (false with no address on file: a plain wallet sign-in). Never throws: the change
 * and the hold do not depend on the email. The link's origin is this deployment's own constant, never a request header.
 */
export async function tellOwner(merchant: Pick<MerchantRow, 'id' | 'name' | 'owner'>, changes: ChangeToTell[], deps: TellDeps = REAL): Promise<boolean> {
  if (!changes.length) return false
  try {
    const to = await deps.emailsOf(merchant.owner)
    if (!to.length) return false
    const at = new Date()
    let all = true
    for (const c of changes) {
      const mail = changeNotice({
        store: merchant.name,
        field: c.field,
        oldValue: recordedValue(c.field, c.oldValue),
        newValue: recordedValue(c.field, c.newValue),
        at,
        held: c.held ? { effectiveAt: c.held.effectiveAt, cancelUrl: cancelLink(deps.origin, c.held.token) } : null,
        dashboardUrl: `${deps.origin}/dashboard/checkout`,
      })
      const sent = (await Promise.all(to.map((address) => deps.send({ to: address, ...mail }).catch(() => false)))).some(Boolean)
      if (sent && c.id) await prisma.$executeRaw`UPDATE checkout_merchant_changes SET notified = true WHERE id = ${c.id}`.catch(() => undefined)
      all = all && sent
    }
    return all
  } catch (e) {
    console.error('[checkout] the owner could not be told of a store change:', (e as Error).name)
    return false
  }
}
