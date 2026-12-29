// The Checkout share card (2026-12-29): what a link to `/`, /checkout or /start draws when it is pasted into a chat
// or a post, and what `/` tells a search engine about itself.
//
//   npx tsx scripts/spread-card-pins.ts                                         source, pure rules and a drawn card
//   BASE=http://localhost:<port> [EXPECT_STOCKS=on|off] npx tsx scripts/…       plus the served pages and the card
//
// The served half needs a local `next start`. It reads three pages and fetches the cards they name. With
// EXPECT_STOCKS it also checks that the card and the JSON-LD name stocks only when the server was started with them.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createElement } from 'react'
import { ImageResponse } from 'next/og'
import { CHECKOUT_DESCRIPTION, CHECKOUT_DESCRIPTION_STOCKS, CHECKOUT_HERO, CHECKOUT_STORY } from '../app/checkout/copy'
import { HOME_FRONT_META } from '../components/home/front/copy-hero'
import { START } from '../components/checkout/start/words'
import { CHECKOUT_CARD_PATH, breakHeadline, checkoutCardAlt, checkoutCardPage, checkoutCardUrl, checkoutCardWords, type CheckoutCardPage, type CheckoutCardWords } from '../lib/checkout/card-words'
import { stockSourcesOn } from '../lib/checkout/spec'
import { brandOgFonts } from '../lib/og-brand-fonts'
import { CheckoutCard } from '../lib/og-checkout-card'
import { CHECKOUT_CARD, CHECKOUT_START_CARD, SITE_CARD } from '../lib/og-defaults'

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} card: ${name}${!ok && extra ? ` — ${extra}` : ''}`)
  if (ok) pass++
  else fail++
}
const src = (p: string) => fs.readFileSync(p, 'utf8')
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const sha = (p: string) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')

const STOCK_WORD = /\bstocks?\b|\bshares?\b|\bAAPL\b|\bTSLA\b|\bNVDA\b|\bSPY\b|Robinhood/i
/** What the card may never say: a price or a fee, a count, a promise of speed, billing that repeats, another payment company, the old name. */
const NEVER = /[$€£%]|\bfees?\b|\bfree\b|\bpric|\binstant|\bat once\b|\bsubscri|\brecurring\b|\bmonthly\b|\bStripe\b|\bPayPal\b|\bSquare\b|\bShopify\b|\bCoinbase\b|\bRobinhood\b|\bVisa\b|\bMastercard\b|Yeetful|\bmerchants?\b|\bguarantee/i
const said = (w: CheckoutCardWords) => [w.tag, ...w.lines.map((l) => l.map((p) => p.text).join('')), w.under ?? '', ...w.boxes.flatMap((b) => [b.tag, b.title]), w.foot]
const line = (w: CheckoutCardWords) => w.lines.map((l) => l.map((p) => p.text).join('')).join(' ')
const PAGES: CheckoutCardPage[] = ['checkout', 'start']

/** Width and height from a PNG's own header, or null when the bytes are not a PNG. */
function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('ascii', 12, 16) !== 'IHDR') return null
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

async function source() {
  // ── The site card stays as it was: every market page inherits it ──
  check(
    'the site card is untouched, byte for byte (app/opengraph-image.tsx and its X mirror; re-pin only when the site card itself is changed on purpose)',
    sha('app/opengraph-image.tsx') === 'eb08d47eb019cddd8a564f74a08607e41be44fda62041be4ef4aff1a7169d3a1' && sha('app/twitter-image.tsx') === 'f9ce609d5ded2ee5ed5841dbab89a6695b6c52efe94d2f4ce2bdbe7336bcbda5',
  )
  check('SITE_CARD still names /opengraph-image at 1200 x 630', SITE_CARD.length === 1 && SITE_CARD[0].url === '/opengraph-image' && SITE_CARD[0].width === 1200 && SITE_CARD[0].height === 630)

  // ── The binding ──
  check(
    'CHECKOUT_CARD and CHECKOUT_START_CARD name the card route under /api/og/ at 1200 x 630, as a PNG, each with its own alt',
    CHECKOUT_CARD.length === 1 && CHECKOUT_START_CARD.length === 1 &&
      CHECKOUT_CARD[0].url === '/api/og/checkout' && CHECKOUT_START_CARD[0].url === '/api/og/checkout?page=start' &&
      [CHECKOUT_CARD[0], CHECKOUT_START_CARD[0]].every((c) => c.width === 1200 && c.height === 630 && c.type === 'image/png' && c.url.startsWith(`${CHECKOUT_CARD_PATH}`)) &&
      CHECKOUT_CARD[0].alt === checkoutCardAlt('checkout') && CHECKOUT_START_CARD[0].alt === checkoutCardAlt('start') && CHECKOUT_CARD[0].alt !== CHECKOUT_START_CARD[0].alt &&
      checkoutCardUrl('checkout') === CHECKOUT_CARD[0].url && checkoutCardUrl('start') === CHECKOUT_START_CARD[0].url,
  )
  check('robots.txt lets a card crawler fetch /api/og/', /allow: \[[^\]]*'\/api\/og\/'/.test(code('app/robots.ts')))
  const home = code('app/page.tsx')
  const start = code('app/start/page.tsx')
  const checkout = code('app/checkout/page.tsx')
  check(
    '`/` and /checkout bind CHECKOUT_CARD through pageMeta (which writes og and twitter images together), /start binds CHECKOUT_START_CARD, and none of the three reads SITE_CARD',
    /return pageMeta\(\{ path: '\/',[^)]*images: CHECKOUT_CARD \}\)/.test(home) &&
      /pageMeta\(\{ path: CHECKOUT_PATH,[^)]*images: CHECKOUT_CARD \}\)/.test(checkout) &&
      /pageMeta\(\{ path: STORE_START_PATH,[^)]*images: CHECKOUT_START_CARD \}\)/.test(start) &&
      [home, start, checkout].every((p) => !/SITE_CARD/.test(p)),
  )
  const meta = code('lib/page-meta.ts')
  check('pageMeta gives the same `images` to openGraph and to twitter', (meta.match(/\.\.\.\(images \? \{ images \} : \{\}\)/g) ?? []).length === 4)

  // ── The words are the pages' own ──
  const plain = checkoutCardWords('checkout', false)
  const stocks = checkoutCardWords('checkout', true)
  check(
    "the card's display line is CHECKOUT_STORY's headline, word for word, by the stocks switch",
    line(plain) === CHECKOUT_HERO.h1 && line(stocks) === CHECKOUT_HERO.h1Stocks && line(plain) !== line(stocks),
    `${line(plain)} | ${line(stocks)}`,
  )
  check(
    'the one coloured word is the word the page colours (CHECKOUT_STORY lead)',
    [[plain, CHECKOUT_STORY.h1.lead], [stocks, CHECKOUT_STORY.h1Stocks.lead]].every(([w, lead]) => (w as CheckoutCardWords).lines.flat().filter((p) => p.hot).map((p) => p.text).join('') === lead),
  )
  check(
    'the two boxes are the two ways to use it (CHECKOUT_STORY link and site), and the foot says where the money is (CHECKOUT_STORY holds)',
    [plain, stocks].every((w) => w.boxes.length === 2 && w.boxes[0].title === CHECKOUT_STORY.link.title && w.boxes[0].tag === CHECKOUT_STORY.link.tag && w.boxes[1].title === CHECKOUT_STORY.site.title && w.boxes[1].tag === CHECKOUT_STORY.site.tag &&
      w.foot.startsWith(`${CHECKOUT_STORY.holds[0]}.`) && CHECKOUT_STORY.holds[1].startsWith(w.foot.slice(CHECKOUT_STORY.holds[0].length + 2).replace(/\.$/, '')) && /straight to yours\.$/.test(w.foot)),
  )
  const startPlain = checkoutCardWords('start', false)
  const startStocks = checkoutCardWords('start', true)
  check(
    "/start's card carries /start's own words: its headline, its first sentence by the stocks switch, its three steps and its money line",
    line(startPlain) === START.h1 && line(startStocks) === START.h1 && startPlain.under === START.lede && startStocks.under === START.ledeStocks &&
      [startPlain, startStocks].every((w) => w.boxes.length === START.next.length && w.boxes.every((b, i) => `${b.title}.` === START.next[i] && b.tag === String(i + 1)) && w.foot === START.money),
  )
  check(
    'a headline breaks at a space into lines that join back to the same sentence, with the lead marked once',
    [CHECKOUT_STORY.h1, CHECKOUT_STORY.h1Stocks, { before: 'One', lead: '', after: '' }, { before: 'A ', lead: 'much longer lead word', after: ' here.' }].every((h) => {
      const lines = breakHeadline(h)
      return lines.length <= 2 && lines.map((l) => l.map((p) => p.text).join('')).join(' ') === `${h.before}${h.lead}${h.after}` && lines.flat().filter((p) => p.hot).map((p) => p.text).join(' ') === h.lead
    }),
  )
  check('only `?page=start` asks for the start card; anything else is the headline card', checkoutCardPage('start') === 'start' && [null, undefined, '', 'checkout', 'START', 'x'].every((v) => checkoutCardPage(v) === 'checkout'))

  // ── Honest words ──
  check(
    'with stocks off, neither card nor either alt names a stock; with stocks on, both cards do',
    [plain, startPlain].every((w) => !said(w).some((t) => STOCK_WORD.test(t))) && [stocks, startStocks].every((w) => said(w).some((t) => STOCK_WORD.test(t))) && PAGES.every((p) => !STOCK_WORD.test(checkoutCardAlt(p))),
  )
  const all = [plain, stocks, startPlain, startStocks]
  const bad = [...all.flatMap(said), ...PAGES.map(checkoutCardAlt)].filter((t) => NEVER.test(t))
  check('no card and no alt states a price, a fee, a count, a promise of speed, repeat billing or another company', bad.length === 0, bad.join(' | '))
  const digits = all.flatMap((w) => [...w.lines.map((l) => l.map((p) => p.text).join('')), w.under ?? '', ...w.boxes.map((b) => b.title), w.foot]).filter((t) => /\d/.test(t))
  check('the only figures on a card are the step numbers of /start', digits.length === 0 && [plain, stocks].every((w) => !said(w).some((t) => /\d/.test(t))), digits.join(' | '))
  check(
    'each alt says what its card says: the product, the display line and where the money is',
    checkoutCardAlt('checkout').startsWith(`Pantessa Checkout. ${CHECKOUT_HERO.h1}`) && checkoutCardAlt('checkout').includes(CHECKOUT_STORY.holds[0]) && checkoutCardAlt('checkout').includes(CHECKOUT_STORY.link.title) &&
      checkoutCardAlt('start').startsWith(`Pantessa Checkout. ${START.h1}. ${START.lede}`) && checkoutCardAlt('start').endsWith(START.money) &&
      PAGES.every((p) => checkoutCardAlt(p).length <= 200),
    `${checkoutCardAlt('checkout')} | ${checkoutCardAlt('start')}`,
  )

  // ── The look, and the mark ──
  const card = code('lib/og-checkout-card.tsx')
  const route = code('app/api/og/checkout/route.tsx')
  check(
    'the card is flat: no gradient, glow, shadow, blur or rounded corner in its file or its route',
    [card, route].every((f) => !/gradient|[sS]hadow|blur|borderRadius|filter:|opacity:/.test(f)),
  )
  check(
    'the Cut P comes from lib/og-marks and is drawn through the house lockup; the card draws no other mark, image or token art',
    /import \{ cutPMarkSvg \} from '@\/lib\/og-marks'/.test(card) && /const MARK = cutPMarkSvg\(\)/.test(card) && /<OgLockup mark=\{MARK\}/.test(card) &&
      !/<svg|<path|<img|\/tokens\/|ogMarkSvg|data:image/.test(card) && !/<svg|<path|<img|\/tokens\//.test(route),
  )
  check('the headline is set in the display face, and the frame is the house frame', /\.\.\.ogDisplay\(size\)/.test(card) && /<OgFrame>/.test(card) && /from '@\/lib\/og-brand'/.test(card))
  check(
    'the route asks the stocks switch on each request (inside GET, in a route that is never prerendered) and reads the words from lib/checkout/card-words',
    /export const dynamic = 'force-dynamic'/.test(route) && /export async function GET\(req: Request\) \{[\s\S]*const stocks = stockSourcesOn\(\)[\s\S]*checkoutCardWords\(page, stocks\)/.test(route) &&
      (route.match(/stockSourcesOn\(/g) ?? []).length === 1 && !/process\.env|fetch\(|prisma/.test(route),
  )
  check('the switch itself: stocks are on only when the server says so', stockSourcesOn({ CHECKOUT_STOCK_SOURCES: '1' } as never) && !stockSourcesOn({} as never) && !stockSourcesOn({ CHECKOUT_STOCK_SOURCES: 'true' } as never))

  // ── The card draws, at the size a share card must be ──
  const fonts = await brandOgFonts()
  const drawn: Record<string, Buffer> = {}
  for (const page of PAGES) {
    for (const on of [true, false]) {
      const res = new ImageResponse(createElement(CheckoutCard, { words: checkoutCardWords(page, on) }), { width: 1200, height: 630, fonts })
      drawn[`${page}:${on}`] = Buffer.from(await res.arrayBuffer())
    }
  }
  const sizes = Object.entries(drawn).map(([k, b]) => `${k}=${pngSize(b)?.width}x${pngSize(b)?.height}/${b.length}`)
  check(
    'all four cards draw as a 1200 x 630 PNG, and the stocks card is a different picture from the plain one',
    Object.values(drawn).every((b) => pngSize(b)?.width === 1200 && pngSize(b)?.height === 630 && b.length > 20_000) && !drawn['checkout:true'].equals(drawn['checkout:false']) && !drawn['start:true'].equals(drawn['start:false']) && !drawn['checkout:true'].equals(drawn['start:true']),
    sizes.join(' '),
  )
  check('the display face is the brand\'s own file, not the fallback', fs.existsSync('assets/og-fonts/fraunces-600.ttf') && fs.existsSync('assets/og-fonts/geist-mono-500.ttf'))

  // ── The JSON-LD of `/` ──
  const ld = home.slice(home.indexOf('function homeJsonLd('), home.indexOf('export const revalidate'))
  check(
    "`/`'s JSON-LD is built on each render from the stocks switch: the site in the front's own snippet, Checkout as a Service in /checkout's own description, then the market",
    /function homeJsonLd\(stocks: boolean\): string/.test(ld) && /__html: homeJsonLd\(stocks\)/.test(home) && /const stocks = stockSourcesOn\(\)/.test(home) &&
      /'@type': 'WebSite',[\s\S]*description: stocks \? HOME_FRONT_META\.descriptionStocks : HOME_FRONT_META\.description/.test(ld) &&
      /'@type': 'Service',[\s\S]*name: 'Pantessa Checkout',[\s\S]*description: stocks \? CHECKOUT_DESCRIPTION_STOCKS : CHECKOUT_DESCRIPTION/.test(ld) &&
      ld.indexOf("'@type': 'WebSite'") < ld.indexOf("'@type': 'Service'") && ld.indexOf("'@type': 'Service'") < ld.indexOf("'@type': 'SoftwareApplication'") &&
      /\.replace\(\/<\/g, '\\\\u003c'\)/.test(ld),
  )
  check("`/`'s JSON-LD states no price, offer, rating, review or count", !/offers|price|aggregateRating|ratingValue|\brating\b|[rR]eview|[cC]ount\b|LINK_FEE|\d+%/.test(ld))
  check(
    'the plain descriptions it reads name no stock, and the stocks ones do',
    [HOME_FRONT_META.description, CHECKOUT_DESCRIPTION].every((t) => !STOCK_WORD.test(t)) && [HOME_FRONT_META.descriptionStocks, CHECKOUT_DESCRIPTION_STOCKS].every((t) => STOCK_WORD.test(t)),
  )
}

// ── Served: the pages name the card, and the card answers ──
const unescape = (s: string) => s.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const metas = (html: string, attr: 'property' | 'name', key: string) => [...html.matchAll(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`, 'g'))].map((m) => unescape(m[1]))

