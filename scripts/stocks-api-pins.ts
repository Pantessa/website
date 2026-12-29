// Pantessa Checkout, the store read and the server's own samples: the pins (2026-12-29).
//   npm run pins:stocks-api                                          the source and pure pins
//   BASE=http://localhost:<port> EXPECT_STOCKS=on|off npm run pins:stocks-api
//                                                                    the served route too (TEST database only: a
//                                                                    throwaway store and key are made and removed;
//                                                                    nothing moves money)
// What they hold:
//   · GET /api/checkout/store is opened by the store's secret key and by nothing else: no key, a wrong key and a
//     signed-in session without a key are all 401, in the same words the orders route uses.
//   · The answer is exactly { name, paused, livemode, stocks: { offered, shares } }. Whatever is on the store's row,
//     no payout address, key, secret, owner or id can reach it.
//   · stocks.offered is the server's switch; stocks.shares is true only with the switch AND the store's own opt-in.
//   · livemode is what an order made by the same call carries.
//   · The samples are made by the functions the real routes and the real webhook use, from rows that are plainly
//     fake, and say the same thing every time.
import { execFileSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

type Check = (name: string, ok: boolean, extra?: string) => void
const src = (p: string) => readFileSync(p, 'utf8')
/** Source without comments, so a pin reads what runs, not what a comment says. */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const importsOf = (text: string) => [...text.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1])
const keysOf = (v: unknown) => Object.keys((v ?? {}) as object).sort().join()
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const ROUTE = 'app/api/checkout/store/route.ts'
const VIEW = 'lib/checkout/store-view.ts'
const SAMPLES = 'lib/checkout/samples.ts'
const STORE_KEYS = 'livemode,name,paused,stocks'
const STOCKS_KEYS = 'offered,shares'
/** Words that must never be a key of the store read, at any depth. */
const NEVER_KEYS = /"(id|owner|payoutAddress|payout_address|webhookUrl|webhookSecret|quoteUrl|key|secret|hash|prefix|email|paidEmail|acceptStocks|createdAt|merchantId)"\s*:/

