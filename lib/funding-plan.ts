// ─────────────────────────────────────────────────────────────────────────
//  Universal funding plan — "insufficient funds" is an offer, never a wall.
//
//  The Robinhood funding plan (#438) proved the shape for ONE venue: an
//  unfunded buy scans the wallet, offers chips, and the pick compiles into
//  a job (fund → wait → act). This module is the venue-agnostic version:
//  any native layer that discovers a shortfall ("stake 0.0002 ETH on Lido"
//  with 0 mainnet ETH, "deposit 20 USDC to Hyperliquid" with 3 on Arbitrum)
//  describes WHAT it needs and WHERE, and this module scans the wallet's
//  ETH + USDC across the NEAR-Intents-reachable first-class chains and
//  answers with chips.
//
//  The chips ARE the contract: every resume string round-trips through
//  compileJobAsk as `Swap <amt> <TOK> from <chain> to <TOK> on <chain>,
//  then <followup>` — one NEAR Intents leg (sign → oneclick wait) per
//  source, then the original action rebuilt fresh by its own native layer.
//  No new builders, no new guards: the job rides lib/cross-chain-swap.ts'
//  existing deposit-address guard and each follow-up layer's own gate.
//
//  Honesty rules:
//   · Same-token sources rank first (no swap spread), stables next, ETH
//     last; a source is only viable if its chain also holds gas to sign.
//   · The plan margins UP for solver fees; overshoot lands in the user's
//     own wallet on the destination chain — never stranded, never a fee.
//   · When no single source covers it but several combined do, offer the
//     combined job (one leg per chain).
//   · When the whole wallet can't cover it, say exactly what was seen and
//     what the smallest plan needs — actionable, not a dead end.
// ─────────────────────────────────────────────────────────────────────────

import { erc20Abi, formatEther, formatUnits } from 'viem'
import { chainById, publicClientFor, primaryStable, type AppChainToken } from '@/lib/chains'
import { chainAlt, canonicalChainWord } from '@/lib/chain-lexicon'
import { ETH_TWO_LEG_HEADROOM_USD, FUNDING_ORIGIN_CHAINS, FUNDING_ORIGIN_WORD, fundingNeedUsd, listWords, planRobinhoodFundingAdvice, readFundingShortfall } from '@/lib/lifi-bridge'
import { describeInflightDeposit } from '@/lib/inflight-funding'
import { isLifiFundedChain, lifiDestination } from '@/lib/lifi-destinations'
import { usdPerToken } from '@/lib/usd-probe'

/** Chains the scanner reads — the intersection of lib/chains first-class
 *  chains and NEAR Intents' buildable EVM origins. Robinhood Chain is
 *  deliberately absent: its money moves on the LiFi plan (lib/lifi-bridge).
 *  Optimism joined 2026-09-04: 1Click lists native ETH and USDC there with
 *  live prices, and the near-intents MCP already builds deposits on it. */
export const FUNDING_SCAN_CHAINS = [8453, 42161, 10, 1] as const

/** The chain word each resume string uses — must stay inside
 *  lib/cross-chain-swap's CHAIN_ALT grammar or the chip won't compile. */
export const FUNDING_CHAIN_WORD: Record<number, string> = {
  1: 'Ethereum',
  8453: 'Base',
  42161: 'Arbitrum',
  10: 'Optimism',
}

/**
 * Stables BESIDES USDC that the scan reads as funding sources.
 *
 * Every prod `ask_failures` row through 2026-09-21 carried the same line —
 * "$109.5 USDT Ethereum (no funding path yet)" — because the scan read
 * exactly two tokens, native ETH and USDC. A wallet holding $200 of USDT was
 * told "I found no movable ETH or USDC" and left. Money the user owns is not
 * allowed to be invisible, so it is read here.
 *
 * `crossChain` is a MEASURED fact, not an aspiration. Probed 2026-09-21
 * against the live 1Click asset list and dry quotes through the near-intents
 * MCP (`tokens` + `quote`, which mint no deposit address), $50 → USDC on Base:
 *
 *   USDT · Ethereum   asset `USDT`   est 99.98% · min 98.98% · 47s   ✅
 *   USDT · Optimism   asset `USDT`   est 99.96% · min 98.96% · 39s   ✅
 *   USDT · Arbitrum   asset `USDT0`  est 99.98% · min 98.98% · 27s   ❌ see below
 *   DAI  · Ethereum   asset `DAI`    est 99.83% · min 98.84% · 47s   ✅
 *   USDT · Base, DAI · Base/Arbitrum/Optimism — not 1Click assets     ❌
 *
 * Arbitrum's USDT IS routable at the venue, under the symbol `USDT0` — and
 * `lib/cross-chain-swap`'s token slot accepts no digits, so the chip
 * "Swap 50 USDT0 from Arbitrum to …" falls to the planner. Until that slot
 * widens, Arbitrum USDT is same-chain only: it converts where it sits
 * (Uniswap, no bridge) and never rides a leg it cannot compile.
 *
 * A false `crossChain` is never a dead end — the holding is still read,
 * still funds a destination-chain conversion, and is always NAMED in a
 * refusal (unroutableSources). It only never rides a bridge.
 *
 * Token identity is by CONTRACT: the scan resolves each symbol against
 * `lib/chains` `tokens`, whose addresses are the canonical issuers'
 * deployments, and the 1Click asset list returned those same addresses
 * (Ethereum USDT 0xdac1…1ec7, Arbitrum 0xfd08…cbb9, Optimism 0x94b0…8e58,
 * Ethereum DAI 0x6b17…1d0f). A chain whose registry lacks the symbol is
 * silently skipped — never guessed.
 */
export interface FundingStable {
  symbol: string
  /** Proven to ride a NEAR Intents leg under THIS symbol (see above). */
  crossChain: boolean
}
export const FUNDING_STABLES: Record<number, FundingStable[]> = {
  1: [
    { symbol: 'USDT', crossChain: true },
    { symbol: 'DAI', crossChain: true },
  ],
  10: [
    { symbol: 'USDT', crossChain: true },
    { symbol: 'DAI', crossChain: false },
  ],
  42161: [
    { symbol: 'USDT', crossChain: false },
    { symbol: 'DAI', crossChain: false },
  ],
  // Base USDT joined 2026-12-15: 1Click still lists no USDT on Base, so it
  // never rides a leg, but it is money the wallet holds and it converts where
  // it sits (Uniswap v3 USDT/USDC 0.01% on Base quoted 4,990 USDC for 5,000
  // USDT that day). Until then a Base USDT balance was read by nothing.
  8453: [
    { symbol: 'USDT', crossChain: false },
    { symbol: 'DAI', crossChain: false },
  ],
}

/** Can this source ride a cross-chain leg of its OWN token? A source that
 *  sits ON the destination never needs one — it converts through the native
 *  venue cascade (no bridge, no solver). ETH and USDC ride everywhere the
 *  scan reads. */
export const sourceReaches = (s: Pick<FundingSource, 'chainId' | 'crossChain'>, destChainId: number): boolean =>
  s.chainId === destChainId || s.crossChain !== false

/**
 * What a NEAR Intents leg can DELIVER on each scanned chain, under a symbol
 * the cross-chain grammar compiles. FUNDING_STABLES above is the ORIGIN side
 * of the same fact; until 2026-12-14 the destination side was assumed.
 *
 * Live that day: "Swap 100 USDT for ETH on Base" from a wallet holding $1,107
 * of USDT on Ethereum and none on Base was answered with two chips reading
 * "Swap 111 USDT from Ethereum to USDT on Base, then swap 100 USDT for ETH on
 * Base". 1Click lists no USDT on Base, so neither chip could ever build, and
 * the visitor read it as "you don't have the USDT".
 *
 * Measured 2026-12-14 against the live 1Click asset list and dry quotes
 * ($100 of USDT from Ethereum, or USDC from Base for the Ethereum rows):
 *
 *   Base      ETH 99.64% · USDC 99.92%          USDT, DAI: not assets
 *   Arbitrum  ETH 99.64% · USDC 99.92%          USDT is `USDT0` (no digits in
 *                                               our token slot), DAI: no
 *   Optimism  ETH 99.63% · USDC 99.92% · USDT 99.98%          DAI: no
 *   Ethereum  ETH 99.60% · USDC 99.68% · USDT 99.72% · DAI 99.70%
 *
 * (WETH quoted on some chains and answered NO_QUOTE on others; cbBTC, WBTC
 * and UNI quote on Ethereum. None is listed until a flow needs it and the
 * guard has been driven with it.)
 */
export const FUNDING_DELIVERABLE: Record<number, readonly string[]> = {
  1: ['ETH', 'USDC', 'USDT', 'DAI'],
  8453: ['ETH', 'USDC'],
  42161: ['ETH', 'USDC'],
  10: ['ETH', 'USDC', 'USDT'],
}

/** Can a cross-chain leg land `token` on `chainId`? */
export const canDeliver = (chainId: number, token: string): boolean =>
  (FUNDING_DELIVERABLE[chainId] ?? []).includes(token.toUpperCase())

/** Symbols that are a dollar wherever they sit. By SYMBOL on purpose: a
 *  chain's `stables` map only lists what its registry pins (Base's has no
 *  USDT), and the routes below never touch the destination copy of the token.
 *  They sell the wallet's own holding on its origin chain, which the scan
 *  resolved by contract. */
const DOLLAR_SYMBOLS = new Set(['USDC', 'USDT', 'DAI', 'USDBC'])
export const isDollarSymbol = (token: string): boolean => DOLLAR_SYMBOLS.has(token.toUpperCase())

/** Extra dollars a hop plan sells, to cover the stable-to-stable venue spread
 *  on the conversion leg. 1% is far more than any USDT/DAI ↔ USDC pool
 *  charges; the surplus lands as the user's own USDC on the origin. */
export const CONVERT_HOP_BPS = 100

/**
 * A stable with no cross-chain leg of its own is NOT stuck: it can be
 * converted where it sits and the USDC bridged — the chat's own same-chain
 * swap segment followed by its own cross-chain segment, one compiled job,
 * no new builder and no new guard.
 *
 * This is the whole reason a live drive wallet holding $359 of USDT on
 * Arbitrum read "top up" on five different asks (QA, 2026-09-21): 1Click
 * lists that token as `USDT0` and our token slot takes no digits (FUND.md
 * F1), so the direct leg cannot compile — but `Swap 45 USDT for USDC on
 * Arbitrum, then Swap 44 USDC from Arbitrum to …` compiles today.
 *
 * True when the source's chain can do both halves: a native venue to convert
 * on, and USDC the scan already bridges from there.
 */
export const sourceCanHop = (s: Pick<FundingSource, 'chainId' | 'token' | 'hopGas'>): boolean =>
  s.token.toUpperCase() !== 'USDC' &&
  s.hopGas !== false &&
  (FUNDING_SCAN_CHAINS as readonly number[]).includes(s.chainId) &&
  !!chainById(s.chainId)?.uniswap

/** Can this source fund an action on `destChainId` at all — directly, or via
 *  the conversion hop? The one predicate the planner asks. */
export const sourceCanFund = (s: Pick<FundingSource, 'chainId' | 'crossChain' | 'token' | 'hopGas'>, destChainId: number): boolean =>
  sourceReaches(s, destChainId) || sourceCanHop(s)

/** Does spending this source for `destChainId` need the conversion hop? */
export const sourceHops = (s: Pick<FundingSource, 'chainId' | 'crossChain' | 'token' | 'hopGas'>, destChainId: number): boolean =>
  !sourceReaches(s, destChainId) && sourceCanHop(s)

/** Solver-fee headroom on the moved amount (NEAR Intents quotes net of fees). */
export const FUNDING_MARGIN_BPS = 1_000
/** Flat headroom for fixed costs (destination delivery gas on mainnet). */
export const FUNDING_FLAT_USD = 1
/** Below this the solver fee dominates the move — the plan floors here. */
export const FUNDING_MIN_PLAN_USD = 2
/** The smallest leg a combined plan will emit. A $0.48 USDC leg from
 *  Arbitrum to Ethereum is under any solver's fee for the delivery — the
 *  chip would compile, the job would refuse at that leg's build, and the
 *  stranger would sit on a dead step after a signature-free click (squad
 *  LINKS, /i/stake-eth, 2026-09-08). Same number as the smallest plan. */
export const MIN_LEG_USD = FUNDING_MIN_PLAN_USD
/** Ignore dust sources below this. */
const DUST_USD = 0.5

/** ETH kept back on a source chain so the transfer itself can be signed —
 *  an "all my ETH" leg must never strand the wallet gasless mid-plan. */
const GAS_RESERVE_ETH: Record<number, number> = { 1: 0.002, 8453: 0.0002, 42161: 0.0002, 10: 0.0002 }
/** Minimum native ETH a chain needs before an ERC-20 source there is signable. */
export const MIN_GAS_TO_SEND_ETH: Record<number, number> = { 1: 0.001, 8453: 0.00003, 42161: 0.00003, 10: 0.00003 }
/** …and before it can also CONVERT first: the hop is approve + swap +
 *  transfer where a direct leg is one transfer, so it needs headroom for
 *  three. 3× the send floor — a number the chain's own gas market makes
 *  cheap to clear on an L2, and one no plan may quietly assume. */
const MIN_GAS_TO_HOP_ETH: Record<number, number> = Object.fromEntries(Object.entries(MIN_GAS_TO_SEND_ETH).map(([k, v]) => [k, v * 3]))
/** Native ETH the DESTINATION wallet needs to sign the follow-up action
 *  (approve + the op). Below it, the plan adds a gas leg — funds that land
 *  where the wallet can't pay gas are stranded, not delivered (live
 *  2026-07-16: a $2 bridge arrived and the stake couldn't fire). */
