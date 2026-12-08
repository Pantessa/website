// The wallet's side of the Ways picture: one line per chain the funding scan
// read, for ONE wallet (squad asset-page, lane `ways`, 2026-12-08).
//
// The route table lists only the chains that CAN fund an order and puts the
// rest in sentences. The picture draws every chain the scan looked at, so it
// needs each chain's answer: pays, holds something but not enough, holds
// money that cannot move, holds neither token the scan reads, or did not
// read. PURE: it reads the same scans the rows came from (lib/funding-plan
// scanFundingSources for a coin, lib/lifi-bridge readFundingShortfall for a
// Robinhood Chain stock) and the plan lib/fund-routes already made from them.
// It never scans, never prices and never decides who can pay: a chain "pays"
// only when the plan gave it a row, or the plan's own covered rule holds.
//
// A chain whose read failed is 'unread'. It is never 'nothing'.

import type { FundingScan } from '@/lib/funding-plan'
import type { FundingShortfall } from '@/lib/lifi-bridge'
import { FUNDING_ORIGIN_CHAINS, FUNDING_ORIGIN_WORD } from '@/lib/funding-origins'
import { ROBINHOOD_CHAIN_ID, SPOT_CHAINS, venueChainLabel, type FundRoutesResponse, type RouteQuote } from '@/lib/symbol-venues'

export type WalletChainStatus =
  /** This chain can pay for the order at this size. */
  | 'pays'
  /** It holds money the scan reads, under what the order needs. */
  | 'short'
  /** It holds enough on paper, and the plan made no row from it: the money is
   *  already where the buy runs, or that token has no route from there. */
  | 'idle'
  /** It holds money that cannot move: no ETH there to pay the gas. */
  | 'stuck'
  /** The scan read it and found neither token it looks for. */
  | 'nothing'
  /** The read failed. Unknown, never empty. */
  | 'unread'

export interface WalletChain {
  chainId: number
  name: string
  /** The chain the buy itself runs on. */
  settle: boolean
  status: WalletChainStatus
  /** The holding the picture names (the one that pays, else the largest). */
  token: string | null
  /** Its dollars (an ETH holding counts what can move, as the plan does). */
  usd: number | null
}

/** The funding answer with the per-chain reads beside it (additive). */
export type FundRoutesWithChains = FundRoutesResponse & {
  /** Every chain the scan looked at. Absent when the scan could not run, or the market funds nothing. */
  chains?: WalletChain[]
}

/** Under a dollar is dust, as in lib/fund-routes: never named. */
const NAMED_MIN_USD = 1

type Holding = { token: string; usd: number }
const richest = (rows: Holding[]): Holding | null => rows.reduce<Holding | null>((a, b) => (!a || b.usd > a.usd ? b : a), null)
const rowFor = (routes: readonly RouteQuote[], chainId: number): RouteQuote | undefined => routes.find((r) => r.chainId === chainId)
/** A fund row's holding, as the row itself states it ("$158 USDC"). */
const rowHolding = (r: RouteQuote): Holding => ({ token: r.quote?.label.split(' ').pop() ?? 'USDC', usd: r.quote?.value ?? 0 })

/** A coin (NEAR Intents lane): the four spot chains, the buy's own first. */
export function coinWalletChains(input: {
  sym: string
  usd: number
  destChainId: number
  scan: Pick<FundingScan, 'sources' | 'stranded' | 'failedChains'>
  routes: readonly RouteQuote[]
}): WalletChain[] {
  const sym = input.sym.toUpperCase()
  const amount = Math.max(1, Math.round(input.usd))
  // The token the order buys never pays for it (lib/fund-routes coinFundRoutes).
  const spendable = (token: string) => !(sym === 'ETH' && token === 'ETH')
  const chains = [...SPOT_CHAINS].sort((a, b) => Number(b.id === input.destChainId) - Number(a.id === input.destChainId))
  return chains.map((c) => {
    const settle = c.id === input.destChainId
    const base = { chainId: c.id, name: c.name, settle }
    if (input.scan.failedChains.includes(c.word)) return { ...base, status: 'unread' as const, token: null, usd: null }
    const movable = input.scan.sources.filter((s) => s.chainId === c.id && spendable(s.token) && s.usd >= NAMED_MIN_USD)
    const stranded = input.scan.stranded.filter((s) => s.chainId === c.id && s.usd >= NAMED_MIN_USD)
    if (settle) {
      // coinFundRoutes' own "can buy it right there" rule: USDC on the buy's chain covering the size.
      const here = input.scan.sources.find((s) => s.chainId === c.id && s.token === 'USDC' && s.usd >= amount)
      if (here) return { ...base, status: 'pays' as const, token: 'USDC', usd: here.usd }
    } else {
      const row = rowFor(input.routes, c.id)
      if (row) return { ...base, status: 'pays' as const, ...rowHolding(row) }
    }
    const held = richest(movable)
    if (held) return { ...base, status: held.usd < amount ? ('short' as const) : ('idle' as const), token: held.token, usd: held.usd }
    const stuck = richest(stranded)
    if (stuck) return { ...base, status: 'stuck' as const, token: stuck.token, usd: stuck.usd }
    return { ...base, status: 'nothing' as const, token: null, usd: null }
  })
}

/** A Robinhood Chain stock (LiFi lane): Robinhood Chain, then the origin chains. */
export function stockWalletChains(input: {
  buyUsd: number
  /** What the plan moves over for this buy (lib/lifi-bridge robinhoodBuyNeedUsd: the gas leg rides when needed). */
  needUsd: number
  /** USDG already on Robinhood Chain, in dollars. */
  holdingUsd: number
  scan: Pick<FundingShortfall, 'origins' | 'gaslessOrigins' | 'failedOrigins'>
  routes: readonly RouteQuote[]
}): WalletChain[] {
  const home: WalletChain = {
    chainId: ROBINHOOD_CHAIN_ID,
    name: venueChainLabel(ROBINHOOD_CHAIN_ID),
    settle: true,
    // stockFundRoutes' own covered rule: USDG there covering the buy.
    status: input.holdingUsd >= input.buyUsd ? 'pays' : input.holdingUsd >= NAMED_MIN_USD ? 'short' : 'nothing',
    token: input.holdingUsd >= NAMED_MIN_USD ? 'USDG' : null,
    usd: input.holdingUsd >= NAMED_MIN_USD ? Math.floor(input.holdingUsd * 100) / 100 : null,
  }
  const origins = FUNDING_ORIGIN_CHAINS.map((chainId): WalletChain => {
    const base = { chainId, name: venueChainLabel(chainId), settle: false }
    const row = rowFor(input.routes, chainId)
    if (row) return { ...base, status: 'pays', ...rowHolding(row) }
    if (input.scan.failedOrigins.includes(FUNDING_ORIGIN_WORD[chainId])) return { ...base, status: 'unread', token: null, usd: null }
    const held = richest(input.scan.origins.filter((o) => o.chainId === chainId && o.usd >= NAMED_MIN_USD))
    if (held) return { ...base, status: home.status !== 'pays' && held.usd < input.needUsd ? 'short' : 'idle', token: held.token, usd: held.usd }
    const stuck = richest(input.scan.gaslessOrigins.filter((o) => o.chainId === chainId && o.usd >= NAMED_MIN_USD))
    if (stuck) return { ...base, status: 'stuck', token: stuck.token, usd: stuck.usd }
    return { ...base, status: 'nothing', token: null, usd: null }
  })
  return [home, ...origins]
}
