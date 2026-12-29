// The line under a finished payment (components/checkout/OwnStoreLine, 2026-12-29): its pins.
//
//   npx tsx scripts/spread-receipt-pins.ts                              the source pins
//   BASE=http://localhost:<port> npx tsx scripts/spread-receipt-pins.ts   and the served pages
//
// What is pinned: a paid receipt and the paid thank-you page end with one question to the reader and one link to the
// page where a store begins; no other state of either page draws it; it is text, never a button; it is below the
// receipt, the way back to the store, the help line and the footer; paper does not print it and the copied receipt
// does not carry it; its words name no price, no number, no other company and no stock.
//
// Served (BASE): against a local `next start` and the TEST database, with one throwaway store stamped internal and
// removed at the end. An order is read open, being confirmed, failed, expired and paid, as the server draws each.
// The same pages pressed in a browser: scripts/spread-receipt-drive.mjs.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { STORE_START_PATH } from '../lib/checkout/start-path'
import { OWN_STORE } from '../components/checkout/own-store'

type Check = (name: string, ok: boolean, extra?: unknown) => void
const src = (p: string) => readFileSync(p, 'utf8')
/** Source with its comments taken out, so a pin reads code and not the words about it. */
const code = (p: string) => src(p).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length
/** The body of the one `@media print` block of a sheet. */
const printOf = (css: string) => /@media print \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''

const MARK = 'data-cko-own-store'
/** Nothing a line on someone's receipt may say: a price, a number, a promise, another company, a stock, a word for the store that was paid. */
const NOT_SAID = /[$€%\d]|\bfees?\b|\bfree\b|\bcosts?\b|\binstant|\bstocks?\b|\bshares?\b|\bUSDC\b|\bcrypto|stripe|paypal|square|adyen|coinbase|robinhood|\btrust|\bsafe|\bsecure|\bverif|\brecommend|\bofficial|\bthis store\b|\blike this\b|\btoo\b/i