export const DEST_GAS_FLOOR_ETH: Record<number, number> = { 1: 0.003, 8453: 0.0002, 42161: 0.0002, 10: 0.0002 }
/** The smallest gas leg worth quoting. */
const MIN_GAS_LEG_USD = 1.5

/** ETH the destination wallet is short of its gas floor (0 = it can sign). */
export const destGasShortEth = (chainId: number, nativeEth: number): number => Math.max(0, (DEST_GAS_FLOOR_ETH[chainId] ?? 0.0002) - nativeEth)

/** The dollars of a destination gas leg: the ETH short of the floor, priced
 *  with 15% headroom, at least MIN_GAS_LEG_USD, rounded up to the next $0.50.
 *  0 when the wallet already holds the floor. ONE rule for the funding offer
 *  (offerFundingPlan) and the card door that sizes an empty wallet's plan
 *  without a scan (lib/card-buy), so the two presets can't drift. */
export function destGasLegUsd(chainId: number, nativeEth: number, ethUsd: number): number {
  const shortEth = destGasShortEth(chainId, nativeEth)
  return shortEth > 0 ? Math.max(MIN_GAS_LEG_USD, Math.ceil(shortEth * ethUsd * 1.15 * 2) / 2) : 0
}

/** The dollars a source may actually PROMISE to a plan.
 *
 *  A stable spends its whole row: the legs' fees are paid in ETH, so the
 *  USDC balance the second leg sells is exactly the one the first leg left.
 *  An ETH row funding a GAS-INCLUDED plan is different — it runs TWO legs
 *  off the ONE balance (gas to the destination, then the token), and leg 1's
 *  own origin fee comes out of the very keep-back leg 2 spends against. A
 *  plan sized to the whole movable balance therefore leaves the origin with
 *  nothing but fee dust, and a fee spike or inter-leg ETH drift strands the
 *  job with leg 1 already moved — the live 2026-07-28 failure on the
 *  Robinhood/LiFi path (job cms4mv990000c1krkq00kfgy7), whose sizing fix is
 *  lib/lifi-bridge's ETH_TWO_LEG_HEADROOM_USD. Same balance, same arithmetic,
 *  same number: the two planners share ONE headroom so they can't drift.
 *
 *  The scan's movable figure is untouched — it stays the true single-move
 *  capacity, which is what the refusal copy names and what a gas-free
 *  single-leg plan may still spend in full. */
export const sourceCapUsd = (s: FundingSource, gasIncluded: boolean): number =>
  s.token === 'ETH' && gasIncluded ? Math.max(0, Number((s.usd - (ETH_TWO_LEG_HEADROOM_USD[s.chainId] ?? 1)).toFixed(2))) : s.usd

/** What a source can promise a plan for `destChainId`: its cap, less the
 *  conversion spread when it has to hop (the hop sells more than it delivers,
 *  so the deliverable figure is smaller than the row). */
export const deliverableUsd = (s: FundingSource, destChainId: number, gasIncluded: boolean): number =>
  sourceHops(s, destChainId)
    ? Number((sourceCapUsd(s, gasIncluded) / (1 + CONVERT_HOP_BPS / 10_000)).toFixed(2))
    : sourceCapUsd(s, gasIncluded)

/** What a set of sources can PROMISE for one plan: the best single source,
 *  or the whole set combined (the richest carries the gas leg, so only it
 *  pays the two-leg headroom). Mirrors the two shapes planFundingChips
 *  offers — sizing anything off the raw movable sum re-opens the strand. */
export function promisableCapacityUsd(sources: FundingSource[], gasIncluded: boolean, destChainId?: number): number {
  if (sources.length === 0) return 0
  // With a destination in hand, a hopping source promises less than its row
  // (the conversion spread comes off the top). Without one — the legacy
  // two-argument callers — every source is taken at its cap, as before.
  const cap = (s: FundingSource, gas: boolean) => (destChainId === undefined ? sourceCapUsd(s, gas) : deliverableUsd(s, destChainId, gas))
  const byUsd = [...sources].sort((a, b) => b.usd - a.usd)
  const single = Math.max(...byUsd.map((s) => cap(s, gasIncluded)))
  // A combined plan only counts legs the combine path would actually emit
  // (≥ MIN_LEG_USD each) — otherwise "Move what I've got (~$18.50)" promises
  // a total its own legs can't deliver.
  const combined = byUsd.length >= 2 ? byUsd.reduce((a, s, i) => { const c = cap(s, gasIncluded && i === 0); return a + (i === 0 || c >= MIN_LEG_USD ? c : 0) }, 0) : 0
  return Number(Math.max(single, combined, 0).toFixed(2))
}


export interface FundingNeed {
  /** Destination chain + token the blocked action needs. */
  chainId: number
  token: string
  /** How much MORE of the token must land there (shortfall, not the ask). */
  amountHuman: number
  /** The segment appended after the funding legs — MUST parse under an
   *  existing native layer (e.g. "stake all my ETH on Lido"). EMPTY = a
   *  bridge-only plan (the generic custom-MCP fallback): a single leg is a
   *  plain cross-chain ask, several legs compile as a pure-bridge job, and
   *  the user re-asks their action once the funds land. */
  followupResume: string
  /** Short human name woven into the copy ("the stake"). */
  actionLabel: string
  /** Present = the follow-up sizes itself to whatever ARRIVES ("stake all
   *  my ETH on Lido"): when the wallet can't fund the full ask, chips may
   *  move what it CAN fund instead of walling — as long as the arrival
   *  still clears this many token units (0 = any arrival helps). A
   *  fixed-size follow-up ("buy $12 of AAPL") must NOT set this — moving
   *  less than the action needs strands the money one step later. */
  flexMinAmountHuman?: number
  /** The token the follow-up BUYS ("swap 50 USDC for ETH on Base" → 'ETH').
   *  A holding of it is what the ask ends with, never money to fund it: the
   *  plan used to answer "Buy $50 of ETH" from an ETH-only wallet with
   *  "Swap 0.028 ETH for USDC on Base, then swap 50 USDC for ETH on Base",
   *  two conversions and two fees to end where it started (2026-09-16).
   *  Set only where the follow-up is a swap; a gas-only probe leaves it
   *  unset, since ETH spent on gas isn't bought back. */
  buyToken?: string
  /** Set by a SWAP caller when the sell token is a dollar stable and none of
   *  it is on the swap chain: the whole sell, as the user typed it. With it,
   *  a sell token that cannot be bridged onto the chain (canDeliver) still
   *  has an honest answer: the same dollars swapped straight across into the
   *  buy token, or brought over as USDC and spent as USDC (routeStableSell).
   *  Leave it unset when part of the sell is already on the chain. */
  stableSell?: { amountHuman: string }
}

/** Is this holding the token the need's follow-up buys? Exact symbols, on
 *  purpose. lib/chains gives ETH and WETH one address, but the scan's ETH is
 *  native, and with no wrap builder a WETH buy can only be delivered from ETH
 *  by converting through a stable. The card door relies on that too: a WETH
 *  buy's card chip lands ETH and fires the buy again (lib/swap-shortfall). */
const isBuyToken = (need: FundingNeed, s: { token: string }): boolean =>
  !!need.buyToken && s.token.toUpperCase() === need.buyToken.toUpperCase()

export interface FundingSource {
  chainId: number
  chainWord: string
  /** 'ETH', 'USDC', or a FUNDING_STABLES symbol ('USDT', 'DAI'). */
  token: string
  /** Movable balance (gas reserve already deducted for ETH sources). */
  balance: number
  usd: number
  /** ETH sources only: the WHOLE balance's dollars, keep-back included. The
   *  summary names both — "~$1.55 of ETH" over a wallet showing $6.95 read
   *  as a wrong balance (2026-09-24, "buy $2 of UNI" with 0.00257 ETH on
   *  Ethereum); the number was right for what it measured, but nobody was
   *  told what it measured. Absent on fixtures and non-ETH rows. */
  heldUsd?: number
  /** false = this holding has no cross-chain route it can compile, so it may
   *  only fund an action on its OWN chain (FUNDING_STABLES). Absent = ETH or
   *  USDC, which ride everywhere the scan reads. */
  crossChain?: boolean
  /** false = its chain holds enough gas to SEND this token but not enough to
   *  also convert it first (approve + swap + transfer is three transactions,
   *  a direct leg is one). Such a row is still a source on its own chain;
   *  it just can't take the conversion hop. */
  hopGas?: boolean
}

export interface FundingChip {
  label: string
  resume: string
}

export type FundingPlan =
  | { kind: 'offer'; needUsd: number; chips: FundingChip[]; sourceSummary: string }
  | { kind: 'short'; needUsd: number; totalUsd: number; sourceSummary: string }

const fmtAmount = (n: number, dp: number, mode: 'up' | 'down'): string => {
  const f = 10 ** dp
  const v = mode === 'up' ? Math.ceil(n * f) / f : Math.floor(n * f) / f
  return v.toFixed(dp).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
}

const usd2 = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })

/** Dollars a plan must move: shortfall × price, margined for solver fees,
 *  floored at the minimum sensible move, rounded up to the next $0.50. */
export function fundingPlanUsd(amountHuman: number, tokenUsd: number): number {
  const raw = amountHuman * tokenUsd * (1 + FUNDING_MARGIN_BPS / 10_000) + FUNDING_FLAT_USD
  return Math.max(FUNDING_MIN_PLAN_USD, Math.ceil(raw * 2) / 2)
}

/** Token units of `source` worth `usd` dollars, rounded up so the leg never
 *  arrives short (and never above the movable balance). Exported for the
 *  per-wallet funding rows and the compound composer's legs (lib/fund-routes),
 *  so every "Swap 0.016667 ETH from …" amount is sized by this one rule. */
export function sourceAmountFor(source: FundingSource, usd: number): string {
  const perUsd = source.balance / source.usd
  // Stables are dollars (2dp is exact enough for any of them); only ETH
  // needs the long tail.
  const dp = source.token.toUpperCase() === 'ETH' ? 6 : 2
  const amt = Math.min(usd * perUsd, source.balance)
  return fmtAmount(amt, dp, amt >= source.balance ? 'down' : 'up')
}

// Cross-chain sources ride a NEAR Intents leg ("from X to Y on Z"); a source
// already ON the destination chain converts through the native venue cascade
// instead ("swap A for B on Z" — the jobs same-chain segment, #450): no
// bridge, no solver fee, and it was the missing offer in the live 2026-07-23
// NFT buy (0.007 ETH short on Base while $12 of USDC sat ON Base).
// Exported (lib/fund-routes): the route table's NEAR rows and the compound
// composer's funding leg write this same sentence.
export const fundingLegResume = (s: FundingSource, amount: string, need: FundingNeed): string =>
  s.chainId === need.chainId
    ? `Swap ${amount} ${s.token} for ${need.token.toUpperCase()} on ${FUNDING_CHAIN_WORD[need.chainId]}`
    : `Swap ${amount} ${s.token} from ${s.chainWord} to ${need.token.toUpperCase()} on ${FUNDING_CHAIN_WORD[need.chainId]}`

/** Rank: destination-chain conversions first (no bridge, no solver fee),
 *  then same token (no swap spread), stables next, ETH last; richest chain
 *  first within each group. */
export function rankFundingSources(need: FundingNeed, sources: FundingSource[]): FundingSource[] {
  const group = (s: FundingSource) =>
    s.chainId === need.chainId
      ? -1
      : s.token.toUpperCase() === need.token.toUpperCase()
        ? 0
        : s.token.toUpperCase() === 'USDC'
          ? 1
          : // Any other stable next (a dollar is a dollar, and the leg is
            // priced in dollars); volatile ETH last, since spending it means
            // choosing which asset the wallet gives up.
            s.token.toUpperCase() !== 'ETH'
            ? // …and a stable that has to convert before it can bridge costs
              // one extra leg, so it sorts behind one that rides directly.
              sourceHops(s, need.chainId)
              ? 3
              : 2
            : 4
  return [...sources].sort((a, b) => group(a) - group(b) || b.usd - a.usd)
}

/** The gas-leg resume segment: same source, delivered as native ETH on the
 *  destination so the follow-up action can actually be signed. */
const gasLegResume = (s: FundingSource, amount: string, need: FundingNeed): string =>
  s.chainId === need.chainId
    ? `Swap ${amount} ${s.token} for ETH on ${FUNDING_CHAIN_WORD[need.chainId]}`
    : `Swap ${amount} ${s.token} from ${s.chainWord} to ETH on ${FUNDING_CHAIN_WORD[need.chainId]}`

/** [gas leg?, token leg] from ONE source, spending `tokenUsd` on the token
 *  leg — the source must be able to PROMISE tokenUsd + gasUsd (sourceCapUsd,
 *  so a two-leg ETH plan keeps its own fee back) or this returns null.
 *  tokenUsd 0 = a GAS-ONLY plan (the token need is already covered on the
 *  destination; only the follow-up's gas is missing). The chips below and the
 *  compound composer's funding leg (lib/fund-routes coinFundLegs) both build
 *  their segments here, so a leg the composer offers IS the chat's chip. */
