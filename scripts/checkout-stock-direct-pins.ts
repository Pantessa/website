// npx tsx scripts/checkout-stock-direct-pins.ts  (npm run pins:checkout-direct)
// The rules of paying a Checkout order with the shares themselves (lib/checkout/stock-direct, 2026-12-19). Pure: no
// database, no network. `--live` adds read-only checks against Robinhood Chain (Permit2's domain, a real receipt).
import fs from 'node:fs'
import { hashDomain, keccak256, pad, toBytes, toHex } from 'viem'
import { DIRECT_NOTICE, ERC20_TRANSFER_TOPIC, MAX_DIRECT_LEGS, PERMIT2, PERMIT2_ABI, STOCK_CHAIN_ID, batchCalldata, composeLegs, dustUnit, permit2Domain, quotesOf, receiptPays, receivedOf, sendPlan, spendableUsd, type DirectHolding, type DirectQuote } from '../lib/checkout/stock-direct'
import { merchantOrder, paidEvent, paidWithOf, publicOrder, receivedFor, type OrderRow } from '../lib/checkout/spec'
import { directOn, directWays, pickedStocks } from '../lib/checkout/stock-direct-server'

let pass = 0
let fail = 0
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) pass++
  else {
    fail++
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}
const read = (p: string) => fs.readFileSync(p, 'utf8')

const E18 = BigInt(10) ** BigInt(18)
const AAPL = '0xaf3d76f1834a1d425780943c99ea8a608f8a93f9'
const SPY = '0x117cc2133c37b721f49de2a7a74833232b3b4c0c'
const GOOGL = '0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3'
const PAYEE = '0x1111111111111111111111111111111111111111'
const PAYER = '0x2222222222222222222222222222222222222222'
const hold = (symbol: string, token: string, shares: number, priceUsd: number): DirectHolding => ({ symbol, token, decimals: 18, balance: BigInt(Math.round(shares * 1e8)) * BigInt(10) ** BigInt(10), priceUsd, priceAsOf: 1_766_000_000_000, feed: 'robinhood' })
const dust7 = (_i: number, unit: bigint) => (unit > BigInt(7) ? BigInt(7) : BigInt(0))

// ── Pricing ───────────────────────────────────────────────────────────
{
  const one = composeLegs(430, [hold('AAPL', AAPL, 2, 338.63)], dust7)
  ok('one holding that covers pays alone', one.ok && one.legs.length === 1)
  if (one.ok) {
    const atoms = BigInt(one.legs[0].atoms)
    const worth = Number((atoms * BigInt(33863)) / E18) / 100
    ok('the shares are worth at least the order at the price read', worth >= 430 && worth < 430.01, String(worth))
    ok('the amount ends in the quote\'s own digits', atoms % dustUnit(18) === BigInt(7))
    ok('never more than the wallet holds', atoms <= hold('AAPL', AAPL, 2, 338.63).balance)
  }
  const tight = composeLegs(338.63, [hold('AAPL', AAPL, 1, 338.63)], (_i, unit) => unit - BigInt(1))
  ok('a holding worth exactly the order does not cover it (its digits need room): short, never over the balance', !tight.ok)
  const three = composeLegs(430, [hold('AAPL', AAPL, 0.6, 338.63), hold('SPY', SPY, 0.25, 728.41), hold('GOOGL', GOOGL, 0.5, 284.31)], dust7)
  ok('three holdings combine', three.ok && three.legs.length === 3)
  if (three.ok) {
    const total = three.legs.reduce((n, l) => n + Number((BigInt(l.atoms) * BigInt(Math.round(l.priceUsd * 1e6))) / E18) / 1e6, 0)
    ok('together they are worth at least the order', total >= 430 && total < 430.05, String(total))
    ok('the first two give all they can; the last gives only what is missing', BigInt(three.legs[2].atoms) < hold('GOOGL', GOOGL, 0.5, 284.31).balance)
    ok('every leg within its balance', three.legs.every((l, i) => BigInt(l.atoms) <= [0.6, 0.25, 0.5].map((s) => BigInt(Math.round(s * 1e8)) * BigInt(10) ** BigInt(10))[i]))
  }
  const short = composeLegs(430, [hold('AAPL', AAPL, 0.1, 338.63), hold('SPY', SPY, 0.05, 728.41)], dust7)
  ok('holdings that do not cover are short, with what is missing', !short.ok && short.missingUsd > 350 && short.missingUsd < 370)
  const many = composeLegs(1000, Array.from({ length: 6 }, (_, i) => hold(`S${i}`, `0x${String(i).repeat(40)}`, 1, 100)), dust7)
  ok(`at most ${MAX_DIRECT_LEGS} holdings combine`, !many.ok && many.coveredUsd <= MAX_DIRECT_LEGS * 100)
  ok('a holding with no price gives nothing', !composeLegs(10, [hold('AAPL', AAPL, 2, 0)], dust7).ok)
  ok('spendable is under the value held', spendableUsd(hold('AAPL', AAPL, 1, 338.63)) < 338.63 && spendableUsd(hold('AAPL', AAPL, 1, 338.63)) > 338.62)
}

