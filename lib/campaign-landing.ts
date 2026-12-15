// lib/campaign-landing.ts: where a Called it link sends a person who arrives
// from outside the site (2026-12-09, Nate).
//
// A Called it link comes in two spellings: the record `/x/<handle>/<SYMBOL>`
// (with or without `?call=<postId>`) and the chart `/t/<SYMBOL>?x=<handle>`.
// Whichever one a post carries, the person lands where their screen works best:
//
//   · on a PHONE: the account's page, `/x/<handle>` (built phone-first);
//   · on a DESKTOP: the live chart with the account plotted,
//     `/t/<SYMBOL>?x=<handle>`, keeping `side` and the open call.
//
// ONE CALL ON A PHONE (2026-12-10). A link that names a call (`?call=<postId>`)
// is the link outreach sends about that one call: the account reposts it and
// its followers, most of them on a phone, are meant to land on THAT call. The
// account's page has no seat for one call, so sending a phone there dropped
// it. A phone with a call in the address lands on the record page with that
// call leading, `/x/<handle>/<SYMBOL>?call=<postId>`: served as addressed when
// the link is the record spelling, one hop when it is the chart spelling. The
// record page is the one-call share landing (lib/called-it/gtm callHref) and
// the address the call's own share image and words are read from, so the page
// a phone opens is the one its card showed. A `call` that is not a post id is
// no call, and the phone lands on the account's page as before.
//
// It decides only for a person ARRIVING. It stays out of the way of:
//   · a crawler or link-preview fetcher (X's card must keep reading the
//     record page's own share image and words; isBotUa, plus the preview
//     fetchers that do not call themselves bots);
//   · a move inside the site (a same-site Referer, or a Next router fetch:
//     the RSC and prefetch headers). Without this a phone pressing a market
//     on `/x/<handle>` would be bounced straight back to `/x/<handle>`, and
//     the record page's own "open the chart" press would never land;
//   · a return from connecting X after a Plot press (`from=plot`, set by the
//     plot form's gate, HandleDoor): the press was made on this site, the
//     round trip through X just cannot carry a same-site Referer;
//   · anything but a GET or HEAD, and any sub-path (share images).
//
// The redirect is a 307 that no cache keeps (proxy.ts sets the headers): the
// same address answers differently by device, so it must never be stored.
//
// Pure: request facts in, a path (or null = serve as asked) out. Pinned by
// scripts/campaign-landing-pins.ts.

import { isBotUa } from './bot-ua'

/** The marker a Plot press's return from connecting X carries: a move inside the site. The page drops it once read. */
export const FROM_PLOT_PARAM = 'from'
export const FROM_PLOT_VALUE = 'plot'

/** An X handle as X spells them. Anything else is not a campaign link. */
const HANDLE = /^[A-Za-z0-9_]{1,15}$/
/** A market symbol segment as the record route takes it (the pages decide whether it is listed). */
const SYMBOL = /^[A-Za-z0-9._-]{1,24}$/
/** A post id, as lib/called-it/gtm parseCallParam reads it. */
const POST_ID = /^\d{5,20}$/
const SIDES = new Set(['bull', 'bear'])
/** A sharer's id, as components/ViaTracker reads it. Anything else is dropped. */
const VIA = /^[a-z0-9]{4,16}$/

/** Link-preview fetchers that do not name themselves bots (iMessage borrows facebookexternalhit/Twitterbot, both caught by isBotUa). */
const PREVIEW_UA = /whatsapp|skypeuripreview|bitlybot|iframely|outbrain|vkshare|w3c_validator|redditbot|mastodon|bluesky|cardyb/i

/** Phones. An iPad's Safari asks for the desktop site by default and an Android tablet drops "Mobile": both read as desktop, on purpose (the chart fits them). */
const PHONE_UA = /iPhone|iPod|Android.+Mobile|Mobile.+Firefox|Windows Phone|BlackBerry|BB10|Opera Mini|IEMobile|webOS/i

/** Hosts that count as "inside the site" besides the request's own (a preview deploy, localhost). */
const OWN_HOST = /(^|\.)pantessa\.com$/i

export type CampaignRequest = {
  method: string
  pathname: string
  search: URLSearchParams
  /** The request's own host, e.g. `www.pantessa.com` or `localhost:3000`. */
  host: string | null
  userAgent: string | null
  /** The `Sec-CH-UA-Mobile` client hint: `?1` a phone, `?0` not; Chromium only. */
  chMobile: string | null
  referer: string | null
  /** A Next router request (`RSC`, `Next-Router-Prefetch`, `Next-Router-State-Tree`, `Purpose`/`Sec-Purpose: prefetch`). */
  routerFetch: boolean
}

