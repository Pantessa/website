// ─────────────────────────────────────────────────────────────────────────
//  Swap intent — deterministic parse of a natural-language swap ask (A2c).
//  Mirrors lib/vote-intent: a cheap, pure gate the chat route runs when a CoW
//  service is active. Detection is deliberately conservative: a full
//  amount+pair match proceeds; a swap-ish message with missing pieces gets a
//  clarifying `problem`; anything else falls through to normal routing.
//  Amount parsing stays HUMAN here — atoms conversion (decimals!) happens at
//  build time via humanToAtoms, where the token is resolved.
// ─────────────────────────────────────────────────────────────────────────

import type { WorkingContext } from './working-context'
import { autoSellLive } from './autopilot-live'
import { canonicalChainWord, chainMentions, normalizeArrows, normalizeWorth, wordDistance } from './chain-lexicon'
import { buysNativeEth, chainById } from './chains'

export interface SwapIntent {
  isSwap: boolean
  mode?: 'swap' | 'limit'
  sellAmountHuman?: string
  /** Dollar-denominated sell ("swap $1 worth of ETH…") — the route prices the
   *  token and converts to sellAmountHuman before building. Exactly one of
   *  sellAmountHuman / sellAmountUsd is set on a complete parse. */
  sellAmountUsd?: string
  /** Unset on a buy-dollar ask with no spend token named ("buy $5 of AAPL")
   *  — the route fills in the chain's primary stable. */
  sellToken?: string
  /** Unset on a bare sell with no buy side named ("sell $50 of ETH") — the
   *  route fills in the chain's primary stable (chips when the sell side IS
   *  the stable). */
  buyToken?: string
  /** Limit orders only: the minimum acceptable buy amount (the named price). */
  buyAmountAtLeastHuman?: string
  /** Market asks that name an amount on the BUY side too ("convert 1 USDC
   *  to 1 USDG"). Recorded, never promised — builds are exact-input, and an
   *  exact-output swap is a different artifact. Its job is to stop the buy
   *  TOKEN from being lost to the number sitting in front of it. */
  buyAmountNamedHuman?: string
  /** "sell all my AAPL" / "sell my entire ETH balance" — the whole holding,
   *  sized from the LIVE balance at build time (the transfer layer's 'all'
   *  sentinel, mirrored). The parse carries no number: the route reads the
   *  balance, refuses BY NAME when it's zero, and quotes the resolved amount
   *  in the guard notes before anything is signed. Never set alongside
   *  sellAmountHuman / sellAmountUsd on a fresh parse. */
  sellAll?: true
  /** "buy $12 of AAPL with my credit card" — the spend clause named FIAT,
   *  not a token. The clause is stripped before parsing (it used to land in
   *  the sell-token slot: prod ask_failures 2026-08-31 answered "I don't
   *  know the token 'vredit'" to a stranger holding $11 of ETH); the flag
   *  records the preference for the funding layer. The build itself is
   *  unchanged — a funded wallet spends its own stable, an empty one reaches
   *  the on-ramp chip through the ordinary shortfall path. */
  viaCard?: true
  /** Set when the message is clearly a swap ask but under-specified. */
  problem?: string
  /** A price-triggered sell with no amount ("sell my eth when it hits
   *  $4000") — the named USD price. The clarify offers limit-order chips at
   *  this price whose resumes round-trip LIMIT_RE. */
  limitPriceUsd?: string
}

const NOT_SWAP: SwapIntent = { isSwap: false }

// ── Cross-chain detection ────────────────────────────────────────────────────
// The native venue layer (Uniswap/CoW) is Base-only by design. A swap ask
// that names OTHER chains ("swap 1 USDC from base to arbitrum", "bridge to
// solana") must never be hijacked into a Base build or a dead-end clarify —
// it belongs to a cross-chain agent (NEAR Intents). Chain words come from
// the shared typo-tolerant lexicon (lib/chain-lexicon): "Etheruem" and
// "arbitum" are real users mid-flow, not strangers ("Etheruem" fell to the
// same-chain clarify live, 2026-07-22). Short/ambiguous names (sol, ton,
// near, tron, sui, op) only count next to a chain preposition — "a ton of
// USDC" is not a chain.

export interface CrossChainRead {
  /** True when the ask clearly spans chains (or explicitly says so). */
  crossChain: boolean
  /** Distinct canonical chains the message names, detection order. */
  chains: string[]
}

/** Pure read of the chains a message names + whether it's a cross-chain ask. */
export function detectCrossChain(message: string): CrossChainRead {
  const distinct = chainMentions(message).map((m) => m.chain)
  const explicit = /\bcross[\s-]?chain\b/i.test(message) || (/\bbridge\b/i.test(message) && distinct.length >= 1)
  return { crossChain: distinct.length >= 2 || explicit, chains: distinct }
}

// ── Cross-chain agent resolution ─────────────────────────────────────────────
// Matched on slug/name/description so custom modal-added rows count too.
export const CROSS_CHAIN_MCP_RE = /near[\s-]?intents|cross[\s-]?chain/i

export interface CrossChainAgentRead<T> {
  /** The first working-set agent that claims cross-chain capability. */
  agent?: T
  /** True when that agent can actually be CALLED. A row without an endpoint
   *  (an add-MCP shell whose tool discovery failed — seen live 2026-07-09 as
   *  `near-intents-mcp-yeetful`, endpoint:null, 0 endpoints) contributes
   *  nothing to the planner menu; routing a swap at it makes the planner
   *  hallucinate venue options. Unusable → answer honestly instead. */
  usable: boolean
}