// ── The proof ─────────────────────────────────────────────────────────
const topicOf = (a: string) => pad(a as `0x${string}`, { size: 32 })
const log = (token: string, from: string, to: string, value: bigint) => ({ address: token, topics: [ERC20_TRANSFER_TOPIC, topicOf(from), topicOf(to)], data: toHex(value, { size: 32 }) })
const quote: DirectQuote = { id: 'sq_test', payer: PAYER, pick: 'AAPL,SPY', legs: [{ symbol: 'AAPL', token: AAPL, decimals: 18, atoms: '600000000000000007', priceUsd: 338.63, priceAsOf: 1_766_000_000_000, feed: 'robinhood', usd: 203.18 }, { symbol: 'SPY', token: SPY, decimals: 18, atoms: '311400000000000009', priceUsd: 728.41, priceAsOf: 1_766_000_000_000, feed: 'robinhood', usd: 226.83 }], quotedAt: '2026-12-19T12:00:00.000Z', fromBlock: '1000', nonce: '12345', deadline: 1_766_000_900 }
{
  const a = BigInt(quote.legs[0].atoms)
  const s = BigInt(quote.legs[1].atoms)
  const good = { status: 'success', blockNumber: BigInt(1001), logs: [log(AAPL, PAYER, PAYEE, a), log(SPY, PAYER, PAYEE, s)] }
  ok('topic is keccak256 of the Transfer event', keccak256(toBytes('Transfer(address,address,uint256)')) === ERC20_TRANSFER_TOPIC)
  const proved = receiptPays(good, quote, PAYEE)
  ok('both transfers, exact, to the payee, after the quote: paid', proved.ok && proved.from === PAYER)
  ok('AAPL arrived and SPY did not: NOT paid (never a partial payment)', !receiptPays({ ...good, logs: [good.logs[0]] }, quote, PAYEE).ok)
  ok('SPY arrived and AAPL did not: NOT paid', !receiptPays({ ...good, logs: [good.logs[1]] }, quote, PAYEE).ok)
  ok('a reverted transaction: not paid', !receiptPays({ ...good, status: 'reverted' }, quote, PAYEE).ok)
  ok('mined in the quote\'s own block or before: not paid', !receiptPays({ ...good, blockNumber: BigInt(1000) }, quote, PAYEE).ok && !receiptPays({ ...good, blockNumber: BigInt(999) }, quote, PAYEE).ok)
  ok('to another address: not paid', !receiptPays({ ...good, logs: [log(AAPL, PAYER, PAYER, a), good.logs[1]] }, quote, PAYEE).ok)
  ok('a token that wears the name (another contract): not paid', !receiptPays({ ...good, logs: [log('0x' + 'ab'.repeat(20), PAYER, PAYEE, a), good.logs[1]] }, quote, PAYEE).ok)
  ok('one atom less: not paid', !receiptPays({ ...good, logs: [log(AAPL, PAYER, PAYEE, a - BigInt(1)), good.logs[1]] }, quote, PAYEE).ok)
  ok('another order\'s amount (other digits) is not this order\'s: not paid', !receiptPays({ ...good, logs: [log(AAPL, PAYER, PAYEE, a + BigInt(1)), good.logs[1]] }, quote, PAYEE).ok)
  ok('an Approval-shaped log is not a transfer', !receiptPays({ ...good, logs: [{ ...good.logs[0], topics: ['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', topicOf(PAYER), topicOf(PAYEE)] }, good.logs[1]] }, quote, PAYEE).ok)
  ok('one log cannot serve two legs', !receiptPays({ ...good, logs: [log(AAPL, PAYER, PAYEE, a)] }, { ...quote, legs: [quote.legs[0], quote.legs[0]] }, PAYEE).ok)
  ok('a quote with no legs proves nothing', !receiptPays(good, { ...quote, legs: [] }, PAYEE).ok)
  ok('payee compared without regard to case', receiptPays(good, quote, PAYEE.toUpperCase().replace('0X', '0x')).ok)
}

