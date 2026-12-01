// Alchemy multichain reads for the connected-wallet splash: a wallet's token
// portfolio (balances priced to USD) and its recent transactions across
// Ethereum, Base, Arbitrum, and Robinhood Chain in a couple of calls. This is
// what lets the "Uniswap" auto card show a whole-wallet view instead of
// Base-only on-chain reads.
//
// Gated behind ALCHEMY_API_KEY: when the key is unset, `alchemyEnabled()` is
// false and callers fall back to the keyless Base-only path — so nothing here
// is required to keep the splash working, it just makes it multichain.

import type { ActivityRow, HoldingRow } from './splash/types'
import { dynamicTokenByAddress } from '@/lib/token-list'
import type { BasisLeg } from '@/lib/cost-basis'

/** The chains the splash covers, in display order (richest ecosystems first). */
interface NetChain {
  /** Alchemy network slug (the `{network}.g.alchemy.com` subdomain). */
  net: string
  /** Human label shown on tiles. */
  label: string
  /** Native currency symbol. */
  native: string
  /** `https://…/tx/` explorer prefix. */
  explorerTx: string
  chainId: number
  /** Only reached once a live probe says the app has the network enabled —
   *  Alchemy answers "<NET> is not enabled for this app" per app, and the
   *  multichain Data API call is all-or-nothing, so an unenabled member
   *  would blank every OTHER chain's portfolio. The probe is a plain
   *  eth_chainId on `{net}.g.alchemy.com`, cached per process; enabling the
   *  network in the Alchemy dashboard lights it here with no deploy. */
  gated?: true
}

const CHAINS: NetChain[] = [
  { net: 'eth-mainnet', chainId: 1, label: 'Ethereum', native: 'ETH', explorerTx: 'https://etherscan.io/tx/' },
  { net: 'base-mainnet', chainId: 8453, label: 'Base', native: 'ETH', explorerTx: 'https://basescan.org/tx/' },
  { net: 'arb-mainnet', chainId: 42161, label: 'Arbitrum', native: 'ETH', explorerTx: 'https://arbiscan.io/tx/' },
  // Data API support (priced holdings + native tokens) probed live 2026-09-04.
  { net: 'opt-mainnet', chainId: 10, label: 'Optimism', native: 'ETH', explorerTx: 'https://optimistic.etherscan.io/tx/' },
  // Arbitrum Orbit L2 (chain 4663, mainnet 2026-07-01) — Data API + Transfers
  // API support probed live 2026-07-13; tokenized stocks trade here on Uniswap.
  // The Data API INDEXES the stocks but never PRICES them (AAPL came back
  // with tokenPrices: [] on 2026-09-08) — see the curated keep below.
  { net: 'robinhood-mainnet', chainId: 4663, label: 'Robinhood Chain', native: 'ETH', explorerTx: 'https://robinhoodchain.blockscout.com/tx/' },
  // Circle's Arc (chain 5042, mainnet 2026-09-16). Alchemy carries
  // ARC_MAINNET but it was NOT enabled on our app at launch (probed
  // 2026-09-16: "ARC_MAINNET is not enabled for this app") — gated on the
  // live probe until the owner flips it in the dashboard. Gas is USDC there.
  { net: 'arc-mainnet', chainId: 5042, label: 'Arc', native: 'USDC', explorerTx: 'https://explorer.arc.io/tx/', gated: true },
]

const NETWORKS = CHAINS.map((c) => c.net)
const CHAIN_BY_NET = new Map(CHAINS.map((c) => [c.net, c]))

/** Probe result per gated network: enabled / disabled, re-checked hourly.
 *  Anchored on globalThis so every route bundle in the process shares it. */
const GATE_TTL_MS = 60 * 60 * 1000
const gateStore = globalThis as typeof globalThis & { __alchemyGates?: Map<string, { at: number; enabled: boolean }> }

/** True when the app can read this Alchemy network. Ungated networks are
 *  always true; a gated one is probed with eth_chainId and cached. A probe
 *  that fails on the TRANSPORT (not a "not enabled" answer) reads as
 *  disabled for this hour — the chain's direct RPC reads still serve it. */
