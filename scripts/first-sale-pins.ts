// The rules of the path from the home page to a first sale that no single part owns (squad first-sale, 2026-12-22).
// The parts have their own: first-sale-door-pins (the way in), first-sale-mail-pins (the paid email),
// checkout-merchant-pins (the first run), home-front-pins (the home). scripts/first-sale-drive.mjs presses it all.
//
//   npx tsx scripts/first-sale-pins.ts                                   read from source
//   BASE=http://localhost:<port> npx tsx scripts/first-sale-pins.ts      plus the served pages, signed out
import fs from 'node:fs'
import path from 'node:path'
import * as HERO from '../components/home/front/copy-hero'
import * as REST from '../components/home/front/copy-rest'
import * as STEPS from '../components/home/front/copy-start'
import * as CHECKOUT from '../app/checkout/copy'
import * as START from '../components/checkout/start/words'
import { FIRST_LINK, SETUP, SETUP_STEPS } from '../components/dashboard/checkout/SetupWords'
import { STORE_DASHBOARD_PATH, STORE_START_PATH } from '../lib/checkout/start-path'

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} first sale: ${name}${!ok && extra ? ` — ${extra}` : ''}`)
  if (ok) pass++
  else fail++
}
const code = (p: string) => fs.readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
const under = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? under(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []))
/** Every sentence a copy module can put on a page. */
const said = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(said) : [])

const FRONT = under('components/home/front')
const STARTS = [...under('app/start'), ...under('components/checkout/start')]

// ── Every door to a store ──
/** The opening tags of links in a file, with their component name. */
const links = (p: string) => (code(p).match(/<(?:LandingLink|SpineLink|Link|a)\b[^>]*>/g) ?? []).map((tag) => ({ p, tag }))
const doors = [...FRONT, 'app/checkout/page.tsx'].flatMap(links).filter(({ tag }) => /STORE_START_PATH|STORE_DASHBOARD_PATH|\/start\b|\/dashboard/.test(tag))
const target = (tag: string) => tag.match(/href=(?:\{([A-Z_]+)\}|"([^"]+)")/)
check(
  'every "open a store" link on the home front and on /checkout points at the start page or the store dashboard',
  doors.length >= 6 && doors.every(({ tag }) => ['STORE_START_PATH', 'STORE_DASHBOARD_PATH', STORE_START_PATH, STORE_DASHBOARD_PATH].includes(target(tag)?.[1] ?? target(tag)?.[2] ?? '')),
  doors.map((d) => `${d.p}: ${target(d.tag)?.[0]}`).join(' | '),
)
check(
  'none of them is a SpineLink, which would open the general sign-in over the page instead of the start page',
  doors.length > 0 && doors.every(({ tag }) => !tag.startsWith('<SpineLink')),
  doors.filter((d) => d.tag.startsWith('<SpineLink')).map((d) => d.p).join(),
)
const spineHrefs = [...FRONT, 'app/checkout/page.tsx'].flatMap(links).filter(({ tag }) => tag.startsWith('<SpineLink')).map(({ tag }) => tag.match(/href=\{?([^\s>]+)/)?.[1] ?? '')
check(
  "the front's one SpineLink is the chart door, and /checkout's one is its key list, which draws the store's entry as a plain link first",
  spineHrefs.every((h) => h.startsWith('`/t/') || h === 'k.href}') && /k\.href === STORE_DASHBOARD_PATH && k\.link \? \(\s*(?:\/\/.*\s*)?<Link /.test(code('app/checkout/page.tsx')),
  `${spineHrefs.join(' ')} · ${said(CHECKOUT.CHECKOUT_KEYS).filter((s) => s.startsWith('/')).join(' ')}`,
)
for (const [name, words] of [['home', STEPS.START.door], ['/checkout', CHECKOUT.CHECKOUT_STORY.go], ['hero', HERO.HERO_COPY.go]]) check(`the button reads the same on every page (${name})`, words === 'Start taking payments')