/** Find the working set's cross-chain-capable agent and whether it's callable. */
export function crossChainAgentOf<T extends { slug: string; name: string; description?: string | null; endpoint?: string | null }>(
  servers: T[],
): CrossChainAgentRead<T> {
  const agent = servers.find((s) => CROSS_CHAIN_MCP_RE.test(`${s.slug} ${s.name} ${s.description ?? ''}`))
  return { agent, usable: !!agent?.endpoint }
}

const AMOUNT = String.raw`(\d+(?:\.\d+)?)`
const TOKEN = String.raw`\$?([a-zA-Z]{2,10}|0x[0-9a-fA-F]{40})`
// "$1" / "1 dollar" / "1.50 usd" / "5 bucks" — group 1 xor group 2 carries
// the number. Users hedge dollar asks ("about $1 worth"), so a filler word
// is tolerated before the amount (the live 2026-07-14 dead-end: "can i swap
// about $1 worth of ETH for USDG?").
const FILLER = String.raw`(?:(?:about|around|roughly|approximately|approx\.?|~)\s*)?`
const USD_AMOUNT = String.raw`(?:\$\s?(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s?(?:dollars?|usd|bucks?))`
const usdOf = (m: RegExpMatchArray, i: number) => m[i] ?? m[i + 1]

// "swap/sell/convert/trade 100 USDC for/to/into WETH". The buy side may
// carry its OWN amount ("convert 1 USDC to 1 USDG" — users restate the
// parity they expect; live 2026-09-03 that phrasing lost the buy token
// entirely and fell to the bare-sell branch). Builds are exact-INPUT, so
// the named output is recorded (buyAmountNamedHuman) and never promised —
// but losing the buy token to it was strictly worse: the ask then defaulted
// its own target and, for a stable pair, refused itself as sell==buy. A
// PRICED reading of that second number is the limit grammar, which only
// claims when the word "limit" is present (LIMIT_RE, checked first).
const MARKET_RE = new RegExp(
  String.raw`\b(?:swap|sell|convert|trade)\s+${AMOUNT}\s*${TOKEN}\s+(?:for|to|into)\s+(?:${AMOUNT}\s*)?${TOKEN}\b`,
  'i',
)
// "swap (about) $1 (worth) of/in ETH for/to/into USDG" — dollar-denominated
// sell; the route prices the token and converts before building.
const DOLLAR_MARKET_RE = new RegExp(
  String.raw`\b(?:swap|sell|convert|trade)\s+${FILLER}${USD_AMOUNT}(?:\s+worth)?\s+(?:of|in)\s+${TOKEN}\s+(?:for|to|into)\s+${TOKEN}\b`,
  'i',
)
// "buy (about) $5 (worth) of/in AAPL (with/using USDG)" — spend token
// optional; the route defaults it to the chain's primary stable. Stock asks
// arrive share-flavored too ("buy $20 shares of AAPL", "buy $20 worth of
// shares of AAPL" — live 2026-07-22: the phrasing missed this grammar and
// fell to the planner, which quoted and asked for a confirm instead of
// building the signable swap in one turn).
const BUY_DOLLAR_RE = new RegExp(
  String.raw`\bbuy\s+${FILLER}${USD_AMOUNT}(?:\s+worth)?\s+(?:(?:of|in)\s+(?:shares?\s+(?:of|in)\s+)?|shares?\s+(?:of|in)\s+)${TOKEN}(?:\s+(?:with|using)\s+${TOKEN})?`,
  'i',
)
// "buy $20 eth on base" — the "of"-less dollar buy strangers actually type
// (squad 2026-08-18 ask inventory: fell to the planner). Same shape, the
// connector dropped; the token slot must hold a real symbol (never
// "with"/"worth"/a chain word), checked at the call site.
const BUY_DOLLAR_BARE_RE = new RegExp(
  String.raw`\bbuy\s+${FILLER}${USD_AMOUNT}\s+${TOKEN}\b(?:\s+(?:with|using)\s+${TOKEN})?`,
  'i',
)
// "buy 5 shares of AAPL" — a share-COUNT ask. Buys here are sized in what
// you spend, not what you receive (exact-output stock swaps aren't wired),
// so this clarifies deterministically toward the dollar phrasing instead of
// falling to the planner's quote-and-confirm detour.
const BUY_SHARES_COUNT_RE = new RegExp(String.raw`\bbuy\s+${FILLER}${AMOUNT}\s+shares?\s+(?:of|in)\s+${TOKEN}`, 'i')
// "I need $50 of USDG on Robinhood, can you make that happen?" — an
// ACQUISITION ask: no buy/swap verb, but the same shape as a dollar buy
// (dollars + target token; the spend token is the route's to default).
// Live 2026-07-23: this exact ask fell to the planner, which replied
// "USDG is not a standard token" — about the one token Robinhood Chain
// trades everything against. When the target IS the chain's own stable,
// the route answers with the funding plan instead of a swap.
const NEED_DOLLAR_RE = new RegExp(
  String.raw`\b(?:i\s+)?(?:need|want|get\s+me)\s+${FILLER}${USD_AMOUNT}(?:\s+worth)?\s+(?:of|in)\s+${TOKEN}\b`,
  'i',
)
// "sell/swap $50 (worth) of/in ETH" — a sell with NO buy side named (the
// chart overlay's Sell chip sends exactly this shape). The route fills the
// buy side with the chain's primary stable — the mirror of the buy-dollar
// default. Live 2026-07-28: "Sell $50 of ETH" got the prose clarify, the
// typed "USDC" answer fell to the planner, and the planner called CoW with
// an invalid chain enum — three turns, nothing built.
const SELL_DOLLAR_NO_TARGET_RE = new RegExp(
  String.raw`\b(?:swap|sell|convert|trade)\s+${FILLER}${USD_AMOUNT}(?:\s+worth)?\s+(?:of|in)\s+${TOKEN}\b`,
  'i',
)
// "sell 0.25 ETH" — unit-amount sell, no buy side named.
const SELL_UNIT_NO_TARGET_RE = new RegExp(String.raw`\b(?:swap|sell|convert|trade)\s+${AMOUNT}\s*${TOKEN}\b`, 'i')
// The no-target token slot must hold a real symbol: filler words ("sell 2 of
// my NFTs" puts "of" there) and dollar words never claim; chain words are
// guarded separately (canonicalChainWord, ≥5 chars — eth/base stay tokens).
const NO_TARGET_STOPWORDS = /^(?:of|my|the|an?|to|for|in|on|at|it|that|this|these|them|some|all|more|worth|usd|dollars?|bucks?|shares?|percent|pct|nfts?)$/i
const claimableBareToken = (tok: string) => !NO_TARGET_STOPWORDS.test(tok) && !(tok.length >= 5 && canonicalChainWord(tok))
// "sell all my AAPL (for USDG)" / "sell my entire ETH balance" / "swap all
// of my USDC for ETH" — the WHOLE holding, no number in the ask. Live
// 2026-09-07: "Sell all my AAPL for USDG on Robinhood Chain" fell to the
// planner (a walkthrough, no artifact) while the same ask with the number
// typed in built a guarded txChain. The transfer layer has carried this
// sentinel since #473 ("send all my USDC…"); sells get the same contract:
// the parse marks `sellAll`, the route sizes it from the live balance at
// build time. The holding noun after the token ("balance", "shares",
// "position") is decoration; the buy side is optional exactly like the
// bare-sell grammars below and may carry its own restated amount (MARKET_RE's
// buyAmountNamedHuman rule).
const ALL_OF = String.raw`(?:all\s+(?:of\s+)?(?:my|the|your)\s+|my\s+(?:entire|whole)\s+|(?:the\s+)?entire\s+)`
const HOLDING_NOUN = String.raw`(?:\s+(?:balance|holdings?|position|bag|tokens?|coins?|shares?|stock))?`
const SELL_ALL_RE = new RegExp(
  String.raw`\b(?:swap|sell|convert|trade)\s+${ALL_OF}${TOKEN}${HOLDING_NOUN}(?:\s+(?:for|to|into)\s+(?:${AMOUNT}\s*)?${TOKEN}\b)?`,
  'i',
)
// Dollar amounts on OTHER venues (perps etc.) must not be hijacked into a
// spot swap — "buy $12 of ETH on hyperliquid" belongs to the HL exec layer.
const OTHER_VENUE_RE = /\bhyperliquid\b|\bperp(?:s|etual)?\b|\bleverage\b|\b\d+x\b/i
// "limit … sell 0.5 WETH for/at/when it hits (at least) 1750 USDC"
const LIMIT_RE = new RegExp(
  String.raw`\b(?:sell|swap)\s+${AMOUNT}\s*${TOKEN}\s+(?:for|at|when(?:\s+it)?\s+hits?)\s+(?:at\s+least\s+)?${AMOUNT}\s*${TOKEN}\b`,
  'i',
)
// "limit … buy 1 UNI for/with/using (at most) 4 USDC" — the BUY-led mirror,
// and the operands INVERT: the first amount is what you RECEIVE (the order's
// minimum buy), the second is what you SPEND. Live 2026-08-03: "place a limit
// order to buy 1 UNI for 4 USDC on base" matched neither the sell-led grammar
// nor the clarify fallback, so it reached the planner — which said it couldn't
// execute orders and then recommended Uniswap, CoW Swap and 1inch BY NAME.
// A competitor referral on a money ask, for a swap we build natively.
// NO bare "at" here (the sell form's third connector): "buy 10 UNI at 3 USDC"
// reads as a PER-UNIT price, and the sell-led convention is TOTAL — claiming
// it would rest a 3-USDC order while the user believes they placed a 30-USDC
// one. Ambiguous phrasing earns the clarify, which names both amounts.
const LIMIT_BUY_RE = new RegExp(
  String.raw`\bbuy\s+${AMOUNT}\s*${TOKEN}\s+(?:for|with|using)\s+(?:at\s+most\s+|no\s+more\s+than\s+|under\s+)?${AMOUNT}\s*${TOKEN}\b`,
  'i',
)
/**
 * The example phrasings the limit clarify offers — BOTH operand orders, and
 * both must round-trip this parser (harness-pinned). A clarify that suggests
 * an unparsable phrasing is a dead-end with extra steps.
 */