/** A schema.org key that states a price, a rating or a count. (`operatingSystem` is not one.) */
const FIGURE_KEY = /^(offers?|price\w*|lowPrice|highPrice|aggregateRating|ratingValue|ratingCount|bestRating|review\w*|\w*Count)$/

function deepKeys(x: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(x)) for (const v of x) deepKeys(v, out)
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { out.add(k); deepKeys(v, out) }
  return out
}

async function served(base: string) {
  const expect = process.env.EXPECT_STOCKS === 'on' ? true : process.env.EXPECT_STOCKS === 'off' ? false : null
  const get = (path: string) => fetch(`${base}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(60_000) })
  const pages: [string, CheckoutCardPage][] = [['/', 'checkout'], ['/checkout', 'checkout'], ['/start', 'start']]
  for (const [path, page] of pages) {
    const res = await get(path)
    const html = await res.text()
    const og = metas(html, 'property', 'og:image')
    const tw = metas(html, 'name', 'twitter:image')
    const want = checkoutCardUrl(page)
    const pathOf = (u: string) => { try { const p = new URL(u); return `${p.pathname}${p.search}` } catch { return u } }
    check(
      `(served) ${path} names the Checkout card, once, for Open Graph and for X, at 1200 x 630 with its alt, as a large card`,
      res.status === 200 && og.length === 1 && tw.length === 1 && pathOf(og[0]) === want && pathOf(tw[0]) === want && /^https?:\/\//.test(og[0]) && og[0] === tw[0] &&
        metas(html, 'property', 'og:image:width')[0] === '1200' && metas(html, 'property', 'og:image:height')[0] === '630' && metas(html, 'property', 'og:image:type')[0] === 'image/png' &&
        metas(html, 'property', 'og:image:alt')[0] === checkoutCardAlt(page) && metas(html, 'name', 'twitter:image:alt')[0] === checkoutCardAlt(page) &&
        metas(html, 'name', 'twitter:card')[0] === 'summary_large_image',
      `status=${res.status} og=${og.join(',')} tw=${tw.join(',')} alt=${metas(html, 'property', 'og:image:alt')[0]}`,
    )
    check(`(served) ${path} no longer names the site card or its line`, !/opengraph-image|twitter-image/.test([...og, ...tw].join(' ')) && !/chart that executes/i.test([...metas(html, 'property', 'og:image:alt'), ...metas(html, 'name', 'twitter:image:alt')].join(' ')))
    const img = await get(og[0] ? pathOf(og[0]) : want)
    const buf = Buffer.from(await img.arrayBuffer())
    const size = pngSize(buf)
    const state = img.headers.get('x-pantessa-card') ?? ''
    check(
      `(served) the card ${path} names answers 200 image/png at 1200 x 630${expect === null ? '' : `, drawn ${expect ? 'with' : 'without'} the stock words`}`,
      img.status === 200 && /^image\/png/.test(img.headers.get('content-type') ?? '') && size?.width === 1200 && size?.height === 630 && buf.length > 20_000 &&
        state.startsWith(`checkout:${page}:`) && (expect === null || state === `checkout:${page}:${expect ? 'stocks' : 'plain'}`),
      `status=${img.status} type=${img.headers.get('content-type')} size=${size?.width}x${size?.height} bytes=${buf.length} state=${state}`,
    )
  }
  const odd = await get(`${CHECKOUT_CARD_PATH}?page=%3Cscript%3E`)
  check('(served) an unknown `page` draws the headline card, never an error', odd.status === 200 && (odd.headers.get('x-pantessa-card') ?? '').startsWith('checkout:checkout:'))
  const robots = await (await get('/robots.txt')).text()
  check('(served) robots.txt allows /api/og/', /^Allow: \/api\/og\/$/m.test(robots))

  // The site card is still served, and a page that binds it still names it.
  const [site, docs] = await Promise.all([get('/opengraph-image'), get('/docs')])
  const siteBuf = Buffer.from(await site.arrayBuffer())
  const docsHtml = await docs.text()
  check(
    '(served) the site card still answers a 1200 x 630 PNG, and /docs still names it for Open Graph and for X',
    site.status === 200 && pngSize(siteBuf)?.width === 1200 && pngSize(siteBuf)?.height === 630 && /\/opengraph-image$/.test(metas(docsHtml, 'property', 'og:image')[0] ?? '') && /\/opengraph-image$/.test(metas(docsHtml, 'name', 'twitter:image')[0] ?? ''),
    `status=${site.status} docs og=${metas(docsHtml, 'property', 'og:image')[0]}`,
  )

  // The JSON-LD of `/`.
  // `/` is prerendered and made again every minute, so the first answer after a start can still be the build's own.
  // When the run says which state to expect, ask again a few times before judging.
  let home = await (await get('/')).text()
  for (let i = 0; expect !== null && i < 40 && STOCK_WORD.test(home.match(/<title>([^<]*)<\/title>/)?.[1] ?? '') !== expect; i++) {
    await new Promise((r) => setTimeout(r, 2_000))
    home = await (await get('/')).text()
  }
  const blocks = [...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1])
  let nodes: Record<string, unknown>[] = []
  let parsed = blocks.length > 0
  for (const b of blocks) {
    try {
      const j = JSON.parse(b) as Record<string, unknown> | Record<string, unknown>[]
      nodes = nodes.concat(Array.isArray(j) ? j : [j])
    } catch {
      parsed = false
    }
  }
  const types = nodes.map((n) => String(n['@type']))
  const byType = (t: string) => nodes.find((n) => n['@type'] === t)
  const siteNode = byType('WebSite')
  const service = byType('Service')
  const app = byType('SoftwareApplication')
  check(
    '(served) `/` carries JSON-LD that parses: the company, the site, Pantessa Checkout as a service, then the market; no video',
    parsed && ['Organization', 'WebSite', 'Service', 'SoftwareApplication'].every((t) => types.includes(t)) && !types.includes('VideoObject') &&
      types.indexOf('WebSite') < types.indexOf('Service') && types.indexOf('Service') < types.indexOf('SoftwareApplication') && service?.name === 'Pantessa Checkout' && /\/checkout$/.test(String(service?.url)),
    types.join(','),
  )
  const siteWords = String(siteNode?.description ?? '')
  const serviceWords = `${service?.description ?? ''} ${service?.serviceType ?? ''}`
  check(
    "(served) the site's description there is the front's own snippet and the service's is /checkout's own" + (expect === null ? '' : `, ${expect ? 'naming' : 'not naming'} stocks`),
    [HOME_FRONT_META.description, HOME_FRONT_META.descriptionStocks].includes(siteWords) && [CHECKOUT_DESCRIPTION, CHECKOUT_DESCRIPTION_STOCKS].includes(String(service?.description)) &&
      STOCK_WORD.test(siteWords) === STOCK_WORD.test(serviceWords) && (expect === null || STOCK_WORD.test(siteWords) === expect),
    `${siteWords} | ${serviceWords}`,
  )
  const keys = [...deepKeys(nodes)]
  check(
    '(served) that JSON-LD has no price, offer, rating, review or count in it',
    !keys.some((k) => FIGURE_KEY.test(k)) && !/\d+(\.\d+)?\s?%|[$€£]\s?\d/.test(JSON.stringify([siteNode, service, app])),
    keys.filter((k) => FIGURE_KEY.test(k)).join(','),
  )
}

const BASE = process.env.BASE
;(async () => {
  await source()
  if (BASE) {
    if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) throw new Error('BASE must be a local server')
    await served(BASE)
  }
  console.log(`\nspread card pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served half not run: no BASE)'}`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
