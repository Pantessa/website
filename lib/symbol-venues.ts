// ─────────────────────────────────────────────────────────────────────────
//  The venue map — every way a wallet can act on a symbol across dapps.
//  Pure, client-safe, no fetch (MK2/EXEC, 2026-09-15). The symbol page's
//  RouteTable, the header ExecStrip, the AI brief's chips and the landing
//  all read THIS list; live numbers for each row come from
//  GET /api/markets/routes?symbol= (app/api/markets/routes).
//
//  Every `ask` is a SENTENCE in a native parser's own example phrasing
//  (memory chip-send-contract: the chip IS the contract) — swap / CoW limit
//  / HL perp (+ leverage) / Aave supply+borrow / Lido stake / Spot
//  Guardian + HL Guardian / 4663 stock buys / a card buy (lib/card-buy).
//  No DCA row (2026-09-16): a recurring buy only reminds the wallet to sign
//  each period, so the map doesn't offer one (typing it still works).
//  Nothing here writes calldata, addresses or amounts that get signed; the
//  harness pins every row through scripts/ask-ladder.ts (a row that lands on
//  the planner is a bug).
//
//  FUNDING FROM ANOTHER CHAIN IS NOT IN THIS MAP (2026-09-16, Nate on
//  /t/AAPL: "it shows 'Fund from Base' but the user does not have any tokens
//  on base"). The map used to list a funding row for every origin chain, for
//  every visitor, each spending USDC whether or not the wallet held any. Which
//  chains can fund an order is a fact about ONE wallet, so those rows come
//  from GET /api/markets/routes/funding (lib/fund-routes), built off the same
//  scans the chat's funding plan spends from. What stays here is the one
//  funding row that needs no wallet to be true: the card (`opts.card`).
//
//  Honesty rules (each one is a walled ask avoided):
//  • CoW has NO order book on Optimism or Robinhood Chain (lib/chains
//    `cow`), so a limit row never names them;
//  • the Spot Guardian runs on Base only and arms from an EOA-capable
//    wallet — the row says Base and names the caveat;
//  • the HL Guardian only protects a LIVE perp — `needs: 'position'`;
//  • a Robinhood Chain stock has no perp, no lend, no stake, no resting
//    book: buy / sell on 4663 + funding (the wallet's own chains, or a
//    card), and the missing kinds are NAMED (`missingVenueNotes`), never silent;
//  • a coin whose home isn't an EVM chain (SOL, XRP… lib/token-home) gets
//    Hyperliquid perps only — a spot row could only ever buy a Base squat;
//  • Aave supply/borrow and Lido stake live on Ethereum mainnet (the v4
//    spokes + the stETH contract) — one chain, said out loud;
//  • a limit row and a stake row need a PRICE to size honestly (units, not
//    dollars, are what those grammars read) — pass `last` from the live
//    quote; without it those rows are omitted rather than guessed;
//  • a look-only index (US10Y, VIX, NDX… lib/charts isLookOnlyPair) has NO
//    venue: the map is empty for it, and the note says it is here to read.
// ─────────────────────────────────────────────────────────────────────────

import { builderDexOfPair, isChartOnlyPair, isHip3Pair, isLookOnlyPair, lookOnlyRefusal, type ChartPair } from '@/lib/charts'
import { autoSellLive } from '@/lib/autopilot-live'
import { HL_BUILDER_DEXES } from '@/lib/hl-dex'
import { spotChainsFor, tokenHome } from '@/lib/token-home'
import { fmtAskPrice, fmtAskUnits } from '@/lib/chart-actions'
import { ONRAMP_DEFAULT_NETWORK } from '@/lib/onramp'

export type VenueKind = 'spot' | 'limit' | 'perp' | 'lend' | 'stake' | 'protect' | 'fund' | 'stock'

export type VenueRoute = {
  /** Stable row id (`spot:uniswap:8453:buy`). */
  id: string
  kind: VenueKind
  /** Venue key — matches components/protocol-marks keys where a vendored
   *  mark exists (uniswap · cow · hyperliquid · aave · lido · near ·
   *  robinhood · lifi); 'pantessa' for the house autonomy rows. */
  venue: string
  /** The chain the artifact signs on. Hyperliquid L1 actions carry the
   *  venue's own signing domain (1337); a stock row is 4663. */
  chainId: number
  label: string
  /** The sentence that gets sent — round-trips an existing parser. */
  ask: string
  /** The free MCP slug the route is usually described by (informational —
   *  every ask here lands on a NATIVE layer whether or not the MCP is in
   *  the working set). */
  mcp?: string
  note?: string
  /** 'wallet' = needs a connected wallet to size honestly (every row does,
   *  at signature); 'position' = only meaningful with a live position. */
  needs?: 'wallet' | 'position'
  /** Which side of the market the row trades ('buy' = acquires the symbol). */
  side?: 'buy' | 'sell'
  /** The fee family lib/fees prices this row at (the routes API turns it
   *  into real bps — server-side, so env overrides never split the render). */
  fee: 'swap' | 'hl' | 'cross-chain' | 'lifi' | 'none'
}

export interface VenuesOptions {
  /** Dollar size for buy/sell/perp/lend/fund rows (default $50). */
  usd?: number
  /** Stop distance for protect rows (default 5%). */
  stopPct?: number
  /** Leverage for the perp rows (omit = the venue's current setting). */
  leverage?: number
  /** The live last price — sizes the limit (CoW) and stake (Lido) rows in
   *  token units. Those rows are omitted when unknown. */
  last?: number
  /** Limit distance from `last` for the CoW rows (default 1%). */
  limitPct?: number
  /** The card on-ramp is open (server: lib/onramp onrampEnabled) — adds the
   *  "Buy with card" funding row. Omitted = no card row: a door that 503s
   *  must never render. */
  card?: boolean
}

export const DEFAULT_ROUTE_USD = 50
export const DEFAULT_ROUTE_STOP_PCT = 5
export const DEFAULT_ROUTE_LIMIT_PCT = 1