export async function alchemyNetworkEnabled(net: string): Promise<boolean> {
  const chain = CHAIN_BY_NET.get(net)
  if (!chain) return false
  if (!chain.gated) return true
  const gates = (gateStore.__alchemyGates ??= new Map())
  const hit = gates.get(net)
  if (hit && Date.now() - hit.at < GATE_TTL_MS) return hit.enabled
  let enabled = false
  try {
    const json = (await postJson(`https://${net}.g.alchemy.com/v2/${apiKey()}`, { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }, 6_000)) as { result?: string }
    enabled = typeof json.result === 'string' && parseInt(json.result, 16) === chain.chainId
  } catch {
    enabled = false
  }
  gates.set(net, { at: Date.now(), enabled })
  return enabled
}

/** The chains a multichain read may name right now — every ungated one plus
 *  the gated ones whose probe passed. */
async function enabledChains(): Promise<NetChain[]> {
  const flags = await Promise.all(CHAINS.map((c) => alchemyNetworkEnabled(c.net)))
  return CHAINS.filter((_, i) => flags[i])
}

/** True when a real Alchemy key is configured (else callers use the Base-only
 *  MCP fallback). */
export function alchemyEnabled(): boolean {
  return !!process.env.ALCHEMY_API_KEY
}

function apiKey(): string {
  const k = process.env.ALCHEMY_API_KEY
  if (!k) throw new Error('ALCHEMY_API_KEY not set')
  return k
}

async function postJson(url: string, body: unknown, timeoutMs = 12_000): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`Alchemy ${res.status}`)
  return res.json()
}

// ── Portfolio (balances priced to USD, multichain) ───────────────────────────

/** Pages followed per read (Alchemy's by-address index pages its rows). */
export const PORTFOLIO_MAX_PAGES = 6

interface AlchemyToken {
  address?: string
  network?: string
  tokenAddress?: string | null
  tokenBalance?: string | null
  tokenMetadata?: { symbol?: string | null; decimals?: number | null; name?: string | null } | null
  tokenPrices?: { currency?: string; value?: string }[] | null
}

/** Alchemy returns `tokenBalance` as a decimal string (native) or 0x-hex — both
 *  parse through BigInt. */
function balanceToUnits(raw: string | null | undefined, decimals: number): number {
  if (!raw) return 0
  try {
    const atoms = BigInt(raw)
    if (atoms === BigInt(0)) return 0
    return Number(atoms) / 10 ** decimals
  } catch {
    return 0
  }
}

export interface MultichainPortfolio {
  totalUsd: number
  holdings: HoldingRow[]
  /** How many of the covered chains actually returned holdings. */
  chainsWithHoldings: number
  chainLabels: string[]
}

/**
 * A wallet's token portfolio across all covered chains, priced to USD, in one
 * Alchemy Data API call. Only priced holdings (and native tokens) survive, so
 * unpriced spam airdrops are filtered out. Sorted richest-first.
 */
export async function getMultichainPortfolio(address: string, onlyNet?: string): Promise<MultichainPortfolio> {
  const live = (await enabledChains()).map((c) => c.net)
  const networks = onlyNet && NETWORKS.includes(onlyNet) ? [onlyNet] : live
  const url = `https://api.g.alchemy.com/data/v1/${apiKey()}/assets/tokens/by-address`
  // The index pages: a wallet with more rows than one page used to keep
  // only the first (2026-10-06: USDT, DAI, DEGEN, AERO, WCT and a just-bought
  // UNI on Base all missing from a 40-token wallet while MetaMask listed
  // them). Follow `pageKey` until the index is exhausted, bounded.
  const tokens: AlchemyToken[] = []
  let pageKey: string | undefined
  for (let page = 0; page < PORTFOLIO_MAX_PAGES; page++) {
    const json = (await postJson(url, {
      addresses: [{ address, networks }],
      withMetadata: true,
      withPrices: true,
      includeNativeTokens: true,
      includeErc20Tokens: true,
      ...(pageKey ? { pageKey } : {}),
    })) as { data?: { tokens?: AlchemyToken[]; pageKey?: string | null } }
    if (Array.isArray(json.data?.tokens)) tokens.push(...json.data!.tokens!)
    const next = json.data?.pageKey
    if (typeof next !== 'string' || !next || next === pageKey) break
    pageKey = next
  }
  const seenChains = new Set<string>()
  const holdings: HoldingRow[] = []

  for (const t of tokens) {
    const chain = CHAIN_BY_NET.get(t.network ?? '')
    if (!chain) continue
    const isNative = !t.tokenAddress
    const decimals = typeof t.tokenMetadata?.decimals === 'number' ? t.tokenMetadata.decimals : 18
    const balance = balanceToUnits(t.tokenBalance, decimals)
    if (balance <= 0) continue
    const symbol = (isNative ? chain.native : t.tokenMetadata?.symbol || '') .trim()
    if (!symbol) continue
    const usdStr = (t.tokenPrices ?? []).find((p) => (p.currency ?? 'usd').toLowerCase() === 'usd')?.value
    const priceUsd = usdStr != null && Number.isFinite(Number(usdStr)) ? Number(usdStr) : null
    const valueUsd = priceUsd === null ? null : Math.round(balance * priceUsd * 100) / 100
    // Drop unpriced non-native dust (spam airdrops) — keep native even if
    // unpriced. A token on the chain's CURATED list is never spam: Robinhood
    // Chain's stocks arrive here unpriced, and dropping them hid a just-bought
    // AAPL from the wallet drawer (2026-09-08). The caller prices those rows
    // itself (lib/wallet-view priceUnpricedStockRows); the list is warmed
    // there too — an unwarmed list simply keeps nothing extra.
    const curated = !isNative && !!t.tokenAddress && dynamicTokenByAddress(t.tokenAddress, chain.chainId) !== undefined
    if (!isNative && !curated && (valueUsd === null || valueUsd < 0.01)) continue
    seenChains.add(chain.label)
    holdings.push({
      symbol,
      address: t.tokenAddress || '0x0000000000000000000000000000000000000000',
      balance: String(balance),
      priceUsd,
      valueUsd,
      native: isNative || undefined,
      chain: chain.label,
    })
  }

  holdings.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1))
  const totalUsd = Math.round(holdings.reduce((s, h) => s + (h.valueUsd ?? 0), 0) * 100) / 100
  return {
    totalUsd,
    holdings,
    chainsWithHoldings: seenChains.size,
    chainLabels: CHAINS.filter((c) => seenChains.has(c.label)).map((c) => c.label),
  }
}

