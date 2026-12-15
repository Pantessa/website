// Pins for lib/campaign-landing (2026-12-09): a Called it link sends a person
// arriving from outside to the account's page on a phone and to the live chart
// on a desktop, and leaves crawlers, card unfurlers and moves inside the site
// alone. Pure plus a read of proxy.ts: no server, no DB. Called from
// scripts/test-api.ts, and runnable alone:
//   npx tsx scripts/campaign-landing-pins.ts
import { readFileSync } from 'node:fs'
import { callHref } from '../lib/called-it/gtm'
import { campaignLanding, campaignOf, fromOwnSite, isPhone, isPreviewFetcher, isRouterFetch, type CampaignRequest } from '../lib/campaign-landing'

type Check = (name: string, ok: boolean, extra?: string) => void

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const X_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 Twitter for iPhone/10.70'
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const TWITTERBOT = 'Twitterbot/1.0'
const IMESSAGE = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0'
const WHATSAPP = 'WhatsApp/2.23.20.0 A'
const TELEGRAM = 'TelegramBot (like TwitterBot)'
const DISCORD = 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)'
const GOOGLE_PHONE = 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'

function req(url: string, ua: string, more: Partial<CampaignRequest> = {}): CampaignRequest {
  const u = new URL(url, 'https://www.pantessa.com')
  return { method: 'GET', pathname: u.pathname, search: u.searchParams, host: 'www.pantessa.com', userAgent: ua, chMobile: null, referer: 'https://t.co/', routerFetch: false, ...more }
}

