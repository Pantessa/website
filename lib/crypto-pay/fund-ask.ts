// lib/crypto-pay/fund-ask.ts — a wallet that cannot pay in the token asked for, and the one swap that fixes it (2026-12-17).
//
// The pay door takes USDC on Base (and USDT on Arbitrum). A wallet that holds $18 of ETH on Ethereum and no USDC on
// Base was told "this wallet does not hold $10 of USDC on Base" and left there. Pantessa is a place that swaps: so the
// page now reads what the wallet does hold and writes the ONE sentence that turns enough of it into the token the
// payment needs, and the chat builds that swap for the wallet to sign.
//
// Pure and client-safe: it is handed the wallet's holdings (GET /api/wallet, lib/wallet-view) and returns words. The
// sentence is sized in the token it sells, because that is the only form every swap grammar reads (a cross-chain swap
// takes no dollar amount on a token that is not a stable, and no exact-output: lib/cross-chain-swap).
import { PAY_TOKENS, type PaySymbol } from './spec'

/** One priced holding on one chain, as GET /api/wallet returns it. */
export interface FundHolding {
  symbol: string
  /** The token's contract. Absent or empty on the chain's gas token. */
  address?: string
  /** Whole units, as a decimal string or a number. */
  balance: string | number
  priceUsd: number | null
  valueUsd: number | null
  native?: boolean
}
export interface FundChain {
  key: string
  name: string
  /** Native gas held, in dollars. Null when unknown. */
  nativeUsd: number | null
  holdings: FundHolding[]
}

/** Where the payment is made: the token and the chain's registry key and name. */
export interface FundTarget {
  symbol: PaySymbol
  /** The pay token's own contract (lib/crypto-pay/spec PAY_TOKENS): a token that only wears its name is not it. */
  address: string
  chainKey: string
  chainName: string
}

export interface FundPlan {
  /** Dollars of the pay token the wallet already holds on the pay chain. */
  heldUsd: number
  /** Dollars still missing. Zero or less means the wallet can pay now. */
  shortUsd: number
  /** The swap that covers it, or null when nothing the wallet holds can. */
  swap: null | {
    /** The sentence the chat runs. */
    ask: string
    /** The amount sold, in the sold token's units, as written in the sentence. */
    amount: string
    symbol: string
    chainName: string
    /** What that amount is worth, in dollars, at the price the wallet page read. */
    usd: number
    /** The same chain as the payment: a plain swap. Otherwise it crosses chains. */
    sameChain: boolean
  }
}

/** The chains a funding swap may start from: the ones every swap route here serves at small sizes. */
export const FUND_CHAINS: readonly string[] = ['base', 'arbitrum', 'optimism', 'ethereum']
/** The tokens a funding swap may sell: gas and the two dollar tokens. Anything else is the holder's own call to sell. */
const FUND_SYMBOLS = new Set(['ETH', 'USDC', 'USDT'])
const STABLES = new Set(['USDC', 'USDT'])

/** Room over the shortfall for the swap's fee and slippage: 3% and never less than 25 cents. */
export const FUND_PAD = { pct: 0.03, minUsd: 0.25 } as const
/** Gas kept back in dollars when the token sold IS the gas token: mainnet costs dollars, the rollups cents. */
export const GAS_RESERVE_USD: Record<string, number> = { ethereum: 4, base: 0.3, arbitrum: 0.3, optimism: 0.3 }

const num = (v: string | number): number => {
  const x = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(x) && x > 0 ? x : 0
}

/** Round UP to `dp` places and write it plainly ("0.0074", "10.55"): a swap that comes up a cent short pays for nothing. */
export function ceilUnits(units: number, dp: number): string {
  const f = 10 ** dp
  const up = Math.ceil(units * f - 1e-9) / f
  const s = up.toFixed(dp)
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s
}

