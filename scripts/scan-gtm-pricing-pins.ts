// Pins for squad scan-gtm, lane PRICING (2026-12-01): /pricing is ready for a
// visitor who arrived from a Called it scan limit, and the way back survives
// sign-in and checkout. Each check was written to fail on the tree before its fix.
//
//   pure + source   npx tsx scripts/scan-gtm-pricing-pins.ts
//   + served        BASE=http://localhost:4832 npx tsx scripts/scan-gtm-pricing-pins.ts
//   + the paid walk BASE=http://localhost:4832 PAID_WALK=1 npx tsx --env-file=.env.local scripts/scan-gtm-pricing-pins.ts
//
// THE PAID WALK talks to Stripe and refuses to start unless STRIPE_SECRET_KEY
// begins `sk_test`. It creates TEST checkout sessions from the local server
// and reads them back; nothing is charged. It signs in as a throwaway wallet
// (a session minted with the local SESSION_SECRET), never the shared burner,
// so no other drive's balance moves. With GRANT=1 it also proves the webhook's
// grant on the TEST DB: a correctly signed `checkout.session.completed` event,
// built with the webhook secret the server itself holds, is posted to the
// local webhook route. The signature check is never loosened. With SCAN=1 as
// well (the server in fake mode, XCALLS_FAKE=1 XCALLS_FREE_SCANS=1) it spends
// the granted answers on one scan of an invented handle and checks the charge
// lands once. Every row it writes is deleted at the end:
//   BASE=… PAID_WALK=1 GRANT=1 SCAN=1 npx tsx --env-file=.env.local scripts/scan-gtm-pricing-pins.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as pr from '@/lib/pricing-return'
import * as billingLib from '@/lib/billing'
import { ANSWER_PACK, LISTED_PLANS, PLAN_BY_ID, TASTE, planChargeUsd } from '@/lib/plans'
import { FREE_SCANS_PER_DAY, PAID_SCANS_PER_DAY, SCAN_ANSWER_PRICE, SCAN_POST_CAP, chartHref, recordHref } from '@/lib/called-it/spec'

const ROOT = process.cwd()
const src = (p: string) => {
  try {
    return readFileSync(join(ROOT, p), 'utf8')
  } catch {
    return ''
  }
}
/** Code without comments, so a pin reads what runs and what is shown, never a note. */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

let failed = 0
let passed = 0
function check(name: string, ok: boolean, extra = ''): void {
  if (ok) passed++
  else failed++
  console.log(`${ok ? '  ok ' : '  RED'}  ${name}${ok || !extra ? '' : `\n         ${extra}`}`)
}
// The helpers this lane adds, read loosely so the file runs (and is red) on the tree before them.
const lib = pr as unknown as Record<string, (...a: unknown[]) => unknown>
const call = <T,>(fn: string, ...a: unknown[]): T | undefined => (typeof lib[fn] === 'function' ? (lib[fn](...a) as T) : undefined)