/** Pure: is this a phone? The client hint wins where the browser sends one (it honours "Request desktop site"). */
export function isPhone(userAgent: string | null | undefined, chMobile: string | null | undefined): boolean {
  if (chMobile === '?1') return true
  if (chMobile === '?0') return false
  return !!userAgent && PHONE_UA.test(userAgent)
}

/** Pure: a fetcher that must see the page as addressed (crawlers, card unfurlers). */
export function isPreviewFetcher(userAgent: string | null | undefined): boolean {
  return isBotUa(userAgent) || (!!userAgent && PREVIEW_UA.test(userAgent))
}

/** Pure: did this request come from a page of this site? */
export function fromOwnSite(referer: string | null | undefined, host: string | null | undefined): boolean {
  if (!referer) return false
  let h: string
  try {
    h = new URL(referer).host.toLowerCase()
  } catch {
    return false
  }
  if (host && h === host.toLowerCase()) return true
  return OWN_HOST.test(h.replace(/:\d+$/, ''))
}

/** Pure: the campaign link this request names, or null. */
export function campaignOf(pathname: string, search: URLSearchParams): { handle: string; symbol: string; side: string | null; call: string | null; via: 'record' | 'chart' } | null {
  const sideRaw = search.get('side')
  const side = sideRaw && SIDES.has(sideRaw) ? sideRaw : null
  const callRaw = search.get('call')?.trim() ?? null
  const call = callRaw && POST_ID.test(callRaw) ? callRaw : null
  const rec = /^\/x\/([^/]+)\/([^/]+)\/?$/.exec(pathname)
  if (rec) {
    let handle: string, symbol: string
    try {
      handle = decodeURIComponent(rec[1]).replace(/^@/, '')
      symbol = decodeURIComponent(rec[2])
    } catch {
      return null
    }
    if (!HANDLE.test(handle) || !SYMBOL.test(symbol)) return null
    return { handle, symbol, side, call, via: 'record' }
  }
  const chart = /^\/t\/([^/]+)\/?$/.exec(pathname)
  if (chart) {
    const handle = (search.get('x') ?? '').trim().replace(/^@/, '')
    if (!HANDLE.test(handle)) return null
    let symbol: string
    try {
      symbol = decodeURIComponent(chart[1])
    } catch {
      return null
    }
    if (!SYMBOL.test(symbol)) return null
    return { handle, symbol, side, call, via: 'chart' }
  }
  return null
}

/** Pure: where to send this request, or null to serve it as asked. */
export function campaignLanding(req: CampaignRequest): string | null {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null
  const c = campaignOf(req.pathname, req.search)
  if (!c) return null
  if (req.routerFetch) return null
  if (isPreviewFetcher(req.userAgent)) return null
  if (fromOwnSite(req.referer, req.host)) return null
  if (req.search.get(FROM_PLOT_PARAM) === FROM_PLOT_VALUE) return null
  // The sharer's id rides along (2026-12-15): the redirect happens before any page loads, so a `via` it dropped was
  // never read (components/ViaTracker reads it on the page), and the address a desktop visitor copied had lost it.
  const viaRaw = req.search.get('via')
  const via = viaRaw && VIA.test(viaRaw) ? viaRaw : null
  if (isPhone(req.userAgent, req.chMobile)) {
    // One call keeps its call: the record page leads with it (see ONE CALL ON A PHONE above).
    if (c.call) return c.via === 'record' ? null : `/x/${encodeURIComponent(c.handle)}/${encodeURIComponent(c.symbol.toUpperCase())}?call=${c.call}${via ? `&via=${via}` : ''}`
    return `/x/${encodeURIComponent(c.handle)}${via ? `?via=${via}` : ''}`
  }
  if (c.via === 'chart') return null
  const q = new URLSearchParams({ x: c.handle })
  if (c.side) q.set('side', c.side)
  if (c.call) q.set('call', c.call)
  if (via) q.set('via', via)
  return `/t/${encodeURIComponent(c.symbol.toUpperCase())}?${q.toString()}`
}

/** The request headers that mark a Next router fetch rather than a page load. */
export function isRouterFetch(get: (name: string) => string | null): boolean {
  if (get('rsc') || get('next-router-prefetch') || get('next-router-state-tree')) return true
  return /prefetch/i.test(get('purpose') ?? '') || /prefetch/i.test(get('sec-purpose') ?? '')
}
