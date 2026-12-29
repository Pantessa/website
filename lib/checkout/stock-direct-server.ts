// lib/checkout/stock-direct-server.ts — the server's side of paying an order with the shares themselves (2026-12-19).
// The rules are in ./stock-direct. What this file adds is the READING: the wallet's balances and the chain's head from
// Robinhood Chain, each share's price from its tape (lib/stock-tape), and the paying transaction's receipt.
//
// THE PAYEE is `order.payoutAddress` in every line here. It is never read from a request, a quote or a merchant row.
// Nothing here sends a transaction or holds a key: the buyer's wallet sends, and this reads what the chain shows.
import crypto from 'node:crypto'
import { erc20Abi, parseAbiItem, parseEther, parseUnits } from 'viem'
import prisma from '@/lib/db'
import { publicClientFor } from '@/lib/chains'
import { fakePayOn } from '@/lib/crypto-pay/spec'
import { stockTapeFor } from '@/lib/stock-tape'
import { isRobinhoodStockSymbol } from '@/lib/stock-list'
import { robinhoodStockTokens } from '@/lib/wallet-view'
import { ensureTokenList } from '@/lib/token-list'
import { checkoutServer } from './door'
import { fakeHoldings } from './fund-server'
import { STOCK_CHAIN_KEY, sourceId, type FundChain, type PaySource } from './funding'
import { statusOf, stockSourcesOn, successRedirect, type OrderRow } from './spec'
import { DIRECT_GAS_FLOOR_ETH, DIRECT_GAS_FLOOR_USD, DIRECT_NOTICE, MIN_DIRECT_USD, sharesText, spendableUsd, LATE_SCAN_MS, MAX_DIRECT_LEGS, MAX_QUOTES, STOCK_CHAIN_ID, STOCK_CHAIN_LABEL, composeLegs, quotesOf, receiptPays, receivedOf, sendPlan, type DirectHolding, type DirectQuote } from './stock-direct'

type Env = Record<string, string | undefined>
export interface DirectAnswer {
  http: number
  body: Record<string, unknown>
  /** The order was just marked paid: the caller sends the webhook. */
  paid?: boolean
}
const refuse = (http: number, status: string, reason: string, more: Record<string, unknown> = {}): DirectAnswer => ({ http, body: { status, reason, ...more } })

const NOTHING_SENT = 'Nothing was sent. You can still pay with USDC on Base.'

/** Shares are taken as they are only where stocks are offered at all (CHECKOUT_STOCK_SOURCES=1) AND the merchant said yes. */
export const directOn = (merchant: { acceptStocks?: boolean | null } | null, env: Env = process.env): boolean => stockSourcesOn(env) && merchant?.acceptStocks === true

const held = new Map<string, { at: number; ok: boolean }>()
/**
 * Can this address hold tokens on Robinhood Chain? A plain wallet can: the same key signs on every chain. A contract
 * wallet on Base (a Safe, a smart wallet) is a DIFFERENT thing at the same address elsewhere, or nothing at all, and
 * shares sent there could be out of the merchant's reach. So: code on Base and none on Robinhood Chain is a no, and
 * a read that failed is a no.
 */
export async function payeeCanHold(address: string, env: Env = process.env): Promise<boolean> {
  const key = address.toLowerCase()
  const seen = held.get(key)
  if (seen && Date.now() - seen.at < 10 * 60_000) return seen.ok
  if (fakePayOn(env)) return true
  const base = publicClientFor(8453)
  const stock = publicClientFor(STOCK_CHAIN_ID)
  if (!base || !stock) return false
  try {
    const [onBase, onStock] = await Promise.all([base.getCode({ address: key as `0x${string}` }), stock.getCode({ address: key as `0x${string}` })])
    const has = (c: string | undefined) => !!c && c !== '0x'
    const ok = !has(onBase) || has(onStock)
    held.set(key, { at: Date.now(), ok })
    return ok
  } catch {
    return false
  }
}