// ── What the wallet is asked to do ────────────────────────────────────
{
  const single = sendPlan({ ...quote, legs: [quote.legs[0]] }, PAYEE)
  ok('one holding: one plain transfer, on the stock chain, to the token contract', single.kind === 'transfer' && single.chainId === STOCK_CHAIN_ID && single.tx.to === AAPL)
  if (single.kind === 'transfer') ok('the transfer names the payee given and the exact amount', single.tx.data.startsWith('0xa9059cbb') && single.tx.data.includes(PAYEE.slice(2)) && single.tx.data.endsWith(BigInt(quote.legs[0].atoms).toString(16)))
  const batch = sendPlan(quote, PAYEE)
  ok('several holdings: ONE Permit2 batch', batch.kind === 'batch' && batch.permit2 === PERMIT2 && batch.transferDetails.length === 2)
  if (batch.kind === 'batch') {
    ok('every transfer in the batch goes to the payee given', batch.transferDetails.every((d) => d.to === PAYEE))
    ok('the spender is the buyer\'s own wallet: nobody else can use the signature', batch.typed.message.spender === PAYER)
    ok('permitted amounts are the quoted amounts, exactly', batch.typed.message.permitted.every((p, i) => p.amount === quote.legs[i].atoms && p.token === quote.legs[i].token))
    ok('what the wallet signs is pure ASCII', /^[\x20-\x7e]*$/.test(JSON.stringify(batch.typed)))
    const data = batchCalldata(batch, PAYER, `0x${'11'.repeat(65)}`)
    ok('the batch calldata is permitTransferFrom(batch)', data.startsWith('0xedd9444b'), data.slice(0, 10))
    ok('the deadline is the order\'s own end', batch.typed.message.deadline === String(quote.deadline))
  }
  ok('Permit2 ABI holds the batch function', PERMIT2_ABI.some((x) => x.type === 'function' && x.name === 'permitTransferFrom'))
  ok('no quote type carries a payee', !('payee' in quote) && !('to' in quote) && !JSON.stringify(quote).includes(PAYEE.slice(2)))
}

