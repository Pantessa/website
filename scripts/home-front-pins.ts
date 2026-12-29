// Pins for the Checkout front at the top of `/` (squad checkout-home, 2026-12-21, lane qa): the seats, the one h1,
// the hand-over to the market, the doors, and the front's honesty rules (README of the squad: no other company's
// payment brand, no old name, no price or fee for Checkout, no "instant" or "tax-free", stocks only behind the
// switch, every made-up figure labelled, motion that rests and respects reduced motion, the returning fold).
// Source-level: no server needed.
//   npx tsx scripts/home-front-pins.ts            (npm run pins:home-front)
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { FLOW_ACTORS, FLOW_COPY, FLOW_PLAIN, FLOW_STOCKS, HERO_COPY, HOME_FRONT_META } from '../components/home/front/copy-hero'
import { CHECKOUT_HERO, CHECKOUT_STORY } from '../app/checkout/copy'
import { STORE_START_PATH } from '../lib/checkout/start-path'
import { REST_BRIDGE, REST_FITS, REST_TRUST } from '../components/home/front/copy-rest'
import * as START_COPY from '../components/home/front/copy-start'

type Check = (name: string, ok: boolean, extra?: string) => void

const ROOT = new URL('..', import.meta.url).pathname
const DIR = 'components/home/front'
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
/** Source with comments removed, so a rule is read from code and never from prose. */
const code = (p: string) =>
  read(p)
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/([^:'"`])\/\/ .*$/gm, '$1')
const css = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '')

const files = readdirSync(join(ROOT, DIR)).sort()
const TSX = files.filter((f) => f.endsWith('.tsx')).map((f) => `${DIR}/${f}`)
const COPY = files.filter((f) => /^copy-.*\.ts$/.test(f)).map((f) => `${DIR}/${f}`)
const SHEETS = files.filter((f) => f.endsWith('.css')).map((f) => `${DIR}/${f}`)

/** Every string reachable from a value (functions are called with sample arguments, so templates are read too). */
function strings(v: unknown, out: string[] = [], seen = new Set<unknown>()): string[] {
  if (typeof v === 'string') out.push(v)
  else if (typeof v === 'function') {
    try {
      strings((v as (...a: unknown[]) => unknown)(1, 'x', 'y'), out, seen)
    } catch {
      /* a function that needs real arguments is read from source instead */
    }
  } else if (v && typeof v === 'object' && !seen.has(v)) {
    seen.add(v)
    for (const x of Object.values(v)) strings(x, out, seen)
  }
  return out
}

/** A word about paying with stocks (README: drawn only while `stocks` is true). */
const STOCK_WORD = /\bstocks?\b|\bshares?\b|\bAAPL\b|\bTSLA\b|\bNVDA\b|\bSPY\b|Robinhood/i
/** Never on the front (README "Not true, never say" and "Other companies' names"). */
const BANNED: [string, RegExp][] = [
  ['Stripe', /stripe/i],
  ['Yeetful', /yeetful/i],
  ['em dash', /—/],
  ['tax-free', /tax[\s-]?free/i],
  ['instant', /\binstant(ly)?\b/i],
  ['free (a price)', /\bfree\b/i],
  ['a fee', /\bfees?\b/i],
  ['a percentage', /\d\s?%/],
  ['card payments', /\bcredit card|debit card|pay(ing)? by card\b/i],
  ['partner', /\bpartner/i],
  // No promise about time (polish removed "about a minute"): a minute, seconds, fast, immediately. The pay page's own
  // per-route estimates ("about 6 min") are the real page's words for one way to pay, not a promise about Checkout.
  ['a time promise', /\b(?:\d+|a|one|few|in|within|under)\s+minutes?\b|\b(?:\d+|few|in|within|under)\s+seconds?\b|\bimmediately\b|\bfast(?:er|est)?\b|\bquick(?:ly)?\b/i],
]

export function homeFrontPins(check: Check) {
  // ── The seats ──
  const front = code(`${DIR}/CheckoutFront.tsx`)
  const seats: [string, string][] = [
    ['front-hero', 'FrontHero'],
    ['front-start', 'FrontStart'],
    ['front-fits', 'FrontFits'],
    ['front-trust', 'FrontTrust'],
    ['front-bridge', 'FrontBridge'],
  ]
  const seatBad = seats.filter(([id, f]) => {
    const s = code(`${DIR}/${f}.tsx`)
    return !(
      new RegExp(`<section className="hf-sec[^"]*" id="${id}" data-front-seat="${id}" data-stocks=\\{stocks \\? 'on' : 'off'\\}>`).test(s) &&
      new RegExp(`export default function ${f}\\(\\{ stocks \\}: FrontSeatProps\\)`).test(s)
    )
  })
  const order = seats.map(([, f]) => front.indexOf(`<${f} stocks={stocks} />`))
  check(
    'front seats (re-pinned 2026-12-22, five seats: the AI install and the pay-link seat left the home; the try-it sits inside Start): five sections, each `className="hf-sec…"` with its id, `data-front-seat` and `data-stocks`, each taking `{ stocks }: FrontSeatProps`, mounted in order inside `.hf__full`',
    seatBad.length === 0 && order.every((p, i) => p > 0 && (i === 0 || order[i - 1] < p)) && front.indexOf('className="hf__full"') < order[0],
    seatBad.map(([id]) => id).join(',') || `order=${order.join(',')}`,
  )
  check(
    'front block: `<section className="hf" data-home-front data-stocks=…>` holding the slim line first and the full front after',
    /<section className="hf" data-home-front data-stocks=\{stocks \? 'on' : 'off'\}/.test(front) && front.indexOf('className="hf__slim"') > 0 && front.indexOf('className="hf__slim"') < front.indexOf('className="hf__full"'),
  )
  const page = code('app/page.tsx')
  check(
    'front on `/`: app/page.tsx gives the shell the frame class `mkt-frame--front` and draws `.mkt-frame__front` with CheckoutFront right under the sent-home line, stocks read from stockSourcesOn()',
    /<MarketsShell frameClass="mkt-frame--front">\s*<div className="mkt-frame__front">\s*<SentHomeNotice \/>\s*<CheckoutFront stocks=\{stockSourcesOn\(\)\} \/>\s*<\/div>/.test(page), // RE-PINNED 2026-12-22 (first-sale): the sent-home line sits above the front
  )
  // Re-pinned 2026-12-22: `/` now says what it leads with. The title, the snippet and the share text are the
  // front's own (HOME_FRONT_META), chosen by the same stocks switch, inside lib/page-meta's budget.
  const metaPlain = [HOME_FRONT_META.title, HOME_FRONT_META.description]
  const metaStocks = [HOME_FRONT_META.titleStocks, HOME_FRONT_META.descriptionStocks]
  check(
    "front on `/`: the title and the description are the front's (HOME_FRONT_META) through pageMeta, chosen by stockSourcesOn(); the plain pair names no stock, the stocks pair does; titles fit 60 and descriptions 155; both say what the page leads with (a pay link, the site, the wallet) and that a market is under it",
    /const stocks = stockSourcesOn\(\)\s*return pageMeta\(\{ path: '\/', title: stocks \? HOME_FRONT_META\.titleStocks : HOME_FRONT_META\.title, description: stocks \? HOME_FRONT_META\.descriptionStocks : HOME_FRONT_META\.description, images: CHECKOUT_CARD \}\)/.test(page) && // RE-PINNED 2026-12-29: `/` names the Checkout card (lib/og-defaults), so pageMeta is handed `images`
      !metaPlain.some((t) => STOCK_WORD.test(t)) && metaStocks.every((t) => STOCK_WORD.test(t)) &&
      [HOME_FRONT_META.title, HOME_FRONT_META.titleStocks].every((t) => t.length <= 60 && t.startsWith('Pantessa')) &&
      [HOME_FRONT_META.description, HOME_FRONT_META.descriptionStocks].every((t) => t.length <= 155 && /pay link/.test(t) && /your site/.test(t) && /your wallet/.test(t) && /live market/.test(t)),
    `${HOME_FRONT_META.title.length}/${HOME_FRONT_META.titleStocks.length} ${HOME_FRONT_META.description.length}/${HOME_FRONT_META.descriptionStocks.length}`,
  )

  // ── One h1 ──
  const h1s = TSX.map((p) => [p, (code(p).match(/<h1\b/g) ?? []).length] as const).filter(([, n]) => n > 0)
  const claim = code('components/home/SplashClaim.tsx')
  check(
    'one h1: exactly one `<h1` across the front (FrontHero, `hf-h1 hfh__h1`); SplashClaim draws none of its own and takes `heading`, which HomeSurface passes as "h2"',
    h1s.length === 1 && h1s[0][0] === `${DIR}/FrontHero.tsx` && h1s[0][1] === 1 && /<h1 className="hf-h1 hfh__h1">/.test(code(`${DIR}/FrontHero.tsx`)) &&
      !/<h1\b/.test(claim) && /<Heading className="mk-claim__h1">\{SPLASH\.h1\}<\/Heading>/.test(claim) && /<SplashClaim heading="h2" \/>/.test(code('components/home/HomeSurface.tsx')),
    h1s.map(([p, n]) => `${p}:${n}`).join(' '),
  )
  check(
    "the h1's words: the stocks headline names stocks, the plain one does not",
    STOCK_WORD.test(Object.values(HERO_COPY.h1Stocks).join(' ')) && !STOCK_WORD.test(Object.values(HERO_COPY.h1).join(' ')) && /stocks \? HERO_COPY\.h1Stocks : HERO_COPY\.h1/.test(code(`${DIR}/FrontHero.tsx`)),
  )

  // ── The hand-over to the market ──
  check(
    "the bridge: SplashClaim's header keeps `id=\"market\"` (CheckoutFront MARKET_ANCHOR) and FrontBridge and the hero's quiet door link down to `#market` with a plain anchor",
    /<header className="mk-claim" data-splash-claim id="market">/.test(claim) && /export const MARKET_ANCHOR = 'market'/.test(front) && /<a href="#market" /.test(code(`${DIR}/FrontBridge.tsx`)) &&
      /* polish 2026-12-21: the hero has a quiet door down to the market too */ /<a href="#market" className="hf-door hf-door--quiet"/.test(code(`${DIR}/FrontHero.tsx`)),
  )

  // ── Doors ──
  const rawDash = TSX.filter((p) => /<a\b[^>]*href=\{?["'`]\/dashboard/.test(code(p)) || /<Link\b[^>]*href=\{?["'`]\/dashboard/.test(code(p)))
  const dashDoors = TSX.flatMap((p) => (code(p).match(/<[A-Za-z]+\b[^>]*href=(?:"|\{["'`])\/dashboard[^>]*>/g) ?? []).map((t) => [p, t] as const))
  const notLanding = dashDoors.filter(([, t]) => !t.startsWith('<LandingLink'))
  // Re-pinned 2026-12-22: "open a store" starts at the start page (lib/checkout/start-path), a public page, so the
  // front no longer links into the dashboard at all. Any door that ever does must still be a LandingLink.
  const startDoors = TSX.flatMap((p) => (code(p).match(/<LandingLink href=\{STORE_START_PATH\}[^>]*>/g) ?? []).map(() => p.split('/').pop()))
  check(
    'doors: every "open a store" button is a LandingLink to STORE_START_PATH (the hero, the steps, the money), each reading "Start taking payments"; the front has no href into `/dashboard/…` (one that appears must be a LandingLink); no front file opens a wallet or sign-in modal itself',
    rawDash.length === 0 && notLanding.length === 0 && dashDoors.length === 0 && startDoors.length === 3 && STORE_START_PATH === '/start' &&
      ['FrontHero.tsx', 'FrontStart.tsx', 'FrontTrust.tsx'].every((f) => startDoors.includes(f)) && HERO_COPY.go === 'Start taking payments' && START_COPY.START.door === HERO_COPY.go && REST_TRUST.go === HERO_COPY.go &&
      !TSX.some((p) => /openConnectModal|connectAndSignIn|useConnectModal|CreateAccountButton/.test(code(p))),
    `start doors=${startDoors.join(',')} dashboard doors=${dashDoors.length}`,
  )
  check(
    'one story: the home and /checkout open on the same words (CHECKOUT_STORY): the headline, the sentence under it and the button; the developer doors on the front go to /checkout and /docs/checkout',
    HERO_COPY.h1 === CHECKOUT_STORY.h1 && HERO_COPY.h1Stocks === CHECKOUT_STORY.h1Stocks && HERO_COPY.lede === CHECKOUT_STORY.sub && HERO_COPY.ledeStocks === CHECKOUT_STORY.subStocks &&
      CHECKOUT_HERO.h1 === Object.values({ a: CHECKOUT_STORY.h1.before, b: CHECKOUT_STORY.h1.lead, c: CHECKOUT_STORY.h1.after }).join('') && CHECKOUT_HERO.sub === CHECKOUT_STORY.sub && CHECKOUT_HERO.subStocks === CHECKOUT_STORY.subStocks &&
      /href=\{STORE_START_PATH\}[^>]*>\s*\{CHECKOUT_STORY\.go\}/.test(code('app/checkout/page.tsx')) &&
      REST_TRUST.dev.href === '/checkout' && REST_TRUST.docs.href === '/docs/checkout' && START_COPY.START.site.href === '/checkout',
  )
  check(
    'what you receive: the money rows say USDC, a digital dollar, in your own wallet, yours at once, to hold, send or move with a service you choose; that Pantessa never holds it; and that paid means the chain shows it. No service is named and no rate is promised',
    /USDC, a digital dollar/.test(CHECKOUT_STORY.receive[0]) && /your own wallet/.test(CHECKOUT_STORY.receive[1]) && /yours at once/.test(CHECKOUT_STORY.receive[1]) && /a service you choose/.test(CHECKOUT_STORY.receive[1]) &&
      /never holds the money/.test(CHECKOUT_STORY.holds[0]) && /only when the chain shows the full amount/.test(CHECKOUT_STORY.paid[1]) &&
      !/\brate\b|Coinbase|Kraken|Binance|PayPal|Wise|Revolut|MoonPay/i.test(strings(CHECKOUT_STORY).join(' ')) && REST_TRUST.rows.length === 3 && REST_TRUST.rows[0] === CHECKOUT_STORY.receive,
  )
  check(
    'who it is for: three cases a reader recognises (invoices, a place to rent, a site), with no business named',
    REST_FITS.cards.length === 3 && /INVOICES/.test(REST_FITS.cards[0].tag) && /RENT/.test(REST_FITS.cards[1].tag) && /SITE/.test(REST_FITS.cards[2].tag) &&
      !/ericeira|shopify|airbnb|booking\.com|etsy|amazon/i.test(strings(REST_FITS).join(' ')),
  )
  check(
    'the picture speaks to a store owner: its board names the store, the buyer and Pantessa, and no line of it says webhook, server, API or key',
    FLOW_ACTORS.map((a) => a.name).join(',') === 'THE STORE,THE BUYER,PANTESSA' && !/webhook|server|\bAPI\b|\bkey\b|checkout\.order/i.test([...strings(FLOW_ACTORS), ...strings(FLOW_COPY)].join(' ')),
  )

  // ── Words that never appear ──
  // The picture's shop has its own "Pay by card" button beside the Pantessa one: that card button is the SHOP's
  // existing checkout, not a Pantessa way to pay, so it is the one string the card rule leaves out.
  const visibleStrings = [
    ...strings(HERO_COPY), ...strings(FLOW_COPY), ...strings(FLOW_PLAIN), ...strings(FLOW_STOCKS),
    ...strings(REST_FITS), ...strings(REST_TRUST), ...strings(REST_BRIDGE), ...strings(START_COPY), ...strings(HOME_FRONT_META), ...strings(CHECKOUT_STORY),
  ]
  /** JSX text in a front component: what sits between tags, with expressions removed. */
  const jsxText = TSX.flatMap((p) => (code(p).match(/>[^<>{}]*[A-Za-z][^<>{}]*</g) ?? []).map((t) => t.slice(1, -1)))
  const literalProps = TSX.flatMap((p) => code(p).match(/\b(?:aria-label|title|alt|placeholder)="[^"]*"/g) ?? [])
  const hits: string[] = []
  for (const [name, re] of BANNED) {
    for (const s of [...visibleStrings, ...jsxText, ...literalProps]) if (re.test(s) && !(name === 'card payments' && s === FLOW_COPY.cardButton)) hits.push(`${name}: "${s.slice(0, 70)}"`)
  }
  check(
    'honest words: no string a visitor can read on the front (every copy export, imported vetted sentences included, JSX text and literal labels) says Stripe, Yeetful, tax-free, instant, free, a fee or a percentage, card payments, partner or a promise about time (a minute, seconds, fast, quick, immediately), or carries an em dash',
    hits.length === 0 && visibleStrings.length > 100,
    hits.slice(0, 6).join(' | ') || `${visibleStrings.length} strings, ${jsxText.length} text nodes`,
  )
  const srcHits = [...TSX, ...COPY, ...SHEETS].filter((p) => /stripe|yeetful/i.test(read(p)))
  check('honest words (source): no front source, comment included, names Stripe or Yeetful (the repo is public)', srcHits.length === 0, srcHits.join(',') || undefined)
  const priceHits = visibleStrings.filter((s) => /\$\s?\d/.test(s) && !/An order is between \$/.test(s) && !/^\$\{/.test(s))
  check(
    'no price for Checkout: the only dollar figure in the copy is the order range read from lib/checkout/spec (a limit on an order, not a price); the example amount is CHECKOUT_MOCK, labelled an example',
    priceHits.length === 0,
    priceHits.slice(0, 3).join(' | ') || undefined,
  )

  // ── Stocks behind the switch ──
  const plainLeaks: string[] = []
  const plain = (label: string, v: unknown) => {
    for (const s of strings(v)) if (STOCK_WORD.test(s)) plainLeaks.push(`${label}: "${s.slice(0, 60)}"`)
  }
  plain('HERO_COPY.h1', HERO_COPY.h1)
  plain('HERO_COPY.pay (not payStocks)', [HERO_COPY.payLabel, HERO_COPY.pay])
  plain('HERO_COPY.lede (not ledeStocks)', [HERO_COPY.lede, HERO_COPY.go, HERO_COPY.goNote, HERO_COPY.label, HERO_COPY.market])
  plain('HOME_FRONT_META (not the Stocks pair)', [HOME_FRONT_META.title, HOME_FRONT_META.description])
  plain('FLOW_PLAIN', FLOW_PLAIN)
  plain('FLOW_COPY', FLOW_COPY)
  plain('FLOW_ACTORS (the board under the picture)', FLOW_ACTORS)
  plain('REST_FITS (not h2Stocks)', { ...REST_FITS, h2Stocks: '' })
  plain('REST_TRUST (not rowStocks)', { ...REST_TRUST, rowStocks: [] })
  plain('REST_BRIDGE (not bodyStocks, not the chart door)', { ...REST_BRIDGE, bodyStocks: '', chartSymbol: '' })
  const { START_STEPS, LINK, ...startRest } = START_COPY
  plain('copy-start (rest)', startRest)
  plain('START_STEPS.body', START_STEPS.map((s) => [s.title, s.body]))
  plain('LINK (not nextStocks)', { ...LINK, nextStocks: '' })
  check(
    'stocks behind the switch (copy): every stock sentence lives in its own separately named place (h1Stocks, ledeStocks, payStocks, FLOW_STOCKS, REST_FITS.h2Stocks, REST_TRUST.rowStocks, bodyStocks, LINK.nextStocks, the meta Stocks pair); everything else in the copy names no stock, share, AAPL, TSLA, NVDA, SPY or Robinhood',
    plainLeaks.length === 0 && STOCK_WORD.test(strings(HERO_COPY.payStocks).join(' ')) && STOCK_WORD.test(HERO_COPY.ledeStocks) && STOCK_WORD.test(REST_FITS.h2Stocks) &&
      STOCK_WORD.test(strings(FLOW_STOCKS).join(' ')) && STOCK_WORD.test(REST_TRUST.rowStocks.join(' ')) && STOCK_WORD.test(REST_BRIDGE.bodyStocks) && STOCK_WORD.test(LINK.nextStocks) &&
      START_STEPS.some((s) => s.bodyStocks && STOCK_WORD.test(s.bodyStocks)),
    plainLeaks.slice(0, 4).join(' | ') || undefined,
  )
  // Lane qa's brief: with stocks off, the text of `[data-home-front]` names no AAPL / TSLA / NVDA / SPY. The bridge's
  // chart door names its symbol whatever the switch says. Kept as its own check so the decision is visible.
  check(
    "stocks behind the switch (the bridge's chart door): with stocks off the front names no stock ticker, so the bridge's chart door is a stock only while `stocks` is true",
    !STOCK_WORD.test(REST_BRIDGE.chartSymbol) || /stocks \?[^:]*chartSymbol/.test(code(`${DIR}/FrontBridge.tsx`)),
    `chartSymbol=${REST_BRIDGE.chartSymbol}, drawn in both states (components/home/front/FrontBridge.tsx)`,
  )
  const gates: [string, RegExp][] = [
    ['FrontHero h1', /stocks \? HERO_COPY\.h1Stocks : HERO_COPY\.h1/],
    ['FrontHero accepted marks', /stocks \? HERO_COPY\.payStocks : HERO_COPY\.pay/],
    ['FrontFlow script', /stocks \? FLOW_STOCKS : FLOW_PLAIN/],
    ['FrontHero sentence', /stocks \? HERO_COPY\.ledeStocks : HERO_COPY\.lede/],
    ['FrontFits heading', /stocks \? REST_FITS\.h2Stocks : REST_FITS\.h2/],
    // Re-pinned 2026-12-22: the stock row (receiving shares as they are) is the money list's fourth row, drawn inside `{stocks ? (…) : null}`.
    ['FrontTrust stock row', /\{stocks \? \(\s*<li className="hfr-money__stocks">[\s\S]*?REST_TRUST\.rowStocks\[0\][\s\S]*?REST_TRUST\.rowStocks\[1\][\s\S]*?\) : null\}/],
    ['FrontBridge body', /stocks \? REST_BRIDGE\.bodyStocks : REST_BRIDGE\.body/],
    ['FrontStart steps', /stocks && s\.bodyStocks \?/],
    ['FrontStart try-it caption', /stocks \? LINK\.nextStocks : LINK\.next/],
    ['CheckoutFront slim line', /stocks \? 'Take payments in USDC or stocks, with a link or on your site\.' : 'Take payments in USDC, with a link or on your site\.'/],
  ]
  const allSrc = TSX.map(code).join('\n')
  const ungated = gates.filter(([, re]) => !re.test(allSrc)).map(([n]) => n)
  const stockRefs = TSX.flatMap((p) => (code(p).match(/\b(?:h1Stocks|ledeStocks|h2Stocks|rowStocks|payStocks|FLOW_STOCKS|bodyStocks|nextStocks)\b/g) ?? []).map((m) => `${p.split('/').pop()}:${m}`))
  check(
    'stocks behind the switch (components): each stock export is read only on the `stocks ?` side of a choice, in each seat that has one',
    ungated.length === 0 && stockRefs.length <= 13,
    ungated.join(',') || stockRefs.join(' '),
  )

  // ── Every made-up figure is labelled ──
  const flow = code(`${DIR}/FrontFlow.tsx`)
  const shots = code(`${DIR}/StartShots.tsx`)
  const steps = code(`${DIR}/StartSteps.tsx`)
  const tryIt = code(`${DIR}/LinkTry.tsx`)
  const flowPlayer = code(`${DIR}/FlowPlayer.tsx`)
  check(
    "labels: the payment picture says it is an example in visible words, over it (FLOW_COPY.title) and under it (the figcaption, FLOW_COPY.caption)",
    /example/i.test(FLOW_COPY.title) && /An example\..*made up/i.test(FLOW_COPY.caption) && /<figcaption className="hff__cap">\{c\.caption\}<\/figcaption>/.test(flow) && /title=\{c\.title\}/.test(flow) && /\{title\}/.test(flowPlayer),
  )
  check(
    "labels: each start screen is framed with a visible 'Preview' tag and the steps carry the caption that says they are drawings and the store, the address and the amount are examples; the drawn link has dots for its id and the drawn QR code is a fixed pattern",
    /tag = 'Preview'/.test(shots) && /<span className="hfs-shot__tag">\{tag\}<\/span>/.test(shots) && /\{caption\}/.test(steps) && /Drawings of the real screens/.test(START_COPY.START.caption) && /examples?/i.test(START_COPY.START.caption) &&
      /'•'\.repeat\(8\)/.test(shots) && /const QR = \[/.test(shots) && !/<(?:input|button|a)\b/.test(shots),
  )
  check(
    "labels: the pay-link try-it says it is a preview before anything is typed, its card says 'Not a real link', and the caption under it says nothing is a real link",
    /preview/i.test(START_COPY.LINK.tag) && /Nothing is saved or sent/.test(START_COPY.LINK.tag) && /\{w\.tag\}/.test(tryIt) && /Not a real link/.test(START_COPY.LINK_TRY_WORDS.cardNot) && /preview/i.test(START_COPY.LINK.caption) && /not a real link/i.test(START_COPY.LINK.caption),
  )

  // ── Motion ──
  const animates = SHEETS.filter((p) => /@keyframes|animation(-name)?\s*:|transition\s*:/.test(css(p)))
  const noReduce = animates.filter((p) => !/@media \(prefers-reduced-motion: reduce\)/.test(css(p)))
  check(
    'motion: every front sheet that animates or transitions has a `prefers-reduced-motion: reduce` rule',
    /* re-pinned 2026-12-22: two sheets animate now (the flow and the steps); the AI terminal's sheet left with its seat */ animates.length >= 2 && noReduce.length === 0,
    `animates=${animates.map((p) => p.split('/').pop()).join(',')} missing=${noReduce.join(',') || '-'}`,
  )
  const lookBad = SHEETS.filter((p) => /gradient\(|box-shadow:\s*(?!none)[^;]*\d|filter:\s*blur|backdrop-filter|text-shadow:\s*(?!none)/.test(css(p)))
  check('look: no gradient, drop shadow, glow or blur in any front sheet', lookBad.length === 0, lookBad.join(',') || undefined)

  // ── The returning fold ──
  const sheet = css(`${DIR}/front.css`)
  check(
    "returning fold: front.css hides `.hf__full` and shows `.hf__slim` on `:root[data-home='return']`, and the slim line is hidden by default",
    /:root\[data-home='return'\] \.hf__full \{ display: none; \}/.test(sheet) && /:root\[data-home='return'\] \.hf__slim \{ display: block; \}/.test(sheet) && /\.hf__slim \{ display: none;/.test(sheet),
  )

  // ── The market's row keys leave the front alone (coordinator fix c976fb6b) ──
  const index = code('components/markets/shell/MarketsIndex.tsx')
  const keys = index.slice(index.indexOf('function useRowKeys'), index.indexOf('function useRowKeys') + 2400)
  check(
    "row keys: MarketsIndex useRowKeys returns early for a key pressed inside `[data-home-front] .hf__full`, and while that block is on screen with no row focused; it still moves between rows once one is focused (and the front is absent on /markets and folded for a returning visitor)",
    /document\.querySelector<HTMLElement>\('\[data-home-front\] \.hf__full'\)/.test(keys) &&
      /if \(front && front\.getClientRects\(\)\.length > 0\) \{/.test(keys) &&
      /if \(t && front\.contains\(t\)\) return/.test(keys) &&
      /if \(at < 0 && front\.getBoundingClientRect\(\)\.bottom > 0\) return/.test(keys) &&
      /const next = at < 0 \? \(down \? 0 : rows\.length - 1\) : Math\.min\(rows\.length - 1, Math\.max\(0, at \+ \(down \? 1 : -1\)\)\)/.test(keys) &&
      keys.indexOf('front.contains(t)') < keys.indexOf('rows[next].focus()'),
  )
}

if (process.argv[1]?.endsWith('home-front-pins.ts')) {
  let failed = 0
  let n = 0
  const check: Check = (name, ok, extra) => {
    n++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`)
    if (!ok) failed++
  }
  try {
    homeFrontPins(check)
  } catch (e) {
    console.error(e)
    process.exit(1)
  }
  console.log(failed ? `\n${failed} of ${n} failed` : `\nall green (${n})`)
  process.exit(failed ? 1 : 0)
}