/** The registry's stock tokens by symbol: contract and decimals. A token that only wears a name is not in it. */
function registry(): Map<string, { address: `0x${string}`; decimals: number }> {
  return new Map(robinhoodStockTokens().filter((t) => isRobinhoodStockSymbol(t.symbol)).map((t) => [t.symbol.toUpperCase(), { address: t.address.toLowerCase() as `0x${string}`, decimals: t.decimals }]))
}

const STOCK_ID = /^robinhood:([A-Z0-9.]{1,12})$/
/** The stock symbols picked, from the page's row ids. Anything else in the pick is not a share and is ignored. */
export function pickedStocks(select: readonly string[] | null): string[] {
  return [...new Set((select ?? []).map((id) => STOCK_ID.exec(id)?.[1]).filter((s): s is string => !!s))]
}

/** What the list of ways to pay says about shares when the shop takes them as they are. */
export interface DirectWays {
  /** Each stock row, restated: it SENDS shares, so the swap's rules (a pad, a bigger gas reserve) do not apply. */
  rows: Map<string, { spendableUsd: number; unavailable?: string; alone: boolean }>
  /** The stock rows picked (the page's pick, or the server's when nothing else in the wallet covers the order). */
  selected: string[]
  /** The plan for that pick, or null when no shares are picked. A preview: the exact amounts are priced at the press. */
  plan: Record<string, unknown> | null
  /** What every usable share row is worth together. */
  mostUsd: number
  coverable: boolean
}

/**
 * The share rows and the send plan, from holdings that were already read for the list. Pure but for the registry:
 * it reads no chain and writes nothing. The amounts are a PREVIEW at the list's prices; `quoteDirect` prices the real ones.
 */
export function directWays(amountUsd: number, chains: readonly FundChain[], sources: readonly PaySource[], select: readonly string[] | null, othersCover: boolean): DirectWays {
  const reg = registry()
  const gasUsd = chains.find((c) => c.key === STOCK_CHAIN_KEY)?.nativeUsd ?? 0
  const rows: DirectWays['rows'] = new Map()
  const usable: { s: PaySource; h: DirectHolding; usd: number }[] = []
  for (const s of sources) {
    if (s.kind !== 'stock') continue
    const t = reg.get(s.symbol)
    const h: DirectHolding | null = t && s.priceUsd > 0 ? { symbol: s.symbol, token: t.address, decimals: t.decimals, balance: parseUnits(s.balance.toFixed(8), t.decimals), priceUsd: s.priceUsd, priceAsOf: 0, feed: '' } : null
    const usd = h ? Math.floor(spendableUsd(h) * 100) / 100 : 0
    const unavailable = !h ? 'Its price could not be read just now.' : gasUsd < DIRECT_GAS_FLOOR_USD ? `Needs a little ETH on ${s.chainName} to pay for gas.` : usd < MIN_DIRECT_USD ? 'Too little to send.' : undefined
    rows.set(s.id, { spendableUsd: usd, alone: !unavailable && usd >= amountUsd, ...(unavailable ? { unavailable } : {}) })
    if (h && !unavailable) usable.push({ s, h, usd })
  }
  usable.sort((a, b) => b.usd - a.usd)
  const mostUsd = Math.round(usable.slice(0, MAX_DIRECT_LEGS).reduce((n, u) => n + u.usd, 0) * 100) / 100
  const coverable = mostUsd >= amountUsd
  const asked = new Set(pickedStocks(select).map((sym) => sourceId(STOCK_CHAIN_KEY, sym)))
  let chosen = usable.filter((u) => asked.has(u.s.id))
  // Nothing picked yet and nothing else in the wallet covers it: the shares that do are picked for the buyer, the
  // fewest that cover (one holding when one is enough).
  if (select === null && !othersCover && coverable) {
    const alone = [...usable].reverse().find((u) => u.usd >= amountUsd)
    chosen = alone ? [alone] : usable.slice(0, MAX_DIRECT_LEGS)
  }
  if (chosen.length === 0) return { rows, selected: [], plan: null, mostUsd, coverable }
  const made = composeLegs(amountUsd, chosen.slice(0, MAX_DIRECT_LEGS).map((u) => u.h), () => BigInt(0))
  const selected = chosen.map((u) => u.s.id)
  if (!made.ok || chosen.length > MAX_DIRECT_LEGS) {
    const covered = Math.round((made.ok ? made.coveredUsd : made.coveredUsd) * 100) / 100
    return { rows, selected, plan: { kind: 'short', send: true, heldUsd: 0, shortUsd: amountUsd, targetUsd: amountUsd, coveredUsd: covered, missingUsd: Math.max(0, Math.round((amountUsd - covered) * 100) / 100) }, mostUsd, coverable }
  }
  const legs = made.legs.map((l) => ({ sourceId: sourceId(STOCK_CHAIN_KEY, l.symbol), kind: 'stock', symbol: l.symbol, chain: STOCK_CHAIN_LABEL, amount: sharesText(l.atoms, l.decimals), usd: Math.round(l.usd * 100) / 100 }))
  // One holding: one transfer. Several: an approval each, one signature, one transaction that moves them all or none.
  return { rows, selected: legs.map((l) => l.sourceId), plan: { kind: 'send', heldUsd: 0, coveredUsd: Math.round(made.coveredUsd * 100) / 100, signatures: legs.length === 1 ? 1 : legs.length + 2, minutes: legs.length === 1 ? 1 : 2, legs }, mostUsd, coverable }
}

