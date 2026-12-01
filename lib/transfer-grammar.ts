// ─────────────────────────────────────────────────────────────────────────
//  lib/transfer-grammar.ts — THE send reader. Pure, no I/O, client-safe.
//
//  Split out of lib/transfer-exec (squad chain-actions, round 2) so the
//  origin fences (lib/content-origin outboundToThirdParty, lib/intent-links
//  isTransferShaped), which run in client components, ask the SAME reader
//  the builder uses instead of keeping their own verb and name lists: a
//  sentence the reader claims is outbound, whatever verb or name form it
//  uses. lib/transfer-exec re-exports every name here, so callers are
//  unchanged.
//
//  The reader must account for the WHOLE sentence: a send verb after a
//  polite lead-in only, exactly one amount + token, a 0x/ENS recipient the
//  user typed, and a chain named in the sentence (or the picker's in chat;
//  jobs stay strict). Every leftover word must be filler; anything else is a
//  NAMED problem, never a partial build. More than one recipient or amount
//  is a job with one step per send (every part complete) or a named problem.
//
//  Problem copy rule (chip = contract, README rule 4): the POST wrapper turns
//  every quoted sentence the ladder builds into a chip (lib/refusal-next-
//  step). So a problem's example sentence uses ONLY the slots the user
//  typed, and writes a missing slot as a placeholder (<amount>, <chain>)
//  that no grammar parses. A chip can never carry an amount, token, chain or
//  recipient the user did not type.
// ─────────────────────────────────────────────────────────────────────────

import { isAddress } from 'viem'
import { canonicalChainWord, normalizeChainWords, normalizeWorth } from '@/lib/chain-lexicon'

export interface TransferSegment {
  /** Human token amount ("5", "0.5"), or a sentinel the builder sizes from
   *  live state at BUILD time (so a job step re-sizes at sign time):
   *   · 'all'      — the full live balance; native ETH keeps a gas reserve.
   *   · 'fraction' — `fractionBps` of the live balance (ETH: of balance
   *                  minus the same gas reserve an all-send keeps).
   *   · 'usd'      — `amountUsd` dollars of the token at a live price two
   *                  independent sources agree on, rounded DOWN.
   *  A sentinel is never a number, so a consumer that ignores the fields
   *  below fails closed (parseUnits throws) instead of sending a wrong size. */
  amountHuman: string
  token: string
  /** 0x address or ENS name, exactly as typed. */
  to: string
  chainId: number
  chainName: string
  /** Dollar size of a non-stable send ("$2.50 worth of ETH"). Only with amountHuman 'usd'. */
  amountUsd?: string
  /** Share of the live balance in basis points (half = 5000). Only with
   *  amountHuman 'fraction'; 10000 is written as 'all' instead. */
  fractionBps?: number
}

export type TransferChip = { label: string; resume: string }
type Chip = TransferChip
type SendProblem = { problem: string; chips?: Chip[]; multi?: boolean }

