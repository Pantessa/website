// The Ways picture's story, PURE (squad asset-page, lane `ways`, 2026-12-08).
//
// Rows in (GET /api/markets/routes, already gated by lib/sell-gate and
// lib/trade-venue-gate the way the route table gates them) plus the wallet's
// own funding answer (GET /api/markets/routes/funding, with its per-chain
// reads) -> ONE picture and ONE decision per way in:
//
//   market   the best spot / stock buy for this visitor at this size
//   limit    a resting order on CoW Swap
//   perp     long or short on Hyperliquid
//   card     the card on-ramp, when it is open
//
// Nothing here prices, invents or re-words a route's sentence: every button
// carries a row's own `ask`, every number is a row's own quote, ticket or
// balance. No wallet means no balance is drawn: the nodes are then the places
// this asset trades, with the live quote each one gave.
//
// A node the story could start from carries `pick`, the words of that press
// ("Pay from Ethereum"). The visitor's choice comes back as a node key and the
// plan is made again from that chain: its own row, its own numbers. A choice
// that no longer holds (the size grew, the balance moved) is dropped without
// a word, and the plan is the best one again. A choice never moves a node.

import { DEFAULT_ROUTE_LIMIT_PCT, VENUE_NAME, venueChainLabel, type RouteQuote } from '@/lib/symbol-venues'
import { FUNDING_ORIGIN_CHAINS } from '@/lib/funding-origins'
import type { FundRoutesWithChains, WalletChain } from './ways-wallet'

export type WayMode = 'market' | 'limit' | 'perp' | 'card'
export const WAY_MODE_LABEL: Record<WayMode, string> = { market: 'Market', limit: 'Limit', perp: 'Long / Short', card: 'Card' }
/** The card's place in a picture (2026-12-09). In the market picture it is one more option beside the
 *  chains: pressing it opens the card way in, it never joins the money's line. */
export const CARD_NODE_KEY = 'venue:card'

/** The wallet's side, as the page knows it right now. */
export type WalletRead =
  /** Nobody connected: no balance is drawn. */
  | { kind: 'none' }
  /** A wallet is here and its read has not landed. */
  | { kind: 'pending' }
  /** The read failed. Unknown, never empty. */
  | { kind: 'unread' }
  | { kind: 'read'; body: FundRoutesWithChains }

export type NodeTone = 'pays' | 'short' | 'idle' | 'stuck' | 'nothing' | 'unread' | 'venue'

export interface WayNode {
  key: string
  /** Picks the tile's two tones. */
  chainId: number
  title: string
  /** The node's number, or the words that stand where a number would. */
  value: string
  /** The small capitals under it ("CAN PAY", "BEST OUT"); '' for none. */
  word: string
  tone: NodeTone
  /** What pressing this node does ("Pay from Ethereum"); null when the story cannot start here. */
  pick: string | null
  /** The share of the order this holding covers, 0 to 1 (the picture's arc length). Absent or null
   *  when no balance stands behind the node (a venue's quote, the card, a chain that did not read). */
  cover?: number | null
}

export interface WayAct {
  label: string
  /** A row's own sentence (the chip-send contract). */
  ask: string
  side: 'buy' | 'sell'
  /** The route id the ask came from (the table's data-route). */
  route: string
}

export interface WayStep {
  label: string
  done: boolean
}

export interface WayPlan {
  mode: WayMode
  nodes: WayNode[]
  /** Node keys the money travels through, the paying one first. [] = no line. */
  path: string[]
  /** The line is a wallet's money that can pay (green); else it is a venue's quote (violet). */
  canPay: boolean
  /** One mono line under the picture. */
  status: string
  headline: string
  sentence: string
  facts: { k: string; v: string }[]
  primary: WayAct | null
  /** The primary is only a way to ask: the wallet cannot cover it as read. */
  primaryQuiet: boolean
  secondary: WayAct | null
  steps: WayStep[]
}