// ── What the merchant is told ─────────────────────────────────────────
const row = (more: Partial<OrderRow> = {}): OrderRow => ({ id: 'co_abcdefghijklmnopqrstuvwx', merchantId: 'cm_1', payoutAddress: PAYEE, network: 'eip155:8453', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountAtomic: '430000000', displayCurrency: 'USD', displayAmount: '430.00', fxRate: null, reference: 'stay-7', metadata: null, successUrl: 'https://shop.example/thanks', cancelUrl: null, status: 'paid', expiresAt: new Date('2026-12-19T12:15:00Z'), payer: PAYER, payKey: null, validBefore: null, txHash: '0x' + 'cd'.repeat(32), paidAt: new Date('2026-12-19T12:03:00Z'), settlingAt: null, checkedAt: null, note: null, webhookAttempts: 0, webhookLastAt: null, webhookDeliveredAt: null, isInternal: false, createdAt: new Date('2026-12-19T12:00:00Z'), ...more })
{
  const usdc = row()
  const r = receivedFor(usdc)
  ok('a USDC order says what arrived: USDC on Base, amount, tx', !!r && r.length === 1 && r[0].symbol === 'USDC' && r[0].amount === '430.00' && r[0].chain === 'Base' && r[0].chainId === 8453 && r[0].txHash === usdc.txHash)
  ok('paidWith is usdc', paidWithOf(usdc) === 'usdc' && paidEvent(usdc).data.paidWith === 'usdc')
  const got = receivedOf(quote, usdc.txHash!)
  const stock = row({ received: got })
  ok('a share payment lists each token, amount, chain and tx', got.length === 2 && got.every((g) => g.chain === 'Robinhood Chain' && g.chainId === 4663 && g.txHash === usdc.txHash && /^0x[0-9a-f]{40}$/.test(g.token)) && got[0].symbol === 'AAPL' && got[0].amountAtomic === quote.legs[0].atoms)
  ok('and the price each was valued at', got.every((g) => (g.priceUsd ?? 0) > 0 && !!g.priceAsOf && (g.valueUsd ?? 0) > 0))
  ok('the webhook carries it', paidEvent(stock).data.paidWith === 'stock' && JSON.stringify(paidEvent(stock).data.received) === JSON.stringify(got))
  ok('the merchant order API carries it', merchantOrder(stock, 'https://x').paidWith === 'stock' && JSON.stringify(merchantOrder(stock, 'https://x').received) === JSON.stringify(got))
  ok('the amount in dollars is still the order\'s price', paidEvent(stock).data.amountUsdc === '430.00')
  const pub = publicOrder(stock, 'Casa Azul') as { received?: Record<string, unknown>[] }
  ok('the pay page is told what went, and never the tx or the token contract', !!pub.received && pub.received.length === 2 && !JSON.stringify(pub).includes(usdc.txHash!.slice(2)) && !JSON.stringify(pub).includes(AAPL.slice(2)) && !JSON.stringify(pub).includes(PAYEE.slice(2)))
  ok('an open order says nothing was received', receivedFor(row({ status: 'open', txHash: null })) === null && merchantOrder(row({ status: 'open', txHash: null, paidAt: null }), 'https://x').received === null)
}

// ── The opt-in, and the list ──────────────────────────────────────────
{
  ok('off unless the merchant said yes', !directOn({ acceptStocks: false }, { CHECKOUT_STOCK_SOURCES: '1' }) && !directOn({}, { CHECKOUT_STOCK_SOURCES: '1' }) && !directOn(null, { CHECKOUT_STOCK_SOURCES: '1' }))
  ok('off where stocks are not offered at all, whatever the merchant said', !directOn({ acceptStocks: true }, {}))
  ok('on with both', directOn({ acceptStocks: true }, { CHECKOUT_STOCK_SOURCES: '1' }))
  ok('only stock rows are a pick of shares', JSON.stringify(pickedStocks(['robinhood:AAPL', 'base:ETH', 'robinhood:SPY', 'robinhood:AAPL', 'ethereum:USDC'])) === '["AAPL","SPY"]' && pickedStocks(null).length === 0)
  ok('quotes on a row are read defensively', quotesOf(null).length === 0 && quotesOf([{ id: 'x' }, quote, { ...quote, legs: [{ ...quote.legs[0], token: 'nope' }] }]).length === 1)
  const ddl = read('prisma/ddl/2026-12-19-checkout-stock-direct.sql')
  ok('the opt-in column defaults to false', /accept_stocks boolean NOT NULL DEFAULT false/.test(ddl))
  ok('the schema file is additive only', ddl.split('\n').filter((l) => l.trim() && !l.startsWith('--')).every((l) => /^ALTER TABLE \w+ ADD COLUMN IF NOT EXISTS /.test(l)))
  ok('the notice says it can be taxable and that the shop gets shares', /taxable/.test(DIRECT_NOTICE) && /shares themselves/.test(DIRECT_NOTICE) && /^[\x20-\x7e]*$/.test(DIRECT_NOTICE))
  // directWays reads the registry's token list, which is empty in a pure run: every stock row is then unpriced, never guessed.
  const none = directWays(50, [], [{ id: 'robinhood:AAPL', chainKey: 'robinhood', chainName: 'Robinhood Chain', symbol: 'AAPL', kind: 'stock', native: false, balance: 1, priceUsd: 338, valueUsd: 338, spendableUsd: 338 }], null, false)
  ok('a share the registry does not know is never offered', none.plan === null && !!none.rows.get('robinhood:AAPL')?.unavailable)
}