// ── Chain facts (mirrors lib/chains — the registry is not client-safe) ─────
export const SPOT_CHAINS: ReadonlyArray<{ id: number; name: string; word: string; cow: boolean }> = [
  { id: 8453, name: 'Base', word: 'Base', cow: true },
  { id: 1, name: 'Ethereum', word: 'Ethereum', cow: true },
  { id: 42161, name: 'Arbitrum', word: 'Arbitrum', cow: true },
  { id: 10, name: 'Optimism', word: 'Optimism', cow: false },
]
export const ROBINHOOD_CHAIN_ID = 4663
export const HL_SIGNING_CHAIN_ID = 1337
export const AAVE_CHAIN_ID = 1
export const LIDO_CHAIN_ID = 1
export const SPOT_GUARD_CHAIN_ID = 8453

export const VENUE_CHAIN_LABELS: Record<number, string> = {
  1: 'Ethereum',
  8453: 'Base',
  42161: 'Arbitrum',
  10: 'Optimism',
  4663: 'Robinhood Chain',
  1337: 'Hyperliquid L1',
}
export const venueChainLabel = (id: number): string => VENUE_CHAIN_LABELS[id] ?? `chain ${id}`

/** Where a coin has Uniswap v3 depth worth a chip: lib/token-home's
 *  EVM_SPOT_CHAINS (home first), the ONE table the chat route's home-chain
 *  inference reads too, so "Buy $50 of UNI" builds where this map says it
 *  trades (the routes API still quotes each chain live and a dead pair shows
 *  "—"). Absent = the Ethereum + Base pair the token list resolves for most
 *  majors. */
const spotChainsOf = (sym: string): readonly number[] => spotChainsFor(sym) ?? DEFAULT_SPOT_CHAINS
const DEFAULT_SPOT_CHAINS = [1, 8453]

/** Tokens whose "Supply on Aave" chip runs as composed — MEASURED against
 *  Aave v4's own reserve list (2026-10-05), asked the way the supply layer
 *  asks it (lib/venue-capability aaveCapability: an active row with this
 *  exact symbol and canSupply true). UNI, LDO, CRV, MKR and SNX were here on
 *  a guess and have no v4 reserve; AAVE has one but its sentence ("… of AAVE
 *  to Aave") falls to the planner. ETH supplies into the WETH reserve: the
 *  layer wraps native ETH first (lib/aave-exec, a two-signature job), and
 *  the verdict reads the WETH row (lib/weth-wrap aaveReserveSymbolFor). BTC
 *  stays off: Aave lists WBTC and cbBTC, two different tokens, and "BTC"
 *  names neither, so nothing aliases it.
 *  The harness holds this list to the live one, and the cron re-measures it
 *  (lib/tradability-store refreshListings), so a delisting hides the chip. */
const AAVE_RESERVE_COLD = new Set(['LINK', 'ETH'])

/** Hyperliquid perps we list cold when the pair isn't already an HL chart
 *  (kPEPE / kSHIB casing is deliberately left out). Held to the venue's live
 *  universe the same way: MKR was delisted and left this list 2026-10-05. */
const HL_PERP_COLD = new Set([
  'ETH', 'BTC', 'SOL', 'DOGE', 'XRP', 'ADA', 'AVAX', 'DOT', 'ATOM', 'NEAR', 'LINK', 'UNI', 'AAVE', 'LDO', 'CRV',
  'ARB', 'OP', 'SUI', 'APT', 'INJ', 'TIA', 'FIL', 'ONDO', 'ENA', 'WLD', 'JTO', 'JUP', 'EIGEN', 'COMP', 'SNX',
  'HYPE', 'SYRUP', 'FARTCOIN',
])

/** Every symbol either cold list offers a chip for (the harness walks them). */
export const COLD_AAVE_SUPPLY: readonly string[] = [...AAVE_RESERVE_COLD]
export const COLD_HL_PERPS: readonly string[] = [...HL_PERP_COLD]

export const hasPerpCold = (symbol: string): boolean => HL_PERP_COLD.has(symbol.toUpperCase())
export const hasAaveReserveCold = (symbol: string): boolean => AAVE_RESERVE_COLD.has(symbol.toUpperCase())

const usdWord = (usd: number) => (Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`)

/** The chain a coin's funding lands on and its card buy settles on: its first
 *  spot chain (Base for ETH, Ethereum for most majors). */
export const fundDestChainFor = (symbol: string): number => spotChainsOf(symbol.toUpperCase())[0]

/** Where the card on-ramp delivers (lib/onramp's default lane). */
export const CARD_LANE_CHAIN_ID = ONRAMP_DEFAULT_NETWORK === 'base' ? 8453 : 1

/** The card buy for a symbol, as the chat reads it (lib/card-buy), or null
 *  when the page has no spot buy for a card to fund (a perp chart, a coin
 *  whose home isn't an EVM chain). A stock names no chain (4663 inference);
 *  ETH buys on the card's own lane, where the delivery IS the buy; any other
 *  coin buys on its funding destination. */
export function cardBuyAsk(symbol: string, pair: ChartPair, usd: number): string | null {
  const sym = (pair?.symbol ?? symbol).toUpperCase()
  if (pair.source === 'robinhood') return `Buy ${usdWord(usd)} of ${sym} with a card`
  const chain = cardBuyChain(sym, pair)
  return chain ? `Buy ${usdWord(usd)} of ${sym} on ${chain.word} with a card` : null
}

/** The chain a coin's card buy settles on (see cardBuyAsk), or null for a
 *  stock (4663, named by inference) and for a page with no spot buy. */
export function cardBuyChain(symbol: string, pair: ChartPair): (typeof SPOT_CHAINS)[number] | null {
  const sym = (pair?.symbol ?? symbol).toUpperCase()
  if (pair.source === 'robinhood' || pair.source === 'hyperliquid' || isLookOnlyPair(pair) || tokenHome(sym)) return null
  return SPOT_CHAINS.find((c) => c.id === (sym === 'ETH' ? CARD_LANE_CHAIN_ID : fundDestChainFor(sym))) ?? null
}

/** The "Buy with card" row (kind 'fund'), or null (see cardBuyAsk). */
function cardRow(symbol: string, pair: ChartPair, usd: number): VenueRoute | null {
  const ask = cardBuyAsk(symbol, pair, usd)
  if (!ask) return null
  const sym = (pair?.symbol ?? symbol).toUpperCase()
  const lane = venueChainLabel(CARD_LANE_CHAIN_ID)
  return {
    // An ETH card buy is the delivery itself, no swap after it: no Pantessa fee.
    id: 'fund:card', kind: 'fund', venue: 'card', chainId: CARD_LANE_CHAIN_ID, side: 'buy', fee: pair.source !== 'robinhood' && sym === 'ETH' ? 'none' : 'swap',
    label: 'Buy with card', ask,
    note:
      pair.source === 'robinhood'
        ? `Stripe delivers ETH to your wallet on ${lane}; the funding plan carries it to Robinhood Chain and buys — you sign each step.`
        : sym === 'ETH'
          ? `Stripe delivers the ETH to your wallet on ${lane} — that's the whole buy.`
          : `Stripe delivers ETH to your wallet on ${lane}; then the buy — you sign each step.`,
  }
}

