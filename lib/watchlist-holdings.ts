// lib/watchlist-holdings.ts — what a wallet HOLDS, as watchlist symbols
// (server-only). The read behind GET /api/watchlists/holdings: the Wallet
// panel's one-wallet-every-chain view (lib/wallet-view, the same cache), cut
// down to the symbols a watchlist can hold. lib/watchlists planHeldAutofill
// decides what to add; this file only says what is held.
//
// A row counts only when we know what it IS:
//   · native gas on an app chain → ETH
//   · a Robinhood Chain row at a curated STOCK address → that stock, and only
//     when the ticker charts as the stock (never as a coin)
//   · any other token must sit at an address the chain registry or the
//     curated lists (tokens.uniswap.org + CoinGecko) name — an airdrop that
//     calls itself "UNI" is not UNI — and chart as a coin or perp (a Base
//     token named "AAPL" is not Apple stock)
// Stables chart flat (chartPairFor refuses them), dust under HELD_MIN_USD is
// not a holding, and an unpriced curated row still counts (a stock bought a
// minute ago that the quoter hasn't priced is real).

import { APP_CHAINS, chainById, publicClientFor } from '@/lib/chains'
import { chartPairFor, isLookOnlyPair } from '@/lib/charts'
import { dynamicTokenByAddress, ensureTokenList } from '@/lib/token-list'
import { STOCK_CHAIN_ID, getWalletViewCached, robinhoodStockTokens, type WalletChainView } from '@/lib/wallet-view'
import { normalizeWatchSymbol, type HeldSymbol } from '@/lib/watchlists'
import type { HoldingRow } from '@/lib/splash/types'

/** Below this (summed across chains) a priced holding is dust, not a position. */
export const HELD_MIN_USD = 1

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/

/** The symbol the chain registry or the curated lists give an address, or null. */
export function curatedSymbolFor(chainId: number, address: string): string | null {
  const chain = chainById(chainId)
  if (!chain || !ADDRESS_RE.test(address)) return null
  const a = address.toLowerCase()
  if (chain.wrappedNative.toLowerCase() === a) return 'WETH'
  for (const [sym, t] of Object.entries(chain.tokens)) if (t.address.toLowerCase() === a) return sym
  return dynamicTokenByAddress(a, chainId)?.symbol ?? null
}

type CuratedLookup = (chainId: number, address: string) => string | null

/** The charted coin or perp a held token's symbol names, or null. Never a
 *  stock (those are matched by address below) and never a look-only index: a
 *  token that merely wears the name "VIX" or "DOW" is not the index, and a
 *  wallet cannot hold one (lib/charts isLookOnlyPair). */
function heldCoinSymbol(symbol: string): string | null {
  const pair = chartPairFor(symbol)
  // …and a pool-charted Robinhood Chain coin is never matched by ticker (look-alike tokens wear it).
  return pair && pair.source !== 'robinhood' && !isLookOnlyPair(pair) ? pair.symbol : null
}

function watchSymbolForRow(chainId: number, h: HoldingRow, curated: CuratedLookup, stocks: ReadonlySet<string>): string | null {
  if (h.native) return heldCoinSymbol(h.symbol || 'ETH')
  const addr = h.address.toLowerCase()
  if (chainId === STOCK_CHAIN_ID && stocks.has(addr)) {
    const sym = normalizeWatchSymbol(curated(chainId, addr) ?? h.symbol)
    return sym && chartPairFor(sym)?.source === 'robinhood' ? sym : null
  }
  const listed = curated(chainId, addr)
  if (!listed) return null
  return heldCoinSymbol(listed)
}

/** Wallet rows → the watchable symbols they hold, richest first (ties keep
 *  wallet order), each with its value and token amount summed across chains
 *  (the rail's position). Pure given the curated lookup and the stock-address
 *  set; the harness passes both. */