export const LIMIT_EXAMPLES = ['sell 0.5 WETH for at least 1750 USDC', 'buy 1 UNI for at most 4 USDC'] as const
// "swap USDC for WETH" — a pair with no amount → ask how much.
const PAIR_NO_AMOUNT_RE = new RegExp(
  String.raw`\b(?:swap|convert|trade)\s+${TOKEN}\s+(?:for|to|into)\s+${TOKEN}\b`,
  'i',
)
// Swap-ish enough to clarify (imperative + a number somewhere) — plain
// questions like "what is a swap?" fall through to normal routing. `buy`
// counts only under an explicit "limit" (opts.includeBuy): a buy-led limit
// ask that misses the grammar must still clarify instead of reaching the
// planner, but widening the GENERAL fallback would let this gate claim buys
// that belong to other layers (perp buys, NFT buys, stock share counts) —
// this predicate runs outside the OTHER_VENUE guard.
const swapish = (message: string, opts: { includeBuy?: boolean } = {}) =>
  PAIR_NO_AMOUNT_RE.test(message) ||
  ((opts.includeBuy ? /\b(?:swap|convert|sell|buy)\b/i : /\b(?:swap|convert)\b|\bsell\b/i).test(message) && /\d/.test(message))

// "sell my eth when it hits $4000" / "sell 0.5 ETH if it reaches $4k" — a
// price-triggered sell without the word "limit" and (usually) without an
// amount. Squad 2026-08-18 ask inventory: fell to the prose clarify. It is a
// CoW limit order in disguise (a line ABOVE market; a line below market is a
// stop — the Spot Guardian's job), so it clarifies with limit chips at the
// named price instead of "say the amount and pair".
const PRICE_TRIGGER_SELL_RE = new RegExp(
  String.raw`\bsell\s+(?:all\s+(?:of\s+)?)?(?:my\s+)?(?:${AMOUNT}\s*)?${TOKEN}\s+(?:when|if|once|as\s+soon\s+as)\s+(?:it|the\s+price|price)\s+(?:hits?|reach(?:es)?|gets?\s+to|touch(?:es)?|is\s+at|goes\s+(?:above|over|to))\s+\$?(\d+(?:\.\d+)?)\s*(k)?\b`,
  'i',
)