// ── The links way never makes a key ──
const page = code('app/dashboard/checkout/page.tsx')
const linkStep = page.match(/\{m && run === 'link' \? \(([\s\S]*?)\) : null\}\s*\{m && run === 'keys'/)?.[1] ?? ''
const mint = /\/api\/keys|generateKey|KeysCard|HookSecret|whsec_/
check('the links way draws the link maker and neither makes nor draws a key or a webhook secret', /<LinksPanel /.test(linkStep) && !mint.test(linkStep))
check('the store it opens drops the webhook secret at once: only the site way keeps it to show', /setHookSecret\(way === 'site' \? secret : null\)/.test(page) && /setRun\(way === 'site' \? 'keys' : 'link'\)/.test(page))
check(
  'nothing the links way is built from can ask for a key, and neither can the routes it calls',
  ['LinksPanel', 'LinkForm', 'LinkMade', 'LinkList', 'SetupFlow', 'SetupNext'].every((f) => !/\/api\/keys|generateKey/.test(code(`components/dashboard/checkout/${f}.tsx`))) &&
    !/\/api\/keys/.test(page) &&
    !/generateKey|apiKey\.create/.test(code('app/api/checkout/links/route.ts') + code('app/api/checkout/merchant/route.ts')),
)

// ── The paid email ──
const MAILS = /\bwe(?:'ll|’ll| will| also)? e-?mail\b|\be-?mails? you\b|\b(?:get|receive|sends? you)\b[^.]{0,30}\be-?mail\b(?! address)|\bby e-?mail when\b/i
const publicWords = [...said(HERO), ...said(REST), ...said(STEPS), ...said(CHECKOUT), code('app/checkout/page.tsx'), ...FRONT.filter((p) => p.endsWith('.tsx')).map(code)]
check('the check below reads the sentence it is about', MAILS.test(FIRST_LINK.madeMail) && MAILS.test('You get an email when it is paid.'))
check('the home and /checkout never say an email is sent: a wallet sign-in has no address to send one to', publicWords.every((s) => !MAILS.test(s)), publicWords.map((s) => s.match(MAILS)?.[0]).filter(Boolean).join(' | '))
check('the dashboard says it only when an address is on file', /emailOnFile \? FIRST_LINK\.madeMail : ''/.test(page))
const callers = ['app', 'lib', 'components'].flatMap(under).filter((p) => p !== path.join('lib', 'checkout', 'paid-mail.ts')).flatMap((p) => (fs.readFileSync(p, 'utf8').includes('mailPaid') ? (code(p).match(/\bmailPaid\(/g) ?? []).map(() => p) : []))
const pay = code('lib/checkout/pay.ts')
check('mailPaid is called from one place, lib/checkout/pay.ts, on the line after the webhook', callers.join() === path.join('lib', 'checkout', 'pay.ts') && /await fireWebhook\(id\)\s*await mailPaid\(id\)/.test(pay), callers.join())

// ── Words ──
const BANNED: [string, RegExp][] = [
  ['a fee', /\bfees?\b/i],
  ['free, as a price', /\bfree\b/i],
  ['pricing', /\bpricing\b|\bper month\b|\ba month\b|\d\s?%/i],
  ['a count of stores', /\b\d[\d,]*\+? (?:stores|shops|merchants|businesses|customers|payments)\b|\b(?:hundreds|thousands) of\b/i],
  ['instant', /\binstant(?:ly)?\b/i],
  ['another payment company', /\bstripe\b|\bpaypal\b|\bklarna\b/i],
  ['the old name', /yeetful/i],
  ['recurring', /\brecurring\b|\bsubscriptions?\b/i],
  ['merchant', /\bmerchants?\b/i],
]
/** What a file can draw: its strings and its JSX text, without imports, class names, hrefs and code. */
const drawn = (p: string) => code(p).replace(/^import .*$/gm, '').replace(/\{merchant\}/g, '')
for (const [name, files, copy] of [['app/start and components/checkout/start', STARTS, said(START)], ['components/home/front', FRONT, [...said(HERO), ...said(REST), ...said(STEPS)]]] as const) {
  const text = [...files.filter((p) => p.endsWith('.tsx')).map(drawn), ...copy.map((s) => s.replace(/\{merchant\}/g, ''))].join('\n')
  const bad = BANNED.flatMap(([n, re]) => (text.match(re) ? [`${n}: ${text.match(re)?.[0]}`] : []))
  check(`${name}: no price, fee, count of stores or banned word`, text.length > 500 && bad.length === 0, bad.join(' | '))
}

// ── The drawings say what the real screens say ──
const same: [string, string, string][] = [
  ['the name step', STEPS.SHOT_NAME.title, SETUP.nameTitle],
  ['its field', STEPS.SHOT_NAME.label, SETUP.nameLabel],
  ['the question', STEPS.SHOT_NAME.ask, SETUP.wayTitle],
  ['the links choice', STEPS.SHOT_NAME.links, SETUP.ways.links.title],
  ['the site choice', STEPS.SHOT_NAME.site, SETUP.ways.site.title],
  ['the payout step', STEPS.SHOT_PAYOUT.title, SETUP.payoutTitle],
  ['its button', STEPS.SHOT_PAYOUT.submit, SETUP.create],
  ['the made link', STEPS.SHOT_LINK.title, FIRST_LINK.madeTitle],
  ['the second step', STEPS.START_STEPS[1].title, SETUP_STEPS.links[0]],
  ['the third step', STEPS.START_STEPS[2].title, SETUP_STEPS.links[1]],
]
const off = same.filter(([, a, b]) => a !== b)
check("the home's drawings use the first run's own names for its steps, its question and its buttons", off.length === 0, off.map(([n, a, b]) => `${n}: "${a}" / "${b}"`).join(' | '))
check("the drawn link's button is the real one's", code('components/dashboard/checkout/LinkMade.tsx').includes(`'${STEPS.SHOT_LINK.copy}'`))

// ── Served, signed out ──
async function served(base: string) {
  const H = { 'x-yf-internal-run': '1' }
  const get = async (p: string) => {
    const r = await fetch(base + p, { headers: H })
    return { status: r.status, html: await r.text() }
  }
  const home = await get('/')
  const from = home.html.indexOf('mkt-frame__front')
  const to = home.html.indexOf('id="market"')
  const front = home.html.slice(from, to > from ? to : undefined)
  check('served /: three buttons to /start in the front, and no link there to the dashboard', home.status === 200 && from > 0 && (front.match(/<a\b[^>]*href="\/start"/g) ?? []).length === 3 && !/<a\b[^>]*href="\/dashboard/.test(front), `${(front.match(/<a\b[^>]*href="\/start"/g) ?? []).length}`)
  const co = await get('/checkout')
  check('served /checkout: its main button goes to /start', co.status === 200 && /<a\b[^>]*href="\/start"[^>]*>[^<]*Start taking payments/.test(co.html))
  const start = await get(STORE_START_PATH)
  check('served /start: 200, one h1', start.status === 200 && (start.html.match(/<h1\b/g) ?? []).length === 1, String(start.status))
  const shut = await Promise.all([
    fetch(`${base}/api/checkout/links`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: '{"title":"x y","amount":"40","currency":"USD"}' }),
    fetch(`${base}/api/checkout/merchant`, { method: 'PATCH', headers: { ...H, 'content-type': 'application/json' }, body: '{"paidEmail":false}' }),
  ])
  check('served: a stranger can neither make a link nor change the email setting', shut.every((r) => r.status === 401 || r.status === 403), shut.map((r) => r.status).join())
}

void (async () => {
  const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
  if (BASE) await served(BASE)
  console.log(`\nfirst-sale pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served half not run: no BASE)'}`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
