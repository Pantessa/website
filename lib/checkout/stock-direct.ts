// lib/checkout/stock-direct.ts — a merchant receives Robinhood Chain stock tokens as they are (2026-12-19).
//
// Nate: "the receiver should be able to just receive the stocks directly, no need to convert the stocks to USDC...
// you have $430 worth of AAPL on Robinhood you can use that, or combine Apple, S&P and Google to make it happen."
//
// PURE: no database, no network, no environment. The server side is ./stock-direct-server.
//
// What was measured on Robinhood Chain (4663) on 2026-12-19 (scripts/probe-checkout-stock-direct.ts):
//   - the stock tokens are beacon proxies over one implementation with EIP-2612 `permit` and NO EIP-3009, so the
//     one-signature, no-gas payment USDC has on Base does not exist for them;
//   - a plain `transfer` estimates 59,000 to 79,000 gas, about $0.003 of ETH: a wallet with no ETH there cannot pay;
//   - Uniswap's Permit2 is deployed at its usual address, and its batch `permitTransferFrom` moves several tokens in
//     ONE transaction, so combining holdings is all or nothing with no contract of ours.
//
// THE RULES (every one is a pin in scripts/checkout-stock-direct-pins.ts):
//   1. The payee is the order's own row. No type here carries one: a quote is amounts and token contracts only.
//   2. The amount of each share is the server's, from a price it read. A quote stands for the order's hold.
//   3. One transaction pays the whole order. A single holding is a plain transfer; several are one Permit2 batch.
//      There is no path where one token arrives and another does not.
//   4. An order is paid only by a mined, successful transaction, mined after the quote was made, that holds for EVERY
//      leg a Transfer from the registry's own contract, to the order's payee, of EXACTLY the quoted amount.
//   5. Each quoted amount ends in digits only that quote has (`dust`), so a transfer made for one order can never be
//      claimed for another, even by somebody who watches the chain; and a transaction pays one order (tx_hash unique).
import { encodeFunctionData, erc20Abi, parseAbi } from 'viem'

export const STOCK_CHAIN_ID = 4663
export const STOCK_CHAIN_LABEL = 'Robinhood Chain'
/** Uniswap's Permit2: the same address on every chain it is deployed to. */
export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3' as const
/** Holdings one payment may combine. Each is one more approval for the buyer. */
export const MAX_DIRECT_LEGS = 4
/** Quotes one order may hold: each different pick of holdings is one. */
export const MAX_QUOTES = 6
/** The smallest holding worth listing, in dollars. */
export const MIN_DIRECT_USD = 1
/** ETH a wallet needs on the stock chain to send at all: a transfer costs about 0.000002 (measured 2026-12-19). */
export const DIRECT_GAS_FLOOR_ETH = 0.00003
/** Dollars of ETH on the stock chain below which a share row says it cannot send (the quote reads the real balance). */
export const DIRECT_GAS_FLOOR_USD = 0.05
/** How long after an order's time ran out a transfer made for it is still looked for (it may have been mined in time and never reported). */
export const LATE_SCAN_MS = 30 * 60 * 1000

/** Said before the buyer may send: this is a disposal of the shares, whoever receives them. */
export const DIRECT_NOTICE = 'This sends some of your shares to the store. Giving up shares to pay for something can be a taxable event, like a sale. The store receives the shares themselves, not dollars.'

export interface DirectHolding {
  symbol: string
  /** The registry's contract for the symbol, lower case. */
  token: string
  decimals: number
  /** What the wallet holds, in the token's smallest unit, read on chain. */
  balance: bigint
  priceUsd: number
  /** When that price was printed, in ms. */
  priceAsOf: number
  feed: string
}

export interface DirectLeg {
  symbol: string
  token: string
  decimals: number
  /** EXACTLY what must arrive, in the token's smallest unit. */
  atoms: string
  priceUsd: number
  priceAsOf: number
  feed: string
  /** What these shares are worth at that price, in dollars. */
  usd: number
}

export interface DirectQuote {
  id: string
  payer: string
  /** The picked holdings, sorted: the same pick for the same wallet is the same quote. */
  pick: string
  legs: DirectLeg[]
  quotedAt: string
  /** The chain's head when the quote was made. The paying transaction is in a later block. */
  fromBlock: string
  /** Permit2's nonce and deadline for a combined payment. */
  nonce: string
  deadline: number
}

const pow10 = (n: number) => BigInt(10) ** BigInt(n)
/** A share amount moves in steps of this many atoms; the digits below it are the quote's own. 1e-8 of a share. */
export const dustUnit = (decimals: number): bigint => pow10(Math.max(0, decimals - 8))
const micro = (usd: number) => BigInt(Math.round(usd * 1_000_000))
const ceilDiv = (a: bigint, b: bigint) => (a + b - BigInt(1)) / b
const ceilTo = (a: bigint, unit: bigint) => ceilDiv(a, unit) * unit