export function spreadReceiptPins(check: Check): void {
  // ── The words ──
  const said = `${OWN_STORE.ask} ${OWN_STORE.open}`
  check('own store (words): a question to the reader, then the link\'s own words; two short sentences at most', /\?$/.test(OWN_STORE.ask) && /\byour(self)?\b/i.test(said) && said.length <= 60 && Object.keys(OWN_STORE).sort().join() === 'ask,open', said)
  check('own store (words): no price, number, promise, other company or stock word, and nothing about the store that was paid', !NOT_SAID.test(said), said.match(NOT_SAID)?.[0])
  check('own store (words): the visible word is "store"', /\bstore\b/.test(OWN_STORE.open) && !/\bmerchant|\bshop\b|\baccount\b/i.test(said), said)

  // ── The line itself ──
  const line = code('components/checkout/OwnStoreLine.tsx')
  check('own store (line): one plain link to STORE_START_PATH, read from lib/checkout/start-path, never a typed address', STORE_START_PATH === '/start' && /import \{ STORE_START_PATH \} from '@\/lib\/checkout\/start-path'/.test(line) && count(line, /<a\b/g) === 1 && /<a href=\{STORE_START_PATH\} target="_blank" rel="noopener noreferrer">/.test(line) && count(line, /href=/g) === 1 && !/SpineLink|SignInFlowLink|CreateAccountButton/.test(line))
  check('own store (line): text, never a button, and it does nothing but draw (no state, no effect, no read, no press handler)', !/<button|\bbtn\b|role="button"|onClick|useState|useEffect|useRef|fetch\(|navigator\.|window\.|localStorage/.test(line) && !/'use client'/.test(line))
  check('own store (line): its words are the words file\'s, the question first and the link last', /\{OWN_STORE\.ask\}/.test(line) && /\{OWN_STORE\.open\}/.test(line) && line.indexOf('{OWN_STORE.ask}') < line.indexOf('<a ') && line.indexOf('<a ') < line.indexOf('{OWN_STORE.open}') && new RegExp(`<p className=\\{className\\} ${MARK}>`).test(line))

  // ── Only two places draw it ──
  const users = [...walk('app'), ...walk('components')].filter((f) => /\.tsx?$/.test(f) && /<OwnStoreLine\b/.test(src(f))).map((f) => f.split(path.sep).join('/')).sort()
  check('own store (where): the paid receipt and the paid thank-you page draw it, and nothing else in the app does', users.join() === 'app/pay/thanks/ThanksView.tsx,components/checkout/PayOrder.tsx', users)

  // ── The pay page: the paid receipt only, and last ──
  const pay = code('components/checkout/PayOrder.tsx')
  const RECEIPT_TEST = "{order.status === 'paid' && !step && ("
  const OWN = "{order.status === 'paid' && !step && <OwnStoreLine className=\"cko__own\" />}"
  check('own store (pay page): drawn once, under the very test that draws the receipt (paid, and not a step of a job)', count(pay, /<OwnStoreLine\b/g) === 1 && pay.includes(OWN) && pay.includes(`${RECEIPT_TEST}\n        <div className="cko__receipt cko__state--done" data-cko-receipt role="status">`))
  const at = pay.indexOf(OWN)
  const above = ['data-cko-pay', 'data-cko-steps', 'data-cko-processing', 'data-cko-receipt', 'data-cko-vouch', 'data-cko-continue', 'data-cko-return', 'data-cko-copy-receipt', 'window.print()', 'mailto:hello@pantessa.com', 'data-cko-note', 'data-cko-restart', 'data-cko-back', 'className="cko__foot mono"']
  const notAbove = above.filter((n) => !pay.includes(n) || pay.lastIndexOf(n) > at)
  check('own store (pay page): below the pay button, the steps, the receipt, the note on who a store is, the way back, the help line and the footer', at > 0 && notAbove.length === 0, notAbove)
  check('own store (pay page): it is the last thing in the page\'s section, outside the receipt\'s box and its status region', /<OwnStoreLine className="cko__own" \/>\}\s*<\/section>\s*\)\s*\}\s*$/.test(pay) && pay.indexOf('</div>\n      )}\n      {order.status === \'expired\'') < at)
  const copied = /const receiptText = \[([\s\S]*?)\]\.join\('\\n'\)/.exec(pay)?.[1] ?? ''
  check('own store (copied receipt): the copied text is built from the order alone; the pay page never reads the line\'s words', copied.includes('`Paid to ${order.merchant}`') && !/OWN_STORE|own-store|STORE_START_PATH|start-path|Open your|Take payments/.test(pay) && /copy\('receipt', receiptText\)/.test(pay), copied.slice(0, 120))

  // ── The thank-you page: the paid screen only, and last ──
  const thanks = code('app/pay/thanks/ThanksView.tsx')
  const paidFrom = thanks.indexOf("if (o.status === 'paid') {")
  const paidTo = thanks.indexOf("if (o.status === 'processing') {")
  const own = thanks.indexOf('<OwnStoreLine className="ckt__own" />')
  check('own store (thank-you page): drawn once, inside the paid screen and no other (loading, unknown, unreachable, being confirmed, not paid, expired, failed)', count(thanks, /<OwnStoreLine\b/g) === 1 && paidFrom > 0 && paidTo > paidFrom && own > paidFrom && own < paidTo && /<Frame state="paid">/.test(thanks.slice(paidFrom, own)) && count(thanks.slice(paidFrom, paidTo), /<Frame state=/g) === 1)
  check('own store (thank-you page): last on the paid screen, after the order number and "You can close this page."', /\{ref\}\s*<p className="ckt__fine">You can close this page\.<\/p>\s*<OwnStoreLine className="ckt__own" \/>\s*<\/Frame>/.test(thanks.slice(paidFrom, paidTo)))

  // ── The styles: quiet on screen, absent on paper ──
  const css = src('components/checkout/checkout.css')
  const tcss = src('app/pay/thanks/thanks.css')
  const rule = (sheet: string, sel: string) => new RegExp(`^${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`, 'm').exec(sheet)?.[1] ?? ''
  const quiet = (r: string) => /font-size: 1[12]px;/.test(r) && /color: var\(--muted-2\);/.test(r) && !/background|font-weight|border-radius|text-transform|box-shadow|gradient/.test(r)
  check('own store (styles): small and muted on both pages, with no fill, no weight and no button shape', quiet(rule(css, '.cko__own')) && quiet(rule(tcss, '.ckt__own')) && !/border/.test(rule(css, '.cko__own')) && /text-decoration: underline/.test(rule(css, '.cko__own a')) && /text-decoration: underline/.test(rule(tcss, '.ckt__own a')) && !/var\(--(accent|hot|up|down)\)/.test(rule(css, '.cko__own') + rule(css, '.cko__own a') + rule(css, '.cko__own a:hover') + rule(tcss, '.ckt__own') + rule(tcss, '.ckt__own a') + rule(tcss, '.ckt__own a:hover')), { cko: rule(css, '.cko__own'), ckt: rule(tcss, '.ckt__own') })
  const hidden = (block: string, sel: string) => new RegExp(`(^|[\\s,])${sel.replace(/[.]/g, '\\.')}[\\s,][^{}]*\\{ display: none !important; \\}|(^|[\\s,])${sel.replace(/[.]/g, '\\.')} \\{ display: none !important; \\}`).test(block)
  check('own store (paper): each page\'s print rules hide it; the receipt\'s note on who a store is still prints', hidden(printOf(css), '.cko__own') && hidden(printOf(tcss), '.ckt__own') && !/cko__vouch|cko__rows|cko__receipthead \{ display|cko__foot/.test(printOf(css).split('\n')[1] ?? ''), { cko: printOf(css).trim().slice(0, 160), ckt: printOf(tcss).trim() })
  check('own store (styles): each sheet draws only its own prefix', !/\.ckt/.test(css) && !/\.cko/.test(tcss) && count(css, /^\.cko__own\b/gm) === 3 && count(tcss, /^\.ckt__own\b/gm) === 3)
}