export function fundingLegsFrom(need: FundingNeed, s: FundingSource, tokenUsd: number, gasUsd = 0): string[] | null {
  if (sourceCapUsd(s, gasUsd > 0) < hopCostUsd(s, need.chainId, tokenUsd + gasUsd)) return null
  const segs: string[] = []
  // A source with no cross-chain leg of its own converts to USDC where it
  // sits FIRST — once, for the whole plan, not once per leg — and the rest
  // of the plan spends that USDC exactly as a USDC row would.
  let src = s
  if (sourceHops(s, need.chainId)) {
    const sellUsd = hopCostUsd(s, need.chainId, tokenUsd + gasUsd)
    if (s.usd < sellUsd) return null
    segs.push(`Swap ${sourceAmountFor(s, sellUsd)} ${s.token} for USDC on ${s.chainWord}`)
    src = { chainId: s.chainId, chainWord: s.chainWord, token: 'USDC', balance: tokenUsd + gasUsd, usd: tokenUsd + gasUsd }
  }
  let spent = 0
  if (gasUsd > 0) {
    segs.push(gasLegResume(src, sourceAmountFor(src, gasUsd), need))
    spent = gasUsd
  }
  if (tokenUsd > 0) {
    // The token leg's amount comes out of what's left of the source.
    const remaining: FundingSource = { ...src, balance: src.balance * (1 - spent / src.usd), usd: src.usd - spent }
    segs.push(fundingLegResume(remaining, sourceAmountFor(remaining, tokenUsd), need))
  }
  return segs.length > 0 ? segs : null
}

/** Dollars of `s` a plan for `usd` on `destChainId` actually sells — the
 *  conversion spread rides on top when the source has to hop. */
export const hopCostUsd = (s: Pick<FundingSource, 'chainId' | 'crossChain' | 'token' | 'hopGas'>, destChainId: number, usd: number): number =>
  sourceHops(s, destChainId) ? Number((usd * (1 + CONVERT_HOP_BPS / 10_000)).toFixed(2)) : usd

/**
 * The pure planner: rank the sources and turn a shortfall into chips (or an
 * honest "the whole wallet can't cover it"). Every chip's resume string is
 * harness-checked to compile under lib/jobs.ts — the chip is the contract.
 *
 * `gasUsd` > 0 means the destination wallet can't pay for the follow-up
 * action itself: every chip gets a gas leg FIRST (source → native ETH on
 * the destination), then the token leg. Funds that land where the wallet
 * can't sign are stranded, not delivered.
 */
/** The sources a plan may actually spend: dust dropped, a destination-chain
 *  balance of the NEEDED token excluded (the shortfall already accounts for
 *  it), and the token the follow-up BUYS excluded on every chain (converting
 *  it to buy it back is a round trip). A different token on the destination
 *  IS a source (it converts through the native venues, no bridge). */
export function plannableSources(need: FundingNeed, sources: FundingSource[]): FundingSource[] {
  return rankFundingSources(
    need,
    sources.filter(
      (s) =>
        s.usd >= DUST_USD &&
        (s.chainId !== need.chainId || s.token.toUpperCase() !== need.token.toUpperCase()) &&
        !isBuyToken(need, s) &&
        sourceCanFund(s, need.chainId),
    ),
  )
}

/** Movable holdings that exist, are worth naming, and simply have no route to
 *  THIS destination (a stable whose chain 1Click doesn't list it on). Never
 *  planned, always named: an unnamed $200 of USDT next to "I found no movable
 *  ETH or USDC" is exactly the refusal that sent strangers away. */
export function unroutableSources(need: FundingNeed, sources: FundingSource[]): FundingSource[] {
  return sources.filter((s) => s.usd >= DUST_USD && !isBuyToken(need, s) && !sourceCanFund(s, need.chainId)).sort((a, b) => b.usd - a.usd)
}

/** One source as the copy names it. An ETH row whose keep-back ate a visible
 *  share of the balance says so: the wallet on screen shows the whole
 *  balance, and a smaller number with no reason reads as a misread. */
export function sourceWords(s: FundingSource): string {
  const movable = `~$${usd2(Number(s.usd.toFixed(2)))}`
  if (s.token.toUpperCase() === 'ETH' && typeof s.heldUsd === 'number' && s.heldUsd - s.usd >= 0.5) {
    return `~$${usd2(Number(s.heldUsd.toFixed(2)))} of ETH on ${s.chainWord} (${movable} movable after the gas keep-back)`
  }
  return `${movable} of ${s.token} on ${s.chainWord}`
}

export function planFundingChips(need: FundingNeed, needUsd: number, sources: FundingSource[], gasUsd = 0): FundingPlan {
  // Nothing to move at all — never emit a zero-amount leg.
  if (needUsd + gasUsd <= 0) return { kind: 'short', needUsd: 0, totalUsd: 0, sourceSummary: '' }
  const ranked = plannableSources(need, sources)
  const sourceSummary = ranked.slice(0, 4).map(sourceWords).join(', ')
  const totalUsd = Number(ranked.reduce((a, s) => a + s.usd, 0).toFixed(2))
  const totalNeedUsd = Number((needUsd + gasUsd).toFixed(2))

  const legsFrom = (s: FundingSource, tokenUsd: number): string[] | null => fundingLegsFrom(need, s, tokenUsd, gasUsd)

  // Empty followup = bridge-only chips (the generic custom-MCP fallback).
  const withFollowup = (legs: string[]) => (need.followupResume ? `${legs.join(', then ')}, then ${need.followupResume}` : legs.join(', then '))

  // "Covers it" means the source's PROMISABLE capacity, not its raw row: an
  // ETH row spending its whole movable balance across a gas leg AND a token
  // leg is a mid-job wall (see sourceCapUsd).
  const best = ranked.find((s) => deliverableUsd(s, need.chainId, gasUsd > 0) >= totalNeedUsd)
  const chips: FundingChip[] = []
  if (best) {
    const bestCap = deliverableUsd(best, need.chainId, gasUsd > 0)
    const legs = legsFrom(best, needUsd)!
    chips.push({
      label: `Just enough (~$${usd2(totalNeedUsd)} of ${best.token} on ${best.chainWord})`,
      resume: withFollowup(legs),
    })
    // "All of it" only when it's a sensible whole-balance move — a $15k
    // balance covering a $25 need doesn't get an all-in chip. "All" is the
    // promisable capacity, never the raw ETH row.
    if (bestCap >= totalNeedUsd * 1.6 && best.usd <= totalNeedUsd * 10) {
      const allLegs = legsFrom(best, Number((bestCap - gasUsd).toFixed(2)))
      if (allLegs) {
        chips.push({
          label: `All my ${best.token} on ${best.chainWord} (~$${usd2(Number(bestCap.toFixed(2)))})`,
          resume: withFollowup(allLegs),
        })
      }
    }
  } else if (promisableCapacityUsd(ranked, gasUsd > 0, need.chainId) >= totalNeedUsd && ranked.length >= 2) {
    // No single source covers it — the richest source carries the gas leg,
    // then legs combine (richest-first) until the token need is covered.
    const byUsd = [...ranked].sort((a, b) => b.usd - a.usd)
    const legs: string[] = []
    let covered = 0
    let gasCarried = 0
    for (const s of byUsd) {
      // The gas-bearing leg's source runs two legs off one balance, so it
      // contributes its promisable capacity; every other source runs a
      // single leg and spends its full row.
      const carriesGas = gasCarried === 0 && gasUsd > 0
      const spendable = deliverableUsd(s, need.chainId, carriesGas) - (carriesGas ? gasUsd : 0)
      if (spendable <= 0) continue
      // A leg under the minimum is a leg the solver may refuse — skip the
      // source rather than emit it (mirrors promisableCapacityUsd), and a
      // LAST leg sized to the remainder ("then Swap 1 USDC from base…")
      // moves at least the minimum instead: the extra stays the user's on
      // the destination, the leg fills.
      if (!carriesGas && spendable < MIN_LEG_USD) continue
      const want = Math.max(Math.min(spendable, needUsd - covered), Math.min(MIN_LEG_USD, spendable))
      const segs = carriesGas ? legsFrom(s, want) : fundingLegsFrom(need, s, want, 0)
      if (!segs) continue
      legs.push(...segs)
      if (carriesGas) gasCarried = gasUsd
      covered += want
      if (covered >= needUsd) break
    }
    if (covered >= needUsd && (gasUsd === 0 || gasCarried > 0)) {
      chips.push({
        label: `Combine ${legs.length} legs (~$${usd2(totalNeedUsd)} total)`,
        resume: withFollowup(legs),
      })
    }
  }

  if (chips.length === 0) return { kind: 'short', needUsd: totalNeedUsd, totalUsd, sourceSummary }
  chips.push({ label: 'Not now', resume: 'Never mind — leave my funds where they are.' })
  return { kind: 'offer', needUsd: totalNeedUsd, chips: chips.slice(0, 4), sourceSummary }
}

/**
 * Does gas-stranded USDC cover the plan on its own terms? The movable total
 * plus every stranded USDC row except the needed token already sitting on
 * the destination (the caller subtracted that from the shortfall). True
 * means the money EXISTS and only origin gas is missing: the answer is a
 * dollar of ETH, never a card purchase. ONE rule, shared by the refusal copy
 * ("Your money's already there") and the refusal facts that decide whether a
 * card door rides along, so the copy and the door can't disagree.
 */
/** Stranded STABLES a dollar of gas would actually turn into funding for THIS
 *  need: not the token being bought, and with a route to the destination once
 *  it can sign. (A gas-stranded USDT on Arbitrum can still fund an Arbitrum
 *  action; it cannot fund a Base one, so unsticking it would not help.) */
export const rescuableStranded = (need: FundingNeed, stranded: FundingSource[]): FundingSource[] =>
  stranded
    // A topup delivers 3× the chain's send floor, which is exactly the hop
    // floor — so a rescued row can convert as well as transfer. It is judged
    // as the funded row it is about to become, not the stuck one it is.
    .map((s) => ({ ...s, hopGas: true }))
    .filter((s) => s.token.toUpperCase() !== 'ETH' && !isBuyToken(need, s) && sourceCanFund(s, need.chainId))

export function strandedCoversPlan(need: FundingNeed, needUsd: number, stranded: FundingSource[], movableTotalUsd: number): boolean {
  // Stables the follow-up BUYS are never money for it (FundingNeed.buyToken).
  const usdcStranded = rescuableStranded(need, stranded)
  if (usdcStranded.length === 0) return false
  const coverableUsd = usdcStranded
    .filter((s) => s.chainId !== need.chainId || s.token.toUpperCase() !== need.token.toUpperCase())
    .reduce((a, s) => a + s.usd, 0)
  return movableTotalUsd + coverableUsd >= needUsd
}

/**
 * The honest-refusal copy when the movable sources can't cover the plan.
 * Pure so the harness pins every variant. Stranded USDC (exists, but its
 * chain holds no gas ETH to sign a move) must be NAMED with its rescue —
 * "I found no movable ETH or USDC" next to a visible $20 reads as a broken
 * product, and the rescue is one dollar of ETH away.
 */