interface Read {
  holdings: DirectHolding[]
  gasOk: boolean
  head: bigint
}

/** What the wallet holds of the picked shares, the price of each, and the chain's head. Null when any of it could not be read. */
async function readPicked(payer: `0x${string}`, symbols: readonly string[], env: Env): Promise<Read | { unread: string }> {
  await ensureTokenList(STOCK_CHAIN_ID).catch(() => null)
  const reg = registry()
  const tokens = symbols.map((s) => ({ symbol: s, t: reg.get(s) }))
  const missing = tokens.find((x) => !x.t)
  if (missing) return { unread: `${missing.symbol} is not a stock this checkout takes.` }
  const now = Date.now()
  const fake = fakeHoldings(payer, env)
  if (fake) {
    // The drive's double: balances and prices from the file on this machine. No chain is read and nothing can be claimed.
    const chain = fake.find((c) => c.key === STOCK_CHAIN_KEY)
    const holdings = tokens.map(({ symbol, t }) => {
      const h = chain?.holdings.find((x) => x.symbol.toUpperCase() === symbol && (x.address ?? '').toLowerCase() === t!.address)
      return { symbol, token: t!.address, decimals: t!.decimals, balance: parseUnits(String(Number(h?.balance ?? 0).toFixed(8)), t!.decimals), priceUsd: h?.priceUsd ?? 0, priceAsOf: now, feed: 'the test double' }
    })
    return { holdings, gasOk: (chain?.nativeUsd ?? 0) > 0, head: BigInt(0) }
  }
  const client = publicClientFor(STOCK_CHAIN_ID)
  if (!client) return { unread: `${STOCK_CHAIN_LABEL} could not be read just now.` }
  try {
    const [head, gas, balances, tapes] = await Promise.all([
      client.getBlockNumber(),
      client.getBalance({ address: payer }),
      Promise.all(tokens.map(({ t }) => client.readContract({ address: t!.address, abi: erc20Abi, functionName: 'balanceOf', args: [payer] }))),
      Promise.all(tokens.map(({ symbol }) => stockTapeFor(symbol, now))),
    ])
    const unpriced = tokens.find((_, i) => !tapes[i] || !(tapes[i]!.usd > 0))
    if (unpriced) return { unread: `The price of ${unpriced.symbol} could not be read just now.` }
    const holdings = tokens.map(({ symbol, t }, i) => ({ symbol, token: t!.address, decimals: t!.decimals, balance: balances[i], priceUsd: tapes[i]!.usd, priceAsOf: tapes[i]!.asOf, feed: tapes[i]!.feed }))
    return { holdings, gasOk: gas >= parseEther(String(DIRECT_GAS_FLOOR_ETH)), head }
  } catch {
    return { unread: `${STOCK_CHAIN_LABEL} could not be read just now.` }
  }
}