// ── Entry normalization — typos of OUR OWN example phrasings ──────────────
// "buy $12 orth of AAPL" (prod 2026-09-07): the grammar's optional "worth"
// didn't match, the bare-buy shape claimed "$12 orth" and answered "I don't
// know the token 'orth'". normalizeWorth (lib/chain-lexicon) is shared with
// the HL, Aave and jobs grammars, which all read the same "$N worth of" slot.
//
// "buy $12 of AAPL with my credit card" / "using vredit cartd" / "by card":
// a spend clause naming FIAT. Strip it (the grammar would read the first
// word as the sell token) and remember the preference. Words are matched
// typo-tolerantly against the fiat vocabulary; a clause whose words are all
// tokens ("using ETH") is left alone.
const FIAT_WORDS = ['credit', 'debit', 'card', 'cash', 'fiat', 'bank', 'apple', 'google', 'pay', 'paypal', 'venmo', 'stripe', 'onramp', 'ramp', 'account', 'transfer', 'wire']
//
// "buy with card $30 worth of APPL" (prod 2026-12-01): the clause sits BEFORE
// the amount. The lookahead only knew a clause that ended the sentence, so no
// grammar read the ask, the intent net re-worded it as "Buy $30 of APPL" and
// the card was gone by the time the funding plan answered. A clause followed
// by the amount is the same clause.
const FIAT_CLAUSE_RE = /\s+(?:with|using|via|by|from|through)\s+((?:(?:my|a|the|an)\s+)?[a-zA-Z-]{2,12}(?:\s+[a-zA-Z-]{2,12}){0,2})(?=\s*(?:[,.!?]|$|\s+(?:on|to|for|then|and)\b|\s+[$€£]?\d))/i
/** What a chip appends so a card ask is still a card ask after a clarify
 *  (a ticker pick, a size pick, the intent net's reading). It round-trips
 *  stripFiatSpend back to `viaCard`. */
export const CARD_CLAUSE = ' with a card'
const fiatish = (w: string) => FIAT_WORDS.some((f) => w === f || (w.length >= 4 && wordDistance(w, f) <= (w.length >= 6 ? 2 : 1)))
function stripFiatSpend(text: string): { text: string; viaCard: boolean } {
  const m = text.match(FIAT_CLAUSE_RE)
  if (!m) return { text, viaCard: false }
  const words = m[1].toLowerCase().replace(/^(?:my|a|the|an)\s+/, '').split(/\s+/)
  // "from my Base account" / "using my Arbitrum wallet" names WHERE the
  // money is, not a card — "account" is fiat-ish, but a chain word inside
  // the clause wins: keep the chain as a plain "on <chain>" and never flag
  // the card preference (squad SECURITY note, 2026-09-08: the strip must
  // not drop a chain the user named).
  const named = chainMentions(m[1]).find((c) => words.includes(c.word.toLowerCase()))
  if (named) return { text: text.replace(m[0], ` on ${named.chain}`), viaCard: false }
  if (!words.some(fiatish)) return { text, viaCard: false }
  return { text: text.replace(m[0], ''), viaCard: true }
}

// "Build a Uniswap swap: 50 USDC for cbBTC" (a seeded splash chip) — the
// colon after the verb hid a fully-specified pair behind "say the amount and
// pair", the exact re-ask-for-what-was-typed the lexicon contract forbids.
const VERB_COLON_RE = /\b(swap|buy|sell|convert|trade)\s*:\s*(?=\$?\d)/gi

