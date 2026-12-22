// Squad simplify, lane pay (2026-12-18): Checkout's hosted pages read like a checkout, not like the app.
//
//   npx tsx scripts/simplify-pay-pins.ts                       the source pins
//   BASE=http://localhost:<port> npx tsx scripts/simplify-pay-pins.ts   and the served pages
//
// What is pinned: no app navigation on /pay/* and one slim frame (the mark, the wallet chip) on every state of both
// pages; the column reads merchant, what for, amount, button, then the ways; the ways to pay name the way the server's
// plan picked over the button and show at most MORE_WAYS other rows before "Show all"; the link landing that shares
// the list keeps its own layout; every data-cko-* the checkout drive reads is still drawn. The plan, its sentences and
// what is paid to whom are not this lane's: those stay pinned in scripts/checkout-*-pins.ts and the drive.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

type Check = (name: string, ok: boolean, extra?: string) => void
const src = (p: string) => readFileSync(p, 'utf8')
/** Source with its comments taken out, so a pin reads code and not the words about it. */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name.startsWith('.')) continue
    const p = path.join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) cssFiles(p, out)
    else if (name.endsWith('.css')) out.push(p)
  }
  return out
}

export async function simplifyPayPins(check: Check): Promise<void> {
  const nav = code('components/Navigation.tsx')
  const frame = code('components/checkout/PayFrame.tsx')
  const orderPage = code('app/pay/[id]/page.tsx')
  const linkPage = code('app/pay/l/[id]/page.tsx')
  const payOrder = code('components/checkout/PayOrder.tsx')
  const openLink = code('components/checkout/OpenPayLink.tsx')
  const ways = code('components/checkout/WaysToPay.tsx')
  const fund = code('components/checkout/FundOrder.tsx')
  const linkWays = code('components/link-pay/LinkWays.tsx')
  const css = src('components/checkout/checkout.css')

  check(
    'simplify pay (frame): the site nav draws nothing on /pay/ (the order page and the pay link page), before the brochure tabs are reached',
    /if \(pathname\.startsWith\('\/pay\/'\)\) return null/.test(nav) && nav.indexOf("pathname.startsWith('/pay/')") < nav.indexOf('const inDashboard'),
  )
  check(
    'simplify pay (frame): every state of both pages wears PayFrame (the order, no such order; the link, no such link) and no page draws a bare <main> of its own',
    (orderPage.match(/<PayFrame>/g) ?? []).length === 2 && (linkPage.match(/<PayFrame>/g) ?? []).length === 2 && !/<main>/.test(orderPage + linkPage) && /<main className="ckof__main">\{children\}<\/main>/.test(frame),
  )
  check(
    'simplify pay (frame): the top line is the mark linking home and the wallet chip; the chip connects through the unified connect-only door (useConnectToAct), never RainbowKit\'s connect modal, and asks for no sign-in',
    /<Link href="\/" className="ckof__home"/.test(frame) && /<Logo size=\{16\} \/>/.test(frame) && /useConnectToAct\(/.test(frame) && /act\('connect'\)/.test(frame) && !/openConnectModal|ConnectButton|connectAndSignIn|signIn\(|createSiweMessage/.test(frame) && /openAccountModal/.test(frame),
  )
  check(
    'simplify pay (frame): the chip is drawn only after mount (wallet state exists only in the browser), in a seat of its own size before',
    /if \(!mounted\) return <span className="ckof__chip ckof__chip--seat" aria-hidden \/>/.test(frame),
  )
  const at = (s: string, needle: string) => s.indexOf(needle)
  // Every needle must be there: a missing one answers -1, which sorts first and would pass an order check.
  const allIn = (s: string, needles: string[]) => needles.every((n) => s.includes(n))
  check(
    'simplify pay (column): the order page reads, top to bottom, who is paid, what for, the amount, its USDC, the hold, then the button and the ways',
    allIn(payOrder, ['className={whatFor ?', 'data-cko-what', '<p className="cko__amount">', 'cko__usdc mono', 'data-cko-clock', '<FundOrder']) && at(payOrder, 'className={whatFor ?') < at(payOrder, 'data-cko-what') && at(payOrder, 'data-cko-what') < at(payOrder, '<p className="cko__amount">') && at(payOrder, '<p className="cko__amount">') < at(payOrder, 'cko__usdc mono') && at(payOrder, 'cko__usdc mono') < at(payOrder, 'data-cko-clock') && at(payOrder, 'data-cko-clock') < at(payOrder, '<FundOrder') && (payOrder.match(/data-cko-clock/g) ?? []).length === 1,
  )
  check(
    'simplify pay (column): the pay link page reads who is paid, what for, the amount, then its one button',
    allIn(openLink, ['cko__merchant', 'data-cko-what', 'data-cko-link-amount', 'data-cko-link-open']) && at(openLink, 'cko__merchant') < at(openLink, 'data-cko-what') && at(openLink, 'data-cko-what') < at(openLink, 'data-cko-link-amount') && at(openLink, 'data-cko-link-amount') < at(openLink, 'data-cko-link-open'),
  )

  // The ways to pay.
  check('simplify pay (ways): at most four other ways show beside the picked ones', /export const MORE_WAYS = 4\n/.test(ways) && /others\.slice\(0, MORE_WAYS\)/.test(ways))
  const focused = ways.slice(ways.indexOf('if (focused && !nothing)'), ways.indexOf('return (', ways.indexOf('if (focused && !nothing)')) + 4000)
  check(
    'simplify pay (ways): the checkout layout names the picked way over the button, then draws the button, then the rows; a picked row is never hidden; the rest sit behind a Show all press',
    focused.length > 100 && at(focused, 'data-cko-way') < at(focused, "plan?.kind === 'direct' && children") && at(focused, "plan?.kind === 'direct' && children") < at(focused, '{startButton}') && at(focused, '{startButton}') < at(focused, 'data-cko-fund-head') && at(focused, 'data-cko-fund-head') < at(focused, '{picked.map(row)}') && at(focused, '{picked.map(row)}') < at(focused, '{shown.map(row)}') && /data-cko-ways-more/.test(focused) && /Show all \$\{ways\} ways/.test(focused),
  )
  check(
    'simplify pay (ways): the picked way is the server\'s pick, read from its answer (the plan\'s kind, its legs, the ticks it returned); the page ranks nothing of its own beyond putting unusable rows last',
    /const legSources = legs\.filter\(\(l\) => !l\.gas\)\.map\(\(l\) => listed\.find\(\(s\) => s\.id === l\.sourceId\)\)/.test(focused) && // RE-PINNED 2026-12-19 (website#1270): USDC on Base is not a picked row while shares are being SENT to a shop that takes them (`!sending`); every other case reads as before.
    /const pickedRow = \(s: WaySource\) => \(s\.kind === 'direct' \? \(heldCovers \? ticked\.size === 0 : !sending\) : ticked\.has\(s\.id\)\)/.test(focused) && !/\.sort\(\(a, b\) => (b|a)\.(valueUsd|spendableUsd)/.test(ways),
  )
  check(
    'simplify pay (ways): picking and combining are unchanged: one toggle for both layouts, a way that covers it alone is picked alone, ways that cover part combine',
    (ways.match(/const toggle = \(s: WaySource\) =>/g) ?? []).length === 1 && // RE-PINNED 2026-12-19 (website#1270): shares a shop takes as they are combine only with each other (`!sameWay` picks alone); the two rules above are unchanged.
    /pick\(s\.alone \|\| !combining \|\| !sameWay \? \[s\.id\] : \[\.\.\.ticked, s\.id\]\)/.test(ways) && (ways.match(/onChange=\{\(\) => toggle\(s\)\}/g) ?? []).length === 1,
  )
  check(
    'simplify pay (ways): the order page asks for the checkout layout; the intent-link landing that shares the list keeps its own',
    /<WaysToPay[\s\S]*?\n\s*focused\n/.test(fund) && !/focused/.test(linkWays),
  )
  const drawn = [payOrder, ways, openLink].join('\n')
  const read = ['data-cko-pay', 'data-cko-status', 'data-cko-note', 'data-cko-wallet', 'data-cko-fund', 'data-cko-ways', 'data-cko-fund-head', 'data-cko-fund-start', 'data-cko-fund-sum', 'data-cko-fund-short', 'data-cko-fund-none', 'data-cko-fund-note', 'data-cko-source', 'data-cko-source-state', 'data-cko-legs', 'data-cko-stock-notice', 'data-cko-clock', 'data-cko-what', 'data-cko-funding', 'data-cko-link', 'data-cko-link-open', 'data-cko-link-note', 'data-cko-link-says', 'data-cko-link-amount', 'data-cko-link-quote']
  const missing = read.filter((a) => !drawn.includes(`${a}=`) && !drawn.includes(`${a} `) && !drawn.includes(`${a}>`))
  check('simplify pay (drive): every data-cko-* attribute the checkout drive and the link drive read is still drawn', missing.length === 0, missing.join(' '))

  // The styles.
  const others = cssFiles('.').filter((f) => path.resolve(f) !== path.resolve('components/checkout/checkout.css') && !f.includes(`${path.sep}public${path.sep}charting_library`))
  const clash = others.filter((f) => /\.ckof(__|\b)/.test(src(f)))
  check('simplify pay (styles): the frame\'s prefix `ckof` is used by no other sheet in the repo', clash.length === 0 && /\.ckof__top \{/.test(css), clash.join(' '))
  check(
    'simplify pay (styles): no colour of its own: the chip and the picked tick wear --accent, nothing wears --up but the paid state',
    /\.ckof__dot \{[^}]*var\(--accent\)/.test(css) && /accent-color: var\(--accent\)/.test(css) && css.replace(/\.cko__state--done \{[^}]*\}/g, '').match(/var\(--up\)/) === null && /\.cko__state--done \{[^}]*var\(--up\)/.test(css) && !/#[0-9a-f]{3,8}\b/i.test(css.slice(css.indexOf('.ckof {'))),
  )

  // Served, when a server is named.
  const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
  if (BASE) {
    const page = async (p: string) => (await fetch(`${BASE}${p}`, { headers: { 'x-yf-internal-run': '1' } })).text()
    const [order, link] = await Promise.all([page('/pay/co_zzzzzzzzzzzzzzzzzzzzzzzz'), page('/pay/l/pl_zzzzzzzzzzzzzzzz')])
    const framed = (h: string) => h.includes('class="ckof__top"') && /<a class="ckof__home"[^>]*href="\/"/.test(h) && !h.includes('nav__tab') && !/>Pricing<|>Blog<|>Markets</.test(h)
    check('simplify pay (served): the no-such-order page is framed (the mark home, no app nav tabs)', framed(order) && order.includes('data-cko-status="unknown"'), order.slice(0, 120))
    check('simplify pay (served): the no-such-link page is framed the same', framed(link) && link.includes('data-cko-link="unknown"'), link.slice(0, 120))
  }
}

// ── On its own ──
if (process.argv[1]?.endsWith('simplify-pay-pins.ts')) {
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
    await simplifyPayPins(check)
    const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
    console.log(`\nsimplify pay pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served pages not walked: no BASE)'}\n`)
    process.exit(fail ? 1 : 0)
  })().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