const dustFor = (_i: number, unit: bigint): bigint => (unit <= BigInt(1) ? BigInt(0) : BigInt(crypto.randomInt(0, Number(unit > BigInt(2 ** 47) ? BigInt(2 ** 47) : unit))))

/**
 * Price an order in the shares picked, for one wallet, and write the amounts on the order's row.
 * `raw` is the request's body: only `payer`, `select` and `stockNoticeSeen` are read from it.
 */
export async function quoteDirect(order: OrderRow, merchant: { paused: boolean; acceptStocks?: boolean | null } | null, raw: Record<string, unknown>, env: Env = process.env): Promise<DirectAnswer> {
  const status = statusOf(order)
  if (status !== 'open') return refuse(409, status, status === 'expired' ? 'This order ran out of time. Nothing was sent.' : 'This order is not waiting for a payment.')
  if (!merchant || merchant.paused) return refuse(403, 'refused', 'This store is not taking payments just now. Nothing was sent.')
  if (!directOn(merchant, env)) return refuse(403, 'refused', `This store does not take shares as payment. ${NOTHING_SENT}`)
  const server = await checkoutServer()
  if (!server.open || server.network !== order.network) return refuse(503, 'refused', 'This order cannot be paid on this server just now. Nothing was sent.')
  const payer = typeof raw.payer === 'string' && /^0x[0-9a-fA-F]{40}$/.test(raw.payer) ? (raw.payer.toLowerCase() as `0x${string}`) : null
  if (!payer) return refuse(400, 'refused', 'Connect a wallet first.')
  const symbols = pickedStocks(Array.isArray(raw.select) ? raw.select.filter((x): x is string => typeof x === 'string').slice(0, 12) : null)
  if (symbols.length === 0) return refuse(400, 'refused', 'Pick the shares to pay with.')
  if (symbols.length > MAX_DIRECT_LEGS) return refuse(409, 'refused', `At most ${MAX_DIRECT_LEGS} holdings can be combined in one payment. Pick fewer. Nothing was sent.`)
  // Said and acknowledged in this same request: giving up shares is a disposal, whoever receives them.
  if (raw.stockNoticeSeen !== true) return refuse(409, 'notice', DIRECT_NOTICE, { notice: DIRECT_NOTICE })
  if (order.expiresAt.getTime() - Date.now() < 90_000) return refuse(409, 'refused', 'Too little time is left on this order to send shares safely. Go back to the store and start again. Nothing was sent.')
  if (!(await payeeCanHold(order.payoutAddress, env))) return refuse(409, 'refused', `This store cannot receive shares on ${STOCK_CHAIN_LABEL} at its payout address. ${NOTHING_SENT}`)

  const pick = [...symbols].sort().join(',')
  const answerFor = (q: DirectQuote) => ({ http: 200, body: { status: 'quoted', quote: q.id, plan: sendPlan(q, order.payoutAddress as `0x${string}`), notice: DIRECT_NOTICE, expiresAt: order.expiresAt.toISOString() } })
  // The price given for a pick stands for the order's hold: asking again gives the same amounts, never a second price.
  const before = quotesOf(order.stockQuotes)
  const same = before.find((q) => q.payer === payer && q.pick === pick)
  if (same) return answerFor(same)
  if (before.length >= MAX_QUOTES) return refuse(409, 'refused', 'This order has been priced in shares too many times. Go back to the store and start again. Nothing was sent.')

  const read = await readPicked(payer, symbols, env)
  if ('unread' in read) return refuse(503, 'unread', `${read.unread} ${NOTHING_SENT}`)
  if (!read.gasOk) return refuse(409, 'refused', `This wallet needs a little ETH on ${STOCK_CHAIN_LABEL} to send shares (about a cent covers it). ${NOTHING_SENT}`)
  const amountUsd = Number(order.amountAtomic) / 1_000_000
  // The largest holding first: it gives the most, and the last one used gives only what is still missing.
  const holdings = [...read.holdings].sort((a, b) => Number(b.balance) * b.priceUsd - Number(a.balance) * a.priceUsd)
  const made = composeLegs(amountUsd, holdings, dustFor)
  if (!made.ok) return refuse(409, 'short', `What is picked is worth about $${made.coveredUsd.toFixed(2)}, and this order is $${amountUsd.toFixed(2)}. Pick more, or pay with USDC. Nothing was sent.`, { coveredUsd: made.coveredUsd, missingUsd: made.missingUsd })
  const quote: DirectQuote = { id: `sq_${crypto.randomBytes(12).toString('hex')}`, payer, pick, legs: made.legs, quotedAt: new Date().toISOString(), fromBlock: read.head.toString(), nonce: BigInt(`0x${crypto.randomBytes(16).toString('hex')}`).toString(), deadline: Math.floor(order.expiresAt.getTime() / 1000) }
  // One statement: only an open, unexpired order with room takes another quote, and two callers cannot overwrite each other.
  const wrote = await prisma.$executeRaw`
    UPDATE checkout_orders
       SET stock_quotes = COALESCE(stock_quotes, '[]'::jsonb) || ${JSON.stringify([quote])}::jsonb,
           stock_quoted_at = COALESCE(stock_quoted_at, now())
     WHERE id = ${order.id} AND status = 'open' AND expires_at > now()
       AND jsonb_array_length(COALESCE(stock_quotes, '[]'::jsonb)) < ${MAX_QUOTES}`
  if (wrote !== 1) return refuse(409, 'refused', 'This order is no longer waiting for a payment. Nothing was sent.')
  return answerFor(quote)
}