export async function stocksApiPins(check: Check): Promise<void> {
  // ── The route ───────────────────────────────────────────────────────
  const route = code(ROUTE)
  const ordersRoute = code('app/api/checkout/orders/route.ts')
  const verbs = [...route.matchAll(/export\s+(?:async\s+)?function\s+([A-Z]+)\b/g)].map((m) => m[1])
  check('route: it answers GET and nothing else (a key reads the store and can never change it)', verbs.join() === 'GET', verbs.join())
  check(
    'route: the caller is checked by merchantCaller first, and a refusal is answered in the orders route\'s own shape',
    /export async function GET\(req: NextRequest\) \{\s*const who = await merchantCaller\(req\)\s*if \(!who\.ok\) return json\(\{ error: who\.error \}, who\.http\)/.test(route) && /const who = await merchantCaller\(req\)\s*if \(!who\.ok\) return json\(\{ error: who\.error \}, who\.http\)/.test(ordersRoute),
  )
  check('route: no session is read here (no cookie, no getSessionAddress, no linkCaller, no getAuthAddress)', !/getSessionAddress|getAuthAddress|linkCaller|cookies\(|\.cookies\b|next\/headers/.test(route))
  const caller = /export async function merchantCaller[\s\S]*?\n}\n/.exec(code('lib/checkout/auth.ts'))?.[0] ?? ''
  check('key check: merchantCaller says "not switched on" first, reads only the Bearer key, and never a session', /if \(!checkoutOn\(\)\) return \{ ok: false, http: 503, error: NOT_ON \}/.test(caller) && /getBearerKey\(req\)/.test(caller) && /keyActsAsOwner\(key\)/.test(caller) && /http: 401/.test(caller) && !/getSessionAddress|cookies/.test(caller))
  check('route: it reads no database of its own and never touches the orders meter (a read cannot spend a store\'s order allowance)', !/prisma|\$queryRaw|overOrderRate|overPublicRate/.test(route) && !importsOf(route).some((i) => /lib\/db|lib\/checkout\/pay$/.test(i)), importsOf(route).join(' '))
  const returns = route.match(/\breturn\b[^\n]*/g) ?? []
  check('route: every answer goes through json() (cache-control: no-store), and the 200 is storeView(...) and nothing beside it', returns.length === 3 && returns.every((r) => /^return json\(/.test(r)) && /return json\(storeView\(who\.merchant, \{ stocksOffered: stockSourcesOn\(\), livemode: livemodeFor\(choice, isInternalRun\(req\.headers\)\) \}\), 200\)/.test(route) && /const NO_STORE = \{ 'cache-control': 'no-store' \}/.test(src('lib/crypto-pay/http.ts')) && /headers: \{ \.\.\.NO_STORE, \.\.\.headers \}/.test(src('lib/crypto-pay/http.ts')), returns.join(' | '))
  check('route: a server that cannot take a payment says so (503, the order route\'s own reason) instead of guessing a livemode', /const choice = checkoutChoice\(\)\s*if \(choice\.kind === 'none'\) return json\(\{ error: choice\.reason \}, 503\)/.test(route))
  check('route: stocks.offered is stockSourcesOn() and nothing a request says (no query, no body, no header but the test-run mark)', !/searchParams|bodyOf|req\.json|req\.text|nextUrl/.test(route) && (route.match(/req\.headers/g) ?? []).length === 1)

  // ── The view: pure, and exactly the contract's keys ─────────────────
  const view = code(VIEW)
  check('view: pure (it imports ./spec and nothing else; no environment, no database, no clock)', importsOf(view).join() === './spec' && !/process\.env|prisma|fetch\(|Date\.now|new Date/.test(view), importsOf(view).join())
  const V = await import('../lib/checkout/store-view')
  const S = await import('../lib/checkout/spec')
  const hostile = { id: 'cm_secretid', owner: '0x' + 'ab'.repeat(20), name: 'Sunset Deck', payoutAddress: '0x' + 'cd'.repeat(20), webhookUrl: 'https://shop.example/hook', webhookSecret: 'whsec_do_not_leak', quoteUrl: 'https://shop.example/quote', paused: false, acceptStocks: false, paidEmail: true, email: 'owner@shop.example', createdAt: new Date() }
  const out = V.storeView(hostile, { stocksOffered: true, livemode: true })
  const outText = JSON.stringify(out)
  check('view: exactly { name, paused, livemode, stocks: { offered, shares } }, as the contract writes it', keysOf(out) === STORE_KEYS && keysOf(out.stocks) === STOCKS_KEYS && same(out, { name: 'Sunset Deck', paused: false, livemode: true, stocks: { offered: true, shares: false } }) && V.STORE_VIEW_KEYS.slice().sort().join() === STORE_KEYS && V.STORE_STOCKS_KEYS.slice().sort().join() === STOCKS_KEYS, outText)
  check('view: a row that carries an address, a secret, an owner, an id and an email gives none of them', !NEVER_KEYS.test(outText) && !/0x[0-9a-f]{40}|whsec_|cm_secretid|shop\.example|@/i.test(outText), outText)
  check('view: every value is a boolean but the name', typeof out.name === 'string' && [out.paused, out.livemode, out.stocks.offered, out.stocks.shares].every((b) => typeof b === 'boolean'))
  const shares = (offered: boolean, acceptStocks: unknown) => V.storeView({ name: 'S', paused: false, acceptStocks: acceptStocks as boolean }, { stocksOffered: offered, livemode: false }).stocks
  check('view: shares is true only when the server offers stocks AND the store opted in', same(shares(true, true), { offered: true, shares: true }) && same(shares(true, false), { offered: true, shares: false }) && same(shares(false, true), { offered: false, shares: false }) && same(shares(false, false), { offered: false, shares: false }))
  check('view: a row read before the opt-in existed, or one that holds something that is not `true`, is not opted in', same(shares(true, undefined), { offered: true, shares: false }) && same(shares(true, 'yes'), { offered: true, shares: false }) && same(shares(true, 1), { offered: true, shares: false }))
  check('view: paused follows the store, and only `true` is paused', V.storeView({ name: 'S', paused: true }, { stocksOffered: false, livemode: false }).paused === true && V.storeView({ name: 'S' }, { stocksOffered: false, livemode: false }).paused === false)
  check('spec: the switch is CHECKOUT_STOCK_SOURCES=1 and nothing else turns it on', S.stockSourcesOn({ CHECKOUT_STOCK_SOURCES: '1' }) && !S.stockSourcesOn({}) && !S.stockSourcesOn({ CHECKOUT_STOCK_SOURCES: 'true' }) && !S.stockSourcesOn({ CHECKOUT_STOCK_SOURCES: '0' }))

  // ── livemode: what an order made by the same call carries ───────────
  const row = (isInternal: boolean) => ({ ...(SAMPLE_ROW_FOR_LIVEMODE as object), isInternal }) as import('../lib/checkout/spec').OrderRow
  const combos: { kind: 'fake' | 'cdp' | 'public'; network: string; internalRun: boolean }[] = []
  for (const kind of ['fake', 'cdp', 'public'] as const) for (const network of ['eip155:8453', 'eip155:84532']) for (const internalRun of [false, true]) combos.push({ kind, network, internalRun })
  const agree = combos.filter((c) => V.livemodeFor(c, c.internalRun) === S.merchantOrder(row(S.orderIsInternal({ internalRun: c.internalRun, fake: c.kind === 'fake', network: c.network })), 'https://x.example').livemode)
  const live = combos.filter((c) => V.livemodeFor(c, c.internalRun))
  check('livemode: for every facilitator, network and test-run mark it equals the livemode of an order made the same way', agree.length === combos.length && combos.length === 12, `${agree.length}/${combos.length}`)
  check('livemode: never true through the payment double, on a test network, or on a call marked as a test run', live.length === 2 && live.every((c) => c.kind !== 'fake' && c.network === 'eip155:8453' && !c.internalRun), JSON.stringify(live))
  const { checkoutChoice } = await import('../lib/checkout/door')
  const liveOn = (env: Record<string, string>, internalRun = false) => {
    const choice = checkoutChoice(env)
    return choice.kind === 'none' ? 'none' : V.livemodeFor(choice, internalRun)
  }
  const REAL = { CHECKOUT_ENABLED: '1', CDP_API_KEY_ID: 'id', CDP_API_KEY_SECRET: 'secret' }
  check(
    'livemode: on the servers there are, it is true only with the real facilitator on Base mainnet; the double, a Base Sepolia drill and a test run are false; a server with no facilitator has none',
    liveOn(REAL) === true && liveOn({ ...REAL, VERCEL: '1' }) === true && liveOn(REAL, true) === false && liveOn({ CREDITS_X402_FAKE: '1' }) === false && liveOn({ ...REAL, CREDITS_X402_FAKE: '1' }) === false && liveOn({ CHECKOUT_ENABLED: '1', CHECKOUT_X402_NETWORK: 'base-sepolia' }) === false && liveOn({ CHECKOUT_ENABLED: '1' }) === 'none' && liveOn({}) === 'none',
    JSON.stringify([liveOn(REAL), liveOn({ ...REAL, VERCEL: '1' }), liveOn(REAL, true), liveOn({ CREDITS_X402_FAKE: '1' }), liveOn({ ...REAL, CREDITS_X402_FAKE: '1' }), liveOn({ CHECKOUT_ENABLED: '1', CHECKOUT_X402_NETWORK: 'base-sepolia' }), liveOn({ CHECKOUT_ENABLED: '1' }), liveOn({})]),
  )
  check('livemode: the double can never be on where real money is (off on every Vercel deployment, and off wherever a pay-to address is set)', liveOn({ ...REAL, CREDITS_X402_FAKE: '1', VERCEL: '1' }) === true && liveOn({ CREDITS_X402_FAKE: '1', VERCEL: '1' }) === 'none' && liveOn({ CREDITS_X402_FAKE: '1', VERCEL_ENV: 'production' }) === 'none' && liveOn({ CREDITS_X402_FAKE: '1', CREDITS_PAY_TO: '0x' + '11'.repeat(20) }) === 'none')
  check('livemode: createOrder decides an order\'s the same way (orderIsInternal over the test-run mark, the double and the network)', /isInternal: orderIsInternal\(\{ internalRun, fake: choice\.kind === 'fake', network: choice\.network \}\)/.test(src('lib/checkout/pay.ts')) && /return !orderIsInternal\(\{ internalRun, fake: choice\.kind === 'fake', network: choice\.network \}\)/.test(view) && /livemode: !o\.isInternal/.test(src('lib/checkout/spec.ts')))

  // ── The samples: made by the real builders, from plainly fake rows ──
  const samples = code(SAMPLES)
  const imp = importsOf(samples).sort().join()
  check('samples: they import the real builders and nothing that reads a database or a network', imp === './buyer-view,./spec,./stock-direct,./store-view,./webhook' && !/process\.env|fetch\(|\$queryRaw|prisma\.|Date\.now\(\)|new Date\(\)|Math\.random|randomBytes|randomInt/.test(samples), imp)
  check(
    'samples: the order is describedOrder(row), the event is paidEvent(row), the request is buildDelivery(...), the store is storeView(...), what arrived is receivedOf(composeLegs(...))',
    /describedOrder\(sampleUsdcRow\(\), origin, /.test(samples) && /describedOrder\(sampleSharesRow\(\), origin, /.test(samples) && /=> paidEvent\(sampleUsdcRow\(\)\)/.test(samples) && /=> paidEvent\(sampleSharesRow\(\)\)/.test(samples) && /return buildDelivery\(secret, event, nowSec\)/.test(samples) && /=> storeView\(\{/.test(samples) && /composeLegs\(PRICE_CENTS \/ 100, SAMPLE_HOLDINGS, /.test(samples) && /receivedOf\(\{ legs: priced\.legs \}, SAMPLE_SHARES_TX\)/.test(samples),
  )
  check('samples: no answer is written out by hand (no object literal names paidWith, received, livemode, funding or amountUsdc, and no event type is spelled)', !/\b(paidWith|received|livemode|funding|fundingStartedAt|amountUsdc|txHash: SAMPLE_[A-Z_]+,\s*paidAt)\s*:/.test(samples.replace(/livemode: false \}\)/, '')) && !/checkout\.order\.paid/.test(samples))
  check('samples: the routes still build an order with describedOrder, and the webhook still sends paidEvent', /json\(describedOrder\(order, SITE_URL\), 200\)/.test(src('app/api/checkout/orders/[id]/route.ts')) && /describedOrder\(o, SITE_URL, now\.getTime\(\)\)/.test(src('app/api/checkout/orders/route.ts')) && /deliver\(merchant\.webhookUrl, merchant\.webhookSecret, paidEvent\(o\)\)/.test(src('lib/checkout/pay.ts')) && /const \{ body, headers \} = buildDelivery\(secret, event, /.test(src('lib/checkout/webhook.ts')))
  check('samples: the server still adds only `minedAt` (and `late`, when late) to what arrived, as the share sample does', /const received = receivedOf\(quote, txHash\)\.map\(\(r\) => \(\{ \.\.\.r, \.\.\.\(minedAtSec !== null \? \{ minedAt: new Date\(minedAtSec \* 1000\)\.toISOString\(\) \} : \{\}\), \.\.\.\(late \? \{ late: true \} : \{\}\) \}\)\)/.test(src('lib/checkout/stock-direct-server.ts')) && /\.map\(\(r\) => \(\{ \.\.\.r, minedAt: PAID\.toISOString\(\) \}\)\)/.test(samples))

  const M = await import('../lib/checkout/samples')
  const B = await import('../lib/checkout/buyer-view')
  const D = await import('../lib/checkout/stock-direct')
  const paidAt = Date.parse('2026-01-01T12:03:00.000Z')
  const uRow = M.sampleUsdcRow()
  const sRow = M.sampleSharesRow()
  check('samples: each exported constant is what the real builder gives for its row', same(M.SAMPLE_USDC_ORDER, B.describedOrder(uRow, M.SAMPLE_ORIGIN, paidAt)) && same(M.SAMPLE_SHARES_ORDER, B.describedOrder(sRow, M.SAMPLE_ORIGIN, paidAt)) && same(M.SAMPLE_USDC_PAID_EVENT, S.paidEvent(uRow)) && same(M.SAMPLE_SHARES_PAID_EVENT, S.paidEvent(sRow)) && same(M.SAMPLE_STORE, V.storeView({ name: M.SAMPLE_STORE_NAME, paused: false, acceptStocks: true }, { stocksOffered: true, livemode: false })))
  check('samples: the same every time they are built', same(M.sampleUsdcOrder(), M.SAMPLE_USDC_ORDER) && same(M.sampleSharesOrder(), M.SAMPLE_SHARES_ORDER) && same(M.sampleUsdcPaidEvent(), M.SAMPLE_USDC_PAID_EVENT) && same(M.sampleSharesPaidEvent(), M.SAMPLE_SHARES_PAID_EVENT) && same(M.sampleDelivery(), M.sampleDelivery()) && same(M.sampleStore(), M.SAMPLE_STORE))
  const uo = M.SAMPLE_USDC_ORDER
  const so = M.SAMPLE_SHARES_ORDER
  const ue = M.SAMPLE_USDC_PAID_EVENT
  const se = M.SAMPLE_SHARES_PAID_EVENT
  check('samples: both orders and both events have the same keys (a share-paid answer has no key a USDC-paid one lacks)', keysOf(uo) === keysOf(so) && keysOf(ue) === keysOf(se) && keysOf(ue.data) === keysOf(se.data) && keysOf(ue) === 'created,data,id,type', `${keysOf(uo)} / ${keysOf(ue.data)}`)
  check('samples: plainly fake ids that still have a real id\'s shape; events are checkout.order.paid with id evt_<order id>', [uo.id, so.id].every((id) => /^co_sample/.test(id) && /^co_[a-z0-9]{24}$/.test(id)) && uo.id !== so.id && ue.id === `evt_${uo.id}` && se.id === `evt_${so.id}` && ue.type === S.WEBHOOK_EVENT && se.type === S.WEBHOOK_EVENT && ue.data.id === uo.id && se.data.id === so.id)
  check('samples: not live anywhere', [uo.livemode, so.livemode, ue.data.livemode, se.data.livemode, M.SAMPLE_STORE.livemode].every((l) => l === false))
  const zeroish = (h: unknown, bytes: number) => typeof h === 'string' && new RegExp(`^0x0{${bytes * 2 - 4},}[0-9a-f]{1,4}$`).test(h)
  check('samples: the transaction hashes and the payer are zeros with a digit at the end, and the two orders have different transactions', zeroish(uo.txHash, 32) && zeroish(so.txHash, 32) && uo.txHash !== so.txHash && zeroish(uo.payer, 20) && zeroish(ue.data.payer, 20) && ue.data.txHash === uo.txHash && se.data.txHash === so.txHash)
  check('samples: the store name is one a real store could have, and is not a real brand', S.merchantNameOf(M.SAMPLE_STORE_NAME) === M.SAMPLE_STORE_NAME && /sample/i.test(M.SAMPLE_STORE_NAME) && M.SAMPLE_STORE.name === M.SAMPLE_STORE_NAME)

  const ur = (uo.received ?? []) as Record<string, unknown>[]
  check('USDC sample: paid, paidWith usdc, one USDC entry on Base for the order\'s price, with no share price fields', uo.status === 'paid' && uo.paidWith === 'usdc' && ue.data.paidWith === 'usdc' && ur.length === 1 && ur[0].symbol === 'USDC' && ur[0].amount === uo.amountUsdc && uo.amountUsdc === '430.00' && ur[0].chain === 'Base' && ur[0].chainId === 8453 && ur[0].txHash === uo.txHash && !('priceUsd' in ur[0]) && !('valueUsd' in ur[0]) && same(ue.data.received, uo.received), JSON.stringify(ur))
  const sr = (so.received ?? []) as Record<string, unknown>[]
  const worth = Math.round(sr.reduce((n, r) => n + Number(r.valueUsd), 0) * 100) / 100
  check('share sample: paid, paidWith stock, two holdings in ONE transaction on Robinhood Chain', so.status === 'paid' && so.paidWith === 'stock' && se.data.paidWith === 'stock' && sr.length === 2 && new Set(sr.map((r) => r.symbol)).size === 2 && sr.every((r) => r.chain === D.STOCK_CHAIN_LABEL && r.chainId === D.STOCK_CHAIN_ID && r.txHash === so.txHash) && same(se.data.received, so.received), JSON.stringify(sr.map((r) => r.symbol)))
  check('share sample: every share has priceUsd, priceAsOf and valueUsd, typed as the real list types them, and minedAt', sr.every((r) => typeof r.priceUsd === 'number' && r.priceUsd > 0 && typeof r.priceAsOf === 'string' && !Number.isNaN(Date.parse(r.priceAsOf)) && typeof r.valueUsd === 'number' && typeof r.minedAt === 'string' && typeof r.amount === 'string' && /^[0-9]+$/.test(String(r.amountAtomic)) && r.decimals === 18 && keysOf(r) === 'amount,amountAtomic,chain,chainId,decimals,minedAt,priceAsOf,priceUsd,symbol,token,txHash,valueUsd'), keysOf(sr[0]))
  check('share sample: amountUsdc is still the order\'s price, the shares are worth it, and no entry is USDC', so.amountUsdc === '430.00' && se.data.amountUsdc === '430.00' && worth === 430 && sr.every((r) => r.symbol !== 'USDC' && Math.abs(Number(r.amount) * Number(r.priceUsd) - Number(r.valueUsd)) < 0.01), String(worth))
  check('share sample: the share tokens are made-up contracts (zeros with a digit at the end), never a real token', sr.every((r) => zeroish(r.token, 20)) && new Set(sr.map((r) => r.token)).size === 2)
  check('share sample: its list is what the real functions give for its two holdings (receivedOf over composeLegs, plus minedAt)', (() => {
    const legs = sr.map((r) => ({ symbol: String(r.symbol), token: String(r.token), decimals: 18, atoms: String(r.amountAtomic), priceUsd: Number(r.priceUsd), priceAsOf: Date.parse(String(r.priceAsOf)), feed: 'sample', usd: Number(r.valueUsd) }))
    return same(D.receivedOf({ legs }, String(so.txHash)).map((r) => ({ ...r, minedAt: sr[0].minedAt })), sr)
  })())
  const all = JSON.stringify([uo, so, ue, se, M.SAMPLE_STORE, M.sampleDelivery()])
  check('samples: nothing they print names where a store is paid, a store\'s id, or the row\'s own fields', !all.includes(uRow.payoutAddress) && uRow.payoutAddress === sRow.payoutAddress && zeroish(uRow.payoutAddress, 20) && !/payoutAddress|payout_address|cm_sample|merchantId|isInternal|webhookSecret|payKey/.test(all))
  check('samples: the orders name the pay page under the sample origin, and the return addresses are example.com-style hosts', uo.url === `${M.SAMPLE_ORIGIN}/pay/${uo.id}` && so.url === `${M.SAMPLE_ORIGIN}/pay/${so.id}` && /^https:\/\/shop\.example\//.test(uo.successUrl) && M.sampleUsdcOrder('http://localhost:1').url === `http://localhost:1/pay/${uo.id}`)

  const sent = M.sampleDelivery()
  const sig = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sent.headers['x-pantessa-signature'] ?? '')
  check('sample request: the body is the share-paid event, and the signature is HMAC-SHA256(secret, "<t>.<body>") as the real webhook signs', sent.body === JSON.stringify(se) && !!sig && createHmac('sha256', M.SAMPLE_WEBHOOK_SECRET).update(`${sig[1]}.${sent.body}`).digest('hex') === sig[2] && sent.headers['x-pantessa-event'] === S.WEBHOOK_EVENT && sent.headers['x-pantessa-delivery'] === se.id && !JSON.stringify(sent).includes(M.SAMPLE_WEBHOOK_SECRET))
  const other = M.sampleDelivery(ue, 'whsec_another', 1_700_000_000)
  check('sample request: another event, secret and time give that event\'s own signed request', other.body === JSON.stringify(ue) && other.headers['x-pantessa-signature'] === `t=1700000000,v1=${createHmac('sha256', 'whsec_another').update(`1700000000.${other.body}`).digest('hex')}`)
  check('sample secret: plainly not a real one (a real one is whsec_ and 48 hex characters)', /^whsec_sample/.test(M.SAMPLE_WEBHOOK_SECRET) && !/^whsec_[0-9a-f]{48}$/.test(M.SAMPLE_WEBHOOK_SECRET))

  // ── Nothing that existed was changed ────────────────────────────────
  const touched = (() => {
    try {
      return execFileSync('git', ['diff', '--name-status', 'origin/feat/stocks...HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').filter(Boolean)
    } catch {
      return null
    }
  })()
  if (touched) check('this change adds files and edits none (no existing answer or check can have moved)', touched.every((l) => /^A\t/.test(l)), touched.filter((l) => !/^A\t/.test(l)).join(' '))
}

/** A whole order row, for the livemode pins: only `isInternal` matters there. */
const SAMPLE_ROW_FOR_LIVEMODE = { id: 'co_' + 'a'.repeat(24), merchantId: 'cm_x', payoutAddress: '0x' + '11'.repeat(20), network: 'eip155:8453', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountAtomic: '1000000', displayCurrency: 'USD', displayAmount: '1.00', fxRate: null, reference: null, metadata: null, successUrl: 'https://shop.example/done', cancelUrl: null, status: 'open', expiresAt: new Date(Date.now() + 60_000), payer: null, payKey: null, validBefore: null, txHash: null, paidAt: null, settlingAt: null, checkedAt: null, note: null, webhookAttempts: 0, webhookLastAt: null, webhookDeliveredAt: null, isInternal: false, createdAt: new Date() }

// ── Served: the route as a stranger, a signed-in owner and the store's own key reach it ──
export async function stocksApiServedPins(check: Check, base: string): Promise<void> {
  if (!/ep-tiny-butterfly/.test(process.env.DATABASE_URL ?? '')) {
    check('served: the TEST database is the one in hand (nothing is seeded anywhere else)', false, 'DATABASE_URL points somewhere else')
    return
  }
  const expect = process.env.EXPECT_STOCKS === 'on' ? true : process.env.EXPECT_STOCKS === 'off' ? false : null
  const HDR = { 'x-yf-internal-run': '1' }
  const PATH = '/api/checkout/store'
  const hit = async (path: string, method = 'GET', headers: Record<string, string> = {}, body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { ...HDR, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' })
    const text = await res.text()
    let data: Record<string, unknown> | null = null
    try {
      data = JSON.parse(text) as Record<string, unknown>
    } catch {
      // Not JSON: the status says what happened.
    }
    return { status: res.status, text, data, cache: res.headers.get('cache-control') ?? '' }
  }
  const { default: prisma } = await import('../lib/db')
  const { generateKey } = await import('../lib/api-key')
  const { SignJWT } = await import('jose')
  const session = async (address: string) => `yf_session=${await new SignJWT({ address }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(process.env.SESSION_SECRET!))}`

  // A throwaway owner nobody holds a key to, its store, and one secret key. All removed in `finally`.
  const owner = `0x${randomBytes(20).toString('hex')}`
  const stranger = `0x${randomBytes(20).toString('hex')}`
  const storeId = `cm_pins${randomBytes(6).toString('hex')}`
  const payout = `0x${randomBytes(20).toString('hex')}`
  const hookSecret = `whsec_${randomBytes(24).toString('hex')}`
  const key = generateKey()
  const lone = generateKey()
  const NAME = 'Casa das Acoes'
  let keyId = ''
  let loneId = ''
  try {
    await prisma.checkoutMerchant.create({ data: { id: storeId, owner, name: NAME, payoutAddress: payout, webhookUrl: 'https://shop.example/hook', webhookSecret: hookSecret } })
    keyId = (await prisma.apiKey.create({ data: { ownerAddress: owner, label: 'stocks-api pins', hash: key.hash, prefix: key.prefix } })).id
    loneId = (await prisma.apiKey.create({ data: { ownerAddress: stranger, label: 'stocks-api pins (no store)', hash: lone.hash, prefix: lone.prefix } })).id
    const auth = { authorization: `Bearer ${key.secret}` }

    // Nobody, a wrong key, and a session with no key.
    const [none, ordersNone, wrong, malformed, cookieOnly, strangerCookie] = await Promise.all([
      hit(PATH),
      hit('/api/checkout/orders'),
      hit(PATH, 'GET', { authorization: `Bearer yf_${'1'.repeat(64)}` }),
      hit(PATH, 'GET', { authorization: 'Bearer not-a-key' }),
      hit(PATH, 'GET', { cookie: await session(owner), origin: base }),
      hit(PATH, 'GET', { cookie: await session(stranger), origin: base }),
    ])
    check('served: with no key it is 401, in the same words and shape as the orders route', none.status === 401 && keysOf(none.data) === 'error' && none.text === ordersNone.text && ordersNone.status === 401, `${none.status} ${none.text.slice(0, 80)}`)
    check('served: a key nobody has, and a header that is not a key, are 401 too', wrong.status === 401 && malformed.status === 401 && wrong.text === none.text, `${wrong.status} ${malformed.status}`)
    const dash = await hit('/api/checkout/merchant', 'GET', { cookie: await session(owner) })
    check('served: the store owner\'s own signed-in session, without a key, is 401 (and that same session does open the dashboard\'s read, so the session is a good one)', cookieOnly.status === 401 && cookieOnly.text === none.text && strangerCookie.status === 401 && dash.status === 200 && (dash.data?.merchant as { name?: string } | undefined)?.name === NAME, `${cookieOnly.status} ${strangerCookie.status} dashboard=${dash.status}`)
    check('served: a refusal is never cached and names nothing about any store', [none, wrong, cookieOnly].every((r) => /no-store/.test(r.cache) && !r.text.includes(NAME)))
    const noStore = await hit(PATH, 'GET', { authorization: `Bearer ${lone.secret}` })
    const ordersNoStore = await hit('/api/checkout/orders', 'GET', { authorization: `Bearer ${lone.secret}` })
    check('served: a real key whose wallet has no store is 403, as on the orders route', noStore.status === 403 && noStore.text === ordersNoStore.text, `${noStore.status} ${noStore.text.slice(0, 80)}`)
    const others = await Promise.all(['POST', 'PATCH', 'PUT', 'DELETE'].map((m) => hit(PATH, m, auth, m === 'DELETE' ? undefined : { paused: true, acceptStocks: true, payoutAddress: stranger })))
    const after = await prisma.checkoutMerchant.findUnique({ where: { id: storeId } })
    check('served: POST, PATCH, PUT and DELETE with the store\'s key are 405, and the store is as it was', others.every((r) => r.status === 405) && after?.paused === false && after.acceptStocks === false && after.payoutAddress === payout, others.map((r) => r.status).join(','))

    // The store's key: the states.
    const read = async () => hit(PATH, 'GET', auth)
    const first = await read()
    const offered = (first.data?.stocks as { offered?: unknown } | undefined)?.offered
    const leaks = (t: string) => [owner, payout, storeId, hookSecret, key.secret, key.hash, key.prefix, keyId, 'shop.example'].filter((s) => t.toLowerCase().includes(s.toLowerCase()))
    check('served: with the store\'s key it is 200, exactly { name, paused, livemode, stocks: { offered, shares } }, never cached', first.status === 200 && keysOf(first.data) === STORE_KEYS && keysOf(first.data?.stocks) === STOCKS_KEYS && /no-store/.test(first.cache) && first.data?.name === NAME, `${first.status} ${first.text.slice(0, 160)}`)
    check('served: the answer holds no payout address, owner, store id, webhook address or secret, and nothing of the key', leaks(first.text).length === 0 && !NEVER_KEYS.test(first.text) && !/0x[0-9a-f]{40}/i.test(first.text), leaks(first.text).join(','))
    if (expect === null) check('served: EXPECT_STOCKS=on|off was given, so the switch can be held to it', false, `the server answered offered=${String(offered)}; run again with EXPECT_STOCKS set`)
    else check(`served: stocks.offered is the server's switch (${expect ? 'on' : 'off'} on this server)`, offered === expect, String(offered))
    check('served: a store that has not opted in does not receive shares, whatever the switch says', same(first.data?.stocks, { offered, shares: false }) && first.data?.paused === false, first.text)

    await prisma.checkoutMerchant.update({ where: { id: storeId }, data: { acceptStocks: true } })
    const opted = await read()
    check(`served: opted in, stocks.shares is ${expect === false ? 'still false (the server does not offer stocks)' : 'true (the server offers stocks)'}`, opted.status === 200 && same(opted.data?.stocks, { offered, shares: offered === true }) && (expect === null || (opted.data?.stocks as { shares?: unknown }).shares === expect) && keysOf(opted.data) === STORE_KEYS, opted.text)

    // livemode: the same call that reads the store makes an order, and the two agree.
    const order = await hit('/api/checkout/orders', 'POST', auth, { amount: '12.00', currency: 'USD', successUrl: 'https://shop.example/done' })
    check('served: livemode is the livemode of an order made with the same key by the same kind of call (false here: a test run on the payment double)', order.status === 201 && typeof order.data?.livemode === 'boolean' && opted.data?.livemode === order.data.livemode && opted.data?.livemode === false, `${order.status} order=${String(order.data?.livemode)} store=${String(opted.data?.livemode)}`)

    await prisma.checkoutMerchant.update({ where: { id: storeId }, data: { paused: true } })
    const paused = await read()
    check('served: a paused store reads paused: true, and its stock flags do not move', paused.status === 200 && paused.data?.paused === true && same(paused.data?.stocks, opted.data?.stocks) && leaks(paused.text).length === 0, paused.text)
    await prisma.checkoutMerchant.update({ where: { id: storeId }, data: { paused: false, acceptStocks: false } })
    const back = await read()
    check('served: resumed and opted out again, it reads as it first did', back.status === 200 && back.text === first.text, back.text)

    await prisma.apiKey.update({ where: { id: keyId }, data: { paused: true } })
    const frozen = await read()
    check('served: a paused key is 401 (it acts as nobody)', frozen.status === 401 && frozen.text === none.text, String(frozen.status))
  } finally {
    const orders = await prisma.checkoutOrder.deleteMany({ where: { merchantId: storeId } }).catch(() => ({ count: -1 }))
    const stores = await prisma.checkoutMerchant.deleteMany({ where: { id: storeId } }).catch(() => ({ count: -1 }))
    const keys = await prisma.apiKey.deleteMany({ where: { id: { in: [keyId, loneId].filter(Boolean) } } }).catch(() => ({ count: -1 }))
    const buckets = keyId ? await prisma.$executeRawUnsafe(`DELETE FROM unsigned_turn_windows WHERE key = $1`, `co:${keyId}`).catch(() => -1) : 0
    const left = (await prisma.checkoutMerchant.count({ where: { owner } })) + (await prisma.apiKey.count({ where: { ownerAddress: { in: [owner, stranger] } } })) + (await prisma.checkoutOrder.count({ where: { merchantId: storeId } }))
    check('served: the throwaway store, its order, both keys and the order meter\'s row were removed', stores.count === 1 && keys.count === 2 && orders.count >= 0 && orders.count <= 1 && buckets >= 0 && left === 0, JSON.stringify({ stores: stores.count, keys: keys.count, orders: orders.count, buckets, left }))
    await prisma.$disconnect()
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
  await stocksApiPins(check)
  if (process.env.BASE) await stocksApiServedPins(check, process.env.BASE)
  console.log(`\nstocks api pins: ${pass} passed, ${fail} failed${process.env.BASE ? '' : ' (served route not walked: no BASE)'}`)
  process.exit(fail ? 1 : 0)
}
if (process.argv[1]?.endsWith('stocks-api-pins.ts')) void main()