// ── 1. The way back is a path on this site and nothing else ────────────────
function backPins(): void {
  console.log('— the way back (lib/pricing-return)')
  const { safeBackPath, pricingHref, backWithPaid } = pr
  const record = recordHref('pantessa_test', 'BTC')
  const chart = chartHref('pantessa_test', 'NVDA')
  check('back: a record path and a chart path are kept as written', safeBackPath(record) === '/x/pantessa_test/BTC' && safeBackPath(chart) === '/t/NVDA?x=pantessa_test' && safeBackPath('/x/somebody/XYZ%3ATSLA?side=bull#calls') === '/x/somebody/XYZ%3ATSLA?side=bull#calls')
  const hostile: [string, unknown][] = [
    ['another site, two slashes', '//evil.example'],
    ['another site, slash backslash', '/\\evil.example'],
    ['a backslash anywhere', '/x/a\\b'],
    ['a scheme', 'https://evil.example/x'],
    ['a scheme with no slashes', 'https:evil.example'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,hi'],
    ['no leading slash', 'x/somebody/BTC'],
    ['empty', ''],
    ['not a string', 42],
    ['an array', ['/x/a/BTC']],
    ['null', null],
    ['pricing itself', '/pricing'],
    ['pricing with a query', '/pricing?back=%2Fpricing'],
    ['pricing with a hash', '/pricing#plans'],
    ['a page under pricing', '/pricing/anything'],
    ['pricing in capitals', '/PRICING?back=/x'],
    ['an API route', '/api/billing/checkout'],
    ['the API root', '/api'],
    ['an API route in capitals', '/API/auth/signout'],
    ['a tab', '/x/a\tb'],
    ['a newline', '/x/a\nb'],
    ['a carriage return', '/x/a\rb'],
    ['a NUL', '/x/a\u0000b'],
    ['a space', '/x/a b'],
    ['a character past ASCII', '/x/‮/BTC'],
    ['over-long', `/x/${'a'.repeat(300)}`],
    ['dot segments that climb to pricing', '/x/../pricing'],
    ['dot segments that climb to an API route', '/x/../api/auth/signout'],
    ['one dot segment', '/./pricing'],
    ['dot segments, percent-written', '/x/%2e%2e/api/auth/signout'],
    ['dot segments, half percent-written', '/x/.%2E/pricing'],
    ['a percent-written slash', '/x/..%2fapi'],
    ['a percent-written backslash', '/%5Cevil.example'],
    ['a second slash, percent-written first', '/%2Fevil.example'],
    ['a doubled slash inside the path', '/x//evil.example'],
    ['a trade link somebody else wrote', '/i/somebody-link'],
    ['a creator page', '/l/somebody'],
    ['the dashboard', '/dashboard/plan'],
    ['the home page', '/'],
    ['a page that only starts like an allowed one', '/xyz/a/BTC'],
    ['braces (a Stripe template)', '/x/a/BTC?s={CHECKOUT_SESSION_ID}'],
    ['an angle bracket', '/x/a/<script>'],
    ['a quote', '/x/a/"onload'],
  ]
  const leaked = hostile.filter(([, raw]) => safeBackPath(raw) !== null).map(([why]) => why)
  check(`back: ${hostile.length} hostile spellings are all dropped (another site, a scheme, pricing loops, API routes, control characters, dot segments, over-long)`, leaked.length === 0, `kept: ${leaked.join(' | ')}`)
  const hrefLeaks = hostile.filter(([, raw]) => pricingHref(raw as string) !== '/pricing').map(([why]) => why)
  check('back: a dropped path never rides the pricing link (it is plain /pricing)', hrefLeaks.length === 0 && pricingHref(record) === '/pricing?back=%2Fx%2Fpantessa_test%2FBTC' && pricingHref() === '/pricing' && pricingHref(null) === '/pricing', hrefLeaks.join(' | '))
  check('back: only the places a door to pricing exists are a way back (a record, a chart, a chat, the markets)', ['/x', '/x/somebody', '/x/somebody/BTC', '/t/NVDA', '/t/NVDA?x=somebody', '/chat/abc', '/markets'].every((p) => safeBackPath(p) === p))
  check('back: 300 characters pass, 301 do not', safeBackPath(`/x/${'a'.repeat(297)}`) !== null && safeBackPath(`/x/${'a'.repeat(298)}`) === null)

  check(
    'paid: the way back carries what was bought, keeps the path’s own query and hash, and takes only "pack" or a plan-shaped word',
    backWithPaid(record, 'pack') === '/x/pantessa_test/BTC?paid=pack' &&
      backWithPaid(chart, 'plus') === '/t/NVDA?x=pantessa_test&paid=plus' &&
      backWithPaid('/x/somebody/BTC?side=bull#calls', 'pack') === '/x/somebody/BTC?side=bull&paid=pack#calls' &&
      backWithPaid(record, 'PACK') === null && backWithPaid(record, 'pack&x=1') === null && backWithPaid(record, '') === null && backWithPaid(record, 'a'.repeat(25)) === null,
  )
  const paidLeaks = hostile.filter(([, raw]) => backWithPaid(raw as string, 'pack') !== null).map(([why]) => why)
  check('paid: a hostile path gets no paid landing at all', paidLeaks.length === 0, paidLeaks.join(' | '))
  check(
    'paid: a path that already says paid= is not believed: the key is written once, by the checkout',
    backWithPaid('/x/somebody/BTC?paid=plus', 'pack') === '/x/somebody/BTC?paid=pack' &&
      backWithPaid('/t/NVDA?x=somebody&paid=pack&paid=plus', 'pack') === '/t/NVDA?x=somebody&paid=pack' &&
      call<string>('backHref', '/x/somebody/BTC?paid=pack') === '/x/somebody/BTC' &&
      call<string>('backHref', '/t/NVDA?paid=plus&x=somebody#calls') === '/t/NVDA?x=somebody#calls' &&
      call<string | null>('backHref', '//evil.example') === null,
    String(backWithPaid('/x/somebody/BTC?paid=plus', 'pack')),
  )

  type Place = { kind: string; handle?: string; symbol?: string } | null
  const place = (raw: unknown) => call<Place>('backPlace', raw)
  check(
    'place: a record path and a chart path both read as a handle on a market; anything else safe is "where you were"; anything unsafe is nothing',
    place(record)?.kind === 'called' && place(record)?.handle === 'pantessa_test' && place(record)?.symbol === 'BTC' &&
      place(chart)?.kind === 'called' && place(chart)?.handle === 'pantessa_test' && place(chart)?.symbol === 'NVDA' &&
      place('/x/somebody/XYZ%3ATSLA?side=bull')?.symbol === 'XYZ:TSLA' &&
      place('/x/somebody/btc')?.symbol === 'BTC' &&
      place('/t/NVDA')?.kind === 'page' && place('/x/somebody')?.kind === 'page' && place('/chat/abc')?.kind === 'page' &&
      place('/t/NVDA?x=way_too_long_for_a_handle')?.kind === 'page' && place('/x/somebody/%3Cb%3E')?.kind === 'page' && place('/x/somebody/%E0%A4%A')?.kind === 'page' &&
      place('//evil.example') === null && place('/pricing') === null && place(undefined) === null,
    JSON.stringify([place(record), place(chart), place('/t/NVDA')]),
  )

  type Ret = { success: string; cancel: string }
  const ret = (back: unknown, paid: string, fallback: string) => call<Ret>('checkoutReturn', back, paid, fallback)
  check(
    'checkout: a paid one lands on the way back with what was bought, a cancelled one on pricing with the way back; with no way back it is today’s dashboard and plain pricing',
    ret(record, 'pack', '/dashboard/plan?pack=1')?.success === '/x/pantessa_test/BTC?paid=pack' && ret(record, 'pack', '/dashboard/plan?pack=1')?.cancel === '/pricing?back=%2Fx%2Fpantessa_test%2FBTC' &&
      ret(chart, 'plus', '/dashboard/plan?upgraded=1')?.success === '/t/NVDA?x=pantessa_test&paid=plus' &&
      ret(undefined, 'pack', '/dashboard/plan?pack=1')?.success === '/dashboard/plan?pack=1' && ret(undefined, 'pack', '/dashboard/plan?pack=1')?.cancel === '/pricing',
    JSON.stringify(ret(record, 'pack', '/dashboard/plan?pack=1')),
  )
  const retLeaks = hostile.filter(([, raw]) => { const r = ret(raw, 'pack', '/dashboard/plan?pack=1'); return !r || r.success !== '/dashboard/plan?pack=1' || r.cancel !== '/pricing' }).map(([why]) => why)
  check('checkout: a hostile way back is ignored on both legs, never echoed', retLeaks.length === 0, retLeaks.join(' | '))

  // LANE LIMITS' DOORS (squad scan-gtm, round 2): every door is pricingHref(<the place>), the place written the way
  // limits writes it (lib/called-it/next-path scanPlacePath: handle lowercased, symbol upper-cased and URL-encoded,
  // `side`/`call` keys when the visitor had them), and the scan surface reads `?paid=` with URLSearchParams on arrival.
  // Written out here, not imported: the shapes are the contract, whichever branch the helper lives on.
  const doorShapes: [string, string, string][] = [
    [`/x/somebody/NVDA`, 'somebody', 'NVDA'],
    [`/x/somebody/NVDA?side=bull`, 'somebody', 'NVDA'],
    [`/x/somebody/NVDA?side=bear&call=1234567890123456789`, 'somebody', 'NVDA'],
    [`/x/some_body/${encodeURIComponent('XYZ:TSLA')}`, 'some_body', 'XYZ:TSLA'],
    [`/x/somebody/BRK.B`, 'somebody', 'BRK.B'],
    [`/t/NVDA?x=somebody`, 'somebody', 'NVDA'],
    [`/t/NVDA?x=somebody&side=bear`, 'somebody', 'NVDA'],
    [`/t/NVDA?x=somebody&call=1234567890123456789`, 'somebody', 'NVDA'],
    [`/t/NVDA?x=somebody&side=bull&call=1234567890123456789`, 'somebody', 'NVDA'],
    [`/t/${encodeURIComponent('XYZ:TSLA')}?x=some_body`, 'some_body', 'XYZ:TSLA'],
  ]
  const doorMisses = doorShapes.filter(([path, handle, symbol]) => {
    const href = pricingHref(path)
    const carried = new URLSearchParams(href.split('?')[1] ?? '').get(pr.PRICING_BACK_PARAM)
    const where = place(carried)
    const landed = backWithPaid(carried ?? '', 'pack')
    const q = new URLSearchParams((landed ?? '').split('?')[1] ?? '')
    const own = new URLSearchParams(path.split('?')[1] ?? '')
    return (
      carried !== path || where?.kind !== 'called' || where.handle !== handle || where.symbol !== symbol ||
      !landed || !landed.startsWith(path.split('?')[0]) || q.get(pr.PAID_PARAM) !== 'pack' || q.getAll(pr.PAID_PARAM).length !== 1 ||
      [...own.keys()].some((k) => q.get(k) !== own.get(k)) ||
      ret(path, 'plus', '/dashboard/plan?upgraded=1')?.success !== backWithPaid(path, 'plus') || ret(path, 'plus', '/dashboard/plan?upgraded=1')?.cancel !== href
    )
  }).map(([p]) => p)
  check(
    `limits' doors: all ${doorShapes.length} shapes lane limits writes (record and chart, with side= and call=, an encoded symbol) ride pricingHref whole, read as that handle on that market, and come back from checkout with exactly one paid= and their own keys intact`,
    doorMisses.length === 0,
    doorMisses.join(' | '),
  )
  check(
    'limits\' doors: what a scan surface reads on arrival is "pack" or "plus" and nothing else the checkout can write',
    ['pack', 'plus'].every((k) => new URLSearchParams(backWithPaid('/t/NVDA?x=somebody&side=bull', k)!.split('?')[1]).get(pr.PAID_PARAM) === k) &&
      LISTED_PLANS.filter((p) => p.priceUsd > 0).every((p) => p.id === 'plus'),
    LISTED_PLANS.map((p) => p.id).join(','),
  )

  type Resume = (kind: unknown, back?: unknown) => string
  const resume = lib.resumeHref as Resume | undefined
  check(
    'resume: the purchase and the way back both ride the sign-in door’s return address',
    !!resume && resume({ kind: 'pack' }, record) === '/pricing?checkout=pack&back=%2Fx%2Fpantessa_test%2FBTC' &&
      resume({ kind: 'plan', plan: 'plus', interval: 'year' }, chart) === '/pricing?checkout=plus&interval=year&back=%2Ft%2FNVDA%3Fx%3Dpantessa_test' &&
      resume({ kind: 'pack' }) === '/pricing?checkout=pack' && resume({ kind: 'pack' }, '//evil.example') === '/pricing?checkout=pack',
  )
}

// ── 2. The words and the numbers ───────────────────────────────────────────
const RULES: [string, RegExp][] = [
  ['an em dash', /—/],
  ['DCA', /\bDCA\b/],
  ['recurring buys', /recurring buy|buy (every|each) (day|week|month)|auto-?invest/i],
  ['the old name', /yeetful/i],
  ['Dune', /\bdune\b/i],
  ['a promise of profit', /\b(guaranteed?|profits?|returns?|beat the market|get rich|risk-free)\b/i],
  ['hype', /\b(revolutionary|game-?chang|best-in-class|world-class|supercharge|unleash|blazing|seamless)/i],
  ['advice on what to buy', /\b(you should (buy|sell)|we recommend (buying|selling)|a good (buy|investment))\b/i],
]
const broken = (text: string) => RULES.filter(([, re]) => re.test(text)).map(([why]) => why)
/** For a source file: the rules that cannot be tripped by the language itself (`return` is a keyword). */
const brokenInCode = (text: string) => RULES.filter(([why, re]) => why !== 'a promise of profit' && re.test(text)).map(([why]) => why)

async function copyPins(): Promise<void> {
  console.log('— the words and the numbers')
  const packScans = Math.floor(ANSWER_PACK.answers / SCAN_ANSWER_PRICE)
  const plusScans = Math.floor(PLAN_BY_ID.plus.credits / SCAN_ANSWER_PRICE)
  type Copy = typeof import('@/app/pricing/copy')
  let copy: Copy | null = null
  try {
    copy = await import('@/app/pricing/copy')
  } catch {
    copy = null
  }
  check('copy: the page’s sentences live in one pure module (app/pricing/copy.ts)', !!copy)
  if (copy) {
    const n = copy.SCAN_NUMBERS
    check(
      `numbers: read from the constants (free ${FREE_SCANS_PER_DAY} a day, ${SCAN_ANSWER_PRICE} answers a scan, pack ${packScans} scans, Plus ${plusScans} a month)`,
      n.freePerDay === FREE_SCANS_PER_DAY && n.price === SCAN_ANSWER_PRICE && n.packScans === packScans && n.plusScans === plusScans && n.packAnswers === ANSWER_PACK.answers && n.packUsd === ANSWER_PACK.priceUsd &&
        n.plusAnswers === PLAN_BY_ID.plus.credits && n.plusUsd === PLAN_BY_ID.plus.priceUsd && n.postCap === SCAN_POST_CAP && n.paidPerDay === PAID_SCANS_PER_DAY && n.tasteDaily === TASTE.wallet && n.tasteFresh === TASTE.freshWallet,
      JSON.stringify(n),
    )
    check('numbers: the price of one scan each way is the division, not a typed figure', Math.abs(n.packUsdPerScan - ANSWER_PACK.priceUsd / packScans) < 1e-9 && Math.abs(n.plusUsdPerScan - PLAN_BY_ID.plus.priceUsd / plusScans) < 1e-9)
    const offer = copy.scanOfferCopy({ handle: 'pantessa_test', symbol: 'BTC' })
    const all = [...Object.values(offer), ...Object.values(copy.FACTS).flat(), ...copy.FAQ.flatMap((f) => [f.q, f.a]), ...copy.ALWAYS_FREE, copy.DESCRIPTION, copy.backLineCopy(null), copy.backLineCopy({ handle: 'pantessa_test', symbol: 'BTC' })].join('\n')
    check(
      'offer: it names the handle and the market, the price of one more scan, both ways to get answers with the scans each buys, and which costs less for scans alone',
      offer.title.includes('@pantessa_test') && offer.title.includes('BTC') && offer.title.includes(`${SCAN_ANSWER_PRICE} answers`) &&
        offer.packBody.includes(scansWords(packScans)) && offer.plusBody.includes(scansWords(plusScans)) &&
        offer.packName.includes(ANSWER_PACK.answers.toLocaleString('en-US')) && offer.packButton.includes(`$${ANSWER_PACK.priceUsd}`) && offer.plusButton.includes(`$${PLAN_BY_ID.plus.priceUsd}`) &&
        offer.compare.includes(`$${(ANSWER_PACK.priceUsd / packScans).toFixed(2)}`) && offer.compare.includes(`$${(PLAN_BY_ID.plus.priceUsd / plusScans).toFixed(2)}`),
      JSON.stringify(offer),
    )
    check(
      'offer: it says what is free, what an answer is, how to pay and what happens after paying',
      offer.free.includes(`${FREE_SCANS_PER_DAY} free scan`) && /already scanned/.test(offer.free) && /^An answer is /.test(offer.answer) && offer.answer.includes(`${SCAN_ANSWER_PRICE}`) &&
        /card/.test(offer.pay) && /Stripe/.test(offer.pay) && /[Ss]ign in/.test(offer.pay) &&
        /After checkout you go back to @pantessa_test on BTC/.test(offer.after) && /Nothing is spent until you press/.test(offer.after),
      JSON.stringify(offer),
    )
    check('meta: the title and the description fit a search result whole (60 and 155 characters), name the free scan, and follow the site’s title form', copy.TITLE.length <= 60 && / · Pantessa$/.test(copy.TITLE) && copy.DESCRIPTION.length <= 155 && /scan a day is free/.test(copy.DESCRIPTION), `${copy.TITLE.length} / ${copy.DESCRIPTION.length}`)
    check('offer: a way back that is not a handle on a market is "where you were", in words', /After checkout you go back to where you were/.test(copy.backLineCopy(null)) && /@pantessa_test on BTC/.test(copy.backLineCopy({ handle: 'pantessa_test', symbol: 'BTC' })))
    check('rules: no sentence on the page breaks a copy rule (em dash, recurring buys, the old name, a promise of profit, hype, advice)', broken(all).length === 0, broken(all).join(', '))
    const after = (copy as unknown as { afterPayCopy?: (what: string) => string | null }).afterPayCopy
    check(
      'after paying: the dashboard line names the pack’s answers or the plan’s monthly answers from the constants, says they can take a moment, and says nothing for anything else',
      !!after && (after('pack') ?? '').includes(`${ANSWER_PACK.answers.toLocaleString('en-US')} answers`) && /take a moment/.test(after('pack') ?? '') && (after('plus') ?? '').includes(`${PLAN_BY_ID.plus.credits.toLocaleString('en-US')} answers`) && after('growth') === null && after('<b>') === null && broken(`${after('pack')} ${after('plus')}`).length === 0,
    )
    check(
      'after paying (review R2-M1): no line on Plan & usage claims a payment from the address alone (anyone can open ?pack=1 or ?upgraded=1): each says "If you just ..." and what happens then, never "Payment received" or "Thank you"',
      !!after && [after('pack') ?? '', after('plus') ?? ''].every((t) => /^If you just /.test(t) && !/payment (was |has been )?received|thank|you (have )?paid|your payment (went|is) through/i.test(t)),
      `${after?.('pack')} | ${after?.('plus')}`,
    )
    check('faq: it says what a scan is and costs, what happens after paying, that the free daily answers do not pay for scans, and what a failed paid scan costs', copy.FAQ.some((f) => /scan/i.test(f.q) && f.a.includes(`${SCAN_ANSWER_PRICE} answers`)) && copy.FAQ.some((f) => /after (I|you) pay/i.test(f.q)) && /do not pay for scans/.test(all) && /answers (come|go) back/.test(all))
    check(`faq: the free daily answers are stated as they are (${TASTE.wallet} for a wallet with history, ${TASTE.freshWallet} for a new one)`, new RegExp(`\\b${TASTE.wallet} a day`).test(all) && new RegExp(`\\b${TASTE.freshWallet}\\b`).test(all))
  }
  const highlights = LISTED_PLANS.flatMap((p) => [p.tagline, ...p.highlights]).join('\n')
  check('plans: no highlight or tagline breaks a copy rule', broken(highlights).length === 0, `${broken(highlights).join(', ')}`)
  check(
    'plans: Plus says its answers and its scans from the constants, and promises nothing the code does not do',
    PLAN_BY_ID.plus.highlights.some((h) => h.includes(`${PLAN_BY_ID.plus.credits.toLocaleString('en-US')} `)) && PLAN_BY_ID.plus.highlights.some((h) => h.includes(`${plusScans} `) && /scan/.test(h)) && !/early access/i.test(highlights) && !/\b600\b/.test(code('lib/plans.ts').split('highlights: [')[2] ?? '600'),
  )
  check(
    'plans: Free states the daily answers as a ceiling and the scan allowance from the constants; only swaps are said to earn',
    PLAN_BY_ID.free.highlights.some((h) => h.includes(`Up to ${TASTE.wallet} `)) && PLAN_BY_ID.free.highlights.some((h) => h.includes(`${FREE_SCANS_PER_DAY} Called it scan`) && h.includes(`${SCAN_ANSWER_PRICE} answers`)) && !/Every trade you sign earns/.test(highlights),
    PLAN_BY_ID.free.highlights.join(' | '),
  )
  check('plans: the yearly price is still under twelve months of the monthly', planChargeUsd(PLAN_BY_ID.plus, 'year') < PLAN_BY_ID.plus.priceUsd * 12)
  const shown = ['app/pricing/page.tsx', 'components/PricingPlans.tsx', 'app/pricing/opengraph-image.tsx', 'app/pricing/offer.tsx', 'app/dashboard/plan/page.tsx'].map((f) => [f, brokenInCode(code(f))] as const).filter(([, b]) => b.length)
  check('rules: no pricing surface file carries a broken rule in what it shows', shown.length === 0, shown.map(([f, b]) => `${f}: ${b.join(', ')}`).join(' | '))
  const billing = ['app/api/billing/checkout/route.ts', 'app/api/billing/portal/route.ts'].map((f) => [f, brokenInCode(code(f))] as const).filter(([, b]) => b.length)
  check('rules: what checkout and the billing page say to a buyer (errors, the line item on Stripe’s page) carries no em dash', billing.length === 0, billing.map(([f, b]) => `${f}: ${b.join(', ')}`).join(' | '))
}

// ── 3. Source: the contract is wired where it must be ──────────────────────
function sourcePins(): void {
  console.log('— source')
  const route = code('app/api/billing/checkout/route.ts')
  check(
    'checkout route: `back` is read from the body, validated on the SERVER by the one helper, and both Stripe URLs come from it',
    /checkoutReturn\(body\.back, 'pack', '\/dashboard\/plan\?pack=1'\)/.test(route) && /checkoutReturn\(body\.back, plan\.id, '\/dashboard\/plan\?upgraded=1'\)/.test(route) &&
      (route.match(/success_url: `\$\{origin\}\$\{[a-zA-Z.]+\.success\}`/g) ?? []).length === 2 && (route.match(/cancel_url: `\$\{origin\}\$\{[a-zA-Z.]+\.cancel\}`/g) ?? []).length === 2,
  )
  check('checkout route: the raw `back` goes nowhere else (not metadata, not a log, not the answer)', (route.match(/body\.back/g) ?? []).length === 2 && !/metadata:[^\n]*back/.test(route))
  check(
    'checkout route: a cross-site request is refused before anything is read (JSON from our own page only), and the billing page door checks the origin too',
    /if \(!sameOriginJson\(req\.headers\)\) return NextResponse\.json\(CROSS_SITE_REFUSAL, \{ status: 403 \}\)/.test(route) && route.indexOf('sameOriginJson(req.headers)') < route.indexOf('req.json()') &&
      /if \(!sameOrigin\(req\.headers\)\) return NextResponse\.json\(CROSS_SITE_REFUSAL, \{ status: 403 \}\)/.test(code('app/api/billing/portal/route.ts')),
  )
  check('checkout route: a wallet already on a plan is not sold it a second time (409, with the billing page as the door)', /if \(alreadyOnPlan\(existing, plan\.id\)\)/.test(route) && /status: 409/.test(route) && route.indexOf('alreadyOnPlan(existing, plan.id)') < route.indexOf('stripe.checkout.sessions.create'))
  {
    const on = (billingLib as unknown as { alreadyOnPlan?: (row: unknown, plan: string) => boolean }).alreadyOnPlan
    check(
      'already on a plan: a live, trialing or past-due row for the same plan is; a cancelled one, another plan, the free tier and no row are not',
      !!on && on({ plan: 'plus', status: 'active' }, 'plus') && on({ plan: 'plus', status: 'trialing' }, 'plus') && on({ plan: 'plus', status: 'past_due' }, 'plus') &&
        !on({ plan: 'plus', status: 'canceled' }, 'plus') && !on({ plan: 'plus', status: 'incomplete_expired' }, 'plus') && !on({ plan: 'growth', status: 'active' }, 'plus') && !on({ plan: 'free', status: 'active' }, 'plus') && !on({ plan: 'free', status: 'active' }, 'free') && !on(null, 'plus'),
    )
  }
  check('checkout route: still a session-only door, and the amounts still come from lib/plans', /getSessionAddress\(\)/.test(route) && /unit_amount: ANSWER_PACK\.priceUsd \* 100/.test(route) && /unit_amount: planChargeUsd\(plan, interval\) \* 100/.test(route))
  const hook = code('app/pricing/checkout.tsx')
  check(
    'buy buttons: one hook sends the way back with the purchase, and the sign-in door (401, or the signed-out button) returns to the same purchase and the same way back',
    /JSON\.stringify\(\{ \.\.\.\(p\.kind === 'pack' \? \{ pack: true \} : \{ plan: p\.plan, interval: p\.interval \}\), \.\.\.\(back \? \{ back \} : \{\}\) \}\)/.test(hook) &&
      /connectAndSignIn\(resumeHref\(p, back\)\)/.test(hook) && /redirectTo=\{resumeHref\(p, back\)\}/.test(hook),
  )
  check(
    'buy buttons: a purchase resumes only when THIS browser pressed a buy button (a mark in sessionStorage, set on the press, read once); an address somebody else wrote opens no checkout',
    /sessionStorage\.setItem\(PRESSED_KEY, markOf\(p\)\)/.test(hook) && /onClickCapture=\{\(\) => markPressed\(p\)\}/.test(hook) && /if \(pressed !== markOf\(purchase\)\) return/.test(hook) &&
      hook.indexOf('sessionStorage.removeItem(PRESSED_KEY)') > -1 && hook.indexOf('sessionStorage.removeItem(PRESSED_KEY)') < hook.indexOf('void checkout(purchase)') && hook.indexOf('if (pressed !== markOf(purchase)) return') < hook.indexOf('void checkout(purchase)'),
  )
  check('buy buttons: the resume strips the purchase from the address without a router navigation, and keeps the way back', /window\.history\.replaceState\(null, '', pricingHref\(back\)\)/.test(hook) && !/router\.replace\(/.test(hook))
  check('buy buttons: the way back is the server’s validated value, never read from the address at render', /export function useCheckout\(back: string \| null/.test(hook) && !/useSearchParams|get\(PRICING_BACK_PARAM\)|get\('back'\)/.test(hook) && !/useSearchParams|window\.location/.test(code('app/pricing/offer.tsx') + code('components/PricingPlans.tsx')))
  const page = code('app/pricing/page.tsx')
  check('page: reads `back` on the server through safeBackPath and hands the validated value down', /safeBackPath\(/.test(page) && /backPlace\(/.test(page) && /<PricingPlans back=\{back\}/.test(page))
  const plans = code('components/PricingPlans.tsx')
  check('cards: the Start free door is unchanged (front-door pin) and the cards buy through the same hook', /router\.push\(MARKETS_HREF\) : connectAndSignIn\(MARKETS_HREF\)/.test(plans) && /useCheckout\(/.test(plans))
  const dash = code('app/dashboard/plan/page.tsx')
  check(
    'after paying with no way back: Plan & usage says what was bought and that it can take a moment, read after mount (never from the address at render), and takes the key out of the address',
    /afterPayCopy\(/.test(dash) && /useEffect\(/.test(dash) && /window\.history\.replaceState\(null, '', '\/dashboard\/plan'/.test(dash) && !/useSearchParams/.test(dash) && /role="status"/.test(dash),
  )
  const css = src('app/pricing/pricing-sleek.css')
  check('look: the new blocks use flat fills and hard edges (no gradient, no shadow, no glow), and green or red never marks a price', !/gradient\(|box-shadow|text-shadow|--up\b|--down\b|#2AF598|#FF3B47/i.test(css.split('/* ── squad scan-gtm')[1] ?? 'gradient('))
}

/** "1 scan", "2 scans": the page's own plural (app/pricing/copy). At 400 answers a scan, Plus's month holds one. */
function scansWords(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'scan' : 'scans'}`
}

// ── 4. Served: what a visitor's browser is sent ────────────────────────────
async function servedPins(BASE: string): Promise<void> {
  console.log(`— served (${BASE})`)
  const H = { 'x-yf-internal-run': '1' }
  const flat = (s: string) => s.replace(/<!--.*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ')
  const get = async (path: string) => {
    const r = await fetch(`${BASE}${path}`, { headers: H })
    const raw = await r.text()
    // Next writes the request's own address into its router data (a script). What a visitor can see or press is the markup.
    const html = raw.replace(/<script[\s\S]*?<\/script>/g, '')
    // `own`: the pricing section's words, without the site's nav, ask bar and footer (other lanes' copy).
    return { status: r.status, html, text: flat(raw), own: flat((html.match(/<section class="pricing">[\s\S]*?<\/section>/) ?? [''])[0]) }
  }
  const packScans = Math.floor(ANSWER_PACK.answers / SCAN_ANSWER_PRICE)
  const plusScans = Math.floor(PLAN_BY_ID.plus.credits / SCAN_ANSWER_PRICE)
  const plain = await get('/pricing')
  check(
    'served /pricing: says what is free, what a scan costs, what an answer is, what the pack and Plus buy in scans, and how to pay, before the plan cards',
    plain.status === 200 && (() => {
      const top = plain.text.slice(0, plain.text.indexOf('Start free'))
      return top.includes(`${FREE_SCANS_PER_DAY} new scan a day`) && top.includes(`${SCAN_ANSWER_PRICE} answers`) && /An answer is/.test(top) && top.includes(scansWords(packScans)) && top.includes(scansWords(plusScans)) && /card/.test(top) && /Stripe/.test(top) && /already scanned/.test(top)
    })(),
  )
  check('served /pricing: with no way back there is no scan offer and no "go back" line', !/data-pricing-offer/.test(plain.html) && !/data-pricing-back/.test(plain.html))
  check('served /pricing: the harness’s own words still stand', plain.text.includes('Looking is free.') && plain.text.includes('Unlimited watchlists') && plain.text.includes('Bring your own API key') && plain.text.includes('1,000 answers') && />Plus</.test(plain.html) && /creator kickbacks/i.test(plain.text) && plain.html.includes('>10<') && plain.html.includes('>100<'))
  check('served /pricing: nothing a visitor reads in the pricing section breaks a copy rule', plain.own.length > 2000 && broken(plain.own).length === 0, broken(plain.own).join(', '))

  const back = await get(`/pricing?back=${encodeURIComponent('/x/pantessa_test/BTC')}`)
  const offerAt = back.html.indexOf('data-pricing-offer')
  check(
    'served /pricing?back=<record>: the scan offer comes FIRST, names the handle and market, and says where checkout returns',
    back.status === 200 && offerAt > 0 && offerAt < back.html.indexOf('pricing__h1') && back.text.includes('@pantessa_test on BTC') && back.text.includes(`costs ${SCAN_ANSWER_PRICE} answers`) && /After checkout you go back to @pantessa_test on BTC/.test(back.text) && back.text.includes(scansWords(packScans)) && back.text.includes(scansWords(plusScans)),
  )
  check('served /pricing?back=<record>: a plain link goes back without paying', /<a[^>]+href="\/x\/pantessa_test\/BTC"[^>]*data-pricing-back/.test(back.html) || /<a[^>]+data-pricing-back[^>]*href="\/x\/pantessa_test\/BTC"/.test(back.html))
  const chart = await get(`/pricing?back=${encodeURIComponent('/t/NVDA?x=pantessa_test')}`)
  check('served /pricing?back=<chart>: the same offer, for the chart’s handle and market', /data-pricing-offer/.test(chart.html) && chart.text.includes('@pantessa_test on NVDA'))
  const limitsChart = await get(pr.pricingHref('/t/NVDA?x=somebody&side=bear&call=1234567890123456789'))
  check(
    'served /pricing from lane limits\' chart door (side= and call= on it): the offer names the handle and market, and the way back keeps both keys',
    /data-pricing-offer/.test(limitsChart.html) && limitsChart.text.includes('@somebody on NVDA') && limitsChart.html.includes('href="/t/NVDA?x=somebody&amp;side=bear&amp;call=1234567890123456789"'),
  )
  const other = await get(`/pricing?back=${encodeURIComponent('/chat/abc')}`)
  check('served /pricing?back=<another page>: no scan offer, one line that says checkout returns to where you were', !/data-pricing-offer/.test(other.html) && /After checkout you go back to where you were/.test(other.text) && /href="\/chat\/abc"/.test(other.html))
  for (const [why, raw] of [['another site', '//evil.example/x'], ['a scheme', 'https://evil.example'], ['an API route', '/api/auth/signout'], ['a climb', '/x/../api/auth/signout'], ['markup', '/x/"><img src=x onerror=1>']] as const) {
    const r = await get(`/pricing?back=${encodeURIComponent(raw)}`)
    check(`served /pricing?back=<${why}>: ignored, never echoed, the page is the plain one`, r.status === 200 && !r.html.includes('evil.example') && !r.html.includes('onerror=1') && !/data-pricing-(offer|back)/.test(r.html) && !/auth\/signout/.test(r.html))
  }
  const twice = await get(`/pricing?back=${encodeURIComponent('/x/pantessa_test/BTC')}&back=${encodeURIComponent('//evil.example')}`)
  check('served /pricing?back=…&back=…: a doubled key is not trusted', twice.status === 200 && !twice.html.includes('evil.example'))
  const noAuth = await fetch(`${BASE}/api/billing/checkout`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ pack: true, back: '/x/pantessa_test/BTC' }) })
  check('served checkout: still 401 with no session, with or without a way back', noAuth.status === 401)
}

// ── 5. The paid walk, Stripe TEST mode only ────────────────────────────────
async function paidWalk(BASE: string): Promise<void> {
  console.log('— the paid walk (Stripe TEST mode)')
  const key = process.env.STRIPE_SECRET_KEY ?? ''
  if (!key.startsWith('sk_test')) {
    check('paid walk: STRIPE_SECRET_KEY begins sk_test (anything else and the walk does not start)', false, 'refused: not a test key')
    return
  }
  const secret = process.env.SESSION_SECRET
  if (!secret) {
    check('paid walk: SESSION_SECRET is in the environment (run with --env-file=.env.local)', false)
    return
  }
  const { default: Stripe } = await import('stripe')
  const { SignJWT } = await import('jose')
  const { generatePrivateKey, privateKeyToAccount } = await import('viem/accounts')
  const stripe = new Stripe(key)
  const wallet = privateKeyToAccount(generatePrivateKey()).address.toLowerCase()
  const jwt = await new SignJWT({ address: wallet }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(secret))
  const H = { 'x-yf-internal-run': '1', 'content-type': 'application/json', cookie: `yf_session=${jwt}`, origin: BASE }
  const start = async (body: Record<string, unknown>) => {
    const r = await fetch(`${BASE}/api/billing/checkout`, { method: 'POST', headers: H, body: JSON.stringify(body) })
    const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string; detail?: string }
    const id = j.url?.match(/\/(cs_test_[A-Za-z0-9]+)/)?.[1]
    return { status: r.status, url: j.url, id, session: id ? await stripe.checkout.sessions.retrieve(id, { expand: ['line_items'] }) : null, error: j.error }
  }
  const back = '/x/pantessa_test/BTC'
  const pack = await start({ pack: true, back })
  check('paid walk, pack: the local server opens a Stripe TEST checkout (a cs_test_ session on checkout.stripe.com)', pack.status === 200 && !!pack.id && /^https:\/\/checkout\.stripe\.com\//.test(pack.url ?? ''), `${pack.status} ${pack.error ?? ''}`)
  const s = pack.session
  check(
    `paid walk, pack: read back from Stripe: one payment of $${ANSWER_PACK.priceUsd}.00, not live, for this wallet, ${ANSWER_PACK.answers} answers in its metadata`,
    !!s && s.livemode === false && s.mode === 'payment' && s.amount_total === ANSWER_PACK.priceUsd * 100 && s.currency === 'usd' && s.payment_status === 'unpaid' && s.client_reference_id === wallet && s.metadata?.ownerAddress === wallet && s.metadata?.pack === String(ANSWER_PACK.answers) && s.line_items?.data.length === 1 && s.line_items.data[0].quantity === 1,
    s ? JSON.stringify({ live: s.livemode, mode: s.mode, total: s.amount_total, meta: s.metadata }) : 'no session',
  )
  check('paid walk, pack: success returns to the scan with ?paid=pack, cancel returns to pricing with the way back', s?.success_url === `${BASE}/x/pantessa_test/BTC?paid=pack` && s?.cancel_url === `${BASE}/pricing?back=%2Fx%2Fpantessa_test%2FBTC`, `${s?.success_url} | ${s?.cancel_url}`)
  check('paid walk, pack: the line a buyer reads on Stripe’s page carries no em dash', !!s && !/—/.test(s.line_items?.data[0]?.description ?? '—'), s?.line_items?.data[0]?.description ?? '')

  const plus = await start({ plan: 'plus', interval: 'month', back: '/t/NVDA?x=pantessa_test' })
  const p = plus.session
  check(
    `paid walk, Plus: a TEST subscription checkout of $${PLAN_BY_ID.plus.priceUsd}.00 a month, back to the chart with ?paid=plus, cancel to pricing with the way back`,
    !!p && p.livemode === false && p.mode === 'subscription' && p.amount_total === PLAN_BY_ID.plus.priceUsd * 100 && p.metadata?.plan === 'plus' && p.success_url === `${BASE}/t/NVDA?x=pantessa_test&paid=plus` && p.cancel_url === `${BASE}/pricing?back=%2Ft%2FNVDA%3Fx%3Dpantessa_test`,
    p ? `${p.mode} ${p.amount_total} ${p.success_url} | ${p.cancel_url}` : `${plus.status} ${plus.error ?? ''}`,
  )
  const year = await start({ plan: 'plus', interval: 'year' })
  check(`paid walk, Plus yearly with no way back: $${planChargeUsd(PLAN_BY_ID.plus, 'year')}.00, and it lands where it always did`, !!year.session && year.session.amount_total === planChargeUsd(PLAN_BY_ID.plus, 'year') * 100 && year.session.success_url === `${BASE}/dashboard/plan?upgraded=1` && year.session.cancel_url === `${BASE}/pricing`, `${year.session?.amount_total} ${year.session?.success_url}`)
  for (const [why, raw] of [['another site', '//evil.example/x'], ['a scheme', 'https://evil.example'], ['an API route', '/api/auth/signout'], ['a climb', '/x/../api/auth/signout'], ['not a string', { a: 1 }]] as const) {
    const h = await start({ pack: true, back: raw })
    check(`paid walk: a hostile way back (${why}) is ignored by the server: Stripe is told the dashboard and plain pricing`, !!h.session && h.session.success_url === `${BASE}/dashboard/plan?pack=1` && h.session.cancel_url === `${BASE}/pricing`, `${h.status} ${h.session?.success_url} | ${h.session?.cancel_url}`)
    if (h.id) await stripe.checkout.sessions.expire(h.id).catch(() => {})
  }
  const crossSite = await fetch(`${BASE}/api/billing/checkout`, { method: 'POST', headers: { ...H, origin: 'https://evil.example' }, body: JSON.stringify({ pack: true }) })
  const formPost = await fetch(`${BASE}/api/billing/checkout`, { method: 'POST', headers: { ...H, 'content-type': 'text/plain' }, body: JSON.stringify({ pack: true }) })
  check('paid walk: a signed-in request from another site, or one that is not JSON, opens no checkout (403)', crossSite.status === 403 && formPost.status === 403, `${crossSite.status} ${formPost.status}`)
  // Leave nothing open: expire every session this walk made.
  for (const made of [pack, plus, year]) if (made.id) await stripe.checkout.sessions.expire(made.id).catch(() => {})

  if (process.env.GRANT !== '1') return
  // THE GRANT, by the webhook's own door. The event is signed with the secret the
  // server holds (Stripe's own test-header helper), so the route's check passes
  // because the signature is right, not because the check was loosened.
  const whsec = process.env.STRIPE_WEBHOOK_SECRET ?? ''
  if (!whsec || !process.env.DATABASE_URL || !/ep-tiny-butterfly/.test(process.env.DATABASE_URL)) {
    check('grant: STRIPE_WEBHOOK_SECRET is set and DATABASE_URL is the TEST database', false, 'skipped: wrong environment')
    return
  }
  const { answersLeft } = await import('@/lib/billing')
  const { default: prisma } = await import('@/lib/db')
  const scanHandles: string[] = []
  const sid = `cs_test_pin_${Date.now().toString(36)}`
  const event = (paid: string) => JSON.stringify({ id: `evt_pin_${sid}`, object: 'event', type: 'checkout.session.completed', data: { object: { id: sid, object: 'checkout.session', mode: 'payment', payment_status: paid, client_reference_id: wallet, metadata: { ownerAddress: wallet, pack: String(ANSWER_PACK.answers) } } } })
  const post = async (payload: string, sig: string) => (await fetch(`${BASE}/api/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': sig, 'content-type': 'application/json', 'x-yf-internal-run': '1' }, body: payload })).status
  const sign = (payload: string, withSecret = whsec) => stripe.webhooks.generateTestHeaderString({ payload, secret: withSecret })
  try {
    const before = await answersLeft(wallet)
    const forged = await post(event('paid'), sign(event('paid'), 'whsec_not_the_real_one'))
    const unsigned = await post(event('paid'), 't=1,v1=00')
    check('grant: an event signed with another secret, or with a junk signature, is refused (400) and grants nothing', forged === 400 && unsigned === 400 && (await answersLeft(wallet)).bank === before.bank, `${forged} ${unsigned}`)
    const unpaid = await post(event('unpaid'), sign(event('unpaid')))
    check('grant: a signed event for an UNPAID session grants nothing', unpaid === 200 && (await answersLeft(wallet)).bank === before.bank)
    const first = await post(event('paid'), sign(event('paid')))
    const after = await answersLeft(wallet)
    check(`grant: a signed, paid pack event lands ${ANSWER_PACK.answers} answers in the wallet’s bank`, first === 200 && after.bank === before.bank + ANSWER_PACK.answers, `${first} bank ${before.bank} -> ${after.bank}`)
    const replay = await post(event('paid'), sign(event('paid')))
    check('grant: the same event delivered again grants nothing more', replay === 200 && (await answersLeft(wallet)).bank === after.bank)
    check(`grant: that bank covers ${Math.floor(ANSWER_PACK.answers / SCAN_ANSWER_PRICE)} scans at ${SCAN_ANSWER_PRICE} answers`, Math.floor(after.bank / SCAN_ANSWER_PRICE) === Math.floor(ANSWER_PACK.answers / SCAN_ANSWER_PRICE))
    // THE PAID SCAN (SCAN=1; the server must run in fake mode with XCALLS_FREE_SCANS=1): the bought answers pay for
    // one more scan, only when the request says so, and once. The handles are invented (the fake source answers an
    // empty account for them), and every row is deleted below.
    if (process.env.SCAN === '1') {
      const tag = Date.now().toString(36).slice(-4)
      const [ha, hb] = [`zz_pin_pr_${tag}a`, `zz_pin_pr_${tag}b`]
      scanHandles.push(ha, hb)
      const SH = { 'content-type': 'application/json', cookie: `yf_session=${jwt}`, origin: BASE }
      type ScanAnswer = { status?: string; reason?: string; pay?: { answers: number; have: number }; next?: { label: string; href: string }[]; canScan?: boolean }
      const scan = async (handle: string, pay = false) => {
        const r = await fetch(`${BASE}/api/x/scan`, { method: 'POST', headers: SH, body: JSON.stringify({ handle, sym: 'BTC', ...(pay ? { pay: true } : {}) }) })
        return { http: r.status, body: (await r.json().catch(() => ({}))) as ScanAnswer }
      }
      const look = async (handle: string) => (await (await fetch(`${BASE}/api/x/record?handle=${handle}&sym=BTC`, { headers: SH })).json().catch(() => ({}))) as ScanAnswer
      const settle = async (handle: string) => {
        for (let i = 0; i < 40; i++) {
          if ((await look(handle)).status !== 'scanning') return
          await new Promise((r) => setTimeout(r, 500))
        }
      }
      const spent = async () => -((await prisma.creditLedgerEntry.aggregate({ where: { ownerAddress: wallet, delta: { lt: 0 } }, _sum: { delta: true } }))._sum.delta ?? 0)
      const free = await scan(ha)
      await settle(ha)
      check('paid scan: the day’s free scan runs and spends no answers', free.http < 300 && (await spent()) === 0, `${free.http} ${free.body.status ?? ''} ${free.body.reason ?? ''}`)
      const seen = await look(hb)
      const offer = await scan(hb)
      check(
        `paid scan: the next one is refused with its price (${SCAN_ANSWER_PRICE} answers, and the ${ANSWER_PACK.answers} the pack brought), and nothing is spent by asking`,
        offer.http >= 400 && offer.body.pay?.answers === SCAN_ANSWER_PRICE && offer.body.pay?.have === ANSWER_PACK.answers && seen.pay?.have === ANSWER_PACK.answers && (await spent()) === 0,
        `${offer.http} ${JSON.stringify(offer.body.pay)} look ${JSON.stringify(seen.pay)} ${offer.body.reason ?? ''}`,
      )
      const paid = await scan(hb, true)
      await settle(hb)
      const afterPaid = await spent()
      const rows = await prisma.xScan.findMany({ where: { handle: hb }, select: { status: true, answersCharged: true, paidBy: true, postsRead: true } })
      // RE-PINNED (squad scan-gtm round 2, after lane reliability merged): a paid scan that READ NOTHING gives its
      // answers back (lib/called-it/store refundScan: the debit row goes, the scan row keeps paidBy and reads 0 charged, so it is never counted as a free scan).
      // The fake source serves posts only for the fixture handle, so this invented handle reads none and lands on
      // that branch. Either way it is ONE row, and never more than one price; a scan that read posts stays charged.
      const kept = rows.length === 1 && rows[0].paidBy === wallet && afterPaid === SCAN_ANSWER_PRICE && rows[0].answersCharged === SCAN_ANSWER_PRICE
      const givenBack = rows.length === 1 && rows[0].postsRead === 0 && rows[0].paidBy === wallet && rows[0].answersCharged === 0 && afterPaid === 0
      check(`paid scan: with the visitor’s say-so it runs on ONE scan row and costs ${SCAN_ANSWER_PRICE} answers at most once, given back when it read no posts (measured: ${afterPaid} spent, ${rows[0]?.postsRead ?? '?'} posts read)`, paid.http < 300 && (kept || givenBack), `${paid.http} ${paid.body.status ?? ''} ${paid.body.reason ?? ''} spent ${afterPaid} rows ${JSON.stringify(rows)}`)
      const again = await scan(hb, true)
      await settle(hb)
      const afterAgain = await spent()
      check('paid scan: asking again for the record just scanned charges nothing more', afterAgain === afterPaid && (await prisma.xScan.count({ where: { handle: hb, answersCharged: { gt: 0 } } })) <= 1, `${again.http} ${again.body.status ?? ''} spent ${afterAgain}`)
      check(`paid scan: the balance reads ${ANSWER_PACK.answers} less what was spent`, (await answersLeft(wallet)).bank === ANSWER_PACK.answers - afterAgain, String((await answersLeft(wallet)).bank))
    }
    // A wallet already on Plus is not sold Plus again; a pack is still for sale to it.
    await prisma.subscription.create({ data: { ownerAddress: wallet, plan: 'plus', status: 'active' } })
    const again = await fetch(`${BASE}/api/billing/checkout`, { method: 'POST', headers: H, body: JSON.stringify({ plan: 'plus', interval: 'year' }) })
    const againBody = (await again.json().catch(() => ({}))) as { url?: string; error?: string }
    const packToo = await start({ pack: true })
    check('already on Plus: a second Plus checkout is refused (409) in plain words and opens no Stripe page; a pack still opens', again.status === 409 && !againBody.url && /already on Plus/.test(againBody.error ?? '') && packToo.status === 200 && !!packToo.id, `${again.status} ${againBody.error ?? ''} | pack ${packToo.status}`)
    if (packToo.id) await stripe.checkout.sessions.expire(packToo.id).catch(() => {})
  } finally {
    if (scanHandles.length) {
      await prisma.xScan.deleteMany({ where: { handle: { in: scanHandles } } }).catch(() => {})
      await prisma.xHandle.deleteMany({ where: { handle: { in: scanHandles } } }).catch(() => {})
    }
    await prisma.subscription.deleteMany({ where: { ownerAddress: wallet } }).catch(() => {})
    await prisma.creditLedgerEntry.deleteMany({ where: { ownerAddress: wallet } }).catch(() => {})
    await prisma.$disconnect().catch(() => {})
  }
}

async function main(): Promise<void> {
  backPins()
  await copyPins()
  sourcePins()
  const BASE = process.env.BASE?.replace(/\/$/, '')
  if (BASE) await servedPins(BASE)
  if (BASE && process.env.PAID_WALK === '1') await paidWalk(BASE)
  console.log(`\n${passed} ok, ${failed} red`)
  process.exit(failed ? 1 : 0)
}
void main()
