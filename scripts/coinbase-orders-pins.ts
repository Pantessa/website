// THE DIAL · orders on the owner's Coinbase account — pins (2026-12-08).
// Everything that decides what an order IS lives in lib/coinbase-orders
// (pure), so it is checked here with no key, no account and no network.
//
//   the id        one per key, day, product and side; carries the dial's mark
//   the day       an order rests until the daily close; none is placed in
//                 the last two hours; the bar still drawing decides nothing
//   the steps     sizes round down, a bid's price rounds down, an ask's up
//   the shaper    an order rests and never takes; it stays inside the day's
//                 ceiling, the free cash and the free coins; a product that
//                 is not trading, a missing price or a price far from the
//                 last close is a named skip
//   the body      a post-only limit, good until a date: nothing else
//   the answers   a success for another order is not a success; only the
//                 dial's own orders are counted or cancelled
//   the fence     the server half can create and cancel orders and reach no
//                 path that moves money; the ceiling and the plan seen are
//                 checked before anything is sent
//
//   npx tsx scripts/coinbase-orders-pins.ts
//   npx tsx scripts/coinbase-orders-pins.ts --sandbox   also sends the body
//       to Coinbase's public sandbox (no key, no account, canned answers)
import { readFileSync } from 'node:fs'
import {
  CB_DIAL_MARK,
  CB_MAX_DRIFT,
  cbClientOrderId,
  cbDailyCap,
  cbDayKey,
  cbDialOrders,
  cbEndTime,
  cbLiveWallet,
  cbMarkPlaced,
  cbOpenView,
  cbOrderBody,
  cbPlanHash,
  cbProductRefusal,
  cbReadPlaced,
  cbReady,
  cbShapeOrders,
  cbSpentToday,
  closedBars,
  decimalsOf,
  isDialOrderId,
  toStep,
  type CbBook,
  type CbPlanLine,
  type CbProduct,
} from '../lib/coinbase-orders'
import type { DialOrder } from '../lib/dial'

const NOON = Date.UTC(2026, 11, 8, 12, 0, 0)
const DAY0 = Date.UTC(2026, 11, 8)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/

const near: CbProduct = { product_id: 'NEAR-USD', base_increment: '0.001', quote_increment: '0.0001', price_increment: '0.0001', base_min_size: '0.001', quote_min_size: '1', trading_disabled: false, is_disabled: false, cancel_only: false, view_only: false }
const eth: CbProduct = { product_id: 'ETH-USD', base_increment: '0.00000001', quote_increment: '0.01', price_increment: '0.01', base_min_size: '0.00000001', quote_min_size: '1' }