export function parseSwapIntent(rawMessage: string): SwapIntent {
  const fiat = stripFiatSpend(normalizeWorth(normalizeArrows(rawMessage.replace(VERB_COLON_RE, '$1 '))))
  const parsed = parseSwapIntentInner(fiat.text)
  return fiat.viaCard && parsed.isSwap ? { ...parsed, viaCard: true } : parsed
}

function parseSwapIntentInner(message: string): SwapIntent {
  // "for at least / at most" IS the limit-order phrase — our own
  // LIMIT_EXAMPLES read that way — so it opens the limit grammar with or
  // without the word "limit" (squad 2026-09-08: the bare example answered
  // "I don't know the token “at”", the lexicon contract's one forbidden
  // shape — re-asking for what the user typed).
  const wantsLimit = /\blimit\b/i.test(message) || /\bfor\s+at\s+(?:least|most)\b/i.test(message)

  if (!wantsLimit && !OTHER_VENUE_RE.test(message)) {
    const pt = message.match(PRICE_TRIGGER_SELL_RE)
    if (pt && claimableBareToken(pt[2])) {
      const price = String(Number(pt[3]) * (pt[4] ? 1000 : 1))
      return {
        isSwap: true,
        sellToken: pt[2],
        ...(pt[1] ? { sellAmountHuman: pt[1] } : {}),
        limitPriceUsd: price,
        problem: `A sell at a named price is a limit order — say it as one: “limit order: sell 0.1 ${pt[2].toUpperCase()} for at least ${Number((0.1 * Number(price)).toFixed(2))} USDC”.${autoSellLive() ? ` (If $${price} is BELOW today's price, that's a stop — “protect my spot ${pt[2].toUpperCase()} if it drops to $${price}”.)` : ''}`,
      }
    }
  }

  if (wantsLimit) {
    const m = message.match(LIMIT_RE)
    if (m) {
      return {
        isSwap: true,
        mode: 'limit',
        sellAmountHuman: m[1],
        sellToken: m[2],
        buyAmountAtLeastHuman: m[3],
        buyToken: m[4],
      }
    }
    // Buy-led: the amounts arrive in the OPPOSITE order — group 1/2 is the
    // buy side (the minimum you'll accept), group 3/4 is what you spend.
    // Checked second so a message carrying both verbs keeps the sell reading.
    const bm = message.match(LIMIT_BUY_RE)
    if (bm) {
      return {
        isSwap: true,
        mode: 'limit',
        sellAmountHuman: bm[3],
        sellToken: bm[4],
        buyAmountAtLeastHuman: bm[1],
        buyToken: bm[2],
      }
    }
    if (swapish(message, { includeBuy: true })) {
      return {
        isSwap: true,
        problem: `For a limit order, name both sides — e.g. “limit order: ${LIMIT_EXAMPLES[0]}” or “limit order: ${LIMIT_EXAMPLES[1]}”.`,
      }
    }
    return NOT_SWAP
  }

  const m = message.match(MARKET_RE)
  if (m) {
    // "swap 1 USDC to arbitrum" — the buy slot holds a CHAIN, not a token.
    // Building a token literally named "ARBITRUM" is a dead-end (or worse);
    // this is a cross-chain move missing its origin — say exactly that.
    // Four-letter-and-under words (eth, sol, base) stay tokens: too ambiguous.
    const destChain = m[4].length >= 5 ? canonicalChainWord(m[4]) : null
    if (destChain) {
      return {
        isSwap: true,
        problem: `Which chain should the ${m[1]} ${m[2].toUpperCase()} come FROM? That looks like a cross-chain move — say e.g. “swap ${m[1]} ${m[2].toUpperCase()} from Base to ${destChain}” and I'll build it.`,
      }
    }
    return {
      isSwap: true,
      mode: 'swap',
      sellAmountHuman: m[1],
      sellToken: m[2],
      buyToken: m[4],
      ...(m[3] ? { buyAmountNamedHuman: m[3] } : {}),
    }
  }
  if (!OTHER_VENUE_RE.test(message)) {
    // Whole-holding sells. Checked before every sized grammar: none of them
    // can match (they all need a digit), but the ORDER documents the claim.
    // A cadence word means a schedule, never a one-shot liquidation.
    const sa = message.match(SELL_ALL_RE)
    if (sa && claimableBareToken(sa[1]) && !/\b(?:every|each|daily|weekly|monthly)\b/i.test(message)) {
      // "sell all my USDC to arbitrum" — the buy slot holds a CHAIN: the
      // MARKET_RE cross-chain rule, same wording.
      const destChain = sa[3] && sa[3].length >= 5 ? canonicalChainWord(sa[3]) : null
      if (destChain) {
        return {
          isSwap: true,
          problem: `Which chain should the ${sa[1].toUpperCase()} come FROM? That looks like a cross-chain move — say e.g. “swap all my ${sa[1].toUpperCase()} from Base to ${destChain}” and I'll build it.`,
        }
      }
      return {
        isSwap: true,
        mode: 'swap',
        sellAll: true,
        sellToken: sa[1],
        ...(sa[3] && claimableBareToken(sa[3]) ? { buyToken: sa[3] } : {}),
        ...(sa[2] && sa[3] ? { buyAmountNamedHuman: sa[2] } : {}),
      }
    }
    const dm = message.match(DOLLAR_MARKET_RE)
    if (dm) {
      return { isSwap: true, mode: 'swap', sellAmountUsd: usdOf(dm, 1), sellToken: dm[3], buyToken: dm[4] }
    }
    const bm = message.match(BUY_DOLLAR_RE)
    if (bm) {
      // sellToken stays unset when no spend token is named — the route fills
      // in the chain's primary stable (USDC on Base, USDG on Robinhood).
      return { isSwap: true, mode: 'swap', sellAmountUsd: usdOf(bm, 1), buyToken: bm[3], sellToken: bm[4] }
    }
    const bb = message.match(BUY_DOLLAR_BARE_RE)
    if (bb && claimableBareToken(bb[3]) && !/^(?:with|using|worth|shares?)$/i.test(bb[3]) && !/\b(?:every|each|daily|weekly|monthly)\b/i.test(message)) {
      return { isSwap: true, mode: 'swap', sellAmountUsd: usdOf(bb, 1), buyToken: bb[3], sellToken: bb[4] }
    }
    const sm = message.match(BUY_SHARES_COUNT_RE)
    if (sm) {
      // buyToken rides along so the clarify can offer preset-$ chips.
      return {
        isSwap: true,
        buyToken: sm[2],
        problem: `Buys here are sized by what you spend — say it in dollars ("buy $20 of ${sm[2].toUpperCase()}") and I'll build it at the live price.`,
      }
    }
    // Acquisition asks ride the dollar-buy shape: "I need $50 of USDG" ≡
    // "buy $50 of USDG" as far as the route is concerned (the route's
    // stable-target branch decides funding-plan vs swap). Checked LAST so a
    // real verb ("I want to swap 1 USDC for WETH") keeps its own grammar,
    // and never on cadence asks — "I need $10 of AAPL every week" belongs
    // to the DCA layer, and a one-shot buy would silently eat the schedule.
    const nm = message.match(NEED_DOLLAR_RE)
    if (nm && !/\b(?:every|each|daily|weekly|monthly)\b/i.test(message)) {
      return { isSwap: true, mode: 'swap', sellAmountUsd: usdOf(nm, 1), buyToken: nm[3] }
    }
    // Sells with no buy side — the route defaults the buy to the chain's
    // primary stable (selling the stable itself asks with chips instead).
    const sd = message.match(SELL_DOLLAR_NO_TARGET_RE)
    if (sd && claimableBareToken(sd[3])) {
      return { isSwap: true, mode: 'swap', sellAmountUsd: usdOf(sd, 1), sellToken: sd[3] }
    }
    const su = message.match(SELL_UNIT_NO_TARGET_RE)
    if (su && claimableBareToken(su[2])) {
      return { isSwap: true, mode: 'swap', sellAmountHuman: su[1], sellToken: su[2] }
    }
  }
  if (swapish(message)) {
    // A pair with no amount ("swap USDC for WETH") stays under-specified
    // (`problem` set — callers gate on it) but CARRIES the pair, so the
    // route can answer with tappable preset amounts instead of prose
    // homework. A chain word in either slot is a cross-chain shape, not a
    // pair — carry nothing.
    const pm = message.match(PAIR_NO_AMOUNT_RE)
    const pairOk = pm && claimableBareToken(pm[1]) && claimableBareToken(pm[2])
    return {
      isSwap: true,
      problem: 'Say the amount and pair — e.g. “swap 100 USDC for WETH” or “swap $5 of ETH for USDG”.',
      ...(pairOk ? { sellToken: pm[1], buyToken: pm[2] } : {}),
    }
  }
  return NOT_SWAP
}