// Mirrors the jobs compiler's SWAP_SEG_CHAINS — a compiled/built transfer
// must name a first-class chain explicitly, never inherit one.
export const TRANSFER_CHAINS: Record<string, { id: number; name: string }> = {
  base: { id: 8453, name: 'Base' },
  arbitrum: { id: 42161, name: 'Arbitrum' },
  arb: { id: 42161, name: 'Arbitrum' },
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

// ── Shared vocabulary (ONE definition each; the fences import these) ──────

/** Every verb the reader builds a send from. */
export const SEND_VERBS = 'send|transfer|pay|tip|move|give|wire|forward'
const VERB_RE = new RegExp(String.raw`\b(?:${SEND_VERBS})\b`, 'i')
/** One ENS label as it can really be written: 1 to 63 of a-z/0-9/hyphen,
 *  never starting or ending with a hyphen. Non-ASCII names (emoji, other
 *  scripts) are refused by name before this is consulted: they are how
 *  lookalike names work. */
export const ENS_LABEL = String.raw`[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?`
/** A full name: labels joined by dots, ending in .eth ("nate.eth", "nate.base.eth"). */
export const ENS_NAME = String.raw`${ENS_LABEL}(?:\.${ENS_LABEL})*\.eth`
/** Characters that may never sit right against a recipient: letters and
 *  digits of ANY script, combining marks, invisible format characters. */
const NAME_CHAR = String.raw`\p{L}\p{N}\p{M}\p{Cf}_`
// "to" is optional (recipient-first: "send 0xA 5 USDC on base"). The
// lookarounds keep the match whole: 41 hex chars is not an address, a match
// never starts inside a longer word (a lookalike or zero-width prefix), and
// a sentence-final period after "nate.eth." is punctuation, not a label.
const RECIPIENT = String.raw`(0x[0-9a-fA-F]{40}|${ENS_NAME})`
const RECIPIENT_G = new RegExp(String.raw`(?:\bto\s+)?(?<![${NAME_CHAR}.$-])${RECIPIENT}(?![${NAME_CHAR}-])(?!\.[\p{L}\p{N}])`, 'giu')
/** Exactly a name the reader accepts (for the fences and the form). */
export const ENS_NAME_RE = new RegExp(String.raw`(?<![${NAME_CHAR}.$-])${ENS_NAME}(?![${NAME_CHAR}-])(?!\.[\p{L}\p{N}])`, 'iu')
/** An address that runs straight into more name characters ("0x…40.eth", "0x…40abc"). */
const ADDRESS_GLUED_RE = new RegExp(String.raw`0x[0-9a-fA-F]{40}(?:[${NAME_CHAR}-]|\.[\p{L}\p{N}])`, 'u')
/** A ".eth" name holding a character outside plain ASCII (lookalikes, emoji). */
const NON_ASCII_NAME_RE = new RegExp(String.raw`[^\s\x00-\x7F][^\s]*\.eth\b|[^\s]*[^\s\x00-\x7F][^\s]*\.eth\b`, 'u')
/** Invisible format characters (zero-width, bidi overrides). */
const HIDDEN_RE = new RegExp(String.raw`\p{Cf}`, 'u')
const HANDLE_RE = /(?:\bto\s+|^\s*)(@[a-zA-Z0-9_]{2,32})\b/i
/** Mirrors lib/nft-layer mentionsNft (that module is server-only); the send
 *  pins check both agree. NFT-shaped sends belong to the NFT layer. */
export const NFT_MENTION_RE = /\bnfts?\b|\bopensea\b|#\d+|\bcollectibles?\b/i
const NUM = String.raw`\d+(?:\.\d+)?`

/** Words that are never a token: prepositions, fillers, amount words, people. */
const NOT_TOKEN = [
  'on', 'to', 'of', 'in', 'via', 'using', 'over', 'from', 'thru', 'through', 'into', 'onto', 'at', 'the', 'my', 'our', 'and', 'plus',
  'worth', 'balance', 'please', 'pls', 'plz', 'now', 'for', 'with', 'me', 'you', 'us', 'him', 'her', 'them', 'it', 'that', 'this', 'all', 'max', 'maximum',
  'everything', 'half', 'quarter', 'quarters', 'third', 'percent', 'dollars?', 'bucks?', 'usd', 'eur', 'gbp', 'euros?', 'tokens?',
  'coins?', 'thanks', 'thx', 'asap', 'just', 'right', 'away', 'then', 'also', 'another', 'more', 'some', 'each', 'every', 'extra',
  'additional', 'wallet', 'address', 'account', 'network', 'chain', 'mainnet', 'one', 'entire', 'whole', 'full', 'a', 'an',
].join('|')
const TOK = String.raw`\$?(?!(?:${NOT_TOKEN})\b)([A-Za-z]{2,12})\b`
const STABLE_WORDS = new Set(['USDC', 'USDG', 'USDT', 'DAI'])

/** "007" → "7", "00.5" → "0.5": the number every summary, note and chip prints. */
export function canonicalNumber(n: string): string {
  return n.replace(/^0+(?=\d)/, '')
}

type AmountSlot = { kind: 'units'; value: string } | { kind: 'all' } | { kind: 'fraction'; bps: number } | { kind: 'usd'; value: string } | { kind: 'stable'; value: string }

/** Amount + token readers, tried in order; the first that matches is THE
 *  amount, and any second match anywhere is a second amount. */
const AMOUNT_READERS: { re: RegExp; read: (m: RegExpMatchArray) => { amount: AmountSlot; token: string | null } | null }[] = [
  // "ETH worth $2.50"
  { re: new RegExp(String.raw`\b${TOK}\s+worth\s+\$(${NUM})(?![\d.]*\d)`, 'i'), read: (m) => ({ amount: { kind: 'usd', value: canonicalNumber(m[2]) }, token: m[1] }) },
  // "$2.50 worth of ETH", "$2.50 of ETH", "$2.50 in ETH", "$5 worth of my ETH"
  { re: new RegExp(String.raw`\$(${NUM})\s+(?:worth\s+)?(?:of|in)\s+(?:my\s+|the\s+)?${TOK}`, 'i'), read: (m) => ({ amount: { kind: 'usd', value: canonicalNumber(m[1]) }, token: m[2] }) },
  // "$2.50 worth ETH"
  { re: new RegExp(String.raw`\$(${NUM})\s+worth\s+${TOK}`, 'i'), read: (m) => ({ amount: { kind: 'usd', value: canonicalNumber(m[1]) }, token: m[2] }) },
  // "$5 ETH", "$5 usdc"
  { re: new RegExp(String.raw`\$(${NUM})\s*${TOK}`, 'i'), read: (m) => ({ amount: { kind: 'usd', value: canonicalNumber(m[1]) }, token: m[2] }) },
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
  // "all my USDC", "max ETH", "everything of my USDC"
  {
    re: new RegExp(String.raw`\b(?:all|max|maximum|everything|the\s+max|the\s+maximum)\s+(?:of\s+)?(?:my\s+|the\s+|our\s+)?${TOK}(?:\s+balance)?`, 'i'),
    read: (m) => ({ amount: { kind: 'all' }, token: m[1] }),
  },
  // "my entire USDC balance"
  { re: new RegExp(String.raw`\b(?:my|the)\s+(?:entire|whole|full)\s+${TOK}(?:\s+balance)?`, 'i'), read: (m) => ({ amount: { kind: 'all' }, token: m[1] }) },
  // "5 USDC", "0.5 ETH", "5USDC", "the 1 USDC"
  { re: new RegExp(String.raw`(?<![\w.$€£%])(${NUM})\s*${TOK}`, 'i'), read: (m) => ({ amount: { kind: 'units', value: canonicalNumber(m[1]) }, token: m[2] }) },
  // "$5" alone: the chain's stable (USDC; USDG on Robinhood Chain)
  { re: new RegExp(String.raw`\$(${NUM})(?![\d.]*\d)`, 'i'), read: (m) => ({ amount: { kind: 'stable', value: canonicalNumber(m[1]) }, token: null }) },
]

const AMOUNTISH_RE = /[$€£%]|\d|\b(?:half|quarter|third|all|max|everything|entire)\b/i
const ACTION_RE = new RegExp(
  String.raw`\b(?:swap|buy|sell|bridge|deposit|withdraw|stake|unstake|long|short|wrap|unwrap|approve|revoke|supply|borrow|lend|repay|mint|claim|convert|trade|exchange|vote|list|${SEND_VERBS})\b`,
  'i',
)
/** The only words a send may be led in with ("can you", "I want to",
 *  "please", "go ahead and"). Anything else before the verb, "don't",
 *  "never", "cancel the", "pretend to", "test", a question word, a number,
 *  another action, means the sentence is not a plain request to send. */
const LEAD_IN = new Set([
  'hey', 'hi', 'hello', 'yo', 'gm', 'ok', 'okay', 'so', 'please', 'pls', 'plz', 'kindly', 'can', 'could', 'would', 'will', 'you', 'u',
  'i', "i'd", 'id', "i'll", 'im', "i'm", 'want', 'wanna', 'like', 'to', 'need', 'go', 'ahead', 'just', 'now', 'help', 'me', 'let', 'lets',
  "let's", 'us', 'quickly', 'pantessa', 'yes', 'yeah', 'sure', 'alright',
])
/** Words that may sit anywhere in a send without changing it. Not "me" or
 *  "you": "send me 5 USDC to 0xA" names a second party. */
const FILLER = new Set([
  'the', 'my', 'please', 'pls', 'plz', 'now', 'thanks', 'thank', 'thx', 'ty', 'asap', 'kindly', 'just', 'right', 'away',
  'quickly', 'quick', 'real', 'tokens', 'token', 'coins', 'coin', 'hey', 'ok', 'okay', 'so', 'today', 'over',
])
const FILLER_PHRASES = /\bfrom\s+my\s+(?:wallet|account)\b|\bright\s+now\b|\bthank\s+you\b/gi
const WALLET_WORDS_RE = new RegExp(
  String.raw`\bto\s+(?:my\s+|his\s+|her\s+|their\s+|the\s+)?(?:[a-z]+'s\s+)?(?:other\s+|second\s+|cold\s+|new\s+|main\s+|old\s+)?(?:wallet|address|account)\s+(?:at\s+)?(?=0x[0-9a-fA-F]{40}|${ENS_NAME})`,
  'gi',
)
const CHAIN_CLAUSE_G = /\b(on|via|using|over|from|thru|through)\s+(?:the\s+)?([A-Za-z]{2,14})(?:\s+(network|chain|mainnet|one|l2))?(?![\w.])/gi
const DEST_CHAIN_RE = /\b(?:to|into|onto)\s+(?:the\s+)?([A-Za-z]{2,14})\b(?!\.)/gi
const COMMON_TOKENS = new Set(['eth', 'weth', 'usdc', 'usdt', 'usdg', 'dai', 'btc', 'wbtc', 'cbbtc', 'sol', 'link', 'uni', 'aave', 'arb', 'op', 'eurc', 'pol', 'matic'])

function timesThousand(n: string): string {
  const [i, f = ''] = n.split('.')
  const int = `${i}${(f + '000').slice(0, 3)}`.replace(/^0+(?=\d)/, '')
  const rest = f.slice(3)
  return rest ? `${int}.${rest}` : int
}

/**
 * Rewrite the number and money forms people type into the forms the slot
 * reader reads: "1,000.50" → "1000.50" (ONLY the strict thousands form
 * [1-9]\d{0,2}(,\d{3})+; any other comma stays and is named), ".5" → "0.5",
 * "2.5k" → "2500", "$ 5" → "$5", "1 ether" → "1 ETH", then the shared money
 * slot (normalizeWorth) and chain lexicon. Addresses and ENS names are never
 * touched (every rewrite is word-bounded away from \w and ".").
 */
export function normalizeSendText(text: string): string {
  let s = text.replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()
  s = s.replace(/\$\s+(?=\d)/g, '$')
  s = s.replace(/(?<![\w.,])[1-9]\d{0,2}(?:,\d{3})+(?![,\d])/g, (n) => n.replace(/,/g, ''))
  s = s.replace(/(^|[\s$])\.(\d)/g, '$10.$2')
  s = s.replace(/(?<![\w.])(\d+(?:\.\d+)?)k\b/gi, (_f, n: string) => timesThousand(n))
  s = s.replace(/(?<![\w.])ethers?(?![\w.])/gi, 'ETH')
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
 *  names no recipient or more than one. */
function readClause(body: string): ClauseRead | null {
  let w = ` ${body.replace(WALLET_WORDS_RE, 'to ')} `
  const recips = [...w.matchAll(RECIPIENT_G)]
  if (recips.length !== 1) return null
  const r = recips[0]
  const to = r[1]
  w = blank(w, r.index!, r[0].length)

  let destChain = false
  for (const d of w.matchAll(DEST_CHAIN_RE)) if (canonicalChainWord(d[1]) || /^mainnet$/i.test(d[1])) destChain = true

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
  const chains: string[] = []
  let unknownChain: string | null = null
  w = w.replace(CHAIN_CLAUSE_G, (full, prep: string, word: string, qual: string | undefined) => {
    const lw = word.toLowerCase()
    const lq = qual?.toLowerCase()
    // "on eth" / "on eth mainnet" name the chain here: the token slot was read first.
    let chain: string | null = lw === 'mainnet' ? 'ethereum' : lw === 'eth' && (lq === 'mainnet' || /^(?:on|via)$/i.test(prep)) ? 'ethereum' : canonicalChainWord(lw)
    if (chain && FILLER.has(lw)) chain = null
    if (!chain) {
      if (lq || (/^(?:on|via|using)$/i.test(prep) && !FILLER.has(lw) && !AMOUNTISH_RE.test(lw))) unknownChain = unknownChain ?? word
      return full
    }
    chains.push(chain)
    if (lq === 'one' && chain !== 'arbitrum') return ` ${qual} `
    return ' '.repeat(full.length)
  })
  if (unknownChain && !new RegExp(`\\b${unknownChain}\\b`, 'i').test(w)) unknownChain = null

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
const chainWordOf = (id: number) => Object.entries(TRANSFER_CHAINS).find(([, c]) => c.id === id)?.[0] ?? null

/** The amount as a parse-able phrase ("5 USDC", "$2.50 worth of ETH",
 *  "50% of my ETH", "all my USDC"): what chips resume with. */
function amountPhrase(seg: Pick<TransferSegment, 'amountHuman' | 'token' | 'amountUsd' | 'fractionBps'>): string {
  const tok = seg.token.toUpperCase()
  if (seg.amountHuman === 'all') return `all my ${tok}`
  if (seg.amountHuman === 'usd') return `$${seg.amountUsd} worth of ${tok}`
  if (seg.amountHuman === 'fraction') return `${(seg.fractionBps ?? 0) / 100}% of my ${tok}`
  return `${canonicalNumber(seg.amountHuman)} ${tok}`
}

/** The amount as the user reads it ("all your USDC", "half of your ETH",
 *  "$2.50 worth of ETH", "5 USDC"). */
export function sendAmountPhrase(seg: Pick<TransferSegment, 'amountHuman' | 'token' | 'amountUsd' | 'fractionBps'>): string {
  const tok = seg.token.toUpperCase()
  if (seg.amountHuman === 'all') return `all your ${tok}`
  if (seg.amountHuman === 'fraction') return seg.fractionBps === 5000 ? `half of your ${tok}` : `${(seg.fractionBps ?? 0) / 100}% of your ${tok}`
  return amountPhrase(seg)
}

/** One sentence that builds exactly this segment (chip = contract). */
export function transferResume(seg: TransferSegment): string {
  return `send ${amountPhrase(seg)} on ${chainWordOf(seg.chainId) ?? seg.chainName.toLowerCase()} to ${seg.to}`
}

/** The chain chips a chain-less send offers — every resume round-trips
 *  parseTransferSegment (chip = contract). `amountWord` is the amount
 *  phrase before the token ("5", "all your", "$2.50 worth of", "50% of my"). */
export function transferChainChips(amountWord: string, token: string, to: string): Chip[] {
  const tok = token.toUpperCase()
  const chains: [string, string][] = tok === 'USDG' ? [['Robinhood Chain', 'robinhood']] : [['Base', 'base'], ['Ethereum', 'ethereum'], ['Arbitrum', 'arbitrum'], ['Optimism', 'optimism']]
  return chains.map(([label, word]) => ({ label: `${label}`, resume: `send ${amountWord === 'all your' ? 'all my' : amountWord} ${tok} on ${word} to ${to}` }))
}

/** An example send made ONLY of slots the user typed; a missing slot is a
 *  placeholder no grammar parses, so the example can never become a chip
 *  that carries something the user did not say. */
function exampleSend(slots: { amount?: string | null; token?: string | null; chain?: string | null; to: string }): string {
  return `send ${slots.amount ?? '<amount>'} ${slots.token ? slots.token.toUpperCase() : '<token>'} on ${slots.chain ?? '<chain>'} to ${short(slots.to)}`
}
const typedChain = (c: ClauseRead) => (c.chains[0] ? TRANSFER_CHAINS[c.chains[0]]?.name ?? null : null)

type ReadResult = { sends: TransferSegment[] } | SendProblem | null

/** Turn one clause read into a segment, or say exactly what is missing. */
function finishClause(c: ClauseRead, fallbackChainId: number | null | undefined, part?: number): TransferSegment | SendProblem | null {
  const lead = part ? `Part ${part}: ` : ''
  if (c.destChain) return null
  const distinct = [...new Set(c.chains.map((x) => TRANSFER_CHAINS[x]?.id ?? x))]
  // Two different chains with one recipient is a cross-chain move, not a send.
  if (distinct.length > 1) return null
  // An ENS name whose label is address-shaped ("0xd8dA….eth") shows one
  // address and pays whoever registered the name. Refused by name.
  if (!c.to.startsWith('0x') || c.to.length !== 42) {
    if (c.to.split('.').some((l) => /^0x[0-9a-f]*$/i.test(l))) {
      return { problem: `${lead}${quote(c.to)} looks like an address but is an ENS name, which can point anywhere. I built nothing. Use the plain 0x address (exactly 40 hex characters) or a real name.` }
    }
  } else {
    // EIP-55: a mixed-case address carries its own checksum; a mismatch is the
    // typo signal it exists for (same rule as the Wallet panel form).
    const hex = c.to.slice(2)
    if (hex !== hex.toLowerCase() && hex !== hex.toUpperCase() && !isAddress(c.to, { strict: true })) {
      return { problem: `${lead}That address’s checksum doesn’t match, so a letter is off somewhere. I built nothing. Copy it again from the source.` }
    }
  }
  if (c.otherAction) {
    return { problem: `${lead}I read a send to ${short(c.to)}, but the sentence also asks to ${c.otherAction.toLowerCase()}. I don't build part of a sentence. Ask for the send on its own, or join the steps with "then".` }
  }
  if (c.fiatUnconverted) {
    return { problem: `${lead}I couldn't convert that amount to dollars just now. Say it in dollars or as a token amount, like ${quote(exampleSend({ token: c.token, chain: typedChain(c), to: c.to }))}.` }
  }
  if (!c.amount) {
    if (c.leftover.some((x) => AMOUNTISH_RE.test(x))) {
      return { problem: `${lead}I couldn't read the amount and token for the send to ${short(c.to)}. Say it like ${quote(exampleSend({ chain: typedChain(c), to: c.to }))}.` }
    }
    const words = c.leftover.filter((x) => !/^(?:some|a|few|bit|little|of|lil)$/i.test(x))
    const raw = words.length === 1 ? words[0].replace(/^\$/, '') : null
    if (raw && /^[A-Za-z]{2,12}$/.test(raw) && (COMMON_TOKENS.has(raw.toLowerCase()) || raw === raw.toUpperCase())) {
      const tok = raw.toUpperCase()
      return { problem: `${lead}How much ${tok} should go to ${short(c.to)}? Say an amount, like ${quote(exampleSend({ token: tok, chain: typedChain(c), to: c.to }))}, a dollar size ("$<dollars> worth of ${tok}") or a share ("half my ${tok}").` }
    }
    return null
  }
  if (c.secondAmount) {
    return { problem: `${lead}I read more than one amount in that send to ${short(c.to)}, and I never send just one of them. Say each send in full, one per sentence or joined with "then".`, multi: true }
  }
  if (c.unknownChain) {
    return { problem: `${lead}I build token sends on ${TRANSFER_CHAIN_NAMES}. I can't send on ${quote(c.unknownChain)} from here.` }
  }
  if (c.leftover.length) {
    return { problem: `${lead}I read a send to ${short(c.to)}, but I couldn't place ${quote(c.leftover.join(' '))}, so I built nothing. Ask again without it.` }
  }
  // Slots are complete. The chain first (named, else the picker's), THEN the
  // token: "$5" is the stable of the chain the send actually leaves from.
  const a = c.amount
  const chainWord = c.chains[0]
  let chain = chainWord ? TRANSFER_CHAINS[chainWord] ?? null : null
  if (!chain && chainWord) return { problem: `${lead}I build token sends on ${TRANSFER_CHAIN_NAMES}. I can't send on ${quote(chainWord)} from here.` }
  if (!chain && fallbackChainId) chain = Object.values(TRANSFER_CHAINS).find((x) => x.id === fallbackChainId) ?? null
  let token = c.token
  let seg: Omit<TransferSegment, 'chainId' | 'chainName' | 'to' | 'token'>
  let stableNote = ''
  if (a.kind === 'stable' || (a.kind === 'usd' && token && STABLE_WORDS.has(token.toUpperCase()))) {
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
  if (!chain) {
    const probe = { ...seg, token, to: c.to }
    const amountWord = amountPhrase(probe).slice(0, -(token.length + 1))
    return {
      problem: `${lead}${stableNote}Which chain should ${sendAmountPhrase(probe)} leave from? Pick one below, or name it, like ${quote(`send ${amountPhrase(probe)} on <chain> to ${short(c.to)}`)}. A send never guesses its chain.`,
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

/** Is the text before the verb only a polite lead-in? */
function politeLeadIn(prefix: string): boolean {
  const words = prefix
    .toLowerCase()
    .replace(/\bgo ahead and\b/g, 'go ahead')
    .split(/\s+/)
    .map((x) => x.replace(/^[,;:!?.()"]+|[,;:!?.()"]+$/g, ''))
    .filter(Boolean)
  return words.length <= 8 && words.every((x) => LEAD_IN.has(x))
}

/**
 * THE read. Every caller (single sends, multi-sends, jobs, the ladder, the
 * origin fences) goes through here, so a sentence is read one way everywhere.
 */
function readSends(text: string, fallbackChainId: number | null | undefined): ReadResult {
  if (NFT_MENTION_RE.test(text)) return null
  const s = normalizeSendText(text)
  const verb = s.match(VERB_RE)
  if (!verb) return null
  if (!politeLeadIn(s.slice(0, verb.index!))) return null
  const body = s.slice(verb.index! + verb[0].length)

  // Recipient forms refused by name before anything is read.
  if (HIDDEN_RE.test(body) && /0x|\.eth\b/i.test(body)) {
    return { problem: 'That sentence has hidden characters in it (often from a copied link or a lookalike name), so I built nothing. Type the recipient again by hand.' }
  }
  if (NON_ASCII_NAME_RE.test(body)) {
    return { problem: 'That name has characters outside plain a-z and 0-9, which is how lookalike names work, so I built nothing. Type it in plain letters, or use the 0x address.' }
  }
  const glued = body.match(ADDRESS_GLUED_RE)
  if (glued) {
    return { problem: `That address runs straight into more characters (${quote(glued[0].slice(0, 6) + '…' + glued[0].slice(38))}). An address is 0x and exactly 40 hex characters, and a name that looks like one can point anywhere. I built nothing. Check it and send again.` }
  }

  const padded = ` ${body.replace(WALLET_WORDS_RE, 'to ')} `
  const mentions = [...padded.matchAll(RECIPIENT_G)]
  if (mentions.length === 0) {
    const handle = body.match(HANDLE_RE)
    if (handle && AMOUNTISH_RE.test(body)) {
      return {
        problem: `${handle[1]} is a Pantessa handle, not a payable address — tokens need a 0x address or an ENS name (“send <amount> <token> on <chain> to name.eth”). To hand ${handle[1]} something to SIGN instead, mint the ask as a link addressed to them from /links.`,
      }
    }
    return null
  }
  // A comma between digits that is not the strict thousands form ("0,005",
  // "1,5", "0,500") is a decimal comma or a typo: never read either way.
  const comma = body.match(/\d+(?:,\d+)+(?:\.\d+)?/)
  if (comma) {
    return { problem: `I can't tell what ${quote(comma[0])} means: a decimal comma or a thousands separator. Write decimals with a point (0.005), and thousands as 1000 or 1,000.` }
  }
  // "5kUSDC": a k glued to a token is not a token called KUSDC.
  const gluedK = body.match(/(?<![\w.])\d+(?:\.\d+)?k[A-Za-z]+/i)
  if (gluedK) {
    return { problem: `I can't read ${quote(gluedK[0])}. Put a space after the amount, like 5000 USDC or 5k USDC.` }
  }

  // ── Two or more recipients: one send per recipient, every part complete.
  if (mentions.length > 1) {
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

  // ── One recipient, several amount clauses: one send per clause.
  const m = mentions[0]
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
            ? `Which chain should the ${tok} in part ${i + 1} leave from? Each part of a multi-send names its own chain, like “<amount> ${tok} on <chain>”.`
            : `I read this as one send with ${clauses.length} parts, but part ${i + 1} (${quote(clauses[i])}) isn't an amount, token and chain I can build. Phrase each part like “<amount> <token> on <chain>”.`,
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
 * segments, a `problem` when it is plainly a multi-send with a part that
 * can't be built, or null when the message isn't one. Strict: every part
 * names its own chain, never the picker's.
 */
export function parseMultiSendSegments(segment: string): TransferSegment[] | { problem: string } | null {
  const r = readSends(segment, null)
  if (!r) return null
  if ('sends' in r) return r.sends.length >= 2 ? r.sends : null
  return r.multi ? { problem: r.problem } : null
}

/**
 * Deterministic read of a fungible send. Returns the segment, a `problem`
 * when it's clearly a send this layer must answer but can't build, or null
 * when the message isn't a token send at all. `fallbackChainId` is chat's
 * chain-picker selection; job segments pass nothing and stay strict.
 */
export function parseTransferSegment(
  segment: string,
  opts?: { fallbackChainId?: number | null },
): TransferSegment | { problem: string; chips?: Chip[] } | null {
  const r = readSends(segment, opts?.fallbackChainId)
  if (!r) return null
  if (!('sends' in r)) return { problem: r.problem, ...(r.chips ? { chips: r.chips } : {}) }
  if (r.sends.length === 1) return r.sends[0]
  return {
    problem: `That is ${r.sends.length} separate sends: ${r.sends.map((t) => `${sendAmountPhrase(t)} on ${t.chainName} to ${short(t.to)}`).join('; ')}. Each one is its own signature. Tap them one at a time.`,
    chips: r.sends.map((t) => ({ label: `Send ${sendAmountPhrase(t)} to ${short(t.to)}`, resume: transferResume(t) })),
  }
}

/**
 * Does the send reader CLAIM this sentence (a build, a multi-send, or a
 * named problem)? The origin fences treat every claimed sentence as
 * outbound: it names where value goes, so a link or an embed may only
 * prefill it. Over-inclusive on purpose; pure and cheap.
 */
export function sendReaderClaims(text: string): boolean {
  try {
    return readSends(String(text ?? ''), null) !== null
  } catch {
    return true
  }
}

/** Dollars → token atoms at a live price, rounded DOWN and trimmed to at
 *  most 8 decimals, so the resolved amount is NEVER worth more than the
 *  dollars asked. The price is carried exactly (17 significant digits) and
 *  rounded UP one unit in its last place before dividing, so even a token
 *  priced at $0.000000014 cannot round the amount up. Pure. */
export function usdToAtoms(amountUsd: string, usdPerToken: number, decimals: number): bigint | null {
  if (!/^\d+(?:\.\d+)?$/.test(amountUsd) || !(Number(amountUsd) > 0)) return null
  if (!Number.isFinite(usdPerToken) || usdPerToken <= 0) return null
  const SCALE = 40
  const [mant, expStr] = usdPerToken.toExponential(16).split('e')
  const digits = BigInt(mant.replace('.', '').replace('-', '')) + BigInt(1) // ceil: one unit in the 17th digit
  const shift = Number(expStr) - 16 + SCALE
  const ten = BigInt(10)
  const price = shift >= 0 ? digits * ten ** BigInt(shift) : (digits + ten ** BigInt(-shift) - BigInt(1)) / ten ** BigInt(-shift)
  if (price <= BigInt(0)) return null
  const [i, f = ''] = amountUsd.split('.')
  if (f.length > SCALE) return null
  const usdScaled = BigInt(`${i}${f.padEnd(SCALE, '0')}`)
  let atoms = (usdScaled * ten ** BigInt(decimals)) / price
  if (decimals > 8) {
    const step = ten ** BigInt(decimals - 8)
    atoms = (atoms / step) * step
  }
  return atoms > BigInt(0) ? atoms : null
}