export function shortRefusalCopy(params: {
  /** Human chain list, already joined ("Base, Arbitrum and Ethereum"). */
  chainsRead: string
  need: FundingNeed
  needUsd: number
  /** Movable-source summary from the plan ('' when nothing movable). */
  sourceSummary: string
  stranded: FundingSource[]
  movableTotalUsd: number
  /** Set ONLY when the ETH two-leg headroom is what made the plan short:
   *  the dollars the wallet's movable ETH can actually promise. Naming a
   *  holding that LOOKS big enough next to a smaller plan and saying nothing
   *  else reads as a broken product — the same lesson as stranded funds. */
  promisableUsd?: number
  /** Movable holdings of the token the follow-up BUYS (FundingNeed.buyToken).
   *  Never counted toward the plan, always named: left out, an ETH-only
   *  wallet asking to buy ETH would read "I found no movable ETH or USDC". */
  heldBuy?: FundingSource[]
  /** Movable stables with no route to THIS destination (unroutableSources).
   *  Real, signable money that simply cannot bridge from where it sits —
   *  named with the reason, never silently dropped. */
  unroutable?: FundingSource[]
  /** The needed token ALREADY on the destination chain. The caller subtracted
   *  it from the shortfall, so it is inside the plan's arithmetic — and until
   *  2026-09-21 it was nowhere in the plan's words: a wallet holding $33 of
   *  USDC on Ethereum, asking for $50 of UNI there, read a refusal that named
   *  every chain except the one its money was on. */
  alreadyThere?: FundingSource[]
}): string {
  const { chainsRead, need, needUsd, sourceSummary, stranded, movableTotalUsd, promisableUsd, heldBuy = [], unroutable = [], alreadyThere = [] } = params
  const actionLabel = need.actionLabel
  const planLine = `the smallest plan for ${actionLabel} moves ~$${usd2(needUsd)} (solver fees included).`
  const destWord = FUNDING_CHAIN_WORD[need.chainId] ?? 'the destination'
  // What is already where the action runs. Counted against the ask by the
  // caller, so the plan below is what is STILL missing — said out loud, or
  // the number looks like it ignored the balance on screen.
  const alreadyNote =
    alreadyThere.length > 0
      ? ` (Already counted against the ask: ${alreadyThere
          .map((s) => `~$${usd2(Number(s.usd.toFixed(2)))} of ${s.token} on ${s.chainWord}`)
          .join(', ')} — that's where ${need.actionLabel} runs, so the plan above is only what's still missing.)`
      : ''
  // Money that exists and can sign, but has no leg from where it sits to
  // where the action runs. It gets its own sentence with the one thing that
  // unlocks it — a chain it CAN move from, or converting it where it is.
  const noRouteNote =
    unroutable.length > 0
      ? ` (Also here, with no bridge from where it sits: ${unroutable
          .map((s) => `~$${usd2(Number(s.usd.toFixed(2)))} of ${s.token} on ${s.chainWord}`)
          .join(', ')} — ${[...new Set(unroutable.map((s) => s.token))].join('/')} can only be spent on its own chain today, so swap it to USDC or ETH there first and I'll move that.)`
      : ''
  // Stranded splits by token: a stable is unstickable with a gas topup; ETH
  // under the keep-back IS the (insufficient) gas — name it, never promise
  // it. A stable the follow-up BUYS isn't stuck money for this plan at all:
  // it's named with the other holdings of the bought token.
  const usdcStranded = stranded.filter((s) => s.token.toUpperCase() !== 'ETH' && !isBuyToken(need, s))
  const ethStranded = stranded.filter((s) => s.token.toUpperCase() === 'ETH')
  const ethNote =
    ethStranded.length > 0
      ? `${ethStranded.map((s) => `~$${usd2(Number(s.usd.toFixed(2)))} of ETH on ${s.chainWord}`).join(', ')} (under what a move from there costs, so it can't help)`
      : ''
  const buyRows = [...heldBuy, ...stranded.filter((s) => s.token.toUpperCase() !== 'ETH' && isBuyToken(need, s))]
  const buySummary = buyRows.map((s) => `~$${usd2(Number(s.usd.toFixed(2)))} of ${s.token} on ${s.chainWord}`).join(', ')
  const buySym = (need.buyToken ?? '').toUpperCase()
  // Nothing in the wallet but the token being bought (and gas-sized ETH that
  // can't move anyway): say so plainly. "Top up any of those chains" would
  // invite more of the same token, and the same round trip. Route-less money
  // elsewhere makes "the only money I can see" false, so that branch stands
  // down and the general copy names both.
  if (buySummary && !sourceSummary && usdcStranded.length === 0 && unroutable.length === 0 && alreadyThere.length === 0) {
    return (
      `Across ${chainsRead} the only money I can see is ${buySummary}${ethNote ? `, plus ${ethNote}` : ''} — and ${buySym} is what ${actionLabel} gets you, ` +
      `so there's nothing here to spend on it: converting ${[...new Set(buyRows.map((s) => s.token))].join(' or ')} to ${need.token.toUpperCase()} just to buy it back pays two conversions and ends where it started. ` +
      `Send ${buySym === 'ETH' ? 'USDC' : 'ETH'} to this wallet on any of those chains and ask again.${alreadyNote}`
    )
  }
  const notCounted = buySummary ? ` (Not counted: ${buySummary} — ${buySym} is what ${actionLabel} gets you.)` : ''
  if (usdcStranded.length === 0) {
    const seen = [sourceSummary, ethNote].filter(Boolean).join(', plus ')
    // The headroom case: the ETH is there, but funding this takes TWO moves
    // off that one balance and the first move's own fee comes out of it —
    // so what can be committed is less than what's visible. Say so, with the
    // number, or the refusal looks like it's ignoring the money on screen.
    if (seen && typeof promisableUsd === 'number') {
      return (
        `Across ${chainsRead} I can see ${seen} — but funding ${actionLabel} from ETH takes two moves off that one balance ` +
        `(a little gas for ${destWord} first, then the ${need.token.toUpperCase()}), and the first move pays its own fee out of the same ETH — ` +
        `so I can only safely commit ~$${usd2(promisableUsd)} of it, and ${planLine} ` +
        `Top up any of those chains — a dollar or two is plenty — and ask again.${notCounted}${noRouteNote}${alreadyNote}`
      )
    }
    return (
      (seen
        ? `Across ${chainsRead} I can see ${seen} — `
        : unroutable.length > 0
          ? // Money IS here; it just has no bridge. Never "I found no movable
            // ETH or USDC" over a wallet holding $200 of USDT.
            `Across ${chainsRead} nothing I can move to ${destWord} — `
          : `Across ${chainsRead} I found no movable ETH or USDC — `) +
      `${planLine} Top up any of those chains and ask again.${notCounted}${noRouteNote}${alreadyNote}`
    )
  }
  const strandedSummary = usdcStranded.map((s) => `~$${usd2(Number(s.usd.toFixed(2)))} of ${s.token} on ${s.chainWord}`).join(', ')
  const gasWords = [...new Set(usdcStranded.map((s) => s.chainWord))].join(' and ')
  const rescue = `Send a little ETH (about a dollar's worth is plenty) to your own address on ${gasWords} and ask again — ${planLine}`
  const alsoEth = ethNote ? ` (Also seen: ${ethNote}.)` : ''
  // The needed token already ON the destination chain was subtracted from the
  // shortfall by the caller — named above, never counted toward "enough".
  if (strandedCoversPlan(need, needUsd, stranded, movableTotalUsd)) {
    // The money EXISTS — only origin gas is missing. Lead with that.
    return (
      `Your money's already there: across ${chainsRead} I can see ${sourceSummary ? `${sourceSummary}, plus ` : ''}${strandedSummary} — enough for ${actionLabel} — ` +
      `but there's no ETH on ${gasWords} to sign the move with, so it's stuck where it sits. ${rescue}${alsoEth}${notCounted}${noRouteNote}${alreadyNote}`
    )
  }
  const stuckSyms = [...new Set(usdcStranded.map((s) => s.token))].join('/')
  return (
    `Across ${chainsRead} I can see ${sourceSummary ? `${sourceSummary}, plus ` : ''}${strandedSummary} that can't move without gas ETH on ${gasWords} — ` +
    `${planLine} Top up any of those chains (and ${gasWords} needs a little ETH before its ${stuckSyms} can move) and ask again.${alsoEth}${notCounted}${noRouteNote}${alreadyNote}`
  )
}

/**
 * How many dollars of ETH a gas top-up delivers to a chain: 3× that chain's
 * min-send floor (signature headroom), floored at the smallest leg worth
 * quoting. Mainnet floors are real money — the sizing must say so, not
 * hide it. ONE rule, shared by the stranded rescue and the wallet page's
 * "fix my gas" action (lib/wallet-flags.ts), so the two can never quote a
 * different top-up for the same chain.
 */
export function gasTopupLegUsd(targetChainId: number, ethUsd: number): number {
  return Math.max(MIN_GAS_LEG_USD, Math.ceil((MIN_GAS_TO_SEND_ETH[targetChainId] ?? 0.001) * 3 * ethUsd * 2) / 2)
}

/**
 * A gas top-up on its own — no shortfall, no follow-up: "this chain holds
 * tokens but can't sign; put a little ETH there." The wallet page's flag
 * action (2026-09-14, Nate: "Fix my gas issue — swaps and pops in some ETH
 * on arb"). ONE leg, the exact sentence the stranded rescue's first leg
 * already uses (`Swap <amt> <token> from <donor> to ETH on <target>`), so
 * the ask lands on the cross-chain gate and the guard binds the transfer
 * to the quote like every other bridge.
 *
 * Donor ranking is by COST, not by size (the rescue picks the richest
 * because its donor also has to carry the value leg — a lone $1.50 leg
 * has no such need): an L2 ETH row first (same token, cheapest gas to
 * sign the deposit), then L2 USDC, then mainnet ETH, then mainnet USDC —
 * the first that covers the leg. Null when nothing does, or ETH is
 * unpriceable (the leg can't be sized), or the target isn't a chain NEAR
 * Intents delivers to (Robinhood Chain rides the LiFi funding grammar —
 * the caller says so by name).
 */
export function planGasTopup(params: {
  targetChainId: number
  sources: FundingSource[]
  ethUsd: number | null
}): { ask: string; donor: FundingSource; gasLegUsd: number; donorAmount: string } | null {
  const { targetChainId, sources, ethUsd } = params
  const targetWord = FUNDING_CHAIN_WORD[targetChainId]
  if (!targetWord || ethUsd === null) return null
  const gasLegUsd = gasTopupLegUsd(targetChainId, ethUsd)
  const rank = (s: FundingSource) => (s.chainId === 1 ? 2 : 0) + (s.token === 'ETH' ? 0 : 1)
  const donor = sources
    .filter((s) => s.chainId !== targetChainId && s.usd >= gasLegUsd)
    .sort((a, b) => rank(a) - rank(b) || b.usd - a.usd)[0]
  if (!donor) return null
  const donorAmount = sourceAmountFor(donor, gasLegUsd)
  return { ask: `Swap ${donorAmount} ${donor.token} from ${donor.chainWord} to ETH on ${targetWord}`, donor, gasLegUsd, donorAmount }
}

/**
 * The donor-topup rescue: gas-stranded USDC + a movable source elsewhere →
 * ONE job that unsticks and finishes. Legs: donor → ETH on the stranded
 * chain (the topup), then (when the destination is gas-short) stranded →
 * ETH on the destination, then stranded → the needed token, then the
 * follow-up. Every leg is an existing cross-chain segment — no new
 * builders, no new guards. Null when no honest rescue exists (no
 * unstickable USDC, it can't cover the need, no donor rich enough, or ETH
 * is unpriceable so the topup can't be sized) — the caller falls back to
 * the named refusal.
 */
export function planStrandedRescue(params: {
  need: FundingNeed
  needUsd: number
  gasUsd: number
  sources: FundingSource[]
  stranded: FundingSource[]
  ethUsd: number | null
}): { chips: FundingChip[]; target: FundingSource; donor: FundingSource; gasLegUsd: number } | null {
  const { need, needUsd, gasUsd, sources, stranded, ethUsd } = params
  if (ethUsd === null || needUsd <= 0) return null
  // Only a stable stuck on a NON-destination chain is rescuable this way —
  // the needed token already on the destination was subtracted from the
  // shortfall, so unsticking it cannot cover the need. A stable the follow-up
  // BUYS can't be the rescue either: unsticking it only to convert it and buy
  // it back is the round trip plannableSources refuses. And a stable with no
  // route to the destination (FUNDING_STABLES crossChain false) stays put:
  // gas would unstick it into a leg that still can't compile.
  const target = rescuableStranded(need, stranded)
    .filter((s) => s.chainId !== need.chainId || need.token.toUpperCase() !== s.token.toUpperCase())
    .sort((a, b) => b.usd - a.usd)[0]
  if (!target || target.usd < needUsd + gasUsd) return null
  const gasLegUsd = gasTopupLegUsd(target.chainId, ethUsd)
  // A chain with stranded money has no signable ETH, so every source lives
  // elsewhere — the richest one that can REACH it carries the topup. No
  // two-leg headroom applies here: the donor signs exactly ONE leg (its full
  // row is the true single-move capacity), and the target's own legs are
  // stables — their fees come out of the ETH the topup just delivered, not
  // out of the balance the second leg sells.
  const donor = [...sources].sort((a, b) => b.usd - a.usd).find((s) => s.usd >= gasLegUsd && sourceReaches(s, target.chainId))
  if (!donor) return null
  const legs: string[] = [`Swap ${sourceAmountFor(donor, gasLegUsd)} ${donor.token} from ${donor.chainWord} to ETH on ${target.chainWord}`]
  let src = target
  if (gasUsd > 0) {
    const gasLegs = fundingLegsFrom({ ...need, token: 'ETH', amountHuman: 0 }, src, 0, gasUsd)
    if (!gasLegs) return null
    legs.push(...gasLegs)
    const spent = hopCostUsd(src, need.chainId, gasUsd)
    src = { ...target, hopGas: true, balance: target.balance * (1 - spent / target.usd), usd: target.usd - spent }
  }
  // The target's own legs, conversion hop included when its token has no
  // cross-chain route of its own (the gas leg above already spent part of
  // the row, so this builds from what is left).
  const tail = fundingLegsFrom(need, src, needUsd, 0)
  if (!tail) return null
  legs.push(...tail)
  const resume = need.followupResume ? `${legs.join(', then ')}, then ${need.followupResume}` : legs.join(', then ')
  return {
    chips: [
      { label: `Unstick it (gas via ${donor.chainWord}, then ~$${usd2(Number((needUsd + gasUsd).toFixed(2)))} from ${target.chainWord})`, resume },
      { label: 'Not now', resume: 'Never mind — leave my funds where they are.' },
    ],
    target,
    donor,
    gasLegUsd,
  }
}

/**
 * A buy of ETH from a wallet whose only money is ETH. With the bought token
 * excluded (plannableSources) there is nothing left to spend, and every plan
 * the old planner drew sold ETH for USDC to buy ETH back. When that ETH sits
 * on another chain, the honest offer is the ETH itself, carried to the swap
 * chain: one cross-chain leg per source ("Swap 0.025 ETH from Arbitrum to ETH
 * on Base"). It reaches the round trip's end state with one conversion fewer,
 * and the copy calls it what it is, a move of ETH the user already owns.
 *
 * Sized to the buy's own dollars (USDC is the scan's $1 unit), not the
 * margined plan: nothing runs after the move, so there is no follow-up for a
 * fee margin to protect. One leg is a plain cross-chain ask, owned by the
 * chat's cross-chain gate, which needs NEAR Intents in the set (a chip send
 * on /chat and /i turns it on, lib/ask-apps). Several legs compile as a job.
 *
 * Null unless the buy is ETH itself (a WETH ask wants the wrapped token, and a
 * move delivers native ETH), the spend is USDC (the one spend token the scan
 * reads on every chain, so "nothing else to spend" is a fact, not a guess),
 * every holding worth naming is ETH, and ETH off the swap chain covers the buy.
 */