/** The sentence, in the one form each grammar reads. */
export function fundSentence(amount: string, symbol: string, origin: { key: string; name: string }, target: FundTarget): string {
  return origin.key === target.chainKey ? `Swap ${amount} ${symbol} to ${target.symbol} on ${target.chainName}` : `Swap ${amount} ${symbol} on ${origin.name} to ${target.symbol} on ${target.chainName}`
}

/**
 * What a wallet holds toward a price, and the swap that covers the rest. The source is picked in this order: the pay
 * chain itself (one plain swap, cents of gas), then a dollar token on another chain, then ETH on another chain; the
 * richest holding first within each. A token is only sold where the wallet also holds gas to send it.
 */
export function fundPlan(priceUsd: number, target: FundTarget, chains: readonly FundChain[]): FundPlan {
  const home = chains.find((c) => c.key === target.chainKey)
  const isPayToken = (h: FundHolding) => !h.native && (h.address ?? '').toLowerCase() === target.address.toLowerCase()
  const heldUsd = num(home?.holdings.find(isPayToken)?.balance ?? 0)
  const shortUsd = Math.max(0, Math.round((priceUsd - heldUsd) * 100) / 100)
  if (shortUsd <= 0) return { heldUsd, shortUsd: 0, swap: null }
  const wantUsd = shortUsd + Math.max(FUND_PAD.minUsd, shortUsd * FUND_PAD.pct)

  type Candidate = { rank: number; valueUsd: number; chain: FundChain; h: FundHolding; price: number }
  const found: Candidate[] = []
  for (const chain of chains) {
    if (!FUND_CHAINS.includes(chain.key)) continue
    const reserve = GAS_RESERVE_USD[chain.key] ?? 4
    const sameChain = chain.key === target.chainKey
    for (const h of chain.holdings) {
      const symbol = h.symbol.toUpperCase()
      if (!FUND_SYMBOLS.has(symbol)) continue
      // The token being paid in, on the chain it is paid on, is what is short: it is not a source.
      if (sameChain && (symbol === target.symbol || isPayToken(h))) continue
      // "ETH" that is not the chain's gas token is some other contract wearing the name.
      if (symbol === 'ETH' && !h.native) continue
      if (symbol !== 'ETH' && h.native) continue
      const price = h.priceUsd ?? 0
      const valueUsd = h.valueUsd ?? num(h.balance) * price
      if (!(price > 0) || !(valueUsd > 0)) continue
      // Selling gas keeps gas back; selling a token needs gas beside it.
      const spendable = h.native ? valueUsd - reserve : valueUsd
      if (spendable < wantUsd) continue
      if (!h.native && (chain.nativeUsd ?? 0) < reserve) continue
      const rank = sameChain ? 0 : STABLES.has(symbol) ? 1 : 2
      found.push({ rank, valueUsd, chain, h, price })
    }
  }
  found.sort((a, b) => a.rank - b.rank || b.valueUsd - a.valueUsd)
  const best = found[0]
  if (!best) return { heldUsd, shortUsd, swap: null }
  const symbol = best.h.symbol.toUpperCase()
  const amount = ceilUnits(wantUsd / best.price, STABLES.has(symbol) ? 2 : 5)
  return {
    heldUsd,
    shortUsd,
    swap: {
      ask: fundSentence(amount, symbol, best.chain, target),
      amount,
      symbol,
      chainName: best.chain.name,
      usd: Math.round(Number(amount) * best.price * 100) / 100,
      sameChain: best.chain.key === target.chainKey,
    },
  }
}

/** The pay chain's registry key for a chain name the door prints. Base Sepolia and anything unknown: no funding swap. */
export function fundTargetFor(symbol: PaySymbol, chainName: string): FundTarget | null {
  const chainKey = symbol === 'USDC' && chainName === 'Base' ? 'base' : symbol === 'USDT' && chainName === 'Arbitrum' ? 'arbitrum' : null
  const token = PAY_TOKENS.find((t) => t.symbol === symbol && t.chainName === chainName)
  return chainKey && token ? { symbol, address: token.address, chainKey, chainName } : null
}