/** Dollars a holding can put toward an order: what it holds, less the room its own digits need. */
export function spendableUsd(h: Pick<DirectHolding, 'balance' | 'decimals' | 'priceUsd'>): number {
  const unit = dustUnit(h.decimals)
  const usable = (h.balance / unit) * unit - unit
  if (usable <= BigInt(0) || !(h.priceUsd > 0)) return 0
  return Number((usable * micro(h.priceUsd)) / pow10(h.decimals)) / 1_000_000
}

export type Composed = { ok: true; legs: DirectLeg[]; coveredUsd: number } | { ok: false; coveredUsd: number; missingUsd: number }

/**
 * The share amounts that pay `amountUsd`, taken from the holdings in the order given. Each holding gives what it can;
 * the last one used gives only what is still missing. Every amount is rounded UP, so the legs together are worth at
 * least the order at the prices read. `dust(i)` is that leg's own digits, below the rounding step.
 */
export function composeLegs(amountUsd: number, holdings: readonly DirectHolding[], dust: (i: number, unit: bigint) => bigint): Composed {
  let remaining = micro(amountUsd)
  const total = remaining
  const legs: DirectLeg[] = []
  for (const h of holdings.slice(0, MAX_DIRECT_LEGS)) {
    if (remaining <= BigInt(0)) break
    const price = micro(h.priceUsd)
    if (price <= BigInt(0)) continue
    const unit = dustUnit(h.decimals)
    const scale = pow10(h.decimals)
    const usable = (h.balance / unit) * unit - unit
    if (usable <= BigInt(0)) continue
    const wanted = ceilTo(ceilDiv(remaining * scale, price), unit)
    const base = wanted <= usable ? wanted : usable
    remaining = wanted <= usable ? BigInt(0) : remaining - (usable * price) / scale
    const d = dust(legs.length, unit)
    const atoms = base + (d >= BigInt(0) && d < unit ? d : BigInt(0))
    legs.push({ symbol: h.symbol, token: h.token.toLowerCase(), decimals: h.decimals, atoms: atoms.toString(), priceUsd: h.priceUsd, priceAsOf: h.priceAsOf, feed: h.feed, usd: Number((base * price) / scale) / 1_000_000 })
  }
  const covered = Number(total - (remaining > BigInt(0) ? remaining : BigInt(0))) / 1_000_000
  if (remaining > BigInt(0)) return { ok: false, coveredUsd: covered, missingUsd: Number(remaining) / 1_000_000 }
  return { ok: true, legs, coveredUsd: legs.reduce((n, l) => n + l.usd, 0) }
}

/** A share amount as people read it: six significant digits is plenty for a fraction of a share. */
export function sharesText(atoms: string, decimals: number): string {
  const v = Number(BigInt(atoms)) / Number(pow10(decimals))
  return v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(4) : v.toPrecision(4)
}

// ── The proof ───────────────────────────────────────────────────────────

/** keccak256("Transfer(address,address,uint256)"): the ERC-20 Transfer event. Pinned against viem's own hash. */
export const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

export interface ReceiptLike {
  status: string
  blockNumber: bigint
  logs: readonly { address: string; topics: readonly string[]; data: string }[]
}

const topicAddress = (t: string | undefined) => (t && t.length === 66 ? `0x${t.slice(26)}`.toLowerCase() : '')

/**
 * Does this mined transaction pay this quote to this payee? Rule 4, whole.
 */
export function receiptPays(receipt: ReceiptLike, quote: Pick<DirectQuote, 'legs' | 'fromBlock'>, payee: string, transferTopic: string = ERC20_TRANSFER_TOPIC): { ok: true; from: string } | { ok: false; why: string } {
  if (receipt.status !== 'success') return { ok: false, why: 'the transaction did not succeed' }
  if (!(receipt.blockNumber > BigInt(quote.fromBlock))) return { ok: false, why: 'the transaction was mined before this price was given' }
  if (quote.legs.length === 0) return { ok: false, why: 'the quote has no amounts' }
  const to = payee.toLowerCase()
  const used = new Set<number>()
  let from = ''
  for (const leg of quote.legs) {
    const i = receipt.logs.findIndex(
      (l, n) => !used.has(n) && l.address.toLowerCase() === leg.token && (l.topics[0] ?? '').toLowerCase() === transferTopic.toLowerCase() && l.topics.length === 3 && topicAddress(l.topics[2]) === to && /^0x[0-9a-fA-F]{1,64}$/.test(l.data) && BigInt(l.data) === BigInt(leg.atoms),
    )
    if (i < 0) return { ok: false, why: `no transfer of exactly the quoted ${leg.symbol} to the store is in this transaction` }
    used.add(i)
    from ||= topicAddress(receipt.logs[i].topics[1])
  }
  return { ok: true, from }
}

// ── What the wallet is asked to send ────────────────────────────────────