export function planBuyTokenMove(params: {
  need: FundingNeed
  sources: FundingSource[]
  stranded: FundingSource[]
}): { chips: FundingChip[]; legs: { source: FundingSource; amount: string }[]; moveUsd: number } | null {
  const { need, sources, stranded } = params
  const destWord = FUNDING_CHAIN_WORD[need.chainId]
  if (!destWord || need.buyToken?.toUpperCase() !== 'ETH' || need.token.toUpperCase() !== 'USDC') return null
  if (![...sources, ...stranded].every((s) => s.usd < DUST_USD || isBuyToken(need, s))) return null
  const moveUsd = Math.max(MIN_LEG_USD, Number(need.amountHuman.toFixed(2)))
  // L2 origins first (the deposit is cheaper to sign there), richest first.
  const offChain = sources
    .filter((s) => s.token === 'ETH' && s.chainId !== need.chainId && s.usd >= MIN_LEG_USD)
    .sort((a, b) => Number(a.chainId === 1) - Number(b.chainId === 1) || b.usd - a.usd)
  const legs: { source: FundingSource; amount: string }[] = []
  const single = offChain.find((s) => s.usd >= moveUsd)
  if (single) {
    legs.push({ source: single, amount: sourceAmountFor(single, moveUsd) })
  } else {
    // No one chain covers it: richest first, every leg at least the minimum
    // a solver fills (the last one may move a little more than the remainder;
    // the extra lands in the user's own wallet).
    let covered = 0
    for (const s of [...offChain].sort((a, b) => b.usd - a.usd)) {
      const want = Math.min(s.usd, Math.max(moveUsd - covered, MIN_LEG_USD))
      legs.push({ source: s, amount: sourceAmountFor(s, want) })
      covered += want
      if (covered >= moveUsd) break
    }
    if (covered < moveUsd) return null
  }
  const resume = legs.map((l) => `Swap ${l.amount} ETH from ${l.source.chainWord} to ETH on ${destWord}`).join(', then ')
  return {
    chips: [
      {
        label: single ? `Move ~$${usd2(moveUsd)} of my ETH from ${single.chainWord} to ${destWord}` : `Move ~$${usd2(moveUsd)} of my ETH to ${destWord} (${legs.length} legs)`,
        resume,
      },
      { label: 'Not now', resume: 'Never mind — leave my funds where they are.' },
    ],
    legs,
    moveUsd,
  }
}

// ── I/O: the wallet scan + the offer turn ───────────────────────────────────

