// Paying from tokenized stocks, as a buyer reads it on the pay page (2026-12-29): its pins.
//
//   npx tsx scripts/stocks-buyer-pins.ts                                   the source pins
//   BASE=http://localhost:<port> EXPECT_STOCKS=on|off npx tsx scripts/stocks-buyer-pins.ts
//                                                                          and the served pages, read as HTML
//   ... FUND_FILE=<the server's CHECKOUT_FUND_FAKE_FILE> [CDP_PORT=<port>]   and the list, drawn in a browser
//
// What is pinned:
//   · the notice that giving up or selling shares can be a taxable event is the server's own sentence, drawn whole,
//     ABOVE the button it guards, in both layouts of the list, and the button waits for it;
//   · every share row says which of the two things it is: "Sold for USDC in your own wallet" or "Shares as they are",
//     and so does the picked way over the button;
//   · the receipt of an order paid in shares says shares and never USDC;
//   · with the server's stocks switch off, the pay page carries no stock word;
//   · after the stock door refuses to price a pick, the list is read again (fresh, then the same pick), by the list's
//     own request, and the door's sentence stays on screen; once the door has priced a pick, the step line shows the
//     priced numbers; USDC on Base can be picked back while shares are picked, when it covers the order; a wallet whose
//     shares only lack gas is told so, with no dollar figure for the gas; the server's sentences say "store".
//
// SHOTS=<folder> saves the four scenes of the last group at each width as payfix-*.png.
//
// Served (BASE): a local `next start` on the TEST database with the payment double on, one throwaway store stamped
// internal and removed at the end. EXPECT_STOCKS says which server this is (started with CHECKOUT_STOCK_SOURCES=1 or
// without). The browser part needs the wallet double's file (FUND_FILE) and Chrome; its wallet refuses everything.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DIRECT_NOTICE } from '../lib/checkout/stock-direct'
import { STOCK_NOTICE } from '../lib/checkout/funding'

type Check = (name: string, ok: boolean, extra?: unknown) => void
const src = (p: string) => readFileSync(p, 'utf8')
/** Source with its comments taken out, so a pin reads code and not the words about it. */
const code = (p: string) => src(p).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const at = (s: string, needle: string) => s.indexOf(needle)

const SOLD = 'Sold for USDC in your own wallet'
const SHARES = 'Shares as they are'
const STOCK_WORD = /\b(stocks?|shares?|tokenized|robinhood)\b/i