export function heldWatchSymbols(
  chains: readonly Pick<WalletChainView, 'id' | 'name' | 'holdings'>[],
  opts: { curatedSymbol?: CuratedLookup; stockAddresses?: ReadonlySet<string>; minUsd?: number } = {},
): HeldSymbol[] {
  const curated = opts.curatedSymbol ?? curatedSymbolFor
  const stocks = opts.stockAddresses ?? new Set(robinhoodStockTokens().map((t) => t.address.toLowerCase()))
  const minUsd = opts.minUsd ?? HELD_MIN_USD
  const acc = new Map<string, { value: number; priced: boolean; amount: number; chains: string[]; chainIds: number[]; order: number }>()
  for (const c of chains) {
    for (const h of c.holdings) {
      const balance = Number(h.balance)
      if (!(balance > 0)) continue
      const symbol = watchSymbolForRow(c.id, h, curated, stocks)
      if (!symbol) continue
      let e = acc.get(symbol)
      if (!e) {
        e = { value: 0, priced: false, amount: 0, chains: [], chainIds: [], order: acc.size }
        acc.set(symbol, e)
      }
      e.amount += balance
      if (h.valueUsd != null && Number.isFinite(h.valueUsd)) {
        e.value += h.valueUsd
        e.priced = true
      }
      if (!e.chainIds.includes(c.id)) {
        e.chainIds.push(c.id)
        e.chains.push(c.name)
      }
    }
  }
  return [...acc.entries()]
    // toPrecision(12) sheds the sum's float dust (0.1 + 0.2); the rail shows 4 digits at most.
    .map(([symbol, e]) => ({ symbol, valueUsd: e.priced ? Math.round(e.value * 100) / 100 : null, amount: Number(e.amount.toPrecision(12)), chains: e.chains, chainIds: e.chainIds, order: e.order }))
    .filter((h) => h.valueUsd === null || h.valueUsd >= minUsd)
    .sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1) || a.order - b.order)
    .map(({ symbol, valueUsd, amount, chains: on, chainIds }) => ({ symbol, valueUsd, amount, chains: on, chainIds }))
}

/** Does the wallet hold nothing? True only when every chain answered and
 *  everything on them together is dust (under HELD_MIN_USD). Never true on a
 *  doubt: a chain that didn't answer is unread, not zero, and a holding nobody
 *  could price (a stock bought a minute ago) is still something. The
 *  watchlist rail offers card funding on it (lib/watchlists railFundPhase).
 *  Pure; the harness composes views by hand. */
export function walletLooksEmpty(
  view: { chains: readonly Pick<WalletChainView, 'holdings' | 'unread'>[]; failedChains: readonly string[] },
  minUsd = HELD_MIN_USD,
): boolean {
  if (view.failedChains.length > 0) return false
  let usd = 0
  for (const c of view.chains) {
    if (c.unread) return false
    for (const h of c.holdings) {
      if (!(Number(h.balance) > 0)) continue
      if (h.valueUsd == null || !Number.isFinite(h.valueUsd)) return false
      usd += h.valueUsd
    }
  }
  return usd < minUsd
}

/** The whole read: the cached wallet view plus warmed curated lists → held
 *  symbols, and whether the wallet holds anything at all. Never throws for
 *  one bad chain (the view fails soft per chain); a chain that didn't answer
 *  simply contributes nothing this visit. `fresh` is the view cache's
 *  bounded bypass (one fresh read per address every 8s). */
export async function readHeldSymbols(
  address: `0x${string}`,
  opts: { fresh?: boolean } = {},
): Promise<{ held: HeldSymbol[]; empty: boolean; failedChains: string[]; cached: boolean }> {
  const both = await Promise.all([
    getWalletViewCached(address, opts),
    isSmartWalletOnBase(address),
    Promise.all(APP_CHAINS.map((c) => ensureTokenList(c.id).catch(() => {}))),
  ])
  const [{ view, cached }, smart] = both
  return { held: markGuardable(heldWatchSymbols(view.chains), smart), empty: walletLooksEmpty(view), failedChains: view.failedChains, cached }
}

/** The chain the Spot Guardian runs on (lib/spot-guard-exec SPOT_GUARD_CHAIN_ID). */
const GUARD_CHAIN_ID = 8453

/** Stamp the holdings a spot stop can actually be armed on: on Base, in a
 *  smart wallet. Pure — the harness passes the wallet kind. */
export function markGuardable(held: HeldSymbol[], smartWallet: boolean): HeldSymbol[] {
  if (!smartWallet) return held
  return held.map((h) => (h.amount > 0 && h.chainIds.includes(GUARD_CHAIN_ID) ? { ...h, guardable: true as const } : h))
}

/** Is the wallet a contract on Base — the arm path's own test (getCode), so
 *  the chip and the arm can't disagree. A wallet's kind changes about never:
 *  a yes is kept for the life of the server, a no for ten minutes (a smart
 *  wallet deploys on first use), and an unreadable answer is a no that is
 *  asked again next time. */
const smartSeen = new Map<string, { smart: boolean; at: number }>()
const NOT_SMART_TTL_MS = 10 * 60_000
async function isSmartWalletOnBase(address: `0x${string}`): Promise<boolean> {
  const key = address.toLowerCase()
  const hit = smartSeen.get(key)
  if (hit && (hit.smart || Date.now() - hit.at < NOT_SMART_TTL_MS)) return hit.smart
  try {
    const code = await publicClientFor(GUARD_CHAIN_ID)?.getCode({ address })
    const smart = !!code && code !== '0x'
    if (smartSeen.size > 5_000) smartSeen.clear()
    smartSeen.set(key, { smart, at: Date.now() })
    return smart
  } catch {
    return false
  }
}