/** What the Fund group says to a visitor with no wallet connected. */
export const FUND_CONNECT_NOTE = 'Connect a wallet and this lists the chains your money is already on.'
/** While the connected wallet's funding read is in flight. */
export const FUND_CHECKING_NOTE = 'Checking which chains your money is on…'
/** When the wallet's balances couldn't be read (the route's `unread`, or no answer). */
export const FUND_UNREAD_NOTE = "Couldn't read your balances just now. Buy still plans the funding when you send it."

/**
 * Every venue a wallet can act on `symbol` through, in the order a trader
 * reaches for them: spot → limit → perp → lend → stake → protect →
 * funding. Empty for a chartless symbol; stables never reach
 * here (chartPairFor refuses them first).
 */
export function venuesFor(symbol: string, pair: ChartPair, opts: VenuesOptions = {}): VenueRoute[] {
  const sym = (pair?.symbol ?? symbol).toUpperCase()
  const usd = opts.usd ?? DEFAULT_ROUTE_USD
  const stopPct = opts.stopPct ?? DEFAULT_ROUTE_STOP_PCT
  const lev = opts.leverage && opts.leverage > 1 ? `${opts.leverage}x ` : ''
  const last = opts.last && Number.isFinite(opts.last) && opts.last > 0 ? opts.last : null
  const out: VenueRoute[] = []

  // ── A look-only index or pool-charted coin: nothing here trades it — no row of any kind ──
  if (isLookOnlyPair(pair)) return out

  // ── Tokenized stocks: Robinhood Chain only ──
  if (pair.source === 'robinhood') {
    out.push({
      id: `stock:robinhood:${ROBINHOOD_CHAIN_ID}:buy`,
      kind: 'stock', venue: 'robinhood', chainId: ROBINHOOD_CHAIN_ID, side: 'buy', fee: 'swap',
      label: `Buy ${sym}`, ask: `Buy ${usdWord(usd)} of ${sym}`, mcp: 'robinhood-free',
      note: 'Settles in USDG on Robinhood Chain, 24/7. An empty wallet gets a funding path, not a wall.',
    })
    out.push({
      id: `stock:robinhood:${ROBINHOOD_CHAIN_ID}:sell`,
      kind: 'stock', venue: 'robinhood', chainId: ROBINHOOD_CHAIN_ID, side: 'sell', fee: 'swap',
      label: `Sell ${sym}`, ask: `Sell ${usdWord(usd)} of ${sym}`, mcp: 'robinhood-free', needs: 'position',
    })
    // Funding from the wallet's own chains comes per wallet (lib/fund-routes).
    const card = opts.card ? cardRow(sym, pair, usd) : null
    if (card) out.push(card)
    return out
  }

  const home = tokenHome(sym)
  const isPerpChart = pair.source === 'hyperliquid'

  // ── Spot (Uniswap v3 per chain) + limit (CoW where a book exists) ──
  if (!home && !isPerpChart) {
    const chains = spotChainsOf(sym)
    for (const id of chains) {
      const c = SPOT_CHAINS.find((x) => x.id === id)
      if (!c) continue
      out.push({
        id: `spot:uniswap:${id}:buy`, kind: 'spot', venue: 'uniswap', chainId: id, side: 'buy', fee: 'swap',
        label: `Buy on ${c.name}`, ask: `Buy ${usdWord(usd)} of ${sym} on ${c.word}`, mcp: 'uniswap-free',
      })
      out.push({
        id: `spot:uniswap:${id}:sell`, kind: 'spot', venue: 'uniswap', chainId: id, side: 'sell', fee: 'swap',
        label: `Sell on ${c.name}`, ask: `Sell ${usdWord(usd)} of ${sym} on ${c.word}`, mcp: 'uniswap-free', needs: 'position',
      })
    }
    if (last) {
      const limitPct = opts.limitPct ?? DEFAULT_ROUTE_LIMIT_PCT
      const units = fmtAskUnits(usd, last)
      for (const id of chains) {
        const c = SPOT_CHAINS.find((x) => x.id === id)
        if (!c || !c.cow || !units) continue
        const buyAt = last * (1 - limitPct / 100)
        const sellAt = last * (1 + limitPct / 100)
        const buyUsdc = fmtAskPrice(Number(units) * buyAt)
        const sellUsdc = fmtAskPrice(Number(units) * sellAt)
        out.push({
          id: `limit:cow:${id}:buy`, kind: 'limit', venue: 'cow', chainId: id, side: 'buy', fee: 'swap',
          label: `Limit buy on ${c.name}`,
          ask: `limit order: buy ${units} ${sym} for at most ${buyUsdc} USDC on ${c.word}`, mcp: 'cow-free',
          note: `Rests ${limitPct}% under market ($${fmtAskPrice(buyAt)}) — fills at-or-better, gasless, cancel any time.`,
        })
        out.push({
          id: `limit:cow:${id}:sell`, kind: 'limit', venue: 'cow', chainId: id, side: 'sell', fee: 'swap',
          label: `Limit sell on ${c.name}`,
          ask: `limit order: sell ${units} ${sym} for at least ${sellUsdc} USDC on ${c.word}`, mcp: 'cow-free', needs: 'position',
          note: `Rests ${limitPct}% over market ($${fmtAskPrice(sellAt)}).`,
        })
      }
    }
  }

  // ── Perps (Hyperliquid) ── on a builder dex only where the order layer
  // builds (lib/charts isChartOnlyPair — the registry in lib/hl-dex is the gate).
  if ((isPerpChart && !isChartOnlyPair(pair)) || hasPerpCold(sym)) {
    // A builder-dex market (`xyz:SP500`): same sentence, same venue, its own
    // dex — and no Guardian row (the watcher reads the main book's ledger).
    const builderDex = builderDexOfPair(pair)
    const dexLabel = builderDex ? (HL_BUILDER_DEXES[builderDex]?.label ?? builderDex) : null
    out.push({
      id: `perp:hyperliquid:long`, kind: 'perp', venue: 'hyperliquid', chainId: HL_SIGNING_CHAIN_ID, side: 'buy', fee: 'hl',
      label: `${lev ? `${lev}long` : 'Long'} ${sym}`, ask: `${lev}Long ${usdWord(usd)} of ${sym} on Hyperliquid`, mcp: 'hyperliquid-free',
      note: dexLabel
        ? `Trades on Hyperliquid’s ${dexLabel} builder dex. ${lev ? `Sets ${lev.trim()} leverage venue-side first, then the order` : 'Fills at market (IOC) at the account’s current leverage'}; if your collateral sits in the main perp balance, the card moves it into the dex first (its own signature).`
        : lev ? `Sets ${lev.trim()} cross leverage venue-side first (signed 1/2), then the order (2/2).` : 'Fills at market (IOC) at the account’s current leverage.',
    })
    out.push({
      id: `perp:hyperliquid:short`, kind: 'perp', venue: 'hyperliquid', chainId: HL_SIGNING_CHAIN_ID, side: 'sell', fee: 'hl',
      label: `${lev ? `${lev}short` : 'Short'} ${sym}`, ask: `${lev}Short ${usdWord(usd)} of ${sym} on Hyperliquid`, mcp: 'hyperliquid-free',
    })
    if (!builderDex) {
      out.push({
        id: `protect:hyperliquid`, kind: 'protect', venue: 'hyperliquid', chainId: HL_SIGNING_CHAIN_ID, fee: 'none', needs: 'position',
        label: 'Guardian stop', ask: `Protect my ${sym} long with a ${stopPct}% stop`, mcp: 'hyperliquid-free',
        note: 'The Guardian watches the venue every minute and closes the position at your stop — delegated, never custodial.',
      })
    }
  }

  if (home) return out // non-EVM home: perps are the honest whole

  // ── Lend (Aave v4, Ethereum) ──
  if (hasAaveReserveCold(sym)) {
    out.push({
      id: `lend:aave:${AAVE_CHAIN_ID}:supply`, kind: 'lend', venue: 'aave', chainId: AAVE_CHAIN_ID, side: 'buy', fee: 'none',
      label: 'Supply on Aave', ask: `Supply ${usdWord(usd)} of ${sym} to Aave`, mcp: 'aave-free', needs: 'position',
      note: 'Earns the pool’s supply APY; the reply shows the best-rate spoke beside the default.',
    })
    out.push({
      id: `lend:aave:${AAVE_CHAIN_ID}:borrow`, kind: 'lend', venue: 'aave', chainId: AAVE_CHAIN_ID, side: 'sell', fee: 'none',
      label: 'Borrow USDC against it', ask: `Borrow ${Math.max(1, Math.round(usd))} USDC from Aave`, mcp: 'aave-free', needs: 'position',
      note: `Borrows USDC against your supplied ${sym} (collateral first); the build previews your health factor before you sign.`,
    })
  }

  // ── Stake (Lido, Ethereum) ──
  if (sym === 'ETH' && last) {
    const units = fmtAskUnits(usd, last)
    if (units) {
      out.push({
        id: `stake:lido:${LIDO_CHAIN_ID}`, kind: 'stake', venue: 'lido', chainId: LIDO_CHAIN_ID, side: 'buy', fee: 'none',
        label: 'Stake on Lido', ask: `Stake ${units} ETH on Lido`, mcp: 'lido-free',
        note: 'Receives stETH; earnings accrue daily. The guarded build keeps a gas buffer.',
      })
    }
  }

  // ── Standing: the Spot Guardian (only while it can be armed — lib/autopilot-live) ──
  if (!isPerpChart && autoSellLive()) {
    out.push({
      id: `protect:spot:${SPOT_GUARD_CHAIN_ID}`, kind: 'protect', venue: 'pantessa', chainId: SPOT_GUARD_CHAIN_ID, fee: 'none', needs: 'position',
      label: 'Spot stop on Base', ask: `Protect my ${sym} in my wallet with a ${stopPct}% stop`,
      note: 'A one-shot Spend Permission on Base (smart wallets): the Guardian sells only if your line breaks. Signed once.',
    })
  }

  // ── Funding: the card (the wallet's own chains come per wallet — lib/fund-routes) ──
  if (!isPerpChart && opts.card) {
    const card = cardRow(sym, pair, usd)
    if (card) out.push(card)
  }

  return out
}