// ── Chip-bearing clarifies ───────────────────────────────────────────────────
// When a swap ask IS under-specified, hand the user options to TAP, not
// homework (live 2026-07-28: the chart chip's "Sell $50 of ETH" got "Say the
// amount and pair…" and the typed answers fell to the planner). Every resume
// is a COMPLETE ask that round-trips parseSwapIntent — the chip is the
// contract, same as funding/DCA/stock-pairing chips.

export interface SwapClarifyChips {
  reply: string
  question: string
  options: { label: string; resume: string }[]
}

const PRESET_USD = [25, 50, 100] as const

/**
 * Compose a chip clarify for an under-specified swap intent, or null when the
 * parse doesn't pin enough to write complete resumes (prose is all that's
 * left then). `targets` supplies buy-side candidates for a stable sell —
 * chain-aware, so the route passes the chain's own token list.
 */
export function swapClarify(intent: SwapIntent, opts: { targets?: string[] } = {}): SwapClarifyChips | null {
  if (!intent.isSwap || intent.mode === 'limit') return null
  const sell = intent.sellToken?.toUpperCase()
  const buy = intent.buyToken?.toUpperCase()
  // A whole-holding sell IS sized — the route reads the balance at build.
  const amountless = !intent.sellAmountHuman && !intent.sellAmountUsd && !intent.sellAll
  // Price-triggered sell ("sell my eth when it hits $4000") → limit chips at
  // that price; every resume is the LIMIT_RE contract, USDC as the receive
  // side (the route resolves the chain stable at build).
  if (intent.limitPriceUsd && sell) {
    const price = Number(intent.limitPriceUsd)
    const sizes = intent.sellAmountHuman ? [Number(intent.sellAmountHuman)] : [0.05, 0.1, 0.25]
    const opt = (units: number) => ({
      label: `Sell ${units} ${sell} at $${price}`,
      resume: `limit order: sell ${units} ${sell} for at least ${Number((units * price).toFixed(2))} USDC`,
    })
    return {
      reply: `A sell at a named price is a **limit order** (CoW fills it if the market gets there; nothing moves until then). Pick a size at $${price}, or say one — “limit order: sell 0.1 ${sell} for at least ${Number((0.1 * price).toFixed(2))} USDC”.${autoSellLive() ? ` If $${price} is below today's price, you want a stop instead: “protect my spot ${sell} if it drops to $${price}”.` : ''}`,
      question: `Sell how much ${sell} at $${price}?`,
      options: sizes.length === 1 ? [opt(sizes[0]), { label: 'Not now', resume: 'Never mind — leave my funds where they are.' }] : sizes.map(opt),
    }
  }
  // Pair known, amount missing ("swap USDC for WETH") → preset $ amounts.
  if (sell && buy && amountless) {
    return {
      reply: `How much ${sell} → ${buy}? Pick an amount, or say one — “swap $5 of ${sell} for ${buy}”, “swap 100 ${sell} for ${buy}”.`,
      question: `How much ${sell}?`,
      options: PRESET_USD.map((usd) => ({ label: `$${usd}`, resume: `Swap $${usd} of ${sell} for ${buy}` })),
    }
  }
  // Target known, amount missing ("buy 5 shares of AAPL" — sized by what you
  // spend, so the chips restate it in dollars).
  if (!sell && buy && amountless) {
    return {
      reply: `Buys are sized by what you spend — pick an amount for ${buy}, or say one (“buy $20 of ${buy}”).`,
      question: `How much ${buy}?`,
      // A card ask keeps its card: the size pick answers "how much", not
      // "from which money".
      options: PRESET_USD.map((usd) => ({ label: `$${usd}`, resume: `Buy $${usd} of ${buy}${intent.viaCard ? CARD_CLAUSE : ''}` })),
    }
  }
  // Amount known, buy side missing, and the sell side is the chain's own
  // stable ("sell $50 of USDC") — no honest default; offer the chain's
  // targets. Two minimum: one option is not a question (lib/clarify drops
  // single-option payloads client-side).
  const targets = opts.targets ?? []
  if (sell && !buy && !amountless && targets.length >= 2) {
    const amountPhrase = intent.sellAll ? `all my ${sell}` : intent.sellAmountUsd ? `$${intent.sellAmountUsd} of ${sell}` : `${intent.sellAmountHuman} ${sell}`
    return {
      reply: `Swap ${amountPhrase} into what? Pick a target, or name any token (“swap ${amountPhrase} for ETH”).`,
      question: `Buy what with the ${sell}?`,
      options: targets.slice(0, 4).map((t) => ({ label: t.toUpperCase(), resume: `Swap ${amountPhrase} for ${t.toUpperCase()}` })),
    }
  }
  return null
}

