// What a BUYER of a Pantessa Checkout store reads, pinned (squad buyer-pay, 2026-12-21).
//
//   pure (always):  an order's `description` is plain text, capped, refused when not a string, drawn as text and never
//                   as HTML, and never in the webhook body; describeOrder writes words only, only where there are none;
//                   the public order read gives exactly the fields listed here and never the metadata, the reference,
//                   the payer, the payout address or the transaction; the pay link page's ways to pay follow the
//                   server's stocks switch and the store's own choice; the link's preview (title, card) reads only the
//                   link's public view and the page stays out of search; the open route answers with the same codes
//                   and checks it had before this squad (words and the description call added); every webhook check
//                   the docs print verifies a real delivery from lib/checkout/webhook and refuses a bad one; no price,
//                   no fee, no other payment company's name, no "instant", no subscription in the buyer's or the
//                   developer's pages.
//   served (BASE):  against a local `next start` and the TEST database, with one throwaway store stamped internal and
//                   removed at the end: the order route refuses a description that is not plain short text, cleans
//                   markup out, the public read returns the listed fields and nothing secret, and the pay page draws
//                   the description as text.
//
//   npm run pins:checkout-buyer                         the pure half
//   BASE=http://localhost:<port> npm run pins:checkout-buyer   both halves (the server needs CHECKOUT_LOCAL_URLS=1 only
//                                                       for nothing here; any served build of this branch will do)
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { ORDER_DESCRIPTION_MAX, descriptionFrom, descriptionOf, orderDescription } from '../lib/checkout/description'
import { buyerOrder } from '../lib/checkout/buyer-view'
import { paidEvent, type OrderRow } from '../lib/checkout/spec'
import { buildDelivery } from '../lib/checkout/webhook'
import { linkFacts, linkPreview } from '../lib/checkout/link-open'
import { waysFor } from '../components/checkout/link/words'
import { SNIPPET_EXPRESS, SNIPPET_VERIFY } from '../app/checkout/snippets'

type Check = (name: string, ok: boolean, extra?: unknown) => void
const src = (p: string) => readFileSync(p, 'utf8')
const walk = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? walk(path.join(dir, f)) : [path.join(dir, f)])) : []
const between = (s: string, a: string, b: string) => {
  const i = s.indexOf(a)
  const j = s.indexOf(b, i + a.length)
  return i < 0 ? '' : s.slice(i, j < 0 ? undefined : j)
}

const SECRET_REF = 'ref-qa-secret-77'
const SECRET_META = 'meta-qa-secret-88'
const PAYOUT = '0x1111111111111111111111111111111111111111'
const PAYER = '0x2222222222222222222222222222222222222222'
const TX = `0x${'ab'.repeat(32)}`
const row = (over: Partial<OrderRow> & { description?: string | null } = {}): OrderRow & { description?: string | null } => ({
  id: 'co_qaqaqaqaqaqaqaqaqaqaqaqa',
  merchantId: 'cm_qa',
  payoutAddress: PAYOUT,
  network: 'eip155:8453',
  asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
  amountAtomic: '123450000',
  displayCurrency: 'USD',
  displayAmount: '123.45',
  fxRate: null,
  reference: SECRET_REF,
  metadata: { k: SECRET_META },
  successUrl: 'https://shop.example/thanks',
  cancelUrl: 'https://shop.example/cart',
  status: 'open',
  expiresAt: new Date(Date.now() + 600_000),
  payer: null,
  payKey: null,
  validBefore: null,
  txHash: null,
  paidAt: null,
  settlingAt: null,
  checkedAt: null,
  note: null,
  webhookAttempts: 0,
  webhookLastAt: null,
  webhookDeliveredAt: null,
  isInternal: true,
  createdAt: new Date(),
  description: 'Stay 12 to 15 March',
  ...over,
})