/** What a builder-dex perp page says about itself: where it trades, what
 *  builds, and the one thing that does not (a Guardian stop). */
export const builderDexNote = (symbol: string, dex: string): string =>
  `${symbol.toUpperCase()} trades on Hyperliquid’s ${HL_BUILDER_DEXES[dex]?.label ?? dex} builder dex: long and short build here, signed by your wallet. No spot, lending or resting book — and no Guardian stop yet (it watches the main book only).`

/** Why a kind is missing for this pair — named on the page, never silent. */
export function missingVenueNotes(symbol: string, pair: ChartPair): string[] {
  const sym = (pair?.symbol ?? symbol).toUpperCase()
  const notes: string[] = []
  // An index or a pool-charted Robinhood Chain coin: lookOnlyRefusal has a sentence for each.
  if (isLookOnlyPair(pair)) {
    notes.push(lookOnlyRefusal(sym))
    return notes
  }
  if (pair.source === 'robinhood') {
    notes.push('No perp, lending or resting book for a tokenized stock — buys and sells fill at market on Robinhood Chain.')
    return notes
  }
  if (isChartOnlyPair(pair)) {
    notes.push(`${sym} is a Hyperliquid builder market: the chart is live, and Pantessa does not place orders there yet.`)
    return notes
  }
  const builderDex = builderDexOfPair(pair)
  if (builderDex) {
    notes.push(builderDexNote(sym, builderDex))
    return notes
  }
  const home = tokenHome(sym)
  if (home) {
    notes.push(`${sym} lives on ${home} — Pantessa opens Hyperliquid perps on it; a spot buy here could only ever buy a Base look-alike.`)
    return notes
  }
  if (!hasPerpCold(sym) && pair.source !== 'hyperliquid') notes.push(`Hyperliquid has no live ${sym} perp we offer — long and short are off.`)
  if (!hasAaveReserveCold(sym)) notes.push(`Aave v4 has no ${sym} reserve this page can supply into — supply and borrow are off.`)
  if (sym !== 'ETH') notes.push('Lido stakes ETH only.')
  return notes
}