const paidAnswer = (o: Pick<OrderRow, 'id' | 'successUrl'>, paid = false): DirectAnswer => ({ http: 200, body: { status: 'paid', id: o.id, redirect: successRedirect(o.successUrl, o.id) }, paid })

/** Mark the order paid from a receipt that was READ. One conditional update; a transaction already on another order cannot be written twice. */
async function settle(order: OrderRow, quote: DirectQuote, txHash: string, from: string, minedAtSec: number | null): Promise<'paid' | 'taken' | 'gone'> {
  const late = minedAtSec !== null && minedAtSec * 1000 > order.expiresAt.getTime()
  const received = receivedOf(quote, txHash).map((r) => ({ ...r, ...(minedAtSec !== null ? { minedAt: new Date(minedAtSec * 1000).toISOString() } : {}), ...(late ? { late: true } : {}) }))
  try {
    const done = await prisma.checkoutOrder.updateMany({ where: { id: order.id, status: 'open' }, data: { status: 'paid', paidAt: new Date(), txHash, payer: from || quote.payer, received, note: late ? 'the shares arrived after the hold ran out' : null } })
    return done.count === 1 ? 'paid' : 'gone'
  } catch (err) {
    // tx_hash is unique: this transaction already paid another order. Anything else is ours, and is not called that.
    if ((err as { code?: string }).code === 'P2002') return 'taken'
    throw err
  }
}

type StockClient = NonNullable<ReturnType<typeof publicClientFor>>

async function proveAndSettle(order: OrderRow, txHash: `0x${string}`, client: StockClient, waitMs: number): Promise<'paid' | 'taken' | 'gone' | 'pending' | { no: string }> {
  const until = Date.now() + waitMs
  let receipt: Awaited<ReturnType<StockClient['getTransactionReceipt']>> | null = null
  for (;;) {
    receipt = await client.getTransactionReceipt({ hash: txHash }).catch(() => null)
    if (receipt || Date.now() >= until) break
    await new Promise((r) => setTimeout(r, 1500))
  }
  if (!receipt) return 'pending'
  let why = 'this order was never priced in shares'
  for (const quote of quotesOf(order.stockQuotes)) {
    const proof = receiptPays(receipt, quote, order.payoutAddress)
    if (!proof.ok) {
      why = proof.why
      continue
    }
    const block = await client.getBlock({ blockNumber: receipt.blockNumber }).catch(() => null)
    return settle(order, quote, txHash, proof.from, block ? Number(block.timestamp) : null)
  }
  return { no: why }
}

