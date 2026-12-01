// ─────────────────────────────────────────────────────────────────────────
//  Native transfer layer — the deterministic, guardrailed path from "send
//  1 USDC on arbitrum to 0x…" to a SIGNABLE artifact. ERC-20 and native
//  ETH, on the first-class registry chains. The riskiest primitive in the
//  whole layer (value leaves to an ARBITRARY recipient, irreversibly), so
//  everything is pinned:
//    · parse is a deterministic SLOT READER that must account for the WHOLE
//      sentence (squad chain-actions, 2026-12-01): a send verb, exactly one
//      amount + token, a 0x/ENS recipient the user typed, and a chain named
//      in the sentence (or the picker's in chat; jobs stay strict). Every
//      word left over after the slots are read must be filler ("please",
//      "the", "my"); anything else is a NAMED problem, never a partial
//      build. More than one recipient or amount is either a job with one
//      step per send (every part complete) or a named problem. NFT-shaped
//      sends belong to lib/nft-layer and are declined by mentionsNft.
//    · amounts: a token amount, "all"/"max", a FRACTION of the live balance
//      ("half my ETH", "25% of my USDC") or a DOLLAR-SIZED send of any token
//      ("$2.50 worth of ETH"). Fractions and dollars are fields on the
//      segment (fractionBps / amountUsd) resolved at BUILD time from the
//      live balance / the depth-fenced price, so a job step re-sizes at
//      sign time. No live price → a named problem, never a guess.
//    · calldata is locally encoded, then re-decoded by an independent
//      guard: transfer(to, amount) on the exact token, recipient and amount
//      exactly as resolved. Native sends pin value === atoms, empty data.
//    · balance is read live before offering — never a send the wallet
//      can't fund.
//    · the venue-neutral policy gate runs at TRANSFER_POLICY_HOST. It is
//      deliberately NOT in NATIVE_VENUE_HOSTS: an arbitrary-recipient send
//      is exactly what a curated allowlist should get to gate; the
//      SpendPolicyFix card offers the allow when a curated account blocks.
//  Used by chat (single ask → SendTxButton) and the jobs runner
//  ('native-transfer' steps in "swap … then send …" chains).
// ─────────────────────────────────────────────────────────────────────────

import { decodeFunctionData, encodeFunctionData, erc20Abi, formatUnits, parseUnits } from 'viem'
import { normalize } from 'viem/ens'
import { chainById, publicClientFor, gasIsStable, STABLE_GAS_RESERVE } from '@/lib/chains'
import { canonicalChainWord, normalizeChainWords, normalizeWorth } from '@/lib/chain-lexicon'
import { resolveToken, tokenDecimals, tokenLabel } from '@/lib/cow'
import { ensureTokenList } from '@/lib/token-list'
import { usdPerToken } from '@/lib/usd-probe'
import { buildReport, policyCheck, type GuardrailCheck, type GuardrailReport } from '@/lib/tx-guardrails'
import { getActiveGrant, recordLedger, spentTodayUsd, toPolicy } from '@/lib/grant-store'
import { mentionsNft } from '@/lib/nft-layer'
import type { EvmTxRequest } from '@/lib/transaction-layer'

/** Spend-attribution host for native sends. NOT always-allowed on purpose —
 *  see the header. Labeled in lib/venue-hosts so the fix-it UI reads well. */
export const TRANSFER_POLICY_HOST = 'transfer.yeetful.com'

export interface TransferSegment {
  /** Human token amount ("5", "0.5"), or a sentinel the builder sizes from
   *  live state at BUILD time (so a job step re-sizes at sign time):
   *   · 'all'      — the full live balance ("send all my USDC…"); ERC-20
   *                  sends the full balance, native ETH keeps a per-chain gas
   *                  reserve back so the send itself can still pay.
   *   · 'fraction' — `fractionBps` of the live balance (ETH: of balance
   *                  minus the same gas reserve an all-send keeps).
   *   · 'usd'      — `amountUsd` dollars of the token at the live,
   *                  depth-fenced price, rounded DOWN.
   *  A sentinel is never a number, so a consumer that ignores the fields
   *  below fails closed (parseUnits throws) instead of sending a wrong size. */
  amountHuman: string
  token: string
  /** 0x address or ENS name, exactly as typed. */
  to: string
  chainId: number
  chainName: string
  /** Dollar size of a non-stable send ("$2.50 worth of ETH"), as typed
   *  ("2.50"). Only with amountHuman 'usd'. */
  amountUsd?: string
  /** Share of the live balance in basis points (half = 5000). Only with
   *  amountHuman 'fraction'; 10000 is written as 'all' instead. */
  fractionBps?: number
}

type Chip = { label: string; resume: string }
type SendProblem = { problem: string; chips?: Chip[] }

// Mirrors the jobs compiler's SWAP_SEG_CHAINS — a compiled/built transfer
// must name a first-class chain explicitly, never inherit one.
const TRANSFER_CHAINS: Record<string, { id: number; name: string }> = {
  base: { id: 8453, name: 'Base' },
  arbitrum: { id: 42161, name: 'Arbitrum' },
  arb: { id: 42161, name: 'Arbitrum' },
  // #707 lit Optimism in the grammar's chain alternation but never here —
  // "send 5 USDC to 0x… on Optimism" matched, then re-asked for the chain
  // the user had just typed (found by the 2026-09-08 squad replay).
  optimism: { id: 10, name: 'Optimism' },
  op: { id: 10, name: 'Optimism' },
  ethereum: { id: 1, name: 'Ethereum' },
  mainnet: { id: 1, name: 'Ethereum' },
  robinhood: { id: 4663, name: 'Robinhood Chain' },
  'robinhood chain': { id: 4663, name: 'Robinhood Chain' },
  arc: { id: 5042, name: 'Arc' },
  'arc chain': { id: 5042, name: 'Arc' },
  'arc network': { id: 5042, name: 'Arc' },
}
const TRANSFER_CHAIN_NAMES = 'Base, Ethereum, Arbitrum, Optimism, Robinhood Chain and Arc'