export interface FundingScan {
  sources: FundingSource[]
  /** USDC that EXISTS but can't leave its chain — no gas ETH there to sign
   *  the move. Never a plannable source, but any refusal must NAME it: a
   *  scan that dropped it once told a wallet holding $20 of Base USDC
   *  "I found no movable ETH or USDC" (live 2026-07-23, four retries in
   *  five minutes on the HYPE house link). */
  stranded: FundingSource[]
  /** The ETH price the scan classified with (null = unpriceable) — the
   *  rescue planner sizes donor gas legs off it. */
  ethUsd: number | null
  /** Chain words that were actually read — the only chains any copy may
   *  make claims about. */
  readChains: string[]
  /** Chain words whose RPC reads failed (after one retry). A failed chain
   *  means "unknown", NEVER "empty" — a partial scan must not turn into a
   *  confident "you have nothing" (live 2026-07-16: a rate-limited Base RPC
   *  hid $15k of USDC). */
  failedChains: string[]
  /** Native ETH read on each chain that scanned, by chain id — what a plan
   *  that ACTS on a chain after funding it checks against DEST_GAS_FLOOR_ETH
   *  (lib/fund-routes coinFundLegs). Absent on a chain that didn't read, and
   *  on fixtures that predate it. */
  nativeEth?: Partial<Record<number, number>>
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** One chain's raw balances, as the RPC shell hands them to the classifier —
 *  and as the scenario audit (scripts/audit-funding.ts) fabricates them. */
export interface FundingBalanceRead {
  chainId: number
  chainWord: string
  nativeEth: number
  usdcBal: number
  /** FUNDING_STABLES balances on this chain, in token units. Absent on a
   *  caller that doesn't read them (lib/wallet-flags builds its reads from a
   *  wallet view that only carries ETH + USDC) — never inferred. */
  stables?: { symbol: string; balance: number }[]
}

/** The pure classification step: raw balances → movable sources + stranded
 *  funds. Extracted from the RPC scan so any wallet state is constructible
 *  in a costless dry run — the rules here are THE rules, there is no second
 *  copy. `ethUsd` null (unpriceable) skips ETH sources, matching the live
 *  scan's fail-soft. */
export function classifyFundingBalances(reads: FundingBalanceRead[], ethUsd: number | null): Pick<FundingScan, 'sources' | 'stranded'> {
  const sources: FundingSource[] = []
  const stranded: FundingSource[] = []
  for (const r of reads) {
    const canSign = r.nativeEth >= (MIN_GAS_TO_SEND_ETH[r.chainId] ?? 0.001)
    if (r.usdcBal > 0 && canSign) {
      sources.push({ chainId: r.chainId, chainWord: r.chainWord, token: 'USDC', balance: r.usdcBal, usd: r.usdcBal })
    } else if (r.usdcBal >= DUST_USD) {
      stranded.push({ chainId: r.chainId, chainWord: r.chainWord, token: 'USDC', balance: r.usdcBal, usd: r.usdcBal })
    }
    // Other stables the chain holds (USDT, DAI) — same rules as USDC, plus
    // the measured cross-chain capability of that exact symbol on that exact
    // chain (FUNDING_STABLES). A stable pegged to the dollar is worth its
    // balance; none of ours has ever needed a price probe to be honest.
    for (const st of r.stables ?? []) {
      const spec = (FUNDING_STABLES[r.chainId] ?? []).find((x) => x.symbol.toUpperCase() === st.symbol.toUpperCase())
      if (!spec || !(st.balance > 0)) continue
      const row: FundingSource = {
        chainId: r.chainId,
        chainWord: r.chainWord,
        token: spec.symbol,
        balance: st.balance,
        usd: st.balance,
        crossChain: spec.crossChain,
        hopGas: r.nativeEth >= (MIN_GAS_TO_HOP_ETH[r.chainId] ?? 0.003),
      }
      if (canSign) sources.push(row)
      else if (st.balance >= DUST_USD) stranded.push(row)
    }
    const movableEth = r.nativeEth - (GAS_RESERVE_ETH[r.chainId] ?? 0.002)
    if (ethUsd !== null && movableEth > 0) {
      sources.push({ chainId: r.chainId, chainWord: r.chainWord, token: 'ETH', balance: movableEth, usd: movableEth * ethUsd, heldUsd: r.nativeEth * ethUsd })
    } else if (ethUsd !== null && r.nativeEth * ethUsd >= DUST_USD) {
      // Sub-reserve ETH: real money that can't clear the chain's keep-back —
      // never plannable, but a refusal must name it ($2 on mainnet answered
      // Nate's "would it move that to Base?" probe with silence, 2026-07-23).
      stranded.push({ chainId: r.chainId, chainWord: r.chainWord, token: 'ETH', balance: r.nativeEth, usd: r.nativeEth * ethUsd })
    }
  }
  return { sources, stranded }
}

/** Read movable ETH + USDC across the scan chains, one retry per chain.
 *  Throws only when NOTHING was readable. */
export async function scanFundingSources(user: string): Promise<FundingScan> {
  const ethProbe = await usdPerToken(8453, 'ETH').catch(() => null)
  const reads: FundingBalanceRead[] = []
  const readChains: string[] = []
  const failedChains: string[] = []
  await Promise.all(
    FUNDING_SCAN_CHAINS.map(async (chainId) => {
      const chain = chainById(chainId)
      const client = publicClientFor(chainId)
      const usdc = chain?.tokens.USDC
      const word = FUNDING_CHAIN_WORD[chainId]
      if (!chain || !client || !usdc) return
      // The extra stables this chain can actually offer, resolved to a
      // CONTRACT from the registry — a symbol the registry doesn't carry is
      // skipped, never guessed at.
      const extra = (FUNDING_STABLES[chainId] ?? [])
        .map((spec) => ({ spec, tok: chain.tokens[spec.symbol.toUpperCase()] }))
        .filter((x): x is { spec: FundingStable; tok: AppChainToken } => !!x.tok)
      const read = () =>
        Promise.all([
          client.getBalance({ address: user as `0x${string}` }),
          client.readContract({ address: usdc.address, abi: erc20Abi, functionName: 'balanceOf', args: [user as `0x${string}`] }),
          ...extra.map((x) =>
            client
              .readContract({ address: x.tok.address, abi: erc20Abi, functionName: 'balanceOf', args: [user as `0x${string}`] })
              // One stable's read failing must never blank the chain: the
              // ETH + USDC answer is still true, the extra row just stays
              // unknown (and unknown is never "you have nothing").
              .catch(() => null),
          ),
        ])
      try {
        const [nativeWei, usdcAtoms, ...extraAtoms] = await read().catch(async () => {
          await sleep(400) // public RPCs rate-limit in bursts — one retry
          return read()
        })
        readChains.push(word)
        const stables = extra
          .map((x, i) => ({ symbol: x.spec.symbol, atoms: extraAtoms[i] as bigint | null, decimals: x.tok.decimals }))
          .filter((x) => x.atoms !== null && x.atoms > BigInt(0))
          .map((x) => ({ symbol: x.symbol, balance: Number(formatUnits(x.atoms as bigint, x.decimals)) }))
        reads.push({
          chainId,
          chainWord: word,
          nativeEth: Number(formatEther(nativeWei as bigint)),
          usdcBal: Number(formatUnits(usdcAtoms as bigint, usdc.decimals)),
          ...(stables.length > 0 ? { stables } : {}),
        })
      } catch {
        failedChains.push(word)
      }
    }),
  )
  if (readChains.length === 0) throw new Error('no funding-scan chain was readable')
  const ethUsd = ethProbe?.usd ?? null
  const nativeEth: Partial<Record<number, number>> = Object.fromEntries(reads.map((r) => [r.chainId, r.nativeEth]))
  return { ...classifyFundingBalances(reads, ethUsd), ethUsd, readChains, failedChains, nativeEth }
}

export interface FundingOfferTurn {
  reply: string
  clarify: { question: string; options: { label: string; resume: string }[] }
  buildPath: string
}

/** What an honest refusal SAW, for a caller that adds a door to it (the card
 *  on-ramp, lib/swap-shortfall). The refusal text stays the answer; these are
 *  the facts behind it, so the door is decided on the same numbers the copy
 *  was written from. Only ever produced over a COMPLETE scan: a partial one
 *  falls through before any refusal exists. */
export interface FundingRefusalFacts {
  /** Dollars the smallest plan moves, gas leg included — what a door must fund. */
  needUsd: number
  /** The destination gas leg inside needUsd: dollars of ETH the plan delivers
   *  so the destination can sign the follow-up (0 when it already can). A door
   *  that delivers ETH onto the destination chain pays that gas with the
   *  delivery itself, so it leaves the leg out of its sizing
   *  (lib/layer-shortfall). */
  gasUsd: number
  /** The chains that were read, joined for copy ("Base, Arbitrum and Ethereum"). */
  chainsRead: string
  /** Nothing worth naming on any scanned chain — movable and stranded together
   *  under a dust line. The one state where "no ETH or USDC here" is true. */
  empty: boolean
  /** Gas-stranded USDC covers the plan by itself (strandedCoversPlan): the fix
   *  is a dollar of ETH on the stuck chain, never a card purchase. */
  strandedCovers: boolean
}

/**
 * The whole move: price the shortfall, scan the wallet, plan the chips.
 * Returns the offer turn, `{ insufficient, ...facts }` when the wallet
 * genuinely can't cover it (the honest-refusal text plus what it saw), or
 * null when the scan/price is unavailable — the caller falls through to its
 * existing (fail-closed) path.
 */
export async function offerFundingPlan(params: {
  user: string
  need: FundingNeed
  trace?: (event: unknown) => void
}): Promise<FundingOfferTurn | ({ insufficient: string } & FundingRefusalFacts) | null> {
  const { user, need } = params
  const trace = params.trace ?? (() => {})
  const destChain = chainById(need.chainId)
  // amountHuman 0 is a GAS-ONLY probe: the token need is covered on the
  // destination, but the follow-up action may still be gas-stranded there.
  if (!destChain || !FUNDING_CHAIN_WORD[need.chainId] || !(need.amountHuman >= 0)) return null

  let tokenUsd: number | null = null
  try {
    const probe = (await usdPerToken(need.chainId, need.token)) ?? (await usdPerToken(8453, need.token))
    tokenUsd = probe?.usd ?? null
  } catch {
    tokenUsd = null
  }
  if (!tokenUsd) {
    trace({ type: 'note', level: 'warn', label: `funding layer: couldn't price ${need.token} to size the plan — falling through` })
    return null
  }

  let scan: FundingScan
  try {
    scan = await scanFundingSources(user)
  } catch {
    trace({ type: 'note', level: 'warn', label: 'funding layer: wallet scan unavailable — falling through' })
    return null
  }

  // Destination gas: funds that land where the wallet can't pay for the
  // follow-up action are stranded, not delivered — when the needed token
  // isn't the gas token itself, a short destination wallet gets a gas leg.
  // (ETH needs carry their own gas via the caller's buffer.) An unreadable
  // balance or unpriceable ETH means the plan can't be made honest → fall
  // through to the normal fail-closed build.
  let gasUsd = 0
  if (need.token.toUpperCase() !== 'ETH') {
    try {
      const destClient = publicClientFor(need.chainId)
      if (!destClient) return null
      const nativeWei = await destClient.getBalance({ address: user as `0x${string}` })
      const nativeEth = Number(formatEther(nativeWei))
      if (destGasShortEth(need.chainId, nativeEth) > 0) {
        const ethProbe = await usdPerToken(8453, 'ETH').catch(() => null)
        if (!ethProbe) {
          trace({ type: 'note', level: 'warn', label: 'funding layer: destination needs a gas leg but ETH is unpriceable — falling through' })
          return null
        }
        gasUsd = destGasLegUsd(need.chainId, nativeEth, ethProbe.usd)
      }
    } catch {
      trace({ type: 'note', level: 'warn', label: "funding layer: couldn't read the destination gas balance — falling through" })
      return null
    }
  }

  const needUsd = need.amountHuman > 0 ? fundingPlanUsd(need.amountHuman, tokenUsd) : 0
  // Token covered AND gas covered — nothing to fund; the caller proceeds.
  if (needUsd === 0 && gasUsd === 0) return null
  // A flexible need's floor, priced the same way the plan is: the smallest
  // move still worth making (0 = any arrival helps the follow-up).
  const flexMinUsd =
    typeof need.flexMinAmountHuman === 'number'
      ? need.flexMinAmountHuman > 0
        ? fundingPlanUsd(need.flexMinAmountHuman, tokenUsd)
        : 0
      : undefined
  const decision = decideFundingTurn({ need, needUsd, gasUsd, scan, destChainName: destChain.name, flexMinUsd, trace })
  if (decision.kind === 'fallthrough') return null
  if (decision.kind === 'refusal') return { insufficient: decision.insufficient, ...decision.facts }
  return decision.turn
}

/** What the funding layer decided to do with a priced shortfall. */
export type FundingDecision =
  | { kind: 'offer'; turn: FundingOfferTurn }
  | { kind: 'refusal'; insufficient: string; facts: FundingRefusalFacts }
  | { kind: 'fallthrough'; reason: string }

/**
 * The pure decision core of `offerFundingPlan`: priced need + scan result →
 * offer / honest refusal / fall-through. No RPC, no pricing — everything
 * I/O-shaped arrives as arguments, so the scenario audit
 * (scripts/audit-funding.ts) can drive the REAL decision logic across
 * fabricated wallet states.
 */
export function decideFundingTurn(params: DecideFundingParams): FundingDecision {
  const { need, needUsd, gasUsd, scan, destChainName } = params
  const trace = params.trace ?? (() => {})
  // A dollar stable the bridge cannot land on this chain (USDT on Base): every
  // cross-chain leg the planner would write ends in a token 1Click does not
  // list, so the chips could never build. Three honest answers, in order.
  if (need.amountHuman > 0 && isDollarSymbol(need.token) && !canDeliver(need.chainId, need.token)) {
    const TOKEN = need.token.toUpperCase()
    // 1. Money already ON the chain converts where it sits, as before. Other
    //    chains' rows are marked as having no leg to here, so they are named
    //    in a refusal and never planned.
    const localSources = scan.sources.map((s) => (s.chainId === need.chainId ? s : { ...s, crossChain: false, hopGas: false }))
    if (planFundingChips(need, needUsd, localSources, gasUsd).kind !== 'offer') {
      // 2. A swap whose whole sell is elsewhere: the same dollars, swapped
      //    straight across into what it buys. One leg, no follow-up.
      const direct = planDirectStableSwap(need, scan.sources)
      if (direct) {
        trace({
          type: 'status',
          label: `funding layer claimed the turn: ${TOKEN} has no bridge onto ${destChainName} — offering the swap straight across instead (${direct.chips[0].resume})`,
        })
        return {
          kind: 'offer',
          turn: {
            reply:
              `**We can make this happen.** You're holding ${direct.sourceSummary} — none of it is ${TOKEN} on ${destChainName}, and ${TOKEN} can't be bridged onto ${destChainName}. ` +
              `${direct.buy} can be delivered there, so I'll swap it straight across: ${direct.amount} ${direct.source.token} from ${direct.source.chainWord} in, ${direct.buy} out on ${destChainName} (NEAR Intents, delivered to your own address). One step, built and guard-checked when it's your turn to sign.`,
            clarify: { question: `Swap it straight across?`, options: direct.chips },
            buildPath: 'native-funding-offer',
          },
        }
      }
      // 3. Bring USDC over instead: a swap spends it as USDC, anything else
      //    converts it to the stable on arrival.
      const via = viaUsdcNeed(need, scan)
      if (via) {
        trace({ type: 'note', level: 'info', label: `funding layer: ${TOKEN} has no bridge onto ${destChainName} — planning USDC there instead (${via.spendsUsdc ? 'the swap spends it as USDC' : `converted to ${TOKEN} on arrival`})` })
        const decided = decideDeliverableTurn({ ...params, need: via.need, needUsd: via.needUsd })
        const note = `${TOKEN} can't be bridged onto ${destChainName}, so this brings USDC over and ${via.spendsUsdc ? 'spends that instead, a dollar for a dollar' : `converts it to ${TOKEN} there`}.`
        if (decided.kind === 'offer') return { kind: 'offer', turn: { ...decided.turn, reply: `${decided.turn.reply} ${note}` } }
        if (decided.kind === 'refusal') return { ...decided, insufficient: `${TOKEN} can't be bridged onto ${destChainName}, so I priced it as USDC brought over instead. ${decided.insufficient}` }
        return decided
      }
    }
    return decideDeliverableTurn({ ...params, scan: { ...scan, sources: localSources } })
  }
  return decideDeliverableTurn(params)
}

interface DecideFundingParams {
  need: FundingNeed
  needUsd: number
  gasUsd: number
  scan: Pick<FundingScan, 'sources' | 'stranded' | 'ethUsd' | 'readChains' | 'failedChains'>
  destChainName: string
  /** Priced floor for a flexible need (see FundingNeed.flexMinAmountHuman) —
   *  set only when the follow-up sizes itself to whatever arrives. */
  flexMinUsd?: number
  trace?: (event: unknown) => void
}

/**
 * The swap straight across: a stable sell whose token cannot land on the swap
 * chain, bought into a token that can. `Swap 100 USDT from Ethereum to ETH on
 * Base` is ONE NEAR Intents leg and exactly what "Swap 100 USDT for ETH on
 * Base" meant from a wallet whose USDT is on Ethereum. Sized at the sell the
 * user typed (a stable is its dollars), from one source that covers it: no
 * funding margin, since nothing has to arrive short of a follow-up.
 * Null when the need is no such swap or no single source covers it.
 */
export function planDirectStableSwap(
  need: FundingNeed,
  sources: FundingSource[],
): { chips: FundingChip[]; source: FundingSource; amount: string; buy: string; sourceSummary: string } | null {
  const sellUsd = Number(need.stableSell?.amountHuman)
  const buy = need.buyToken?.toUpperCase()
  if (!need.stableSell || !buy || !(sellUsd >= MIN_LEG_USD)) return null
  if (buy === need.token.toUpperCase() || !canDeliver(need.chainId, buy)) return null
  const dest = FUNDING_CHAIN_WORD[need.chainId]
  if (!dest) return null
  // Rows that ride a leg of their own, off the swap chain, and are not the
  // token being bought. Same ranking as every plan: the asked token first.
  const ranked = rankFundingSources(
    need,
    sources.filter((s) => s.usd >= DUST_USD && s.chainId !== need.chainId && s.crossChain !== false && !isBuyToken(need, s)),
  )
  const source = ranked.find((s) => s.usd >= sellUsd)
  if (!source) return null
  const sameToken = source.token.toUpperCase() === need.token.toUpperCase()
  // The user's own number when it is their own token; priced otherwise.
  const amount = sameToken ? need.stableSell.amountHuman : sourceAmountFor(source, sellUsd)
  const chips: FundingChip[] = [
    {
      label: `Swap it across (${amount} ${source.token} on ${source.chainWord} → ${buy} on ${dest})`,
      resume: `Swap ${amount} ${source.token} from ${source.chainWord} to ${buy} on ${dest}`,
    },
  ]
  // The same trade where the money already sits: no bridge at all. Offered
  // when the row IS the asked token and the buy token is one this file has
  // measured on that chain.
  if (sameToken && canDeliver(source.chainId, buy)) {
    chips.push({ label: `Swap on ${source.chainWord} instead`, resume: `Swap ${amount} ${source.token} for ${buy} on ${source.chainWord}` })
  }
  chips.push({ label: 'Not now', resume: 'Never mind — leave my funds where they are.' })
  return { chips, source, amount, buy, sourceSummary: ranked.slice(0, 4).map(sourceWords).join(', ') }
}

/**
 * The same need, restated in USDC: what to plan when the needed stable cannot
 * be bridged onto the chain and no swap straight across exists.
 *  - A swap whose whole sell is missing (stableSell) spends USDC instead of
 *    the stable it named: `swap 100 USDC for UNI on Base`.
 *  - Anything else gets the stable itself: USDC lands, converts on the
 *    chain's own venue (1% over, for the spread), then the follow-up runs.
 * Null when neither is honest: a follow-up that BUYS USDC would sell the USDC
 * it just received, and a chain with no venue cannot convert.
 */
export function viaUsdcNeed(
  need: FundingNeed,
  scan: Pick<FundingScan, 'sources' | 'stranded'>,
): { need: FundingNeed; needUsd: number; spendsUsdc: boolean } | null {
  const dest = FUNDING_CHAIN_WORD[need.chainId]
  if (!dest || need.buyToken?.toUpperCase() === 'USDC') return null
  const TOKEN = need.token.toUpperCase()
  if (need.stableSell && need.buyToken) {
    const sell = Number(need.stableSell.amountHuman)
    if (!(sell > 0)) return null
    // USDC already on the chain counts toward the sell, as any need's does.
    const there = [...scan.sources, ...scan.stranded]
      .filter((s) => s.chainId === need.chainId && s.token.toUpperCase() === 'USDC')
      .reduce((a, s) => a + s.balance, 0)
    const short = Number(Math.max(0, sell - there).toFixed(6))
    if (short <= 0) return null
    const { stableSell: _spent, ...rest } = need
    return {
      need: { ...rest, token: 'USDC', amountHuman: short, followupResume: `swap ${need.stableSell.amountHuman} USDC for ${need.buyToken.toUpperCase()} on ${dest}` },
      needUsd: fundingPlanUsd(short, 1),
      spendsUsdc: true,
    }
  }
  if (!chainById(need.chainId)?.uniswap) return null
  const convert = Math.ceil(need.amountHuman * (1 + CONVERT_HOP_BPS / 10_000) * 100) / 100
  const { stableSell: _unused, ...rest } = need
  return {
    need: {
      ...rest,
      token: 'USDC',
      amountHuman: convert,
      followupResume: [`swap ${convert} USDC for ${TOKEN} on ${dest}`, need.followupResume].filter(Boolean).join(', then '),
    },
    needUsd: fundingPlanUsd(convert, 1),
    spendsUsdc: false,
  }
}

/** The decision for a need whose token CAN land on its chain (or whose
 *  sources were already narrowed to the chain itself). */
function decideDeliverableTurn(params: DecideFundingParams): FundingDecision {
  const { need, needUsd, gasUsd, scan, destChainName, flexMinUsd } = params
  const trace = params.trace ?? (() => {})
  const plan = planFundingChips(need, needUsd, scan.sources, gasUsd)

  if (plan.kind === 'short') {
    // A shortfall claim is only honest over chains that were actually read —
    // when any chain's scan failed, "you have nothing there" may be a lie
    // (a rate-limited RPC once hid $15k), so fall through instead.
    if (scan.failedChains.length > 0) {
      trace({
        type: 'note',
        level: 'warn',
        label: `funding layer: sources look short but ${scan.failedChains.join('/')} didn't scan — falling through rather than claiming an empty wallet`,
      })
      return { kind: 'fallthrough', reason: 'partial scan' }
    }
    // Before refusing: gas-stranded USDC + a donor elsewhere = a one-job
    // rescue, not a wall. (The refusal below still names stranded funds
    // when no honest rescue exists.)
    const rescue = planStrandedRescue({ need, needUsd, gasUsd, sources: scan.sources, stranded: scan.stranded, ethUsd: scan.ethUsd })
    if (rescue) {
      trace({
        type: 'status',
        label: `funding layer claimed the turn: ~$${usd2(Number(rescue.target.usd.toFixed(2)))} ${rescue.target.token} gas-stranded on ${rescue.target.chainWord} — offering a donor topup via ${rescue.donor.chainWord} (~$${usd2(rescue.gasLegUsd)} gas leg)`,
      })
      return {
        kind: 'offer',
        turn: {
          reply:
            `**We can make this happen.** Your ~$${usd2(Number(rescue.target.usd.toFixed(2)))} of ${rescue.target.token} on ${rescue.target.chainWord} is real — ${rescue.target.chainWord} just has no ETH to sign the move with. ` +
            `One job fixes it: a sliver of your ${rescue.donor.chainWord} ${rescue.donor.token} covers ${rescue.target.chainWord} gas, then the ${rescue.target.token} moves over${gasUsd > 0 ? `, ${destChainName} gas gets topped up,` : ''}${need.followupResume ? ` and ${need.actionLabel} finishes` : ''} — every step built and guard-checked when it's your turn to sign.` +
            (need.followupResume ? '' : ` Once it settles, ask again and I'll build ${need.actionLabel} with the funds in place.`),
          clarify: { question: `Unstick the ${rescue.target.chainWord} ${rescue.target.token}?`, options: rescue.chips },
          buildPath: 'native-funding-offer',
        },
      }
    }
    // Flexible follow-ups ("stake all my ETH") size themselves to whatever
    // arrives — so a wallet that can't fund the FULL ask still gets a plan
    // moving what it CAN fund, as long as that clears the priced floor.
    // Only over a complete scan: a partial read could lowball a wallet
    // whose money hid behind a failed RPC. (Live 2026-07-23: "Stake 0.05
    // ETH with Lido" walled a wallet holding $28 of movable funds that a
    // smaller stake would have used happily.)
    if (typeof flexMinUsd === 'number' && scan.failedChains.length === 0) {
      const movable = plannableSources(need, scan.sources)
      // Promisable capacity, not the raw movable sum: a downsized plan sized
      // to an ETH row's whole balance strands at its own second leg exactly
      // like a full-size one.
      const capacity = promisableCapacityUsd(movable, gasUsd > 0, need.chainId)
      const downNeedUsd = Math.floor((capacity - gasUsd) * 2) / 2
      if (downNeedUsd >= Math.max(flexMinUsd, FUNDING_MIN_PLAN_USD) && downNeedUsd < needUsd) {
        const downPlan = planFundingChips(need, downNeedUsd, scan.sources, gasUsd)
        if (downPlan.kind === 'offer') {
          // Lead with what the move IS — "just enough" would misread here.
          const first = downPlan.chips[0]
          const via = first.label.match(/\(([^)]+)\)\s*$/)?.[1] ?? `~$${usd2(downNeedUsd)}`
          const chips = [{ label: `Move what I've got (${via})`, resume: first.resume }, ...downPlan.chips.slice(1).filter((c) => c.label !== 'Not now')]
          trace({
            type: 'status',
            label: `funding layer claimed the turn: ${need.actionLabel} wants ~$${usd2(needUsd + gasUsd)} but the wallet funds ~$${usd2(downNeedUsd + gasUsd)} — offering the smaller move (flexible follow-up sizes itself to the arrival)`,
          })
          return {
            kind: 'offer',
            turn: {
              reply:
                `**We can make this happen — with what you're holding.** The full plan for ${need.actionLabel} moves ~$${usd2(needUsd + gasUsd)} and you're holding ${downPlan.sourceSummary} — ` +
                `so I'll move ~$${usd2(downNeedUsd + gasUsd)} instead and ${need.actionLabel} sizes itself to what lands${gasUsd > 0 ? ` (a little ETH for ${destChainName} gas included)` : ''}. ` +
                `One job, every step built and guard-checked when it's your turn to sign. Top up any chain first if you'd rather run the full amount.`,
              clarify: { question: `Run it with what's there?`, options: chips.slice(0, 3).concat([{ label: 'Not now', resume: 'Never mind — leave my funds where they are.' }]) },
              buildPath: 'native-funding-offer',
            },
          }
        }
      }
    }
    // A buy of ETH from a wallet holding nothing but ETH: the old plan sold it
    // to buy it back. ETH on another chain moves instead (planBuyTokenMove);
    // ETH already on the swap chain falls to the refusal, which names it.
    const move = planBuyTokenMove({ need, sources: scan.sources, stranded: scan.stranded })
    if (move) {
      const held = [...scan.sources, ...scan.stranded].filter((s) => s.usd >= DUST_USD)
      const heldUsd = Number(held.reduce((a, s) => a + s.usd, 0).toFixed(2))
      const fromWords = [...new Set(move.legs.map((l) => l.source.chainWord))].join(' and ')
      trace({
        type: 'status',
        label: `funding layer claimed the turn: ${need.actionLabel} buys ETH and the wallet's only money is ~$${usd2(heldUsd)} of ETH — no round trip through ${need.token.toUpperCase()}; offering ${move.legs.length} cross-chain move(s) of the ETH itself (~$${usd2(move.moveUsd)} from ${fromWords} to ${destChainName})`,
      })
      return {
        kind: 'offer',
        turn: {
          reply:
            `**You already hold ETH** — ${held.map((s) => `~$${usd2(Number(s.usd.toFixed(2)))} of ETH on ${s.chainWord}`).join(', ')}. ` +
            `ETH is what ${need.actionLabel} gets you, so I won't sell it for ${need.token.toUpperCase()} just to buy it back (two conversions and two fees to end with the same ETH). ` +
            `If you want ~$${usd2(move.moveUsd)} of it on ${destChainName}, ${move.legs.length === 1 ? 'one move' : `${move.legs.length} moves`} from ${fromWords} ${move.legs.length === 1 ? 'brings' : 'bring'} it over (NEAR Intents, delivered to your own address). ` +
            `That moves ETH you already own; it doesn't buy more. To add ETH, send USDC to this wallet on any of ${scan.readChains.join(', ').replace(/, ([^,]*)$/, ' or $1')} and ask again.`,
          clarify: { question: `Move your ETH to ${destChainName} instead?`, options: move.chips },
          buildPath: 'native-funding-offer',
        },
      }
    }
    const chainsRead = scan.readChains.join(', ').replace(/, ([^,]*)$/, ' and $1')
    // Short ONLY because of the ETH two-leg headroom: the wallet's movable
    // total covers the plan on paper, but a gas-included plan can't promise
    // the fee it has to pay first. The copy owes the user that sentence.
    const promisable = promisableCapacityUsd(plannableSources(need, scan.sources), gasUsd > 0, need.chainId)
    const headroomShort = gasUsd > 0 && plan.totalUsd >= plan.needUsd && promisable < plan.needUsd
    // What the wallet holds of the token being bought: never counted, always named.
    const heldBuy = scan.sources.filter((s) => s.usd >= DUST_USD && isBuyToken(need, s))
    // Movable money with no leg to this destination — named with its reason.
    const unroutable = unroutableSources(need, scan.sources)
    // The needed token already sitting on the destination: excluded from the
    // plan on purpose (the caller subtracted it), so it must be in the words.
    const alreadyThere = [...scan.sources, ...scan.stranded].filter(
      (s) => s.usd >= DUST_USD && s.chainId === need.chainId && s.token.toUpperCase() === need.token.toUpperCase() && !isBuyToken(need, s),
    )
    trace({
      type: 'note',
      level: 'warn',
      label:
        `funding layer: ${need.actionLabel} needs ~$${plan.needUsd} moved but the wallet holds ~$${plan.totalUsd} movable across ${chainsRead}` +
        (heldBuy.length > 0 ? ` (+ ${heldBuy.map((s) => `$${usd2(Number(s.usd.toFixed(2)))} ${s.token}·${s.chainWord}`).join('/')} not counted — ${need.buyToken?.toUpperCase()} is what ${need.actionLabel} buys)` : '') +
        (unroutable.length > 0 ? ` (+ ${unroutable.map((s) => `$${usd2(Number(s.usd.toFixed(2)))} ${s.token}·${s.chainWord}`).join('/')} with no cross-chain route to ${destChainName} — named, not planned)` : '') +
        (headroomShort ? ` (only ~$${promisable} of it promisable — a gas-included ETH plan keeps its own leg-1 fee back)` : '') +
        (scan.stranded.length > 0
          ? ` (+ $${usd2(Number(scan.stranded.reduce((a, s) => a + s.usd, 0).toFixed(2)))} gas-stranded/sub-reserve on ${scan.stranded.map((s) => `${s.token}·${s.chainWord}`).join('/')}) — naming it`
          : '') +
        ' — honest refusal',
    })
    return {
      kind: 'refusal',
      insufficient: shortRefusalCopy({
        chainsRead,
        need,
        heldBuy,
        needUsd: plan.needUsd,
        sourceSummary: plan.sourceSummary,
        stranded: scan.stranded,
        movableTotalUsd: plan.totalUsd,
        unroutable,
        alreadyThere,
        ...(headroomShort ? { promisableUsd: promisable } : {}),
      }),
      facts: {
        needUsd: plan.needUsd,
        gasUsd,
        chainsRead,
        // Every row the scan kept, movable or stranded — including the needed
        // token already on the destination, which the plan excludes but the
        // wallet still holds. Dust under DUST_USD is nothing to name.
        empty: [...scan.sources, ...scan.stranded].reduce((a, s) => a + s.usd, 0) < DUST_USD,
        strandedCovers: strandedCoversPlan(need, plan.needUsd, scan.stranded, plan.totalUsd),
      },
    }
  }

