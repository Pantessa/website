// The way to pricing and back (squad scan-gtm, 2026-12-01).
//
// A visitor who meets a limit (a scan past the free one, an answer past the
// day's) is sent to /pricing with the place they came from, and comes back to
// it after paying or changing their mind:
//
//   /pricing?back=%2Fx%2Fsomebody%2FBTC
//
// `back` is a PATH on this site and nothing else: it starts with exactly one
// `/`, carries no backslash, no control character, no scheme and no dot
// segment, is at most 300 characters, and leads to one of the places a door to
// pricing exists (/x, /t, /chat, /markets). Anything else is dropped, so a
// link somebody else wrote can never send a visitor off the site, to an API
// route, to a page of the writer's choosing or round in a circle after a payment.
//
// Pure, no imports: server routes and client components both read it.

/** The query key /pricing reads for the way back. */
export const PRICING_BACK_PARAM = 'back'
/** The query key the way back carries after a checkout ("pack" or a plan id), so the page can say what arrived. */
export const PAID_PARAM = 'paid'
/** The query key /pricing reads to resume a purchase after the sign-in door ("pack" or a plan id). */
export const CHECKOUT_PARAM = 'checkout'
const BACK_MAX = 300

/** A same-site path, or null. */
export function safeBackPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > BACK_MAX) return null
  // One leading slash, printable ASCII only (no space, no control character), no backslash.
  if (!/^\/(?![/\\])/.test(raw) || raw.includes('\\') || !/^[\x21-\x7e]+$/.test(raw)) return null
  // Nothing a browser, a template or markup could read as more than a path.
  if (/[{}<>"`|^]/.test(raw)) return null
  // The path itself (before any query or hash): no dot segment, written plainly or in percent form,
  // and no percent-written slash or backslash. A browser folds `/x/../api` into `/api`.
  const path = raw.split(/[?#]/, 1)[0]
  if (/%(2e|2f|5c)/i.test(path) || /(^|\/)\.{1,2}(\/|$)/.test(path) || path.includes('//')) return null
  // Never back to pricing itself, or to an API route.
  if (/^\/(pricing|api)(\/|\?|#|$)/i.test(raw)) return null
  // Only the places a door to pricing exists (review, lane abuse): a Called it record or its door (/x), a chart (/t),
  // a chat, the markets. Any other page of ours, a trade link somebody else wrote for one, is not a way back.
  if (!BACK_ROOTS.has(path.split('/')[1])) return null
  return raw
}
const BACK_ROOTS = new Set(['x', 't', 'chat', 'markets'])

/** `/pricing`, carrying the way back when there is a safe one. */
export function pricingHref(back?: string | null): string {
  const safe = safeBackPath(back)
  return safe ? `/pricing?${PRICING_BACK_PARAM}=${encodeURIComponent(safe)}` : '/pricing'
}

/** A safe path split into its path, its query pairs without `paid`, and its hash. */
function withoutPaid(safe: string): { path: string; pairs: string[]; hash: string } {
  const hashAt = safe.indexOf('#')
  const hash = hashAt === -1 ? '' : safe.slice(hashAt)
  const rest = hashAt === -1 ? safe : safe.slice(0, hashAt)
  const queryAt = rest.indexOf('?')
  const path = queryAt === -1 ? rest : rest.slice(0, queryAt)
  const pairs = queryAt === -1 ? [] : rest.slice(queryAt + 1).split('&').filter((p) => p && p.split('=', 1)[0] !== PAID_PARAM)
  return { path, pairs, hash }
}

/** The way back as a link to press ("go back without paying"): the safe path, never claiming a payment. Null when unsafe. */
export function backHref(back: unknown): string | null {
  const safe = safeBackPath(back)
  if (!safe) return null
  const { path, pairs, hash } = withoutPaid(safe)
  return `${path}${pairs.length ? `?${pairs.join('&')}` : ''}${hash}`
}

/** The way back with what was just paid for on it (`?paid=pack`), keeping the path's own query and hash. Only the checkout writes `paid`: one the path already carried is dropped. */
export function backWithPaid(back: string, paid: string): string | null {
  const safe = safeBackPath(back)
  if (!safe || !/^[a-z0-9-]{1,24}$/.test(paid)) return null
  const { path, pairs, hash } = withoutPaid(safe)
  return `${path}?${[...pairs, `${PAID_PARAM}=${paid}`].join('&')}${hash}`
}

/** Where a way back leads, for the words on the page: a handle on a market (a Called it record or its chart), or simply a page. */
export type BackPlace = { kind: 'called'; handle: string; symbol: string } | { kind: 'page' }

const HANDLE = /^[A-Za-z0-9_]{1,15}$/
const SYMBOL = /^[A-Za-z0-9][A-Za-z0-9.:_-]{0,23}$/
function symbolOf(segment: string | undefined): string | null {
  if (!segment) return null
  try {
    const s = decodeURIComponent(segment)
    return SYMBOL.test(s) ? s.toUpperCase() : null
  } catch {
    return null
  }
}

/** Reads `/x/<handle>/<SYM>` and `/t/<SYM>?x=<handle>`. Null when the path is not safe. */
export function backPlace(back: unknown): BackPlace | null {
  const safe = safeBackPath(back)
  if (!safe) return null
  const { path, pairs } = withoutPaid(safe)
  const seg = path.split('/')
  if (seg.length === 4 && seg[1] === 'x' && HANDLE.test(seg[2])) {
    const symbol = symbolOf(seg[3])
    if (symbol) return { kind: 'called', handle: seg[2], symbol }
  }
  if (seg.length === 3 && seg[1] === 't') {
    const symbol = symbolOf(seg[2])
    const handle = pairs.find((p) => p.startsWith('x='))?.slice(2)
    if (symbol && handle && HANDLE.test(handle)) return { kind: 'called', handle, symbol }
  }
  return { kind: 'page' }
}

/**
 * The two paths a checkout hands to Stripe. A paid one lands on the way back with what was bought; a cancelled one on
 * pricing, still carrying the way back. `rawBack` is whatever the request sent: an unsafe one is ignored on both legs.
 */
export function checkoutReturn(rawBack: unknown, paid: string, fallbackSuccess: string): { success: string; cancel: string } {
  const safe = safeBackPath(rawBack)
  return { success: (safe && backWithPaid(safe, paid)) || fallbackSuccess, cancel: pricingHref(safe) }
}

/** What is being bought on /pricing. */
export type Purchase = { kind: 'plan'; plan: string; interval: 'month' | 'year' } | { kind: 'pack' }

/** Where the sign-in door returns to: /pricing, with the purchase to resume and the way back. */
export function resumeHref(p: Purchase, back?: string | null): string {
  const safe = safeBackPath(back)
  const what = p.kind === 'pack' ? `${CHECKOUT_PARAM}=pack` : `${CHECKOUT_PARAM}=${encodeURIComponent(p.plan)}&interval=${p.interval}`
  return `/pricing?${what}${safe ? `&${PRICING_BACK_PARAM}=${encodeURIComponent(safe)}` : ''}`
}