// ── Recent transactions (asset transfers, multichain) ────────────────────────

interface AlchemyTransfer {
  hash?: string
  from?: string
  to?: string | null
  value?: number | null
  asset?: string | null
  category?: string
  metadata?: { blockTimestamp?: string }
  blockNum?: string
  rawContract?: { address?: string | null }
}

async function transfersFor(
  net: string,
  address: string,
  direction: 'from' | 'to',
  maxCount = '0xf', // 15 per direction per chain — plenty to merge down from
): Promise<AlchemyTransfer[]> {
  const url = `https://${net}.g.alchemy.com/v2/${apiKey()}`
  const params: Record<string, unknown> = {
    category: ['external', 'erc20'],
    withMetadata: true,
    excludeZeroValue: true,
    order: 'desc',
    maxCount,
  }
  if (direction === 'from') params.fromAddress = address
  else params.toAddress = address
  const json = (await postJson(url, {
    jsonrpc: '2.0',
    id: 1,
    method: 'alchemy_getAssetTransfers',
    params: [params],
  })) as { result?: { transfers?: AlchemyTransfer[] } }
  return Array.isArray(json.result?.transfers) ? json.result!.transfers! : []
}

function tsOf(t: AlchemyTransfer): number {
  const iso = t.metadata?.blockTimestamp
  if (!iso) return 0
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0
}

function shortAddr(a: string | null | undefined): string {
  if (!a) return '—'
  return a.length > 10 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a
}

/**
 * A wallet's most recent transactions across the covered chains — sent and
 * received external/ERC-20 transfers, merged and sorted newest-first. Each
 * chain is fetched independently so one slow/failed chain never blanks the
 * others.
 */
export async function getRecentActivity(address: string, limit = 6, onlyNet?: string): Promise<ActivityRow[]> {
  const lower = address.toLowerCase()
  const scope = onlyNet ? CHAINS.filter((c) => c.net === onlyNet) : await enabledChains()
  const jobs = scope.flatMap((c) => [
    transfersFor(c.net, address, 'from')
      .then((ts) => ts.map((t) => ({ t, chain: c })))
      .catch(() => []),
    transfersFor(c.net, address, 'to')
      .then((ts) => ts.map((t) => ({ t, chain: c })))
      .catch(() => []),
  ])
  const settled = (await Promise.all(jobs)).flat()

  // De-dupe on (hash, chain) — a self-transfer shows up in both directions.
  const byKey = new Map<string, { t: AlchemyTransfer; chain: NetChain }>()
  for (const entry of settled) {
    if (!entry.t.hash) continue
    const key = `${entry.chain.net}:${entry.t.hash}`
    if (!byKey.has(key)) byKey.set(key, entry)
  }

  const rows: ActivityRow[] = [...byKey.values()]
    .map(({ t, chain }) => {
      const from = (t.from ?? '').toLowerCase()
      const to = (t.to ?? '').toLowerCase()
      const direction: ActivityRow['direction'] =
        from === lower && to === lower ? 'self' : from === lower ? 'out' : 'in'
      const amount = typeof t.value === 'number' && Number.isFinite(t.value) ? t.value : null
      return {
        hash: t.hash as string,
        chain: chain.label,
        direction,
        asset: (t.asset || chain.native).trim(),
        amount: amount === null ? '' : trimAmount(amount),
        counterparty: shortAddr(direction === 'out' ? t.to : t.from),
        timestamp: tsOf(t),
        explorerUrl: chain.explorerTx + t.hash,
      }
    })
    .sort((a, b) => b.timestamp - a.timestamp)

  return rows.slice(0, limit)
}

