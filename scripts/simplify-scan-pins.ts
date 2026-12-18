// Squad simplify, lane scan (2026-12-18): the public site follows Pantessa Checkout and the one secret key.
//
//   npx tsx scripts/simplify-scan-pins.ts            (source pins)
//   BASE=http://localhost:<port> npx tsx scripts/simplify-scan-pins.ts   (+ the served pages)
//
// What is pinned:
//   · the landing tour's Build side is the Checkout flow, and every block is read from the code that serves it
//     (the order route, createOrder's fields, the answer's keys, the webhook signature RUN against buildDelivery);
//   · the footer and the tour no longer send anyone to the agent desk; developer doors point at Checkout;
//   · the pricing FAQ's own-key lines name the Anthropic key (an "API key" is now Pantessa's one secret key);
//   · the blog no longer sells the old agent-payments pitch (x402 expense accounts).
import { createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

type Check = (name: string, ok: boolean, extra?: string) => void

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')

export async function simplifyScanPins(check: Check): Promise<void> {
  const S = await import('../components/home/tour/sides/b/snippets')
  const { meta: build } = await import('../lib/home-tour/build')
  const spec = await import('../lib/checkout/spec')
  const hook = await import('../lib/checkout/webhook')

  // ── The order call ──
  const route = read('app/api/checkout/orders/route.ts')
  const pay = read('lib/checkout/pay.ts')
  const auth = read('lib/checkout/auth.ts')
  const createOrderSrc = pay.slice(pay.indexOf('export async function createOrder'), pay.indexOf('export async function createOrder') + 4000)
  check(
    'scan (build): the order snippet POSTs the real route with the Bearer secret key the merchant door reads',
    S.ORDER_SNIPPET.includes('https://www.pantessa.com/api/checkout/orders') && /export async function POST/.test(route) && /merchantCaller\(req\)/.test(route) && S.ORDER_SNIPPET.includes('Authorization: Bearer ') && /Bearer yf_/.test(auth),
  )
  const bodyJson = S.ORDER_SNIPPET.slice(S.ORDER_SNIPPET.indexOf("-d '") + 4, S.ORDER_SNIPPET.lastIndexOf("'"))
  let body: Record<string, unknown> | null = null
  try {
    body = JSON.parse(bodyJson)
  } catch {
    body = null
  }
  check(
    'scan (build): the order body is valid JSON, its fields are exactly ORDER_FIELDS, and createOrder reads every one of them',
    !!body && Object.keys(body).join(',') === S.ORDER_FIELDS.join(',') && S.ORDER_FIELDS.every((f) => createOrderSrc.includes(`body.${f}`)),
    body ? Object.keys(body).join(',') : 'not JSON',
  )
  check(
    'scan (build): the sample order passes the real rules (amount in cents, currency, reference, https return addresses)',
    !!body &&
      spec.centsOf(body.amount) === 12050 &&
      spec.currencyOf(body.currency) === 'USD' &&
      spec.referenceOf(body.reference).ok &&
      spec.returnUrlOf(body.successUrl, {}).ok &&
      spec.returnUrlOf(body.cancelUrl, {}).ok &&
      (spec.centsOf(body.amount) ?? 0) >= spec.MIN_ORDER_CENTS,
  )
  check(
    'scan (build): no snippet carries a field for a receiving address (an order pays the merchant\'s payout address)',
    !/payTo|payout|recipient|"to"\s*:|address/i.test(S.ORDER_SNIPPET),
  )

  // ── The answer and the pay page ──
  const answerLine = /return json\(\{ (id: o\.id[^}]*)\}, 201\)/.exec(route)?.[1] ?? ''
  const routeKeys = answerLine.split(',').map((p) => p.trim().split(':')[0]).filter(Boolean)
  const answer = JSON.parse(S.ORDER_ANSWER_SNIPPET) as Record<string, unknown>
  check(
    'scan (build): the answer block\'s keys are the POST route\'s own, in its order',
    routeKeys.join(',') === S.ORDER_ANSWER_KEYS.join(',') && Object.keys(answer).join(',') === S.ORDER_ANSWER_KEYS.join(','),
    routeKeys.join(','),
  )
  check(
    'scan (build): the answer\'s url is the pay page merchantOrder writes (/pay/<id>), its id an order id, its status open',
    /url: `\$\{origin\}\/pay\/\$\{o\.id\}`/.test(read('lib/checkout/spec.ts')) && answer.url === 'https://www.pantessa.com/pay/co_…' && String(answer.id).startsWith('co_') && /id: `co_\$\{mintSlug/.test(pay) && answer.status === 'open',
  )

  // ── The webhook: run the snippet against a real delivery ──
  const fnSrc = S.VERIFY_SNIPPET.replace(/^import .*\n/m, '').replace('export function verify', 'function verify') + '\nreturn verify'
  const verify = new Function('createHmac', 'timingSafeEqual', 'Buffer', fnSrc)(createHmac, timingSafeEqual, Buffer) as (b: string, h: string, s: string) => boolean
  const secret = hook.mintWebhookSecret()
  const now = Math.floor(Date.now() / 1000)
  const d = hook.buildDelivery(secret, { id: 'evt_co_test', type: spec.WEBHOOK_EVENT }, now)
  const stale = hook.buildDelivery(secret, { id: 'evt_co_test', type: spec.WEBHOOK_EVENT }, now - 3600)
  check(
    'scan (build): the verify snippet accepts a real buildDelivery, and refuses a wrong secret, a changed body and an hour-old delivery',
    verify(d.body, d.headers['x-pantessa-signature'], secret) &&
      !verify(d.body, d.headers['x-pantessa-signature'], hook.mintWebhookSecret()) &&
      !verify(d.body.replace('evt_co_test', 'evt_co_tesT'), d.headers['x-pantessa-signature'], secret) &&
      !verify(stale.body, stale.headers['x-pantessa-signature'], secret),
  )
  const webhookTab = S.BUILD_TABS.find((t) => t.id === 'webhook')
  check(
    'scan (build): the webhook tab names the real event and header; the event id is the same on every retry (evt_<order id>)',
    !!webhookTab && webhookTab.says.includes(spec.WEBHOOK_EVENT) && S.VERIFY_SNIPPET.includes('x-pantessa-signature') && 'x-pantessa-signature' in d.headers && /id: `evt_\$\{o\.id\}`/.test(read('lib/checkout/spec.ts')),
  )

  // ── The side and its doors ──
  check(
    'scan (build): three tabs in order (order, pay, webhook) with short labels that fit a phone row',
    S.BUILD_TABS.map((t) => t.id).join(',') === 'order,pay,webhook' && S.BUILD_TABS.every((t) => t.label.length <= 9),
  )
  const doors = build.doors.map((x) => x.href)
  check(
    'scan (build): the Build side leads with Checkout: primary door /docs/checkout (a plain docs link: the tour\'s one sign-in door stays the wallet); nothing points at the desk',
    build.doors[0]?.href === '/docs/checkout' && build.doors[0]?.kind === 'primary' && !doors.some((h) => h.startsWith('/dashboard')) && !doors.some((h) => /desk/.test(h)) && build.line.length <= 64,
    doors.join(' '),
  )
  const newCopy = [build.claim, build.line, build.body, ...build.facts, ...S.BUILD_TABS.flatMap((t) => [t.says, ...t.points])].join(' ')
  check('scan (copy): the new Build copy has no em dash and never says Yeetful', !/—|yeetful/i.test(newCopy))

  // ── The footer ──
  const footer = read('components/Footer.tsx')
  check(
    'scan (footer): no footer link to the agent desk; the developer group is "Developers" and offers "Take a payment" → /docs/checkout',
    !/href: '\/desk'/.test(footer) && !/Agent Desk/.test(footer) && /title: 'Developers'/.test(footer) && /\{ label: 'Take a payment', href: '\/docs\/checkout' \}/.test(footer) && !/Claude Wizards/.test(footer),
  )

  // ── Pricing and the blog ──
  const pricing = read('app/pricing/copy.ts')
  check(
    'scan (pricing): the FAQ\'s own-key lines name the Anthropic key, never a bare "your own API key" / "my API key"',
    /your own Anthropic API key\./.test(pricing) && /Is my Anthropic API key safe with you\?/.test(pricing) && !/own API key\.|my API key safe/.test(pricing),
  )
  const blog = read('app/blog/page.tsx') + read('app/blog/rss.xml/route.ts')
  check('scan (blog): the blog\'s description no longer sells x402 expense accounts or the control plane', !/expense account|control plane|spend-controlled x402/i.test(blog))

  // ── No public landing surface links the desk ──
  const landing = ['components/home/tour/sides/Build.tsx', 'components/home/ClosingDoors.tsx', 'lib/home-tour/build.ts', 'components/Footer.tsx'].map(read).join('\n')
  check('scan (doors): the landing\'s Build panel, closing doors and footer carry no /desk or /docs/desk link', !/['"]\/desk['"]|\/docs\/desk/.test(landing))
}

/** The served pages: no page error to see from here, but the HTML must say the new words and no old ones. */
export async function simplifyScanServedPins(check: Check, base: string): Promise<void> {
  const headers = { 'x-yf-internal-run': '1' }
  const get = async (p: string) => {
    const r = await fetch(`${base}${p}`, { headers }).catch(() => null)
    return { ok: !!r && r.ok, status: r?.status ?? 0, html: r ? await r.text() : '' }
  }
  const home = await get('/')
  check(
    'scan (served /): 200, the Build side\'s line is in the HTML, the footer offers Take a payment, and no footer link goes to /desk',
    home.ok && home.html.includes('One order call, a hosted pay page, a signed webhook.') && home.html.includes('href="/docs/checkout"') && !/<footer class="footer"[\s\S]*href="\/desk"/.test(home.html),
    `status ${home.status}`,
  )
  const pricing = await get('/pricing')
  check('scan (served /pricing): 200 and the FAQ names the Anthropic key', pricing.ok && pricing.html.includes('Is my Anthropic API key safe with you?'), `status ${pricing.status}`)
  const story = await get('/story')
  check('scan (served /story): 200', story.ok, `status ${story.status}`)
  const blog = await get('/blog')
  check('scan (served /blog): 200 and no control-plane pitch', blog.ok && !/expense accounts|CONTROL PLANE/.test(blog.html), `status ${blog.status}`)
  const desk = await fetch(`${base}/desk`, { headers, redirect: 'manual' }).catch(() => null)
  check('scan (served /desk): the desk page still answers by URL (rule 1: removed from navigation, not from the wire)', !!desk && desk.status < 400, `status ${desk?.status ?? 0}`)
}

// ── On its own ──
if (process.argv[1]?.endsWith('simplify-scan-pins.ts')) {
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
    await simplifyScanPins(check)
    const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
    if (BASE) await simplifyScanServedPins(check, BASE)
    console.log(`\nsimplify scan pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served pages not walked: no BASE)'}\n`)
    process.exit(fail ? 1 : 0)
  })().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