// ── Venue pick for a same-chain swap ask ─────────────────────────────────────

/** Why pickSwapVenue chose its venue: the route traces it. */
export type SwapVenueReason = 'named-uniswap' | 'set-uniswap' | 'default-cow' | 'no-cow-book' | 'native-eth-buy'

/**
 * Which native venue builds a same-chain swap ask. Uniswap when the message
 * names it, or the working set carries Uniswap without CoW; otherwise CoW,
 * the no-preference default. Two exceptions send a CoW pick to Uniswap:
 *   - the chain has no CoW order book;
 *   - a MARKET buy of native ETH. A CoW order pays WETH, which can't pay gas,
 *     and CoW's native-ETH payout is a 2300-gas transfer that smart-contract
 *     wallets can't receive. Uniswap v3 unwraps in the same multicall. An ask
 *     that names CoW keeps CoW (its card says WETH), and limit orders stay on
 *     CoW (resting orders only exist there).
 */
export function pickSwapVenue(input: {
  message: string
  intent: Pick<SwapIntent, 'mode' | 'buyToken'>
  chainId: number
  uniActive: boolean
  cowActive: boolean
}): { venue: 'uniswap' | 'cow'; reason: SwapVenueReason } {
  const { message, intent, chainId, uniActive, cowActive } = input
  if (/\buni\s?swap\b|\buni\b/i.test(message)) return { venue: 'uniswap', reason: 'named-uniswap' }
  if (uniActive && !cowActive) return { venue: 'uniswap', reason: 'set-uniswap' }
  const chain = chainById(chainId)
  if (chain && !chain.cow) return { venue: 'uniswap', reason: 'no-cow-book' }
  const namesCow = /\bcow(?:\s?swap)?\b/i.test(message)
  if (!namesCow && chain?.uniswap && intent.mode !== 'limit' && intent.buyToken && buysNativeEth(intent.buyToken, chainId)) {
    return { venue: 'uniswap', reason: 'native-eth-buy' }
  }
  return { venue: 'cow', reason: 'default-cow' }
}

// ── Working context for swap/order artifacts (invariant #11) ─────────────────
// A returned artifact is a PENDING action the user is looking at: the next
// turn's "actually make it 2 USDC" / "cancel that" must resolve against it,
// not against a re-parse of prose.

/**
 * The working context a swap/order artifact turn returns. `pending.kind`:
 * 'order' = a CoW EIP-712 order awaiting SignOrderButton; 'swap' = a Uniswap
 * transaction awaiting SendTxButton. The prior turn's scope/offers are carried
 * — building a swap doesn't erase the list the user was just shown.
 */