/** The kinds present, in display order. */
export const VENUE_KIND_ORDER: VenueKind[] = ['spot', 'limit', 'stock', 'perp', 'lend', 'stake', 'protect', 'fund']

export const VENUE_KIND_LABEL: Record<VenueKind, string> = {
  spot: 'Spot',
  limit: 'Limit',
  perp: 'Perp',
  lend: 'Lend',
  stake: 'Stake',
  protect: 'Protect',
  fund: 'Fund',
  stock: 'Stock',
}

export const VENUE_NAME: Record<string, string> = {
  uniswap: 'Uniswap',
  cow: 'CoW Swap',
  hyperliquid: 'Hyperliquid',
  aave: 'Aave',
  lido: 'Lido',
  near: 'NEAR Intents',
  lifi: 'LiFi',
  robinhood: 'Robinhood Chain',
  pantessa: 'Pantessa',
  card: 'Card or bank',
}

// ── The wire shape of GET /api/markets/routes (client-safe types) ──────────
export interface RouteQuote extends VenueRoute {
  /** Real bps lib/fees prices this row at (0 = fee-free). */
  feeBps: number
  /** The live number, or null when the provider didn't answer (the row
   *  still sends — the build is the honest gate). */
  quote: { kind: 'price' | 'apy' | 'funding' | 'none'; value: number | null; label: string; sub?: string } | null
  /** Best WITHIN its kind (spot: most token for the same dollars). */
  best?: true
  /** A Uniswap spot row: the v3 pool fee the quote came from, in hundredths
   *  of a basis point (500 = 0.05%). The pool's own tier, not Pantessa's fee. */
  poolFee?: number
  /** The order ticket this row would build (server-composed, no wallet). */
  ticket?: RouteTicket
}

export interface RoutesResponse {
  symbol: string
  source: ChartPair['source']
  amountUsd: number
  last: number | null
  /** The caller passed no price; `last` came from the venue quotes. */
  lastDerived?: true
  leverage: number | null
  routes: RouteQuote[]
  notes: string[]
  /** Providers that didn't answer this composition. */
  failed: string[]
  updatedAt: string
  cached?: boolean
}

/** Why the wallet's funding rows look the way they do. */
export type FundRoutesState =
  /** At least one chain the wallet holds money on can fund the order. */
  | 'rows'
  /** The money is already where the order settles — nothing to bring. */
  | 'covered'
  /** Money exists, but no single chain can move enough (or it can't move). */
  | 'short'
  /** Nothing on any chain the scan read. */
  | 'none'
  /** The balances couldn't be read — no claim either way. */
  | 'unread'

/** The wire shape of GET /api/markets/routes/funding?symbol=&amount=&address=
 *  (lib/fund-routes composes it): the funding rows ONE wallet can actually
 *  use, and the plain-words facts behind the ones that aren't there. */
export interface FundRoutesResponse {
  symbol: string
  amountUsd: number
  /** kind 'fund' rows, one per origin chain that can fund the order. */
  routes: RouteQuote[]
  notes: string[]
  state: FundRoutesState
  /** Origin chains whose reads failed ("unknown", never "empty"). */
  failed: string[]
  updatedAt: string
  cached?: boolean
}

/** One chain the compound composer can fund its job from, for ONE wallet
 *  (lib/fund-routes stockFundLegs / coinFundLegs, off the same scans as the
 *  rows above; GET /api/markets/routes/funding?for=compound carries them).
 *  The segment is the chat's own funding sentence from that chain, spending
 *  the token the wallet holds there. */
export interface FundLeg {
  /** The origin chain the leg spends from. */
  chainId: number
  /** 'Base' */
  name: string
  /** What it spends there: 'USDC', 'USDC.e' or 'ETH'. */
  token: string
  /** Dollars the leg moves, a destination gas leg included. */
  usd: number
  /** The funding segment(s), ", then "-joined, in the jobs grammar. */
  segment: string
  /** The sign builders the compiler emits for it (waits counted apart). */
  builders: string[]
  /** The settlement waits the compiler inserts after them. */
  waits: number
  label: string
  hint: string
  /** The order size the leg was sized for, in dollars. */
  forUsd: number
  /** The chain the money lands on (Robinhood Chain for a stock). */
  destChainId: number
  /** Sized for a buy that follows on the destination (always, for a stock). */
  forBuy: boolean
}

/** The wire shape of GET /api/markets/routes/funding?for=compound — the
 *  composer's funding legs and the plain-words facts behind a missing one. */
export interface FundLegsResponse {
  symbol: string
  amountUsd: number
  /** The chain the legs land on; null when the page funds no buy. */
  destChainId: number | null
  buy: boolean
  /** One per origin chain that can fund the job, in picker order. */
  legs: FundLeg[]
  notes: string[]
  state: FundRoutesState
  failed: string[]
  updatedAt: string
  cached?: boolean
}

// ── Compound asks: legs the jobs compiler chains into ONE signed job ────────
// Only segments lib/jobs' JOB_SEGMENT_PARSERS registry compiles (memory
// job-segment-registry): cross-chain funding (NEAR / LiFi), same-chain swap
// (units of the chain stable = dollars), Hyperliquid deposit + open, the HL
// Guardian, Lido stake, Aave supply, the stock buy that follows a Robinhood
// funding leg. DCA and the Spot Guardian are deliberately NOT legs: a
// "…, then DCA…" compound is claimed whole by the DCA gate (it runs before
// jobs on purpose), and the jobs guardian segment reads a spot-protect
// sentence as an HL policy (FOUND 2026-09-15, logged in EXEC.md). The
// harness pins that every composed compound compiles to exactly its legs
// (+ the settlement waits the compiler inserts) and every step is native.

export type CompoundLegKind = 'fund' | 'buy' | 'stake' | 'supply' | 'deposit' | 'long' | 'short' | 'protect'