/** The page says which transaction it sent. It is believed only as far as the chain shows it. */
export async function claimDirect(order: OrderRow, rawHash: unknown): Promise<DirectAnswer> {
  if (order.status === 'paid') return paidAnswer(order)
  if (order.status !== 'open') return refuse(409, statusOf(order), 'A payment for this order is already being confirmed. Do not send anything more.')
  const txHash = typeof rawHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(rawHash) ? (rawHash.toLowerCase() as `0x${string}`) : null
  if (!txHash) return refuse(400, 'refused', 'That is not a transaction hash.')
  if (quotesOf(order.stockQuotes).length === 0) return refuse(409, 'refused', 'This order was never priced in shares.')
  const client = publicClientFor(STOCK_CHAIN_ID)
  if (!client) return refuse(503, 'pending', `${STOCK_CHAIN_LABEL} could not be read just now. Do not send again: this page keeps checking.`)
  const out = await proveAndSettle(order, txHash, client, 12_000)
  if (out === 'paid') return paidAnswer(order, true)
  if (out === 'pending') return refuse(202, 'pending', 'The transfer is not in a block yet. Do not send again: this page keeps checking.')
  if (out === 'taken') return refuse(409, 'refused', 'That transaction already paid another order.')
  if (out === 'gone') {
    const again = (await prisma.checkoutOrder.findUnique({ where: { id: order.id } })) as OrderRow | null
    return again?.status === 'paid' ? paidAnswer(again) : refuse(409, again ? statusOf(again) : 'unknown', 'This order is no longer waiting for a payment.')
  }
  return refuse(409, 'refused', `That transaction does not pay this order: ${out.no}. If shares left your wallet, write to hello@pantessa.com with the order id.`)
}

const awaitsShares = (o: Pick<OrderRow, 'status' | 'expiresAt' | 'stockQuotedAt'>, now: number = Date.now()): boolean => o.status === 'open' && !!o.stockQuotedAt && now < o.expiresAt.getTime() + LATE_SCAN_MS

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)')

/**
 * The buyer sent the shares and the page never said so (a closed tab, a dropped connection): look for the transfer
 * ourselves. For each quote, the first leg's exact amount to the order's payee, from the quote's block on; a match is
 * then proved whole like any claim. Throttled and claimed so one caller looks at a time. Returns true when it paid.
 */
export async function reconcileDirect(o: OrderRow): Promise<boolean> {
  if (!awaitsShares(o)) return false
  const now = Date.now()
  if (o.checkedAt && now - o.checkedAt.getTime() < 15_000) return false
  const claim = await prisma.checkoutOrder.updateMany({ where: { id: o.id, status: 'open', checkedAt: o.checkedAt }, data: { checkedAt: new Date() } })
  if (claim.count !== 1) return false
  const client = publicClientFor(STOCK_CHAIN_ID)
  if (!client) return false
  for (const quote of quotesOf(o.stockQuotes)) {
    const first = quote.legs[0]
    if (!first) continue
    const logs = await client.getLogs({ address: first.token as `0x${string}`, event: TRANSFER, args: { to: o.payoutAddress as `0x${string}` }, fromBlock: BigInt(quote.fromBlock) + BigInt(1), toBlock: 'latest' }).catch(() => [])
    for (const log of logs) {
      if (log.args.value !== BigInt(first.atoms) || !log.transactionHash) continue
      if ((await proveAndSettle(o, log.transactionHash, client, 0)) === 'paid') return true
    }
  }
  return false
}