// ── Transfer legs (cost basis fuel) ──────────────────────────────────────────

/** How many pages of 1,000 transfers a cost-basis read walks per direction. */
export const TRANSFER_LEG_PAGES = 3

async function transferLegPages(net: string, address: string, direction: 'from' | 'to'): Promise<{ transfers: AlchemyTransfer[]; complete: boolean }> {
  const url = `https://${net}.g.alchemy.com/v2/${apiKey()}`
  const transfers: AlchemyTransfer[] = []
  let pageKey: string | undefined
  for (let page = 0; page < TRANSFER_LEG_PAGES; page++) {
    const params: Record<string, unknown> = {
      category: ['external', 'erc20'],
      withMetadata: true,
      excludeZeroValue: true,
      order: 'desc',
      maxCount: '0x3e8',
      ...(direction === 'from' ? { fromAddress: address } : { toAddress: address }),
      ...(pageKey ? { pageKey } : {}),
    }
    const json = (await postJson(url, { jsonrpc: '2.0', id: 1, method: 'alchemy_getAssetTransfers', params: [params] })) as {
      result?: { transfers?: AlchemyTransfer[]; pageKey?: string }
      error?: { message?: string }
    }
    if (!json.result) throw new Error(json.error?.message || 'transfers unavailable')
    transfers.push(...(Array.isArray(json.result.transfers) ? json.result.transfers : []))
    pageKey = json.result.pageKey
    if (!pageKey) return { transfers, complete: true }
  }
  return { transfers, complete: false }
}

/**
 * Every external and ERC-20 transfer in and out of a wallet on ONE chain, as
 * cost-basis legs (lib/cost-basis). THROWS when the chain's transfer index
 * does not answer: half a history would price a position wrongly, so the
 * caller shows no cost at all. `complete` is false when the wallet has more
 * history than TRANSFER_LEG_PAGES pages (the oldest transfers are missing).
 */
export async function getTransferLegs(net: string, address: string): Promise<{ legs: BasisLeg[]; complete: boolean }> {
  const [sent, received] = await Promise.all([transferLegPages(net, address, 'from'), transferLegPages(net, address, 'to')])
  const legs: BasisLeg[] = []
  const push = (t: AlchemyTransfer, direction: BasisLeg['direction']) => {
    const ts = tsOf(t)
    if (!t.hash || !ts || typeof t.value !== 'number' || !Number.isFinite(t.value) || t.value <= 0) return
    const contract = t.category === 'external' ? null : (t.rawContract?.address ?? '').toLowerCase()
    if (contract === '') return
    legs.push({ hash: t.hash, ts, direction, contract, amount: t.value })
  }
  for (const t of sent.transfers) push(t, 'out')
  for (const t of received.transfers) push(t, 'in')
  return { legs, complete: sent.complete && received.complete }
}

// ── Treasury inflow (admin Treasury dashboard) ───────────────────────────────

/** Symbols we can price 1:1 to USD without an oracle. */
const STABLE_SYMBOLS = new Set(['USDC', 'USDC.E', 'USDG', 'USDT', 'DAI'])

export interface TreasuryInflow {
  hash: string
  chain: string
  asset: string
  amount: number
  /** 1:1 for stables, spot for ETH/WETH, null when unpriceable. */
  usd: number | null
  /** Full lowercase sender — the fee payer (classified tester/wild upstream). */
  from: string
  timestamp: number
  explorerUrl: string
}

/** Spot ETH price via the Alchemy Prices API — fail-soft null (transfers still
 *  render, just unpriced). */