export interface CompoundLeg {
  kind: CompoundLegKind
  label: string
  /** The segment sentence (joined with ", then "). */
  segment: string
  /** The builder(s) the compiler emits — `wait` counted separately. */
  builders: string[]
  /** Compiler inserts a settlement wait after this leg. */
  wait?: true
  /** How many waits, when a leg runs several settling segments (a funding
   *  leg with a destination gas leg waits after each). Absent = `wait`'s one. */
  waits?: number
  /** One line of honesty. */
  hint: string
}

export interface CompoundOptions {
  usd?: number
  /** The funding leg, from the connected wallet's own scan (FundLeg). Absent
   *  or null = NO fund leg: which chain can fund a job is a fact about one
   *  wallet (2026-09-16, the "Fund from Base" report), so this module never
   *  picks an origin. A leg sized for another size, chain or shape is
   *  dropped, never sent. */
  fund?: FundLeg | null
  /** The chain the buy settles on (default: the symbol's first spot chain). */
  chainId?: number
  leverage?: number
  stopPct?: number
}

export interface CompoundPlan {
  legs: CompoundLeg[]
  ask: string
  /** Steps the compiler is expected to emit (legs + waits). */
  expectedSteps: number
}

const SPOT_CHAIN_OF = (sym: string): number => spotChainsOf(sym)[0]

/** Which leg kinds a pair can chain, in the order they may appear. */
export function compoundLegKindsFor(symbol: string, pair: ChartPair): CompoundLegKind[] {
  const sym = (pair?.symbol ?? symbol).toUpperCase()
  // A look-only index or pool-charted coin chains nothing.
  if (isLookOnlyPair(pair)) return []
  if (pair.source === 'robinhood') return ['fund', 'buy']
  const home = tokenHome(sym)
  const perp = (pair.source === 'hyperliquid' && !isChartOnlyPair(pair)) || hasPerpCold(sym)
  // A builder-dex perp chains the deposit and the order; no protect leg (the
  // Guardian's watcher reads the main book's ledger only).
  if (isHip3Pair(pair)) return perp ? ['deposit', 'long', 'short'] : []
  if (home || pair.source === 'hyperliquid') return perp ? ['deposit', 'long', 'short', 'protect'] : []
  const out: CompoundLegKind[] = ['fund', 'buy']
  if (sym === 'ETH') out.push('stake')
  if (hasAaveReserveCold(sym)) out.push('supply')
  if (perp) out.push('deposit', 'long', 'short', 'protect')
  return out
}

/** The chain a coin compound buys on: the picked chain, else Ethereum when it
 *  stakes or supplies (both live on mainnet), else the symbol's first spot
 *  chain. The composer's funding read asks for legs landing HERE. */
export function compoundChainFor(symbol: string, kinds: CompoundLegKind[], chainId?: number): (typeof SPOT_CHAINS)[number] {
  const sym = symbol.toUpperCase()
  const want = new Set(kinds)
  return SPOT_CHAINS.find((c) => c.id === (chainId ?? (want.has('supply') || want.has('stake') ? 1 : SPOT_CHAIN_OF(sym)))) ?? SPOT_CHAINS[0]
}

/** Where a compound's funding leg would land (Robinhood Chain for a stock,
 *  the buy chain for a coin), or null when the pair chains no fund leg. */
export function compoundFundDest(symbol: string, pair: ChartPair, kinds: CompoundLegKind[], chainId?: number): number | null {
  if (!compoundLegKindsFor(symbol, pair).includes('fund')) return null
  return pair.source === 'robinhood' ? ROBINHOOD_CHAIN_ID : compoundChainFor(pair?.symbol ?? symbol, kinds, chainId).id
}

/** A wallet's funding leg only rides the plan it was sized for. */
const legFits = (leg: FundLeg | null | undefined, usd: number, destChainId: number, buy: boolean): leg is FundLeg =>
  !!leg && leg.forUsd === usd && leg.destChainId === destChainId && leg.forBuy === buy && leg.segment.length > 0 && leg.builders.length > 0

const fundLegOf = (leg: FundLeg): CompoundLeg => ({
  kind: 'fund', label: leg.label, segment: leg.segment, builders: leg.builders, wait: true, ...(leg.waits !== 1 ? { waits: leg.waits } : {}), hint: leg.hint,
})

/**
 * Compose the legs for a chosen set of kinds. Order is canonical (fund →
 * buy → stake/supply · deposit → long/short → protect); an incoherent set
 * (protect without a long, stake without a buy, buy without a chain the
 * symbol trades on) drops the leg that can't follow, never guesses. The fund
 * leg comes only from the wallet (`opts.fund`, lib/fund-routes): without one
 * the plan starts at the next leg.
 */
