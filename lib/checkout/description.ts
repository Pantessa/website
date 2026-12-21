// lib/checkout/description.ts — what an order is for, in the shop's own words (2026-12-21).
//
// An order may carry one short line of plain text: "Stay 12 to 15 March", "Invoice 1042". The shop's server sends it
// with the order (POST /api/checkout/orders `description`), the buyer reads it on the pay page under the shop's name,
// and the shop reads it back on the order. It is words only: it never changes the amount, the payee or anything a
// wallet signs. It is cleaned the way a pay link's title is (./link-spec plainLine): no markup, no control or
// direction characters, whitespace collapsed. A page draws it as text, never as HTML.
import prisma from '@/lib/db'
import { plainLine } from './link-spec'

/** The longest description an order keeps. The same length a pay link's quote may describe itself in. */
export const ORDER_DESCRIPTION_MAX = 160

export type Described = { ok: true; value: string | null } | { ok: false; reason: string }

/** The `description` of an order's body. Absent, null or blank is no description; anything else must be one short line. */
export function descriptionOf(raw: unknown): Described {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  const reason = `description must be plain text of at most ${ORDER_DESCRIPTION_MAX} characters.`
  if (typeof raw !== 'string') return { ok: false, reason }
  if (raw.trim() === '') return { ok: true, value: null }
  // Refused before cleaning when far too long, so a huge body is never normalised.
  if (raw.length > ORDER_DESCRIPTION_MAX * 4) return { ok: false, reason }
  const clean = plainLine(raw, ORDER_DESCRIPTION_MAX)
  // Nothing readable was left (only markup or control characters): no description, not an error.
  if (clean === null) return plainLine(raw, ORDER_DESCRIPTION_MAX * 4) === null ? { ok: true, value: null } : { ok: false, reason }
  return { ok: true, value: clean }
}

/** Words that came from somewhere longer (a pay link's title, a quote's own description), cut to fit. Null when empty. */
export function descriptionFrom(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const clean = plainLine(raw.slice(0, ORDER_DESCRIPTION_MAX * 4), ORDER_DESCRIPTION_MAX * 4)
  if (!clean) return null
  return clean.length <= ORDER_DESCRIPTION_MAX ? clean : `${clean.slice(0, ORDER_DESCRIPTION_MAX - 3).trimEnd()}...`
}

/** An order row's description. The column is newer than the row type in ./spec, so it is read by name here. */
export function orderDescription(o: object): string | null {
  const d = (o as { description?: unknown }).description
  return typeof d === 'string' && d.trim() !== '' ? d : null
}

/**
 * Give an order its description when it has none: for an order opened from a PAY LINK, whose "what for" is the link's
 * title (or the shop's signed quote's own description). Call it after the order is made:
 *
 *   const opened = await openLink(link, merchant, ...)
 *   if (opened.ok) await describeOrder(opened.orderId, opened.description ?? link.title)
 *
 * It writes words and nothing else, only where there are none yet (an order's description never changes once set),
 * and never throws: a pay page falls back to the link's title when this did not run.
 */
export async function describeOrder(orderId: string, text: unknown): Promise<boolean> {
  const value = descriptionFrom(text)
  if (!value || !/^co_[a-z0-9]{24}$/.test(orderId)) return false
  try {
    const done = await prisma.checkoutOrder.updateMany({ where: { id: orderId, description: null }, data: { description: value } })
    return done.count === 1
  } catch {
    return false
  }
}