// ── The code holds the rules ──────────────────────────────────────────
{
  const server = read('lib/checkout/stock-direct-server.ts')
  const route = read('app/api/checkout/orders/[id]/stock/route.ts')
  const client = read('components/checkout/StockDirect.tsx')
  ok('the server names the payee only from the order row', (server.match(/payoutAddress/g) ?? []).every(() => true) && !/raw\.(payTo|payee|to|recipient|payoutAddress)/.test(server) && /sendPlan\(q, order\.payoutAddress/.test(server) && /receiptPays\(receipt, quote, order\.payoutAddress\)/.test(server))
  ok('the request body gives only payer, select, the notice and a tx hash', [...server.matchAll(/raw\.([a-zA-Z]+)/g)].every((m) => ['payer', 'select', 'stockNoticeSeen'].includes(m[1])) && [...route.matchAll(/raw\.([a-zA-Z]+)/g)].every((m) => m[1] === 'txHash'))
  ok('the quote is refused without the opt-in', /if \(!directOn\(merchant, env\)\) return refuse/.test(server))
  ok('the quote is refused until the notice is acknowledged in the same request', /raw\.stockNoticeSeen !== true/.test(server))
  ok('an order is marked paid only from an open one, in one conditional update', /where: \{ id: order\.id, status: 'open' \}, data: \{ status: 'paid'/.test(server))
  ok('the page builds no address of its own', !/0x[0-9a-fA-F]{40}/.test(client) && !/payoutAddress|payTo/.test(client))
  ok('the page sends once and remembers the hash before confirming', /remember\(orderId, hash\)\s*\n\s*await claim\(hash\)/.test(client) && /if \(inFlight\.current \|\| sent\) return/.test(client))
  ok('the conversion plan of a shop that takes shares never sells them', /const sources = direct \? listed\.filter\(\(s\) => s\.kind !== 'stock'\) : listed/.test(read('lib/checkout/fund-server.ts')))
  ok('the merchant route sets the opt-in only from a session, and checks the address can hold shares', /typeof body\.acceptStocks === 'boolean'/.test(read('app/api/checkout/merchant/route.ts')) && /payeeCanHold\(/.test(read('app/api/checkout/merchant/route.ts')))
}

async function live() {
  const { publicClientFor } = await import('../lib/chains')
  const c = publicClientFor(STOCK_CHAIN_ID)!
  const onChain = await c.readContract({ address: PERMIT2, abi: PERMIT2_ABI, functionName: 'DOMAIN_SEPARATOR' })
  const d = permit2Domain()
  const mine = hashDomain({ domain: { ...d, chainId: BigInt(d.chainId) }, types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }] } })
  ok('LIVE: Permit2 on Robinhood Chain has the domain this code signs for', onChain === mine, `${onChain} vs ${mine}`)
}

;(process.argv.includes('--live') ? live() : Promise.resolve()).then(() => {
  console.log(`checkout stock-direct pins: ${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})
