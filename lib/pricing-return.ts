// The way to pricing and back (squad scan-gtm, 2026-12-01).
//
// A visitor who meets a limit (a scan past the free one, an answer past the
// day's) is sent to /pricing with the place they came from, and comes back to
// it after paying or changing their mind:
//
//   /pricing?back=%2Fx%2Fsomebody%2FBTC
//
// `back` is a PATH on this site and nothing else: it starts with exactly one
// `/`, carries no backslash, no control character and no scheme, and is at
// most 300 characters. Anything else is dropped, so a link somebody else
// wrote can never send a visitor off the site after a payment.
//
// Pure, no imports: server routes and client components both read it.

/** The query key /pricing reads for the way back. */
export const PRICING_BACK_PARAM = 'back'
/** The query key the way back carries after a checkout ("pack" or a plan id), so the page can say what arrived. */
export const PAID_PARAM = 'paid'
const BACK_MAX = 300

/** A same-site path, or null. */
export function safeBackPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > BACK_MAX) return null
  if (!/^\/(?![/\\])/.test(raw) || raw.includes('\\') || !/^[\x21-\x7e]+$/.test(raw)) return null
  // Never back to pricing itself, or to an API route.
  if (/^\/(pricing|api)(\/|\?|#|$)/.test(raw)) return null
  return raw
}

/** `/pricing`, carrying the way back when there is a safe one. */
export function pricingHref(back?: string | null): string {
  const safe = safeBackPath(back)
  return safe ? `/pricing?${PRICING_BACK_PARAM}=${encodeURIComponent(safe)}` : '/pricing'
}

/** The way back with what was just paid for on it (`?paid=pack`), keeping the path's own query and hash. */
export function backWithPaid(back: string, paid: string): string | null {
  const safe = safeBackPath(back)
  if (!safe || !/^[a-z0-9-]{1,24}$/.test(paid)) return null
  const hashAt = safe.indexOf('#')
  const path = hashAt === -1 ? safe : safe.slice(0, hashAt)
  const hash = hashAt === -1 ? '' : safe.slice(hashAt)
  return `${path}${path.includes('?') ? '&' : '?'}${PAID_PARAM}=${paid}${hash}`
}