// ── Served: one throwaway store on the TEST database, against a local `next start` ──
export async function spreadReceiptServedPins(check: Check, base: string): Promise<void> {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base)) {
    check('own store served: BASE is a local server', false, base)
    return
  }
  if (!/ep-tiny-butterfly/.test(process.env.DATABASE_URL ?? '')) {
    check('own store served: the pins read the TEST database', false)
    return
  }
  const seedRun = (...args: string[]) => JSON.parse(execFileSync('npx', ['tsx', 'scripts/checkout-drive-seed.ts', ...args], { encoding: 'utf8' }).trim().split('\n').pop()!) as Record<string, string>
  const seed = seedRun('--seed', '')
  const { default: prisma } = await import('../lib/db')
  const H = { authorization: `Bearer ${seed.apiKey}`, 'content-type': 'application/json', 'x-yf-internal-run': '1' }
  const make = async () => {
    const r = await fetch(`${base}/api/checkout/orders`, { method: 'POST', headers: H, body: JSON.stringify({ amount: '12.34', currency: 'USD', successUrl: 'https://shop.example/done', cancelUrl: 'https://shop.example/back', description: 'Two tickets' }) })
    const j = (await r.json()) as { id?: string }
    if (r.status !== 201 || !j.id) throw new Error(`the order was not made: ${r.status}`)
    return j.id
  }
  const page = async (id: string) => (await fetch(`${base}/pay/${id}`, { headers: { 'x-yf-internal-run': '1' } })).text()
  const section = (html: string) => /<section class="cko"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''
  const statusOf = (html: string) => /data-cko-status="([a-z]+)"/.exec(html)?.[1] ?? null
  const has = (html: string) => html.includes(MARK) || html.includes(OWN_STORE.ask) || html.includes(OWN_STORE.open)
  try {
    const id = await make()
    const open = await page(id)
    check('own store served: an order waiting to be paid has no such line anywhere on its page', statusOf(open) === 'open' && /data-cko-pay/.test(open) && !has(open), statusOf(open))

    seedRun('--state', id, 'settling')
    const confirming = await page(id)
    check('own store served: an order being confirmed has no such line', statusOf(confirming) === 'processing' && /data-cko-processing/.test(confirming) && !has(confirming), statusOf(confirming))

    seedRun('--state', id, 'failed')
    const failed = await page(id)
    check('own store served: an order that failed has no such line', statusOf(failed) === 'failed' && /hello@pantessa\.com/.test(failed) && !has(failed), statusOf(failed))

    const second = await make()
    seedRun('--expire', second)
    const expired = await page(second)
    check('own store served: an order that ran out of time has no such line', statusOf(expired) === 'expired' && !has(expired), statusOf(expired))

    const unknown = await page(`co_${'q'.repeat(24)}`)
    check('own store served: an address with no order has no such line', statusOf(unknown) === 'unknown' && !has(unknown), statusOf(unknown))

    // Paid, as the pay route leaves a row: only this pin's own order, stamped internal, on a drive store.
    const row = await prisma.checkoutOrder.findUnique({ where: { id } })
    if (!row?.isInternal || row.merchantId !== seed.merchantId || !seed.merchantId.startsWith('cm_drive')) throw new Error('not this pin\'s own order')
    await prisma.checkoutOrder.update({ where: { id }, data: { status: 'paid', paidAt: new Date(), payer: `0x${'0'.repeat(39)}1`, txHash: `0x${'ab'.repeat(32)}`, webhookDeliveredAt: new Date() } })
    const paid = await page(id)
    const sec = section(paid)
    const at = sec.indexOf(MARK)
    const before = ['data-cko-receipt', 'data-cko-vouch', 'data-cko-continue', 'data-cko-copy-receipt', 'class="cko__foot']
    check('own store served: a paid order\'s page draws the line once, with one link to the start page', statusOf(paid) === 'paid' && count(paid, new RegExp(MARK, 'g')) === 1 && at > 0 && new RegExp(`<p class="cko__own" ${MARK}="true">${OWN_STORE.ask.replace('?', '\\?')}(<!-- -->)? (<!-- -->)?<a href="${STORE_START_PATH}" target="_blank" rel="noopener noreferrer">${OWN_STORE.open}</a></p>`).test(sec), sec.slice(Math.max(0, at - 60), at + 260))
    check('own store served: it comes after the receipt, the note on who a store is, the button back to the store, the copy and print line and the footer, and nothing follows it', before.every((n) => sec.includes(n) && sec.indexOf(n) < at) && /<\/a><\/p><\/section>$/.test(sec) && /<a class="btn btn--solid cko__pay cko__go" href="https:\/\/shop\.example\/done\?order=/.test(sec), before.filter((n) => !sec.includes(n) || sec.indexOf(n) > at))
    check('own store served: the receipt\'s box holds none of it (the box is the buyer\'s)', (() => { const box = /<div class="cko__receipt[\s\S]*?<p class="cko__receiptacts"[\s\S]*?<\/p><\/div>/.exec(sec)?.[0] ?? ''; return box.length > 200 && !has(box) })())

    const sheets = [...paid.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1])
    const served = (await Promise.all(sheets.map(async (h) => (await fetch(new URL(h, base))).text()))).join('\n')
    check('own store served: the served styles hide it on paper', /@media print\{[^@]*\.cko__own[^{}]*\{display:none!important\}/.test(served.replace(/\s*([{}:;,!])\s*/g, '$1')), `${sheets.length} sheets, ${served.length} bytes`)

    // The thank-you page reads the order in the browser: the server's HTML is the "checking" screen for any order.
    const thanks = await (await fetch(`${base}/pay/thanks?order=${id}`)).text()
    const thanksNone = await (await fetch(`${base}/pay/thanks`)).text()
    check('own store served: the thank-you page has no such line while it is still checking, or when there is no order', /data-cko-thanks="loading"/.test(thanks) && !has(thanks) && /data-cko-thanks="unknown"/.test(thanksNone) && !has(thanksNone))
    const start = await fetch(`${base}${STORE_START_PATH}`)
    check('own store served: the link\'s page answers', start.status === 200 && /Open your store/.test(await start.text()), start.status)
  } finally {
    await prisma.$disconnect().catch(() => {})
    execFileSync('npx', ['tsx', 'scripts/checkout-drive-seed.ts', '--clean', seed.merchantId, seed.keyId], { encoding: 'utf8' })
  }
}

if (process.argv[1]?.endsWith('spread-receipt-pins.ts')) {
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
      console.log(`  FAIL  ${name}${extra === undefined ? '' : `  (${JSON.stringify(extra)?.slice(0, 500)})`}`)
    }
  }
  spreadReceiptPins(check)
  const base = (process.env.BASE ?? '').replace(/\/+$/, '')
  ;(base ? spreadReceiptServedPins(check, base) : Promise.resolve())
    .then(() => {
      console.log(`\nspread receipt pins: ${pass} passed, ${fail} failed${base ? '' : ' (served pages not walked: no BASE)'}\n`)
      process.exit(fail ? 1 : 0)
    })
    .catch((e) => {
      console.error(e)
      process.exit(1)
    })
}