async function ethSpotUsd(): Promise<number | null> {
  try {
    const res = await fetch(`https://api.g.alchemy.com/prices/v1/${apiKey()}/tokens/by-symbol?symbols=ETH`, {
      signal: AbortSignal.timeout(8_000),
      cache: 'no-store',
    })
    if (!res.ok) return null
    const json = (await res.json()) as { data?: { symbol?: string; prices?: { currency?: string; value?: string }[] }[] }
    const v = json.data?.[0]?.prices?.find((p) => (p.currency ?? 'usd').toLowerCase() === 'usd')?.value
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

/**
 * Every recent transfer INTO an address (the treasury) across the covered
 * chains — the on-chain ground truth for fees collected, since swap fees are
 * per-token transfer steps that never land in a DB row. Each chain fetched
 * independently; a failed chain drops out rather than blanking the rest.
 */
export async function getTreasuryInflows(address: string, limit = 40): Promise<TreasuryInflow[]> {
  const lower = address.toLowerCase()
  const inflowChains = await enabledChains()
  const [ethUsd, ...perChain] = await Promise.all([
    ethSpotUsd(),
    ...inflowChains.map((c) =>
      // 0x64 = 100 newest per chain — at current fee volume that's the whole
      // history; when it isn't, the oldest days just fall off the trend.
      transfersFor(c.net, address, 'to', '0x64')
        .then((ts) => ts.map((t) => ({ t, chain: c })))
        .catch(() => [] as { t: AlchemyTransfer; chain: NetChain }[]),
    ),
  ])

  const byKey = new Map<string, { t: AlchemyTransfer; chain: NetChain }>()
  for (const entry of perChain.flat()) {
    if (!entry.t.hash) continue
    const key = `${entry.chain.net}:${entry.t.hash}:${entry.t.from ?? ''}:${entry.t.asset ?? ''}`
    if (!byKey.has(key)) byKey.set(key, entry)
  }

  return [...byKey.values()]
    .map(({ t, chain }) => {
      const from = (t.from ?? '').toLowerCase()
      const amount = typeof t.value === 'number' && Number.isFinite(t.value) ? t.value : 0
      const asset = (t.asset || chain.native).trim()
      const sym = asset.toUpperCase()
      // 6-decimal precision — real swap fees are often sub-cent (0.20% of a
      // $2 test trade); rounding to cents here would erase them.
      const usd = STABLE_SYMBOLS.has(sym)
        ? Math.round(amount * 1e6) / 1e6
        : (sym === 'ETH' || sym === 'WETH') && ethUsd !== null
          ? Math.round(amount * ethUsd * 1e6) / 1e6
          : null
      return {
        hash: t.hash as string,
        chain: chain.label,
        asset,
        amount,
        usd,
        from,
        timestamp: tsOf(t),
        explorerUrl: chain.explorerTx + t.hash,
      }
    })
    .filter((r) => r.from !== lower) // self-shuffles aren't inflow
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit)
}

// ── Transfer counterparties (protocol-interaction probe fuel) ────────────────

/**
 * The distinct counterparty addresses (lowercase) of a wallet's most recent
 * transfers on one chain — the `to` of what it sent, the `from` of what it
 * received. One call per direction, newest-first, capped at 1000: a "recent
 * history" read, not an archive crawl. Feeds the splash affinity probe
 * ("has this wallet ever touched contract X?" — lib/splash/affinity.ts).
 */
export async function transferCounterparties(
  net: string,
  address: string,
  direction: 'from' | 'to',
): Promise<string[]> {
  const url = `https://${net}.g.alchemy.com/v2/${apiKey()}`
  const params: Record<string, unknown> = {
    category: ['external', 'erc20'],
    withMetadata: false,
    excludeZeroValue: true,
    order: 'desc',
    maxCount: '0x3e8',
  }
  if (direction === 'from') params.fromAddress = address
  else params.toAddress = address
  const json = (await postJson(url, {
    jsonrpc: '2.0',
    id: 1,
    method: 'alchemy_getAssetTransfers',
    params: [params],
  })) as { result?: { transfers?: AlchemyTransfer[] } }
  const transfers = Array.isArray(json.result?.transfers) ? json.result!.transfers! : []
  const side = direction === 'from' ? 'to' : 'from'
  return [...new Set(transfers.map((t) => (t[side] ?? '').toLowerCase()).filter(Boolean))]
}

function trimAmount(n: number): string {
  if (n === 0) return '0'
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 4 })
  return n.toLocaleString('en-US', { maximumFractionDigits: 6 })
}