export const PERMIT2_ABI = parseAbi([
  'struct TokenPermissions { address token; uint256 amount; }',
  'struct PermitBatchTransferFrom { TokenPermissions[] permitted; uint256 nonce; uint256 deadline; }',
  'struct SignatureTransferDetails { address to; uint256 requestedAmount; }',
  'function permitTransferFrom(PermitBatchTransferFrom permit, SignatureTransferDetails[] transferDetails, address owner, bytes signature)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
])

/** Permit2's typed data for a batch. Every string in it is ASCII. The spender is the buyer's own wallet: it signs, and it sends. */
export const PERMIT2_BATCH_TYPES = {
  PermitBatchTransferFrom: [
    { name: 'permitted', type: 'TokenPermissions[]' },
    { name: 'spender', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
  TokenPermissions: [
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint256' },
  ],
} as const
export const permit2Domain = (chainId: number = STOCK_CHAIN_ID) => ({ name: 'Permit2', chainId, verifyingContract: PERMIT2 }) as const

/**
 * What the buyer's wallet does for a quote, given the payee THE SERVER READ FROM THE ORDER'S ROW.
 * One leg: one `transfer`. Several: an approval of Permit2 for each exact amount, one signature, one batch.
 */
export function sendPlan(quote: Pick<DirectQuote, 'legs' | 'payer' | 'nonce' | 'deadline'>, payee: `0x${string}`) {
  const legs = quote.legs.map((l) => ({ symbol: l.symbol, token: l.token as `0x${string}`, atoms: l.atoms, amount: sharesText(l.atoms, l.decimals), usd: Math.round(l.usd * 100) / 100, priceUsd: l.priceUsd, priceAsOf: l.priceAsOf }))
  if (legs.length === 1) {
    return { kind: 'transfer' as const, chainId: STOCK_CHAIN_ID, legs, tx: { to: legs[0].token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [payee, BigInt(legs[0].atoms)] }) } }
  }
  const permitted = legs.map((l) => ({ token: l.token, amount: l.atoms }))
  return {
    kind: 'batch' as const,
    chainId: STOCK_CHAIN_ID,
    legs,
    permit2: PERMIT2,
    typed: { domain: permit2Domain(), types: PERMIT2_BATCH_TYPES, primaryType: 'PermitBatchTransferFrom' as const, message: { permitted, spender: quote.payer as `0x${string}`, nonce: quote.nonce, deadline: String(quote.deadline) } },
    transferDetails: legs.map((l) => ({ to: payee, requestedAmount: l.atoms })),
  }
}

/** The batch's calldata, once the wallet has signed `typed`. */
export function batchCalldata(plan: { typed: { message: { permitted: { token: `0x${string}`; amount: string }[]; nonce: string; deadline: string } }; transferDetails: { to: `0x${string}`; requestedAmount: string }[] }, owner: `0x${string}`, signature: `0x${string}`): `0x${string}` {
  return encodeFunctionData({
    abi: PERMIT2_ABI,
    functionName: 'permitTransferFrom',
    args: [
      { permitted: plan.typed.message.permitted.map((p) => ({ token: p.token, amount: BigInt(p.amount) })), nonce: BigInt(plan.typed.message.nonce), deadline: BigInt(plan.typed.message.deadline) },
      plan.transferDetails.map((d) => ({ to: d.to, requestedAmount: BigInt(d.requestedAmount) })),
      owner,
      signature,
    ],
  })
}

// ── What the merchant is told ───────────────────────────────────────────

/** One thing that arrived. The same shape whether it is USDC on Base or shares on Robinhood Chain. */
export interface Received {
  symbol: string
  /** The token's contract. */
  token: string
  decimals: number
  amountAtomic: string
  amount: string
  chain: string
  chainId: number
  txHash: string
  /** Shares only: the price the server read, when it was printed, and what the shares were worth at it. */
  priceUsd?: number
  priceAsOf?: string
  valueUsd?: number
}

export function receivedOf(quote: Pick<DirectQuote, 'legs'>, txHash: string): Received[] {
  return quote.legs.map((l) => ({ symbol: l.symbol, token: l.token, decimals: l.decimals, amountAtomic: l.atoms, amount: sharesText(l.atoms, l.decimals), chain: STOCK_CHAIN_LABEL, chainId: STOCK_CHAIN_ID, txHash, priceUsd: l.priceUsd, priceAsOf: new Date(l.priceAsOf).toISOString(), valueUsd: Math.round(l.usd * 100) / 100 }))
}

/** The quotes on an order's row, read defensively: a row is data. */
export function quotesOf(raw: unknown): DirectQuote[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((q): q is DirectQuote => !!q && typeof q === 'object' && typeof (q as DirectQuote).id === 'string' && Array.isArray((q as DirectQuote).legs) && (q as DirectQuote).legs.every((l) => l && typeof l.token === 'string' && /^0x[0-9a-f]{40}$/.test(l.token) && typeof l.atoms === 'string' && /^[0-9]{1,78}$/.test(l.atoms)) && typeof (q as DirectQuote).fromBlock === 'string' && /^[0-9]+$/.test((q as DirectQuote).fromBlock))
}