export function swapWorkingContext(intent: SwapIntent, venue: 'uniswap' | 'cow' | 'lifi', prior?: WorkingContext, chainId?: number): WorkingContext {
  const mode = intent.mode ?? 'swap'
  const sellToken = (intent.sellToken ?? '').toUpperCase()
  const buyToken = (intent.buyToken ?? '').toUpperCase()
  const amount = intent.sellAmountHuman ?? ''
  return {
    v: 1,
    age: 0,
    ...(prior?.scope ? { scope: prior.scope } : {}),
    ...(prior?.offers ? { offers: prior.offers } : {}),
    pending: {
      kind: venue === 'cow' ? 'order' : 'swap',
      summary: `${mode === 'limit' ? 'limit order' : 'swap'} ${amount} ${sellToken} → ${buyToken} on ${venue === 'cow' ? 'CoW' : venue === 'lifi' ? 'the chain’s own venue (LiFi-routed)' : 'Uniswap'} — awaiting the user's signature`,
      data: {
        sellToken,
        buyToken,
        amount,
        venue,
        mode,
        // The chain the artifact was built for — "make it 2" amends rebuild
        // on the SAME chain, never silently back on Base.
        ...(chainId && chainId !== 8453 ? { chainId: String(chainId) } : {}),
        ...(intent.buyAmountAtLeastHuman ? { buyAmountAtLeast: intent.buyAmountAtLeastHuman } : {}),
      },
    },
  }
}

export type SwapFollowUp = { kind: 'cancel' } | { kind: 'amend'; intent: SwapIntent }

const CANCEL_RE =
  /^(?:no[,.!]?\s*)?(?:cancel|scratch|drop|abandon|abort|forget|nevermind|never\s+mind|don'?t\s+(?:do|send|sign|submit))(?:\s+(?:it|that|this|the))?(?:\s+(?:swap|order|trade|one))?[.!\s]*$/i
// "actually make it 2 USDC" / "change it to 0.5" / bare "2 USDC". The verb is
// optional only when a token is named — a lone number is too ambiguous to
// hijack (it could be answering a numbered list).
const AMEND_RE = new RegExp(
  String.raw`^(?:ok(?:ay)?[,.]?\s*)?(?:actually[,.]?\s*)?(?:(make\s+(?:it|that)|change\s+(?:it|that)(?:\s+to)?|let'?s\s+do|how\s+about|do)\s+)?${AMOUNT}\s*([a-zA-Z]{2,10})?(?:\s+instead)?[.!?\s]*$`,
  'i',
)

const AMEND_USD_RE = new RegExp(
  String.raw`^(?:ok(?:ay)?[,.]?\s*)?(?:actually[,.]?\s*)?(?:(make\s+(?:it|that)|change\s+(?:it|that)(?:\s+to)?|let'?s\s+(?:do|go\s+with)|how\s+about|do|just)\s+)?${USD_AMOUNT}(?:\s+worth)?(?:\s+(?:of|in)\s+(?:it|that|([a-zA-Z]{2,10})))?(?:\s+instead)?[.!?\s]*$`,
  'i',
)
const DOLLAR_STABLES = new Set(['USDC', 'USDT', 'DAI', 'USDG', 'USDC.E', 'USDBC'])

/**
 * Deterministic follow-up resolution against a pending swap/order artifact.
 * Conservative: anything not clearly a cancel or an amount amendment returns
 * null and the message routes normally.
 */
export function parseSwapFollowUp(
  message: string,
  pending: { kind: string; summary: string; data: Record<string, string> } | undefined,
): SwapFollowUp | null {
  if (!pending || (pending.kind !== 'swap' && pending.kind !== 'order')) return null
  const { sellToken, buyToken, mode } = pending.data
  if (!sellToken || !buyToken) return null
  const text = message.trim()
  if (CANCEL_RE.test(text)) return { kind: 'cancel' }
  // Amending a LIMIT order's sell amount silently changes its price — too
  // surprising to do deterministically. Only market swaps amend.
  if (mode === 'limit') return null
  // Dollar amends: "let's do $2 worth" / "make it $5" / "$2 of UNI instead".
  // A stable sell side takes the dollars 1:1; any other sell side is sized
  // in USD at build (sellAmountUsd). A named token may be either side —
  // "$2 of UNI" against a USDC→UNI swap means spend $2 (2026-10-06,
  // /p/7BPrsP8P9wgA fell to the planner on exactly this).
  const d = text.match(AMEND_USD_RE)
  if (d) {
    const [, verb, usdA, usdB, token] = d
    const usd = usdA ?? usdB
    if (!verb && !token && !/worth/i.test(text)) return null
    if (token && ![sellToken, buyToken].some((t) => t.toUpperCase() === token.toUpperCase())) return null
    const stableSell = DOLLAR_STABLES.has(sellToken.toUpperCase())
    return {
      kind: 'amend',
      intent: stableSell
        ? { isSwap: true, mode: 'swap', sellAmountHuman: usd, sellToken, buyToken }
        : { isSwap: true, mode: 'swap', sellAmountUsd: usd, sellToken, buyToken },
    }
  }
  const m = text.match(AMEND_RE)
  if (!m) return null
  const [, verb, amount, token] = m
  if (!verb && !token) return null
  // A named token must be the SELL side — "make it 2 WETH" against a
  // USDC→WETH order flips the meaning; let it route normally instead.
  if (token && token.toUpperCase() !== sellToken.toUpperCase()) return null
  return { kind: 'amend', intent: { isSwap: true, mode: 'swap', sellAmountHuman: amount, sellToken, buyToken } }
}