  trace({
    type: 'status',
    label: `funding layer claimed the turn: ${need.token} short on ${destChainName} for ${need.actionLabel} — offering ${plan.chips.length - 1} funding path(s) (~$${plan.needUsd} needed, NEAR Intents legs)`,
  })
  return {
    kind: 'offer',
    turn: {
      reply:
        `**We can make this happen.** You're holding ${plan.sourceSummary} — ${need.actionLabel} just needs ${needUsd === 0 ? `a little ETH on ${destChainName} for gas` : `more ${need.token.toUpperCase()} on ${destChainName} than the wallet has there yet`}. ` +
        `${plan.chips[0]?.resume.toLowerCase().startsWith('swap') && plan.chips[0].resume.toLowerCase().includes(` for ${need.token.toLowerCase()} on `) ? `I can convert it right there on ${destChainName} (own-wallet venue swap, no bridge)` : 'I can move it over (NEAR Intents, delivered to your own address)'}${gasUsd > 0 ? `, drop in a little ETH so ${destChainName} gas is covered,` : ''} and finish ${need.actionLabel} — one job, every step built and guard-checked when it's your turn to sign.`,
      clarify: { question: `Fund it from what you're holding?`, options: plan.chips },
      buildPath: 'native-funding-offer',
    },
  }
}

// ── The generic fallback: ANY MCP's balance refusal → a funding offer ────────
// User-added MCPs have no native layer, but their build tools refuse with
// recognizable shapes ("Insufficient balance: this needs 20.000000 USDC but
// the wallet holds 3.000000 USDC", "not enough ETH on Ethereum", …). When a
// tool-call failure names a token, a plannable chain, and readable amounts,
// the turn can still end with chips instead of a wall. Bridge-only chips
// (empty followup) — the custom action can't compile as a job step, so the
// user re-asks once the funds land; the reply says exactly that.

const SHORTFALL_TRIGGER_RE = /\binsufficient\b|\bnot enough\b|\bholds only\b|\bbalance too low\b|\btop up\b/i
const TOKEN_SYM = '[A-Z]{2,6}|[A-Z][a-z]?ETH'
// "needs 20 USDC" / "requires ~20.5 USDC" / "staking 0.0002 ETH" / "bridging 1 ETH" / "this needs 20.000000 USDC"
const NEEDED_RE = new RegExp(`\\b(?:needs?|requires?|swapping|staking|bridging|sending|supplying|repaying|depositing|short)\\s+~?\\$?(\\d+(?:\\.\\d+)?)\\s*(${TOKEN_SYM})\\b`)
// The bare-amount fallback ("Insufficient USDG: swapping 5 but …") — only
// consulted when the trigger itself named the token, so the number can
// stand alone without ambiguity about whose unit it is.
const NEEDED_BARE_RE = /\b(?:needs?|requires?|swapping|staking|bridging|sending|supplying|repaying|depositing|short)\s+~?\$?(\d+(?:\.\d+)?)\b/
// "holds 3.000000 USDC" / "wallet holds only 0 ETH" / "has 3 USDC" / "you have 3 USDC"
const HELD_RE = new RegExp(`\\b(?:holds?|have|has)\\s+(?:only\\s+)?~?\\$?(\\d+(?:\\.\\d+)?)\\s*(${TOKEN_SYM})?\\b`)
// "insufficient USDC" / "Insufficient USDG" / "not enough ETH" — the token
// when NEEDED_RE misses. Case-insensitive on the trigger words only; the
// captured symbol is re-validated as a real uppercase token in code (the
// live 2026-07-17 refusal opened with a capital I and silently missed).
const TRIGGER_TOKEN_RE = new RegExp(`\\b(?:insufficient|not enough)\\s+(?:balance\\s+of\\s+)?(${TOKEN_SYM})\\b`, 'i')
const TOKEN_SYM_STRICT_RE = /^(?:[A-Z]{2,6}|[A-Z][a-z]?ETH)$/
const CHAIN_HINT_RE = new RegExp(
  String.raw`\bon\s+(${chainAlt(['base', 'ethereum', 'arbitrum', 'optimism', 'robinhood', 'arc'])}|arbitrum\s+one)\b`,
  'i',
)

const CHAIN_HINT_IDS: Record<string, number> = {
  base: 8453,
  arbitrum: 42161,
  'arbitrum one': 42161,
  arb: 42161,
  ethereum: 1,
  'eth mainnet': 1,
  mainnet: 1,
  robinhood: 4663,
  'robinhood chain': 4663,
  arc: 5042,
  'arc chain': 5042,
  'arc network': 5042,
}

export interface DetectedShortfall {
  chainId: number
  token: string
  /** needed − held (held 0 when unreadable), in token units. */
  shortfall: number
}

/**
 * Read a balance-refusal out of an arbitrary tool error. Conservative on
 * purpose: no trigger word, no token, no PLANNABLE chain, or no positive
 * shortfall → null (the failure surfaces as-is). The chain must be named —
 * guessing where a stranger MCP wanted funds is how money gets stranded.
 * The ONE inference allowed: a USDG shortfall with no chain named is
 * Robinhood Chain — USDG exists nowhere else in the registry (live
 * 2026-07-17: the robinhood MCP's "Insufficient USDG" refusal named no
 * chain and a funded wallet hit a wall).
 */