// ── The send grammar ─────────────────────────────────────────────────────
//
// Shape of the read (readSends):
//   1. normalizeSendText: number forms ("1,000", ".5", "2.5k"), the shared
//      money slot (normalizeWorth: "2.50 dollars" / "5 bucks" / "€3" → "$N",
//      "$5 orth of" → "$5 worth of") and the shared chain lexicon.
//   2. the FIRST send verb; the words before it may only be a polite lead-in
//      ("can you", "I want to"): a number, an address, another action verb
//      or a question word there means the sentence is not a plain send.
//   3. every recipient mention: none → not ours (an @handle gets its named
//      refusal); two or more → one send per recipient, each complete.
//   4. one recipient with several amount clauses ("all my USDC on arbitrum
//      and 5 USDC on base to 0x…") → one send per clause, each complete.
//   5. a single clause: recipient, amount + token, chain clauses are read
//      and REMOVED; what remains must be filler. A second amount, an
//      action verb, an unknown chain or any other word → a named problem.

const SEND_VERBS = 'send|transfer|pay|tip|move|give|wire|forward'
const VERB_RE = new RegExp(String.raw`\b(?:${SEND_VERBS})\b`, 'i')
const ENS_NAME = String.raw`[a-zA-Z0-9][a-zA-Z0-9-]*(?:\.[a-zA-Z0-9][a-zA-Z0-9-]*)*\.eth`
const RECIPIENT = String.raw`(0x[0-9a-fA-F]{40}|${ENS_NAME})`
// "to" is optional (recipient-first: "send 0xA 5 USDC on base"). The
// lookarounds keep the match whole: 41 hex chars is not an address, and a
// sentence-final period after "nate.eth." is punctuation, not a label.
const RECIPIENT_G = new RegExp(String.raw`(?:\bto\s+)?(?<![\w.$-])${RECIPIENT}(?![\w-])(?!\.[A-Za-z0-9])`, 'gi')
const HANDLE_RE = /(?:\bto\s+|^\s*)(@[a-zA-Z0-9_]{2,32})\b/i
const NUM = String.raw`\d+(?:\.\d+)?`

/** Words that are never a token: prepositions, fillers, amount words. */
const NOT_TOKEN = [
  'on', 'to', 'of', 'in', 'via', 'using', 'over', 'from', 'thru', 'through', 'into', 'onto', 'at', 'the', 'my', 'our', 'and', 'plus',
  'worth', 'balance', 'please', 'pls', 'plz', 'now', 'for', 'with', 'me', 'it', 'them', 'that', 'this', 'all', 'max', 'maximum',
  'everything', 'half', 'quarter', 'quarters', 'third', 'percent', 'dollars?', 'bucks?', 'usd', 'eur', 'gbp', 'euros?', 'tokens?',
  'coins?', 'thanks', 'thx', 'asap', 'just', 'right', 'away', 'then', 'also', 'another', 'more', 'some', 'each', 'every', 'extra',
  'additional', 'wallet', 'address', 'account', 'network', 'chain', 'mainnet', 'one', 'entire', 'whole', 'full', 'a', 'an',
].join('|')
const TOK = String.raw`\$?(?!(?:${NOT_TOKEN})\b)([A-Za-z]{2,12})\b`
const STABLE_WORDS = new Set(['USDC', 'USDG', 'USDT', 'DAI'])

type AmountSlot = { kind: 'units'; value: string } | { kind: 'all' } | { kind: 'fraction'; bps: number } | { kind: 'usd'; value: string } | { kind: 'stable'; value: string }

/** Amount + token readers, tried in order; the first that matches is THE
 *  amount, and any second match anywhere is a second amount. */
const AMOUNT_READERS: { re: RegExp; read: (m: RegExpMatchArray) => { amount: AmountSlot; token: string | null } | null }[] = [
  // "ETH worth $2.50"
  { re: new RegExp(String.raw`\b${TOK}\s+worth\s+\$(${NUM})(?![\d.]*\d)`, 'i'), read: (m) => ({ amount: { kind: 'usd', value: m[2] }, token: m[1] }) },
  // "$2.50 worth of ETH", "$2.50 of ETH", "$2.50 in ETH", "$5 worth of my ETH"
  { re: new RegExp(String.raw`\$(${NUM})\s+(?:worth\s+)?(?:of|in)\s+(?:my\s+|the\s+)?${TOK}`, 'i'), read: (m) => ({ amount: { kind: 'usd', value: m[1] }, token: m[2] }) },
  // "$2.50 worth ETH"
  { re: new RegExp(String.raw`\$(${NUM})\s+worth\s+${TOK}`, 'i'), read: (m) => ({ amount: { kind: 'usd', value: m[1] }, token: m[2] }) },
  // "$5 ETH", "$5 usdc"
  { re: new RegExp(String.raw`\$(${NUM})\s*${TOK}`, 'i'), read: (m) => ({ amount: { kind: 'usd', value: m[1] }, token: m[2] }) },
  // "half my ETH", "a quarter of my USDC", "50% of my USDC", "25 percent of the ETH"
  {
    re: new RegExp(
      String.raw`\b(?:(half|a\s+half|one\s+half)|(?:a|one)\s+(quarter|third)|(quarter|third)|(three\s+quarters)|(${NUM})\s?(?:%|percent\b))\s+(?:of\s+)?(?:my\s+|the\s+|our\s+)?${TOK}(?:\s+balance)?`,
      'i',
    ),
    read: (m) => {
      const word = (m[1] ? 'half' : m[2] ?? m[3] ?? (m[4] ? 'three quarters' : '')).toLowerCase()
      let bps: number
      if (word === 'half') bps = 5000
      else if (word === 'quarter') bps = 2500
      else if (word === 'third') bps = 3333
      else if (word === 'three quarters') bps = 7500
      else {
        const pct = Number(m[5])
        bps = Math.round(pct * 100)
        if (!(pct > 0) || pct > 100 || Math.abs(pct * 100 - bps) > 1e-9) return null
      }
      return { amount: bps === 10000 ? { kind: 'all' } : { kind: 'fraction', bps }, token: m[6] }
    },
  },
  // "all my USDC", "max ETH", "everything of my USDC", "my entire USDC balance"
  {
    re: new RegExp(String.raw`\b(?:all|max|maximum|everything|the\s+max|the\s+maximum)\s+(?:of\s+)?(?:my\s+|the\s+|our\s+)?${TOK}(?:\s+balance)?`, 'i'),
    read: (m) => ({ amount: { kind: 'all' }, token: m[1] }),
  },
  { re: new RegExp(String.raw`\b(?:my|the)\s+(?:entire|whole|full)\s+${TOK}(?:\s+balance)?`, 'i'), read: (m) => ({ amount: { kind: 'all' }, token: m[1] }) },
  // "5 USDC", "0.5 ETH", "5USDC", "the 1 USDC"
  { re: new RegExp(String.raw`(?<![\w.$€£%])(${NUM})\s*${TOK}`, 'i'), read: (m) => ({ amount: { kind: 'units', value: m[1] }, token: m[2] }) },
  // "$5" alone: the chain's stable (USDC; USDG on Robinhood Chain)
  { re: new RegExp(String.raw`\$(${NUM})(?![\d.]*\d)`, 'i'), read: (m) => ({ amount: { kind: 'stable', value: m[1] }, token: null }) },
]