export function stocksBuyerPins(check: Check): void {
  const ways = code('components/checkout/WaysToPay.tsx')
  const fund = code('components/checkout/FundOrder.tsx')
  const direct = code('components/checkout/StockDirect.tsx')
  const pay = code('components/checkout/PayOrder.tsx')

  // ── The notice ──
  check('notice: both of the server\'s notices still say a taxable event, and which thing the store receives', /taxable event/.test(STOCK_NOTICE) && /sells some of your shares/.test(STOCK_NOTICE) && /taxable event/.test(DIRECT_NOTICE) && /shares themselves/.test(DIRECT_NOTICE))
  const noticeEl = /const notice =\s*\(plan\?\.kind === 'legs' \|\| sending\) && answer\.notice \? \(([\s\S]*?)\) : null/.exec(ways)?.[1] ?? ''
  check(
    'notice: the page draws the server\'s sentence whole, as text beside a box to tick, and writes no notice of its own',
    /<label className="cko__notice" data-cko-stock-notice>/.test(noticeEl) && /<input type="checkbox" checked=\{noticeSeen\} onChange=\{\(e\) => setNoticeSeen\(e\.target\.checked\)\} \/>/.test(noticeEl) && /<span>\{answer\.notice\}<\/span>/.test(noticeEl) && (ways.match(/answer\.notice\}/g) ?? []).length === 1 && !/taxable/i.test(ways + fund + direct),
    noticeEl.slice(0, 200),
  )
  const focused = ways.slice(at(ways, 'if (focused && !nothing)'), at(ways, '\n  return (\n    <div className="cko__fund" data-cko-fund='))
  const plain = ways.slice(at(ways, '\n  return (\n    <div className="cko__fund" data-cko-fund='))
  check(
    'notice: in the checkout layout it stands above the pay button, the start button and the send button, and below the steps it is about',
    focused.length > 500 && at(focused, '{legList}') > 0 && at(focused, '{legList}') < at(focused, '{notice}') && at(focused, '{notice}') < at(focused, "{plan?.kind === 'direct' && children}") && at(focused, '{notice}') < at(focused, '{startButton}') && (focused.match(/\{notice\}/g) ?? []).length === 1 && (focused.match(/\{startButton\}/g) ?? []).length === 1,
  )
  check('notice: in the other layout it stands above the button too', plain.length > 500 && at(plain, '{notice}') > 0 && at(plain, '{notice}') < at(plain, '{startButton}') && (plain.match(/\{notice\}/g) ?? []).length === 1 && (plain.match(/\{startButton\}/g) ?? []).length === 1)
  check(
    'notice: neither button can be pressed until it is ticked, and the tick is sent with the press',
    /data-cko-fund-start disabled=\{frozen \|\| \(!!answer\.notice && !noticeSeen\)\}/.test(ways) && /frozen: frozen \|\| \(!!answer\.notice && !noticeSeen\)/.test(ways) && /\.\.\.\(answer\.notice \? \{ stockNoticeSeen: noticeSeen \} : \{\}\)/.test(ways) && /stockNoticeSeen: noticeSeen/.test(direct) && /disabled=\{disabled \|\| busy !== null \|\| !!sent\}/.test(direct),
  )

  // ── Which of the two things a row is ──
  check(
    'rows: a share row has a line of its own saying which thing it is, sold for USDC in the buyer\'s own wallet or shares as they are, and no other row has it',
    /const rowKind = \(s: WaySource\) => \(s\.kind !== 'stock' \? null : s\.direct \? \(words\.rowShares \?\? '([^']*)'\) : \(words\.rowSold \?\? '([^']*)'\)\)/.test(ways) && ways.includes(`words.rowShares ?? '${SHARES}.`) && ways.includes(`words.rowSold ?? '${SOLD}.`) && /<span className="cko__sourcekind" data-cko-source-says>\s*\{rowKind\(s\)\}\s*<\/span>/.test(ways) && /data-cko-source-kind=\{s\.kind === 'stock' \? \(s\.direct \? 'shares' : 'sold'\) : undefined\}/.test(ways),
  )
  check(
    'rows: the order page\'s own words say the same and add what the store receives',
    new RegExp(`rowSold: '${SOLD}\\. The store receives USDC\\.'`).test(fund) && new RegExp(`rowShares: '${SHARES}\\. The store receives the shares\\.'`).test(fund) && fund.includes(`planSold: \`${SOLD}. \${merchant} receives USDC, not shares.\``) && fund.includes(`planShares: \`${SHARES}. Nothing is sold: \${merchant} receives the shares themselves.\``),
  )
  check(
    'rows: a share row says how many shares are held and what they are worth; the picked way says it over the button; the steps say how many shares leave and what they are worth',
    /const holds = \(s: WaySource\) => `Holds \$\{units\(s\.balance\)\} \$\{s\.symbol\}, worth \$\{usd\(s\.valueUsd\)\}`/.test(ways) && /data-cko-way-kind=\{sending \? 'shares' : 'sold'\}/.test(ways) && /Send about \{l\.amount\} \{l\.symbol\} on \{l\.chain\}, worth about \{usd\(l\.usd\)\}, \{words\.sendTo \?\? 'to the store'\}/.test(ways) && /`Sell \$\{l\.amount\} \$\{l\.symbol\} on \$\{l\.chain\} for about \$\{usd\(l\.usd\)\} of USDC\./.test(ways),
  )
  check(
    'rows: a sale\'s button says it sells, the count of signatures says where they are made, and the minutes say what they measure',
    /sellLabel: 'Sell shares and pay'/.test(fund) && /soldLeg \? \(words\.sellLabel \?\? words\.startLabel\) : words\.startLabel/.test(ways) && /signatures in your wallet, about \$\{plan\.minutes\} min from start to finish/.test(ways) && /about \{plan\.minutes\} minutes from start to finish\./.test(ways),
  )
  check(
    'gas: a share row that lacks gas says what to do, under the server\'s reason; a wallet that cannot pay at all is still shown what it holds and cannot use; sending says who pays the network fee',
    /data-cko-gas-help/.test(ways) && /send a little ETH to this wallet on \{s\.chain\}/.test(ways) && /\{nothing && blocked\.length > 0 \? \(/.test(ways) && /const blocked = sources\.filter\(\(s\) => !!s\.unavailable\)/.test(ways) && /Sending costs a small network fee in ETH on Robinhood Chain, paid from this wallet: a few cents of ETH there is enough\./.test(ways),
  )
  // The sentences a buyer reads: quoted strings and JSX text of more than two words, with their ${...} parts taken out.
  const sentences = (s: string) => [...s.matchAll(/'([^'\n]*)'|`([^`]*)`|>([^<>{}]+)</g)].map((m) => (m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, ' ')).filter((t) => t.trim().split(/\s+/).length > 2)
  const jargon = [ways, fund, direct].flatMap(sentences).filter((t) => /\b(Permit2|bridge[sd]?|legs?)\b/i.test(t.replace(/'(legs|bridge)'/g, '')))
  const shops = [ways, fund, direct, pay].flatMap(sentences).filter((t) => /\bshops?\b/i.test(t))
  check('words: the buyer is never told "Permit2", "bridge" or "leg", and the store is never "the shop" in the page\'s own sentences', jargon.length === 0 && shops.length === 0, [...jargon, ...shops].map((t) => t.slice(0, 80)))

  // ── After the press: one reading, the priced numbers, the way back to USDC ──
  const server = ['lib/checkout/stock-direct.ts', 'lib/checkout/stock-direct-server.ts', 'lib/checkout/funding.ts', 'lib/checkout/fund-server.ts'].map(code) // lib/checkout/pay.ts is left exactly as on main: its four refusals still say "shop"
  check(
    'refusal: when the stock door refuses to price a pick on an open order, the button hands its sentence to the list; an order that is over keeps the sentence under the button',
    /if \(onRefused && \(data\.status === 'short' \|\| data\.status === 'refused' \|\| data\.status === 'unread'\)\) onRefused\(said\)\s*else setNote\(said\)/.test(direct) && /onRefused: \(said\) => void reread\(said\)/.test(ways) && /onRefused=\{onRefused\}/.test(fund),
  )
  const reread = /const reread = async \(said: string\) => \{([\s\S]*?)\n  \}\n/.exec(ways)?.[1] ?? ''
  check(
    'refusal: the list is read again fresh, then the SAME pick is planned from that reading (never a row the reading no longer offers; with none left, the notice is asked for again), and the door\'s sentence is kept unless the list now says it itself',
    reread.length > 200 && at(reread, 'const kept = [...ticked]') > 0 && at(reread, 'setNote(said)') > 0 && at(reread, 'let data = await ask({})') < at(reread, 'data = await ask({ select: still })') && at(reread, 'let data = await ask({})') > 0 && /const still = kept\.filter\(\(id\) => data\?\.sources\?\.some\(\(s\) => s\.id === id && !s\.unavailable\)\)/.test(reread) && /else setNoticeSeen\(false\)/.test(reread) && /if \(data\.plan\?\.kind === 'short' && still\.length === kept\.length\) setNote\(null\)/.test(reread) && !/start: true|stockNoticeSeen|fetch\(/.test(reread),
    reread.slice(0, 200),
  )
  check(
    'refusal: reading again is the list\'s own request and no other: one fetch in the list (its endpoint), one in the button (the stock door), and what each sends is unchanged',
    (ways.match(/fetch\(/g) ?? []).length === 1 && /fetch\(endpoint, \{ method: 'POST', headers: \{ 'content-type': 'application\/json' \}, body: JSON\.stringify\(\{ payer, \.\.\.body \}\) \}\)/.test(ways) && (direct.match(/fetch\(/g) ?? []).length === 1 && /const path = `\/api\/checkout\/orders\/\$\{orderId\}\/stock`/.test(direct) && /post\(\{ payer, select: selected, stockNoticeSeen: noticeSeen \}\)/.test(direct) && (direct.match(/post\(\{/g) ?? []).length === 2 && /post\(\{ txHash \}\)/.test(direct),
  )
  check(
    'priced: once the door has priced a pick the step line shows the door\'s numbers for that pick only; they are words on screen, and the wallet is still asked for the plan\'s own transaction',
    /onQuoted\?\.\(plan\.legs\.map\(\(l\) => \(\{ symbol: l\.symbol, amount: l\.amount, usd: l\.usd \}\)\)\)/.test(direct) && /onQuoted: \(priced\) => setQuoted\(\{ pick: pickKey, legs: priced \}\)/.test(ways) && /const quotedLegs = sending && quoted\?\.pick === pickKey \? quoted\.legs : null/.test(ways) && /data-cko-send-quoted/.test(ways) && /Send \{q\.amount\} \{q\.symbol\} on /.test(ways) && (ways.match(/quotedLegs/g) ?? []).length === 5 && !/quoted/.test(direct.replace(/onQuoted|'quoted'/g, '')) && /sendTransactionAsync\(\{ to: plan\.tx\.to, data: plan\.tx\.data, chainId: plan\.chainId \}\)/.test(direct) && /batchCalldata\(plan, payer, signature\)/.test(direct),
    (ways.match(/quotedLegs/g) ?? []).length,
  )
  check(
    'usdc: whether USDC on Base covers the order alone is the server\'s reading (the plan\'s held USDC, or the row it marks alone); then its switch can be pressed while shares are picked, and the count of ways counts it',
    /const usdcCoversOf = \(a: WaysAnswer\) => \(a\.plan\?\.heldUsd \?\? 0\) >= Number\(a\.amountUsdc \?\? Infinity\) \|\| \(a\.sources \?\? \[\]\)\.some\(\(s\) => s\.kind === 'direct' && s\.balance > 0 && s\.alone === true\)/.test(ways) && /disabled=\{!usdcCovers \|\| frozen \|\| ticked\.size === 0\} onChange=\{\(\) => pick\(\[\]\)\}/.test(ways) && /const ways = usable\.length \+ \(usdcCovers \? 1 : 0\)/.test(ways) && /switch on to pay with USDC instead/.test(ways) && /not used while shares are picked/.test(ways),
  )
  check(
    'gas: a wallet whose shares could pay and only lack gas is told that, from the server\'s own reason and worth on each row; the gas is never said to be "about a cent" (a row needs 5 cents of ETH, a sale 30), by the page or by the door',
    /const dry = rows\.filter\(\(s\) => s\.kind === 'stock' && !!s\.unavailable && \/for gas\/\.test\(s\.unavailable\) && s\.valueUsd > 0\)/.test(fund) && /if \(!convertible && dry\.length > 0 && dryUsd >= \(sends \? need - held : \(a\.neededUsd \?\? Infinity\)\)\)/.test(fund) && /head: 'Your shares could pay for this\. They only lack a little ETH for gas\.'/.test(fund) && /send a little ETH to this wallet on \$\{chain\}/.test(fund) && /\(under a dollar is plenty\)/.test(ways) && !/about a cent/i.test(ways + fund + direct) && /a few cents covers it/.test(server[1]) && !/about a cent/i.test(server.join('')),
  )
  const serverShops = server.flatMap(sentences).filter((t) => /\bshops?\b/i.test(t))
  check('words: the server\'s sentences to a buyer (both notices, the refusals of the fund and stock doors) say "store", never "shop"', serverShops.length === 0 && /The store receives dollars, not shares\./.test(STOCK_NOTICE) && /to the store\./.test(DIRECT_NOTICE) && /The store receives the shares themselves, not dollars\./.test(DIRECT_NOTICE), serverShops.map((t) => t.slice(0, 90)))

  // ── The receipt of an order paid in shares ──
  const shareBranch = [/\? `(\$\{paidHere \? 'Paid in shares\.'[^`]*)`/.exec(pay)?.[1] ?? '', /\{paidInShares \? \(\s*<>([\s\S]*?)<\/>\s*\) : \(/.exec(pay)?.[1] ?? '', /\.\.\.\(paidInShares \? \[([^\]]*)\]/.exec(pay)?.[1] ?? '', /\{paidInShares \? `(Paid in shares on [^`]*)`/.exec(pay)?.[1] ?? '']
  check(
    'receipt: an order paid in shares is read from what the store received (a symbol that is not USDC), and every sentence of its receipt says shares and never USDC',
    /const paidInShares = order\.status === 'paid' && !!order\.received\?\.length && order\.received\.some\(\(r\) => r\.symbol !== 'USDC'\)/.test(pay) && shareBranch.every((b) => b.length > 20 && !/USDC/.test(b.replace(/order\.amountUsdc/g, ''))) && /Paid in shares\./.test(shareBranch[0]) && /Nothing was sold\./.test(shareBranch[0]) && /<dt>Paid with<\/dt>/.test(shareBranch[1]) && /Paid with: \$\{got\} on \$\{gotChain\}/.test(shareBranch[2]),
    shareBranch.map((b) => b.length),
  )
  check('receipt: the line under the amount says shares for such an order, and an order paid in USDC reads as before', /\{paidInShares \? `Paid in shares on \$\{gotChain\}` : `\$\{order\.amountUsdc\} USDC on \$\{order\.chain\}`\}/.test(pay) && /`\$\{paidHere \? 'Paid\.' : 'This order is paid\.'\} \$\{got\} went straight to \$\{order\.merchant\}\.\$\{paidHere \? '' : ' Nothing more is owed\.'\}`/.test(pay))

  // ── The switch ──
  // Every sentence of the pay page that names a stock, a share or the stock chain is behind the server's switch
  // (order.stocks) or an order that was paid in shares; the list's share words are drawn on share rows only.
  const guarded = (line: string) => /order\.stocks|paidInShares|SHARES_CHAIN_ID|onPaid|received\?:|stocks\?: boolean|\|\| 'Robinhood Chain'|\? `\$\{paidHere \? 'Paid in shares\.'/.test(line)
  const loose = pay.split('\n').filter((l) => STOCK_WORD.test(l) && !guarded(l))
  // The rows of the share branch above are inside a paidInShares block, not on its line.
  const inBranch = (l: string) => shareBranch.some((b) => b.includes(l.trim()))
  check('switch: on the pay page every stock word is behind the server\'s switch or an order paid in shares', loose.filter((l) => !inBranch(l)).length === 0, loose.filter((l) => !inBranch(l)).map((l) => l.trim().slice(0, 120)))
  check(
    'switch: in the list a share word is drawn only for a share row, a plan that sells or sends shares, or the server\'s notice',
    /s\.kind !== 'stock' \? null/.test(ways) && /s\.unavailable && s\.kind === 'stock' && \/for gas\//.test(ways) && /const soldLeg = sending \? undefined : legs\.find\(\(l\) => l\.kind === 'stock' && !l\.gas\)/.test(ways) && /const planKind = sending \? \(words\.planShares \?\? '[^']*'\) : soldLeg \? \(words\.planSold \?\? '[^']*'\) : ''/.test(ways) && /s\.kind === 'stock' && s\.valueUsd > 0/.test(ways),
  )
}

// ── Served ──────────────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const textOf = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const AAPL = '0xaf3d76f1834a1d425780943c99ea8a608f8a93f9'
const SPY = '0x117cc2133c37b721f49de2a7a74833232b3b4c0c'

export async function stocksBuyerServedPins(check: Check, base: string): Promise<void> {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base)) return check('stocks buyer served: BASE is a local server', false, base)
  if (!/ep-tiny-butterfly/.test(process.env.DATABASE_URL ?? '')) return check('stocks buyer served: the pins read the TEST database', false)
  const expect = process.env.EXPECT_STOCKS
  if (expect !== 'on' && expect !== 'off') return check('stocks buyer served: EXPECT_STOCKS says which server this is (on or off)', false, String(expect))
  const on = expect === 'on'
  const seedRun = (...args: string[]) => JSON.parse(execFileSync('npx', ['tsx', 'scripts/checkout-drive-seed.ts', ...args], { encoding: 'utf8' }).trim().split('\n').pop()!) as Record<string, string>
  const seed = seedRun('--seed', '')
  const { default: prisma } = await import('../lib/db')
  const INTERNAL = { 'x-yf-internal-run': '1' }
  const H = { authorization: `Bearer ${seed.apiKey}`, 'content-type': 'application/json', ...INTERNAL }
  const make = async () => {
    const r = await fetch(`${base}/api/checkout/orders`, { method: 'POST', headers: H, body: JSON.stringify({ amount: '49.00', currency: 'USD', successUrl: 'https://shop.example/done', cancelUrl: 'https://shop.example/back', description: 'Two tickets' }) })
    const j = (await r.json()) as { id?: string }
    if (r.status !== 201 || !j.id) throw new Error(`the order was not made: ${r.status}`)
    return j.id
  }
  const section = async (id: string) => textOf(/<section class="cko"[\s\S]*?<\/section>/.exec(await (await fetch(`${base}/pay/${id}`, { headers: INTERNAL })).text())?.[0] ?? '')
  const post = async (id: string, door: string, body: Record<string, unknown>) => {
    const r = await fetch(`${base}/api/checkout/orders/${id}/${door}`, { method: 'POST', headers: { 'content-type': 'application/json', ...INTERNAL }, body: JSON.stringify(body) })
    return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown> }
  }
  const fundFile = process.env.FUND_FILE
  const ME = `0x${'5b'.repeat(20)}`
  const holds = (gasUsd: number, rows: { symbol: string; address: string; balance: string; priceUsd: number; valueUsd: number }[]) => fundFile && writeFileSync(fundFile, JSON.stringify({ [ME]: [{ key: 'base', name: 'Base', nativeUsd: 0, holdings: [] }, { key: 'robinhood', name: 'Robinhood Chain', nativeUsd: gasUsd, holdings: rows }] }))
  const stockRow = (symbol: string, address: string, units: number, price: number) => ({ symbol, address, balance: String(units), priceUsd: price, valueUsd: units * price })
  try {
    const open = await make()
    const pub = (await (await fetch(`${base}/api/checkout/orders/${open}/public`, { headers: INTERNAL })).json()) as { stocks?: boolean }
    check(`stocks buyer served: this server's stocks switch is ${expect}, as this run expects`, pub.stocks === on, String(pub.stocks))
    const openText = await section(open)
    check(on ? 'stocks buyer served (on): the page of an open order is drawn for a reader with no wallet yet' : 'stocks buyer served (off): the page of an open order carries no stock word', /Payment request from/.test(openText) && /Connect a wallet to pay/.test(openText) && (on || !STOCK_WORD.test(openText)), openText.slice(0, 700))

    // Paid in USDC after a conversion was started: a receipt that says USDC, and (switch off) no stock word.
    const usdc = await make()
    await prisma.checkoutOrder.updateMany({ where: { id: usdc, merchantId: seed.merchantId, isInternal: true }, data: { status: 'paid', paidAt: new Date(), fundingAt: new Date(), payer: ME, txHash: `0x${'c1'.repeat(31)}${Date.now().toString(16).slice(-2)}` } })
    const usdcText = await section(usdc)
    check('stocks buyer served: an order paid in USDC after a conversion says USDC, and that what was converted beyond the price is still in the wallet', /This order is paid\. 49\.00 USDC went straight to Casa do Drive\. Nothing more is owed\./.test(usdcText) && /\$49\.00 · 49\.00 USDC on Base/.test(usdcText) && new RegExp(`Anything ${on ? 'sold or converted' : 'converted'} beyond the price is still in that wallet as USDC\\.`).test(usdcText) && (on || !STOCK_WORD.test(usdcText)), usdcText.slice(0, 300))
    const expired = await make()
    await prisma.checkoutOrder.updateMany({ where: { id: expired, merchantId: seed.merchantId, isInternal: true }, data: { fundingAt: new Date(), expiresAt: new Date(Date.now() - 1000) } })
    const expiredText = await section(expired)
    check(on ? 'stocks buyer served (on): an order that ran out part-way says shares already sold stay sold, as USDC in the wallet' : 'stocks buyer served (off): an order that ran out part-way carries no stock word', /Anything you converted is still in your wallet as USDC\./.test(expiredText) && (on ? /Shares that were already sold stay sold/.test(expiredText) : !STOCK_WORD.test(expiredText)), expiredText.slice(0, 300))

    // Paid in shares, as the stock door leaves a row: only this pin's own order, on its own throwaway store.
    const shares = await make()
    const tx = `0x${'d2'.repeat(31)}${Date.now().toString(16).slice(-2)}`
    const leg = (symbol: string, token: string, amount: string, priceUsd: number, valueUsd: number) => ({ symbol, token, decimals: 18, amountAtomic: String(BigInt(Math.round(Number(amount) * 1e8)) * BigInt(10) ** BigInt(10)), amount, chain: 'Robinhood Chain', chainId: 4663, txHash: tx, priceUsd, priceAsOf: new Date().toISOString(), valueUsd })
    await prisma.checkoutOrder.updateMany({ where: { id: shares, merchantId: seed.merchantId, isInternal: true }, data: { status: 'paid', paidAt: new Date(), payer: ME, txHash: tx, received: [leg('SPY', SPY, '0.05000', 700, 35), leg('AAPL', AAPL, '0.04667', 300, 14)] } })
    const sharesText = await section(shares)
    check(
      'stocks buyer served: the receipt of an order paid in shares says which shares went to the store, that nothing was sold, and never says USDC',
      /This order is paid, in shares\. 0\.05000 SPY and 0\.04667 AAPL went straight to Casa do Drive, as they are\. Nothing was sold\. Nothing more is owed\./.test(sharesText) && /Paid in shares on Robinhood Chain/.test(sharesText) && /Paid with 0\.05000 SPY and 0\.04667 AAPL on Robinhood Chain/.test(sharesText) && /Shares as they are, worth \$49\.00 at the prices read when pay was pressed\./.test(sharesText) && !/USDC/.test(sharesText),
      sharesText.slice(0, 400),
    )

    // The fund door, with a wallet that holds only shares.
    if (!fundFile) console.log('   the list was not asked for: no FUND_FILE (the server\'s CHECKOUT_FUND_FAKE_FILE)')
    else {
      holds(5, [stockRow('AAPL', AAPL, 1, 300), stockRow('SPY', SPY, 0.05, 700)])
      // The stock door reads the chain's token list before anything else, which the wallet double never does.
      seedRun('--accept-stocks', seed.merchantId, 'on')
      await post(await make(), 'stock', { payer: ME, select: ['robinhood:AAPL'], stockNoticeSeen: true })
      seedRun('--accept-stocks', seed.merchantId, 'off')
      const listed = await post(open, 'fund', { payer: ME })
      const rows = (listed.body.sources ?? []) as { kind: string; direct?: boolean }[]
      if (!on) check('stocks buyer served (off): the list for a wallet that holds only shares has no share row, no notice and no stock word', listed.status === 200 && rows.every((r) => r.kind !== 'stock') && !('notice' in listed.body) && listed.body.stocks === false && !STOCK_WORD.test(JSON.stringify({ ...listed.body, stocks: undefined })), JSON.stringify(listed.body).slice(0, 300))
      else {
        check('stocks buyer served (on): the list sells shares for a store that has not chosen them, with the sale\'s notice', listed.body.stocks === true && rows.some((r) => r.kind === 'stock') && rows.every((r) => !r.direct) && listed.body.notice === STOCK_NOTICE, JSON.stringify(listed.body).slice(0, 300))
        await stocksBuyerBrowserPins(check, base, { fundFile, ME, seed, seedRun, make, holds: (gas) => holds(gas, [stockRow('AAPL', AAPL, 1, 300), stockRow('SPY', SPY, 0.05, 700)]) })
      }
    }
  } catch (e) {
    check('stocks buyer served: the pins ran to the end', false, e instanceof Error ? e.message.slice(0, 300) : 'unknown')
  } finally {
    if (fundFile) writeFileSync(fundFile, '{}')
    try {
      seedRun('--clean', seed.merchantId, seed.keyId)
    } catch {
      console.log(`   clean-up failed: store ${seed.merchantId}`)
    }
    await prisma.$disconnect()
  }
}

/**
 * The list, drawn in a browser at a phone's width and a desk's, for a wallet that holds only shares: where the notice
 * stands, what each share row says, how large the things a thumb presses are. The wallet is a made-up address behind
 * a provider that refuses every request: nothing is signed or sent.
 */
async function stocksBuyerBrowserPins(check: Check, base: string, t: { fundFile: string; ME: string; seed: Record<string, string>; seedRun: (...a: string[]) => Record<string, string>; make: () => Promise<string>; holds: (gasUsd: number) => unknown }): Promise<void> {
  const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  if (!existsSync(CHROME)) return void console.log('   the list was not drawn: no Chrome at CHROME')
  const port = Number(process.env.CDP_PORT ?? 9489)
  const profile = path.join(os.tmpdir(), `stocks-buyer-pins-profile-${port}`)
  rmSync(profile, { recursive: true, force: true })
  const chrome = spawn(CHROME, [`--remote-debugging-port=${port}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  try {
    let v: { webSocketDebuggerUrl: string } | null = null
    for (let i = 0; i < 50 && !v; i++) v = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>).catch(() => sleep(200).then(() => null))
    if (!v) throw new Error('chrome did not start')
    const ws = new WebSocket(v.webSocketDebuggerUrl)
    await new Promise((r) => (ws.onopen = r))
    let seq = 0
    const pending = new Map<number, (d: { result?: Record<string, unknown> }) => void>()
    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
      new Promise<{ result?: Record<string, unknown> }>((res) => {
        const i = ++seq
        pending.set(i, res)
        setTimeout(() => pending.delete(i) && res({}), 20000)
        ws.send(JSON.stringify({ id: i, method, params, sessionId }))
      })
    let sid = ''
    // What the page's own read of USDC on Base answers: none, until a scene says the wallet holds some.
    let usdcOnBase = 0
    ws.onmessage = (m) => {
      const d = JSON.parse(String(m.data)) as { id?: number; method?: string; params?: { requestId: string; request: { url: string } }; result?: Record<string, unknown> }
      if (d.id && pending.has(d.id)) {
        pending.get(d.id)!(d)
        pending.delete(d.id)
      } else if (d.method === 'Fetch.requestPaused' && d.params) {
        // The page's own read of USDC on Base: this wallet holds none.
        const body = { address: t.ME, at: new Date().toISOString(), ethUsd: 3000, chains: [{ key: 'base', id: 8453, name: 'base', ok: true, nativeEth: 0, stable: { symbol: 'USDC', balance: usdcOnBase } }] }
        void send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') }, sid)
      }
    }
    const target = (await send('Target.createTarget', { url: 'about:blank' })).result as { targetId: string }
    sid = ((await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).result as { sessionId: string }).sessionId
    const wallet = `(() => { const ADDR='${t.ME}'; let chain='0x2105'; const L={}; const provider={ isMockWallet:true, request: async ({method,params}) => { if (method==='eth_accounts'||method==='eth_requestAccounts') return [ADDR]; if (method==='eth_chainId') return chain; if (method==='net_version') return String(parseInt(chain,16)); if (method==='wallet_switchEthereumChain') { chain=params[0].chainId; return null } if (method==='wallet_requestPermissions'||method==='wallet_getPermissions') return [{parentCapability:'eth_accounts'}]; if (method==='eth_sendTransaction' && window.__ckoWalletOpen) return new Promise(()=>{}); const e=new Error('User rejected the request.'); e.code=4001; throw e }, on:(ev,fn)=>{(L[ev]=L[ev]||[]).push(fn)}, removeListener:()=>{} }; const detail=Object.freeze({info:{uuid:'mock-0001-0000-0000-000000000009',name:'Mock Wallet',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',rdns:'dev.mock.wallet'},provider}); const announce=()=>window.dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail})); window.addEventListener('eip6963:requestProvider',announce); announce() })()`
    for (const [m, p] of [
      ['Page.enable', {}],
      ['Runtime.enable', {}],
      ['Fetch.enable', { patterns: [{ urlPattern: '*/api/wallet/balances?*' }] }],
      ['Page.addScriptToEvaluateOnNewDocument', { source: wallet }],
      ['Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('wagmi.recentConnectorId','"dev.mock.wallet"')}catch{}` }],
      ['Emulation.setFocusEmulationEnabled', { enabled: true }],
    ] as [string, Record<string, unknown>][]) await send(m, p, sid)
    const ev = async <T,>(expr: string) => ((await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sid)).result?.result as { value?: T } | undefined)?.value
    const until = async <T,>(expr: string, ms = 30000) => {
      const t0 = Date.now()
      while (Date.now() - t0 < ms) {
        const val = await ev<T>(expr).catch(() => undefined)
        if (val) return val
        await sleep(300)
      }
      return null
    }
    // A real press, in the middle of the thing pressed.
    const press = async (sel: string) => {
      const at = await ev<{ x: number; y: number }>(`(() => { const el = ${sel}; if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
      if (!at) return false
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 }, sid)
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 }, sid)
      return true
    }
    let width = 390
    const shots = process.env.SHOTS
    if (shots) mkdirSync(shots, { recursive: true })
    const snap = async (name: string) => {
      if (!shots) return
      await ev(`window.scrollTo(0, 0)`)
      await sleep(300)
      const png = (await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, sid)).result?.data as string | undefined
      if (png) writeFileSync(path.join(shots, `payfix-${name}${width === 390 ? '' : `-${width}`}.png`), Buffer.from(png, 'base64'))
    }
    // What the page says and where: the notice and its button, each share row, the page's width, the small targets.
    const READ = `(() => { const q = (s) => document.querySelector(s); const box = (el) => el ? el.getBoundingClientRect() : null; const n = q('[data-cko-stock-notice]'); const b = q('[data-cko-fund-start]') || q('[data-cko-stock-send]'); const small = [...document.querySelectorAll('.cko button, .cko a, .cko__source label, .cko__notice')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 44 }).map((el) => (el.className || el.tagName) + ':' + Math.round(el.getBoundingClientRect().height)); return { kind: q('[data-cko-fund]')?.getAttribute('data-cko-fund'), notice: n?.innerText ?? '', before: !!n && !!b && !!(n.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING), above: !!n && !!b && box(n).bottom <= box(b).top, disabled: !!b && b.disabled, button: b?.innerText ?? '', way: q('[data-cko-way-kind]')?.innerText ?? '', rows: [...document.querySelectorAll('[data-cko-source-kind]')].map((r) => r.getAttribute('data-cko-source-kind') + ': ' + (r.querySelector('[data-cko-source-says]')?.innerText ?? '') + ' / ' + (r.querySelector('.cko__sourceusd')?.innerText ?? '')), help: q('[data-cko-gas-help]')?.innerText ?? '', head: q('[data-cko-fund-head]')?.innerText ?? '', none: q('[data-cko-fund-none]')?.innerText ?? '', step: q('[data-cko-send]')?.innerText ?? '', priced: !!q('[data-cko-send-quoted]'), notes: [...document.querySelectorAll('[data-cko-fund-note], [data-cko-fund-short], [data-cko-stock-note]')].map((n) => n.innerText), usdc: (() => { const r = q('[data-cko-source="base:USDC"]'); const i = r?.querySelector('input'); return r ? { state: r.getAttribute('data-cko-source-state'), disabled: !!i?.disabled, says: r.querySelector('.cko__sourceusd')?.innerText ?? '' } : null })(), drawn: document.querySelectorAll('[data-cko-ways-block] [data-cko-source]').length, count: q('[data-cko-ways]')?.getAttribute('data-cko-ways') ?? '', send: !!q('[data-cko-stock-send]'), pay: !!q('[data-cko-pay]'), blocked: q('[data-cko-blocked]')?.getAttribute('data-cko-blocked') ?? '', width: document.documentElement.scrollWidth, h1: document.querySelectorAll('h1').length, small, text: q('.cko')?.innerText ?? '' } })()`
    type Seen = { head: string; none: string; step: string; priced: boolean; notes: string[]; usdc: { state: string; disabled: boolean; says: string } | null; drawn: number; count: string; send: boolean; pay: boolean; kind: string; notice: string; before: boolean; above: boolean; disabled: boolean; button: string; way: string; rows: string[]; help: string; blocked: string; width: number; h1: number; small: string[]; text: string }
    const look = async (id: string, ready: string) => {
      await send('Page.navigate', { url: `${base}/pay/${id}` }, sid)
      await until(`document.querySelector('[data-cko-wallet="connected"]') && ${ready} ? 1 : null`, 45000)
      return (await ev<Seen>(READ)) ?? ({} as Seen)
    }
    for (const [w, h] of [[390, 844], [1440, 900]] as const) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 }, sid)
      const fits = (s: Seen) => s.width <= w && s.h1 === 1 && (s.small ?? []).length === 0
      width = w
      // Sold for USDC in the buyer's own wallet: the store has not chosen shares.
      t.holds(5)
      const sold = await look(await t.make(), `document.querySelector('[data-cko-fund="legs"]') && document.querySelector('[data-cko-fund-start]')`)
      check(`stocks buyer served (${w}): selling a share: the sale's notice is the server's, above its button, and the button waits for it`, sold.kind === 'legs' && sold.notice === STOCK_NOTICE && sold.before && sold.above && sold.disabled && sold.button === 'Sell shares and pay', { kind: sold.kind, before: sold.before, above: sold.above, disabled: sold.disabled, button: sold.button })
      check(`stocks buyer served (${w}): selling a share: every share row and the picked way say "${SOLD}", and each row says what is held and its worth`, (sold.rows ?? []).length === 2 && sold.rows.every((r) => r.startsWith(`sold: ${SOLD}. The store receives USDC.`) && /Holds [\d.]+ (AAPL|SPY), worth \$[\d.]+ · covers (it|part)/.test(r)) && sold.way.startsWith(`${SOLD}. Casa do Drive receives USDC, not shares.`), { rows: sold.rows, way: sold.way })
      check(`stocks buyer served (${w}): selling a share: one h1, no sideways scroll, nothing to press under 44 px`, fits(sold), { width: sold.width, h1: sold.h1, small: sold.small })
      // Shares as they are: the store has chosen them.
      t.seedRun('--accept-stocks', t.seed.merchantId, 'on')
      const sent = await look(await t.make(), `document.querySelector('[data-cko-fund="send"]') && document.querySelector('[data-cko-stock-send]')`)
      check(`stocks buyer served (${w}): shares as they are: the notice is the server's, above its button, and the button waits for it`, sent.kind === 'send' && sent.notice === DIRECT_NOTICE && sent.before && sent.above && sent.disabled && sent.button === 'Send shares and pay', { kind: sent.kind, before: sent.before, above: sent.above, disabled: sent.disabled, button: sent.button })
      check(`stocks buyer served (${w}): shares as they are: every share row and the picked way say "${SHARES}", and the page says nothing is sold and who pays the network fee`, (sent.rows ?? []).length === 2 && sent.rows.every((r) => r.startsWith(`shares: ${SHARES}. The store receives the shares.`) && /Holds [\d.]+ (AAPL|SPY), worth \$[\d.]+ · covers (it|part)/.test(r)) && sent.way.startsWith(`${SHARES}. Nothing is sold: Casa do Drive receives the shares themselves.`) && /Nothing is sold or converted/.test(sent.text) && /small network fee in ETH on Robinhood Chain/.test(sent.text), { rows: sent.rows, way: sent.way })
      check(`stocks buyer served (${w}): shares as they are: one h1, no sideways scroll, nothing to press under 44 px`, fits(sent), { width: sent.width, h1: sent.h1, small: sent.small })
      // No ETH on the shares' chain.
      t.holds(0)
      const dry = await look(await t.make(), `document.querySelector('[data-cko-gas-help]')`)
      check(`stocks buyer served (${w}): no ETH on Robinhood Chain: the shares are still shown, with the reason and what to do, and no button to send them`, dry.blocked === '2' && /send a little ETH to this wallet on Robinhood Chain/.test(dry.help) && /Needs a little ETH on Robinhood Chain to pay for gas\./.test(dry.text) && !dry.notice && dry.width <= w, { blocked: dry.blocked, help: dry.help, kind: dry.kind })
      check(`stocks buyer served (${w}): no ETH on Robinhood Chain: the head says the shares could pay and only lack gas, with what they are worth and what to do`, dry.head === 'Your shares could pay for this. They only lack a little ETH for gas.' && /This wallet holds about \$335\.00 of shares on Robinhood Chain, and this order is \$49\.00\. Sending shares costs a small network fee, paid in ETH on Robinhood Chain/.test(dry.none) && /send a little ETH to this wallet on Robinhood Chain/.test(dry.none) && /Nothing was sent and nothing was charged\./.test(dry.none) && !/USDC short|about a cent/.test(dry.text) && dry.pay && fits(dry), { head: dry.head, none: dry.none.slice(0, 160), small: dry.small })
      await snap('19-shares-no-gas')

      // ── After the press (lane payfix) ──
      const AAPL_ROW = `document.querySelector('[data-cko-source="robinhood:AAPL"] input')`
      const NOTICE = `document.querySelector('[data-cko-stock-notice] input')`
      const SENDB = `document.querySelector('[data-cko-stock-send]')`
      const base60 = { key: 'base', name: 'Base', nativeUsd: 150, holdings: [{ symbol: 'ETH', address: '', balance: '0.05', priceUsd: 3000, valueUsd: 150, native: true }, { symbol: 'USDC', address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', balance: '60', priceUsd: 1, valueUsd: 60 }] }
      const rh = (rows: { symbol: string; address: string; balance: string; priceUsd: number; valueUsd: number }[]) => ({ key: 'robinhood', name: 'Robinhood Chain', nativeUsd: 5, holdings: rows })
      const aapl = (units: number, price: number) => ({ symbol: 'AAPL', address: AAPL, balance: String(units), priceUsd: price, valueUsd: units * price })
      const spy = { symbol: 'SPY', address: SPY, balance: '0.05', priceUsd: 700, valueUsd: 35 }
      const write = (chains: unknown[]) => writeFileSync(t.fundFile, JSON.stringify({ [t.ME]: chains }))
      const seen = async () => (await ev<Seen>(READ)) ?? ({} as Seen)

      // USDC on Base covers the order, and the buyer picks shares: USDC can be picked back with one press.
      usdcOnBase = 60
      write([base60, rh([aapl(1, 300), spy])])
      await look(await t.make(), `document.querySelector('[data-cko-fund="direct"]') && ${AAPL_ROW}`)
      await press(AAPL_ROW)
      await until(`document.querySelector('[data-cko-fund="send"]') && ${SENDB} ? 1 : null`)
      const back = await seen()
      check(`stocks buyer served (${w}): shares picked beside USDC that covers: the count of ways is the rows that can pay, and the USDC row says it covers and can be switched back on`, back.kind === 'send' && back.count === '4' && back.drawn === 4 && /^4 ways to pay from this wallet\./.test(back.head) && back.usdc?.state === 'off' && back.usdc.disabled === false && /\$60\.00 · covers it · 1 signature, no gas · switch on to pay with USDC instead/.test(back.usdc.says) && fits(back), { count: back.count, drawn: back.drawn, head: back.head, usdc: back.usdc, small: back.small })
      await snap('10-shares-one-holding-picked')
      await press(`document.querySelector('[data-cko-source="base:USDC"] input')`)
      await until(`document.querySelector('[data-cko-fund="direct"]') && document.querySelector('[data-cko-pay]') ? 1 : null`)
      const again = await seen()
      check(`stocks buyer served (${w}): one press on the USDC row goes back to paying with USDC: its own Pay button, no shares picked, no send button`, again.kind === 'direct' && again.pay && !again.send && again.usdc?.state === 'on' && !again.notice, { kind: again.kind, pay: again.pay, send: again.send, usdc: again.usdc })

      // The price moves between the list and the press: the step line shows what the door priced.
      usdcOnBase = 0
      write([{ key: 'base', name: 'Base', nativeUsd: 0, holdings: [] }, rh([aapl(1, 300)])])
      const listed = await look(await t.make(), `document.querySelector('[data-cko-fund="send"]') && ${SENDB}`)
      write([{ key: 'base', name: 'Base', nativeUsd: 0, holdings: [] }, rh([aapl(1, 260)])])
      await ev(`window.__ckoWalletOpen = true`)
      await press(NOTICE)
      await until(`${SENDB} && !${SENDB}.disabled ? 1 : null`, 10000)
      await press(SENDB)
      await until(`document.querySelector('[data-cko-send-quoted]') && /Confirm in your wallet/.test(${SENDB}?.innerText ?? '') ? 1 : null`, 20000)
      const priced = await seen()
      const asked = /send ([\d.]+) AAPL, worth \$([\d.]+)/.exec(priced.button ?? '')
      check(`stocks buyer served (${w}): the price moved before the press: the step line shows the shares the wallet is asked for, not the list's estimate`, /Send about 0\.1633 AAPL on Robinhood Chain, worth about \$49\.00/.test(listed.step) && priced.priced && !!asked && asked[1] === '0.1885' && priced.step.includes(`Send ${asked[1]} AAPL on Robinhood Chain, worth $${asked[2]} at the price read when you pressed, straight to Casa do Drive`) && !/0\.1633|about/.test(priced.step) && /The number of shares above was set when you pressed/.test(priced.text) && fits(priced), { listed: listed.step, step: priced.step, button: priced.button, small: priced.small })
      await snap('22-price-moved-wallet-open')

      // The price falls so the picked shares no longer cover, and nothing else does: one reading, no stale row.
      write([{ key: 'base', name: 'Base', nativeUsd: 0, holdings: [] }, rh([aapl(0.17, 300)])])
      const before = await look(await t.make(), `document.querySelector('[data-cko-fund="send"]') && ${SENDB}`)
      write([{ key: 'base', name: 'Base', nativeUsd: 0, holdings: [] }, rh([aapl(0.17, 250)])])
      await press(NOTICE)
      await until(`${SENDB} && !${SENDB}.disabled ? 1 : null`, 10000)
      await press(SENDB)
      await until(`document.querySelector('[data-cko-fund="none"]') ? 1 : null`, 20000)
      const fell = await seen()
      check(`stocks buyer served (${w}): the price fell and the pick no longer covers: the list was read again, no row says "covers it", one reading says what the shares are worth now and that nothing was sent, and nothing can be sent`, /covers it/.test((before.rows ?? []).join(' ')) && fell.kind === 'none' && !/covers it/.test(fell.text) && !fell.send && fell.notes.length === 0 && /What else it holds is worth about \$42\.49 at the prices just read, and \$49\.00 is needed\. Nothing was charged and no shares were sent\./.test(fell.none) && !/once converted/.test(fell.text) && fits(fell), { before: before.rows, kind: fell.kind, notes: fell.notes, none: fell.none.slice(0, 200), small: fell.small })
      await snap('23-price-fell-no-longer-covers')

      // The same fall, with USDC on Base that covers: the pick is kept, its row says "covers part", and USDC is one press away.
      usdcOnBase = 60
      write([base60, rh([aapl(0.17, 300)])])
      await look(await t.make(), `document.querySelector('[data-cko-fund="direct"]') && ${AAPL_ROW}`)
      await press(AAPL_ROW)
      await until(`document.querySelector('[data-cko-fund="send"]') && ${SENDB} ? 1 : null`)
      write([base60, rh([aapl(0.17, 250)])])
      await press(NOTICE)
      await until(`${SENDB} && !${SENDB}.disabled ? 1 : null`, 10000)
      await press(SENDB)
      await until(`document.querySelector('[data-cko-fund="short"]') ? 1 : null`, 20000)
      const kept = await seen()
      check(`stocks buyer served (${w}): the same fall beside USDC that covers: the pick is kept and its row now says "covers part" at the new worth, the list says so once in its own words, and USDC can be switched on`, kept.kind === 'short' && !kept.send && kept.rows.length === 1 && /worth \$42\.50 · covers part/.test(kept.rows[0]) && kept.notes.length === 1 && /The shares picked are worth about \$42\.50, and this needs \$49\.00\. Pick more shares, or another way to pay\. Nothing was sent\./.test(kept.notes[0]) && kept.usdc?.disabled === false && /covers it/.test(kept.usdc.says) && fits(kept), { kind: kept.kind, rows: kept.rows, notes: kept.notes, usdc: kept.usdc, small: kept.small })
      await snap('23b-price-fell-usdc-covers')
      usdcOnBase = 0
      t.seedRun('--accept-stocks', t.seed.merchantId, 'off')

      // A store that has not chosen shares, and no ETH to sell them with: the same head, for a sale.
      t.holds(0)
      const drySold = await look(await t.make(), `document.querySelector('[data-cko-gas-help]')`)
      check(`stocks buyer served (${w}): no ETH on Robinhood Chain at a store that receives USDC: the head says the shares could pay and only lack gas, for a sale`, drySold.head === 'Your shares could pay for this. They only lack a little ETH for gas.' && /Selling shares costs a small network fee, paid in ETH on Robinhood Chain/.test(drySold.none) && !/USDC short|about a cent/.test(drySold.text) && fits(drySold), { head: drySold.head, none: drySold.none.slice(0, 160) })
    }
    ws.close()
  } finally {
    chrome.kill('SIGKILL')
  }
}

if (process.argv[1]?.endsWith('stocks-buyer-pins.ts')) {
  // The served pins read the TEST database: its address is in .env.local, as the drives' seed reads it.
  if (existsSync('.env.local')) {
    for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '')
    }
  }
  let pass = 0
  let fail = 0
  const check: Check = (name, ok, extra) => {
    console.log(`${ok ? '✅' : '❌'} ${name}${!ok && extra !== undefined ? ` — ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`)
    ok ? pass++ : fail++
  }
  stocksBuyerPins(check)
  const base = (process.env.BASE ?? '').replace(/\/+$/, '')
  ;(base ? stocksBuyerServedPins(check, base) : Promise.resolve())
    .then(() => {
      console.log(`\nstocks buyer pins: ${pass} passed, ${fail} failed${base ? '' : ' (served pages not walked: no BASE)'}\n`)
      process.exit(fail ? 1 : 0)
    })
    .catch((e) => {
      console.error(e)
      process.exit(1)
    })
}
