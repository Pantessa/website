// Squad simplify, lane docs (2026-12-18): the docs follow the product.
//   npx tsx scripts/simplify-docs-pins.ts                         the source and pure pins
//   BASE=http://localhost:<port> npx tsx scripts/simplify-docs-pins.ts   the served pages and redirects too
//
// The Checkout page (/docs/checkout) names headers, paths, events, fields and limits. Each one is pinned here against
// lib/checkout/* and app/api/checkout/**: a number is rendered from the imported constant, a field is one the code
// reads, a path is a route file, and the two code samples are RUN against the code's own signer and checker. A change
// to Checkout that the page does not follow turns this red.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

type Check = (name: string, ok: boolean, extra?: string) => void
const src = (p: string) => readFileSync(p, 'utf8')
const PAGE_FILE = 'app/docs/checkout/page.tsx'

/** A template literal const from the page's source, as the page renders it (escapes undone, ${...} left for eval). */
function constOf(page: string, name: string): string {
  const start = page.indexOf(`const ${name} = \``)
  if (start < 0) return ''
  const from = start + `const ${name} = \``.length
  let i = from
  while (i < page.length) {
    if (page[i] === '\\') {
      i += 2
      continue
    }
    if (page[i] === '`') break
    i++
  }
  return page.slice(from, i)
}
/** The literal's text as a reader sees it, with the page's own ${CONST} references filled from `vars`. */
const rendered = (raw: string, vars: Record<string, string>) =>
  raw.replace(/(?<!\\)\$\{(\w+)\}/g, (_, k: string) => (k in vars ? vars[k] : `\${${k}}`)).replace(/\\`/g, '`').replace(/\\\$\{/g, '${').replace(/\\\\/g, '\\')

export async function simplifyDocsPins(check: Check): Promise<void> {
  const D = await import('../lib/docs')
  const S = await import('../lib/checkout/spec')
  const L = await import('../lib/checkout/link-spec')
  const W = await import('../lib/checkout/webhook')
  const F = await import('../lib/crypto-pay/fund-ask')
  const page = src(PAGE_FILE)
  const vars = { WEBHOOK_EVENT: S.WEBHOOK_EVENT, QUOTE_EVENT: L.QUOTE_EVENT }

  // ── The registry: Checkout leads BUILD, desk and snapshot are out ──
  const checkout = D.DOCS_PAGES.find((p) => p.slug === 'checkout')
  check(
    'simplify docs (registry): "Take a payment" (/docs/checkout) is ready, first in BUILD, and its seoTitle and description fit (60 / 160)',
    !!checkout && checkout.ready && checkout.group === 'build' && checkout.title === 'Take a payment' && D.groupPages('build')[0]?.slug === 'checkout' && checkout.seoTitle.length <= 60 && checkout.description.length <= 160,
    JSON.stringify({ first: D.groupPages('build')[0]?.slug, seo: checkout?.seoTitle.length, desc: checkout?.description.length }),
  )
  check(
    'simplify docs (registry): desk and snapshot are not ready (out of the sidebar, the landing and the sitemap); roster is not listed; every listed page has a page file',
    ['desk', 'snapshot'].every((s) => D.DOCS_PAGES.some((p) => p.slug === s && !p.ready)) && !D.DOCS_PAGES.some((p) => p.slug === 'roster') && D.readyPages().every((p) => existsSync(p.slug ? `app/docs/${p.slug}/page.tsx` : 'app/docs/page.tsx')),
  )
  check(
    'simplify docs (registry): the BUILD reader line and the overview description lead with Checkout and the one key; START HERE gains nothing',
    /Checkout/.test(D.DOCS_GROUPS.find((g) => g.id === 'build')?.reader ?? '') && /one secret (API )?key/.test(D.DOCS_GROUPS.find((g) => g.id === 'build')?.reader ?? '') && /Checkout/.test(D.DOCS_PAGES[0].description) && D.DOCS_PAGES[0].description.length <= 160 &&
      D.groupPages('start').map((p) => p.slug).join() === 'first-five-minutes,markets,called-it,embedded-wallet',
  )
  check(
    'simplify docs (sidebar): the rail is drawn from lib/docs groupPages in DOCS_GROUPS order, so it lists exactly what the registry says',
    /DOCS_GROUPS\.map\(\(g\) => \{\s*const pages = groupPages\(g\.id\)/.test(src('components/DocsSidebar.tsx')),
  )
  for (const [slug, to] of [['desk', '/docs/jobs'], ['snapshot', '/docs/venues'], ['roster', '/docs']] as const) {
    const f = src(`app/docs/${slug}/page.tsx`)
    check(`simplify docs (retired): app/docs/${slug}/page.tsx is a permanent redirect to ${to} and nothing else`, f.includes(`permanentRedirect('${to}')`) && !/<[A-Z]\w+[\s/>]/.test(f) && /export const dynamic = 'force-dynamic'/.test(f))
  }

  // ── The sweep: the docs that stay say nothing the product no longer offers ──
  const guide = D.readyPages().filter((p) => p.group !== 'legal').map((p) => [p.slug, src(p.slug ? `app/docs/${p.slug}/page.tsx` : 'app/docs/page.tsx')] as const)
  const OLD = /Connect agent|API Keys page|\/dashboard\/agents|expense account|per-agent budget|\broster\b|agent desk|\/docs\/(desk|snapshot|roster)\b|several (API )?keys|multiple (API )?keys/i
  const oldHits = guide.filter(([, s]) => OLD.test(s.replace(/^\s*\/\/.*$/gm, ''))).map(([slug, s]) => `${slug || 'overview'}: ${s.replace(/^\s*\/\/.*$/gm, '').match(OLD)?.[0]}`)
  check('simplify docs (sweep): no live guide page names "Connect agent", the API Keys page, /dashboard/agents, an expense account, per-agent budgets, the roster, the agent desk, several keys, or a retired docs page', oldHits.length === 0, oldHits.join(' | '))
  check(
    'simplify docs (sweep): the embed page sends embed keys (yfe_) to /dashboard/embeds and says they are not the secret key; the Jobs page makes the one secret key on /dashboard/keys',
    /yfe_<\/code> embed key on\{' '\}\s*<SpineLink href="\/dashboard\/embeds#embed-keys">/.test(src('app/docs/embed/page.tsx')) && /not your secret API key/.test(src('app/docs/embed/page.tsx')) && !/href="\/dashboard\/keys"/.test(src('app/docs/embed/page.tsx')) &&
      /one secret key \(<code>yf_<\/code>\)/.test(src('app/docs/jobs/page.tsx')) && /href="\/dashboard\/keys"/.test(src('app/docs/jobs/page.tsx')),
  )

  // ── The Checkout page: every number is the constant ──
  const CONSTS = ['MIN_ORDER_CENTS', 'MAX_ORDER_CENTS', 'ORDERS_PER_KEY_HOURLY', 'REFERENCE_MAX', 'METADATA_MAX_KEYS', 'METADATA_MAX_CHARS', 'MIN_LIFETIME_SECONDS', 'MAX_LIFETIME_SECONDS', 'DEFAULT_LIFETIME_SECONDS', 'FUNDING_CEILING_SECONDS', 'WEBHOOK_ROUND_GAPS_MIN', 'WEBHOOK_EVENT', 'NOT_ON', 'LINKS_PER_MERCHANT', 'LINK_OPENS_IP_HOURLY', 'LINK_OPENS_LINK_HOURLY', 'QUOTE_CLOCK_SECONDS', 'QUOTE_EVENT', 'QUOTE_MAX_CHARS', 'QUOTE_TIMEOUT_MS', 'REFUSAL_MAX', 'TITLE_MAX']
  const importBlock = page.slice(0, page.indexOf('const PAGE ='))
  const unused = CONSTS.filter((c) => !importBlock.includes(c) || (page.split(c).length - 1) < 2)
  check('simplify docs (checkout): every limit, event and the off-switch words are imported from lib/checkout and used, never typed by hand', unused.length === 0 && /from '@\/lib\/checkout\/spec'/.test(importBlock) && /from '@\/lib\/checkout\/link-spec'/.test(importBlock), unused.join(','))
  const prose = page.slice(page.indexOf('export default function')).replace(/\{[^{}]*\}/g, '')
  const typed = ['50,000', '50000', '1800', '1,800', '900', '4096', '4,096', ' 120 ', '500 links', '45 minutes', '300 seconds', 'checkout.order.paid', 'checkout.link.quote'].filter((t) => prose.includes(t))
  check('simplify docs (checkout): the page body types none of those numbers or event names itself (they come from the constants)', typed.length === 0, typed.join(','))
  check(
    'simplify docs (checkout): the numbers the page derives are the code\'s ($1 to $50,000, 45 minutes of funding hold, 6 webhook rounds)',
    S.MIN_ORDER_CENTS === 100 && S.MAX_ORDER_CENTS === 5_000_000 && S.FUNDING_CEILING_SECONDS / 60 === 45 && S.WEBHOOK_ROUND_GAPS_MIN.length === 6 && /const MIN_USD = dollars\(MIN_ORDER_CENTS\)/.test(page) && /const FUND_MINUTES = FUNDING_CEILING_SECONDS \/ 60/.test(page),
  )

  // ── Paths: each one the page names is a route with that method ──
  const routeOf = (p: string) => `app${p.replace(/:id/g, '[id]')}/route.ts`
  const named = [...new Set([...page.matchAll(/\b(GET|POST|PATCH) (\/api\/checkout[\w/:]*)/g)].map((m) => `${m[1]} ${m[2]}`))]
  const badPaths = named.filter((n) => {
    const [method, path] = n.split(' ')
    return !existsSync(routeOf(path)) || !new RegExp(`export async function ${method}\\(`).test(src(routeOf(path)))
  })
  check('simplify docs (checkout): every "METHOD /api/checkout/..." the page names is a route file exporting that method', named.length >= 5 && badPaths.length === 0, `named=${named.join(', ')} bad=${badPaths.join(', ')}`)
  const curlPaths = [...page.matchAll(/https:\/\/www\.pantessa\.com(\/api\/checkout[\w/]*)/g)].map((m) => m[1].replace(/co_\w+/, ':id'))
  check('simplify docs (checkout): every curl hits a route that exists', curlPaths.length >= 3 && curlPaths.every((p) => existsSync(routeOf(p))), curlPaths.join(', '))
  check('simplify docs (checkout): the pay page and the pay link page the docs name are real pages', existsSync('app/pay/[id]/page.tsx') && existsSync('app/pay/l/[id]/page.tsx') && page.includes('/pay/&lt;id&gt;') && page.includes('/pay/l/&lt;id&gt;'))

  // ── Fields: what the page lists is what the code reads ──
  const pay = src('lib/checkout/pay.ts')
  const create = pay.slice(pay.indexOf('export async function createOrder'), pay.indexOf('// ── Paying an order'))
  const orderFields = [...new Set([...create.matchAll(/body\.(\w+)/g)].map((m) => m[1]))].sort()
  const table = page.slice(page.indexOf('<h2 id="make-an-order">'), page.indexOf('<h3>Read an order</h3>'))
  const tableFields = [...new Set([...table.matchAll(/<td>\s*<code>(\w+)<\/code>\s*<\/td>/g)].map((m) => m[1]))].sort()
  check('simplify docs (checkout): the order table lists exactly the body fields createOrder reads', orderFields.join() === tableFields.join() && orderFields.length === 7, `code=${orderFields.join()} page=${tableFields.join()}`)
  const curlBody = JSON.parse(rendered(constOf(page, 'CURL_ORDER'), vars).split("-d '")[1].replace(/'\s*$/, '')) as Record<string, unknown>
  check('simplify docs (checkout): the order curl sends only fields createOrder reads, and its body passes the code\'s own rules', Object.keys(curlBody).every((k) => orderFields.includes(k)) && S.centsOf(curlBody.amount) === 12050 && S.currencyOf(curlBody.currency) === 'USD' && S.returnUrlOf(curlBody.successUrl, {}).ok && S.metadataOf(curlBody.metadata).ok && S.referenceOf(curlBody.reference).ok, JSON.stringify(curlBody))
  const ordersRoute = src('app/api/checkout/orders/route.ts')
  const answerKeys = (ordersRoute.match(/json\(\{ (id: o\.id[^}]*) \}, 201\)/)?.[1] ?? '').split(',').map((kv) => kv.split(':')[0].trim()).sort()
  const sampleKeys = Object.keys(JSON.parse(rendered(constOf(page, 'ORDER_ANSWER'), vars)) as object).sort()
  check('simplify docs (checkout): the sample 201 answer has exactly the keys POST /api/checkout/orders returns', answerKeys.length > 0 && answerKeys.join() === sampleKeys.join(), `route=${answerKeys.join()} page=${sampleKeys.join()}`)
  const STATUSES = (ordersRoute.match(/const STATUSES = \[([^\]]+)\]/)?.[1] ?? '').match(/'(\w+)'/g)?.map((s) => s.slice(1, -1)) ?? []
  const factStatuses = [...page.matchAll(/<code key="\w+">(\w+)<\/code>, '/g), ...page.matchAll(/<code key="\w+">(\w+)<\/code>, <span/g)].map((m) => m[1])
  check('simplify docs (checkout): the statuses the page explains are the five the orders route accepts', STATUSES.length === 5 && STATUSES.every((s) => factStatuses.includes(s)) && factStatuses.filter((s) => STATUSES.includes(s)).length === 5, `route=${STATUSES.join()} page=${factStatuses.join()}`)
  check('simplify docs (checkout): the list filters the page names (status, since, limit up to 500, default 100) are the route\'s', /q\.get\('status'\)/.test(ordersRoute) && /q\.get\('since'\)/.test(ordersRoute) && /Math\.min\(500, Math\.max\(1, Number\(q\.get\('limit'\)\) \|\| 100\)\)/.test(ordersRoute) && /up to 500, default 100/.test(page))
  const draft = L.linkDraftOf.toString()
  const linkFields = [...new Set([...src('lib/checkout/link-spec.ts').slice(src('lib/checkout/link-spec.ts').indexOf('export function linkDraftOf'), src('lib/checkout/link-spec.ts').indexOf('// ── The quote:')).matchAll(/body\.(\w+)/g)].map((m) => m[1]))].sort()
  const linkCurl = JSON.parse(rendered(constOf(page, 'CURL_LINK'), vars).split("-d '")[1].replace(/'\s*$/, '')) as Record<string, unknown>
  check('simplify docs (checkout): every link field the code reads is named on the page, and the link curl is a draft the code accepts', !!draft && linkFields.join() === 'amount,cancelUrl,currency,once,params,successUrl,title' && linkFields.every((f) => page.includes(`<code>${f}</code>`) || page.includes(`"${f}"`)) && L.linkDraftOf(linkCurl, false, {}).ok, linkFields.join())
  const lsrc = src('lib/checkout/link-spec.ts')
  const readQ = lsrc.slice(lsrc.indexOf('export function readQuote'), lsrc.indexOf('export function orderBodyFor'))
  const quoteFields = [...new Set([...readQ.matchAll(/\ba\.(\w+)/g)].map((m) => m[1]))].sort()
  check('simplify docs (checkout): every field a quote answer may carry (and the refusal\'s error) is named on the page', quoteFields.length === 9 && quoteFields.every((f) => page.includes(`<code>${f}</code>`) || page.includes(`${f}: `)), quoteFields.join())
  const ev = L.quoteEvent({ id: 'pl_x', params: { a: 1 }, isInternal: false }, 'cq_x', 1)
  check('simplify docs (checkout): the quote request the page shows has the keys quoteEvent sends', Object.keys(ev).sort().join() === 'created,data,id,livemode,type' && Object.keys(ev.data).sort().join() === 'link,params' && /"id": "cq_…", "type": "\$\{QUOTE_EVENT\}", "created", "livemode", "data": \{ "link", "params" \}/.test(page))

  // ── The webhook: headers, signature, retries ──
  const del = W.buildDelivery('whsec_pin', { id: 'evt_co_x', type: S.WEBHOOK_EVENT }, 1_800_000_000)
  const pageHeaders = [...new Set([...page.matchAll(/X-Pantessa-[A-Za-z]+/g)].map((m) => m[0].toLowerCase()))].sort()
  check('simplify docs (checkout): every X-Pantessa-* header the page names is one a delivery carries, and every one a delivery carries is named', pageHeaders.join() === Object.keys(del.headers).filter((h) => h.startsWith('x-pantessa-')).sort().join(), `page=${pageHeaders.join()} code=${Object.keys(del.headers).join()}`)
  check('simplify docs (checkout): the event id is evt_<order id>, the same on every retry, as the page says', S.paidEvent({ id: 'co_abc', amountAtomic: '1000000', isInternal: false, metadata: null, reference: null, displayAmount: '1.00', displayCurrency: 'USD', network: 'eip155:8453', payer: null, txHash: null, paidAt: null } as never).id === 'evt_co_abc' && del.headers['x-pantessa-delivery'] === 'evt_co_x' && page.includes('evt_&lt;order id&gt;'))
  check('simplify docs (checkout): the sample webhook body is built by spec paidEvent itself', /const SAMPLE_EVENT = JSON\.stringify\(paidEvent\(SAMPLE_ROW\), null, 2\)/.test(page) && /<pre>\{SAMPLE_EVENT\}<\/pre>/.test(page))
  const wsrc = src('lib/checkout/webhook.ts')
  check('simplify docs (checkout): the retry words match deliver(): three tries a round, five seconds each, a 4xx other than 429 ends the round', /for \(const wait of \[0, 750, 3000\]\)/.test(wsrc) && /AbortSignal\.timeout\(5000\)/.test(wsrc) && /res\.status >= 400 && res\.status < 500 && res\.status !== 429/.test(wsrc) && /up to three tries of five seconds/.test(page) && /A 4xx other than 429 ends the round/.test(page))

  // The Node webhook verifier, run against a real delivery.
  const node = rendered(constOf(page, 'NODE_WEBHOOK'), vars)
  const fnText = node.slice(node.indexOf('function signedByPantessa'), node.indexOf('\n}\n', node.indexOf('function signedByPantessa')) + 2)
  let verifierOk = false
  try {
    const now = Math.floor(Date.now() / 1000)
    const live = W.buildDelivery('whsec_pin', S.paidEvent({ id: 'co_abc', amountAtomic: '1000000', isInternal: false, metadata: null, reference: null, displayAmount: '1.00', displayCurrency: 'USD', network: 'eip155:8453', payer: null, txHash: null, paidAt: new Date() } as never), now)
    const make = (secret: string) => new Function('createHmac', 'timingSafeEqual', 'SECRET', `${fnText}; return signedByPantessa`)(createHmac, timingSafeEqual, secret) as (h: unknown, b: string) => boolean
    const v = make('whsec_pin')
    const old = W.buildDelivery('whsec_pin', { id: 'evt_x', type: S.WEBHOOK_EVENT }, now - 3600)
    verifierOk = v(live.headers['x-pantessa-signature'], live.body) && !make('whsec_other')(live.headers['x-pantessa-signature'], live.body) && !v(live.headers['x-pantessa-signature'], live.body.replace('1.00', '9.00')) && !v(old.headers['x-pantessa-signature'], old.body) && !v(undefined, live.body)
  } catch (e) {
    verifierOk = false
    console.log('  verifier threw:', (e as Error).message)
  }
  check('simplify docs (checkout): the Node webhook verifier on the page, run as written, accepts a real delivery and refuses another secret, a changed body, an hour-old delivery and no header', verifierOk)

  // The quote answer sample, run as written, makes an answer the code accepts.
  const quote = rendered(constOf(page, 'NODE_QUOTE'), vars)
  let quoteOk = false
  try {
    const sent: { status?: number; headers?: Record<string, string>; body?: string } = {}
    const res = { writeHead: (status: number, headers: Record<string, string>) => ((sent.status = status), (sent.headers = headers), { end: (b: string) => (sent.body = b) }) }
    new Function('raw', 'createHmac', 'SECRET', 'res', quote)(JSON.stringify(L.quoteEvent({ id: 'pl_x', params: null, isInternal: false }, 'cq_pin', 1)), createHmac, 'whsec_pin', res)
    const now = Math.floor(Date.now() / 1000)
    quoteOk = sent.status === 200 && !!sent.body && L.quoteAnswerSigned('whsec_pin', sent.headers?.['x-pantessa-signature'] ?? null, 'cq_pin', sent.body, now) && !L.quoteAnswerSigned('whsec_pin', sent.headers?.['x-pantessa-signature'] ?? null, 'cq_other', sent.body, now) && L.readQuote(200, sent.body, {}).ok
  } catch (e) {
    console.log('  quote sample threw:', (e as Error).message)
  }
  check('simplify docs (checkout): the quote answer sample on the page, run as written, is signed for its request, refused for another, and read as a price', quoteOk)

  // ── Who may do what, the ways to pay, test mode ──
  const auth = src('lib/checkout/auth.ts')
  check('simplify docs (checkout): the status codes the page names are the code\'s (401 no key, 403 no merchant, 503 off, 201 made)', /http: 401, error: 'Send your secret API key/.test(auth) && /http: 403, error: 'This key\\'s wallet has no Checkout merchant yet/.test(auth) && /http: 503, error: NOT_ON/.test(auth) && /, 201\)/.test(ordersRoute) && /<strong>401<\/strong>/.test(page) && /<strong>403<\/strong>/.test(page) && /<strong>503<\/strong>/.test(page) && /<strong>201<\/strong>/.test(page))
  check('simplify docs (checkout): the key can never set the payee: the merchant route reads a session and no key, and a payout change needs a wallet signature', /getSessionAddress\(\)/.test(src('app/api/checkout/merchant/route.ts')) && !/getBearerKey|merchantCaller/.test(src('app/api/checkout/merchant/route.ts')) && /needs a fresh signature from the wallet/.test(src('app/api/checkout/merchant/route.ts')) && /it can never change where the merchant is paid/.test(page))
  check('simplify docs (checkout): the dashboard sentence on the quote URL is one sentence, and the code does ask for that signature', (page.match(/changing the quote URL asks your wallet\s+for a signature/g) ?? []).length === 1 && typeof S.quoteUrlChangeMessage === 'function')
  check('simplify docs (checkout): the ways to pay are the code\'s: ETH, USDC and USDT on Base, Arbitrum, Optimism and Ethereum; tokenized stocks off unless switched on', F.FUND_CHAINS.join() === 'base,arbitrum,optimism,ethereum' && /const FUND_SYMBOLS = new Set\(\['ETH', 'USDC', 'USDT'\]\)/.test(src('lib/crypto-pay/fund-ask.ts')) && /ETH, USDC or USDT/.test(page) && /Base, Arbitrum, Optimism or Ethereum/.test(page) && !S.stockSourcesOn({}) && /switched off for now/.test(page))
  check('simplify docs (checkout): a paid buyer comes back with ?order=<id>, as the page says', S.successRedirect('https://shop.example/thanks', 'co_1').endsWith('?order=co_1') && page.includes('<code>?order=&lt;id&gt;</code>'))
  check('simplify docs (checkout): test mode is the server\'s: a testnet order reads livemode false, and the testnet runs only off Vercel', S.orderIsInternal({ internalRun: false, fake: false, network: 'eip155:84532' }) && S.checkoutNetwork({ CHECKOUT_X402_NETWORK: 'base-sepolia', VERCEL: '1' }) === 'eip155:8453' && /<code>livemode: false<\/code>/.test(page))
  check('simplify docs (checkout): the page says Checkout is in early access and renders the code\'s own off-switch words', /title="Early access"/.test(page) && /<code>\{NOT_ON\}<\/code>/.test(page) && /in early access/.test(src('app/docs/page.tsx')))
  check('simplify docs (checkout): no em dash in the page\'s copy (house style)', !page.slice(page.indexOf('export default function')).includes('—'))
}

/** The served pages: the new page, the sidebar, the redirects and the sitemap. */
export async function simplifyDocsServedPins(check: Check, BASE: string): Promise<void> {
  const D = await import('../lib/docs')
  const S = await import('../lib/checkout/spec')
  const res = await fetch(`${BASE}/docs/checkout`)
  const html = await res.text()
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ')
  check(
    'simplify docs (served): /docs/checkout answers 200 with the off-switch words, the paid event, the order range, the anchor and the paidEvent sample',
    res.status === 200 && text.includes(S.NOT_ON) && text.includes(S.WEBHOOK_EVENT) && text.includes('between $1 and $50,000 of USDC') && /id="make-an-order"/.test(html) && text.includes('"id": "evt_co_7k2m9q4x8w1r5t3y6u0p2s4d"') && text.includes('Take a payment'),
    `status=${res.status}`,
  )
  const docsHtml = await (await fetch(`${BASE}/docs`)).text()
  const side = docsHtml.slice(docsHtml.indexOf('class="docs__side"'), docsHtml.indexOf('</nav>', docsHtml.indexOf('class="docs__side"')))
  const sideHrefs = [...side.matchAll(/href="(\/docs[^"]*)"/g)].map((m) => m[1])
  const want = ['/docs', ...D.DOCS_GROUPS.flatMap((g) => D.groupPages(g.id).map((p) => `/docs/${p.slug}`))]
  check('simplify docs (served): the docs rail lists exactly the registry, in order, with /docs/checkout first under BUILD and no desk or snapshot', sideHrefs.join() === want.join() && sideHrefs[sideHrefs.indexOf('/docs/checkout') - 1] !== undefined && !sideHrefs.some((h) => /\/docs\/(desk|snapshot|roster)$/.test(h)), `${sideHrefs.join(',')}`)
  const buildAt = side.indexOf('>BUILD<')
  check('simplify docs (served): the first link after the BUILD label is Take a payment', buildAt > 0 && /href="\/docs\/checkout"/.test(side.slice(buildAt, side.indexOf('href=', buildAt) + 30)))
  check('simplify docs (served): the overview leads with Take a payment (its first button and its first section)', docsHtml.indexOf('href="/docs/checkout"') > 0 && docsHtml.indexOf('>Take a payment<') < docsHtml.indexOf('>Start here<'))
  for (const [from, to] of [['/docs/desk', '/docs/jobs'], ['/docs/snapshot', '/docs/venues'], ['/docs/roster', '/docs']] as const) {
    const r = await fetch(`${BASE}${from}`, { redirect: 'manual' })
    const loc = r.headers.get('location') ?? ''
    check(`simplify docs (served): ${from} redirects permanently to ${to}`, (r.status === 308 || r.status === 301) && new URL(loc, BASE).pathname === to, `${r.status} → ${loc}`)
  }
  const sitemap = await (await fetch(`${BASE}/sitemap.xml`)).text()
  check('simplify docs (served): the sitemap lists /docs/checkout and not /docs/desk or /docs/snapshot', /\/docs\/checkout</.test(sitemap) && !/\/docs\/(desk|snapshot)</.test(sitemap))
  for (const path of ['/docs/jobs', '/docs/embed', '/docs/venues']) {
    const r = await fetch(`${BASE}${path}`)
    const body = await r.text()
    check(`simplify docs (served): ${path} answers 200 and links no retired docs page`, r.status === 200 && !/href="\/docs\/(desk|snapshot|roster)"/.test(body))
  }
}

// ── On its own ──
if (process.argv[1]?.endsWith('simplify-docs-pins.ts')) {
  let pass = 0
  let fail = 0
  const check: Check = (name, ok, extra) => {
    if (ok) pass++
    else {
      fail++
      console.log(`  FAIL  ${name}${extra ? `  (${extra})` : ''}`)
    }
  }
  ;(async () => {
    await simplifyDocsPins(check)
    const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
    if (BASE) await simplifyDocsServedPins(check, BASE)
    console.log(`\nsimplify docs pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served pages not walked: no BASE)'}\n`)
    process.exit(fail ? 1 : 0)
  })().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