export function campaignLandingPins(check: Check) {
  // ── the device ─────────────────────────────────────────────────────────
  check('campaign landing: phones are iPhone Safari, the X app on iPhone and Android Chrome; an iPad (asks for the desktop site), an Android tablet, a Mac and Windows are not',
    [IPHONE, X_IOS, ANDROID].every((ua) => isPhone(ua, null)) && [IPAD, ANDROID_TABLET, MAC, WIN].every((ua) => !isPhone(ua, null)))
  check('campaign landing: the Sec-CH-UA-Mobile hint wins where Chromium sends it (?0 = "Request desktop site" on a phone, honoured)',
    isPhone(MAC, '?1') && !isPhone(ANDROID, '?0') && isPhone(ANDROID, null))

  // ── who is left alone ──────────────────────────────────────────────────
  check('campaign landing: crawlers and card unfurlers see the page as addressed (Twitterbot, iMessage, WhatsApp, Telegram, Discord, Googlebot smartphone, an empty agent); people do not count as one',
    [TWITTERBOT, IMESSAGE, WHATSAPP, TELEGRAM, DISCORD, GOOGLE_PHONE, '', null].every((ua) => isPreviewFetcher(ua)) && [IPHONE, X_IOS, ANDROID, MAC, WIN].every((ua) => !isPreviewFetcher(ua)))
  check('campaign landing: a Referer from this site (www, apex, a preview host, localhost) is a move inside it; t.co, x.com and a garbage Referer are not',
    fromOwnSite('https://www.pantessa.com/x/saylor', 'www.pantessa.com') && fromOwnSite('https://pantessa.com/', 'www.pantessa.com') &&
      fromOwnSite('https://website-abc.vercel.app/x/saylor', 'website-abc.vercel.app') && fromOwnSite('http://localhost:3123/x/saylor', 'localhost:3123') &&
      !fromOwnSite('https://t.co/abc', 'www.pantessa.com') && !fromOwnSite('https://x.com/saylor', 'www.pantessa.com') && !fromOwnSite('not a url', 'www.pantessa.com') &&
      !fromOwnSite('https://notpantessa.com/', 'www.pantessa.com') && !fromOwnSite(null, 'www.pantessa.com'))
  const hdr = (o: Record<string, string>) => (n: string) => o[n] ?? null
  check('campaign landing: a Next router fetch (RSC, a prefetch, the router state tree, Purpose/Sec-Purpose prefetch) is told apart from a page load',
    isRouterFetch(hdr({ rsc: '1' })) && isRouterFetch(hdr({ 'next-router-prefetch': '1' })) && isRouterFetch(hdr({ 'next-router-state-tree': '%5B%5D' })) &&
      isRouterFetch(hdr({ 'sec-purpose': 'prefetch;prerender' })) && isRouterFetch(hdr({ purpose: 'prefetch' })) && !isRouterFetch(hdr({ accept: 'text/html' })))

  // ── which addresses are campaign links ─────────────────────────────────
  check('campaign landing: the two spellings are read (@ dropped, side and call kept only when well formed); other /t and /x addresses are not campaign links',
    JSON.stringify(campaignOf('/x/saylor/BTC', new URLSearchParams('call=1234567890&side=bull'))) === JSON.stringify({ handle: 'saylor', symbol: 'BTC', side: 'bull', call: '1234567890', via: 'record' }) &&
      campaignOf('/t/BTC', new URLSearchParams('x=@saylor'))?.handle === 'saylor' &&
      campaignOf('/x/saylor/BTC', new URLSearchParams('side=up&call=abc'))?.side === null && campaignOf('/x/saylor/BTC', new URLSearchParams('call=abc'))?.call === null &&
      campaignOf('/t/BTC', new URLSearchParams()) === null && campaignOf('/t/BTC', new URLSearchParams('x=')) === null && campaignOf('/t/BTC', new URLSearchParams('x=not-a-handle!')) === null &&
      campaignOf('/x/saylor', new URLSearchParams()) === null && campaignOf('/x', new URLSearchParams()) === null && campaignOf('/x/leaderboard', new URLSearchParams()) === null &&
      campaignOf('/x/saylor/BTC/opengraph-image', new URLSearchParams()) === null && campaignOf('/t/BTC/opengraph-image', new URLSearchParams('x=saylor')) === null &&
      campaignOf('/x/a_handle_far_too_long/BTC', new URLSearchParams()) === null && campaignOf('/x/%E0%A4%A/BTC', new URLSearchParams()) === null)

  // ── where a person lands ───────────────────────────────────────────────
  const cases: [string, CampaignRequest, string | null][] = [
    ['phone on the record', req('/x/saylor/BTC', IPHONE), '/x/saylor'],
    // 2026-12-10: a link that names ONE call keeps it on a phone. The record page leads with that call; the account's page had no seat for it.
    ['phone on the record with a call (the link outreach sends): served as addressed, the call leading', req('/x/saylor/BTC?call=1234567890', X_IOS), null],
    ['phone on the record with a call, pasted with no Referer', req('/x/saylor/BTC?call=1234567890', IPHONE, { referer: null }), null],
    ['phone on the record with a side and a call', req('/x/saylor/BTC?side=bull&call=1234567890', ANDROID), null],
    ['phone on the chart link with a call: one hop to the record page, the call kept', req('/t/BTC?x=saylor&call=1234567890', IPHONE), '/x/saylor/BTC?call=1234567890'],
    ['phone on a mis-cased chart link with a side and a call (one hop, the side is the page\'s own to read)', req('/t/btc?x=Saylor&side=bear&call=1234567890', ANDROID), '/x/Saylor/BTC?call=1234567890'],
    ['phone with a call that is not a post id: no call, the account\'s page', req('/x/saylor/BTC?call=abc', IPHONE), '/x/saylor'],
    ['phone on the chart link with a call that is not a post id', req('/t/BTC?x=saylor&call=12', ANDROID), '/x/saylor'],
    ['phone on the chart link', req('/t/BTC?x=saylor', ANDROID), '/x/saylor'],
    ['phone on a mis-cased chart link (one hop)', req('/t/btc?x=Saylor', IPHONE), '/x/Saylor'],
    ['phone with no Referer (pasted, or t.co stripped it)', req('/x/saylor/BTC', IPHONE, { referer: null }), '/x/saylor'],
    ['desktop on the record', req('/x/saylor/BTC', MAC), '/t/BTC?x=saylor'],
    ['desktop on the record with side and call', req('/x/saylor/btc?side=bull&call=1234567890', WIN), '/t/BTC?x=saylor&side=bull&call=1234567890'],
    ['desktop on the chart link', req('/t/BTC?x=saylor', MAC), null],
    ['an iPad on the record (the chart fits it)', req('/x/saylor/BTC', IPAD), '/t/BTC?x=saylor'],
    ['Twitterbot reading the card', req('/x/saylor/BTC?call=1234567890', TWITTERBOT), null],
    ['iMessage reading the card', req('/x/saylor/BTC', IMESSAGE), null],
    ['Googlebot smartphone', req('/t/BTC?x=saylor', GOOGLE_PHONE), null],
    ['phone moving inside the site (a market on /x/saylor)', req('/x/saylor/BTC', IPHONE, { referer: 'https://www.pantessa.com/x/saylor' }), null],
    ['phone pressing the record page\'s chart button', req('/t/BTC?x=saylor', IPHONE, { referer: 'https://www.pantessa.com/x/saylor/BTC' }), null],
    ['desktop opening a record from the board', req('/x/saylor/BTC', MAC, { referer: 'https://www.pantessa.com/x' }), null],
    ['a router fetch on a phone', req('/x/saylor/BTC', IPHONE, { routerFetch: true, referer: null }), null],
    ['a POST', req('/x/saylor/BTC', IPHONE, { method: 'POST' }), null],
    ['a plain chart with no account', req('/t/BTC', IPHONE), null],
    // 2026-12-10: a Plot press that waited on Connect X comes back with no same-site Referer; it lands where it was pressed.
    ['phone back on the chart from connecting X', req('/t/BTC?x=saylor&from=plot', IPHONE, { referer: null }), null],
    ['desktop back on the record from connecting X', req('/x/saylor/BTC?from=plot', MAC, { referer: null }), null],
    ['a stranger\'s from=other is still a campaign link', req('/x/saylor/BTC?from=other', MAC, { referer: null }), '/t/BTC?x=saylor'],
    // 2026-12-15: the sharer's id rides along, so the page can read it and a copied address still carries it.
    ['desktop on the record with a sharer\'s id', req('/x/dcinvestor/ETH?via=c3163b5233', MAC), '/t/ETH?x=dcinvestor&via=c3163b5233'],
    ['desktop on the record with a call and a sharer\'s id', req('/x/saylor/BTC?call=1234567890&via=abcd1234', WIN), '/t/BTC?x=saylor&call=1234567890&via=abcd1234'],
    ['phone on the record with a sharer\'s id', req('/x/saylor/BTC?via=abcd1234', IPHONE), '/x/saylor?via=abcd1234'],
    ['phone on the chart link with a call and a sharer\'s id', req('/t/BTC?x=saylor&call=1234567890&via=abcd1234', ANDROID), '/x/saylor/BTC?call=1234567890&via=abcd1234'],
    ['a via that is not a sharer\'s id is dropped', req('/x/saylor/BTC?via=%3Cscript%3E', MAC), '/t/BTC?x=saylor'],
    ['a via too long to be one is dropped', req('/x/saylor/BTC?via=aaaaaaaaaaaaaaaaaaaaaaaa', IPHONE), '/x/saylor'],
  ]
  const wrong = cases.filter(([, r, want]) => campaignLanding(r) !== want)
  check(`campaign landing: ${cases.length} arrivals land where Nate asked (phone → /x/<handle>, desktop → /t/<SYMBOL>?x=<handle>), a link that names one call keeps it on both (phone → the record page with the call leading), and the left-alone ones are served as addressed`,
    wrong.length === 0, wrong.map(([n, r, want]) => `${n}: got ${campaignLanding(r)}, want ${want}`).join('; '))

  // The phone's one-call landing is the address the call's own card is read from, and landing there asks for nothing more.
  const phoneCall = campaignLanding(req('/t/ETH?x=defi_dad&call=2091283191738896636', IPHONE))
  const again = phoneCall ? new URL(phoneCall, 'https://www.pantessa.com') : null
  check('campaign landing: a phone\'s one-call landing is the record address with its call (the one-call share landing, gtm callHref), and arriving there is served, never bounced again',
    phoneCall === callHref('defi_dad', 'ETH', '2091283191738896636') && !!again && campaignLanding(req(`${again.pathname}${again.search}`, IPHONE)) === null && campaignLanding(req(`${again.pathname}${again.search}`, IPHONE, { referer: null })) === null)

  // ── the proxy ──────────────────────────────────────────────────────────
  const proxy = readFileSync('proxy.ts', 'utf8')
  check('campaign landing: proxy.ts decides it first, answers 307 with no-store and Vary on the device and Referer headers, matches the record address at exactly two segments, and lets every other /x address through untouched',
    /const landing = campaignLanding\(\{/.test(proxy) && proxy.indexOf('campaignLanding({') < proxy.indexOf('canonicalAssetSegment(match[1])') &&
      /NextResponse\.redirect\(new URL\(landing, request\.url\), 307\)/.test(proxy) && /'Cache-Control', 'private, no-store'/.test(proxy) &&
      /'Vary', 'User-Agent, Sec-CH-UA-Mobile, Referer'/.test(proxy) && /matcher: \['\/t\/:path\*', '\/x\/:handle\/:symbol'\]/.test(proxy) &&
      /if \(request\.nextUrl\.pathname\.startsWith\('\/x\/'\)\) return NextResponse\.next\(\)/.test(proxy) && /isRouterFetch\(\(n\) => h\.get\(n\)\)/.test(proxy))
}

if (process.argv[1]?.endsWith('campaign-landing-pins.ts')) {
  let failed = 0
  campaignLandingPins((name, ok, extra) => {
    if (!ok) failed++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
  })
  console.log(failed ? `\n${failed} failed` : '\nall campaign-landing pins green')
  process.exit(failed ? 1 : 0)
}