// The public read (GET /api/checkout/orders/:id/public, lib/checkout/buyer-view buyerOrder) gives these and no other.
export const PUBLIC_ORDER_FIELDS = ['amountUsdc', 'chain', 'chainId', 'converted', 'description', 'displayAmount', 'displayCurrency', 'expiresAt', 'id', 'merchant', 'paidAt', 'paused', 'restartUrl', 'returnUrl', 'status', 'stocks'] as const
// A paid order adds what the store received, in words (symbol, amount, chain).
export const PUBLIC_ORDER_PAID_EXTRA = ['received'] as const

export function checkoutBuyerPins(check: Check) {
  // ── The description: plain text, capped, refused when not a string ──
  check('buyer: the cap is 160 characters, and the docs, install.md and the docs pin read it from lib/checkout/description', ORDER_DESCRIPTION_MAX === 160 && /\{ORDER_DESCRIPTION_MAX\}/.test(src('app/docs/checkout/page.tsx')) && /\$\{ORDER_DESCRIPTION_MAX\}/.test(src('app/checkout/install-doc.ts')))
  const notStrings: unknown[] = [42, true, {}, ['a'], { toString: () => 'x' }]
  check('buyer: a description that is not a string is refused with the plain-text sentence', notStrings.every((v) => { const d = descriptionOf(v); return !d.ok && /plain text of at most 160 characters/.test(d.reason) }))
  check('buyer: absent, null or blank is no description (not an error)', [undefined, null, '', '   '].every((v) => { const d = descriptionOf(v); return d.ok && d.value === null }))
  const at160 = 'a'.repeat(160)
  const d160 = descriptionOf(at160)
  const d161 = descriptionOf('a'.repeat(161))
  const dHuge = descriptionOf('a'.repeat(5000))
  check('buyer: 160 characters pass, 161 and a huge body are refused', d160.ok && d160.value === at160 && !d161.ok && !dHuge.ok, { d161, dHuge })
  const html = descriptionOf('<b>Stay</b> <img src=x onerror=alert(1)> 12‮ to 15 <script>x</script>\nMarch')
  check('buyer: markup, control and direction characters are taken out; what is kept is one line with no < or >', html.ok && !!html.value && !/[<>\n\r‮]/.test(html.value) && /Stay/.test(html.value) && /March/.test(html.value), html)
  const from = descriptionFrom('x'.repeat(300))
  check('buyer: words from somewhere longer (a link title, a quote) are cut to the cap, never refused', !!from && from.length === ORDER_DESCRIPTION_MAX && from.endsWith('...') && descriptionFrom(7) === null && descriptionFrom('<i></i>') === null, from?.length)
  check('buyer: an order row\'s description reads only a non-blank string', orderDescription({ description: 'x' }) === 'x' && orderDescription({ description: '  ' }) === null && orderDescription({ description: 3 }) === null && orderDescription({}) === null)
  const pay = src('lib/checkout/pay.ts')
  const create = between(pay, 'export async function createOrder', '// ── Paying an order')
  check('buyer: createOrder refuses a bad description before anything is written, and stores only the cleaned value', /const described = descriptionOf\(body\.description\)/.test(create) && /if \(!described\.ok\) return bad\(described\.reason\)/.test(create) && /description: described\.value/.test(create) && create.indexOf('descriptionOf(body.description)') < create.indexOf('.create('), create.slice(create.indexOf('descriptionOf') - 40, create.indexOf('descriptionOf') + 160))

  // ── Drawn as text, never as HTML ──
  const buyerFiles = [...walk('components/checkout'), ...walk('app/pay')].filter((f) => /\.(tsx?|css)$/.test(f))
  const innerHtml = buyerFiles.filter((f) => /dangerouslySetInnerHTML|innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/.test(src(f)))
  check('buyer: nothing under components/checkout or app/pay sets HTML from a string (the description is drawn as text)', buyerFiles.length > 10 && innerHtml.length === 0, innerHtml)
  const payOrder = src('components/checkout/PayOrder.tsx')
  check('buyer: the pay page draws the description as a JSX text child (the "what for" line and the receipt row)', /const whatFor = order\.description \?\? what \?\? null/.test(payOrder) && /<p className="cko__what" data-cko-what>\{whatFor\}<\/p>/.test(payOrder) && /<dd>\{whatFor\}<\/dd>/.test(payOrder))
  const titleFile = src('app/pay/[id]/page.tsx')
  const meta = between(titleFile, 'export async function generateMetadata', 'export default')
  check('buyer: the pay page\'s title names the store and never the order\'s description; the page stays noindex and no-referrer', /title: merchant \? `Pay \$\{merchant\.name\} · Pantessa`/.test(meta) && !/order\.description|whatFor/.test(meta) && /robots: \{ index: false, follow: false \}/.test(meta) && /referrer: 'no-referrer'/.test(meta) && !/USDC on Base, straight|One signature, no gas/.test(meta))

  // ── Never in the webhook body ──
  const ev = JSON.stringify(paidEvent(row({ status: 'paid', paidAt: new Date(), payer: PAYER, txHash: TX, description: 'QA-DESC-NEVER-IN-WEBHOOK' })))
  check('buyer: the webhook body (paidEvent) never carries the description, and spec and webhook do not name it', !ev.includes('QA-DESC-NEVER-IN-WEBHOOK') && !/description/.test(ev) && !/description/.test(src('lib/checkout/webhook.ts')) && !/\bdescription\b/.test(between(src('lib/checkout/spec.ts'), 'export function paidEvent', '\n}\n')))
  const docs = src('app/docs/checkout/page.tsx')
  const install = src('app/checkout/install-doc.ts')
  check('buyer: the docs and install.md list description on the order and its 201 answer, never on the webhook body', /<code>description<\/code>/.test(between(docs, '<h2 id="make-an-order">', '<h3>Read an order</h3>')) && /"description": "Order 1042"/.test(between(docs, 'const ORDER_ANSWER', '`\n')) && /livemode, description \}/.test(install) && !/description/.test(between(install, 'The body: ', '\n\n')))

  // ── describeOrder: words only, only where there are none ──
  const descSrc = src('lib/checkout/description.ts')
  const describe = between(descSrc, 'export async function describeOrder', '\n}\n')
  check('buyer: describeOrder cleans first, writes only the description column, only where it is null, and never throws', /const value = descriptionFrom\(text\)/.test(describe) && /if \(!value \|\| !\/\^co_\[a-z0-9\]\{24\}\$\/\.test\(orderId\)\) return false/.test(describe) && /prisma\.checkoutOrder\.updateMany\(\{ where: \{ id: orderId, description: null \}, data: \{ description: value \} \}\)/.test(describe) && (describe.match(/prisma\./g) ?? []).length === 1 && /try \{[\s\S]*\} catch \{\s*return false\s*\}/.test(describe), describe.slice(0, 300))

  // ── The public read: exactly these fields ──
  const open = buyerOrder(row(), { name: 'Casa QA', paused: false }, null)
  const paid = buyerOrder(row({ status: 'paid', paidAt: new Date(), payer: PAYER, txHash: TX, received: [{ symbol: 'USDC', amount: '123.45', chain: 'Base', txHash: TX }] }), { name: 'Casa QA' }, null)
  check('buyer: the public read of an open order has exactly the listed fields', Object.keys(open).sort().join() === [...PUBLIC_ORDER_FIELDS].sort().join(), Object.keys(open).sort().join())
  check('buyer: the public read of a paid order adds only `received`, each entry only symbol, amount and chain', Object.keys(paid).sort().join() === [...PUBLIC_ORDER_FIELDS, ...PUBLIC_ORDER_PAID_EXTRA].sort().join() && (paid as { received: object[] }).received.every((r) => Object.keys(r).sort().join() === 'amount,chain,symbol'), Object.keys(paid).sort().join())
  const leak = [SECRET_REF, SECRET_META, PAYOUT, PAYER, TX.slice(2), 'payoutAddress', 'metadata', 'reference', 'payer', 'txHash']
  check('buyer: the public read never gives the metadata, the reference, the payer, the payout address or the transaction', [open, paid].every((o) => { const s = JSON.stringify(o); return leak.every((l) => !s.includes(l)) }), leak.filter((l) => JSON.stringify(paid).includes(l)))
  const pubRoute = src('app/api/checkout/orders/[id]/public/route.ts')
  check('buyer: the public route answers only buyerOrder(...), {status:"unknown"} or a rate refusal', (pubRoute.match(/return json\(/g) ?? []).length === 3 && /return json\(buyerOrder\(order, merchant, /.test(pubRoute) && /return json\(\{ status: 'unknown' \}, 404\)/.test(pubRoute) && /return json\(\{ error: 'Too many calls/.test(pubRoute))
  check('buyer: a link order\'s fallback "what for" is the link\'s title, only for the store\'s own link', /link && link\.merchantId === merchant\.id \? link\.title : null/.test(pubRoute) && buyerOrder(row({ description: null }), { name: 'S' }, 'Surf lesson').description === 'Surf lesson' && buyerOrder(row(), { name: 'S' }, 'Surf lesson').description === 'Stay 12 to 15 March')

  // ── The link page's ways to pay follow the switch and the store ──
  const L = { active: true, amount: '40.00', currency: 'USD' }
  const off = linkFacts(L, { paused: false, acceptStocks: true }, {})
  const onSell = linkFacts(L, { paused: false, acceptStocks: false }, { CHECKOUT_STOCK_SOURCES: '1' })
  const onSend = linkFacts(L, { paused: false, acceptStocks: true }, { CHECKOUT_STOCK_SOURCES: '1' })
  check('buyer: link facts: stocks only with the server switch, shares only with the switch AND the store\'s opt-in', !off.stocks && !off.shares && onSell.stocks && !onSell.shares && onSend.stocks && onSend.shares)
  const w = (s: boolean, sh: boolean) => JSON.stringify(waysFor('Casa', s, sh))
  check('buyer: ways to pay: no stock word with the switch off, "Sold for USDC" when on, "Sent as they are" only for a store that takes shares', !/stock|share/i.test(w(false, false)) && !/stock|share/i.test(w(false, true)) && /Sold for USDC/.test(w(true, false)) && !/Sent as they are/.test(w(true, false)) && /Sent as they are: Casa takes shares/.test(w(true, true)))
  const openLinkPage = src('components/checkout/OpenPayLink.tsx')
  check('buyer: the link page draws the ways from the server\'s facts (facts.stocks, facts.shares), with no fixed "Paid in USDC on Base"', /waysFor\([^)]*facts\.stocks[^)]*facts\.shares/.test(openLinkPage) && !/Paid in USDC on Base/.test(openLinkPage) && !/Paid in USDC on Base/.test(src('components/home/front/copy-start.ts')))
  check('buyer: the pay page names stocks only behind the server\'s switch (order.stocks)', /const others = order\.stocks \? 'other coins or stocks it holds' : 'other coins it holds'/.test(payOrder) && !/stocks it holds'/.test(payOrder.replace(/order\.stocks \? 'other coins or stocks it holds'/, '')) && /order\.stocks \? 'USDC or shares' : 'USDC'/.test(payOrder))
  check('buyer: the hand-over keeps one label: the pay page\'s top line is the link page\'s own "Payment request from"', /\{order\.status === 'paid' \? 'Paid to' : LINK_PAGE\.from\}/.test(payOrder) && /\{LINK_PAGE\.from\}/.test(openLinkPage))

  // ── The preview reads only the public view; the page stays out of search ──
  const read = src('app/pay/l/[id]/read.ts')
  check('buyer: the link page\'s one read returns publicLink(...) and linkFacts(...) and nothing else', /return \{ view: publicLink\(link, store\.name, state\), facts: linkFacts\(link, store\) \}/.test(read) && (read.match(/return /g) ?? []).length === 2)
  const og = src('app/pay/l/[id]/opengraph-image.tsx')
  const pageL = src('app/pay/l/[id]/page.tsx')
  const DETAILS = /\.params\b|successUrl|cancelUrl|quoteUrl|payoutAddress|merchantLink|webhookSecret|findLink|findMerchant|prisma/
  check('buyer: the preview image and the page\'s metadata read only readPayLink (the public view), never the details, a return address or the database', /import \{ readPayLink \} from '\.\/read'/.test(og) && !DETAILS.test(og) && !DETAILS.test(pageL), [og, pageL].map((s) => s.match(DETAILS)?.[0] ?? null))
  check('buyer: the pay link page stays noindex, nofollow and no-referrer', /robots: \{ index: false, follow: false \}/.test(pageL) && /referrer: 'no-referrer'/.test(pageL))
  const view = { id: 'pl_x', merchant: 'Casa', title: 'Surf lesson', state: 'open' as const, amount: '35.00', currency: 'USD', once: true }
  const pv = JSON.stringify(linkPreview(view, 'Casa', 'open', null))
  check('buyer: the preview words name the store, what for and the amount, and only those', /Casa/.test(pv) && /Surf lesson/.test(pv) && /35\.00/.test(pv) && linkPreview.length >= 3, pv)

  // ── The open route: codes and checks as on origin/main, words and the description added ──
  const route = src('app/api/checkout/links/[id]/open/route.ts')
  const codes = [...route.matchAll(/\}, (\d{3}|opened\.http)\)/g)].map((m) => m[1]).sort().join()
  check('buyer: the open route answers 503, 404, 429, the link\'s own status, and 200: the same as origin/main', codes === ['503', '404', '429', 'opened.http', '200'].sort().join(), codes)
  check('buyer: the open route keeps every check in order: switch, link and store, the connection meter, openLink with the link\'s own meter', (() => {
    const steps = ['if (!checkoutOn())', 'findLink((await params).id)', 'findMerchant(link.merchantId)', "overPublicRate(connectionKey(clientIpFrom(req.headers)), 'link')", "openLink(link, merchant, () => overPublicRate(null, 'link', link.id))", 'if (!opened.ok)', 'describeOrder(opened.orderId, opened.description ?? link.title)', 'return json({ url: opened.url, reused: opened.reused }, 200)']
    const at = steps.map((s) => route.indexOf(s))
    return at.every((i) => i >= 0) && at.every((i, k) => k === 0 || i > at[k - 1])
  })())
  check('buyer: the open route reads nothing from the request but the path and the connection (no body, no query)', !/req\.(json|text|formData|body|nextUrl)|searchParams/.test(route))

  // ── The docs' webhook checks verify a real delivery ──
  const secret = 'whsec_qa_pins'
  const event = paidEvent(row({ status: 'paid', paidAt: new Date(), payer: PAYER, txHash: TX }))
  const now = Math.floor(Date.now() / 1000)
  const good = buildDelivery(secret, event, now)
  const old = buildDelivery(secret, event, now - 3600)
  const load = (code: string, name: string) => {
    const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
    const mod: { exports: Record<string, unknown> } = { exports: {} }
    new Function('require', 'module', 'exports', `${js}\n;module.exports.__fn = typeof ${name} === 'function' ? ${name} : module.exports.${name}`)(createRequire(path.resolve('package.json')), mod, mod.exports)
    return mod.exports.__fn as (h: string | null | undefined, body: string, secret: string) => boolean
  }
  if (!good.body.includes('checkout.order.paid')) throw new Error('the delivery body changed shape')
  const runs = (fn: (h: string | null | undefined, body: string, secret: string) => boolean) =>
    fn(good.headers['x-pantessa-signature'], good.body, secret) === true &&
    fn(good.headers['x-pantessa-signature'], good.body, 'whsec_other') === false &&
    fn(good.headers['x-pantessa-signature'], good.body.replace('checkout.order.paid', 'checkout.order.PAID'), secret) === false &&
    fn(good.headers['x-pantessa-signature'], `${good.body} `, secret) === false &&
    fn(old.headers['x-pantessa-signature'], old.body, secret) === false &&
    fn(null, good.body, secret) === false &&
    fn('t=1,v1=00', good.body, secret) === false
  let verifyOk = false
  let expressOk = false
  try { verifyOk = runs(load(SNIPPET_VERIFY, 'signedByPantessa')) } catch (e) { console.log('   verify snippet threw', e) }
  const expressFn = between(SNIPPET_EXPRESS, "import { createHmac, timingSafeEqual } from 'node:crypto'", '\n}\n')
  try { expressOk = !!expressFn && runs(load(`${expressFn}\n}\n`, 'signedByPantessa')) } catch (e) { console.log('   express snippet threw', e) }
  check('buyer: the docs\' verify function (SNIPPET_VERIFY, on /checkout, /docs/checkout and install.md) accepts a real delivery and refuses another secret, a changed body, an old one and no header', verifyOk && /\{SNIPPET_VERIFY\}/.test(docs) && /SNIPPET_VERIFY/.test(install) && /SNIPPET_VERIFY/.test(src('app/checkout/page.tsx')))
  check('buyer: the Express snippet\'s own verify function does the same', expressOk)
  check('buyer: the header the docs name is the one lib/checkout/webhook sends', 'x-pantessa-signature' in good.headers && /X-Pantessa-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>\.<raw body>">/.test(SNIPPET_VERIFY))

  // ── No price, no fee, no banned word ──
  const pages = [...walk('components/checkout'), ...walk('app/pay'), ...walk('app/checkout')].filter((f) => /\.(tsx?|md)$/.test(f))
  const textOf = (f: string) => src(f).replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
  const banned: Array<[string, RegExp]> = [
    ['another payment company', /\b(Stripe|PayPal|Square|Adyen|Braintree|Coinbase Commerce)\b/],
    ['instant', /\binstant(ly)?\b/i],
    ['subscriptions offered', /\bsubscriptions?\b|\bevery month\b(?![^']*\?)|\bmonthly\b|\brecurring (billing|payments?)\b(?! exists)/i],
    ['a price or fee for Checkout', /\b(Pantessa|Checkout)\b[^.'`]{0,60}\b(fee|fees|charges? (a|you)|costs?)\b[^.'`]{0,30}(\$\s?\d|\d+(\.\d+)?\s?%)|\b\d+(\.\d+)?\s?% (fee|per payment|per order|per transaction)\b|\$\s?\d+(\.\d+)? (a|per) (month|payment|order|transaction)\b/i],
  ]
  for (const [name, re] of banned) {
    const hits = pages.flatMap((f) => textOf(f).split('\n').filter((l) => re.test(l) && !/no recurring billing|Can I charge a customer every month\?/.test(l)).map((l) => `${f}: ${l.trim().slice(0, 120)}`))
    check(`buyer: no ${name} in components/checkout, app/pay or app/checkout`, pages.length >= 15 && hits.length === 0, { files: pages.length, hits: hits.slice(0, 3) })
  }
}

// ── Served: one throwaway store on the TEST database, against a local `next start` ──
export async function checkoutBuyerServedPins(check: Check, base: string) {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base)) {
    check('buyer served: BASE is a local server', false, base)
    return
  }
  const seed = JSON.parse(execFileSync('npx', ['tsx', 'scripts/checkout-drive-seed.ts', '--seed', ''], { encoding: 'utf8' }).trim().split('\n').pop()!) as { merchantId: string; keyId: string; apiKey: string }
  const H = { authorization: `Bearer ${seed.apiKey}`, 'content-type': 'application/json', 'x-yf-internal-run': '1' }
  const order = (description: unknown) => fetch(`${base}/api/checkout/orders`, { method: 'POST', headers: H, body: JSON.stringify({ amount: '12.34', currency: 'USD', successUrl: 'https://shop.example/thanks', reference: SECRET_REF, metadata: { k: SECRET_META }, ...(description === undefined ? {} : { description }) }) })
  try {
    const refused = await Promise.all([order(42), order({ a: 1 }), order('a'.repeat(161))].map(async (p) => { const r = await p; return { s: r.status, e: ((await r.json()) as { error?: string }).error ?? '' } }))
    check('buyer served: POST /api/checkout/orders refuses a description that is a number, an object, or over 160 characters (400, the plain-text sentence)', refused.every((r) => r.s === 400 && /plain text of at most 160 characters/.test(r.e)), refused)
    const r = await order('<b>Stay</b> 12 to 15 <script>alert(1)</script>March')
    const made = (await r.json()) as { id: string; description: string | null }
    check('buyer served: a description with markup is made into plain words and returned on the 201', r.status === 201 && !!made.description && !/[<>]/.test(made.description) && /Stay/.test(made.description), made)
    const pub = await fetch(`${base}/api/checkout/orders/${made.id}/public`)
    const pj = (await pub.json()) as Record<string, unknown>
    const ps = JSON.stringify(pj)
    check('buyer served: the public read has exactly the listed fields and no reference, metadata or payout address', pub.status === 200 && Object.keys(pj).sort().join() === [...PUBLIC_ORDER_FIELDS].sort().join() && !ps.includes(SECRET_REF) && !ps.includes(SECRET_META) && !/payout|"reference"|"metadata"|"payer"|"txHash"/.test(ps) && pj.description === made.description, Object.keys(pj).sort().join())
    const html = await (await fetch(`${base}/pay/${made.id}`)).text()
    check('buyer served: the pay page carries the description as text, with no <script> or <b> from it in the HTML', html.includes('Stay') && !/<script>alert\(1\)<\/script>/.test(html) && !/<b>Stay<\/b>/.test(html))
    const none = await order(undefined)
    const nj = (await none.json()) as { id: string; description: unknown }
    check('buyer served: no description is null on the 201 (the field is always there, as the docs show)', none.status === 201 && 'description' in nj && nj.description === null, nj)
    const unknown = await fetch(`${base}/api/checkout/orders/co_${'q'.repeat(24)}/public`)
    check('buyer served: an unknown order\'s public read is 404 {status:"unknown"} and nothing else', unknown.status === 404 && JSON.stringify(await unknown.json()) === '{"status":"unknown"}')
    const lp = await fetch(`${base}/pay/l/pl_nosuchlinkqa`)
    const lh = await lp.text()
    check('buyer served: a pay link page is noindex', /<meta name="robots" content="noindex, nofollow"/.test(lh), lp.status)
  } finally {
    execFileSync('npx', ['tsx', 'scripts/checkout-drive-seed.ts', '--clean', seed.merchantId, seed.keyId], { encoding: 'utf8' })
  }
}

if (process.argv[1]?.endsWith('checkout-buyer-pins.ts')) {
  if (!process.env.DATABASE_URL && existsSync('.env.local')) {
    const m = /^DATABASE_URL=(.*)$/m.exec(src('.env.local'))
    if (m) process.env.DATABASE_URL = m[1].trim().replace(/^"|"$/g, '')
  }
  let pass = 0
  let fail = 0
  const check: Check = (name, ok, extra) => {
    if (ok) {
      pass++
      console.log(`  ok    ${name}`)
    } else {
      fail++
      console.log(`  FAIL  ${name}${extra === undefined ? '' : `  (${JSON.stringify(extra)?.slice(0, 400)})`}`)
    }
  }
  checkoutBuyerPins(check)
  const base = process.env.BASE
  ;(base ? checkoutBuyerServedPins(check, base) : Promise.resolve())
    .then(() => {
      console.log(`\ncheckout buyer pins: ${pass} passed, ${fail} failed${base ? '' : ' (served pins not walked: no BASE)'}\n`)
      process.exit(fail ? 1 : 0)
    })
    .catch((e) => {
      console.error(e)
      process.exit(1)
    })
}
