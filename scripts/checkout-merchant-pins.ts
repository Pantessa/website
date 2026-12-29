// Pantessa Checkout, the store owner's dashboard: the pins (squad merchant-start, 2026-12-21).
//   npm run pins:checkout-merchant                                  the source and pure pins
//   BASE=http://localhost:<port> npm run pins:checkout-merchant     the served routes too (TEST database; a throwaway
//                                                                   owner is made and removed; nothing moves money)
// What they hold: the test event is never `checkout.order.paid`; the two new routes are the signed-in owner's only;
// the delivery record keeps no secret, signature or body; the paid webhook is signed and built as before; a link
// nobody could pay is refused when it is made; an empty return page means this site's own thank-you page and nothing
// else; the thank-you page reads only the public order; the merchant read carries no secret; the dashboard's words
// name no price, no payment company, nothing "instant", no subscription, and stock words only behind the switch.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'

type Check = (name: string, ok: boolean, extra?: string) => void
const src = (p: string) => readFileSync(p, 'utf8')
/** Source without comments, so a pin reads what runs, not what a comment says. */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
/** The text of one top-level function, from its `export function` line to the closing brace at column 0. */
const fnText = (text: string, name: string): string | null => {
  const at = text.search(new RegExp(`^export (async )?function ${name}\\b`, 'm'))
  if (at < 0) return null
  const end = text.indexOf('\n}\n', at)
  return end < 0 ? null : text.slice(at, end + 2)
}
const onMain = (p: string): string | null => {
  try {
    return execFileSync('git', ['show', `origin/main:${p}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}

const TEST_ROUTE = 'app/api/checkout/merchant/webhook-test/route.ts'
const DELIVERIES_ROUTE = 'app/api/checkout/merchant/deliveries/route.ts'
const DDL = 'prisma/ddl/2026-12-21-checkout-webhook-deliveries.sql'
const DASH_DIR = 'components/dashboard/checkout'
const DASH_FILES = [...readdirSync(DASH_DIR).filter((f) => /\.(tsx|ts)$/.test(f)).map((f) => `${DASH_DIR}/${f}`), 'app/dashboard/checkout/page.tsx']
const THANKS_FILES = readdirSync('app/pay/thanks').filter((f) => /\.(tsx|ts)$/.test(f)).map((f) => `app/pay/thanks/${f}`)

/** The string literals and JSX text of a file: the words a person can see (and some class names, which are harmless). */
const words = (p: string): string => {
  const t = code(p)
  const lits = [...t.matchAll(/'([^'\\\n]|\\.)*'|"([^"\\\n]|\\.)*"|`([^`\\]|\\.)*`/g)].map((m) => m[0])
  const jsx = [...t.matchAll(/>([^<>{}]+)</g)].map((m) => m[1])
  return [...lits, ...jsx].join('\n')
}

export async function checkoutMerchantPins(check: Check): Promise<void> {
  // ── The test event ──────────────────────────────────────────────────
  const D = await import('../lib/checkout/deliveries')
  const { WEBHOOK_EVENT } = await import('../lib/checkout/spec')
  const ev = D.testEvent(new Date('2026-12-21T12:00:00Z'))
  check('test event: its type is checkout.test, never the paid event; it names no order, no amount and no address', D.TEST_EVENT === 'checkout.test' && ev.type === 'checkout.test' && (ev.type as string) !== WEBHOOK_EVENT && !/"(order|orderId|amount|amountUsdc|payoutAddress|payer|txHash)"/.test(JSON.stringify(ev)) && ev.data.livemode === false, JSON.stringify(ev).slice(0, 160))
  const testRoute = code(TEST_ROUTE)
  const sendTest = fnText(code('lib/checkout/deliveries.ts'), 'sendTest') ?? ''
  check('test route: it sends through sendTest only, and neither it nor sendTest builds, names or resends a paid event', /\bsendTest\(/.test(testRoute) && !/WEBHOOK_EVENT|checkout\.order\.paid|paidEvent|resendPaid|PAID_EVENT/.test(testRoute) && /\btestEvent\(\)/.test(sendTest) && !/WEBHOOK_EVENT|checkout\.order\.paid|paidEvent/.test(sendTest), sendTest.slice(0, 120))

  // ── Both new routes are the signed-in owner's alone ─────────────────
  for (const [file, verbs] of [[TEST_ROUTE, ['POST']], [DELIVERIES_ROUTE, ['GET', 'POST']]] as const) {
    const t = code(file)
    for (const verb of verbs) {
      const body = fnText(t, verb) ?? ''
      const first = body.split('\n').slice(1).find((l) => l.trim()) ?? ''
      check(`${file.split('/').slice(-2, -1)[0]} ${verb}: the first thing it does is refuse any Authorization header with a 403`, /^\s*if \(req\.headers\.get\('authorization'\)\) return json\(.*, 403\)$/.test(first), first.trim().slice(0, 120))
      if (verb === 'POST') check(`${file.split('/').slice(-2, -1)[0]} POST: it checks the origin before it does anything`, /if \(!sameOrigin\(req\)\) return json\(.*403\)/.test(body) && body.indexOf('sameOrigin(req)') < Math.min(...['overSignalRate', 'sendTest', 'resendPaid', 'bodyOf'].map((w) => (body.indexOf(w) < 0 ? Infinity : body.indexOf(w)))))
    }
  }

  // ── The delivery record keeps no secret, signature or body ──────────
  const ddl = src(DDL).replace(/--.*$/gm, '')
  const table = /CREATE TABLE IF NOT EXISTS checkout_webhook_deliveries \(([\s\S]*?)\n\);/.exec(ddl)?.[1] ?? ''
  const cols = table.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter(Boolean)
  check('delivery record (DDL): its columns are the agreed ones, and none can hold a secret, a signature, a body, a header or a URL path', cols.join(',') === 'id,merchant_id,order_id,event_type,event_id,url_host,status_code,error,ms,attempt,round,manual,created_at' && !cols.some((c) => /secret|sig|body|payload|header|path|query|^url$|raw/i.test(c)) && !/\b(DROP|ALTER|DELETE|UPDATE|TRUNCATE)\b/i.test(ddl), cols.join(','))
  const insert = /INSERT INTO checkout_webhook_deliveries \(([^)]*)\)/.exec(code('lib/checkout/deliveries.ts'))?.[1] ?? ''
  check('delivery record (write): the one INSERT writes those columns and nothing else, and the host is the hostname only', insert.replace(/\s/g, '') === 'merchant_id,order_id,event_type,event_id,url_host,status_code,error,ms,attempt,round,manual' && /out\.host = target\.hostname/.test(code('lib/checkout/webhook.ts')), insert)

  // ── The paid webhook is signed and built exactly as on main ─────────
  const W = await import('../lib/checkout/webhook')
  const mainWebhook = onMain('lib/checkout/webhook.ts')
  const now = fnText(src('lib/checkout/webhook.ts'), 'buildDelivery')
  check('paid webhook: buildDelivery (the body and the signature header) is unchanged from origin/main', !!mainWebhook && !!now && fnText(mainWebhook, 'buildDelivery') === now, mainWebhook ? '' : 'origin/main not readable here')
  const paid = { id: 'evt_co_pin', type: WEBHOOK_EVENT, created: '2026-12-21T12:00:00.000Z', data: { id: 'co_pin', status: 'paid', amountUsdc: '40.00' } }
  const built = W.buildDelivery('whsec_pin', paid, 1_800_000_000)
  check('paid webhook: the body is the event as JSON, the event and delivery headers name it, and v1 = HMAC-SHA256(secret, "<t>.<body>")', built.body === JSON.stringify(paid) && built.headers['x-pantessa-event'] === 'checkout.order.paid' && built.headers['x-pantessa-delivery'] === 'evt_co_pin' && built.headers['x-pantessa-signature'] === `t=1800000000,v1=${createHmac('sha256', 'whsec_pin').update(`1800000000.${built.body}`).digest('hex')}`)
  const mainPay = onMain('lib/checkout/pay.ts')
  // One thing was added to pay.ts since (lib/checkout/changes, 2026-12-21): a held payout change whose time has come
  // is applied to the store's row before createOrder reads it. Those lines aside, the file is origin/main's.
  // And one more (lib/checkout/paid-mail, 2026-12-22): the owner's email, called once, straight AFTER fireWebhook in
  // upkeep. Its three lines are named here whole, so nothing else about them can change unseen.
  const MAIL_LINES = ["import { mailPaid } from './paid-mail'", "    // The owner's own notice (./paid-mail), after the webhook. Once an order, on its own clock, and it never throws.", '    await mailPaid(id)']
  const butHold = (t: string) => t.split('\n').filter((l) => !/applyDuePayout|A payout change that was HELD|snapshot below reads the row/.test(l) && !MAIL_LINES.includes(l)).join('\n')
  check('paid webhook: pay.ts (who fires it, and when) is as on origin/main, but for the held payout change applied before an order is made', !!mainPay && /deliver\(/.test(mainPay) && butHold(src('lib/checkout/pay.ts')) === butHold(mainPay))
  const fence = code('lib/checkout/webhook.ts')
  check('paid webhook: the fence before any send is still there (localhost only in a local drill, a public name otherwise, no redirect, a five-second limit)', /localUrlsOk\(env\) && isLocalDrillUrl\(target\)/.test(fence) && /webhookUrlOf\(url, \{\}\)\.ok/.test(fence) && /resolvesPublic\(target\.hostname\)/.test(fence) && /redirect: 'error'/.test(fence) && /AbortSignal\.timeout\(5000\)/.test(fence))

  // ── A link nobody could pay is refused when it is made ──────────────
  const L = await import('../lib/checkout/link-spec')
  const { MIN_ORDER_CENTS, MAX_ORDER_CENTS } = await import('../lib/checkout/spec')
  const THANKS = 'https://www.pantessa.com/pay/thanks'
  const mk = (amount: string, currency = 'USD', extra: Record<string, unknown> = {}, rate: number | null = null) => L.linkDraftOf({ title: 'A stay', amount, currency, ...extra }, false, {}, { thanksUrl: THANKS, usdPerEur: rate })
  const minText = (MIN_ORDER_CENTS / 100).toFixed(2)
  const maxText = (MAX_ORDER_CENTS / 100).toFixed(2)
  const under = (MIN_ORDER_CENTS - 1) / 100
  const over = (MAX_ORDER_CENTS + 1) / 100
  check(`link limits: ${under.toFixed(2)} and 0.50 are refused in a sentence, ${minText} and ${maxText} are made, ${over.toFixed(2)} is refused`, !mk(under.toFixed(2)).ok && !mk('0.50').ok && /too small/.test((mk('0.50') as { error: string }).error) && mk(minText).ok && mk(maxText).ok && !mk(over.toFixed(2)).ok && /too large/.test((mk(over.toFixed(2)) as { error: string }).error))
  check('link limits: a euro amount is weighed at the rate handed in (0.90 EUR at 1.20 is over the minimum, 0.80 EUR at 1.20 is not)', mk('0.90', 'EUR', {}, 1.2).ok === (Math.ceil(90 * 1.2) >= MIN_ORDER_CENTS) && !mk('0.80', 'EUR', {}, 1.2).ok === (Math.ceil(80 * 1.2) < MIN_ORDER_CENTS))
  const linksRoute = code('app/api/checkout/links/route.ts')
  check('link limits: the create route weighs every link through linkDraftOf with the thank-you page of linkOrigin, before anything is stored', /linkDraftOf\(body, !!who\.merchant\.quoteUrl, process\.env, \{ thanksUrl: thanksUrlOf\(origin\), usdPerEur: rate \}\)/.test(linksRoute) && linksRoute.indexOf('linkDraftOf(') < linksRoute.indexOf('checkoutPayLink.create'))

  // ── An empty return page is this site's own /pay/thanks and nothing else ──
  const empties = ['', '   ', null, undefined].map((s) => mk('40', 'USD', s === undefined ? {} : { successUrl: s }))
  check('return page: empty, blank, null or missing is stored as exactly the thank-you page handed in', empties.every((d) => d.ok && d.data.successUrl === THANKS), JSON.stringify(empties.map((d) => (d.ok ? d.data.successUrl : d.error))))
  const { linkOrigin } = await import('../lib/checkout/links')
  const { SITE_URL } = await import('../lib/site-url')
  check('return page: the origin is this site (SITE_URL) whatever host the request came in on; a local drill server only with CHECKOUT_LOCAL_URLS on http://localhost', linkOrigin(new URL('https://evil.example/api/checkout/links'), {}) === SITE_URL && linkOrigin(new URL('http://localhost:4845/x'), {}) === SITE_URL && linkOrigin(new URL('http://evil.example:4845/x'), { CHECKOUT_LOCAL_URLS: '1', NODE_ENV: 'development' }) === SITE_URL && L.thanksUrlOf(SITE_URL) === `${SITE_URL.replace(/\/+$/, '')}/pay/thanks`)
  check('return page: a given one still has to be https on a public name', !mk('40', 'USD', { successUrl: 'http://shop.example/done' }).ok && !mk('40', 'USD', { successUrl: 'https://localhost/done' }).ok && (mk('40', 'USD', { successUrl: 'https://shop.example/done' }) as { data: { successUrl: string } }).data.successUrl === 'https://shop.example/done')

  // ── The thank-you page reads only the public order ──────────────────
  const thanks = THANKS_FILES.map(code).join('\n')
  const fetches = [...thanks.matchAll(/fetch\(\s*([`'"][^`'"]*[`'"])/g)].map((m) => m[1])
  check('thank-you page: it reads one thing, /api/checkout/orders/<id>/public, and nothing else on any server', fetches.length === 1 && fetches[0] === '`/api/checkout/orders/${orderId}/public`' && !/\/api\/(?!checkout\/orders\/\$\{orderId\}\/public)/.test(thanks.replace(/`\/api\/checkout\/orders\/\$\{orderId\}\/public`/g, '')) && !/prisma|@\/lib\/db/.test(thanks), JSON.stringify(fetches))
  const thanksWords = THANKS_FILES.map(words).join('\n')
  check('thank-you page: it names no price, no fee, no payment company, nothing instant', !/\bfees?\b|stripe|paypal|square|adyen|coinbase commerce|instant|subscri|per month|\/mo\b|\$\s?\d/i.test(thanksWords), (thanksWords.match(/.{0,30}(\bfees?\b|stripe|instant|subscri|\$\s?\d).{0,30}/gi) ?? []).join(' || '))

  // ── The merchant read carries no secret ─────────────────────────────
  const merchantRoute = code('app/api/checkout/merchant/route.ts')
  const getBody = fnText(merchantRoute, 'GET') ?? ''
  const view = /const view = \(m: MerchantRow\) => \(\{([^}]*)\}\)/.exec(merchantRoute)?.[1] ?? ''
  check('merchant GET: the key is read as prefix and dates only; the store view has no secret; the answer never names webhookSecret, hash or a delivery body', /select: \{ prefix: true, createdAt: true, lastUsedAt: true \}/.test(getBody) && !/webhookSecret|secret/i.test(view) && !/webhookSecret|\.hash\b|hash: true|signature/.test(getBody) && /key: key \? \{ prefix: key\.prefix, createdAt: key\.createdAt\.toISOString\(\), lastUsedAt:/.test(getBody) && /testEvent = merchant \? \(lastTest \? \{ at: lastTest\.at, ok:/.test(getBody), view.trim().slice(0, 160))

  // ── The dashboard's words ───────────────────────────────────────────
  const dash = DASH_FILES.map((f) => ({ f, w: words(f) }))
  const banned = dash.flatMap(({ f, w }) => (w.match(/.{0,30}(stripe|instant|subscri|per month|\/mo\b|\bfees?\b|\$\s?\d|% fee|free\b).{0,30}/gi) ?? []).map((s) => `${f.split('/').pop()}: ${s}`))
  check('dashboard words: no price, no fee, no "Stripe", no "instant", no subscription, in any file of the dashboard', banned.length === 0, banned.slice(0, 4).join(' || '))
  // Re-pinned 2026-12-29 (squad stocks): StocksChoice.tsx is the choice itself. The settings mount it behind showStocks
  // and the first run behind stocksOffered; scripts/stocks-onboard-pins.ts holds both.
  const stocky = dash.flatMap(({ f, w }) => (/\b(stock|stocks|shares|tokenized)\b/i.test(w) ? [f.split('/').pop()] : []))
  const settings = code(`${DASH_DIR}/StoreSettings.tsx`)
  check('dashboard words: stock words live only in SETTINGS_STOCKS (drawn behind the server\'s switch or the store\'s own opt-in) and in an order paid in shares', stocky.every((f) => ['SetupWords.ts', 'StoreSettings.tsx', 'StocksChoice.tsx', 'OrdersPanel.tsx', 'SignalsShared.tsx', 'types.ts'].includes(String(f))) && /const showStocks = state\.stocksOffered === true \|\| m\.acceptStocks === true/.test(settings) && /\{showStocks \? \(/.test(settings) && !/\b(stock|shares)\b/i.test(words(`${DASH_DIR}/SetupFlow.tsx`) + words(`${DASH_DIR}/SetupNext.tsx`) + words(`${DASH_DIR}/KeysCard.tsx`) + words(`${DASH_DIR}/LinkForm.tsx`)), JSON.stringify(stocky))
  const setupWords = src(`${DASH_DIR}/SetupWords.ts`)
  const stockBlock = /export const SETTINGS_STOCKS = \{[\s\S]*?\n\}/.exec(setupWords)?.[0] ?? ''
  check('dashboard words: outside SETTINGS_STOCKS, the setup words say nothing of stocks', !/\b(stock|shares|tokenized)\b/i.test(setupWords.replace(stockBlock, '').replace(/^\s*\/\/.*$|\/\*\*[\s\S]*?\*\//gm, '')))
  // ── The first run's one question and its two ways ───────────────────
  const page = code('app/dashboard/checkout/page.tsx')
  const flow = code(`${DASH_DIR}/SetupFlow.tsx`)
  const next = code(`${DASH_DIR}/SetupNext.tsx`)
  const card = code(`${DASH_DIR}/KeysCard.tsx`)
  const W2 = await import('../components/dashboard/checkout/SetupWords')
  const linkStep = /\{m && run === 'link' \? \(([\s\S]*?)\) : null\}/.exec(page)?.[1] ?? ''
  check('first run: one question, two choices, and the answer is never sent: the store is made with a name and a payout address only', /\(\['links', 'site'\] as const\)\.map/.test(flow) && /body: JSON\.stringify\(\{ name: cleanName, payoutAddress: to \}\)/.test(flow) && (flow.match(/fetch\(/g) ?? []).length === 1)
  check('first run, links way: the webhook secret is dropped, the step is the page\'s own link maker, and it draws no key card', /setHookSecret\(way === 'site' \? secret : null\)/.test(page) && /setRun\(way === 'site' \? 'keys' : 'link'\)/.test(page) && /<LinksPanel merchant=\{m\} \/>/.test(linkStep) && !/KeysCard|hookSecret|SignalsPanel/.test(linkStep), linkStep.slice(0, 80))
  const linkWords = JSON.stringify([W2.FIRST_LINK, W2.SETUP.ways.links])
  check('first run, links way: its words name no key, no secret and no webhook', !/\bkeys?\b|secret|webhook/i.test(linkWords), linkWords.slice(0, 120))
  check('payout step: what the owner receives is said there, naming no service and promising no rate', /\{SETUP\.getTitle\}/.test(flow) && /\{SETUP\.getWhat\}/.test(flow) && /USDC, a digital dollar, in your own wallet on Base/.test(W2.SETUP.getWhat) && !/coinbase|kraken|binance|revolut|wise|\brate\b|1:1|instant|guarantee/i.test(W2.SETUP.getWhat))
  check('settled view: a links store (no key, no webhook address) is told of a key as optional and of no webhook line', /const linksOnly = !state\.key && !merchant\.webhookUrl/.test(next) && /if \(!linksOnly\) facts\.push\(\{ id: 'hook'/.test(next) && /if \(linksOnly\) facts\.push\(\{ id: 'key'[^\n]*optional: true/.test(next) && /const bare = !firstRun && !keyInfo && !anyShown && !hasHook/.test(card))
  check('header: stock words only when the store accepts them AND the server offers them', W2.takesStocks({ stocksOffered: true, merchant: { acceptStocks: true } }) && !W2.takesStocks({ stocksOffered: false, merchant: { acceptStocks: true } }) && !W2.takesStocks({ stocksOffered: true, merchant: { acceptStocks: false } }) && !W2.takesStocks({ stocksOffered: true, merchant: null }) && !W2.takesStocks(null) && /takesStocks\(state\) \? SETTINGS_STOCKS\.sub : SETUP\.sub/.test(page) && !/stock/i.test(W2.SETUP.sub))
  check('settled view: only the newest read of the store is believed, so an older one cannot undo a link just made', /const mine = \+\+newest\.current/.test(page) && (page.match(/mine !== newest\.current\) return/g) ?? []).length === 2 && /mine === newest\.current\) setLoad\('failed'\)/.test(page))
  const explains = dash.flatMap(({ f, w }) => (w.match(/webhook is a|message Pantessa sends|receives a message/gi) ?? []).map(() => f.split('/').pop()))
  check('dashboard words: what a webhook is, is explained in one place (the webhook messages panel)', new Set(explains).size === 1 && explains[0] === 'SignalsPanel.tsx', JSON.stringify(explains))

  const visibleMerchant = dash.flatMap(({ f, w }) => (w.match(/>[^<>{}]*\bmerchants?\b[^<>{}]*</gi) ?? []).map((s) => `${f.split('/').pop()}: ${s}`))
  check('dashboard words: the visible word is "store": no JSX text says "merchant"', visibleMerchant.length === 0, visibleMerchant.slice(0, 3).join(' || '))
}

// ── Served: the routes as a stranger and as an owner reach them ───────
export async function checkoutMerchantServedPins(check: Check, base: string): Promise<void> {
  const HDR = { 'x-yf-internal-run': '1' }
  const seed = (...args: string[]) => {
    const r = spawnSync('npx', ['tsx', 'scripts/checkout-merchant-drive-seed.ts', ...args], { encoding: 'utf8' })
    const line = (r.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop()
    if (!line) throw new Error(`seed ${args[0]} failed: ${(r.stderr ?? '').slice(-200)}`)
    return JSON.parse(line)
  }
  const KEY = `Bearer yf_${'1'.repeat(64)}`
  const FOREIGN = 'https://evil.example'
  const hit = async (path: string, method: string, headers: Record<string, string> = {}, body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { ...HDR, 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' })
    const text = await res.text()
    return { status: res.status, text }
  }
  // A stranger with a key (any key), and a key riding along with nothing else.
  const keyed = await Promise.all([hit('/api/checkout/merchant/webhook-test', 'POST', { authorization: KEY }, {}), hit('/api/checkout/merchant/deliveries', 'GET', { authorization: KEY }), hit('/api/checkout/merchant/deliveries', 'POST', { authorization: KEY }, { resend: `co_${'a'.repeat(24)}` })])
  check('served: webhook-test POST, deliveries GET and deliveries POST answer 403 to an Authorization header', keyed.every((r) => r.status === 403), keyed.map((r) => r.status).join(','))
  const anon = await Promise.all([hit('/api/checkout/merchant/webhook-test', 'POST', {}, {}), hit('/api/checkout/merchant/deliveries', 'GET')])
  check('served: signed out, both answer 401', anon.every((r) => r.status === 401), anon.map((r) => r.status).join(','))

  const owner = seed('--owner') as { owner: string; cookie: string }
  const cookie = { cookie: `yf_session=${owner.cookie}` }
  try {
    const own = { ...cookie, origin: base }
    const keyAndCookie = await hit('/api/checkout/merchant/webhook-test', 'POST', { ...own, authorization: KEY }, {})
    check('served: a key next to a valid session is still refused (403)', keyAndCookie.status === 403, String(keyAndCookie.status))
    const foreign = await Promise.all([hit('/api/checkout/merchant/webhook-test', 'POST', { ...cookie, origin: FOREIGN }, {}), hit('/api/checkout/merchant/deliveries', 'POST', { ...cookie, origin: FOREIGN }, { resend: `co_${'a'.repeat(24)}` })])
    check('served: a signed-in owner\'s session from a foreign origin is refused on both POSTs (403)', foreign.every((r) => r.status === 403 && /did not come from Pantessa/.test(r.text)), foreign.map((r) => r.status).join(','))
    const noStore = await hit('/api/checkout/merchant/webhook-test', 'POST', own, {})
    check('served: the same press from this site, with no store yet, is a plain 404 (the origin check passed, nothing was sent)', noStore.status === 404, `${noStore.status} ${noStore.text.slice(0, 80)}`)

    const made = await hit('/api/checkout/merchant', 'POST', own, { name: 'Casa dos Pins', payoutAddress: owner.owner })
    const secret = (JSON.parse(made.text) as { webhookSecret?: string }).webhookSecret ?? ''
    check('served: the owner opens a store from this site (the secret comes once, here)', made.status === 201 && /^whsec_/.test(secret), `${made.status} ${made.text.slice(0, 80)}`)
    const key = await hit('/api/keys', 'POST', own, { label: 'pins' })
    const keySecret = (/"(yf_[0-9a-f]{40,})"/.exec(key.text) ?? [])[1] ?? ''
    const read = await hit('/api/checkout/merchant', 'GET', cookie)
    const state = JSON.parse(read.text) as { key?: Record<string, unknown> | null; counts?: Record<string, number>; testEvent?: unknown; merchant?: Record<string, unknown> }
    check('served: the merchant GET carries key, counts and testEvent, and neither the webhook secret nor the key\'s secret is anywhere in it', read.status === 200 && !!state.key && Object.keys(state.key).sort().join() === 'createdAt,lastUsedAt,prefix' && !!state.counts && state.testEvent === null && !!secret && !read.text.includes(secret) && !!keySecret && !read.text.includes(keySecret) && !/webhookSecret|"hash"/.test(read.text), `${read.status} key=${JSON.stringify(state.key)} counts=${JSON.stringify(state.counts)} keyMade=${key.status}`)

    const tooSmall = await hit('/api/checkout/links', 'POST', own, { title: 'A stay', amount: '0.50', currency: 'USD' })
    const tooBig = await hit('/api/checkout/links', 'POST', own, { title: 'A stay', amount: '50000.01', currency: 'USD' })
    check('served: a link for 0.50 or for 50,000.01 is refused at creation with a sentence (400)', tooSmall.status === 400 && /too small/.test(tooSmall.text) && tooBig.status === 400 && /too large/.test(tooBig.text), `${tooSmall.status} ${tooBig.status}`)
    const link = await hit('/api/checkout/links', 'POST', own, { title: 'A stay', amount: '40', currency: 'USD', successUrl: '' })
    const l = JSON.parse(link.text) as { successUrl?: string; thanksPage?: boolean }
    const local = new URL(base).hostname
    check('served: a link with an empty return page is stored with this site\'s own /pay/thanks (the served origin only in a local drill), and says so', link.status === 201 && l.thanksPage === true && (l.successUrl === `${base}/pay/thanks` || l.successUrl === 'https://www.pantessa.com/pay/thanks') && !!local, `${link.status} ${l.successUrl}`)
    const thanks = await fetch(`${base}/pay/thanks?order=co_${'a'.repeat(24)}`, { headers: HDR })
    const html = await thanks.text()
    check('served: the thank-you page answers, is noindex, and names no price, fee or payment company', thanks.status === 200 && /noindex/.test(html) && !/stripe|\bfees?\b|subscri|instant/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), String(thanks.status))
  } finally {
    const c = seed('--clean', owner.owner)
    check('served: the throwaway owner\'s store, key and link were removed', c.merchants <= 1 && c.links <= 1, JSON.stringify(c))
  }
}

async function main() {
  if (existsSync('.env.local')) {
    for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '')
    }
  }
  let pass = 0
  let fail = 0
  const check: Check = (name, ok, extra = '') => {
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
    ok ? pass++ : fail++
  }
  await checkoutMerchantPins(check)
  if (process.env.BASE) await checkoutMerchantServedPins(check, process.env.BASE)
  console.log(`\ncheckout merchant pins: ${pass} passed, ${fail} failed${process.env.BASE ? '' : ' (served routes not walked: no BASE)'}`)
  process.exit(fail ? 1 : 0)
}
if (process.argv[1]?.endsWith('checkout-merchant-pins.ts')) void main()