const feeWord = (bps: number): string => (bps > 0 ? `${(bps / 100).toFixed(2)}%` : 'no fee')
const usdWord = (n: number): string => (n >= 100 ? `$${Math.floor(n).toLocaleString('en-US')}` : Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`)
/** "≈ $49.90 of BTC on Base" -> "about $49.90 of BTC on Base": a visitor reads words. */
const plain = (s: string): string => s.replace(/^≈\s*/, 'about ').replace(/\s+—\s+/g, ', ').replace(/\s*→\s*/g, ' to ')
const outOf = (r: RouteQuote): string | null => (r.ticket?.out ? plain(r.ticket.out) : null)
const isBuy = (r: RouteQuote) => r.side === 'buy'
const isSell = (r: RouteQuote) => r.side === 'sell'
const act = (r: RouteQuote, label: string): WayAct => ({ label, ask: r.ask, side: r.side === 'sell' ? 'sell' : 'buy', route: r.id })
const chainKey = (chainId: number) => `chain:${chainId}`

/** What stands where a balance would, by status. */
function holdingWords(c: WalletChain): string {
  if (c.status === 'unread') return 'could not read'
  if (c.usd == null || !c.token) return 'nothing to spend'
  return `${usdWord(c.usd)} ${c.token}`
}

/** The chain the buy runs on holds enough on paper, in a token the buy there
 *  does not spend. lib/fund-routes makes a row only from ANOTHER chain, and on
 *  the buy's own chain it counts USDC alone ("can buy it right there"); the
 *  direct buy is a swap of USDC (lib/symbol-venues). So ETH on the buy's own
 *  chain never pays in this picture, however much there is. */
const idleOnSettle = (c: WalletChain): boolean => c.settle && c.status === 'idle' && !!c.token && c.usd != null

/** One plain sentence for that holding when another chain pays, so the biggest
 *  balance on the right chain is never passed over in silence. */
function settleAside(settle: WalletChain | null, payerChainId: number): string {
  if (!settle || settle.chainId === payerChainId || !idleOnSettle(settle)) return ''
  return ` Your ${usdWord(settle.usd ?? 0)} of ${settle.token} on ${settle.name} is left alone: the buy on ${settle.name} pays in USDC, not ${settle.token}.`
}

function statusWord(c: WalletChain, settlePays: boolean): string {
  switch (c.status) {
    case 'pays':
      return 'CAN PAY'
    case 'short':
      return 'NOT ENOUGH'
    case 'idle':
      // On the buy's own chain the reason is the token, not a missing route.
      return settlePays ? 'NOT NEEDED' : c.settle ? 'NOT USDC' : 'NO ROUTE'
    case 'stuck':
      return 'NO GAS TO MOVE'
    default:
      return ''
  }
}

/** A holding's dollars over the order's, as read: the plan decides who pays, this only measures. */
export const coverOf = (heldUsd: number | null, orderUsd: number): number | null => (heldUsd == null || !(orderUsd > 0) ? null : Math.max(0, Math.min(1, heldUsd / orderUsd)))

const walletNode = (c: WalletChain, settlePays: boolean, pick: string | null, orderUsd: number): WayNode => ({
  key: chainKey(c.chainId),
  chainId: c.chainId,
  title: c.name,
  value: holdingWords(c),
  word: statusWord(c, settlePays),
  tone: c.status,
  pick,
  cover: c.status === 'unread' ? null : c.status === 'pays' ? 1 : coverOf(c.usd, orderUsd),
})

/** The ways this market has, in the order the choice shows them. */
export function wayModes(routes: readonly RouteQuote[]): WayMode[] {
  const out: WayMode[] = []
  if (routes.some((r) => (r.kind === 'spot' || r.kind === 'stock') && isBuy(r))) out.push('market')
  if (routes.some((r) => r.kind === 'limit' && isBuy(r))) out.push('limit')
  if (routes.some((r) => r.kind === 'perp')) out.push('perp')
  if (routes.some((r) => r.venue === 'card')) out.push('card')
  return out
}

/** `pick` is the key of the node the visitor pressed, or null for the best plan. */
export function wayPlan(mode: WayMode, sym: string, usd: number, routes: readonly RouteQuote[], wallet: WalletRead, pick: string | null = null): WayPlan | null {
  switch (mode) {
    case 'market':
      return withCard(marketPlan(sym, usd, routes, wallet, pick), routes)
    case 'limit':
      return limitPlan(sym, usd, routes, pick)
    case 'perp':
      return perpPlan(sym, usd, routes)
    case 'card':
      return cardPlan(sym, usd, routes)
  }
}

/** The market picture with the card beside the chains, when the server says the card door is open
 *  (the routes carry a card row). Last on the ring, so no chain changes seats for it. */
function withCard(plan: WayPlan | null, routes: readonly RouteQuote[]): WayPlan | null {
  if (!plan || !routes.some((r) => r.venue === 'card') || plan.nodes.some((n) => n.key === CARD_NODE_KEY)) return plan
  const card: WayNode = { key: CARD_NODE_KEY, chainId: 0, title: 'Card or bank', value: 'no crypto needed', word: 'PAY BY CARD', tone: 'venue', pick: 'Pay by card or bank' }
  return { ...plan, nodes: [...plan.nodes, card] }
}

// ── Market: the best buy for this visitor at this size ──────────────────────

function marketPlan(sym: string, usd: number, routes: readonly RouteQuote[], wallet: WalletRead, pick: string | null): WayPlan | null {
  const buys = routes.filter((r) => (r.kind === 'spot' || r.kind === 'stock') && isBuy(r))
  if (buys.length === 0) return null
  const sells = routes.filter((r) => (r.kind === 'spot' || r.kind === 'stock') && isSell(r))
  const best = buys.find((r) => r.best) ?? buys[0]
  const size = usdWord(usd)
  const headline = `Buy ${size} of ${sym}`
  const sellOn = (chainId: number): WayAct | null => {
    const s = sells.find((r) => r.chainId === chainId)
    return s ? act(s, `Sell ${size} of ${sym}`) : null
  }
  const venueOf = (r: RouteQuote) => `${VENUE_NAME[r.venue] ?? r.venue}${r.kind === 'stock' ? '' : ` on ${venueChainLabel(r.chainId)}`}`
  const buyFacts = (r: RouteQuote) => [
    { k: 'You get', v: outOf(r) ?? 'quoted when you send' },
    { k: 'Pantessa fee', v: feeWord(r.feeBps) },
    { k: 'Fills on', v: venueOf(r) },
  ]

  const chains = wallet.kind === 'read' ? wallet.body.chains : undefined

  // ── No wallet read to draw: what is true for anyone ──
  if (!chains || chains.length === 0 || wallet.kind !== 'read') {
    // The chain the visitor pressed, when it still quotes a buy; else the best one.
    const chosen = (pick && buys.find((r) => chainKey(r.chainId) === pick)) || best
    const elsewhere = chosen !== best
    const nodes: WayNode[] = buys.map((r) => ({
      key: chainKey(r.chainId),
      chainId: r.chainId,
      title: venueChainLabel(r.chainId),
      value: outOf(r) ?? (r.quote && r.quote.kind !== 'none' ? r.quote.label : 'no quote now'),
      // A stock has one pool: its word is the pool's own gap to the tape, when the quote carries it.
      word: r.best ? 'BEST OUT' : r.kind === 'stock' ? (r.quote?.sub ?? 'USDG pool').toUpperCase() : (VENUE_NAME[r.venue] ?? r.venue).toUpperCase(),
      tone: 'venue',
      pick: buys.length > 1 ? `Buy on ${venueChainLabel(r.chainId)}` : null,
    }))
    // A Robinhood Chain stock is paid for in USDG there, and anyone's money can
    // come over from these chains (lib/funding-origins): true with no wallet.
    if (best.kind === 'stock') {
      for (const id of FUNDING_ORIGIN_CHAINS) {
        if (!nodes.some((n) => n.chainId === id)) nodes.push({ key: chainKey(id), chainId: id, title: venueChainLabel(id), value: 'USDC or ETH', word: 'CAN FUND IT', tone: 'venue', pick: null })
      }
    }
    const where = elsewhere
      ? // Their choice, with the better quote named beside it.
        `${venueOf(chosen)} fills it at the market price. The most ${sym} for ${size} right now is on ${venueChainLabel(best.chainId)}.`
      : buys.length > 1
        ? `${venueOf(best)} gives the most ${sym} for ${size} right now, the best of ${buys.length} chains.`
        : best.kind === 'stock'
          ? `It fills at the market price on ${venueChainLabel(best.chainId)}, paid in USDG. Pantessa can bring USDC or ETH over from ${FUNDING_ORIGIN_CHAINS.length} other chains first.`
          : `${venueOf(best)} fills it at the market price.`
    const own =
      wallet.kind === 'none'
        ? ' Connect a wallet and this picture shows your own chains, your balances and which one can pay.'
        : wallet.kind === 'pending'
          ? ' Reading which chains your money is on.'
          : wallet.kind === 'unread'
            ? ' Could not read your balances just now. The buy still plans the funding when you send it.'
            : ''
    return {
      mode: 'market',
      nodes,
      path: [chainKey(chosen.chainId)],
      canPay: false,
      status:
        wallet.kind === 'pending'
          ? 'READING YOUR WALLET'
          : wallet.kind === 'unread'
            ? 'COULD NOT READ YOUR BALANCES'
            : best.kind === 'stock'
              ? `1 PLACE TO BUY · ${FUNDING_ORIGIN_CHAINS.length} CHAINS CAN FUND IT`
              : `${buys.length} ${buys.length === 1 ? 'PLACE' : 'PLACES'} TO BUY · LIVE QUOTES`,
      headline,
      sentence: where + own,
      facts: buyFacts(chosen),
      primary: act(chosen, `${wallet.kind === 'none' ? `Connect and buy ${size} of ${sym}` : headline}${elsewhere ? ` on ${venueChainLabel(chosen.chainId)}` : ''}`),
      primaryQuiet: false,
      secondary: sellOn(chosen.chainId),
      steps: steps(['Scan', 'Route', 'Swap'], 0),
    }
  }

  // ── The wallet's own chains ──
  const body = wallet.body
  const settle = chains.find((c) => c.settle) ?? null
  const settlePays = settle?.status === 'pays'
  // The wallet's own funding row from a chain, a stable first.
  const fundFrom = (chainId: number): RouteQuote | undefined => {
    const rows = body.routes.filter((r) => r.chainId === chainId)
    return rows.find((r) => r.id.endsWith(':usdc')) ?? rows[0]
  }
  // A chain the story can start from: the buy's own chain when it pays, else one the plan gave a row.
  const payable = (c: WalletChain): boolean => c.status === 'pays' && (c.settle || !!fundFrom(c.chainId))
  const payers = chains.filter(payable)
  const nodes = chains.map((c) => walletNode(c, settlePays, payers.length > 1 && payable(c) ? `Pay from ${c.name}` : null, usd))
  // The chain the visitor pressed, while it can still pay.
  const chosen = pick ? payers.find((c) => chainKey(c.chainId) === pick) : undefined
  const pays = chains.filter((c) => c.status === 'pays').length
  const unread = chains.filter((c) => c.status === 'unread')
  const status = `SCANNED ${chains.length - unread.length} OF ${chains.length} CHAINS · ${pays > 0 ? `${pays} CAN PAY` : 'NONE CAN PAY YET'}`
  const unreadLine = unread.length > 0 ? ` Could not read ${unread.map((c) => c.name).join(' and ')} just now.` : ''
  // The buy itself: on the chain it settles on when the map quotes one there.
  const direct = (settle && buys.find((r) => r.chainId === settle.chainId)) || best

  // 1. The money is already where the buy runs (and the visitor did not press another chain).
  if (settle && settlePays && (!chosen || chosen.settle)) {
    const held = `${usdWord(settle.usd ?? 0)} of ${settle.token}`
    return {
      mode: 'market',
      nodes,
      path: [chainKey(settle.chainId)],
      canPay: true,
      status,
      headline,
      sentence: `Your ${held} on ${settle.name} pays for it, with no bridge. ${direct.kind === 'stock' ? 'The buy fills there' : `${VENUE_NAME[direct.venue] ?? direct.venue} fills it there`}.${unreadLine}`,
      facts: buyFacts(direct),
      primary: act(direct, `Buy ${size} of ${sym} with your ${settle.token} on ${settle.name}`),
      primaryQuiet: false,
      secondary: sellOn(direct.chainId),
      steps: steps(['Scan', 'Route', 'Swap'], 1),
    }
  }

  // 2. Another chain can pay: the wallet's own funding row, a stable first. The
  //    chain the visitor pressed leads; with no press it is the plan's best row.
  const bestFund = body.routes.find((r) => r.id.endsWith(':usdc')) ?? body.routes.find((r) => chains.some((c) => c.chainId === r.chainId && c.token?.startsWith('USD'))) ?? body.routes[0]
  const fund = (chosen && !chosen.settle ? fundFrom(chosen.chainId) : undefined) ?? bestFund
  if (fund) {
    const from = chains.find((c) => c.chainId === fund.chainId)
    const token = from?.token ?? 'money'
    const name = venueChainLabel(fund.chainId)
    const gas = fund.venue === 'lifi' && /\+ gas/.test(fund.note ?? '')
    const how =
      fund.venue === 'lifi'
        ? `Pantessa bridges it to ${settle?.name ?? 'Robinhood Chain'}${gas ? ', with a little ETH for gas' : ''}, then buys ${sym} there. One signed job.`
        : `NEAR Intents moves it and buys ${sym}${settle ? ` on ${settle.name}` : ''} in one deposit.`
    const via = settle && settle.chainId !== fund.chainId ? chainKey(settle.chainId) : null
    const payKey = chainKey(fund.chainId)
    // The chain the buy runs on sits beside the plan's best payer, so the line
    // between them rides the ring without crossing another chain. A press
    // never moves a node: the seats are the best plan's, whoever leads now.
    // When the buy's own chain pays (and was passed over) that is the scan's
    // order as it stands, and the chain keeps CAN PAY: it is still a press away.
    const seatKey = chainKey(bestFund.chainId)
    const ordered =
      via && !settlePays
        ? [
            ...nodes.filter((n) => n.key === via).map((n) => ({ ...n, word: settle && idleOnSettle(settle) ? 'RUNS HERE · NOT SPENT' : 'THE BUY RUNS HERE' })),
            ...nodes.filter((n) => n.key === seatKey && n.key !== via),
            ...nodes.filter((n) => n.key !== via && n.key !== seatKey),
          ]
        : nodes
    return {
      mode: 'market',
      nodes: ordered,
      path: [payKey, ...(via ? [via] : [])],
      canPay: true,
      status,
      headline,
      sentence: `Your ${usdWord(from?.usd ?? fund.quote?.value ?? 0)} of ${token} on ${name} pays for it. ${how}${settleAside(settle, fund.chainId)}${unreadLine}`,
      facts: [
        { k: 'You get', v: outOf(fund.venue === 'lifi' ? direct : fund) ?? 'quoted when you send' },
        // A LiFi funding leg is fee-free; the buy it feeds pays the swap tier.
        { k: 'Pantessa fee', v: feeWord(fund.venue === 'lifi' ? direct.feeBps : fund.feeBps) },
        { k: 'Route', v: `${name} to ${settle?.name ?? venueChainLabel(direct.chainId)}, ${VENUE_NAME[fund.venue] ?? fund.venue}` },
      ],
      primary: act(fund, `Buy ${size} of ${sym} with your ${token} on ${name}`),
      primaryQuiet: false,
      secondary: null,
      steps: steps(fund.venue === 'lifi' ? ['Scan', ...(gas ? ['Gas'] : []), 'Bridge', 'Swap'] : ['Scan', 'Bridge', 'Swap'], 1),
    }
  }

  // 3. Nothing this wallet holds covers the size, as read.
  const richest = chains.filter((c) => c.usd != null && c.status !== 'unread').sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0))[0]
  const why =
    body.state === 'unread' || (pays === 0 && unread.length === chains.length)
      ? 'Could not read your balances just now.'
      : settle && idleOnSettle(settle)
        ? // Enough money, on the right chain, in a token the buy does not spend: say that, never "nothing covers it".
          `Your ${usdWord(settle.usd ?? 0)} of ${settle.token} on ${settle.name} is more than ${size}, but the buy on ${settle.name} pays in USDC and this wallet holds too little of it there.`
        : richest
        ? `No one chain in this wallet covers ${size} as read. The most is ${usdWord(richest.usd ?? 0)} of ${richest.token} on ${richest.name}${richest.status === 'stuck' ? ', and it cannot move: there is no ETH there to pay the gas.' : '. A smaller size may fit.'}`
        : `This wallet holds nothing to spend on the chains read.`
  return {
    mode: 'market',
    nodes,
    path: [],
    canPay: false,
    status,
    headline,
    sentence: `${why}${unread.length < chains.length ? unreadLine : ''} You can still send the buy: Pantessa plans the funding and tells you what is missing before anything is signed.`,
    facts: buyFacts(direct),
    primary: act(direct, headline),
    primaryQuiet: true,
    secondary: sellOn(direct.chainId),
    steps: steps(['Scan', 'Route', 'Swap'], 1),
  }
}

// ── Limit: a resting order on CoW Swap ──────────────────────────────────────

function limitPlan(sym: string, usd: number, routes: readonly RouteQuote[], pick: string | null): WayPlan | null {
  const buys = routes.filter((r) => r.kind === 'limit' && isBuy(r))
  if (buys.length === 0) return null
  // The chain the visitor pressed leads; else the one the spot group calls best, so the two agree.
  const bestChain = routes.find((r) => r.kind === 'spot' && r.best)?.chainId
  const lead = (pick && buys.find((r) => chainKey(r.chainId) === pick)) || (buys.find((r) => r.chainId === bestChain) ?? buys[0])
  const sell = routes.find((r) => r.kind === 'limit' && isSell(r) && r.chainId === lead.chainId)
  const price = lead.quote && lead.quote.kind !== 'none' ? lead.quote.label : null
  const venue = VENUE_NAME[lead.venue] ?? lead.venue
  return {
    mode: 'limit',
    nodes: buys.map((r) => ({
      key: chainKey(r.chainId),
      chainId: r.chainId,
      title: venueChainLabel(r.chainId),
      value: r.quote && r.quote.kind !== 'none' ? r.quote.label : 'no quote now',
      word: r === lead ? 'RESTS HERE' : venue.toUpperCase(),
      tone: 'venue',
      pick: buys.length > 1 ? `Rest the order on ${venueChainLabel(r.chainId)}` : null,
    })),
    path: [chainKey(lead.chainId)],
    canPay: false,
    status: `${buys.length} ${buys.length === 1 ? 'CHAIN' : 'CHAINS'} TO REST ON · ${venue.toUpperCase()}`,
    headline: price ? `Buy ${sym} at ${price}` : `Buy ${sym} lower`,
    sentence: `A resting order on ${venue}, ${venueChainLabel(lead.chainId)}, ${DEFAULT_ROUTE_LIMIT_PCT}% under the market now. It fills at that price or better, or not at all. Placing it costs no gas.`,
    facts: [
      { k: 'You get', v: outOf(lead) ?? 'quoted when you send' },
      { k: 'Pantessa fee', v: feeWord(lead.feeBps) },
      { k: 'Rests on', v: `${venue}, ${venueChainLabel(lead.chainId)}` },
    ],
    primary: act(lead, price ? `Place a limit buy at ${price}` : `Place a limit buy`),
    primaryQuiet: false,
    secondary: sell ? act(sell, sell.quote && sell.quote.kind !== 'none' ? `Limit sell at ${sell.quote.label}` : 'Limit sell') : null,
    steps: steps(['Sign', 'Rest', 'Fill'], 0),
  }
}

// ── Perp: long or short on Hyperliquid ──────────────────────────────────────

function perpPlan(sym: string, usd: number, routes: readonly RouteQuote[]): WayPlan | null {
  const perps = routes.filter((r) => r.kind === 'perp')
  const long = perps.find(isBuy)
  const short = perps.find(isSell)
  const lead = long ?? short
  if (!lead) return null
  const size = usdWord(usd)
  const venue = VENUE_NAME[lead.venue] ?? lead.venue
  const mark = lead.quote && lead.quote.kind !== 'none' ? lead.quote.label : null
  const funding = lead.quote?.sub?.split('·')[0]?.trim() ?? ''
  const seen = new Set<string>()
  const nodes: WayNode[] = []
  for (const r of perps) {
    const key = `venue:${r.venue}:${r.chainId}`
    if (seen.has(key)) continue
    seen.add(key)
    nodes.push({ key, chainId: r.chainId, title: VENUE_NAME[r.venue] ?? r.venue, value: r.quote && r.quote.kind !== 'none' ? `${r.quote.label} mark` : 'no quote now', word: funding.toUpperCase(), tone: 'venue', pick: null })
  }
  return {
    mode: 'perp',
    nodes,
    path: [nodes[0].key],
    canPay: false,
    status: `PERP · ${venue.toUpperCase()}`,
    headline: `Long or short ${size} of ${sym}`,
    sentence: `A perp on ${venue}${mark ? `, opened at the mark price, ${mark}` : ''}. It follows the price without holding the coin, at your account's leverage. Leverage raises the loss as much as the gain.`,
    facts: [
      { k: 'Size', v: outOf(lead)?.split('·')[0]?.trim() ?? size },
      { k: 'Pantessa fee', v: feeWord(lead.feeBps) },
      { k: 'Funding', v: funding.replace(/^funding\s*/i, '') || 'shown on the card' },
    ],
    primary: long ? act(long, `Long ${size} of ${sym}`) : null,
    primaryQuiet: false,
    secondary: short ? act(short, `Short ${size} of ${sym}`) : null,
    steps: steps(['Sign', 'Order', 'Fill'], 0),
  }
}