/** Anything amount-shaped left after the amount was read. */
const AMOUNTISH_RE = /[$€£%]|\d|\b(?:half|quarter|third|all|max|everything|entire)\b/i
/** Other actions: a sentence that also asks for one of these is not a plain send. */
const ACTION_RE = new RegExp(
  String.raw`\b(?:swap|buy|sell|bridge|deposit|withdraw|stake|unstake|long|short|wrap|unwrap|approve|revoke|supply|borrow|lend|repay|mint|claim|convert|trade|exchange|vote|list|${SEND_VERBS})\b`,
  'i',
)
const QUESTION_RE = /\b(?:what|how|why|when|where|which|who|whom|whose|does|did|is|are|was|were|should|whether|if)\b/i
const CONNECTOR_RE = /\b(?:then|and|plus|after|before|once)\b/i
/** Words that may sit anywhere in a send without changing it. */
const FILLER = new Set([
  'the', 'my', 'please', 'pls', 'plz', 'now', 'thanks', 'thank', 'you', 'thx', 'ty', 'asap', 'kindly', 'just', 'right', 'away',
  'quickly', 'quick', 'real', 'tokens', 'token', 'coins', 'coin', 'for', 'me', 'hey', 'ok', 'okay', 'so', 'today', 'over',
])
const FILLER_PHRASES = /\bfrom\s+my\s+(?:wallet|account)\b|\bfor\s+me\b|\bright\s+now\b|\bthank\s+you\b/gi
// "to my friend's wallet 0x…", "to my other wallet at nate.eth": the words
// naming the recipient's wallet are the recipient, not a memo.
const WALLET_WORDS_RE = new RegExp(
  String.raw`\bto\s+(?:my\s+|his\s+|her\s+|their\s+|the\s+)?(?:[a-z]+'s\s+)?(?:other\s+|second\s+|cold\s+|new\s+|main\s+|old\s+)?(?:wallet|address|account)\s+(?:at\s+)?(?=0x[0-9a-fA-F]{40}|${ENS_NAME})`,
  'gi',
)
// A chain clause: "on base", "on Base network|chain|mainnet", "on the base
// network", "on arbitrum one", "on op mainnet", "via base", "using base",
// "from base" (a source; the recipient was already read). "in" is not a
// chain preposition here: "$5 in SOL" is a token.
const CHAIN_CLAUSE_G = /\b(on|via|using|over|from|thru|through)\s+(?:the\s+)?([A-Za-z]{2,14})(?:\s+(network|chain|mainnet|one|l2))?(?![\w.])/gi
// A DESTINATION chain ("to arbitrum") makes it a bridge, which another layer owns.
const DEST_CHAIN_RE = /\b(?:to|into|onto)\s+(?:the\s+)?([A-Za-z]{2,14})\b(?!\.)/gi
/** Token words people say for coins they hold; others count when written in capitals. */
const COMMON_TOKENS = new Set(['eth', 'weth', 'usdc', 'usdt', 'usdg', 'dai', 'btc', 'wbtc', 'cbbtc', 'sol', 'link', 'uni', 'aave', 'arb', 'op', 'eurc', 'pol', 'matic'])

/** "1000" for "1k", exact decimal shift. */
function timesThousand(n: string): string {
  const [i, f = ''] = n.split('.')
  const int = `${i}${(f + '000').slice(0, 3)}`.replace(/^0+(?=\d)/, '')
  const rest = f.slice(3)
  return rest ? `${int}.${rest}` : int
}

/**
 * Rewrite the number and money forms people type into the forms the slot
 * reader reads: "1,000.50" → "1000.50", ".5" → "0.5", "2.5k" → "2500",
 * "$ 5" → "$5", then the shared money slot (normalizeWorth: "2.50 dollars of
 * ETH" → "$2.50 of ETH", "5 bucks" → "$5", "€3" → "$3.49" when a rate is
 * published) and the shared chain lexicon. Addresses and ENS names are
 * never touched (every rewrite is word-bounded away from \w and ".").
 */
export function normalizeSendText(text: string): string {
  let s = text.replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()
  s = s.replace(/\$\s+(?=\d)/g, '$')
  s = s.replace(/(?<![\w.,])\d{1,3}(?:,\d{3})+(?![,\d])/g, (n) => n.replace(/,/g, ''))
  s = s.replace(/(^|[\s$])\.(\d)/g, '$10.$2')
  s = s.replace(/(?<![\w.])(\d+(?:\.\d+)?)k\b/gi, (_f, n: string) => timesThousand(n))
  return normalizeChainWords(normalizeWorth(s))
}

interface ClauseRead {
  to: string
  amount: AmountSlot | null
  token: string | null
  chains: string[]
  unknownChain: string | null
  destChain: boolean
  leftover: string[]
  secondAmount: boolean
  otherAction: string | null
  fiatUnconverted: boolean
}

const blank = (s: string, start: number, len: number) => s.slice(0, start) + ' '.repeat(len) + s.slice(start + len)

/** Read ONE send clause (the text after the verb) into slots; null when it
 *  names no recipient. Pure. */
