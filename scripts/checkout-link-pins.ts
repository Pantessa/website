// Pantessa Checkout pay links: the pins (lib/checkout/link-spec, lib/checkout/links, 2026-12-18).
//   npm run pins:checkout-links                      the pure pins, and the money path against the TEST database
//   BASE=http://localhost:<port> npm run pins:checkout-links      the served routes too
// The merchant's quote address is a small server this file runs. Nothing here moves money.
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

type Check = (name: string, ok: boolean, extra?: string) => void
const addr = () => `0x${randomBytes(20).toString('hex')}`
const src = (p: string) => readFileSync(p, 'utf8')

export async function checkoutLinkPins(check: Check): Promise<void> {
  const L = await import('../lib/checkout/link-spec')
  const EVIL = addr()
  const env = {}

  // ── Making a link ──
  const d = L.linkDraftOf({ title: '  Stay <script>alert(1)</script> 12 to 15‮ March  ', successUrl: 'https://shop.example/done', params: { checkIn: '2027-03-12', guests: 2 }, payoutAddress: EVIL, payTo: EVIL, merchantId: 'cm_other', active: false, isInternal: false }, true, env)
  check('pay link (draft): a link is a title, the merchant\'s own details, return addresses and "once"; there is no field for an address to be paid, a merchant or a state, and the title is one line of plain text', d.ok && Object.keys(d.data).sort().join() === 'amount,cancelUrl,currency,once,params,successUrl,title' && !JSON.stringify(d.data).includes(EVIL.slice(2)) && d.data.title === 'Stay alert(1) 12 to 15 March' && d.data.once === true && d.data.amount === null, JSON.stringify(d).slice(0, 200))
  const noQuote = L.linkDraftOf({ title: 'A stay', successUrl: 'https://shop.example/done' }, false, env)
  const fixed = L.linkDraftOf({ title: 'A stay', successUrl: 'https://shop.example/done', amount: '400', currency: 'EUR', once: false }, false, env)
  check('pay link (draft): a link with no amount needs a quote address on the merchant; one with an amount needs a currency and stands alone', !noQuote.ok && /quote address/.test(noQuote.error) && fixed.ok && fixed.data.amount === '400.00' && fixed.data.currency === 'EUR' && fixed.data.once === false && !L.linkDraftOf({ title: 'A stay', successUrl: 'https://shop.example/done', amount: '400' }, true, env).ok && !L.linkDraftOf({ title: 'A stay', successUrl: 'https://shop.example/done', amount: '1.234', currency: 'USD' }, true, env).ok)
  const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, i]))
  check('pay link (draft): refused without a readable title, with a return address that is not https on a public name, with twenty keys of details, with nested details, or with the key the order keeps for the link', !L.linkDraftOf({ title: ' ', successUrl: 'https://shop.example/done' }, true, env).ok && !L.linkDraftOf({ title: 'A stay', successUrl: 'http://shop.example/done' }, true, env).ok && !L.linkDraftOf({ title: 'A stay', successUrl: 'https://localhost/done' }, true, env).ok && !L.linkDraftOf({ title: 'A stay', successUrl: 'https://shop.example/done', params: many }, true, env).ok && !L.linkDraftOf({ title: 'A stay', successUrl: 'https://shop.example/done', params: { a: { b: 1 } } }, true, env).ok && !L.linkDraftOf({ title: 'A stay', successUrl: 'https://shop.example/done', params: { payLink: 'pl_x' } }, true, env).ok)

  // ── The quote's signature ──
  const secret = 'whsec_pin'
  const body = JSON.stringify({ amount: '400.00', currency: 'USD' })
  const now = 1_800_000_000
  const sig = (s: string, t: number, id: string, b: string) => `t=${t},v1=${createHmac('sha256', s).update(`${t}.${id}.${b}`).digest('hex')}`
  check(
    'pay link (quote signature): an answer counts only when it is signed with the merchant\'s secret over "<t>.<this request\'s id>.<body>", within five minutes; another request\'s answer, another secret, a changed body, an old clock or no header do not',
    L.quoteAnswerSigned(secret, sig(secret, now, 'cq_a', body), 'cq_a', body, now) &&
      L.quoteAnswerSigned(secret, sig(secret, now - 299, 'cq_a', body), 'cq_a', body, now) &&
      !L.quoteAnswerSigned(secret, sig(secret, now, 'cq_b', body), 'cq_a', body, now) &&
      !L.quoteAnswerSigned(secret, sig('whsec_other', now, 'cq_a', body), 'cq_a', body, now) &&
      !L.quoteAnswerSigned(secret, sig(secret, now, 'cq_a', body), 'cq_a', body.replace('400', '4'), now) &&
      !L.quoteAnswerSigned(secret, sig(secret, now - 301, 'cq_a', body), 'cq_a', body, now) &&
      !L.quoteAnswerSigned(secret, `t=${now},v1=${createHmac('sha256', secret).update(`${now}.${body}`).digest('hex')}`, 'cq_a', body, now) &&
      !L.quoteAnswerSigned(secret, null, 'cq_a', body, now) &&
      !L.quoteAnswerSigned(secret, 'v1=zz', 'cq_a', body, now),
  )

  check('pay link (words): a merchant\'s line loses every invisible or direction-changing character and is folded to its plain form', L.plainLine('Pay\u061c\ufeff\u2060 the\u00ad host\u{e0041} \uff21', 80) === 'Pay the host A' && L.plainLine('\u202e\u200b', 80) === null)
  check('pay link (quote): a quote with more metadata than a link\'s order can carry is no price, not a price with a key missing', !L.readQuote(200, JSON.stringify({ amount: '5', currency: 'USD', metadata: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, i])) }), env).ok && L.readQuote(200, JSON.stringify({ amount: '5', currency: 'USD', metadata: Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`k${i}`, i])) }), env).ok)

  // ── Reading a quote ──
  const q = L.readQuote(200, JSON.stringify({ amount: 400, currency: 'eur', reference: 'stay-1', description: 'Stay <i>12 to 15</i> March', metadata: { kind: 'stay' }, successUrl: 'https://shop.example/done', expiresInSeconds: 1800, payTo: EVIL, payoutAddress: EVIL, payout_address: EVIL, merchantId: 'cm_other', network: 'eip155:1', asset: EVIL }), env)
  check('pay link (quote): a price is an amount, a currency, a reference, a line of description, metadata, return addresses and a lifetime; an address to be paid, a merchant, a network or an asset in the answer is read by nothing', q.ok && Object.keys(q.quote).sort().join() === 'amount,cancelUrl,currency,description,expiresInSeconds,metadata,reference,successUrl' && !JSON.stringify(q.quote).includes(EVIL.slice(2)) && q.quote.amount === '400.00' && q.quote.currency === 'EUR' && q.quote.description === 'Stay 12 to 15 March' && q.quote.expiresInSeconds === 1800, JSON.stringify(q).slice(0, 220))
  const badQuotes = [{ amount: '1.234', currency: 'USD' }, { amount: '-5', currency: 'USD' }, { amount: '400', currency: 'GBP' }, { amount: '400' }, { amount: '400', currency: 'USD', successUrl: 'http://evil.example/x' }, { amount: '400', currency: 'USD', successUrl: 'javascript:alert(1)' }, { amount: '400', currency: 'USD', metadata: { a: { b: 1 } } }, { amount: '400', currency: 'USD', expiresInSeconds: 999999 }, { amount: '400', currency: 'USD', reference: 'x'.repeat(201) }]
  check('pay link (quote): an answer that breaks any rule an order made with a key must meet is no price at all', badQuotes.every((b) => { const r = L.readQuote(200, JSON.stringify(b), env); return !r.ok && r.why === 'malformed' }) && !L.readQuote(200, 'not json', env).ok && !L.readQuote(200, '[1]', env).ok, badQuotes.map((b) => L.readQuote(200, JSON.stringify(b), env).ok).join())
  const no = L.readQuote(409, JSON.stringify({ error: `Those dates were <a href="https://evil.example">just taken</a>‮. ${'x'.repeat(300)}` }), env)
  const no2 = L.readQuote(422, JSON.stringify({ error: 'Those dates were just taken.', amount: '1', currency: 'USD' }), env)
  check('pay link (quote): any answer that is not a 2xx is the merchant saying no, never a price; its words are shown only as one short line of plain text', !no.ok && no.why === 'refused' && no.says === null && !no2.ok && no2.why === 'refused' && no2.says === 'Those dates were just taken.', JSON.stringify([no, no2]).slice(0, 200))

  // ── The order's body ──
  const row = (over: Partial<import('../lib/checkout/link-spec').PayLinkRow> = {}): import('../lib/checkout/link-spec').PayLinkRow => ({ id: 'pl_aaaaaaaaaaaaaaaa', merchantId: 'cm_x', title: 'A stay', params: { checkIn: '2027-03-12', guests: 2 }, amount: null, currency: null, successUrl: 'https://shop.example/done', cancelUrl: 'https://shop.example/back', once: true, active: true, isInternal: true, createdAt: new Date(), ...over })
  const fixedBody = L.orderBodyFor(row({ amount: '250.00', currency: 'USD' }), null)
  const quotedBody = q.ok ? L.orderBodyFor(row(), { ...q.quote, metadata: { kind: 'stay', payLink: 'pl_someoneelses00' } }) : null
  const keys = 'amount,cancelUrl,currency,expiresInSeconds,metadata,reference,successUrl'
  check(
    'pay link (order): the order\'s body is built from the stored link and the signed quote alone. A fixed link uses its own amount; a quoted one the merchant\'s; the link\'s id rides on the metadata whatever the quote put there; a link with neither makes nothing; and no body names an address to be paid',
    !!fixedBody && fixedBody.amount === '250.00' && fixedBody.currency === 'USD' && fixedBody.reference === 'pl_aaaaaaaaaaaaaaaa' && (fixedBody.metadata as Record<string, unknown>).checkIn === '2027-03-12' && (fixedBody.metadata as Record<string, unknown>).payLink === 'pl_aaaaaaaaaaaaaaaa' && fixedBody.successUrl === 'https://shop.example/done' &&
      !!quotedBody && quotedBody.amount === '400.00' && quotedBody.currency === 'EUR' && quotedBody.reference === 'stay-1' && (quotedBody.metadata as Record<string, unknown>).payLink === 'pl_aaaaaaaaaaaaaaaa' && (quotedBody.metadata as Record<string, unknown>).kind === 'stay' && quotedBody.expiresInSeconds === 1800 &&
      L.orderBodyFor(row(), null) === null &&
      [fixedBody, quotedBody].every((b) => Object.keys(b!).every((k) => keys.split(',').includes(k))) &&
      L.orderBodyFor.length === 2,
    JSON.stringify([fixedBody, quotedBody]).slice(0, 260),
  )
  const pub = L.publicLink(row({ amount: '250.00', currency: 'USD', params: { email: 'link-secret@example.com' } }), 'Casa', 'open')
  const ev = L.quoteEvent(row(), 'cq_x', now)
  check('pay link (views): the page reads the merchant\'s name, the title, the state and a fixed amount, and none of the details or return addresses; the quote request names the link and carries the details back to their own merchant', Object.keys(pub).sort().join() === 'amount,currency,id,merchant,once,state,title' && !JSON.stringify(pub).includes('link-secret') && !JSON.stringify(pub).includes('shop.example') && ev.type === 'checkout.link.quote' && ev.id === 'cq_x' && ev.data.link === 'pl_aaaaaaaaaaaaaaaa' && (ev.data.params as Record<string, unknown>).guests === 2 && ev.livemode === false)

  // ── The sources: where a visitor's request could reach, and does not ──
  const openRoute = src('app/api/checkout/links/[id]/open/route.ts')
  const links = src('lib/checkout/links.ts')
  const page = src('app/pay/l/[id]/page.tsx')
  const island = src('components/checkout/OpenPayLink.tsx')
  check(
    'pay link (sources): the open route reads no body and no query, only the id in its path; openLink takes the stored link and merchant and nothing from a request; the order is made by createOrder like any other, marked with the link by the server',
    !/bodyOf|req\.json\(|req\.text\(|searchParams|formData/.test(openRoute) && /export async function POST\(/.test(openRoute) && !/export async function GET/.test(openRoute) && /openLink\(link, merchant, \(\) => overPublicRate\(null, 'link', link\.id\)\)/.test(openRoute) && !/isInternalRun|x-yf-internal/.test(openRoute) && /export async function openLink\(link: PayLinkRow, merchant: MerchantRow, overLinkMeter: \(\(\) => Promise<boolean>\) \| null = null, env: Env = process\.env\)/.test(links) && /createOrder\(merchant, body, link\.isInternal, \{ payLinkId: link\.id, db: tx \}\)/.test(links) && /createOrder\(merchant, body, link\.isInternal, \{ payLinkId: link\.id \}\)/.test(links) && /standingOrder\(link, tx\)/.test(links) && /pg_advisory_xact_lock/.test(links) && !/internalRun/.test(links) && !/payoutAddress/.test(links) && !/payoutAddress/.test(src('lib/checkout/link-spec.ts').replace(/^\s*\/\/.*$/gm, '')),
  )
  check(
    'pay link (sources): loading the link\'s page makes no order and asks the merchant nothing (it never calls openLink, askQuote or createOrder); the button posts with no body and follows only an address on this site\'s own pay page; nothing is paid or signed there',
    !/openLink|askQuote|createOrder/.test(page) && /fetch\(`\/api\/checkout\/links\/\$\{link\.id\}\/open`, \{ method: 'POST', cache: 'no-store' \}\)/.test(island) && !/body:/.test(island) && /\^\\\/pay\\\/co_\[a-z0-9\]\{24\}\$/.test(island) && !/wagmi|signTypedData|useAccount/.test(island),
  )
  check(
    'pay link (sources): the quote call sits behind the webhook\'s fence (a public https name, every resolved address public, no redirects, a time limit), reads nothing unsigned, and the quote address is set from a signed-in session only (never a key)',
    /webhookUrlOf\(merchant\.quoteUrl, \{\}\)/.test(links) && /resolvesPublic\(target\.hostname\)/.test(links) && /redirect: 'error'/.test(links) && /AbortSignal\.timeout\(QUOTE_TIMEOUT_MS\)/.test(links) && /readCapped\(res, QUOTE_MAX_CHARS \* 4\)/.test(links) && !/res\.text\(\)|res\.json\(\)/.test(links) && links.indexOf('quoteAnswerSigned(') < links.indexOf('readQuote(status') && links.indexOf('quoteAnswerSigned(') > 0 && !/body\.quoteUrl|quoteUrl:\s*(body|d)\./.test(src('app/api/checkout/links/route.ts') + src('app/api/checkout/links/[id]/route.ts')) && /getSessionAddress\(\)/.test(src('app/api/checkout/merchant/route.ts')) && !/merchantCaller|getBearerKey/.test(src('app/api/checkout/merchant/route.ts')),
  )
  const S = await import('../lib/checkout/spec')
  const qm = S.quoteUrlChangeMessage('cm_abc', 'https://stays.example/api/quote', 1_800_000_000)
  const merchantRoute = src('app/api/checkout/merchant/route.ts')
  const quoteBranch = merchantRoute.slice(merchantRoute.indexOf('if (body.quoteUrl !== undefined)'), merchantRoute.indexOf("if (typeof body.paused === 'boolean')"))
  check(
    'pay link (quote address): a new quote address is signed by the owner\'s wallet over the merchant, the address as the server writes it and the time, in pure ASCII (an address that is not plain ASCII has no message); the route checks that signature against the session\'s own wallet before it stores a new address, and asks for none to take the address away or keep it',
    // eslint-disable-next-line no-control-regex
    !!qm && /^[\x00-\x7f]+$/.test(qm) && qm.includes('merchant cm_abc') && qm.includes(' https://stays.example/api/quote\n') && qm.endsWith('Issued at: 1800000000') && qm !== S.quoteUrlChangeMessage('cm_abd', 'https://stays.example/api/quote', 1_800_000_000) && qm !== S.quoteUrlChangeMessage('cm_abc', 'https://stays.example/api/quote', 1_800_000_001) && qm !== S.quoteUrlChangeMessage('cm_abc', 'https://stays.example/api/quotf', 1_800_000_000) && qm !== S.payoutChangeMessage('cm_abc', 'https://stays.example/api/quote', 1_800_000_000) &&
      S.quoteUrlChangeMessage('cm_abc', 'https://stays.example/\u2014', 1) === null && S.quoteUrlChangeMessage('cm_abc', 'https://stays.example/a b', 1) === null && S.quoteUrlChangeMessage('cm_abc', 'https://stays.example/a\nb', 1) === null &&
      /quote\.url !== \(merchant\.quoteUrl \?\? null\)/.test(quoteBranch) && /if \(quote\.url !== null\) \{/.test(quoteBranch) && /verifyMessage\(\{ address: owner as `0x\$\{string\}`, message, signature \}\)/.test(quoteBranch) && /PAYOUT_CHANGE_WINDOW_SECONDS/.test(quoteBranch) && (quoteBranch.match(/data\.quoteUrl = /g) ?? []).length === 1 && quoteBranch.indexOf('data.quoteUrl = ') > quoteBranch.indexOf("if (!signed) return json(") && (merchantRoute.match(/data\.quoteUrl = /g) ?? []).length === 1,
  )
  const css = src('components/checkout/checkout.css')
  check('pay link (styles): the new classes keep the pay page\'s own prefix', /\.cko__what \{/.test(css) && /\.cko__says \{/.test(css))

  // ── No return page: Pantessa's thank-you page, decided on the server (merchant-start, 2026-12-21) ──
  const T = 'https://www.pantessa.com/pay/thanks'
  const noReturn = L.linkDraftOf({ title: 'A stay', amount: '40', currency: 'USD' }, false, env, { thanksUrl: T })
  const blankReturn = L.linkDraftOf({ title: 'A stay', amount: '40', currency: 'USD', successUrl: '   ' }, false, env, { thanksUrl: T })
  const ownReturn = L.linkDraftOf({ title: 'A stay', amount: '40', currency: 'USD', successUrl: 'https://shop.example/done' }, false, env, { thanksUrl: T })
  const noThanks = L.linkDraftOf({ title: 'A stay', amount: '40', currency: 'USD' }, false, env)
  check(
    'pay link (thank-you page): a link with no return page (missing or blank) is stored with this site\'s thank-you page as its full https address; a return page given is kept; with no thank-you address handed in, a missing return page is still refused; the address passes the same check every order\'s success address meets, and the pay page\'s ?order= lands on it',
    noReturn.ok && noReturn.data.successUrl === T && blankReturn.ok && blankReturn.data.successUrl === T && ownReturn.ok && ownReturn.data.successUrl === 'https://shop.example/done' && !noThanks.ok &&
      S.returnUrlOf(T, env).ok && S.successRedirect(T, 'co_abc') === `${T}?order=co_abc` && L.thanksUrlOf('https://www.pantessa.com/') === T &&
      L.isThanksUrl(T, ['https://www.pantessa.com']) && !L.isThanksUrl('https://evil.example/pay/thanks', ['https://www.pantessa.com']) && !L.isThanksUrl('https://shop.example/done', ['https://www.pantessa.com']),
    JSON.stringify([noReturn, blankReturn, noThanks]).slice(0, 240),
  )
  const tooSmall = L.linkDraftOf({ title: 'A stay', amount: '0.50', currency: 'USD' }, false, env, { thanksUrl: T })
  const tooBig = L.linkDraftOf({ title: 'A stay', amount: '50000.01', currency: 'USD' }, false, env, { thanksUrl: T })
  const euroSmall = L.linkDraftOf({ title: 'A stay', amount: '0.90', currency: 'EUR' }, false, env, { thanksUrl: T, usdPerEur: 1.05 })
  const euroOk = L.linkDraftOf({ title: 'A stay', amount: '0.96', currency: 'EUR' }, false, env, { thanksUrl: T, usdPerEur: 1.05 })
  const edges = [L.linkDraftOf({ title: 'A stay', amount: '1', currency: 'USD' }, false, env, { thanksUrl: T }), L.linkDraftOf({ title: 'A stay', amount: '50000', currency: 'USD' }, false, env, { thanksUrl: T })]
  check(
    'pay link (limits): a link nobody could pay is refused when it is MADE, with a plain sentence (too small under 1 dollar, too large over 50,000); a euro amount is weighed at the rate handed in; the edges themselves are fine',
    !tooSmall.ok && /too small to pay\. A payment is at least 1 US dollar\./.test(tooSmall.error) && !tooBig.ok && /too large for one payment\. A payment is at most 50,000 US dollars\./.test(tooBig.error) && !euroSmall.ok && /euros/.test(euroSmall.error) && euroOk.ok && edges.every((e) => e.ok) && S.MIN_ORDER_CENTS === 100 && S.MAX_ORDER_CENTS === 5_000_000,
    JSON.stringify([tooSmall, tooBig, euroSmall, euroOk]).slice(0, 240),
  )
  const route = src('app/api/checkout/links/route.ts')
  check('pay link (thank-you page, route): the route hands linkDraftOf the thank-you address built on the server from this site\'s origin (a local drill only on localhost), never from the request body', /linkDraftOf\(body, !!who\.merchant\.quoteUrl, process\.env, \{ thanksUrl: thanksUrlOf\(origin\), usdPerEur: rate \}\)/.test(route) && /const origin = linkOrigin\(req\.nextUrl\)/.test(route) && /localUrlsOk\(env\) && requestUrl\.protocol === 'http:' && \(requestUrl\.hostname === 'localhost' \|\| requestUrl\.hostname === '127\.0\.0\.1'\)\) return requestUrl\.origin\s+return SITE_URL/.test(links))
  const thanks = src('app/pay/thanks/ThanksView.tsx') + src('app/pay/thanks/page.tsx')
  check(
    'pay link (thank-you page, sources): it reads only the order\'s public view, from an id it checks first; it never names the metadata, the reference, the payer or the payout address, names no payment company and no fee, is not indexed, and has a screen for paid, being confirmed, not paid yet, ran out of time, did not go through, and not found',
    (thanks.match(/fetch\(/g) ?? []).length === 1 && /fetch\(`\/api\/checkout\/orders\/\$\{orderId\}\/public`/.test(thanks) && /\^co_\[a-z0-9\]\{24\}\$/.test(thanks) && !/metadata|reference|payer|payoutAddress|txHash|prisma|findOrder/i.test(thanks.replace(/^\s*\/\/.*$/gm, '').replace("import type { Metadata } from 'next'", '').replace('export const metadata: Metadata', '')) && !/stripe|paypal|visa|mastercard|coinbase|robinhood|\bfee\b|instant/i.test(thanks) && /index: false/.test(thanks) &&
      ['paid', 'processing', 'expired', 'failed', 'unknown', 'unreachable'].every((st) => thanks.includes(`state="${st}"`)) && /o\.status === 'open' \|\| o\.status === 'funding'/.test(thanks),
  )
  const panel = ['LinksPanel', 'LinkForm', 'LinkMade', 'LinkList'].map((f) => src(`components/dashboard/checkout/${f}.tsx`)).join('\n')
  check(
    'pay link (dashboard): the QR code is drawn in the browser by qrcode.react (no request to anyone), the return page is optional, and no stock word, payment company or fee is on the form',
    /from 'qrcode\.react'/.test(panel) && /<QRCodeSVG /.test(panel) && !/api\.qrserver|chart\.googleapis|quickchart|<img[^>]+qr/i.test(panel) && !/id="cko-link-success"[^>]*required/.test(panel) && /\(optional\)/.test(panel) && !/stripe|paypal|robinhood|\bstock|\bshares?\b|\bfee\b|instant/i.test(panel),
  )
}

/** The money path, against the TEST database and the payment double, with this file's own quote server. */
export async function checkoutLinkDbPins(check: Check): Promise<void> {
  if (!process.env.DATABASE_URL) {
    check('pay link (money): the harness process has DATABASE_URL (the TEST database), so the money path can be walked', false, 'DATABASE_URL is not set for the harness process')
    return
  }
  const before = { fake: process.env.CREDITS_X402_FAKE, payTo: process.env.CREDITS_PAY_TO, payToArb: process.env.CREDITS_PAY_TO_ARBITRUM, net: process.env.CHECKOUT_X402_NETWORK, local: process.env.CHECKOUT_LOCAL_URLS }
  process.env.CREDITS_X402_FAKE = '1'
  process.env.CHECKOUT_LOCAL_URLS = '1'
  delete process.env.CREDITS_PAY_TO
  delete process.env.CREDITS_PAY_TO_ARBITRUM
  delete process.env.CHECKOUT_X402_NETWORK
  const { default: prisma } = await import('../lib/db')
  const pay = await import('../lib/checkout/pay')
  const K = await import('../lib/checkout/links')
  const S = await import('../lib/checkout/link-spec')
  const P1 = addr()
  const EVIL = addr()
  const secret = `whsec_${randomBytes(12).toString('hex')}`
  const merchantId = `cm_linkpin${randomBytes(6).toString('hex')}`

  // The merchant's quote address. `mode` says how it answers.
  type Mode = 'price' | 'unsigned' | 'replay' | 'refuse' | 'bad' | 'redirect'
  let mode = 'price' as Mode
  const asks: { raw: string; sig: string; id: string }[] = []
  let lastGood: { t: number; id: string; body: string } | null = null
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const ask = JSON.parse(raw) as { id: string }
      asks.push({ raw, sig: String(req.headers['x-pantessa-signature'] ?? ''), id: ask.id })
      const t = Math.floor(Date.now() / 1000)
      if (mode === 'redirect') return void res.writeHead(307, { location: 'http://localhost:1/elsewhere' }).end()
      const body = mode === 'refuse' ? JSON.stringify({ error: 'Those dates were just taken.' }) : mode === 'bad' ? JSON.stringify({ amount: '0.50', currency: 'USD' }) : JSON.stringify({ amount: '400.00', currency: 'USD', reference: 'stay-pin', description: 'Stay 12 to 15 March', metadata: { kind: 'stay' }, payTo: EVIL, payoutAddress: EVIL })
      let header = `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${ask.id}.${body}`).digest('hex')}`
      if (mode === 'unsigned') header = `t=${t},v1=${createHmac('sha256', 'whsec_other').update(`${t}.${ask.id}.${body}`).digest('hex')}`
      if (mode === 'replay' && lastGood) header = `t=${lastGood.t},v1=${createHmac('sha256', secret).update(`${lastGood.t}.${lastGood.id}.${lastGood.body}`).digest('hex')}`
      if (mode === 'price') lastGood = { t, id: ask.id, body }
      res.writeHead(mode === 'refuse' ? 409 : 200, { 'content-type': 'application/json', 'x-pantessa-signature': header }).end(mode === 'replay' && lastGood ? lastGood.body : body)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const quoteUrl = `http://localhost:${(server.address() as AddressInfo).port}/quote`
  const orders = () => prisma.checkoutOrder.count({ where: { merchantId } })
  try {
    const merchant = (await prisma.checkoutMerchant.create({ data: { id: merchantId, owner: addr(), name: 'Pin Stays', payoutAddress: P1, webhookUrl: null, quoteUrl, webhookSecret: secret } })) as unknown as import('../lib/checkout/pay').MerchantRow
    const mk = async (over: Record<string, unknown> = {}) => (await prisma.checkoutPayLink.create({ data: { id: `pl_${randomBytes(8).toString('hex')}`, merchantId, title: 'Stay 12 to 15 March', params: { checkIn: '2027-03-12', guests: 2 }, successUrl: 'https://shop.example/done', cancelUrl: 'https://shop.example/back', isInternal: true, ...over } })) as unknown as import('../lib/checkout/link-spec').PayLinkRow

    // ── A quoted link ──
    const a = await mk()
    const o1 = await K.openLink(a, merchant)
    const row1 = o1.ok ? await pay.findOrder(o1.orderId) : null
    const ch1 = row1 ? ((await pay.payOrder(row1.id, null)).required as unknown as { accepts: { payTo: string; amount: string }[] } | undefined) : undefined
    const ask1 = asks[asks.length - 1]
    const p1 = Object.fromEntries(ask1.sig.split(',').map((kv) => kv.split('=')))
    check(
      'pay link (money): opening a quoted link asks the merchant once, with a request signed by its secret that names the link and carries the stored details, and makes ONE ordinary order for the merchant\'s price',
      o1.ok && !o1.reused && asks.length === 1 && createHmac('sha256', secret).update(`${p1.t}.${ask1.raw}`).digest('hex') === p1.v1 && JSON.parse(ask1.raw).type === S.QUOTE_EVENT && JSON.parse(ask1.raw).data.link === a.id && JSON.parse(ask1.raw).data.params.checkIn === '2027-03-12' && !!row1 && row1.amountAtomic === '400000000' && row1.reference === 'stay-pin' && row1.payLinkId === a.id && row1.isInternal && row1.status === 'open' && (row1.metadata as Record<string, unknown>).payLink === a.id && (await orders()) === 1,
      JSON.stringify(o1).slice(0, 200),
    )
    check('pay link (payee): the order is paid to the merchant\'s STORED address: the snapshot on the order and the 402 challenge both name it, whatever address the quote carried', !!row1 && row1.payoutAddress === P1 && !!ch1 && ch1.accepts.length === 1 && ch1.accepts[0].payTo.toLowerCase() === P1 && ch1.accepts[0].amount === '400000000' && !JSON.stringify(row1).includes(EVIL.slice(2)), JSON.stringify(ch1?.accepts?.[0] ?? null).slice(0, 160))
    const o2 = await K.openLink(a, merchant)
    check('pay link (once): opening a once-link again hands back its open order, asks the merchant nothing and makes nothing', o2.ok && o2.reused && o1.ok && o2.orderId === o1.orderId && asks.length === 1 && (await orders()) === 1)
    const raceLink = await mk({ amount: '10.00', currency: 'USD' })
    const raced = await Promise.all([K.openLink(raceLink, merchant), K.openLink(raceLink, merchant), K.openLink(raceLink, merchant)])
    const raceOpen = (await prisma.checkoutOrder.findMany({ where: { payLinkId: raceLink.id, status: 'open', expiresAt: { gt: new Date() } } })).length
    check('pay link (once): three presses at the same moment leave ONE open order on the link, and every press is handed that one', raceOpen === 1 && raced.every((r) => r.ok) && new Set(raced.map((r) => (r.ok ? r.orderId : ''))).size === 1, `${raceOpen} open · ${JSON.stringify(raced.map((r) => (r.ok ? [r.orderId.slice(-4), r.reused] : r.error)))}`)

    // ── Answers that are not the merchant's price ──
    const n0 = await orders()
    const tries: [Mode, number, string][] = [['unsigned', 502, 'could not be reached for the price'], ['replay', 502, 'could not be reached for the price'], ['bad', 502, 'could not be made into an order'], ['redirect', 502, 'could not be reached for the price'], ['refuse', 409, 'did not give a price']]
    const got: string[] = []
    for (const [m, http_, words] of tries) {
      mode = m
      const r = await K.openLink(await mk(), merchant)
      got.push(`${m}:${r.ok ? 'OPENED' : r.http}:${!r.ok && r.error.includes(words) && r.error.includes('Nothing was charged') ? 'ok' : 'words'}${m === 'refuse' && !r.ok ? `:${r.says}` : ''}`)
      if (r.ok || r.http !== http_) got.push('WRONG')
    }
    mode = 'price'
    check('pay link (quote, served by a real server): an answer signed with another secret, an old answer replayed for a new request, a price an order could not carry, a redirect and a signed no each make NO order and say nothing was charged; the merchant\'s own no is passed on', got.join() === 'unsigned:502:ok,replay:502:ok,bad:502:ok,redirect:502:ok,refuse:409:ok:Those dates were just taken.' && (await orders()) === n0, got.join())
    const noAddress = await K.openLink(await mk(), { ...merchant, quoteUrl: null })
    const privateAddress = await K.askQuote({ quoteUrl: 'https://10.0.0.7/quote', webhookSecret: secret }, a, {})
    const localOff = await K.askQuote({ quoteUrl, webhookSecret: secret }, a, {})
    check('pay link (quote): a merchant with no quote address, a private address, and a local address where local drills are not allowed are never called', !noAddress.ok && !privateAddress.ok && privateAddress.why === 'unreachable' && !localOff.ok && localOff.why === 'unreachable' && (await orders()) === n0)

    // ── Review 2026-12-18 ──
    const buried = await mk({ amount: '12.00', currency: 'USD' })
    const dead = Array.from({ length: 60 }, (_, i) => ({ id: `co_${randomBytes(12).toString('hex')}`, merchantId, payoutAddress: P1, network: 'eip155:8453', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountAtomic: '12000000', displayCurrency: 'USD', displayAmount: '12.00', successUrl: 'https://shop.example/done', status: 'open', expiresAt: new Date(Date.now() - 60_000), createdAt: new Date(Date.now() - 3_600_000 + i * 1000), payLinkId: buried.id, isInternal: true }))
    await prisma.checkoutOrder.createMany({ data: dead })
    const b1 = await K.openLink(buried, merchant)
    const b2 = await K.openLink(buried, merchant)
    if (b1.ok) await prisma.checkoutOrder.update({ where: { id: b1.orderId }, data: { status: 'paid', paidAt: new Date(), payer: addr(), txHash: `0x${randomBytes(32).toString('hex')}` } })
    const b3 = await K.openLink(buried, merchant)
    check('pay link (once, behind history): sixty orders that ran out on a link do not hide its live one: the next press makes one order, the press after reuses it, and once it is paid the link reads paid and hands that order back', b1.ok && !b1.reused && b2.ok && b2.reused && b2.orderId === b1.orderId && b3.ok && b3.reused && b3.orderId === b1.orderId && (await K.linkState(buried, merchant)) === 'paid' && (await prisma.checkoutOrder.count({ where: { payLinkId: buried.id } })) === 61, JSON.stringify([b1, b2, b3].map((r) => (r.ok ? [r.orderId.slice(-4), r.reused] : r.error))))
    await prisma.checkoutOrder.deleteMany({ where: { payLinkId: buried.id } })
    const live = await mk({ amount: '12.00', currency: 'USD', isInternal: false })
    const lv = await K.openLink(live, merchant)
    const metered = await K.openLink(await mk({ amount: '12.00', currency: 'USD' }), merchant, async () => true)
    const meteredReuse = await K.openLink(live, merchant, async () => true)
    check('pay link (review): an order is a test order only when its LINK is one (openLink has no way to be told otherwise); and the link\'s shared meter stops a new order but never the order a link already has', lv.ok && K.openLink.length <= 3 && !metered.ok && metered.http === 429 && meteredReuse.ok && meteredReuse.reused && lv.ok && meteredReuse.orderId === lv.orderId)
    if (lv.ok) await prisma.checkoutOrder.deleteMany({ where: { id: lv.orderId } })
    const big = new Response(new ReadableStream({ start(c) { for (let i = 0; i < 64; i++) c.enqueue(new Uint8Array(1024)); c.close() } }))
    const small = new Response('{"amount":"1"}')
    check('pay link (review): an answer is read piece by piece and dropped past its limit, whatever length it declared', (await K.readCapped(big, 16_384)) === null && (await K.readCapped(small, 16_384)) === '{"amount":"1"}' && (await K.readCapped(new Response('x', { headers: { 'content-length': '999999' } }), 16_384)) === null)

    // ── Closed, paused, paid ──
    const asksNow = asks.length
    const closed = await K.openLink(await mk({ active: false }), merchant)
    const paused = await K.openLink(await mk(), { ...merchant, paused: true })
    const foreign = await K.openLink(await mk(), { ...merchant, id: 'cm_someoneelse' })
    check('pay link (state): a closed link, a paused merchant and a link handed with another merchant open nothing and ask nothing', !closed.ok && closed.http === 410 && closed.state === 'closed' && !paused.ok && paused.http === 403 && !foreign.ok && foreign.http === 404 && asks.length === asksNow && (await orders()) === n0)
    if (o1.ok) await prisma.checkoutOrder.update({ where: { id: o1.orderId }, data: { status: 'paid', paidAt: new Date(), payer: addr(), txHash: `0x${randomBytes(32).toString('hex')}` } })
    const afterPaid = await K.openLink(a, merchant)
    const afterPaidClosed = await K.openLink({ ...a, active: false }, merchant)
    check('pay link (once): a paid once-link reads "paid", and opening it hands back the paid order and never a new one, closed or not', (await K.linkState(a, merchant)) === 'paid' && afterPaid.ok && afterPaid.reused && o1.ok && afterPaid.orderId === o1.orderId && afterPaidClosed.ok && afterPaidClosed.orderId === o1.orderId && asks.length === asksNow && (await orders()) === n0)
    const many = await mk({ once: false, amount: '25.00', currency: 'USD' })
    const m1 = await K.openLink(many, merchant)
    const m2 = await K.openLink(many, merchant)
    const mrow = m1.ok ? await pay.findOrder(m1.orderId) : null
    check('pay link (fixed): a link with its own amount asks the merchant nothing, and one that can be paid again makes a fresh order each time, each paid to the stored address', m1.ok && m2.ok && m1.orderId !== m2.orderId && !m1.reused && asks.length === asksNow && mrow?.amountAtomic === '25000000' && mrow.payoutAddress === P1 && mrow.reference === many.id && (await K.linkState(many, merchant)) === 'open')
    check('pay link (ids): only an id of the link\'s own shape is looked up', (await K.findLink('pl_nope')) === null && (await K.findLink(`${many.id}'--`)) === null && (await K.findLink(many.id))?.id === many.id)
  } catch (e) {
    check('pay link (money): the pins ran to their end', false, String((e as Error)?.message ?? e).slice(0, 300))
  } finally {
    await prisma.checkoutOrder.deleteMany({ where: { merchantId } }).catch(() => {})
    await prisma.checkoutPayLink.deleteMany({ where: { merchantId } }).catch(() => {})
    await prisma.checkoutMerchant.deleteMany({ where: { id: merchantId } }).catch(() => {})
    server.close()
    const put = (k: string, v: string | undefined) => (v === undefined ? delete process.env[k] : (process.env[k] = v))
    put('CREDITS_X402_FAKE', before.fake)
    put('CREDITS_PAY_TO', before.payTo)
    put('CREDITS_PAY_TO_ARBITRUM', before.payToArb)
    put('CHECKOUT_X402_NETWORK', before.net)
    put('CHECKOUT_LOCAL_URLS', before.local)
  }
}

export async function checkoutLinkServedPins(check: Check, BASE: string): Promise<void> {
  const H = { 'x-yf-internal-run': '1' }
  const post = (path: string, body?: unknown, headers: Record<string, string> = {}) => fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...H, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  const fakeKey = `yf_${'0'.repeat(64)}`
  const draft = { title: 'A stay', successUrl: 'https://shop.example/done', amount: '10', currency: 'USD' }
  const [noKey, badKey, list, patch, openNone, openGet, page, pageBad] = await Promise.all([
    post('/api/checkout/links', draft),
    post('/api/checkout/links', draft, { authorization: `Bearer ${fakeKey}` }),
    fetch(`${BASE}/api/checkout/links`, { headers: H }),
    fetch(`${BASE}/api/checkout/links/pl_aaaaaaaaaaaaaaaa`, { method: 'PATCH', headers: { 'content-type': 'application/json', ...H }, body: JSON.stringify({ active: false }) }),
    post('/api/checkout/links/pl_aaaaaaaaaaaaaaaa/open', { amount: '1', currency: 'USD' }),
    fetch(`${BASE}/api/checkout/links/pl_aaaaaaaaaaaaaaaa/open`, { headers: H }),
    fetch(`${BASE}/pay/l/pl_aaaaaaaaaaaaaaaa`, { headers: H }),
    fetch(`${BASE}/pay/l/not-a-link`, { headers: H }),
  ])
  const off = (r: Response) => r.status === 503
  check('pay link (served): nobody makes, lists or closes a link without the merchant\'s key or the owner\'s session (401, or 503 where Checkout is off)', [noKey, badKey, list, patch].every((r) => r.status === 401 || off(r)), [noKey, badKey, list, patch].map((r) => r.status).join())
  check('pay link (served): opening a link that does not exist is a 404 that makes nothing (503 where Checkout is off), and the open address answers no GET', (openNone.status === 404 || off(openNone)) && openGet.status === 405, `${openNone.status} ${openGet.status}`)
  const html = await page.text()
  const html2 = await pageBad.text()
  check('pay link (served): an address with no link has its own plain screen, not indexed, and offers nothing to press', page.status === 200 && /There is no pay link at this address/.test(html) && /There is no pay link at this address/.test(html2) && /data-cko-link="unknown"/.test(html) && !/data-cko-link-open/.test(html) && /noindex/.test(html), `${page.status} ${pageBad.status}`)
}

/**
 * The quote address and the owner's wallet, against a running server: a session for a throwaway wallet (minted here
 * with the server's own SESSION_SECRET) and a merchant row for it. Nothing here moves money.
 */
export async function checkoutQuoteSignPins(check: Check, BASE: string): Promise<void> {
  const NAME = 'pay link (quote address, served): a session alone cannot point a merchant\'s quote address somewhere new (403, nothing stored); neither can another wallet\'s signature, the owner\'s signature over a different address, or a stale one; the owner\'s fresh signature can; keeping the address or taking it away needs none'
  let sessionSecret = process.env.SESSION_SECRET ?? ''
  if (!sessionSecret && existsSync('.env.local')) sessionSecret = (/^SESSION_SECRET=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))?.[1] ?? '').trim().replace(/^"|"$/g, '')
  if (!sessionSecret) return check(NAME, false, 'no SESSION_SECRET to mint a session with')
  const { SignJWT } = await import('jose')
  const { generatePrivateKey, privateKeyToAccount } = await import('viem/accounts')
  const S = await import('../lib/checkout/spec')
  const prisma = (await import('../lib/db')).default
  const owner = privateKeyToAccount(generatePrivateKey())
  const other = privateKeyToAccount(generatePrivateKey())
  const merchantId = `cm_pinq${randomBytes(6).toString('hex')}`
  const token = await new SignJWT({ address: owner.address.toLowerCase() }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('10m').sign(new TextEncoder().encode(sessionSecret))
  const patch = async (body: unknown) => {
    const res = await fetch(`${BASE}/api/checkout/merchant`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: `yf_session=${token}`, 'x-yf-internal-run': '1' }, body: JSON.stringify(body) })
    return { status: res.status, data: (await res.json().catch(() => ({}))) as { needsSignature?: boolean; sign?: { quoteUrl?: string }; merchant?: { quoteUrl?: string | null } } }
  }
  const stored = async () => (await prisma.checkoutMerchant.findUnique({ where: { id: merchantId }, select: { quoteUrl: true } }))?.quoteUrl ?? null
  const A = 'https://stays.example/api/quote'
  const B = 'https://elsewhere.example/api/quote'
  const now = Math.floor(Date.now() / 1000)
  const sig = (who: typeof owner, url: string, at: number) => who.signMessage({ message: S.quoteUrlChangeMessage(merchantId, url, at)! })
  try {
    await prisma.checkoutMerchant.create({ data: { id: merchantId, owner: owner.address.toLowerCase(), name: 'Pin Quotes', payoutAddress: addr(), webhookUrl: null, quoteUrl: null, webhookSecret: 'whsec_pinq' } })
    const bare = await patch({ quoteUrl: A })
    const s1 = await stored()
    const wrongWallet = await patch({ quoteUrl: A, quoteSignature: await sig(other, A, now), quoteIssuedAt: now })
    const wrongUrl = await patch({ quoteUrl: A, quoteSignature: await sig(owner, B, now), quoteIssuedAt: now })
    const stale = await patch({ quoteUrl: A, quoteSignature: await sig(owner, A, now - 3600), quoteIssuedAt: now - 3600 })
    const payoutSigOnly = await patch({ quoteUrl: A, signature: await sig(owner, A, now), issuedAt: now })
    const s2 = await stored()
    const good = await patch({ quoteUrl: A, quoteSignature: await sig(owner, A, now), quoteIssuedAt: now })
    const s3 = await stored()
    const same = await patch({ quoteUrl: A, name: 'Pin Quotes Two' })
    const moved = await patch({ quoteUrl: B })
    const s4 = await stored()
    const cleared = await patch({ quoteUrl: '' })
    const s5 = await stored()
    const refused = [bare, wrongWallet, wrongUrl, stale, payoutSigOnly, moved]
    check(
      NAME,
      refused.every((r) => r.status === 403 && r.data.needsSignature === true) && bare.data.sign?.quoteUrl === A && s1 === null && s2 === null && good.status === 200 && good.data.merchant?.quoteUrl === A && s3 === A && same.status === 200 && s4 === A && cleared.status === 200 && s5 === null,
      `${refused.map((r) => r.status).join()} good ${good.status} same ${same.status} cleared ${cleared.status} stored ${[s1, s2, s3, s4, s5].map((x) => (x ? 'set' : 'none')).join()}`,
    )
  } finally {
    await prisma.checkoutMerchant.deleteMany({ where: { id: merchantId } }).catch(() => {})
  }
}

/**
 * Making a link from the dashboard, against a running server: a throwaway wallet's session (minted with the server's
 * own SESSION_SECRET) and a store for it. A link with no return page is stored with this server's thank-you page, a
 * link below the minimum is refused at creation, the list counts payments, and the thank-you page answers with no
 * order. Nothing here moves money; the store and its links are removed.
 */
export async function checkoutLinkMakeServedPins(check: Check, BASE: string): Promise<void> {
  const NAME = 'pay link (make, served): the owner\'s session makes a link with no return page, stored with this server\'s own /pay/thanks; a link for 0.50 is refused when it is made, with the plain sentence; the list says how many times each link was paid; the thank-you page with no order says it cannot find the payment and is not indexed'
  let sessionSecret = process.env.SESSION_SECRET ?? ''
  if (!sessionSecret && existsSync('.env.local')) sessionSecret = (/^SESSION_SECRET=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))?.[1] ?? '').trim().replace(/^"|"$/g, '')
  if (!sessionSecret) return check(NAME, false, 'no SESSION_SECRET to mint a session with')
  const { SignJWT } = await import('jose')
  const { generatePrivateKey, privateKeyToAccount } = await import('viem/accounts')
  const prisma = (await import('../lib/db')).default
  const owner = privateKeyToAccount(generatePrivateKey())
  const merchantId = `cm_pinm${randomBytes(6).toString('hex')}`
  const token = await new SignJWT({ address: owner.address.toLowerCase() }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('10m').sign(new TextEncoder().encode(sessionSecret))
  const H = { 'content-type': 'application/json', cookie: `yf_session=${token}`, 'x-yf-internal-run': '1' }
  try {
    await prisma.checkoutMerchant.create({ data: { id: merchantId, owner: owner.address.toLowerCase(), name: 'Pin Links', payoutAddress: addr(), webhookUrl: null, quoteUrl: null, webhookSecret: 'whsec_pinm' } })
    const made = await fetch(`${BASE}/api/checkout/links`, { method: 'POST', headers: H, body: JSON.stringify({ title: 'Pin: a table for two', amount: '40', currency: 'USD', successUrl: '' }) })
    const link = (await made.json().catch(() => ({}))) as { url?: string; successUrl?: string; thanksPage?: boolean; paidCount?: number }
    const small = await fetch(`${BASE}/api/checkout/links`, { method: 'POST', headers: H, body: JSON.stringify({ title: 'Pin: too small', amount: '0.50', currency: 'USD' }) })
    const smallBody = (await small.json().catch(() => ({}))) as { error?: string }
    const list = (await (await fetch(`${BASE}/api/checkout/links`, { headers: H })).json().catch(() => ({}))) as { links?: { paidCount?: number }[] }
    const thanks = await fetch(`${BASE}/pay/thanks`)
    const thanksHtml = await thanks.text()
    const origin = new URL(BASE).origin
    const wantThanks = [`${origin}/pay/thanks`, 'https://www.pantessa.com/pay/thanks']
    check(
      NAME,
      made.status === 201 && wantThanks.includes(link.successUrl ?? '') && link.thanksPage === true && link.paidCount === 0 &&
        small.status === 400 && /too small to pay/.test(smallBody.error ?? '') && (await prisma.checkoutPayLink.count({ where: { merchantId } })) === 1 &&
        list.links?.length === 1 && list.links[0].paidCount === 0 &&
        thanks.status === 200 && /noindex/.test(thanksHtml) && /data-cko-thanks="unknown"/.test(thanksHtml) && /We cannot find this payment/.test(thanksHtml),
      `made ${made.status} ${link.successUrl} small ${small.status} ${smallBody.error ?? ''} thanks ${thanks.status}`,
    )
  } finally {
    await prisma.checkoutPayLink.deleteMany({ where: { merchantId } }).catch(() => {})
    await prisma.checkoutMerchant.deleteMany({ where: { id: merchantId } }).catch(() => {})
  }
}

// ── On its own ──
if (process.argv[1]?.endsWith('checkout-link-pins.ts')) {
  if (!process.env.DATABASE_URL && existsSync('.env.local')) {
    const m = /^DATABASE_URL=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))
    if (m) process.env.DATABASE_URL = m[1].trim().replace(/^"|"$/g, '')
  }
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
    await checkoutLinkPins(check)
    await checkoutLinkDbPins(check)
    const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
    if (BASE) await checkoutLinkServedPins(check, BASE)
    if (BASE) await checkoutQuoteSignPins(check, BASE)
    if (BASE) await checkoutLinkMakeServedPins(check, BASE)
    console.log(`\ncheckout link pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served routes not walked: no BASE)'}\n`)
    process.exit(fail ? 1 : 0)
  })().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