// ── Card: the on-ramp, when the server says it is open ──────────────────────

function cardPlan(sym: string, usd: number, routes: readonly RouteQuote[]): WayPlan | null {
  const card = routes.find((r) => r.venue === 'card')
  if (!card) return null
  const size = usdWord(usd)
  const node: WayNode = { key: CARD_NODE_KEY, chainId: 0, title: 'Card or bank', value: size, word: `LANDS ON ${venueChainLabel(card.chainId).toUpperCase()}`, tone: 'venue', pick: null }
  return {
    mode: 'card',
    nodes: [node],
    path: [node.key],
    canPay: false,
    status: 'CARD OR BANK · NO CRYPTO NEEDED',
    headline: `Buy ${size} of ${sym} with a card`,
    sentence: card.note ? plain(card.note) : `Pay by card or bank. The money lands in your own wallet on ${venueChainLabel(card.chainId)}, then the buy runs.`,
    facts: [
      { k: 'You pay', v: size },
      { k: 'Pantessa fee', v: feeWord(card.feeBps) },
      { k: 'Lands on', v: venueChainLabel(card.chainId) },
    ],
    primary: act(card, `Buy ${size} of ${sym} with a card`),
    primaryQuiet: false,
    secondary: null,
    steps: steps(['Checkout', 'Deliver', 'Swap'], 0),
  }
}

const steps = (labels: string[], done: number): WayStep[] => labels.map((label, i) => ({ label, done: i < done }))
