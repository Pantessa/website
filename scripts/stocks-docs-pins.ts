// The tokenized-stocks guide (/docs/checkout/stocks), the stocks section of /checkout/install.md, and the links to
// the guide (2026-12-29).
//
//   npx tsx scripts/stocks-docs-pins.ts                                       source pins: words, snippets compiled and run
//   SDK_DIR=<a checkout of the pantessa package> npx tsx scripts/…            also compiles the snippets that use its helpers
//   BASE=http://localhost:<port> EXPECT_STOCKS=on|off [CDP_PORT=9682] [SHOTS=<dir>] npx tsx scripts/…
//                                                                             plus the served pages, and a browser at 390 and 1440
//
// The served half needs a local `next start` started with (EXPECT_STOCKS=on) or without (off) CHECKOUT_STOCK_SOURCES=1.
// /docs/checkout is drawn at build time, so build with the same setting the server runs with.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import * as nodeCrypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import ts from 'typescript'
import { encodeFunctionData, erc20Abi } from 'viem'
import { checkoutInstallDoc } from '../app/checkout/install-doc'
import { CHECKOUT_STOCKS_GUIDE } from '../app/checkout/copy'
import { SNIPPET_VERIFY } from '../app/checkout/snippets'
import { GUIDE_SAMPLES, GUIDE_SAMPLE_OBJECTS } from '../app/docs/checkout/stocks/samples'
import * as SNIPPETS from '../app/docs/checkout/stocks/snippets'
import { STOCKS_GUIDE, STOCKS_GUIDE_OFF, STOCKS_HELPERS_FROM } from '../app/docs/checkout/stocks/words'
import { signWebhook } from '../lib/broker-webhook'
import { MIN_LEG_USD, STOCK_NOTICE } from '../lib/checkout/funding'
import { SAMPLE_SHARES_PAID_EVENT, SAMPLE_STORE } from '../lib/checkout/samples'
import { FUNDING_CEILING_SECONDS, WEBHOOK_EVENT, stockSourcesOn } from '../lib/checkout/spec'
import { DIRECT_GAS_FLOOR_USD, DIRECT_NOTICE, LATE_SCAN_MS, MAX_DIRECT_LEGS, MAX_QUOTES, MIN_DIRECT_USD, STOCK_CHAIN_ID, STOCK_CHAIN_LABEL } from '../lib/checkout/stock-direct'
import { STORE_STOCKS_KEYS, STORE_VIEW_KEYS } from '../lib/checkout/store-view'