export async function runCoinbaseOrdersPins(opts: { sandbox?: boolean } = {}): Promise<{ pass: number; fail: number; failures: string[] }> {
  let pass = 0
  let fail = 0
  const failures: string[] = []
  const pin = (name: string, ok: boolean, detail = '') => {
    if (ok) pass++
    else {
      fail++
      failures.push(detail ? `${name} (${detail})` : name)
    }
  }

  // ── the id ───────────────────────────────────────────────────────────────
  const id = cbClientOrderId('9f3c', '20261208', 'NEAR-USD', 'buy')
  pin('an id is a UUID that starts with the dial’s mark', UUID.test(id) && id.startsWith(`${CB_DIAL_MARK}-`), id)
  pin('the same key, day, product and side make the same id', id === cbClientOrderId('9f3c', '20261208', 'NEAR-USD', 'buy'))
  const others = [cbClientOrderId('9f3c', '20261209', 'NEAR-USD', 'buy'), cbClientOrderId('9f3c', '20261208', 'NEAR-USD', 'sell'), cbClientOrderId('9f3c', '20261208', 'NEAR-USDC', 'buy'), cbClientOrderId('0000', '20261208', 'NEAR-USD', 'buy')]
  pin('another day, side, product or key makes another id', new Set([id, ...others]).size === 5)
  pin('only an id with the mark is the dial’s', isDialOrderId(id) && !isDialOrderId('spot_order_2') && !isDialOrderId(undefined) && !isDialOrderId(`x${id}`) && !isDialOrderId(CB_DIAL_MARK))

  // ── the day ──────────────────────────────────────────────────────────────
  pin('the day key is the UTC date', cbDayKey(NOON) === '20261208' && cbDayKey(DAY0 - 1) === '20261207')
  const end = cbEndTime(NOON)
  pin('an order rests until the next 00:00 UTC', end.ok && end.endTime === '2026-12-09T00:00:00Z')
  pin('nothing is placed in the last two hours of the day', !cbEndTime(DAY0 + 22 * 3_600_000 + 1).ok && cbEndTime(DAY0 + 22 * 3_600_000).ok)
  const bars = [0, 1, 2].map((i) => ({ t: (DAY0 - 2 * 86_400_000) / 1000 + i * 86_400, o: 1, h: 1, l: 1, c: 1 + i }))
  pin('the bar still being drawn decides nothing', closedBars(bars, NOON).length === 2 && closedBars(bars, NOON)[1].c === 2)
  pin('the ceiling is a positive number or it is off', cbDailyCap('500') === 500 && cbDailyCap(' 250.5 ') === 250.5 && cbDailyCap('') === 0 && cbDailyCap(undefined) === 0 && cbDailyCap('-5') === 0 && cbDailyCap('lots') === 0 && cbDailyCap('0') === 0)

  // ── the steps ────────────────────────────────────────────────────────────
  pin('a step’s decimals are read from its text', decimalsOf('0.001') === 3 && decimalsOf('1') === 0 && decimalsOf('0.00000001') === 8)
  pin('a size rounds down to the step', toStep(33.5129, '0.001', 'down') === '33.512' && toStep(0.9999, '1', 'down') === '0')
  pin('a price rounds the way asked', toStep(2.70129, '0.0001', 'down') === '2.7012' && toStep(2.70121, '0.0001', 'up') === '2.7013')
  pin('a value already on the step stays on it', toStep(2.7012, '0.0001', 'up') === '2.7012' && toStep(0.3, '0.1', 'down') === '0.3' && toStep(0.1 + 0.2, '0.1', 'up') === '0.3')
  pin('an unusable step or value gives nothing', toStep(1, '0', 'down') === null && toStep(1, 'abc', 'down') === null && toStep(Number.NaN, '0.01', 'down') === null && toStep(-1, '0.01', 'down') === null)

  // ── the product ──────────────────────────────────────────────────────────
  pin('a listed, trading product is taken', cbProductRefusal(near, 'NEAR-USD') === null)
  pin('a product Coinbase does not list is named', /does not list/.test(cbProductRefusal(null, 'HYPE-USD') ?? '') && /does not list/.test(cbProductRefusal(near, 'UNI-USD') ?? ''))
  pin('a product that is not trading is named', [{ trading_disabled: true }, { is_disabled: true }, { view_only: true }].every((x) => /not trading/.test(cbProductRefusal({ ...near, ...x }, 'NEAR-USD') ?? '')) && /cancels only/.test(cbProductRefusal({ ...near, cancel_only: true }, 'NEAR-USD') ?? ''))
  pin('a product with no step is named', /no size or price step/.test(cbProductRefusal({ product_id: 'NEAR-USD' }, 'NEAR-USD') ?? ''))

  // ── the wallet ───────────────────────────────────────────────────────────
  const held = { coins: [{ coin: 'NEAR', available: 100, onHold: 20 }, { coin: 'ETH', available: 1, onHold: 0 }], cash: [{ coin: 'USD', available: 5000, onHold: 500 }, { coin: 'USDC', available: 70, onHold: 0 }] }
  const lw = cbLiveWallet(held, 'USD')
  pin('what is on an order still counts toward the wallet', lw.wallet.cash === 5500 && lw.wallet.units.NEAR === 120)
  pin('only what is free can go on a new order', lw.availCash === 5000 && lw.availUnits.NEAR === 100)
  pin('the other dollar is not this wallet’s cash', cbLiveWallet(held, 'USDC').wallet.cash === 70 && cbLiveWallet({ coins: [], cash: [] }, 'USD').wallet.cash === 0)

  // ── the shaper ───────────────────────────────────────────────────────────
  const book: CbBook = { bid: 2.9668, ask: 2.9674 }
  const buy: DialOrder = { coin: 'NEAR', side: 'buy', usd: 300, limit: 2.70129, why: 'w' }
  const sell: DialOrder = { coin: 'ETH', side: 'sell', usd: 400, limit: 3305.555, why: 'w' }
  const base: Omit<Parameters<typeof cbShapeOrders>[0], 'orders'> = {
    quote: 'USD',
    products: { 'NEAR-USD': near, 'ETH-USD': eth } as Record<string, CbProduct | null>,
    books: { 'NEAR-USD': book, 'ETH-USD': { bid: 3200, ask: 3200.5 } } as Record<string, CbBook | null>,
    px: { NEAR: 2.95, ETH: 3190 },
    availCash: 10_000,
    availUnits: { NEAR: 1000, ETH: 5 },
    fee: 0.001,
    capLeft: 10_000,
    keyTail: '9f3c',
    dayKey: '20261208',
    endTime: '2026-12-09T00:00:00Z',
  }
  const shape = (over: Partial<typeof base> & { orders: DialOrder[] }) => cbShapeOrders({ ...base, ...over })
  const one = (lines: CbPlanLine[], i = 0) => lines[i]
  const b0 = one(shape({ orders: [buy] }))
  pin('a bid under the market keeps its own price, on the step, rounded down', b0.state === 'ready' && b0.limitPrice === '2.7012' && b0.baseSize === '111.061' && Math.abs(b0.usd - 111.061 * 2.7012) < 1e-9, JSON.stringify(b0))
  pin('a ready line never costs more than the dollars asked', b0.state === 'ready' && b0.usd <= 300)
  const crossed = one(shape({ orders: [{ ...buy, limit: 3.1 }] }))
  pin('a bid the market has fallen through rests at the best bid, never above it', crossed.state === 'ready' && Number(crossed.limitPrice) === 2.9668)
  const s0 = one(shape({ orders: [sell] }))
  pin('an ask above the market keeps its own price, rounded up', s0.state === 'ready' && s0.limitPrice === '3305.56')
  const sCross = one(shape({ orders: [{ ...sell, limit: 3000 }] }))
  pin('an ask the market has risen through rests at the best ask, never under it', sCross.state === 'ready' && Number(sCross.limitPrice) === 3200.5)
  const never = [buy, { ...buy, limit: 3.1 }, { ...buy, limit: 2.9674 }].map((o) => one(shape({ orders: [o] })))
  pin('no bid is ever at or over the best ask', never.every((l) => l.state === 'ready' && Number(l.limitPrice) < book.ask))

  const both = shape({ orders: [buy, sell], capLeft: 350 })
  const sum = cbReady(both).reduce((s, l) => s + l.usd, 0)
  pin('the day’s ceiling covers buys and sells together', cbReady(both).length === 2 && sum <= 350 && sum > 340, String(sum))
  pin('a used-up ceiling places nothing and says so', shape({ orders: [buy, sell], capLeft: 0 }).every((l) => l.state === 'skipped' && /ceiling is used up/.test(l.skip)) && shape({ orders: [buy], capLeft: -40 }).every((l) => l.state === 'skipped'))
  const poor = one(shape({ orders: [buy], availCash: 100 }))
  pin('a bid never asks for more than the free cash, fee included', poor.state === 'ready' && poor.usd * 1.001 <= 100)
  pin('no free cash, no bid', one(shape({ orders: [buy], availCash: 0 })).state === 'skipped')
  const thin = one(shape({ orders: [sell], availUnits: { NEAR: 0, ETH: 0.05 } }))
  pin('an ask never offers more of a coin than is free', thin.state === 'ready' && Number(thin.baseSize) <= 0.05)
  pin('no free coin, no ask', one(shape({ orders: [sell], availUnits: {} })).state === 'skipped')
  pin('an order too small for the venue is a named skip', (() => { const l = one(shape({ orders: [{ ...buy, usd: 4 }] })); return l.state === 'skipped' && /Too small/.test(l.skip) })())

  const noBook = one(shape({ orders: [buy], books: {} }))
  pin('no live price, no order', noBook.state === 'skipped' && /no live price/.test(noBook.skip))
  pin('a crossed or empty book is no live price', [{ bid: 0, ask: 3 }, { bid: 3, ask: 2 }].every((bk) => one(shape({ orders: [buy], books: { 'NEAR-USD': bk } })).state === 'skipped'))
  const far = one(shape({ orders: [buy], px: { NEAR: 2.95 * (1 + CB_MAX_DRIFT) * 1.2 } }))
  pin('a live price far from the last close holds the order back', far.state === 'skipped' && /away from the last daily close/.test(far.skip))
  pin('a coin with no last close holds the order back', one(shape({ orders: [buy], px: {} })).state === 'skipped')
  const unlisted = one(shape({ orders: [{ ...buy, coin: 'HYPE' }] }))
  pin('a coin Coinbase does not list is a named skip with its product', unlisted.state === 'skipped' && unlisted.productId === 'HYPE-USD' && /does not list/.test(unlisted.skip))
  pin('the other dollar makes the other product', one(shape({ orders: [buy], quote: 'USDC' })).productId === 'NEAR-USDC')
  pin('the lines come back in the order planned, one per order', both.map((l) => `${l.coin}-${l.side}`).join() === 'NEAR-buy,ETH-sell' && shape({ orders: [] }).length === 0)

  // ── the hash and the body ────────────────────────────────────────────────
  const h = cbPlanHash(both)
  pin('the same plan has the same hash', h === cbPlanHash(shape({ orders: [buy, sell], capLeft: 350 })) && h.length === 24)
  pin('a different size, price or day is a different plan', h !== cbPlanHash(shape({ orders: [buy, sell], capLeft: 349 })) && h !== cbPlanHash(shape({ orders: [buy, sell], capLeft: 350, endTime: '2026-12-10T00:00:00Z' })) && cbPlanHash(shape({ orders: [buy] })) !== cbPlanHash(shape({ orders: [{ ...buy, limit: 2.6 }] })))
  pin('a skipped line is not part of what is placed', cbPlanHash([noBook]) === cbPlanHash([]))
  const body = b0.state === 'ready' ? cbOrderBody(b0) : null
  const cfg = body?.order_configuration.limit_limit_gtd
  pin('the body is a post-only limit, good until the daily close', !!body && Object.keys(body.order_configuration).join() === 'limit_limit_gtd' && cfg?.post_only === true && cfg.end_time === '2026-12-09T00:00:00Z' && cfg.base_size === '111.061' && cfg.limit_price === '2.7012')
  pin('the body names the product, the side and the dial’s id, and nothing else', !!body && Object.keys(body).sort().join() === 'client_order_id,order_configuration,product_id,side' && body.side === 'BUY' && body.product_id === 'NEAR-USD' && isDialOrderId(body.client_order_id))
  pin('sizes and prices leave as text, the way Coinbase asks', typeof cfg?.base_size === 'string' && typeof cfg?.limit_price === 'string')
  pin('a sell is a SELL', s0.state === 'ready' && cbOrderBody(s0).side === 'SELL')

  // ── the answers ──────────────────────────────────────────────────────────
  if (b0.state === 'ready') {
    const good = cbReadPlaced(b0, { success: true, success_response: { order_id: 'o1', product_id: 'NEAR-USD', side: 'BUY', client_order_id: b0.clientOrderId } })
    pin('a success for the order sent is a success', good.ok && good.orderId === 'o1' && good.reason === null)
    const wrong = cbReadPlaced(b0, { success: true, success_response: { order_id: 'f898', product_id: 'BTC-USD', side: 'SELL', client_order_id: 'sandbox_success_order' } })
    pin('a success for some other order is not a success', !wrong.ok && /different order/.test(wrong.reason ?? ''))
    pin('a success with no order id is not a success', !cbReadPlaced(b0, { success: true }).ok && !cbReadPlaced(b0, { success: true, success_response: {} }).ok)
    const funds = cbReadPlaced(b0, { success: false, error_response: { error: 'INSUFFICIENT_FUND', message: 'Insufficient balance in source account' } })
    pin('a refusal is read in plain words', !funds.ok && funds.reason === 'Not enough free balance.')
    pin('a post-only refusal says it would not rest', /would not rest/.test(cbReadPlaced(b0, { success: false, error_response: { new_order_failure_reason: 'INVALID_LIMIT_PRICE_POST_ONLY' } }).reason ?? ''))
    pin('an unknown refusal names Coinbase’s own code', /SOMETHING_NEW/.test(cbReadPlaced(b0, { success: false, error_response: { new_order_failure_reason: 'SOMETHING_NEW' } }).reason ?? ''))
    pin('an empty or broken answer is never a success', [null, undefined, {}, 'ok', { success: 'true' }].every((x) => !cbReadPlaced(b0, x).ok))
  }
  const rows = [
    { order_id: 'a', client_order_id: id, product_id: 'NEAR-USD', side: 'BUY', status: 'OPEN', created_time: '2026-12-08T01:00:00Z', filled_value: '0', order_configuration: { limit_limit_gtd: { base_size: '100', limit_price: '2.5', end_time: '2026-12-09T00:00:00Z' } } },
    { order_id: 'b', client_order_id: others[1], product_id: 'NEAR-USD', side: 'SELL', status: 'FILLED', created_time: '2026-12-08T02:00:00Z', filled_value: '120.5', order_configuration: { limit_limit_gtd: { base_size: '40', limit_price: '3.1' } } },
    { order_id: 'c', client_order_id: others[2], product_id: 'NEAR-USDC', side: 'BUY', status: 'CANCELLED', created_time: '2026-12-08T03:00:00Z', filled_value: '0', order_configuration: { limit_limit_gtd: { base_size: '10', limit_price: '2' } } },
    { order_id: 'd', client_order_id: others[0], product_id: 'NEAR-USD', side: 'BUY', status: 'EXPIRED', created_time: '2026-12-07T05:00:00Z', filled_value: '75', order_configuration: { limit_limit_gtd: { base_size: '30', limit_price: '2.5' } } },
    { order_id: 'e', client_order_id: 'my-own-order', product_id: 'BTC-USD', side: 'SELL', status: 'OPEN', created_time: '2026-12-08T04:00:00Z', filled_value: '0', order_configuration: { limit_limit_gtc: { base_size: '1', limit_price: '70000' } } },
  ]
  pin('only the dial’s own orders are the dial’s', cbDialOrders(rows).map((r) => r.order_id).join() === 'a,b,c,d')
  pin('today’s use is what rests in full plus what filled: never another day’s, never another order’s', cbSpentToday(rows, DAY0) === 250 + 120.5, String(cbSpentToday(rows, DAY0)))
  pin('an order with no readable date counts for nothing', cbSpentToday([{ ...rows[0], created_time: 'soon' }], DAY0) === 0)
  const open = cbOpenView(rows)
  pin('the resting list is the dial’s resting orders only, so a cancel can name no other', open.length === 1 && open[0].orderId === 'a' && open[0].side === 'buy' && open[0].limitPrice === '2.5')

  const again = cbMarkPlaced(both, [{ client_order_id: cbClientOrderId('9f3c', '20261208', 'NEAR-USD', 'buy') }, { client_order_id: 'my-own-order' }, {}])
  pin('a line already placed today is not offered again; the other still is', again[0].state === 'skipped' && /Already placed today/.test(again[0].state === 'skipped' ? again[0].skip : '') && again[1].state === 'ready')
  pin('a line placed today leaves the plan that can be sent', cbPlanHash(again) !== cbPlanHash(both) && cbReady(again).length === 1)
  pin('with nothing placed today the plan is untouched', cbPlanHash(cbMarkPlaced(both, [])) === cbPlanHash(both))

  // ── the fence ────────────────────────────────────────────────────────────
  const strip = (s: string) => s.replace(/^\s*\/\/.*$/gm, '')
  const server = strip(readFileSync('lib/coinbase-orders-server.ts', 'utf8'))
  const route = strip(readFileSync('app/api/dial/coinbase/orders/route.ts', 'utf8'))
  const block = readFileSync('components/dial/DialCoinbase.tsx', 'utf8')
  const paths = [...new Set(server.match(/\/api\/v3\/brokerage\/[a-z_/]+/g) ?? [])].sort()
  pin('the server half reaches five Coinbase paths and no other', paths.join() === '/api/v3/brokerage/market/product_book,/api/v3/brokerage/market/products/,/api/v3/brokerage/orders,/api/v3/brokerage/orders/batch_cancel,/api/v3/brokerage/orders/historical/batch', paths.join())
  pin('it has no path that moves money out or converts it', !/\/(transfers?|withdrawals?|convert|send|sends|deposits?|payment_methods?|transactions)\b|\/v2\/|wallet:/i.test(server))
  pin('the only order body it sends is the post-only limit', (server.match(/signed<[^>]*>\(key, 'POST'/g) ?? []).length === 2 && /signed<unknown>\(key, 'POST', ORDERS, \{ body: cbOrderBody\(line\) \}\)/.test(server) && /'POST', CANCEL, \{ body: \{ order_ids:/.test(server))
  const place = server.slice(server.indexOf('export async function placeCoinbase'), server.indexOf('export async function cancelCoinbaseDial'))
  const sendAt = place.indexOf("'POST', ORDERS")
  pin('placing builds the plan again and checks it before anything is sent', sendAt > 0 && [/const plan = await planCoinbase\(ask\)/, /if \(plan\.blocked\) return/, /plan\.hash !== hash/, /if \(ready\.length === 0\) return/, /plan\.cap - plan\.spentToday/].every((re) => { const m = place.search(re); return m >= 0 && m < sendAt }))
  pin('no ceiling in the environment blocks placing', /cap <= 0\s*\?\s*'Placing is off/.test(server) && /cbDailyCap\(process\.env\.COINBASE_DIAL_DAILY_USD\)/.test(server))
  pin('a key that cannot trade blocks placing', /!account\.canTrade\s*\?\s*'This key cannot trade/.test(server) && /if \(account\.state !== 'ok'\) return stopped/.test(server))
  pin('a line already placed today is taken out before the plan is hashed or sent', /const lines = cbMarkPlaced\(shaped, today\)/.test(server) && server.indexOf('cbMarkPlaced(shaped, today)') < server.indexOf('cbPlanHash(lines)'))
  pin('a cancel names only orders with the dial’s mark', /cbDialOrders\(open\)\.filter/.test(server.slice(server.indexOf('export async function cancelCoinbaseDial'))))
  pin('nothing here runs on a timer, a cron or a model', !/setInterval|setTimeout\(|cron|anthropic|openai|generateText/i.test(server + route))
  pin('no error text from the signer or the network is passed on', !/\(e as Error\)\.message|e\.message|String\(e\)/.test(server))
  pin('every verb asks for an owner session first', ['GET', 'POST', 'DELETE'].every((v) => new RegExp(`export async function ${v}\\([^)]*\\) \\{\\s*const no = await ownerOr\\(\\)\\s*if \\(no\\) return no`).test(route)) && /getSessionAddress\(\)/.test(route) && /isAdminAddress\(addr\)/.test(route) && !/getAuthAddress/.test(route))
  pin('the two verbs that change something refuse a request from another site', (route.match(/if \(!sameSite\(req\)\) return/g) ?? []).length === 2 && /if \(!origin \|\| !host\) return false/.test(route))
  pin('the page sends orders only after a second press that names the count and the dollars', /onClick=\{\(\) => setConfirm\(true\)\}/.test(block) && /This sends \{ready\.length\} real/.test(block) && (block.match(/void place\(\)/g) ?? []).length === 1 && block.indexOf('void place()') > block.indexOf('confirm ? ('))
  pin('the page has no key field', !/type="password"|PRIVATE KEY-----|name="key"/.test(block))

  // ── the sandbox (asked for by flag: it is a network call) ────────────────
  if (opts.sandbox && b0.state === 'ready') {
    try {
      const res = await fetch('https://api-sandbox.coinbase.com/api/v3/brokerage/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cbOrderBody(b0)), signal: AbortSignal.timeout(10_000) })
      const canned = (await res.json()) as { success?: boolean }
      pin('sandbox: Coinbase’s sandbox takes the body as an order', res.status === 200 && canned.success === true, `${res.status}`)
      pin('sandbox: its canned answer is for another order, and is read as not ours', !cbReadPlaced(b0, canned).ok)
      const no = await fetch('https://api-sandbox.coinbase.com/api/v3/brokerage/orders', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Sandbox': 'PostOrder_insufficient_fund' }, body: JSON.stringify(cbOrderBody(b0)), signal: AbortSignal.timeout(10_000) })
      pin('sandbox: a refusal for funds is read in plain words', cbReadPlaced(b0, await no.json()).reason === 'Not enough free balance.')
      const list = await fetch('https://api-sandbox.coinbase.com/api/v3/brokerage/orders/historical/batch?order_status=OPEN', { signal: AbortSignal.timeout(10_000) })
      const listed = (await list.json()) as { orders?: { client_order_id?: string }[] }
      pin('sandbox: none of the sandbox’s own orders is taken for the dial’s', Array.isArray(listed.orders) && listed.orders.length > 0 && cbDialOrders(listed.orders).length === 0 && cbOpenView(listed.orders).length === 0)
    } catch (e) {
      pin('sandbox: reachable', false, (e as Error).name)
    }
  }

  return { pass, fail, failures }
}

if (process.argv[1]?.endsWith('coinbase-orders-pins.ts')) {
  runCoinbaseOrdersPins({ sandbox: process.argv.includes('--sandbox') }).then((r) => {
    for (const f of r.failures) console.log(`❌ ${f}`)
    console.log(`coinbase orders pins: ${r.pass} passed, ${r.fail} failed`)
    process.exit(r.fail === 0 ? 0 : 1)
  })
}