export function composeCompound(symbol: string, pair: ChartPair, kinds: CompoundLegKind[], opts: CompoundOptions = {}): CompoundPlan {
  const sym = (pair?.symbol ?? symbol).toUpperCase()
  const usd = Math.max(1, Math.round(opts.usd ?? DEFAULT_ROUTE_USD))
  const stopPct = opts.stopPct ?? DEFAULT_ROUTE_STOP_PCT
  const lev = opts.leverage && opts.leverage > 1 ? `${opts.leverage}x ` : ''
  const want = new Set(kinds)
  const legs: CompoundLeg[] = []

  // A look-only index or pool-charted coin has no leg, whatever was asked for.
  if (isLookOnlyPair(pair)) return finish(legs)

  if (pair.source === 'robinhood') {
    // A stock chains fund → buy only. The buy is the order size and the fund
    // leg moves what that buy needs from ONE chain (lib/fund-routes — the
    // route table's own row and the chat's own chip, word for word).
    const fund = want.has('fund') && legFits(opts.fund, usd, ROBINHOOD_CHAIN_ID, true) ? opts.fund : null
    if (fund) {
      legs.push(fundLegOf(fund))
      // A stock buy is a job step ONLY after a funding leg (the registry's
      // robinhood-fund-buy); a lone "Buy $X of AAPL" is the swap layer.
      legs.push({ kind: 'buy', label: `Buy ${usdWord(usd)} of ${sym}`, segment: `buy ${usdWord(usd)} of ${sym}`, builders: ['native-lifi-swap'], hint: 'Fills in the Robinhood Chain pool once the USDG lands.' })
    } else if (want.has('fund') || want.has('buy')) {
      legs.push({
        kind: 'buy', label: `Buy ${usdWord(usd)} of ${sym}`, segment: `Buy ${usdWord(usd)} of ${sym}`, builders: ['native-swap'],
        hint: 'Settles in USDG on Robinhood Chain, 24/7. With no USDG there, the reply plans the funding from what your wallet holds.',
      })
    }
    return finish(legs)
  }

  const home = tokenHome(sym)
  const perpOnly = !!home || pair.source === 'hyperliquid'
  const chain = compoundChainFor(sym, kinds, opts.chainId)

  if (!perpOnly) {
    if (want.has('fund') && legFits(opts.fund, usd, chain.id, want.has('buy'))) legs.push(fundLegOf(opts.fund))
    if (want.has('buy')) {
      legs.push({ kind: 'buy', label: `Buy ${sym} on ${chain.name}`, segment: `swap ${usd} USDC for ${sym} on ${chain.word}`, builders: ['native-swap'], hint: `Uniswap v3 on ${chain.name}, guarded, re-quoted at signature.` })
    }
    const bought = want.has('buy')
    if (want.has('stake') && sym === 'ETH') {
      legs.push(
        bought
          ? { kind: 'stake', label: 'Stake it on Lido', segment: 'stake all the swapped ETH on Lido', builders: ['native-lido'], hint: 'Stakes exactly what the buy delivered (minus a gas buffer) — Ethereum mainnet.' }
          : { kind: 'stake', label: 'Stake my ETH on Lido', segment: 'stake all my ETH on Lido', builders: ['native-lido'], hint: 'Stakes the wallet’s mainnet ETH balance minus a gas buffer.' },
      )
    }
    if (want.has('supply') && hasAaveReserveCold(sym)) {
      // ETH supplies into the WETH reserve: the segment compiles a wrap step
      // ahead of the supply (lib/jobs aave-supply), so the leg names both.
      legs.push(
        sym === 'ETH'
          ? { kind: 'supply', label: 'Wrap and supply it on Aave', segment: `supply $${usd} of ETH to Aave`, builders: ['native-weth-wrap', 'native-aave-supply'], hint: 'Aave v4 on Ethereum takes WETH: the ETH is wrapped first (exact amount, gas kept back), then supplied once the wrap confirms.' }
          : { kind: 'supply', label: 'Supply it on Aave', segment: `supply $${usd} of ${sym} to Aave`, builders: ['native-aave-supply'], hint: 'Aave v4 on Ethereum — priced at build from the reserve; refuses by name if the balance is short.' },
      )
    }
  }

  const wantsPerp = want.has('long') || want.has('short')
  if (want.has('deposit') && (wantsPerp || perpOnly)) {
    const dep = Math.max(5, Math.ceil(usd / (opts.leverage && opts.leverage > 1 ? opts.leverage : 3)))
    legs.push({ kind: 'deposit', label: `Deposit $${dep} to Hyperliquid`, segment: `Deposit ${dep} USDC to Hyperliquid`, builders: ['native-hl-exec'], wait: true, hint: 'Arbitrum USDC → the HL bridge; the job waits for the credit (≥ $5 venue minimum).' })
  }
  if (wantsPerp) {
    const side = want.has('short') && !want.has('long') ? 'short' : 'long'
    legs.push({
      kind: side, label: `${lev ? `${lev}` : ''}${side === 'long' ? 'Long' : 'Short'} $${usd} of ${sym}`, segment: `${lev}${side} $${usd} of ${sym} on Hyperliquid`,
      builders: ['native-hl-exec'],
      hint: isHip3Pair(pair)
        ? `${lev ? `Sets ${lev.trim()} leverage venue-side first, then the order` : 'IOC at market at the account’s current leverage'} — on the builder dex this market trades on; collateral in the main perp balance moves there as its own signed step.`
        : lev ? `Sets ${lev.trim()} cross leverage venue-side first, then the order (IOC at market).` : 'IOC at market at the account’s current leverage.',
    })
    // No Guardian leg on a builder-dex market: its watcher reads the main book's ledger only.
    if (want.has('protect') && !isHip3Pair(pair)) {
      legs.push({ kind: 'protect', label: `Guardian ${stopPct}% stop`, segment: `protect my ${sym} ${side} with a ${stopPct}% stop`, builders: ['native-hl-guardian'], hint: 'The HL Guardian watches every minute and closes the position at the stop — delegated, never custodial.' })
    }
  }
  return finish(legs)
}

function finish(legs: CompoundLeg[]): CompoundPlan {
  const ask = legs.map((l, i) => (i === 0 ? l.segment.charAt(0).toUpperCase() + l.segment.slice(1) : l.segment)).join(', then ')
  const expectedSteps = legs.reduce((n, l) => n + l.builders.length + (l.waits ?? (l.wait ? 1 : 0)), 0)
  return { legs, ask, expectedSteps }
}

/** Ready-made shapes for the composer's preset row — the moat in one tap. */
export function compoundPresets(symbol: string, pair: ChartPair): { label: string; kinds: CompoundLegKind[] }[] {
  const kinds = new Set(compoundLegKindsFor(symbol, pair))
  const out: { label: string; kinds: CompoundLegKind[] }[] = []
  const has = (...k: CompoundLegKind[]) => k.every((x) => kinds.has(x))
  if (pair.source === 'robinhood') return [{ label: 'Fund → Buy', kinds: ['fund', 'buy'] }]
  if (has('buy', 'stake')) out.push({ label: 'Buy → Stake', kinds: ['buy', 'stake'] })
  if (has('fund', 'buy', 'stake')) out.push({ label: 'Bridge → Buy → Stake', kinds: ['fund', 'buy', 'stake'] })
  if (has('buy', 'supply')) out.push({ label: 'Buy → Supply on Aave', kinds: ['buy', 'supply'] })
  if (has('deposit', 'long', 'protect')) out.push({ label: 'Deposit → Long → Stop', kinds: ['deposit', 'long', 'protect'] })
  if (has('long', 'protect')) out.push({ label: 'Long → Guardian stop', kinds: ['long', 'protect'] })
  if (has('fund', 'buy') && !has('stake')) out.push({ label: 'Bridge → Buy', kinds: ['fund', 'buy'] })
  return out
}