let pass = 0
let fail = 0
const notes: string[] = []
const check = (name: string, ok: boolean, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} stocks-docs: ${name}${!ok && extra ? ` — ${extra}` : ''}`)
  if (ok) pass++
  else fail++
}
const note = (words: string) => {
  notes.push(words)
  console.log(`ℹ️  stocks-docs: ${words}`)
}
const src = (p: string) => fs.readFileSync(p, 'utf8')
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const PAGE = 'app/docs/checkout/stocks/page.tsx'
const SNIPPET_FILE = 'app/docs/checkout/stocks/snippets.ts'
const SAMPLES_FILE = 'app/docs/checkout/stocks/samples.ts'
const { STOCKS_SNIPPETS } = SNIPPETS
const byName = (name: string) => STOCKS_SNIPPETS.find((s) => s.name === name)!.code

/** A word that names stocks at all: none of these may be served while the switch is off. */
const STOCK_WORD = /\bstocks?\b|\bshares?\b|\bAAPL\b|\bTSLA\b|\bNVDA\b|\bSPY\b|Robinhood|tokeni[sz]ed/i
/** What these pages never say: a price or a fee, a count, a promise of speed, billing that repeats, another payment company, a partnership, the old name, a promise. */
const NEVER: [string, RegExp][] = [
  ['a fee', /\bfees?\b/i],
  ['free, as a price', /\bfree\b/i],
  ['pricing', /\bpricing\b|\bper month\b|\ba month\b|\d\s?%/i],
  ['a count', /\b\d[\d,]*\+? (?:stores|shops|merchants|businesses|customers|payments)\b|\b(?:hundreds|thousands) of\b/i],
  ['instant', /\binstant(?:ly)?\b|\bat once\b/i],
  ['another payment company', /\bstripe\b|\bpaypal\b|\bklarna\b|\bsquare\b|\bshopify\b|\bvisa\b|\bmastercard\b/i],
  ['a partnership', /\bpartner(?:s|ship|ed)?\b|\bofficial\b|\bbacked by\b/i],
  ['the old name', /yeetful/i],
  ['billing that repeats', /\brecurring\b|\bsubscri/i],
  ['merchant', /\bmerchants?\b/i],
  ['a promise or advice', /\bguarantee|\bwe recommend\b|\byou should (?:buy|sell|hold)\b|\bprofit\b|\breturns\b|\btax-free\b/i],
  ['an em dash', /—/],
]
/** The id the docs put on a heading in the browser (components/DocsHeadingAnchors): the page's own ids must be the same, or a link to one breaks. */
const slugOf = (text: string) => text.toLowerCase().trim().replace(/[^\w\s-]/g, '').replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
const neverIn = (text: string) => NEVER.flatMap(([n, re]) => (re.test(text) ? [`${n}: "${text.match(re)?.[0]}"`] : []))

// ── Compile and run a snippet ───────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stocks-docs-pins-'))
const ROOT = process.cwd()
/** Compile snippets as files of one small project, under `strict`. Returns the errors. */
function compile(files: Record<string, string>, paths: Record<string, string[]>): string[] {
  const dir = fs.mkdtempSync(path.join(tmp, 'tsc-'))
  const names = Object.entries(files).map(([name, text]) => {
    const p = path.join(dir, name)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, text)
    return p
  })
  const program = ts.createProgram(names, {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: ['node'],
    typeRoots: [path.join(ROOT, 'node_modules/@types')],
    skipLibCheck: true,
    baseUrl: dir,
    paths,
  })
  return ts.getPreEmitDiagnostics(program).map((d) => `${d.file ? path.basename(d.file.fileName) : ''}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`)
}
/** A TypeScript snippet as a CommonJS module, run with `globals` in reach. Returns its exports. */
function run(tsCode: string, globals: Record<string, unknown> = {}): Record<string, any> {
  const js = ts.transpileModule(tsCode, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
  const exports: Record<string, any> = {}
  new Function('exports', 'process', ...Object.keys(globals), js)(exports, process, ...Object.values(globals))
  return exports
}

async function sourcePins() {
  const page = code(PAGE)
  const body = page.slice(page.indexOf('export default function'))
  const prose = body.replace(/\{[^{}]*\}/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&rsquo;/g, "'").replace(/&[lr]dquo;|&quot;/g, '"').replace(/\s+/g, ' ')

  // ── The page's names, and the switch ──
  check('the guide is at /docs/checkout/stocks, its page file is there, and its titles fit (60 / 160) in both states', STOCKS_GUIDE.path === '/docs/checkout/stocks' && STOCKS_GUIDE.slug === 'checkout/stocks' && fs.existsSync(PAGE) && STOCKS_GUIDE.seoTitle.length <= 60 && STOCKS_GUIDE.description.length <= 160 && STOCKS_GUIDE_OFF.seoTitle.length <= 60 && STOCKS_GUIDE_OFF.description.length <= 160, `${STOCKS_GUIDE.seoTitle.length}/${STOCKS_GUIDE.description.length} ${STOCKS_GUIDE_OFF.seoTitle.length}/${STOCKS_GUIDE_OFF.description.length}`)
  check('the page is drawn on each request and asks the switch first: off is one screen, returned before anything else', /export const dynamic = 'force-dynamic'/.test(page) && /export default function CheckoutStocksGuide\(\) \{\s*if \(!stockSourcesOn\(\)\) return <SwitchedOff \/>/.test(page))
  const off = page.slice(page.indexOf('function SwitchedOff'), page.indexOf('export default function'))
  check('the switched-off screen has one h1, no code, no sample and no field name', (off.match(/<h1/g) ?? []).length === 1 && !/<pre|<code|SNIPPET|GUIDE_SAMPLES|paidWith|received/.test(off) && /STOCKS_GUIDE_OFF\.lead/.test(off) && /built and switched off on this server/.test(STOCKS_GUIDE_OFF.lead))
  check('switched off, the page asks not to be indexed; switched on, it does not', /\.\.\.\(on \? \{\} : \{ robots: \{ index: false, follow: true \} \}\)/.test(page))
  check('the guide has exactly one h1 in each state', (body.match(/<h1/g) ?? []).length === 1)

  const heads = [...body.matchAll(/<h[23] id="([\w-]+)">([^<{]*)<\/h[23]>/g)].map((m) => ({ id: m[1], text: m[2].replace(/&rsquo;/g, '’') }))
  const hrefs = [...body.matchAll(/href="#([\w-]+)"/g)].map((m) => m[1])
  check('every heading id on the guide is the id the docs give that heading in the browser, and every link to a place on the page names one of them', heads.length === 14 && (body.match(/<h[23] id=/g) ?? []).length === heads.length && heads.every((h) => h.id === slugOf(h.text)) && hrefs.length >= 2 && hrefs.every((h) => heads.some((x) => x.id === h)) && /slugify/.test(src('components/DocsHeadingAnchors.tsx')), heads.filter((h) => h.id !== slugOf(h.text)).map((h) => h.id).join(','))

  // ── The two things never blur ──
  const table = body.slice(body.indexOf('<table data-stocks-two-ways>'), body.indexOf('</table>'))
  check('a table early on the page sets the two ways side by side: who switches it on, what the buyer does, what arrives, where, paidWith, received, the records', body.indexOf('<table data-stocks-two-ways>') > 0 && body.indexOf('<table data-stocks-two-ways>') < body.indexOf('<h2 id="what-the-buyer-sees-and-needs">') && ['Who switches it on', 'What the buyer does', 'What arrives', 'Where', '>paidWith</code>', '>received</code>', 'What your records say', '<th>Sold for USDC</th>', '<th>Shares as they are</th>', '<code>usdc</code>', '<code>stock</code>'].every((w) => table.includes(w)))
  check('the words are the contract\'s: "sold for USDC in the buyer\'s own wallet", "shares as they are", "tokenized stocks"; "stock tokens" only as the dashboard\'s own label', /sold for USDC in the buyer's own wallet/.test(prose) && /shares as they are/.test(prose) && /tokenized stocks/.test(prose) && !/stock tokens/i.test(prose) && /\{SETTINGS_STOCKS\.title\}/.test(body))
  check('the two notices on the page are the pay page\'s own strings', /data-stocks-notice="sold">\{STOCK_NOTICE\}/.test(body) && /data-stocks-notice="shares">\{DIRECT_NOTICE\}/.test(body) && /taxable event/.test(STOCK_NOTICE) && /taxable event/.test(DIRECT_NOTICE))
  const taxSentences = prose.split(/(?<=[.?!])\s+/).filter((s) => /\btax/i.test(s))
  check('tax is said once in the page\'s own words: it can be a taxable event for the buyer, and the store asks its own accountant', taxSentences.length === 1 && /can be a taxable event for the buyer/.test(taxSentences[0]) && /your own accountant/.test(prose), taxSentences.join(' | '))

  // ── Numbers and names come from the code ──
  const typed = ['45 minutes', '30 minutes', '15 minutes', 'up to 4', 'four', String(STOCK_CHAIN_ID), '50,000', 'Robinhood', 'checkout.order.paid', 'checkout.test', 'blockscout'].filter((t) => prose.includes(t))
  check('the page types no limit, chain or event name by hand', typed.length === 0, typed.join(','))
  check('the numbers the page derives are the code\'s (4 holdings, 6 share prices an order, $1 smallest holding, $5 smallest sale, 45 minutes, 30 minutes of looking)', MAX_DIRECT_LEGS === 4 && MAX_QUOTES === 6 && MIN_DIRECT_USD === 1 && MIN_LEG_USD.stock === 5 && FUNDING_CEILING_SECONDS / 60 === 45 && LATE_SCAN_MS / 60_000 === 30 && ['MAX_DIRECT_LEGS', 'MAX_QUOTES', 'MIN_DIRECT_USD', 'MIN_LEG_USD.stock', 'FUND_MINUTES', 'LATE_MINUTES', 'STOCK_CHAIN_ID', 'STOCK_CHAIN_LABEL'].every((c) => body.includes(`{${c}}`)))
  const direct = src('lib/checkout/stock-direct-server.ts')
  // Re-pinned 2026-12-29 (review M2): "about a cent covers it" was false against the floors. The page now says a few cents,
  // under a dollar is plenty, for BOTH ways; the code refuses a share row under DIRECT_GAS_FLOOR_USD and keeps a reserve when selling.
  const fundingSrc = src('lib/checkout/funding.ts')
  check('what the page says of time and gas is the code\'s: 90 seconds must be left; a few cents of ETH, under a dollar, for both ways', /expiresAt\.getTime\(\) - Date\.now\(\) < 90_000/.test(direct) && /at least 90 seconds must be left/.test(prose) && /a few cents covers it/.test(direct) && DIRECT_GAS_FLOOR_USD >= 0.02 && DIRECT_GAS_FLOOR_USD < 1 && /stockChain \? 0\.3 : 4/.test(fundingSrc) && !/[Aa]bout a cent/.test(prose) && (prose.match(/a few cents, and under a dollar is plenty/g) ?? []).length === 2 && /for this way too/.test(prose) && /cannot sell them for USDC there either/.test(prose))
  check('what the page says of the payout address is the code\'s check: contract code on Base and none on the stock chain is refused, at the opt-in and before a share payment', /const ok = !has\(onBase\) \|\| has\(onStock\)/.test(direct) && /payeeCanHold\(order\.payoutAddress, env\)/.test(direct) && /payeeCanHold\(payoutTo \?\? merchant\.payoutAddress\)/.test(src('app/api/checkout/merchant/route.ts')) && /contract code on Base and none on/.test(prose))
  check('a late transfer is what the code does: found after the time ran out, marked late, and the order paid', /late \? \{ late: true \} : \{\}/.test(direct) && /status: 'open', stockQuotedAt: \{ not: null \}, expiresAt: \{ gt: new Date\(Date\.now\(\) - LATE_SCAN_MS\) \}/.test(src('lib/checkout/pay.ts')) && /<code>late: true<\/code>/.test(body))
  check('one order is paid one way: at a store that takes shares the stock rows are left out of the sale plan', /const sources = direct \? listed\.filter\(\(s\) => s\.kind !== 'stock'\) : listed/.test(src('lib/checkout/fund-server.ts')) && /all of it in USDC, or all of it in shares/.test(prose))
  const storeRoute = src('app/api/checkout/store/route.ts')
  check('GET /api/checkout/store, which the page names, is a route that exports GET and checks the key; the page says to keep the answer about a minute', /export async function GET\(/.test(storeRoute) && /merchantCaller\(req\)/.test(storeRoute) && /<code>GET \/api\/checkout\/store<\/code>/.test(body) && /for about a minute/.test(prose))
  check('trying a real share payment is worded as what should happen, never as something tested or seen', /should then arrive/.test(prose) && /the order should read/.test(prose) && /that is what the code is built to do/.test(prose) && !/we tested|we have tested|tested on|has been tested|we paid|works on pantessa\.com/i.test(prose))

  // ── Every snippet is in the one file, by name ──
  const exported = [...src(SNIPPET_FILE).matchAll(/^export const (STOCKS_SNIPPET_\w+) = `/gm)].map((m) => m[1])
  check('every code sample in the one file is listed in STOCKS_SNIPPETS under its own name, with its code', exported.length === STOCKS_SNIPPETS.length && exported.every((n) => STOCKS_SNIPPETS.some((s) => s.name === n && s.code === (SNIPPETS as Record<string, unknown>)[n])), exported.join(','))
  const drawn = [...body.matchAll(/<pre(?: data-[\w-]+="(\w+)")?>\{([\s\S]*?)\}<\/pre>/g)].map((m) => ({ tag: m[1], expr: m[2] }))
  const stray = drawn.filter((d) => !(exported.includes(d.expr) && (d.tag === d.expr || d.expr === 'STOCKS_SNIPPET_STORE_CURL')) && !/^GUIDE_SAMPLES\.\w+$/.test(d.expr) && !d.expr.startsWith('`${EXPLORER}'))
  check('every code block on the page is a snippet from that file (named in data-snippet), a sample from the adapter, or the two explorer addresses', drawn.length === (body.match(/<pre/g) ?? []).length && drawn.length >= 12 && stray.length === 0 && !/const \w+ = `/.test(page), `${drawn.length}/${(body.match(/<pre/g) ?? []).length} ${stray.map((d) => d.expr).join(' | ')}`)
  const used = exported.filter((n) => body.includes(`{${n}}`))
  check('the page draws every snippet in the file', used.length === exported.length, exported.filter((n) => !used.includes(n)).join(','))
  const twins: [string, string][] = [['STOCKS_SNIPPET_STORE_SDK', 'STOCKS_SNIPPET_STORE_HTTP'], ['STOCKS_SNIPPET_PAID_SDK', 'STOCKS_SNIPPET_PAID_HTTP'], ['STOCKS_SNIPPET_TEST_SDK', 'STOCKS_SNIPPET_TEST_HTTP']]
  const needy = STOCKS_SNIPPETS.filter((s) => s.needs !== 'nothing').map((s) => s.name)
  check(`every snippet that needs the package (${STOCKS_HELPERS_FROM}) stands after its twin that needs nothing, and says the version`, needy.length === twins.length && twins.every(([sdk, plain]) => needy.includes(sdk) && body.indexOf(`{${plain}}`) > 0 && body.indexOf(`{${plain}}`) < body.indexOf(`{${sdk}}`) && byName(sdk).includes(`pantessa ${STOCKS_HELPERS_FROM} or later`) && !/from 'pantessa/.test(byName(plain))), needy.join(','))
  check('the page says which version has the helpers and how to check, and the snippets that need nothing import nothing of it', STOCKS_HELPERS_FROM === '1.4.0' && /npm view pantessa version/.test(body) && /\{STOCKS_HELPERS_FROM\}/.test(body) && STOCKS_SNIPPETS.filter((s) => s.needs === 'nothing').every((s) => !/pantessa\/checkout/.test(s.code)))

  // ── The snippets compile ──
  const plainTs = STOCKS_SNIPPETS.filter((s) => s.lang === 'ts' && s.needs === 'nothing')
  const plainFiles: Record<string, string> = { 'lib/pantessa.ts': SNIPPET_VERIFY, 'lib/pantessa-paid.ts': byName('STOCKS_SNIPPET_PAID_HTTP') }
  for (const s of plainTs) if (s.name !== 'STOCKS_SNIPPET_PAID_HTTP') plainFiles[s.file] = s.code
  const plainErrors = compile(plainFiles, { '@/lib/*': ['lib/*'] })
  check(`the ${plainTs.length} TypeScript snippets that need nothing compile under strict, as written, beside the webhook check from /docs/checkout`, plainTs.length === 4 && plainErrors.length === 0, plainErrors.slice(0, 4).join(' | '))
  const SDK_DIR = process.env.SDK_DIR
  const sdkTs = STOCKS_SNIPPETS.filter((s) => s.needs !== 'nothing')
  if (SDK_DIR && fs.existsSync(path.join(SDK_DIR, 'src/checkout.ts'))) {
    const sdkErrors = compile(Object.fromEntries(sdkTs.map((s) => [s.file, s.code])), { 'pantessa/checkout': [path.join(SDK_DIR, 'src/checkout.ts')] })
    check(`the ${sdkTs.length} snippets that use the package compile under strict against its source at SDK_DIR`, sdkTs.length === 3 && sdkErrors.length === 0, sdkErrors.slice(0, 4).join(' | '))
  } else note(`the ${sdkTs.length} snippets that use the package were not compiled: set SDK_DIR to a checkout of it`)

  // ── The snippets do what the page says, run as written ──
  const sharesEvent = GUIDE_SAMPLE_OBJECTS.sharesEvent as unknown as { id: string; data: Record<string, any> }
  const usdcEvent = GUIDE_SAMPLE_OBJECTS.usdcEvent as unknown as { id: string; data: Record<string, any> }
  const calls: [string, any][] = []
  const paid = run(byName('STOCKS_SNIPPET_PAID_HTTP'), {
    fulfilOnce: async (...a: unknown[]) => void calls.push(['fulfil', a]),
    recordShares: async (line: unknown) => void calls.push(['shares', line]),
    recordUsdc: async (line: unknown) => void calls.push(['usdc', line]),
  })
  check('the handler file reads the two sample events right: shares are shares with a price each, USDC is USDC', paid.paidInShares(sharesEvent.data) === true && paid.sharesReceived(sharesEvent.data).length === 2 && paid.whatArrived(sharesEvent.data) === '1.2000 AAPL + 0.2000 SPY (worth $430.00)' && paid.paidInShares(usdcEvent.data) === false && paid.sharesReceived(usdcEvent.data).length === 0 && paid.whatArrived(usdcEvent.data) === '430.00 USDC', `${paid.whatArrived(sharesEvent.data)} / ${paid.whatArrived(usdcEvent.data)}`)
  // Re-pinned 2026-12-29 (review M1): the handler skips a sample by its id, so a signed sample posted at a deployed
  // handler ships and records nothing. A real order id runs the whole of it; recordArrived is what a store's tests call.
  await paid.onPaid(sharesEvent)
  await paid.onPaid(usdcEvent)
  const afterSamples = calls.splice(0)
  check('run on the two SAMPLE events the handler returns before it fulfils or records anything', sharesEvent.data.id.startsWith('co_sample') && usdcEvent.data.id.startsWith('co_sample') && afterSamples.length === 0, JSON.stringify(afterSamples).slice(0, 120))
  const real = (e: { id: string; data: Record<string, any> }, id: string) => ({ id: `evt_${id}`, data: { ...e.data, id } })
  await paid.onPaid(real(sharesEvent, 'co_7k2m9q4x8w1r5t3y6u0p2s4d'))
  const afterShares = calls.splice(0)
  await paid.onPaid(real(usdcEvent, 'co_7k2m9q4x8w1r5t3y6u0p2s4e'))
  const afterUsdc = calls.splice(0)
  check('run on an order paid in shares it fulfils once, records each holding with its exact amount and price, and records NO USDC', afterShares.filter(([k]) => k === 'fulfil').length === 1 && afterShares.filter(([k]) => k === 'usdc').length === 0 && afterShares.filter(([k]) => k === 'shares').map(([, l]) => `${l.symbol}:${l.sharesAtomic}:${l.valueUsd}:${l.chainId}`).join() === `AAPL:1200000000000000000:300:${STOCK_CHAIN_ID},SPY:200000000000000000:130:${STOCK_CHAIN_ID}`, JSON.stringify(afterShares).slice(0, 200))
  check('run on an order paid in USDC it fulfils once and records the USDC, and no shares', afterUsdc.filter(([k]) => k === 'fulfil').length === 1 && afterUsdc.filter(([k]) => k === 'shares').length === 0 && afterUsdc.filter(([k]) => k === 'usdc').map(([, l]) => l.usdc).join() === '430.00')
  await paid.recordArrived(sharesEvent.data)
  const recorded = calls.splice(0)
  check('recordArrived, which a store\'s own tests call, records a sample\'s two holdings and fulfils nothing', recorded.length === 2 && recorded.every(([k]) => k === 'shares'))
  const GUARD = /\n\s*\/\/ A sample event is not a payment: its order id starts co_sample\. Answer 200; ship nothing, record nothing\.\n\s*if \(data\.id\.startsWith\('co_sample'\)\) return\n/
  check('both printed handlers return on a sample id, with the one-line comment, before they fulfil or record', [byName('STOCKS_SNIPPET_PAID_HTTP'), byName('STOCKS_SNIPPET_PAID_SDK')].every((c) => GUARD.test(c) && c.search(GUARD) < c.indexOf('await fulfilOnce(') && c.search(GUARD) < c.indexOf('await recordShares(') && /ships only an order your own system made/.test(c)))
  // The quickstart handlers, which a developer builds first, on /checkout, /docs/checkout and in install.md (lane qa).
  const SAYS = '// A sample event is not a payment: its order id starts co_sample. Answer 200; ship nothing, record nothing.'
  const quick = [src('app/checkout/snippets.ts'), src('app/checkout/copy.ts'), src('app/docs/checkout/page.tsx')]
  const acts = quick.flatMap((f) => f.split('\n').map((l, i, all) => ({ l, before: all.slice(Math.max(0, i - 6), i).join('\n') })).filter((x) => /await fulfilOnce\(event\.id|console\.log\('paid', event\.data\.id/.test(x.l)))
  check('every quickstart handler that acts on a paid event skips a sample by its id first, in the same one-line words', acts.length === 4 && acts.every((x) => x.before.includes(SAYS) && /startsWith\('co_sample'\)/.test(x.before)) && checkoutInstallDoc(false).split(SAYS).length === 3 && checkoutInstallDoc(true).split(SAYS).length >= 4, acts.map((x) => x.l.trim().slice(0, 50)).join(' | '))
  check('no handler, page or install.md offers livemode as the test for "nothing was paid"', STOCKS_SNIPPETS.every((x) => !/livemode/.test(x.code)) && !/never ship anything for|should never ship/.test(prose) && !/never ship anything for/.test(checkoutInstallDoc(true)) && /Do not use livemode for either check/.test(prose.replace(/\s+/g, ' ')) && /Never use `livemode` to decide whether a payment arrived/.test(checkoutInstallDoc(true)))
  const odd = [{ id: 'co_x', reference: null, amountUsdc: '9.00' }, { id: 'co_x', reference: null, amountUsdc: '9.00', paidWith: null, received: null }, { id: 'co_x', reference: null, amountUsdc: '9.00', paidWith: 'stock', received: null }, { id: 'co_x', reference: null, amountUsdc: '9.00', paidWith: 'stock', received: [{ symbol: 'AAPL', amount: '1', amountAtomic: '1', decimals: 18 }] }]
  check('hostile input never reads as money: no paidWith is USDC (an older server), shares with no list or no price give no entries and never the word USDC', paid.paidInShares(odd[0]) === false && paid.paidInShares(odd[1]) === false && paid.sharesReceived(odd[2]).length === 0 && paid.sharesReceived(odd[3]).length === 0 && !/USDC/.test(paid.whatArrived(odd[2])) && !/USDC/.test(paid.whatArrived(odd[3])))

  // The store read, with the answers a server can give.
  const answers: { ok: boolean; body: unknown }[] = []
  const store = run(byName('STOCKS_SNIPPET_STORE_HTTP'), { fetch: async () => ({ ok: answers[0].ok, json: async () => answers[0].body }) })
  const ask = async (ok: boolean, bodyOf: unknown) => {
    answers[0] = { ok, body: bodyOf }
    return JSON.stringify(await store.storeStocks())
  }
  const none = '{"offered":false,"shares":false}'
  check('the store read, run as written: the sample store reads as it is; a 404, a missing stocks object and a "yes" that is not true all read as no stocks', (await ask(true, GUIDE_SAMPLE_OBJECTS.store)) === '{"offered":true,"shares":true}' && (await ask(true, { stocks: { offered: true, shares: false } })) === '{"offered":true,"shares":false}' && (await ask(false, { error: 'x' })) === none && (await ask(true, {})) === none && (await ask(true, { stocks: { offered: 'yes', shares: 1 } })) === none)
  // Cold start, 2026-12-29: a host can answer a missing API address with a web page and status 200. The read must not throw on it.
  const pageStore = run(byName('STOCKS_SNIPPET_STORE_HTTP'), { fetch: async () => ({ ok: true, json: async () => JSON.parse('<!DOCTYPE html>') }) })
  check('the store read, run as written, reads a 200 answer that is a web page and not JSON as no stocks, and does not throw', JSON.stringify(await pageStore.storeStocks().catch((e: unknown) => String(e))) === none)
  const testSdk = STOCKS_SNIPPETS.find((x) => x.name === 'STOCKS_SNIPPET_TEST_SDK')
  check('the package\'s test sender waits at its top level, so it is an .mts file and says how to run it', testSdk?.file === 'send-samples.mts' && /^\/\/ send-samples\.mts: /.test(testSdk.code) && /npx tsx send-samples\.mts/.test(testSdk.code) && /^for \(const event of /m.test(testSdk.code) && /^  const signature = await /m.test(testSdk.code))
  const docsPage = src('app/docs/checkout/page.tsx')
  const docsProse = docsPage.slice(docsPage.indexOf('export default function')).replace(/\{[^{}]*\}/g, ' ').replace(/<[^>]+>/g, ' ')
  check('/docs/checkout: the USDC sample event is built from a row that carries the USDC contract, so received[0].token is not empty', /asset: \(usdcOn\('eip155:8453'\)\?\.address \?\? ''\)\.toLowerCase\(\)/.test(docsPage) && !/asset: '',/.test(docsPage))
  check('/docs/checkout: the word is "store", and goods held for an open order are not called "the stock"', !/merchant/i.test(docsProse) && !/holding the stock/.test(docsProse) && !/holding the stock/.test(checkoutInstallDoc(true)))
  const words = [store.payWords({ offered: false, shares: false }), store.payWords({ offered: true, shares: false }), store.payWords({ offered: true, shares: true })]
  check('its button words name stocks only when offered, say "sold for USDC" or "as they are" by the store\'s setting, and promise nothing', !STOCK_WORD.test(JSON.stringify(words[0])) && /sold for USDC in your own wallet/.test(words[1].note) && /as they are/.test(words[2].note) && words.every((w) => neverIn(`${w.button} ${w.note}`).length === 0))

  // The balance read builds the call a wallet library builds.
  const asked: any[] = []
  const bal = run(byName('STOCKS_SNIPPET_BALANCE'), { fetch: async (_url: string, init: { body: string }) => (asked.push(JSON.parse(init.body)), { json: async () => ({ result: '0x10a741a462780000' }) }) })
  const holder = '0x00000000000000000000000000000000000000C1'
  const got = await bal.shareBalance('http://rpc.example', '0x00000000000000000000000000000000000000a1', holder)
  check('the balance read, run as written, sends the same balanceOf call a wallet library encodes and reads the answer as a whole number', asked[0]?.method === 'eth_call' && asked[0]?.params?.[0]?.data === encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [holder] }) && got === BigInt('1200000000000000000'))

  // The test sender, run with node against a receiver that checks the signature the way the docs' own check does.
  const verify = run(SNIPPET_VERIFY.replace("import { createHmac, timingSafeEqual } from 'node:crypto'", ''), { createHmac: nodeCrypto.createHmac, timingSafeEqual: nodeCrypto.timingSafeEqual })
  const SECRET = 'whsec_pin_not_a_real_secret'
  const seen: { ok: boolean; mine: boolean; paidWith?: string }[] = []
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const header = String(req.headers['x-pantessa-signature'] ?? '')
      const t = header.match(/t=(\d+)/)?.[1] ?? ''
      seen.push({ ok: verify.signedByPantessa(header, raw, SECRET) === true, mine: header === `t=${t},v1=${signWebhook(SECRET, `${t}.${raw}`)}`, paidWith: JSON.parse(raw).data?.paidWith })
      res.writeHead(seen[seen.length - 1].ok ? 200 : 400).end()
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  fs.writeFileSync(path.join(tmp, 'send-sample.mjs'), byName('STOCKS_SNIPPET_TEST_HTTP'))
  fs.writeFileSync(path.join(tmp, 'share-paid.json'), GUIDE_SAMPLES.sharesEvent)
  const sent = await new Promise<{ out: string; err: string }>((resolve) => {
    const child = spawn(process.execPath, [path.join(tmp, 'send-sample.mjs'), path.join(tmp, 'share-paid.json'), `http://127.0.0.1:${port}/hook`], { env: { ...process.env, PANTESSA_WEBHOOK_SECRET: SECRET } })
    let out = ''
    let err = ''
    child.stdout.on('data', (c) => (out += c))
    child.stderr.on('data', (c) => (err += c))
    const timer = setTimeout(() => child.kill(), 20_000)
    child.on('close', () => (clearTimeout(timer), resolve({ out: out.trim(), err: err.trim().slice(0, 200) })))
  })
  await new Promise((r) => server.close(r))
  check('the test sender, run with node as written on the page\'s own sample, is accepted by the docs\' webhook check and by the server\'s own signer, and prints "200 stock"', seen.length === 1 && seen[0].ok && seen[0].mine && seen[0].paidWith === 'stock' && sent.out === '200 stock', `${sent.out} ${sent.err} ${JSON.stringify(seen)}`)
  const mjs = spawnSync(process.execPath, ['--check', path.join(tmp, 'send-sample.mjs')], { encoding: 'utf8' })
  check('the test sender parses as a module with node --check', mjs.status === 0, mjs.stderr.slice(0, 200))

  // ── The payloads ──
  const samples = code(SAMPLES_FILE)
  check('the JSON examples come from one adapter that only imports the server\'s own samples, and the page prints nothing else as JSON', /from '@\/lib\/checkout\/samples'/.test(samples) && !/describedOrder|paidEvent\(|composeLegs|STAND-IN/.test(src(SAMPLES_FILE)) && GUIDE_SAMPLE_OBJECTS.sharesEvent === SAMPLE_SHARES_PAID_EVENT && GUIDE_SAMPLE_OBJECTS.store === SAMPLE_STORE && !/JSON\.stringify|lib\/checkout\/samples/.test(page))
  check('no stand-in is left in the guide\'s files', ['page.tsx', 'samples.ts', 'snippets.ts', 'words.ts'].every((f) => !/STAND-IN|stand-in|stand in for|TODO/i.test(src(`app/docs/checkout/stocks/${f}`))) && !/STAND-IN|TODO/i.test(src('app/checkout/install-doc.ts')))
  const sd = sharesEvent.data
  const ud = usdcEvent.data
  check('the two sample events have the same keys; shares: paidWith stock, the price still 430.00, two priced entries on the stock chain in one transaction; USDC: one entry, no price', Object.keys(sd).sort().join() === Object.keys(ud).sort().join() && sd.paidWith === 'stock' && sd.amountUsdc === '430.00' && sd.received.length === 2 && sd.received.every((r: any) => r.chainId === STOCK_CHAIN_ID && r.chain === STOCK_CHAIN_LABEL && typeof r.priceUsd === 'number' && typeof r.valueUsd === 'number' && typeof r.priceAsOf === 'string' && r.txHash === sd.txHash) && ud.paidWith === 'usdc' && ud.received.length === 1 && ud.received[0].symbol === 'USDC' && !('priceUsd' in ud.received[0]))
  const all = JSON.stringify(GUIDE_SAMPLE_OBJECTS)
  check('the samples are plainly not real and print no payout address: ids start co_sample, livemode is false everywhere, hashes are zeros', sd.id.startsWith('co_sample') && ud.id.startsWith('co_sample') && sd.livemode === false && ud.livemode === false && (GUIDE_SAMPLE_OBJECTS.sharesOrder as { livemode: boolean }).livemode === false && /^0x0{60,}/.test(sd.txHash) && !/payoutAddress|0x0{38}c1\b/.test(all) && Object.keys(GUIDE_SAMPLE_OBJECTS.store).join() === STORE_VIEW_KEYS.join() && Object.keys(GUIDE_SAMPLE_OBJECTS.store.stocks).join() === STORE_STOCKS_KEYS.join())
  const factKeys = [...body.slice(body.indexOf('What each entry of'), body.indexOf('<h2 id="try-it">')).matchAll(/<code(?: key="\w+")?>(\w+)<\/code>/g)].map((m) => m[1])
  const entryKeys = [...Object.keys(sd.received[0]), 'late']
  check('the page explains every key a received entry can carry', entryKeys.every((k) => factKeys.includes(k)), `entry=${entryKeys.join()} page=${factKeys.join()}`)
  const storeFacts = body.slice(body.indexOf('<h3 id="1-ask-your-store-what-it-takes">'), body.indexOf('<h3 id="2-handle-a-paid-order">'))
  check('the page explains every key of the store read', ['stocks.offered', 'stocks.shares', 'paused', 'livemode'].every((k) => storeFacts.includes(`>${k}</code>`)) && STORE_VIEW_KEYS.join() === 'name,paused,livemode,stocks')

  // ── What is not there, and the words ──
  const notThere = body.slice(body.indexOf('<ul data-stocks-not-there>'), body.indexOf('<h2 id="questions">'))
  check('the page says plainly what is not there: refunds, a way to try without shares, a price, charging again later, conversion for the store, a choice per order, mixing, shares without gas', ['No refunds through Pantessa', 'No way to try a share payment without shares', 'No price announced', 'No charging a buyer again later', 'No conversion on your side', 'No choice per order', 'No mixing in one payment', 'No shares without gas'].every((w) => notThere.includes(w)))
  check('how to try it says there is no sandbox and no test shares, then the three things that work today', /There is no sandbox for share payments, and there are no test shares/.test(prose) && /Three things work today/.test(prose) && /Tell a sample by its id/.test(prose) && /skip a sample before they ship or record anything/.test(prose) && /Fulfil only an order your own system made/.test(prose) && /answers 404, because it does not exist/.test(prose) && /a real transfer of real shares, not a test/.test(prose))
  const said = [prose, ...Object.values(STOCKS_GUIDE), ...Object.values(STOCKS_GUIDE_OFF), CHECKOUT_STOCKS_GUIDE.link, ...STOCKS_SNIPPETS.map((s) => s.code)].join('\n')
  check('nothing the guide says, in its words or its code, names a price, a count, speed, another payment company, a partnership or the old name, or gives advice', said.length > 8000 && neverIn(said).length === 0, neverIn(said).join(' | '))
  check('the page recommends no place to sell or keep shares: it names no venue', !/uniswap|cow ?swap|hyperliquid|coinbase|binance|kraken|metamask|ledger/i.test(prose))

  // ── install.md ──
  const offDoc = checkoutInstallDoc(false)
  const onDoc = checkoutInstallDoc(true)
  const route = code('app/checkout/install.md/route.ts')
  check('install.md is drawn on each request from the switch', /export const dynamic = 'force-dynamic'/.test(route) && /checkoutInstallDoc\(stockSourcesOn\(\)\)/.test(route) && !/force-static/.test(route))
  check('switched off, install.md carries no stock word at all', !STOCK_WORD.test(offDoc), offDoc.match(STOCK_WORD)?.[0] ?? '')
  const section = onDoc.slice(onDoc.indexOf('## Tokenized stocks'), onDoc.indexOf('## Mistakes to avoid'))
  check('switched on, it gains one section before the mistakes, and is otherwise the same file but for the two values of paidWith', onDoc.indexOf('## Tokenized stocks') > 0 && section.length > 2000 && onDoc.replace(section, '').replace(' (`usdc` or `stock`)', '') === offDoc)
  check('the section says what to branch on and the four things never to do: book USDC for shares, treat funding as paid, fulfil on anything but a verified paid event, do sums on a display string', /Branch the store's RECORDS on `data\.paidWith`/.test(section) && /Never record USDC for an order whose `paidWith` is `stock`/.test(section) && /Never treat `funding: true` as paid/.test(section) && /Never fulfil on anything but a verified paid event/.test(section) && /Never do money maths on a display string/.test(section))
  check(`the section carries the handler that needs nothing, the sample event and the test sender, says the helpers are in ${STOCKS_HELPERS_FROM} and to check the version first, and links the guide`, section.includes(byName('STOCKS_SNIPPET_PAID_HTTP')) && section.includes(GUIDE_SAMPLES.sharesEvent) && section.includes(byName('STOCKS_SNIPPET_TEST_HTTP')) && section.includes(`from version ${STOCKS_HELPERS_FROM}`) && /npm view pantessa version/.test(section) && /do not import them/.test(section) && section.includes(`https://www.pantessa.com${STOCKS_GUIDE.path}`) && !/from 'pantessa/.test(section))
  const sectionWords = section.replace(/```[\s\S]*?```/g, '')
  check('the section names the event, the limit and the chain from the code, and nothing it says breaks the words rule', section.includes(`\`${WEBHOOK_EVENT}\``) && section.includes(`at most ${MAX_DIRECT_LEGS}`) && section.includes(STOCK_CHAIN_LABEL) && neverIn(sectionWords).length === 0, neverIn(sectionWords).join(' | '))

  // ── The links to the guide follow the switch ──
  const docs = code('app/docs/checkout/page.tsx')
  const sharesSection = docs.slice(docs.indexOf('<h2 id="tokenized-stocks-two-ways-two-outcomes">'), docs.indexOf('<h2>The webhook</h2>'))
  check('/docs/checkout keeps a short summary of the two ways and links the guide, inside the switch', sharesSection.length > 300 && sharesSection.length < 1900 && /Sold for USDC in the buyer&rsquo;s own wallet/.test(sharesSection) && /Shares as they are/.test(sharesSection) && /<Link href=\{STOCKS_GUIDE\.path\}>/.test(sharesSection) && /\{stocks \? \(\s*<>\s*<h2 id="tokenized-stocks-two-ways-two-outcomes">/.test(docs) && !/Permit|approval for each/.test(docs), `len=${sharesSection.length}`)
  const guideUses = [...docs.matchAll(/STOCKS_GUIDE\.path/g)].map((m) => docs.slice(Math.max(0, m.index! - 2000), m.index!))
  check('every link from /docs/checkout to the guide sits in a branch the switch opens', guideUses.length === 3 && guideUses.every((before) => /\{stocks \? \(/.test(before)), String(guideUses.length))
  const front = code('app/checkout/page.tsx')
  check('/checkout links the guide from its stock paragraph, only while stocks are on', /\{stocks \? \(\s*<p className="pco-fine" data-stocks-guide-link>[\s\S]{0,400}<Link href=\{CHECKOUT_STOCKS_GUIDE\.href\}/.test(front) && CHECKOUT_STOCKS_GUIDE.href === STOCKS_GUIDE.path && (front.match(/CHECKOUT_STOCKS_GUIDE\.href/g) ?? []).length === 1)
  const seo = code('lib/seo-urls.ts')
  check('the sitemap lists the guide only while the switch is on', seo.includes(`const STOCKS_GUIDE_PATH = '${STOCKS_GUIDE.path}'`) && /\.\.\.\(stockSourcesOn\(\) \? \[page\(STOCKS_GUIDE_PATH, 'monthly', 0\.8\)\] : \[\]\)/.test(seo))
  check('the switch is off unless it is set', !stockSourcesOn({}) && stockSourcesOn({ CHECKOUT_STOCK_SOURCES: '1' }))
}

// ── The served pages ────────────────────────────────────────────────────
const textOf = (html: string) => html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;|&rsquo;/g, "'").replace(/&ldquo;|&rdquo;|&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const unescape = (s: string) => s.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

async function servedPins(BASE: string) {
  const expect = process.env.EXPECT_STOCKS
  if (expect !== 'on' && expect !== 'off') throw new Error('Set EXPECT_STOCKS=on or EXPECT_STOCKS=off: how the server at BASE was built and started.')
  const on = expect === 'on'
  const S = `served (${expect})`
  const get = async (p: string) => {
    const r = await fetch(`${BASE}${p}`, { headers: { 'x-yf-internal-run': '1' } })
    return { status: r.status, type: r.headers.get('content-type') ?? '', html: await r.text() }
  }
  const guide = await get(STOCKS_GUIDE.path)
  // The page's own column: the rail and the footer are not the guide's words.
  const from = guide.html.indexOf('data-stocks-guide=')
  const main = guide.html.slice(from, guide.html.indexOf('</main>', from) > 0 ? guide.html.indexOf('</main>', from) : undefined)
  const text = textOf(`<div ${main}`)
  check(`${S}: the guide answers 200 in the ${expect} state, with one h1`, guide.status === 200 && guide.html.includes(`data-stocks-guide="${expect}"`) && (guide.html.match(/<h1[\s>]/g) ?? []).length === 1 && text.includes(STOCKS_GUIDE.h1), `status=${guide.status} h1=${(guide.html.match(/<h1[\s>]/g) ?? []).length}`)
  check(`${S}: nothing on the guide breaks the words rule`, text.length > 200 && neverIn(text).length === 0, neverIn(text).join(' | '))
  check(`${S}: the guide names itself as canonical`, new RegExp(`rel="canonical" href="https?://[^"]+${STOCKS_GUIDE.path}"`).test(guide.html))
  const sitemap = (await get('/sitemap.xml')).html
  const install = await get('/checkout/install.md')
  const docs = await get('/docs/checkout')
  const front = await get('/checkout')
  const linksGuide = (html: string) => html.includes(`href="${STOCKS_GUIDE.path}"`)
  check(`${S}: install.md answers 200 as markdown`, install.status === 200 && /text\/markdown/.test(install.type) && install.html.startsWith('# Install Pantessa Checkout'))
  if (on) {
    const pres = [...main.matchAll(/<pre data-snippet="(\w+)">([\s\S]*?)<\/pre>/g)].map((m) => ({ name: m[1], code: unescape(m[2]) }))
    const wrong = STOCKS_SNIPPETS.filter((s) => s.name !== 'STOCKS_SNIPPET_STORE_CURL').filter((s) => pres.find((p) => p.name === s.name)?.code !== s.code).map((s) => s.name)
    check(`${S}: every snippet is on the page, under its name, character for character as the one file has it`, pres.length === STOCKS_SNIPPETS.length - 1 && wrong.length === 0 && unescape(main).includes(SNIPPETS.STOCKS_SNIPPET_STORE_CURL), `${pres.length} ${wrong.join(',')}`)
    const sample = unescape(main.match(/<pre data-stocks-sample="sharesEvent">([\s\S]*?)<\/pre>/)?.[1] ?? '')
    let parsed: any = null
    try {
      parsed = JSON.parse(sample)
    } catch {
      parsed = null
    }
    check(`${S}: the share-paid sample on the page is JSON a reader can save, and it is the server's own`, sample === GUIDE_SAMPLES.sharesEvent && parsed?.data?.paidWith === 'stock' && parsed?.data?.livemode === false)
    check(`${S}: the page shows the table, both notices in the pay page's words, the tax sentence and what is not there`, main.includes('data-stocks-two-ways') && text.includes(STOCK_NOTICE) && text.includes(DIRECT_NOTICE) && text.includes('your own accountant') && text.includes('No refunds through Pantessa') && text.includes(`up to ${MAX_DIRECT_LEGS} together`))
    check(`${S}: the guide may be indexed, and the sitemap lists it`, !/name="robots" content="[^"]*noindex/.test(guide.html) && sitemap.includes(`${STOCKS_GUIDE.path}<`))
    check(`${S}: /docs/checkout and /checkout link the guide`, docs.status === 200 && linksGuide(docs.html) && front.status === 200 && linksGuide(front.html) && textOf(front.html).includes(CHECKOUT_STOCKS_GUIDE.link))
    check(`${S}: install.md carries the stocks section, word for word what the code builds`, install.html === checkoutInstallDoc(true) && install.html.includes('## Tokenized stocks'))
  } else {
    check(`${S}: the guide is one screen that says it is built and switched off on this server, with no code, no sample and no field name`, text.includes(STOCKS_GUIDE_OFF.lead) && !/<pre|<code/.test(main) && !/paidWith|received|amountUsdc/.test(text) && text.length < 1500, `len=${text.length}`)
    check(`${S}: the guide asks not to be indexed, and the sitemap does not list it`, /name="robots" content="[^"]*noindex/.test(guide.html) && !sitemap.includes(STOCKS_GUIDE.path))
    check(`${S}: /docs/checkout and /checkout do not link the guide`, docs.status === 200 && !linksGuide(docs.html) && front.status === 200 && !linksGuide(front.html))
    check(`${S}: install.md carries no stock word`, install.html === checkoutInstallDoc(false) && !STOCK_WORD.test(install.html), install.html.match(STOCK_WORD)?.[0] ?? '')
  }

  // A JSX text that follows an inline element or a number and holds an entity loses its leading space when built
  // (CLAUDE.md, "JSX entity-space bug"). Read the served pages for a word glued to what stands before it.
  const column = (html: string) => (html.includes('<main') ? html.slice(html.indexOf('<main'), html.indexOf('</main>') > 0 ? html.indexOf('</main>') : undefined) : html)
  const glued = [guide, docs, front].flatMap((pg) => [...column(pg.html).matchAll(/.{0,24}(?:<\/(?:em|strong|a|code)>|<!-- -->\d+<!-- -->)[a-zA-Z].{0,16}/g)].map((m) => textOf(`<i>${m[0]}</i>`)))
  check(`${S}: no word on the guide, /docs/checkout or /checkout is glued to the code, link or number before it`, glued.length === 0, glued.slice(0, 4).join(' | '))
  const docsSample = unescape(column(docs.html)).match(/"received": \[\s*\{[^}]*\}/)?.[0] ?? ''
  check(`${S}: /docs/checkout's sample event names the USDC contract in received, as a real one does`, /"symbol": "USDC"/.test(docsSample) && /"token": "0x[0-9a-f]{40}"/.test(docsSample), docsSample.replace(/\s+/g, ' ').slice(0, 120))

  // ── A real browser: no sideways scroll at 390 or 1440, and what a reader sees ──
  const PORT = Number(process.env.CDP_PORT ?? 9682)
  const SHOTS = process.env.SHOTS
  const profile = path.join(tmp, `chrome-${PORT}`)
  const chrome: ChildProcess = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [`--remote-debugging-port=${PORT}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  try {
    let url = ''
    for (let i = 0; i < 50 && !url; i++) {
      url = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(async (r) => ((await r.json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl).catch(() => '')
      if (!url) await sleep(200)
    }
    if (!url) throw new Error('chrome did not start')
    const ws = new WebSocket(url)
    await new Promise((r) => (ws.onopen = r))
    let seq = 0
    const pending = new Map<number, (d: any) => void>()
    ws.onmessage = (m) => {
      const d = JSON.parse(String(m.data))
      if (d.id) {
        pending.get(d.id)?.(d)
        pending.delete(d.id)
      }
    }
    const send = (method: string, params: object = {}, sessionId?: string) =>
      new Promise<any>((r) => {
        pending.set(++seq, r)
        ws.send(JSON.stringify({ id: seq, method, params, sessionId }))
      })
    for (const width of [390, 1440]) {
      const height = width < 600 ? 844 : 900
      const { browserContextId } = (await send('Target.createBrowserContext')).result
      const { targetId } = (await send('Target.createTarget', { url: 'about:blank', browserContextId })).result
      const { sessionId: sid } = (await send('Target.attachToTarget', { targetId, flatten: true })).result
      for (const [m, p] of [
        ['Page.enable', {}],
        ['Runtime.enable', {}],
        ['Network.enable', {}],
        ['Network.setExtraHTTPHeaders', { headers: { 'x-yf-internal-run': '1' } }],
        ['Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }],
        ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
      ] as const) await send(m, p, sid)
      const ev = async (expression: string) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sid)).result?.result?.value
      const goto = async (p: string) => {
        await send('Page.navigate', { url: BASE + p }, sid)
        for (const t0 = Date.now(); Date.now() - t0 < 25000; await sleep(200)) if (await ev(`location.pathname === ${JSON.stringify(p.split('#')[0])} && document.readyState === 'complete'`).catch(() => false)) break
        await sleep(900)
      }
      // A shot of the screen as it is, or scrolled so the element with this id is at the top. The page scrolls
      // inside the app's own column, not the window.
      const shot = async (name: string, id?: string) => {
        if (!SHOTS) return
        if (id) await ev(`(() => { document.getElementById(${JSON.stringify(id)}).scrollIntoView({ block: 'start', behavior: 'instant' }); (document.querySelector('.appframe__col') ?? window).scrollBy({ top: -84, behavior: 'instant' }) })()`)
        await sleep(350)
        fs.writeFileSync(path.join(SHOTS, `docs-${name}-${expect}-${width}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, sid)).result.data, 'base64'))
      }
      const W = `${S} ${width}`
      await goto(STOCKS_GUIDE.path)
      const m = await ev(`(() => { const d = document.documentElement; const wide = [...document.querySelectorAll('.docs__page *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > innerWidth + 1 || b.left < -1) && !e.closest('pre, table') }).map((e) => e.tagName + '.' + String(e.className).slice(0, 30)).slice(0, 5); const col = document.querySelector('.appframe__col'); return { scroll: Math.max(d.scrollWidth, col ? col.scrollWidth - col.clientWidth + innerWidth : 0), inner: innerWidth, h1: document.querySelectorAll('h1').length, h1Top: document.querySelector('h1')?.getBoundingClientRect().top ?? -1, wide, height: d.scrollHeight } })()`)
      check(`${W}: the guide has no sideways scroll and nothing outside a code block or a table reaches past the edge`, !!m && m.scroll <= m.inner + 1 && m.wide.length === 0, JSON.stringify(m))
      check(`${W}: one h1, in the first screen`, m?.h1 === 1 && m.h1Top >= 0 && m.h1Top < height, JSON.stringify(m))
      const dead = await ev(`[...document.querySelectorAll('.docs__prose a[href^="#"], .docs__toc a[href^="#"]')].map((a) => a.getAttribute('href').slice(1)).filter((id) => !document.getElementById(id))`)
      check(`${W}: every link on the guide to a place on the page finds it, after the page has put its own ids on the headings`, Array.isArray(dead) && dead.length === 0, JSON.stringify(dead))
      await shot('guide-top')
      if (on) {
        const t = await ev(`(() => { const t = document.querySelector('[data-stocks-two-ways]'); const b = t.getBoundingClientRect(); const pre = [...document.querySelectorAll('.docs__page pre')]; return { top: b.top + scrollY, right: b.right, inner: innerWidth, scrolls: t.scrollWidth > t.clientWidth + 1, pres: pre.length, preOut: pre.filter((p) => p.getBoundingClientRect().right > innerWidth + 1).length, rows: t.querySelectorAll('tbody tr').length } })()`)
        check(`${W}: the table of the two ways is within the first three screens and inside the page's width, and every code block stays inside the screen (it scrolls within itself)`, !!t && t.top < height * 3 && t.right <= t.inner + 1 && t.preOut === 0 && t.pres >= 12 && t.rows === 8, JSON.stringify(t))
        if (t?.scrolls) note(`${W}: the table of the two ways scrolls sideways inside itself`)
        await shot('guide-two-ways', 'the-two-ways-side-by-side')
        await shot('guide-buyer', 'what-the-buyer-sees-and-needs')
        await shot('guide-store', 'receiving-shares-as-they-are-what-your-store-needs')
        await shot('guide-ask', '1-ask-your-store-what-it-takes')
        await shot('guide-code', '2-handle-a-paid-order')
        await shot('guide-payloads', 'the-payloads')
        await shot('guide-try', 'try-it')
        await shot('guide-not-there', 'what-is-not-there')
        await shot('guide-questions', 'questions')
        // A real press on the link from /docs/checkout lands on the guide.
        await goto('/docs/checkout')
        const at = await ev(`(() => { const a = document.querySelector('.docs__prose a[href="${STOCKS_GUIDE.path}"]'); if (!a) return null; a.scrollIntoView({ block: 'center', behavior: 'instant' }); const b = a.getClientRects()[0]; return { x: b.left + Math.min(b.width / 2, 40), y: b.top + b.height / 2 } })()`)
        const deadRef = await ev(`[...document.querySelectorAll('.docs__prose a[href="#${slugOf('Tokenized stocks: two ways, two outcomes')}"]')].map((a) => !!document.getElementById(a.getAttribute('href').slice(1)))`)
        check(`${W}: the link on /docs/checkout to its own summary of the two ways finds it`, Array.isArray(deadRef) && deadRef.length === 1 && deadRef[0] === true, JSON.stringify(deadRef))
        await shot('reference-summary')
        if (at) for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, sid)
        let landed = ''
        for (const t0 = Date.now(); Date.now() - t0 < 15000; await sleep(200)) if ((landed = await ev('location.pathname')) === STOCKS_GUIDE.path) break
        check(`${W}: a press on the link in /docs/checkout's summary opens the guide`, !!at && landed === STOCKS_GUIDE.path, String(landed))
        await goto('/checkout')
        const fl = await ev(`(() => { const a = document.querySelector('[data-stocks-guide-link] a'); if (!a) return null; a.scrollIntoView({ block: 'center', behavior: 'instant' }); const b = a.getBoundingClientRect(); return { href: a.getAttribute('href'), right: b.right, inner: innerWidth, scroll: document.documentElement.scrollWidth } })()`)
        check(`${W}: /checkout shows the link under its stock paragraph, inside the screen, and the page has no sideways scroll`, fl?.href === STOCKS_GUIDE.path && fl.right <= fl.inner && fl.scroll <= fl.inner + 1, JSON.stringify(fl))
        await shot('front-link')
      } else {
        const o = await ev(`({ pre: document.querySelectorAll('.docs__page pre').length, tall: document.querySelector('[data-stocks-guide]').getBoundingClientRect().height })`)
        check(`${W}: switched off, the guide is one screen with no code block`, o?.pre === 0 && o.tall < height, JSON.stringify(o))
      }
      await send('Target.closeTarget', { targetId })
    }
    ws.close()
  } finally {
    const gone = new Promise((r) => chrome.once('exit', r))
    chrome.kill()
    await Promise.race([gone, sleep(5000)])
  }
}

;(async () => {
  await sourcePins()
  const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
  if (BASE) await servedPins(BASE)
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  console.log(`\nstocks-docs pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served pages not walked: no BASE)'}${notes.length ? `, ${notes.length} note${notes.length === 1 ? '' : 's'}` : ''}\n`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