export function detectBalanceShortfall(text: string): DetectedShortfall | null {
  if (!text || !SHORTFALL_TRIGGER_RE.test(text)) return null

  const triggerRaw = text.match(TRIGGER_TOKEN_RE)?.[1] ?? null
  const triggerToken = triggerRaw && TOKEN_SYM_STRICT_RE.test(triggerRaw) ? triggerRaw : null
  const needed = text.match(NEEDED_RE)
  // The bare-amount form is only trusted when the trigger named the token.
  const neededBare = triggerToken ? text.match(NEEDED_BARE_RE) : null
  const token = needed?.[2] ?? triggerToken
  const neededAmt = needed ? Number(needed[1]) : neededBare ? Number(neededBare[1]) : null
  if (!token || neededAmt === null) return null

  const chainHint = text.match(CHAIN_HINT_RE)
  const chainId = chainHint
    ? CHAIN_HINT_IDS[canonicalChainWord(chainHint[1]) ?? chainHint[1].toLowerCase().replace(/\s+/g, ' ')]
    : token.toUpperCase() === 'USDG'
      ? 4663
      : undefined
  if (!chainId || !(FUNDING_CHAIN_WORD[chainId] || isLifiFundedChain(chainId))) return null

  const held = text.match(HELD_RE)
  // A held-match naming a DIFFERENT token is someone else's number.
  const heldAmt = held && (!held[2] || held[2].toUpperCase() === token.toUpperCase()) ? Number(held[1]) : 0
  const shortfall = Number((neededAmt - heldAmt).toFixed(8))
  if (!Number.isFinite(shortfall) || shortfall <= 0) return null
  return { chainId, token: token.toUpperCase(), shortfall }
}

export interface GenericFundingFallback {
  offer: FundingOfferTurn | null
  /** Synthesis-context block explaining what's attached / what was seen. */
  contextBlock: string
  /** The failure this fallback claimed — its "TOOL CALL FAILED" context
   *  block gets softened (softenClaimedFailureBlock) so the model isn't
   *  simultaneously ordered to announce a failure and to frame the plan. */
  claimed?: string
}

// The 2026-07-22 headline fix: with only "TOOL CALL FAILED … tell the user it
// failed" in context, the house model titled a fundable shortfall "❌ Swap
// failed" over a perfectly good set of funding chips. Every funding-offer
// context block now carries this mandatory framing.
const TONE_DIRECTIVE =
  `TONE (mandatory): this is a "here's the plan" moment, NOT an error report. Nothing was attempted on-chain, nothing failed, nothing was lost — the build stopped at a pre-flight balance check. ` +
  `Never open with failure framing: no ❌, no red-X imagery, no "failed"/"error"/"insufficient" headlines. ` +
  `Open with what happens NEXT (e.g. "**We can make this happen** — …" naming what they hold), then ONE line on what's short, then what the chips/plan do.`

/**
 * Replace a claimed failure's "### <name> — TOOL CALL FAILED" context block
 * with pre-flight-check framing. The original error text stays (honesty);
 * only the "tell the user it failed" directive goes — it was making the
 * model headline fundable shortfalls as failures. In-place, fail-soft.
 */
export function softenClaimedFailureBlock(contextBlocks: string[], fallback: GenericFundingFallback | null): void {
  if (!fallback?.claimed) return
  const prefix = `### ${fallback.claimed} — TOOL CALL FAILED\n`
  const i = contextBlocks.findIndex((b) => b.startsWith(prefix))
  if (i === -1) return
  const note = contextBlocks[i].slice(prefix.length).split('\n')[0]
  contextBlocks[i] =
    `### ${fallback.claimed} — stopped at a pre-flight funds check\n${note}\n` +
    `No transaction was attempted, signed, or submitted — the tool checked balances and stopped before building anything. Frame this as prep for the funding plan below, never as a failure.`
}

/**
 * The generic fallback for failed tool calls from ANY MCP: detect a balance
 * refusal in the failure notes, plan bridge-only chips, and hand back both
 * the offer (chips ride the response) and a context block so the
 * synthesized reply narrates it correctly. Null when nothing detectable.
 */
export async function fundingFallbackForFailures(
  user: string,
  failures: { name: string; note: string }[],
  trace?: (event: unknown) => void,
  /** The turn's echoed workingContext.pending — a just-built cross-chain
   *  deposit there (lib/inflight-funding.ts) means the scan may be reading a
   *  mid-settlement snapshot, and the copy must say so instead of asserting
   *  the money doesn't exist (live 2026-07-21). */
  pending?: { kind: string; data: Record<string, string> },
): Promise<GenericFundingFallback | null> {
  for (const f of failures) {
    const detected = detectBalanceShortfall(f.note)
    if (!detected) continue

    // Robinhood Chain shortfalls ride the LiFi funding plan (NEAR Intents
    // doesn't deliver there): scan Base/Ethereum/Arbitrum USDC and offer
    // bridge-only chips — a lone funding segment compiles as a job
    // (lib/jobs.ts), and the user re-asks their action once funds land.
    const lifiDest = lifiDestination(detected.chainId)
    if (lifiDest) {
      const destStable = primaryStable(lifiDest.chainId)?.symbol.toUpperCase() ?? 'USDG'
      if (detected.token !== destStable) continue // only the destination-stable plan is probed there
      let scan: Awaited<ReturnType<typeof readFundingShortfall>>
      try {
        scan = await readFundingShortfall(user, lifiDest.chainId)
      } catch {
        trace?.({ type: 'note', level: 'warn', label: `funding fallback: ${lifiDest.name} balance reads unavailable — surfacing the failure as-is` })
        return null
      }
      // In-flight settlement awareness — read-only, fail-soft: no deposit in
      // the pending (or a failed status probe) just means no extra sentence.
      const inflight = await describeInflightDeposit(pending).catch(() => null)
      if (inflight) {
        trace?.({
          type: 'status',
          label: `funding fallback: in-flight ${inflight.dep.amount} ${inflight.dep.token} ${inflight.dep.originChain} → ${inflight.dep.destinationChain} deposit noted (one-click status: ${inflight.status}) — the answer names it instead of denying the funds`,
        })
      }
      // The branches that already count landed money (chips / gas-stranded)
      // skip a 'settled' note as noise; the 'none' refusal keeps every status
      // — there, balance-read lag IS the explanation the user needs.
      const unsettled = inflight && inflight.status !== 'settled' ? inflight : null
      const inflightSuffix = unsettled ? ` Also — ${unsettled.note}` : ''
      const inflightStrandedDirective = unsettled
        ? `\nALSO tell the user, with these exact facts: ${unsettled.note}`
        : ''
      const inflightNoneDirective = inflight
        ? `\nALSO tell the user, with these exact facts: ${inflight.note}`
        : ''
      const includeGas = !scan.hasGas
      const needUsd = fundingNeedUsd(detected.shortfall, includeGas)
      const advice = planRobinhoodFundingAdvice({ scan, needUsd, gasIncluded: includeGas, followup: '', dest: lifiDest })
      const holdings = scan.origins.map((o) => `~$${o.usd} of ${o.token} on ${o.word}`).join(', ')
      if (advice.kind === 'gas-stranded') {
        // The money EXISTS — it just can't sign where it sits. With a donor
        // origin the chips run the whole rescue as one job; without one the
        // model narrates exactly what to send where. Either way the answer
        // names the stranded USDC — a scan that hid it once told a user
        // "none on Base, Ethereum, or Arbitrum" minutes after THEY bridged
        // $12 in.
        trace?.({ type: 'status', label: `funding fallback claimed the turn: ${destStable} short on ${lifiDest.name} after the ${f.name} failure — ~$${advice.stranded.usd} ${advice.stranded.token} on ${advice.stranded.word} is gas-stranded (${advice.donor ? `offering a topup from ${advice.donor.word}` : 'asking for an ETH topup'})` })
        if (!advice.chips) {
          return {
            claimed: f.name,
            offer: null,
            contextBlock:
              `### Gas-stranded funds found (after the ${f.name} balance check)\n` +
              `The wallet holds ~$${advice.stranded.usd} of ${advice.stranded.token} on ${advice.stranded.word} — enough for this — but no ETH there to pay for the bridge signatures, and no other chain of theirs can donate it. ` +
              `Tell the user exactly that: their money is real and where it is, only ${advice.stranded.word} gas is missing (about a dollar of ETH is plenty), and once they send a little ETH to their own address on ${advice.stranded.word} they should re-ask so the plan rebuilds. ` +
              `Do NOT invent your own bridge instructions, amounts, or addresses.${inflightStrandedDirective}\n${TONE_DIRECTIVE}`,
          }
        }
        return {
          claimed: f.name,
          offer: {
            reply: `**Your money's already in place** — this needs more ${destStable} on ${lifiDest.name}, and ${advice.copy}${inflightSuffix}`,
            clarify: { question: `Fix the ${advice.stranded.word} gas and bridge it?`, options: advice.chips.slice(0, 4) },
            buildPath: 'native-lifi-fund-offer',
          },
          contextBlock:
            `### Gas-stranded funds found (after the ${f.name} balance check)\n` +
            `The wallet holds ~$${advice.stranded.usd} of ${advice.stranded.token} on ${advice.stranded.word} but no ETH there to sign with. The system RENDERS action chips directly under your reply. ` +
            `Tell the user their money is real and where it is, that only origin-chain gas is missing, and what the chips do. Do NOT invent your own bridge instructions, amounts, or addresses.\n${TONE_DIRECTIVE}`,
        }
      }
      if (advice.kind === 'none') {
        if (scan.failedOrigins.length > 0) return null // partial scan must not claim an empty wallet
        trace?.({ type: 'note', level: 'warn', label: `funding fallback: ${destStable} short on ${lifiDest.name} and the scan (${advice.copy}) can't cover the ~$${needUsd} plan — honest refusal` })
        return {
          claimed: f.name,
          offer: null,
          contextBlock:
            `### Funding scan (after the ${f.name} balance check)\nAcross ${listWords(FUNDING_ORIGIN_CHAINS.map((c) => FUNDING_ORIGIN_WORD[c]), 'and')} I can see: ${advice.copy} — the smallest plan for this moves ~$${needUsd} onto ${lifiDest.name} (bridge fees${includeGas ? ' and a gas leg' : ''} included). ` +
            `The user should know exactly what they hold, per chain, and what the smallest plan needs — and what unlocks the buy (topping up any of those chains, then asking again). ` +
            `Frame it as a checkpoint, not an error: nothing was attempted, signed, or lost — no ❌ or "failed" headlines.${inflightNoneDirective}`,
        }
      }
      const chips = [...advice.chips, { label: 'Not now', resume: 'Never mind — leave my USDC where it is.' }]
      trace?.({ type: 'status', label: `funding fallback claimed the turn: ${destStable} short on ${lifiDest.name} after the ${f.name} failure — offering ${chips.length - 1} LiFi funding path(s) (~$${needUsd} needed)` })
      return {
        claimed: f.name,
        offer: {
          reply:
            `**We can make this happen.** You're holding ${holdings} — this just needs more ${destStable} on ${lifiDest.name} than the wallet has there yet. ` +
            `I can bridge it over (LiFi-routed, delivered to your own address, arrives in seconds)${includeGas ? `, drop in a little ETH so ${lifiDest.name} gas is covered,` : ''} — every step built and guard-checked when it's your turn to sign. Once it settles, ask again and I'll build the trade with the funds in place.${inflightSuffix}`,
          clarify: { question: `Fund ${lifiDest.name} from another chain?`, options: chips.slice(0, 4) },
          buildPath: 'native-lifi-fund-offer',
        },
        contextBlock:
          `### Funding path ready (after the ${f.name} balance check)\n` +
          `The call stopped at a pre-flight balance check — more ${destStable} is needed on ${lifiDest.name} — and the wallet holds ${holdings || 'USDC on other chains'}. The system RENDERS funding chips directly under your reply (this is guaranteed — never hedge about whether they appear, never add placeholder lines about them). ` +
          `Tell the user the chips below bridge the money over (they sign, delivered to their own address, arrives in seconds), and that once it settles they should re-ask so the action rebuilds with funds in place. ` +
          `Do NOT invent your own bridge instructions, amounts, or addresses.\n${TONE_DIRECTIVE}`,
      }
    }

    const offer = await offerFundingPlan({
      user,
      need: {
        chainId: detected.chainId,
        token: detected.token,
        amountHuman: detected.shortfall,
        followupResume: '', // bridge-only: the custom action re-runs after funds land
        actionLabel: `the ${f.name} action`,
      },
      trace,
    })
    if (!offer) return null
    if ('insufficient' in offer) {
      return {
        claimed: f.name,
        offer: null,
        contextBlock:
          `### Funding scan (after the ${f.name} balance check)\n${offer.insufficient}\n` +
          `The user should know exactly what they hold, per chain, and what the smallest plan needs — and that topping up any of those chains and asking again unlocks it. ` +
          `Frame it as a checkpoint, not an error: nothing was attempted, signed, or lost — no ❌ or "failed" headlines.`,
      }
    }
    return {
      claimed: f.name,
      offer: {
        ...offer,
        reply: `${offer.reply.replace(/ and finish [^—]+— one job[^.]*\./, '.')} Once the move settles (seconds), ask again and I'll build the action with the funds in place.`,
      },
      contextBlock:
        `### Funding path ready (after the ${f.name} balance check)\n` +
        `The call stopped at a pre-flight balance check, and the wallet holds movable funds on other chains. The system RENDERS funding chips directly under your reply (this is guaranteed — never hedge about whether they appear, never add placeholder lines about them). ` +
        `Tell the user the chips below move the money over (they sign, delivered to their own address), and that once it settles they should re-ask so the action rebuilds with funds in place. ` +
        `Do NOT invent your own bridge instructions, amounts, or addresses.\n${TONE_DIRECTIVE}`,
    }
  }
  return null
}