// ── The limit-price picker: a drawn level becomes a resting CoW order ──────
// The chart's last drawn horizontal line (ChartMount persists drawings under
// `yf-chart-state:<SYM>`) is the trader's own price. Below market it is a
// limit BUY, above it a limit SELL — CoW fills at-or-better, so the other
// way round would be a market order wearing a limit's clothes (the same
// honesty rule as lib/chart-actions). Prices carry no thousands separators
// (the limit grammar reads `[\d.]+`).
export const CHART_DRAW_KEY_PREFIX = 'yf-chart-state:'

export interface LimitAtLevel {
  side: 'buy' | 'sell'
  price: number
  units: string
  ask: string
  label: string
  hint: string
}

export function limitAtLevel(symbol: string, chainWord: string, usd: number, price: number, last: number): LimitAtLevel | null {
  const sym = symbol.toUpperCase()
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(last) || last <= 0 || price === last) return null
  const units = fmtAskUnits(usd, price)
  if (!units) return null
  const usdc = fmtAskPrice(Number(units) * price)
  const px = fmtAskPrice(price)
  if (price < last) {
    return {
      side: 'buy', price, units,
      ask: `limit order: buy ${units} ${sym} for at most ${usdc} USDC on ${chainWord}`,
      label: `Buy at your line $${px}`,
      hint: `Rests ${(((last - price) / last) * 100).toFixed(1)}% under market on CoW — fills at-or-better, gasless, cancel any time.`,
    }
  }
  return {
    side: 'sell', price, units,
    ask: `limit order: sell ${units} ${sym} for at least ${usdc} USDC on ${chainWord}`,
    label: `Sell at your line $${px}`,
    hint: `Rests ${(((price - last) / last) * 100).toFixed(1)}% over market on CoW.`,
  }
}

/** The plain-words rule behind the BEST OUT tag — one sentence, quoted in
 *  the table's tooltip and pinned in the harness. */
export const BEST_OUT_RULE = 'BEST OUT = the most token for the same dollars across the spot chains quoted right now (fee tier scanned, impact included). Only spot rows compete: a perp, a loan, a stake or a schedule is a different thing, so nothing is called best across kinds.'

// ── "What you'll sign": the order ticket a row would build ─────────────────
// Composed from the routes route's own numbers + lib/fees + each builder's
// pinned bounds — no build, no wallet, no address ever (venues are NAMED).
// The guarded card re-quotes the pool at signature; this is the estimate.
export interface RouteTicket {
  /** Estimated out ("0.02017 ETH", "$50 notional at 2x = $25 collateral"). */
  out: string | null
  feeBps: number
  feeUsd: number
  /** The slippage bound the builder pins (null = the venue has none: a resting order fills at-or-better). */
  slippageBps: number | null
  /** The minimum received the builder will pin, at that bound. */
  minOut: string | null
  /** The gas the wallet needs on the signing chain (lib/wallet-view floors), or null for gasless venues. */
  gas: string | null
  /** The settlement venue / contract NAME — never an address. */
  settles: string
  /** What the wallet signs ("approve + swap, one card", "EIP-712 order"…). */
  signs: string
  note: string
}
export const ROUTE_TICKET_NOTE = 'estimate · the guarded card quotes the pool'

export const SETTLES: Record<string, string> = {
  uniswap: 'Uniswap v3 SwapRouter02 (sweepTokenWithFee split)',
  // A buy of native ETH: the router unwraps its WETH in the same multicall
  // (lib/uniswap-venue), and the fee split is paid in ETH.
  'uniswap-native-eth': 'Uniswap v3 SwapRouter02 (unwrapWETH9WithFee: native ETH out, fee split)',
  cow: 'CoW Protocol GPv2Settlement (partnerFee in the signed appData)',
  hyperliquid: 'Hyperliquid L1 exchange (builder fee on the fill)',
  aave: 'Aave v4 spoke on Ethereum',
  lido: 'Lido stETH contract',
  near: 'NEAR Intents 1Click deposit (one-time address, guard-verified)',
  lifi: 'LiFi diamond → Robinhood Chain (settlement contract pinned)',
  robinhood: 'Uniswap v3 on Robinhood Chain (USDG pool)',
  pantessa: 'Pantessa Guardian (Spend Permission)',
  card: `Stripe checkout → ETH in your wallet on ${venueChainLabel(CARD_LANE_CHAIN_ID)}, then the buy`,
}

/** Gas the wallet must hold on the signing chain — mirrors lib/wallet-view
 *  GAS_FLOOR_ETH (client-safe copy; the panel names the same floors). */
export const GAS_FLOOR_ETH: Record<number, number> = { 1: 0.001, 8453: 0.00003, 42161: 0.00003, 10: 0.00003, 4663: 0.00003 }

// ── QuickAct: the compact chip row for an index row ─────────────────────────
// One or two chips a /markets row can act with without opening the page,
// honest per class: coins Buy $25 (+ Long 2x if the venue lists a perp); a
// stock Buy $25 (4663); a non-EVM home Long 2x + Short 2x. No DCA chip
// (2026-09-16). Every ask is a venuesFor row, so every one is ladder-pinned.
export interface QuickAct {
  label: string
  ask: string
  tone: 'buy' | 'sell' | 'neutral'
}
export const QUICK_ACT_USD = 25
export function quickActs(symbol: string, pair: ChartPair): QuickAct[] {
  const rows = venuesFor(symbol, pair, { usd: QUICK_ACT_USD, leverage: 2 })
  const sym = (pair?.symbol ?? symbol).toUpperCase()
  const out: QuickAct[] = []
  const pick = (kind: VenueKind, side?: 'buy' | 'sell') => rows.find((r) => r.kind === kind && (side ? r.side === side : true))
  const stock = pick('stock', 'buy')
  const spot = pick('spot', 'buy')
  const long = pick('perp', 'buy')
  const short = pick('perp', 'sell')
  if (stock) out.push({ label: `Buy $${QUICK_ACT_USD}`, ask: stock.ask, tone: 'buy' })
  else if (spot) out.push({ label: `Buy $${QUICK_ACT_USD}`, ask: spot.ask, tone: 'buy' })
  if (long) out.push({ label: `Long 2x`, ask: long.ask, tone: spot || stock ? 'neutral' : 'buy' })
  if (!spot && !stock && short) out.push({ label: `Short 2x`, ask: short.ask, tone: 'sell' })
  void sym
  return out.slice(0, 3)
}