function readClause(body: string): ClauseRead | null {
  let w = ` ${body.replace(WALLET_WORDS_RE, 'to ')} `
  const recips = [...w.matchAll(RECIPIENT_G)]
  if (recips.length !== 1) return null
  const r = recips[0]
  const to = r[1]
  w = blank(w, r.index!, r[0].length)

  // A destination chain makes this a bridge-with-recipient: not a send.
  let destChain = false
  for (const d of w.matchAll(DEST_CHAIN_RE)) if (canonicalChainWord(d[1]) || /^mainnet$/i.test(d[1])) destChain = true

  // Amount + token.
  let amount: AmountSlot | null = null
  let token: string | null = null
  for (const reader of AMOUNT_READERS) {
    const m = w.match(reader.re)
    if (!m) continue
    const got = reader.read(m)
    if (!got) continue
    amount = got.amount
    token = got.token
    w = blank(w, m.index!, m[0].length)
    break
  }
  const fiatUnconverted = /[€£]\s?\d/.test(w)
  // Chain clauses.
  const chains: string[] = []
  let unknownChain: string | null = null
  w = w.replace(CHAIN_CLAUSE_G, (full, prep: string, word: string, qual: string | undefined) => {
    const lw = word.toLowerCase()
    const lq = qual?.toLowerCase()
    // "on eth" / "on eth mainnet" name the chain here: the token slot was read first.
    let chain: string | null = lw === 'mainnet' ? 'ethereum' : lw === 'eth' && (lq === 'mainnet' || /^(?:on|via)$/i.test(prep)) ? 'ethereum' : canonicalChainWord(lw)
    if (chain && FILLER.has(lw)) chain = null
    if (!chain) {
      // "on polygon network", "on hyperliquid": a place this layer can't send on.
      if (lq || (/^(?:on|via|using)$/i.test(prep) && !FILLER.has(lw) && !AMOUNTISH_RE.test(lw))) unknownChain = unknownChain ?? word
      return full
    }
    chains.push(chain)
    // "one" qualifies Arbitrum only ("arbitrum one"); elsewhere it is a word.
    if (lq === 'one' && chain !== 'arbitrum') return ` ${qual} `
    return ' '.repeat(full.length)
  })
  // Is the unknown chain word still unread? (A recognised clause blanked it.)
  if (unknownChain && !new RegExp(`\\b${unknownChain}\\b`, 'i').test(w)) unknownChain = null

  // A second amount clause anywhere is never silently dropped.
  const secondAmount = AMOUNT_READERS.some((rd) => {
    const m = w.match(rd.re)
    return !!m && !!rd.read(m)
  })
  const rest = w.replace(FILLER_PHRASES, ' ')
  const otherAction = rest.match(ACTION_RE)?.[0] ?? null
  const leftover = rest
    .split(/\s+/)
    .map((x) => x.replace(/^[,;:!?.()"']+|[,;:!?.()"']+$/g, ''))
    .filter((x) => x && !FILLER.has(x.toLowerCase()))
  return { to, amount, token, chains, unknownChain, destChain, leftover, secondAmount, otherAction, fiatUnconverted }
}

const quote = (s: string) => `“${s.length > 60 ? `${s.slice(0, 57)}...` : s}”`
const short = (to: string) => (to.startsWith('0x') ? `${to.slice(0, 6)}…${to.slice(-4)}` : to)

/** The amount as a parse-able phrase ("5 USDC", "$2.50 worth of ETH",
 *  "50% of my ETH", "all my USDC"): what chips resume with. */
function amountPhrase(seg: Pick<TransferSegment, 'amountHuman' | 'token' | 'amountUsd' | 'fractionBps'>): string {
  const tok = seg.token.toUpperCase()
  if (seg.amountHuman === 'all') return `all my ${tok}`
  if (seg.amountHuman === 'usd') return `$${seg.amountUsd} worth of ${tok}`
  if (seg.amountHuman === 'fraction') return `${(seg.fractionBps ?? 0) / 100}% of my ${tok}`
  return `${seg.amountHuman} ${tok}`
}

/** The amount as the user reads it in a title or a question ("all your
 *  USDC", "half of your ETH", "$2.50 worth of ETH", "5 USDC"). */
export function sendAmountPhrase(seg: Pick<TransferSegment, 'amountHuman' | 'token' | 'amountUsd' | 'fractionBps'>): string {
  const tok = seg.token.toUpperCase()
  if (seg.amountHuman === 'all') return `all your ${tok}`
  if (seg.amountHuman === 'fraction') return seg.fractionBps === 5000 ? `half of your ${tok}` : `${(seg.fractionBps ?? 0) / 100}% of your ${tok}`
  return amountPhrase(seg)
}

/** One sentence that builds exactly this segment (chip = contract). */
export function transferResume(seg: TransferSegment): string {
  const word = Object.entries(TRANSFER_CHAINS).find(([, c]) => c.id === seg.chainId)?.[0] ?? seg.chainName.toLowerCase()
  return `send ${amountPhrase(seg)} on ${word} to ${seg.to}`
}

/** The chain chips a chain-less send offers — every resume round-trips
 *  parseTransferSegment (chip = contract). `amountWord` is the amount
 *  phrase before the token ("5", "all your", "$2.50 worth of", "50% of my"). */
export function transferChainChips(amountWord: string, token: string, to: string): Chip[] {
  const tok = token.toUpperCase()
  const chains: [string, string][] = tok === 'USDG' ? [['Robinhood Chain', 'robinhood']] : [['Base', 'base'], ['Ethereum', 'ethereum'], ['Arbitrum', 'arbitrum'], ['Optimism', 'optimism']]
  return chains.map(([label, word]) => ({ label: `${label}`, resume: `send ${amountWord === 'all your' ? 'all my' : amountWord} ${tok} on ${word} to ${to}` }))
}

type ReadResult = { sends: TransferSegment[] } | (SendProblem & { multi?: boolean }) | null

/** Turn one clause read into a segment, or say exactly what is missing. */
function finishClause(c: ClauseRead, fallbackChainId: number | null | undefined, part?: number): TransferSegment | SendProblem | null {
  const lead = part ? `Part ${part}: ` : ''
  if (c.destChain) return null
  const distinct = [...new Set(c.chains.map((x) => TRANSFER_CHAINS[x]?.id ?? x))]
  // Two different chains with one recipient is a cross-chain move, not a send.
  if (distinct.length > 1) return null
  if (c.otherAction) {
    return { problem: `${lead}I read a send to ${short(c.to)}, but the sentence also asks to ${c.otherAction.toLowerCase()}. I don't build part of a sentence. Ask for the send on its own, or join the steps with "then".` }
  }
  if (c.fiatUnconverted) {
    return { problem: `${lead}I couldn't convert that amount to dollars just now. Say it in dollars ("$5 worth of ETH") or as a token amount ("0.002 ETH").` }
  }
  if (!c.amount) {
    if (c.leftover.some((x) => AMOUNTISH_RE.test(x))) {
      return { problem: `${lead}I couldn't read the amount and token for the send to ${short(c.to)}. Say it like "send 5 USDC on Base to ${short(c.to)}" or "send $5 worth of ETH on Base to ${short(c.to)}".` }
    }
    const words = c.leftover.filter((x) => !/^(?:some|a|few|bit|little|of|lil)$/i.test(x))
    const raw = words.length === 1 ? words[0].replace(/^\$/, '') : null
    if (raw && /^[A-Za-z]{2,12}$/.test(raw) && (COMMON_TOKENS.has(raw.toLowerCase()) || raw === raw.toUpperCase())) {
      const tok = raw.toUpperCase()
      return { problem: `${lead}How much ${tok} should go to ${short(c.to)}? Say an amount, like "send 0.01 ${tok} on Base to ${short(c.to)}", "send $5 worth of ${tok} on Base to ${short(c.to)}" or "send half my ${tok} on Base to ${short(c.to)}".` }
    }
    return null
  }
  if (c.secondAmount) {
    return { problem: `${lead}I read more than one amount in that send to ${short(c.to)}, and I never send just one of them. Say each send in full, like "send 5 USDC on Base to ${short(c.to)}".`, multi: true } as SendProblem
  }
  if (c.unknownChain) {
    return { problem: `${lead}I build token sends on ${TRANSFER_CHAIN_NAMES}. I can't send on ${quote(c.unknownChain)} from here.` }
  }
  if (c.leftover.length) {
    return {
      problem: `${lead}I read a send to ${short(c.to)}, but I couldn't place ${quote(c.leftover.join(' '))}, so I built nothing. Say it like "send 5 USDC on Base to ${short(c.to)}".`,
    }
  }
  // Slots are complete: resolve the amount, the token and the chain.
  const a = c.amount
  const chainWord = c.chains[0]
  let chain = chainWord ? TRANSFER_CHAINS[chainWord] ?? null : null
  if (!chain && chainWord) return { problem: `${lead}I build token sends on ${TRANSFER_CHAIN_NAMES}. I can't send on ${quote(chainWord)} from here.` }
  let token = c.token
  let seg: Omit<TransferSegment, 'chainId' | 'chainName' | 'to' | 'token'>
  let stableNote = ''
  if (a.kind === 'stable' || (a.kind === 'usd' && token && STABLE_WORDS.has(token.toUpperCase()))) {
    // "$5" / "$5 of USDC": a dollar send of the chain's stable is that many units.
    const value = a.value
    if (!token) {
      token = chain?.id === 4663 ? 'USDG' : 'USDC'
      stableNote = `$${value} is ${value} ${token} here. `
    }
    seg = { amountHuman: value }
  } else if (a.kind === 'usd') {
    seg = { amountHuman: 'usd', amountUsd: a.value }
  } else if (a.kind === 'fraction') {
    seg = { amountHuman: 'fraction', fractionBps: a.bps }
  } else if (a.kind === 'all') {
    seg = { amountHuman: 'all' }
  } else {
    seg = { amountHuman: a.value }
  }
  if (!token) return null
  const numeric = seg.amountHuman === 'usd' ? Number(seg.amountUsd) : Number(seg.amountHuman)
  if (seg.amountHuman !== 'all' && seg.amountHuman !== 'fraction' && !(numeric > 0)) {
    return { problem: `${lead}The amount must be greater than zero.` }
  }
  if (!chain && fallbackChainId) chain = Object.values(TRANSFER_CHAINS).find((x) => x.id === fallbackChainId) ?? null
  if (!chain) {
    const probe = { ...seg, token, to: c.to }
    const amountWord = amountPhrase(probe).slice(0, -(token.length + 1))
    const asked = sendAmountPhrase(probe)
    return {
      problem: `${lead}${stableNote}Which chain should ${asked} leave from? Name it, for example "send ${amountPhrase(probe)} on Base to ${short(c.to)}". A send never guesses its chain.`,
      chips: transferChainChips(amountWord, token, c.to),
    }
  }
  return { ...seg, token, to: c.to, chainId: chain.id, chainName: chain.name }
}

const MULTI_CLAUSE_SPLIT = /\s*,?\s+(?:and|plus|&)\s+(?:also\s+)?(?:an\s+additional\s+|another\s+|an\s+extra\s+)?|\s*,\s+(?:(?:also|plus)\s+)?/i
const LEAD_SEPARATOR_RE = new RegExp(
  String.raw`^[\s,;]*(?:(?:and|plus|&|also|then)\s+)*(?:also\s+)?(?:(?:${SEND_VERBS})\s+)?(?:another\s+|an\s+additional\s+|an\s+extra\s+)?`,
  'i',
)
const TAIL_CHAIN_RE = /^\s+(?:on|via|using|over)\s+(?:the\s+)?[A-Za-z]{2,14}(?:\s+(?:network|chain|mainnet|one))?(?=\s*(?:$|[,;.!]|\band\b|\bplus\b|&|\balso\b))/i

/**
 * THE read. Every caller (single sends, multi-sends, jobs, the ladder)
 * goes through here, so a sentence is read one way everywhere.
 */
function readSends(text: string, fallbackChainId: number | null | undefined): ReadResult {
  if (mentionsNft(text)) return null
  const s = normalizeSendText(text)
  const verb = s.match(VERB_RE)
  if (!verb) return null
  const prefix = s.slice(0, verb.index!)
  if (/[\d$€£@]|0x|\.eth\b/i.test(prefix) || QUESTION_RE.test(prefix) || ACTION_RE.test(prefix) || CONNECTOR_RE.test(prefix) || prefix.trim().split(/\s+/).length > 8) return null
  const body = s.slice(verb.index! + verb[0].length)

  const mentions = [...` ${body.replace(WALLET_WORDS_RE, 'to ')} `.matchAll(RECIPIENT_G)]
  if (mentions.length === 0) {
    // "send 5 USDC to @nate": a creator handle is NOT a payable address
    // (the inbox addresses INTENTS to handles; tokens need a 0x/ENS).
    const handle = body.match(HANDLE_RE)
    if (handle && AMOUNTISH_RE.test(body)) {
      return {
        problem: `${handle[1]} is a Pantessa handle, not a payable address — tokens need a 0x address or an ENS name (“send 5 USDC on Base to nate.eth”). To hand ${handle[1]} something to SIGN instead, mint the ask as a link addressed to them from /links.`,
      }
    }
    return null
  }

  // ── Two or more recipients: one send per recipient, every part complete.
  if (mentions.length > 1) {
    const padded = ` ${body.replace(WALLET_WORDS_RE, 'to ')} `
    const parts: string[] = []
    let start = 0
    for (const m of mentions) {
      let end = m.index! + m[0].length
      const tail = padded.slice(end).match(TAIL_CHAIN_RE)
      if (tail) end += tail[0].length
      parts.push(padded.slice(start, end).replace(LEAD_SEPARATOR_RE, ''))
      start = end
    }
    const trailing = padded.slice(start).replace(FILLER_PHRASES, ' ').split(/\s+/).map((x) => x.replace(/[,;:!?.]+/g, '')).filter((x) => x && !FILLER.has(x.toLowerCase()))
    const n = mentions.length
    const head = `I read ${n} recipients in one sentence, so I treat it as ${n} separate sends and each one must be complete: amount, token, chain and recipient.`
    if (trailing.length) return { problem: `${head} I couldn't place ${quote(trailing.join(' '))} after the last one, so I built nothing.`, multi: true }
    const sends: TransferSegment[] = []
    for (let i = 0; i < parts.length; i++) {
      const c = readClause(parts[i])
      const done = c ? finishClause(c, null) : null
      if (!done || 'problem' in done) {
        const why = done && 'problem' in done ? ` ${done.problem}` : ''
        return { problem: `${head} Part ${i + 1} (${quote(parts[i].trim())}) is not a complete send, so I built nothing.${why}`, multi: true }
      }
      sends.push(done)
    }
    return { sends }
  }

  // ── One recipient, several amount clauses ("all my USDC on arbitrum and
  //    an additional 5 USDC on base to 0x…", "1 USDC on base, 2 USDC on
  //    arbitrum to 0x…"): one send per clause, each naming its own chain.
  const m = mentions[0]
  const padded = ` ${body.replace(WALLET_WORDS_RE, 'to ')} `
  const before = padded.slice(0, m.index!)
  const clauses = before.split(MULTI_CLAUSE_SPLIT).map((x) => x.trim()).filter(Boolean)
  if (clauses.length >= 2 && clauses.filter((x) => AMOUNTISH_RE.test(x)).length >= 2) {
    const after = padded.slice(m.index! + m[0].length)
    const sends: TransferSegment[] = []
    for (let i = 0; i < clauses.length; i++) {
      const c = readClause(`${clauses[i]} to ${m[1]}${i === clauses.length - 1 ? ` ${after}` : ''}`)
      const done = c ? finishClause(c, null) : null
      if (!done || 'problem' in done) {
        const chainless = !!c && !!c.amount && !c.chains.length && !c.leftover.length && !c.secondAmount
        const tok = (c?.token ?? 'token').toUpperCase()
        return {
          problem: chainless
            ? `Which chain should the ${tok} in part ${i + 1} leave from? Each part of a multi-send names its own chain, like "send all my USDC on Arbitrum and 5 USDC on Base to ${short(m[1])}".`
            : `I read this as one send with ${clauses.length} parts, but part ${i + 1} (${quote(clauses[i])}) isn't an amount, token and chain I can build. Phrase each part like "5 USDC on Base".`,
          multi: true,
        }
      }
      sends.push(done)
    }
    return { sends }
  }

  // ── A single send.
  const c = readClause(body)
  if (!c) return null
  const done = finishClause(c, fallbackChainId)
  if (!done) return null
  if ('problem' in done) return done
  return { sends: [done] }
}

/**
 * Deterministic read of a MULTI-part send: several amount clauses to one
 * recipient, or one complete send per recipient. Returns the per-part
 * segments (the jobs compiler makes one sign step each), a `problem` when
 * it is plainly a multi-send with a part that can't be built, or null when
 * the message isn't one (single sends stay with parseTransferSegment).
 * Strict: every part names its own chain, never the picker's.
 */
export function parseMultiSendSegments(segment: string): TransferSegment[] | { problem: string } | null {
  const r = readSends(segment, null)
  if (!r) return null
  if ('sends' in r) return r.sends.length >= 2 ? r.sends : null
  return 'multi' in r && r.multi ? { problem: r.problem } : null
}

/**
 * Deterministic read of a fungible send. Returns the segment, a `problem`
 * when it's clearly a send this layer must answer but can't build (missing
 * chain, missing amount, a word it can't place, more than one send), or null
 * when the message isn't a token send at all. `fallbackChainId` covers chat's
 * chain-picker selection (message beats picker, like the swap layer) — job
 * segments pass nothing and stay strict: a compiled step never guesses its chain.
 */
export function parseTransferSegment(
  segment: string,
  opts?: { fallbackChainId?: number | null },
): TransferSegment | { problem: string; chips?: Chip[] } | null {
  const r = readSends(segment, opts?.fallbackChainId)
  if (!r) return null
  if (!('sends' in r)) return { problem: r.problem, ...(r.chips ? { chips: r.chips } : {}) }
  if (r.sends.length === 1) return r.sends[0]
  // Several complete sends: the jobs layer compiles these first in chat. If
  // one reaches here, name them and offer each as its own chip, never one
  // built silently in place of all of them.
  return {
    problem: `That is ${r.sends.length} separate sends: ${r.sends.map((t) => `${sendAmountPhrase(t)} on ${t.chainName} to ${short(t.to)}`).join('; ')}. Each one is its own signature. Tap them one at a time.`,
    chips: r.sends.map((t) => ({ label: `Send ${sendAmountPhrase(t)} to ${short(t.to)}`, resume: transferResume(t) })),
  }
}

export interface TransferBuilt {
  summary: string
  guardrails: GuardrailReport
  blocked: boolean
  refusal?: string
  tx: EvmTxRequest
  note: string
}

/** Resolve an ENS name (mainnet, including dotted subnames such as
 *  nate.base.eth through the resolver's offchain lookup) or pass a 0x
 *  address through. */
async function resolveRecipient(to: string): Promise<`0x${string}` | null> {
  if (/^0x[0-9a-fA-F]{40}$/.test(to)) return to as `0x${string}`
  if (/\.eth$/i.test(to)) {
    const client = publicClientFor(1)
    if (!client) return null
    try {
      return (await client.getEnsAddress({ name: normalize(to) })) ?? null
    } catch {
      return null
    }
  }
  return null
}

const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
const usdFmt = (n: number) => (n >= 1 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n.toPrecision(4))

/** Gas kept back by an all-ETH send, per chain (mainnet gas is real money;
 *  L2/Orbit floors are cents). Scale mirrors lib/lifi-bridge's
 *  ORIGIN_MIN_GAS_ETH signing floors. A fraction of ETH is taken of the
 *  balance minus the same reserve. */
const ALL_SEND_GAS_RESERVE_ETH: Record<number, number> = { 1: 0.002, 8453: 0.0002, 42161: 0.0002, 10: 0.0002, 4663: 0.0002 }

/** Dollars → token atoms at a live price, rounded DOWN and trimmed to at
 *  most 8 decimals (so the amount the user reads is the amount sent). Exact
 *  integer math: dollars and price both scaled by 1e8. Exported for pins. */
export function usdToAtoms(amountUsd: string, usdPerToken: number, decimals: number): bigint | null {
  if (!/^\d+(?:\.\d+)?$/.test(amountUsd) || !(Number(amountUsd) > 0)) return null
  if (!Number.isFinite(usdPerToken) || usdPerToken <= 0) return null
  const price = BigInt(Math.round(usdPerToken * 1e8))
  if (price <= BigInt(0)) return null
  const [i, f = ''] = amountUsd.split('.')
  const usdScaled = BigInt(`${i}${(f + '00000000').slice(0, 8)}`)
  let atoms = (usdScaled * BigInt(10) ** BigInt(decimals)) / price
  if (decimals > 8) {
    const step = BigInt(10) ** BigInt(decimals - 8)
    atoms = (atoms / step) * step
  }
  return atoms > BigInt(0) ? atoms : null
}

/** Build a guarded fungible transfer for the USER to sign. */
export async function buildTransferArtifact(params: TransferSegment, from: string): Promise<TransferBuilt | { problem: string }> {
  const chain = chainById(params.chainId)
  const client = publicClientFor(params.chainId)
  if (!chain || !client) return { problem: `No RPC client configured for chain ${params.chainId}.` }

  // The amount mode, validated before anything is read: a sentinel without
  // its field, or a number that isn't a plain decimal, is refused.
  const mode: 'units' | 'all' | 'fraction' | 'usd' =
    params.amountHuman === 'all' ? 'all' : params.amountHuman === 'fraction' ? 'fraction' : params.amountHuman === 'usd' ? 'usd' : 'units'
  if (mode === 'units' && !/^\d+(?:\.\d+)?$/.test(params.amountHuman)) return { problem: `I couldn't read “${params.amountHuman}” as an amount — refusing to guess.` }
  if (mode === 'fraction' && !(Number.isInteger(params.fractionBps) && (params.fractionBps as number) > 0 && (params.fractionBps as number) < 10000)) {
    return { problem: 'That share of your balance is not one I can size. Say a percent between 0 and 100, like "50% of my ETH".' }
  }
  if (mode === 'usd' && !(typeof params.amountUsd === 'string' && /^\d+(?:\.\d+)?$/.test(params.amountUsd) && Number(params.amountUsd) > 0)) {
    return { problem: 'I couldn’t read that dollar amount. Say it like "$2.50 worth of ETH".' }
  }

  const to = await resolveRecipient(params.to)
  if (!to) return { problem: `I couldn't resolve “${params.to}” to an address — give me a 0x address (or a registered ENS name).` }
  if (to.toLowerCase() === from.toLowerCase()) return { problem: 'That recipient is your own wallet — nothing to send.' }
  if (/^0x0{40}$/.test(to)) return { problem: 'That is the zero address — sending there burns the tokens. Refusing.' }

  const native = params.token.toUpperCase() === 'ETH'
  const wantAll = mode === 'all'
  // A stable-gas chain (Arc) has no ETH at all — "send 1 ETH on arc" would
  // move native USDC under the wrong name. Refuse by name; the stable send
  // below is the real one.
  if (native && gasIsStable(chain)) {
    return { problem: `${params.chainName} has no ETH — its gas token is ${chain.nativeSymbol}. Say “send ${params.amountHuman === 'all' ? 'all my' : params.amountHuman} ${chain.nativeSymbol} to ${params.to} on ${params.chainName}”.` }
  }

  let decimals: number
  let label: string
  let balance: bigint
  let addr: string | null = null
  if (native) {
    decimals = 18
    label = 'ETH'
    balance = await client.getBalance({ address: from as `0x${string}` })
  } else {
    await ensureTokenList(params.chainId).catch(() => {}) // dynamic symbols (AAPL/UNI/…) resolve from the official list
    addr = resolveToken(params.token, params.chainId)
    if (!addr) return { problem: `I don't know the token "${params.token.toUpperCase()}" on ${params.chainName} — I only send tokens I can resolve to a pinned contract.` }
    const knownDec = tokenDecimals(params.token, params.chainId)
    const readDec =
      knownDec ?? (await client.readContract({ address: addr as `0x${string}`, abi: erc20Abi, functionName: 'decimals' }).catch(() => null))
    if (readDec == null) return { problem: `I couldn't read the decimals of ${params.token.toUpperCase()} on ${params.chainName} — refusing to guess an amount.` }
    decimals = Number(readDec)
    label = tokenLabel(params.token, params.chainId)
    balance = (await client
      .readContract({ address: addr as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [from as `0x${string}`] })
      .catch(() => null)) as bigint | null ?? BigInt(-1)
    if (balance < BigInt(0)) return { problem: `I couldn't read your ${label} balance on ${params.chainName} — not offering a send I can't verify.` }
  }

  // The gas a whole-balance or share-of-balance send keeps back: ETH on an
  // ETH-gas chain, the gas stable on a stable-gas chain (Arc), else nothing.
  const stableGasToken = !native && gasIsStable(chain) && addr?.toLowerCase() === chain.tokens[chain.nativeSymbol]?.address.toLowerCase()
  const reserve = native
    ? parseUnits(String(ALL_SEND_GAS_RESERVE_ETH[params.chainId] ?? 0.0002), 18)
    : stableGasToken
      ? parseUnits(String(STABLE_GAS_RESERVE), decimals)
      : BigInt(0)
  const reserveWords = native ? `~${ALL_SEND_GAS_RESERVE_ETH[params.chainId] ?? 0.0002} ETH gas reserve` : `~${STABLE_GAS_RESERVE} ${label} gas reserve`

  // One price read, used for dollar sizing AND the policy value.
  const probe = await usdPerToken(params.chainId, native ? 'ETH' : params.token).catch(() => null)

  let atoms: bigint
  let sizing = ''
  if (mode === 'all' || mode === 'fraction') {
    if (balance <= BigInt(0)) return { problem: `You don't hold any ${label} on ${params.chainName} — nothing to send.` }
    const spendable = balance - reserve
    if (spendable <= BigInt(0)) {
      return {
        problem: `Your ${formatUnits(balance, decimals)} ${label} on ${params.chainName} doesn't clear the ${reserveWords} ${mode === 'all' ? 'an all-send' : 'a share-of-balance send'} keeps back${stableGasToken ? ` (${label} pays for gas there)` : ''} — nothing to send.`,
      }
    }
    atoms = mode === 'all' ? spendable : (spendable * BigInt(params.fractionBps as number)) / BigInt(10000)
    if (mode === 'fraction') sizing = ` (${(params.fractionBps as number) / 100}% of your balance${reserve > BigInt(0) ? ' after the gas reserve' : ''})`
  } else if (mode === 'usd') {
    if (!probe) {
      return {
        problem: `I couldn't read a live ${label} price on ${params.chainName} just now, so I can't size $${params.amountUsd} of it. Say a token amount instead, like "send 0.01 ${label} on ${params.chainName} to ${params.to}".`,
      }
    }
    const sized = usdToAtoms(params.amountUsd as string, probe.usd, decimals)
    if (sized === null) return { problem: `$${params.amountUsd} of ${label} rounds to nothing at $${usdFmt(probe.usd)} per ${label}. Send a larger amount.` }
    atoms = sized
    sizing = ` (sized from $${params.amountUsd} at $${usdFmt(probe.usd)} per ${label}, ${probe.via}, read just now, rounded down)`
  } else {
    const frac = params.amountHuman.split('.')[1] ?? ''
    if (frac.length > decimals) return { problem: `${label} has ${decimals} decimals, and ${params.amountHuman} is finer than that. Refusing to round it for you.` }
    atoms = parseUnits(params.amountHuman, decimals)
  }
  if (atoms <= BigInt(0)) return { problem: 'The amount must be greater than zero.' }

  let tx: EvmTxRequest
  if (native) {
    tx = { to, data: '0x', value: atoms.toString(), chainId: params.chainId, action: 'transfer' }
  } else {
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, atoms] })
    tx = { to: addr as `0x${string}`, data, value: '0', chainId: params.chainId, action: 'transfer' }
  }
  // Every note below quotes the RESOLVED amount — an 'all', share or dollar
  // send is pinned to the exact atoms just computed, and the user sees that
  // number (and how it was sized) before signing.
  const amountShown = mode === 'units' ? params.amountHuman : formatUnits(atoms, decimals)
  const allSuffix = wantAll ? ` (your full balance${reserve > BigInt(0) && atoms < balance ? ', minus the gas reserve' : ''})` : sizing

  // Live-balance check — never offer a send the wallet can't fund.
  const balanceCheck: GuardrailCheck = {
    id: 'balance',
    level: 'block',
    ok: balance >= atoms,
    note:
      balance >= atoms
        ? `Live balance verified: ${formatUnits(balance, decimals)} ${label} on ${params.chainName} covers the send.`
        : `Your wallet holds ${formatUnits(balance, decimals)} ${label} on ${params.chainName} — fewer than the ${amountShown} asked.`,
  }

  // Independent calldata pin — re-decode what was just encoded; an opaque or
  // drifted payload is refused, never offered.
  const pinCheck: GuardrailCheck = await (async () => {
    if (native) {
      const ok = tx.to.toLowerCase() === to.toLowerCase() && tx.data === '0x' && BigInt(tx.value ?? '0') === atoms
      return { id: 'transfer-guard', level: 'block' as const, ok, note: ok ? `Native send pinned: ${amountShown} ETH${allSuffix} to ${to}, no calldata.` : 'The built native send does not match the ask — refusing.' }
    }
    try {
      const dec = decodeFunctionData({ abi: erc20Abi, data: tx.data as `0x${string}` })
      const [decTo, decAmt] = dec.args as [string, bigint]
      const ok = dec.functionName === 'transfer' && decTo.toLowerCase() === to.toLowerCase() && decAmt === atoms && tx.to.toLowerCase() === (addr as string).toLowerCase() && tx.value === '0'
      return {
        id: 'transfer-guard',
        level: 'block' as const,
        ok,
        note: ok
          ? `Calldata decoded and verified: transfer(${to}, ${amountShown} ${label}${allSuffix}) on the pinned ${label} contract — nothing else.`
          : 'The built calldata does not match the asked recipient/amount — refusing.',
      }
    } catch {
      return { id: 'transfer-guard', level: 'block' as const, ok: false, note: 'Could not decode the transfer calldata — refusing to offer an opaque transaction.' }
    }
  })()

  const leaveCheck: GuardrailCheck = {
    id: 'recipient',
    level: 'warn',
    ok: true,
    note: `${amountShown} ${label}${allSuffix} LEAVES your wallet to ${to}${params.to.toLowerCase() !== to.toLowerCase() ? ` (${params.to})` : ''} — transfers are irreversible.`,
  }

  // Value for the policy gate + money-moved, recomputed from the RESOLVED
  // atoms. Fail-soft null: the policy check then decides (unpriceable +
  // policy on = refused, never bypassed).
  const valueUsd = probe ? Number((Number(formatUnits(atoms, decimals)) * probe.usd).toFixed(2)) : null

  const grant = await getActiveGrant(from.toLowerCase())
  const policy = grant ? toPolicy(grant) : null
  const { check: polCheck, violation } = policyCheck(valueUsd, policy, grant ? await spentTodayUsd(grant.id) : 0, TRANSFER_POLICY_HOST)
  if (violation && grant) {
    await recordLedger({
      grantId: grant.id,
      orgId: grant.orgId ?? undefined,
      host: TRANSFER_POLICY_HOST,
      serviceName: 'Native transfer',
      amountUsd: 0,
      ok: false,
      note: `blocked: ${violation} (token send)`,
    }).catch(() => {})
  }

  const guardrails = buildReport(valueUsd, [balanceCheck, pinCheck, leaveCheck, polCheck], violation ? { violation, valueUsd, host: TRANSFER_POLICY_HOST } : null)
  const blocked = !guardrails.ok
  return {
    summary: `Send ${amountShown} ${label}${allSuffix} to ${shortAddr(to)} on ${params.chainName}.`,
    guardrails,
    blocked,
    ...(blocked ? { refusal: guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note).join(' ') } : {}),
    tx,
    note: valueUsd != null ? `Worth ~$${valueUsd.toLocaleString()} (${probe?.via}).` : 'No live price found for this token — value untracked.',
  }
}
