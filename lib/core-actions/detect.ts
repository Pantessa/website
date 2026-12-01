// lib/core-actions/detect.ts — the loose SHAPE detector for core chain actions.
// Squad chain-actions, lane "net".
//
// The strict grammars (lib/transfer-exec, the wrap / allowance / reads layers)
// decide what Pantessa BUILDS. This file answers a looser question: is this
// sentence plainly a send, a wrap or an allowance ask, however it is worded?
// Two callers need that:
//
//   · isCoreActionAsk: a core ask skips the Auto-Router and adds no app. The
//     strict grammars are asked first (through the binding below); the loose
//     shape covers the wording they miss.
//   · the near-miss layer (./near-miss): a core-shaped sentence that no strict
//     grammar built is answered natively, never handed to a model that only
//     knows the connected apps (prod 2026-12-01: "I don't have a send
//     capability connected this turn").
//
// PURE AND IMPORT-LIGHT ON PURPOSE. It reads a string and returns slots: no
// I/O, no env, and no import of a builder. lib/ask-apps runs in the browser
// and has to ask "is this a core action?"; a static import of
// lib/transfer-exec from here would drag Prisma into every client bundle that
// composes a chip. So the strict half is INJECTED: ./near-miss (server only,
// always loaded through ./index) binds it with bindNativeOwner. With nothing
// bound (a browser bundle that imports THIS file, never ./index)
// isCoreActionAsk is the loose shape alone, which already reads every send,
// wrap and allowance sentence the strict grammars do.
//
// PRECISION IS THE WHOLE JOB. The detector runs on every chat turn. A false
// positive takes a turn away from the planner or from another native layer, so
// every rule below is a fence first: questions about sending, bridges, venue
// deposits and withdrawals, NFT sends, compound asks, past-tense and negated
// sentences all return null. scripts/core-actions-net-pins.ts holds the
// negative corpus (each lane's MUST NOT list plus this lane's own).
import { canonicalChainWord, chainMentions, normalizeArrows, normalizeWorth, prettyChainWord } from '@/lib/chain-lexicon'
import { APP_CHAINS } from '@/lib/chains'

// ── Slots ────────────────────────────────────────────────────────────────────

export interface RecipientSlot {
  /** Exactly as typed. Never repaired, re-cased or completed. */
  raw: string
  /** address = 0x + 40 hex · ens = a .eth name (subnames included) · handle =
   *  @name · malformed = 0x-shaped but not 40 hex · secret = 64 hex (a tx
   *  hash or a private key: never echoed) · other-name = a name service this
   *  product does not resolve. */
  kind: 'address' | 'ens' | 'handle' | 'malformed' | 'secret' | 'other-name'
}

export interface AmountSlot {
  kind: 'token' | 'usd' | 'all' | 'fraction' | 'vague' | 'unreadable' | 'none'
  /** The words the amount was read from. */
  raw: string
  /** Canonical decimal for token / usd ("1,000" → "1000", ".5" → "0.5", "2.5k" → "2500"). */
  value?: string
  /** Basis points of the balance for a fraction (half → 5000). */
  bps?: number
}

export interface ChainSlot {
  /** Canonical lexicon word ("base", "ethereum", "polygon"). */
  key: string
  name: string
  /** Registry chain id, or null when the chain is not one Pantessa builds on. */
  id: number | null
}

export interface SendLeg {
  amount: AmountSlot
  /** Upper-case symbol as typed, or null when the sentence names none. */
  token: string | null
  /** The chain named right after this leg ("5 USDC on base"), if any. */
  chain: ChainSlot | null
}

export type AskForm = 'command' | 'howto' | 'question'

export interface SendShape {
  kind: 'send'
  form: AskForm
  verb: string
  recipients: RecipientSlot[]
  legs: SendLeg[]
  /** Every chain the sentence names, in order (leg chains included). */
  chains: ChainSlot[]
  /** "… 5 USDC each" beside several recipients. */
  each: boolean
  /** Two chains around one amount and one recipient: "on base to 0x… on
   *  arbitrum". Leave `from`, arrive on `to`. Null for an ordinary send. */
  route: { from: ChainSlot; to: ChainSlot } | null
}

export interface WrapShape {
  kind: 'wrap'
  form: AskForm
  direction: 'wrap' | 'unwrap'
  amount: AmountSlot
  /** The token the sentence put in the object slot, when it named one. */
  token: 'ETH' | 'WETH' | null
  chains: ChainSlot[]
  /** "swap 0.1 ETH to WETH": the same action, spelled as a swap. */
  spelledAsSwap: boolean
}

export interface AllowanceShape {
  kind: 'allowance'
  form: AskForm
  op: 'revoke' | 'approve' | 'read'
  tokens: string[]
  spender: RecipientSlot | null
  /** A spender named by brand instead of address ("uniswap", "permit2"). */
  spenderName: string | null
  chains: ChainSlot[]
  /** "revoke ALL approvals". */
  all: boolean
}

export type CoreShape = (SendShape | WrapShape | AllowanceShape) & {
  /** The sentence carried characters that do not show on screen. The shape
   *  was read without them; the reply names them and offers no chip. */
  hidden?: true
}

// ── The strict half, injected (see the header) ───────────────────────────────

/** 'core': a strict core grammar claims the sentence (a build or a named
 *  problem). 'other': another native layer owns it (the jobs compiler, the NFT
 *  layer). null: nobody. */
export type NativeOwner = (message: string, opts?: { selectedChainId?: number | null }) => 'core' | 'other' | null

let nativeOwner: NativeOwner | null = null

/** Called once by ./near-miss at module load. Server only. */
export function bindNativeOwner(fn: NativeOwner): void {
  nativeOwner = fn
}

/** True once the strict grammars are wired (always, on the server). */
export function nativeOwnerBound(): boolean {
  return nativeOwner !== null
}

/** Who owns the sentence among the strict native grammars. Never throws: a
 *  grammar that throws on a strange sentence must not take the turn down. */
export function nativeOwnerOf(message: string, opts?: { selectedChainId?: number | null }): 'core' | 'other' | null {
  if (!nativeOwner) return null
  try {
    return nativeOwner(message, opts)
  } catch {
    return null
  }
}

/**
 * Must this sentence run the native ladder, whatever the turn asked for (the
 * Auto-Router) and whatever is connected? True for anything a strict core
 * grammar claims and for anything core-SHAPED that none of them reads (the
 * near-miss layer answers those). False for everything another layer owns.
 */
export function isCoreActionAsk(message: string, opts?: { selectedChainId?: number | null }): boolean {
  const owner = nativeOwnerOf(message, opts)
  if (owner === 'core') return true
  if (owner === 'other') return false
  return detectCoreShape(message) !== null
}

// ── Vocabulary ───────────────────────────────────────────────────────────────

const MAX_LEN = 400
/** Recipients are lifted out of the text before any word rule runs, so a name
 *  like "base.eth" or the digits of an address can never read as a chain, a
 *  token or an amount. This marks where one stood. */
const R = '\u0001'

const REGISTRY = new Map(APP_CHAINS.map((c) => [c.key, c]))
const chainSlot = (key: string): ChainSlot => {
  const c = REGISTRY.get(key)
  return c ? { key, name: c.name, id: c.id } : { key, name: prettyChainWord(key), id: null }
}

/** Every symbol the registry pins on some chain. */
const REGISTRY_SYMBOLS = new Set<string>(APP_CHAINS.flatMap((c) => Object.keys(c.tokens).map((s) => s.toUpperCase())))
/** Tokens read as tokens even in lower case with no amount in front ("send
 *  eth to 0x…"). Deliberately short: "link", "op", "arb", "uni", "sol" are
 *  also words or chains, and count only in capitals, with a "$", or after an
 *  amount. */
const PLAIN_TOKENS = new Set<string>([
  ...[...REGISTRY_SYMBOLS].filter((s) => !['ARB', 'OP', 'EUR'].includes(s)),
  'ETH', 'WETH', 'USDC', 'USDT', 'DAI', 'USDG', 'USDE', 'EURC', 'WBTC', 'CBBTC', 'BTC', 'STETH', 'WSTETH', 'RETH', 'CBETH',
])
/** Words that sit where a token could but never are one. */
const WORD_STOP = new Set([
  'to', 'on', 'from', 'of', 'in', 'for', 'and', 'or', 'at', 'as', 'by', 'via', 'using', 'with', 'into', 'onto', 'over', 'the', 'a', 'an', 'my', 'your', 'our', 'his', 'her', 'their',
  'me', 'you', 'him', 'them', 'us', 'it', 'this', 'that', 'these', 'those', 'is', 'are', 'be', 'if', 'when', 'then', 'each', 'every', 'per', 'worth', 'dollar', 'dollars', 'bucks',
  'usd', 'cents', 'token', 'tokens', 'coin', 'coins', 'crypto', 'money', 'funds', 'cash', 'balance', 'total', 'times', 'x', 'min', 'mins', 'minute', 'minutes', 'hour', 'hours',
  'day', 'days', 'week', 'weeks', 'month', 'months', 'year', 'years', 'am', 'pm', 'percent', 'people', 'friends', 'wallets', 'addresses', 'accounts', 'recipients', 'things', 'ways',
  'more', 'less', 'please', 'pls', 'plz', 'now', 'today', 'tomorrow', 'asap', 'thanks', 'thx', 'there', 'here', 'out', 'up', 'back', 'away', 'right', 'straight', 'directly', 'only',
  'chain', 'network', 'mainnet', 'gas', 'fee', 'fees', 'address', 'wallet', 'account', 'approval', 'approvals', 'allowance', 'allowances', 'permission', 'permissions', 'spender',
  'access', 'limit', 'cap', 'spending', 'spend', 'all', 'any', 'some', 'max', 'unlimited', 'infinite', 'send', 'transfer', 'pay', 'tip', 'give', 'wire', 'forward', 'move', 'wrap',
  'unwrap', 'revoke', 'approve', 'allow', 'remove', 'cancel', 'clear', 'reset', 'set', 'about', 'around', 'roughly', 'exactly', 'just', 'so', 'he', 'she', 'they', 'we', 'i',
  'can', 'could', 'will', 'would', 'should', 'do', 'does', 'did', 'has', 'have', 'had', 'was', 'were', 'not', 'no', 'yes', 'ok', 'okay', 'one', 'two', 'half', 'quarter', 'third',
  'st', 'nd', 'rd', 'th', 'good', 'well', 'fine', 'done', 'set', 'friend', 'mom', 'dad', 'bro', 'sis', 'someone', 'somebody', 'anyone', 'everyone',
])
/** All-caps words that are not tickers. */
const CAPS_STOP = new Set(['I', 'A', 'OK', 'ETA', 'ASAP', 'PLS', 'PLZ', 'USD', 'NFT', 'NFTS', 'ENS', 'TX', 'TXN', 'DM', 'FYI', 'ID', 'MAX', 'ALL', 'ANY', 'THE', 'AND', 'NOW', 'HELP', 'EVM', 'RPC', 'API', 'MCP', 'DEX', 'CEX', 'DAO', 'KYC', 'APY', 'APR', 'ATH', 'GM', 'L1', 'L2', 'ERC20', 'ERC721'])
const TIME_UNITS = new Set(['min', 'mins', 'minute', 'minutes', 'hour', 'hours', 'day', 'days', 'week', 'weeks', 'month', 'months', 'year', 'years', 'am', 'pm', 'times', 'x', 'sec', 'secs', 'seconds'])

const bareWord = (w: string) => w.replace(/^\$/, '').replace(/\.+$/, '')
const tokenAlias = (w: string): string => (/^(?:ether|ethereum)$/i.test(bareWord(w)) ? 'ETH' : bareWord(w).toUpperCase())
/** A word that can only be a token: a plain token symbol, anything written
 *  with a "$", or (when the sentence is not all in capitals) an all-caps
 *  ticker. */
function strongToken(word: string, capsMean: boolean): boolean {
  const bare = bareWord(word)
  if (!/^[A-Za-z][A-Za-z0-9.]{1,11}$/.test(bare)) return false
  if (PLAIN_TOKENS.has(bare.toUpperCase())) return true
  if (WORD_STOP.has(bare.toLowerCase())) return false
  if (word.startsWith('$')) return true
  if (!capsMean || !/^[A-Z][A-Z0-9.]{1,10}$/.test(bare) || CAPS_STOP.has(bare)) return false
  return REGISTRY_SYMBOLS.has(bare) || canonicalChainWord(bare) === null
}
/** A word right after an amount: any word that is not grammar ("5 degen"). */
function slotToken(word: string | undefined): string | null {
  if (!word) return null
  const bare = bareWord(word)
  if (!/^[A-Za-z][A-Za-z0-9.]{1,11}$/.test(bare)) return null
  if (/^(?:ether|ethereum)$/i.test(bare)) return 'ETH'
  if (WORD_STOP.has(bare.toLowerCase())) return null
  // "5 base" is not five of a token called BASE.
  if (!REGISTRY_SYMBOLS.has(bare.toUpperCase()) && REGISTRY.has(bare.toLowerCase())) return null
  return bare.toUpperCase()
}

// ── Reading the sentence ─────────────────────────────────────────────────────

const LEAD_FILLER_RE = /^(?:please|pls|plz|hey|hi|hello|yo|ok|okay|so|now|and|also|just|kindly|gm|pantessa|ser|sir|bro|fren|anon|then|first|next|quickly|simply|go\s+and|go)\b[\s,!.:]*/i
const LEAD_WANT_RE =
  /^(?:(?:i|we|i'?m|im)\s+)?(?:(?:want|wanna|need|wish|would\s+like|'?d\s+like|have|got|gotta|am\s+trying|trying|looking|going|plan|planning)\s+(?:you\s+)?to|wanna|gonna|gotta)\s+|^(?:i'?d\s+like\s+(?:you\s+)?to|let'?s|let\s+me|help\s+me(?:\s+to)?|go\s+ahead\s+and)\s+/i
/** "can you …", "how do I …": a request or a how-to. Claimed only when the
 *  sentence also carries the specifics a command would. */
const HOWTO_RE = /^(?:how\s+(?:do|can|would|should|could)\s+(?:i|we|you|u)|how\s+to|can\s+(?:i|we|you|u)|could\s+(?:i|we|you|u)|would\s+(?:you|u)|will\s+(?:you|u)|is\s+it\s+possible\s+to|am\s+i\s+able\s+to|are\s+you\s+able\s+to)\b[\s,]*/i
const QUESTION_RE = /^(?:what|whats|what's|how|why|when|which|who|whose|where|should|is|are|am|does|do|did|has|have|was|were|will|would|can|could|may|might|explain|tell\s+me|show|list|compare|if)\b/i
/** A read or a remedy about a transfer, never the transfer itself. */
const READ_LEAD_RE = /^(?:track|watch|monitor|check|look|find|see|view|get|fetch|search|analy[sz]e|trace|verify|confirm|cancel|undo|reverse|revert|speed\s+up|describe|decode|simulate|estimate|quote|price)\b/i
const NEGATION_RE = /\b(?:don'?t|do\s+not|never|didn'?t|did\s+not|can'?t|cannot|couldn'?t|won'?t|wouldn'?t|shouldn'?t|not\s+to)\b/i
const PAST_RE = /\b(?:sent|transferred|paid|pending|stuck|failed|went\s+through|go(?:ne)?\s+through|arrived?|received?|refunded|by\s+mistake|accidentally|wrong\s+address|scam(?:med)?|hacked|stolen|drained|lost)\b/i
const SCHEDULED_RE = /\b(?:if|when|once|after|before|unless|until|every|each\s+(?:day|week|month|year)|daily|weekly|monthly|tomorrow|tonight|later|schedule[ds]?|recurring|automatically)\b/i
/** A sentence ABOUT an action: an example, a hypothetical, a rehearsal. Never the action. */
const HYPOTHETICAL_RE = /\b(?:examples?|e\.g|eg|for\s+instance|such\s+as|pretend|imagine|suppose|supposing|hypothetical(?:ly)?|what\s+if|test|dry[\s-]?run|simulat\w+|fake|mock|demo|sample|meaning|means)\b/i
/** Own fence, beside the NFT layer's gate that the server binding also asks. */
const NFT_RE = /\bnfts?\b|\bopensea\b|#\d+|\bcollectibles?\b|\bpfp\b/i
const VENUE_RE = /\b(?:aave|morpho|lido|hyperliquid|hl|compound|spark|pendle|eigenlayer|uniswap|cow\s?swap|polymarket|vault|pool|perps?|perpetuals?|margin|collateral|position|staking|savings\s+account)\b/i
const BRIDGE_RE = /\bbridg(?:e|ing)\b|\bcross[\s-]?chain\b/i
/** Another action family in the same sentence makes it a compound ask (the
 *  jobs compiler's) or that family's own. "exchange" is left out: "send it
 *  to my exchange address 0x…" is the commonest real send there is. */
const OTHER_ACTION_RE = /\b(?:swap|buy|sell|purchase|convert|trade|stake|unstake|restake|supply|borrow|lend|long|short|mint|vote|dca|rebalance)\b/i
const JOB_SPLIT_RE = /→|;|\bthen\b|\bafter\s+that\b|\bfollowed\s+by\b/i

interface Prepared {
  /** Lead-ins stripped; recipients still in place. */
  text: string
  form: AskForm
}

function prepare(message: string): Prepared | null {
  const trimmed = message.trim()
  if (!trimmed || trimmed.length > MAX_LEN || /\n/.test(trimmed)) return null
  if (/https?:\/\/|\bwww\./i.test(trimmed)) return null
  let text = trimmed.replace(/\s+/g, ' ')
  let form: AskForm = 'command'
  for (let i = 0; i < 4; i++) {
    const before = text
    text = text.replace(LEAD_FILLER_RE, '').replace(LEAD_WANT_RE, '')
    const howto = text.match(HOWTO_RE)
    if (howto) {
      form = 'howto'
      text = text.slice(howto[0].length)
    }
    if (text === before) break
  }
  if (!text) return null
  if (form !== 'howto' && QUESTION_RE.test(text)) form = 'question'
  return { text, form }
}

/** Strip the words people put in front of a command. */
function stripLeads(text: string): string {
  let t = text.trim()
  for (let i = 0; i < 4; i++) {
    const before = t
    t = t.replace(LEAD_FILLER_RE, '').replace(LEAD_WANT_RE, '').replace(HOWTO_RE, '')
    if (t === before) break
  }
  return t
}

/**
 * The first verb (of `verbs`, a regex alternation) that OPENS a clause, or
 * null. An ask is an imperative: "send 5 USDC to 0x…", "…, then pay 0x… 5".
 * The same word deeper in a clause is a noun or a remark ("the deposit needs
 * 0x…", "an unlimited approve is not a spend") and is never an ask.
 */
function imperativeVerb(text: string, verbs: string): string | null {
  const re = new RegExp(String.raw`^(?:${verbs})\b`, 'i')
  for (const clause of text.split(/[.!?;:,]\s+|\s+(?:and|so|but|plus)\s+|\s+-\s+/i)) {
    const m = stripLeads(clause).match(re)
    if (m) return m[0].toLowerCase()
  }
  return null
}

/** Characters that take no room on screen: zero-width spaces and joiners,
 *  direction marks, soft hyphens, variation selectors. Inside a name or an
 *  address they make the sentence read one way and parse another. */
const HIDDEN_RE = /[­͏؜ᅟᅠ឴឵᠋-᠎​-‏‪-‮⁠-⁤⁦-⁯ㅤ︀-️﻿ﾠ]/g

/** What one whitespace-delimited token is, if it stands where a recipient
 *  could. The WHOLE token is judged: a pattern that may match inside a token
 *  would read "lik.eth" out of a name with a foreign letter in it, or an
 *  address out of "0x….eth" (an ENS name that only looks like an address). */
function recipientKind(token: string): RecipientSlot['kind'] | null {
  if (/^(?:0[xX])?[0-9a-fA-F]{64}$/.test(token)) return 'secret'
  if (/^0x[0-9a-fA-F]{40}$/.test(token)) return 'address'
  // Anything else that starts like an address: short, long, 0X, shortened
  // with an ellipsis, or an address with a name ending glued on. Also a token
  // with an address buried in it ("x0x…").
  if (/^0[xX](?:[0-9a-zA-Z]|…|\.\.)/.test(token) || /0[xX][0-9a-fA-F]{8,}/.test(token)) return 'malformed'
  if (/^(?:[a-zA-Z0-9-]+\.)+eth$/i.test(token)) return 'ens'
  // A ".eth" name with anything but letters, digits and hyphens in it.
  if (/.\.eth$/i.test(token)) return 'malformed'
  if (/^[a-zA-Z0-9-]+\.(?:sol|bnb|arb|lens|crypto|wallet|cb\.id)$/i.test(token)) return 'other-name'
  if (/^@[a-zA-Z0-9_]{2,32}$/.test(token)) return 'handle'
  return null
}

/** Lift every recipient-shaped token out of the text, in sentence order. */
function liftRecipients(text: string): { rest: string; recipients: RecipientSlot[] } {
  const recipients: RecipientSlot[] = []
  const pieces = text.split(/(\s+|[,;]+)/).map((piece) => {
    if (!piece || /^(?:\s+|[,;]+)$/.test(piece)) return piece
    const lead = piece.match(/^[("'“‘[<]+/)?.[0] ?? ''
    const body = piece.slice(lead.length)
    // Sentence punctuation and a possessive are not part of the recipient.
    const tail = body.match(/(?:['’]s)?[)"'”’\]>.!?:]*$/)?.[0] ?? ''
    const core = body.slice(0, body.length - tail.length)
    const kind = core ? recipientKind(core) : null
    if (!kind) return piece
    recipients.push({ raw: core, kind })
    return ` ${R} `
  })
  return { rest: pieces.join('').replace(/\s+/g, ' ').trim(), recipients }
}

// ── Amounts ──────────────────────────────────────────────────────────────────

const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?|\.\d+)`
const SUF = String.raw`(?:(k|m)(?![a-zA-Z0-9]))?`

/** "1,000" → "1000", ".5" → "0.5", "2.5" + k → "2500". Null when the digits
 *  are not a number every reader agrees on ("1,5"). */
export function canonNumber(rawNum: string, suffix?: string | null): string | null {
  let s = rawNum.trim()
  if (s.includes(',')) {
    // "0,005" is someone's 0.005, never five: a thousands number starts 1-9.
    if (!/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(s)) return null
    s = s.replace(/,/g, '')
  }
  if (s.startsWith('.')) s = `0${s}`
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null
  const places = suffix ? (suffix.toLowerCase() === 'k' ? 3 : 6) : 0
  if (places) {
    const [int, frac = ''] = s.split('.')
    const padded = frac.padEnd(places, '0')
    s = `${int}${padded.slice(0, places)}${padded.length > places ? `.${padded.slice(places)}` : ''}`
  }
  return s.replace(/^0+(?=\d)/, '')
}

const FRACTION_WORDS: Record<string, number> = {
  half: 5000, 'a half': 5000, 'one half': 5000, 'a quarter': 2500, 'one quarter': 2500, 'a third': 3333, 'one third': 3333, 'two thirds': 6666, 'three quarters': 7500,
}

interface RawLeg extends SendLeg {
  at: number
  end: number
  /** The token was written as one (a known symbol, all caps, or "$"). */
  strong: boolean
}

/** The token standing right after an amount, with the connecting words
 *  ("worth of", "of my", "in") it may ride on. `anyWord`: accept any word that
 *  is not grammar; otherwise only a word that can only be a token. */
function tokenAfter(text: string, from: number, anyWord: boolean, capsMean: boolean): { token: string; len: number; strong: boolean } | null {
  const m = text.slice(from).match(/^(\s*(?:worth\s+)?(?:(?:of|in)\s+)?(?:(?:all\s+)?(?:my|the)\s+)?)(\$?[A-Za-z][A-Za-z0-9.]{1,11})(?![\w])/)
  if (!m) return null
  const linked = /[a-z]/i.test(m[1])
  const strong = strongToken(m[2], capsMean)
  const token = strong ? tokenAlias(m[2]) : anyWord || linked ? slotToken(m[2]) : null
  if (!token) return null
  const word = m[2].replace(/\.+$/, '')
  return { token, len: m[1].length + word.length, strong }
}

/** Read every (amount, token) pair out of `text` (recipients already lifted).
 *  Each pattern blanks what it consumed, so one number is never read twice. */
function readLegs(text: string, capsMean: boolean): { legs: RawLeg[]; work: string } {
  let work = text
  const legs: RawLeg[] = []
  const blank = (at: number, len: number) => {
    work = work.slice(0, at) + ' '.repeat(len) + work.slice(at + len)
  }
  const numberSlot = (kind: 'token' | 'usd', raw: string, num: string, suf?: string): AmountSlot => {
    const value = canonNumber(num, suf)
    return value === null || !(Number(value) > 0) ? { kind: 'unreadable', raw } : { kind, raw, value }
  }
  /** Scan `head`; `amountOf` turns a match into an amount (or skips it). The
   *  token after it is read by tokenAfter, never by the head pattern. */
  const scan = (head: RegExp, amountOf: (m: RegExpExecArray) => AmountSlot | null, anyWord: boolean, needToken = false) => {
    head.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = head.exec(work)) !== null) {
      if (m[0].length === 0) {
        head.lastIndex++
        continue
      }
      const amount = amountOf(m)
      const headEnd = m.index + m[0].length
      const tok = amount ? tokenAfter(work, headEnd, anyWord, capsMean) : null
      if (!amount || (needToken && !tok)) continue
      const end = headEnd + (tok?.len ?? 0)
      legs.push({ amount, token: tok?.token ?? null, chain: null, at: m.index, end, strong: tok?.strong ?? false })
      blank(m.index, end - m.index)
      head.lastIndex = end
    }
  }

  // "ETH worth $2.50": the one shape where the token comes first.
  {
    const re = new RegExp(String.raw`(?<![\w$.])(\$?[A-Za-z][A-Za-z0-9.]{1,11})\s+worth\s+\$\s?(${NUM})${SUF}`, 'g')
    let m: RegExpExecArray | null
    while ((m = re.exec(work)) !== null) {
      const token = slotToken(m[1])
      if (!token) continue
      legs.push({ amount: numberSlot('usd', m[0], m[2], m[3]), token, chain: null, at: m.index, end: m.index + m[0].length, strong: strongToken(m[1], capsMean) })
      blank(m.index, m[0].length)
    }
  }
  // "$2.50 worth of ETH", "$5 of USDC", "$5 in ETH", "$5 USDC", "$5". Any
  // word that is not grammar counts as the token ("$5 degen"): reading it as
  // a bare "$5" would turn five dollars of DEGEN into five dollars of USDC.
  scan(new RegExp(String.raw`\$\s?(${NUM})${SUF}`, 'g'), (m) => numberSlot('usd', m[0], m[1], m[2]), true)
  // "5$"
  scan(new RegExp(String.raw`(?<![\w$.,#])(${NUM})\s?\$(?![\w])`, 'g'), (m) => numberSlot('usd', m[0], m[1]), true)
  // "half my ETH", "a quarter of my USDC"
  scan(/\b(half|a\s+half|one\s+half|a\s+quarter|one\s+quarter|a\s+third|one\s+third|two\s+thirds|three\s+quarters)\b/gi, (m) => ({ kind: 'fraction', raw: m[1], bps: FRACTION_WORDS[m[1].toLowerCase().replace(/\s+/g, ' ')] }), true)
  // "25% of my USDC", "50 percent of my ETH"
  scan(new RegExp(String.raw`(?<![\w$.,#])(${NUM})\s?(?:%|percent\b)`, 'gi'), (m) => {
    const pct = Number(canonNumber(m[1]) ?? NaN)
    if (pct === 100) return { kind: 'all', raw: m[0] }
    return pct > 0 && pct < 100 ? { kind: 'fraction', raw: m[0], bps: Math.round(pct * 100) } : { kind: 'unreadable', raw: m[0] }
  }, true)
  // "all my USDC", "everything", "my entire ETH balance", "max USDC"
  scan(/\b(?:all|everything|max(?:imum)?|(?:my\s+)?(?:entire|whole|full))\b/gi, (m) => ({ kind: 'all', raw: m[0] }), true)
  // "5 USDC", "5USDC", ".5 ETH", "1,000 USDC", "2.5k usdc"
  scan(new RegExp(String.raw`(?<![\w$.,#])(${NUM})${SUF}`, 'g'), (m) => numberSlot('token', m[0], m[1], m[2]), true, true)
  // "some ETH", "a bit of USDC"
  scan(/\b(?:some|a\s+bit|a\s+little(?:\s+bit)?|a\s+few|a\s+couple|a\s+small\s+amount|a\s+tiny\s+bit)\b/gi, (m) => ({ kind: 'vague', raw: m[0] }), true)
  // A bare number with no token ("send 5 to 0x…"). Never a time or a count.
  scan(new RegExp(String.raw`(?<![\w$.,#])(${NUM})${SUF}(?![\w%]|[.,]\d)`, 'g'), (m) => {
    const after = work.slice(m.index + m[0].length)
    const next = after.match(/^\s+([a-z]+)/i)?.[1]?.toLowerCase()
    if (next && TIME_UNITS.has(next)) return null
    // "send 5 usdc 2 0x…": a lone 2 or 4 right before the recipient is "to" / "for".
    if (/^[24]$/.test(m[0]) && new RegExp(String.raw`^\s*${R}`).test(after)) return null
    return numberSlot('token', m[0], m[1], m[2])
  }, false)
  // A token with no amount ("send ETH to 0x…"). Never a word in a chain slot.
  {
    const re = /(?<![\w$.])\$?[A-Za-z][A-Za-z0-9.]{1,11}(?![\w])/g
    const loose: { token: string; at: number; end: number }[] = []
    let m: RegExpExecArray | null
    while ((m = re.exec(work)) !== null) {
      if (!strongToken(m[0], capsMean)) continue
      if (/(?:\bon|\bfrom|\bvia|\busing|\bover|\bto|\binto|\bonto)\s+(?:the\s+)?$/i.test(work.slice(0, m.index)) && canonicalChainWord(bareWord(m[0])) !== null) continue
      loose.push({ token: tokenAlias(m[0]), at: m.index, end: m.index + bareWord(m[0]).length + (m[0].startsWith('$') ? 1 : 0) })
    }
    const tokenless = legs.filter((l) => l.token === null && l.amount.kind !== 'none')
    for (const t of loose) {
      // "send 5 to 0x… in USDC": the one amount with no token takes the one loose token.
      if (tokenless.length === 1 && loose.length === 1 && legs.every((l) => l.token === null)) {
        tokenless[0].token = t.token
        tokenless[0].strong = true
      } else if (!legs.some((l) => l.token === t.token)) {
        legs.push({ amount: { kind: 'none', raw: '' }, token: t.token, chain: null, at: t.at, end: t.end, strong: true })
      }
      blank(t.at, t.end - t.at)
    }
  }
  legs.sort((a, b) => a.at - b.at)
  return { legs, work }
}

// ── Chains ───────────────────────────────────────────────────────────────────

/** "Base mainnet", "the base network", "arbitrum one", "op mainnet": one chain,
 *  not that chain plus Ethereum. Same length out as in, so offsets hold. */
function dropChainSuffixes(text: string): string {
  return text.replace(/\b([a-z]{2,14})(\s+(?:mainnet|network|chain|one))\b/gi, (full: string, w: string, suffix: string) =>
    canonicalChainWord(w) && !/^(?:eth|main)$/i.test(w) ? `${w}${' '.repeat(suffix.length)}` : full,
  )
}

interface ChainRead {
  chains: ChainSlot[]
  /** A chain sits in a DESTINATION slot ("to arbitrum"): a bridge, not a send. */
  toChain: boolean
}

function readChains(work: string): ChainRead {
  const text = dropChainSuffixes(work)
  const keys: string[] = []
  let toChain = false
  const slotRe = /\b(on|from|via|using|over|in|at|to|into|onto)\s+(?:the\s+|my\s+)?([a-z]{2,14})\b/gi
  let m: RegExpExecArray | null
  while ((m = slotRe.exec(text)) !== null) {
    slotRe.lastIndex = m.index + m[1].length
    const key = canonicalChainWord(m[2])
    if (!key) continue
    // "to my base wallet 0x…": the chain describes the address, it is not the destination.
    const describesAddress = new RegExp(String.raw`^\s*(?:wallet|address|account|addr)?\s*${R}`, 'i').test(text.slice(m.index + m[0].length))
    if (/^(?:to|into|onto)$/i.test(m[1]) && !describesAddress) toChain = true
    if (!keys.includes(key)) keys.push(key)
  }
  for (const c of chainMentions(text)) if (!keys.includes(c.chain)) keys.push(c.chain)
  return { chains: keys.map(chainSlot), toChain }
}

/** The chain named right after a leg ("5 USDC on base"). */
function chainAfter(text: string, end: number): ChainSlot | null {
  const m = dropChainSuffixes(text.slice(end)).match(/^\s*(?:on|from|via|using|over)\s+(?:the\s+)?([a-z]{2,14})\b/i)
  const key = m ? canonicalChainWord(m[1]) : null
  return key ? chainSlot(key) : null
}

// ── Send ─────────────────────────────────────────────────────────────────────

const SEND_CORE = ['send', 'transfer', 'pay', 'tip', 'give', 'wire', 'forward']
/** Verbs that mean a send only beside an explicit recipient. "deposit" and
 *  "zap" are left out on purpose: said to an address they usually mean a
 *  contract call, and a plain transfer to that contract loses the money. */
const SEND_WITH_RECIPIENT = ['move', 'withdraw', 'donate', 'gift', 'remit', 'ship', 'shoot', 'beam', 'refund', 'reimburse', 'airdrop', 'drop']
const SEND_VERBS = [...SEND_CORE, ...SEND_WITH_RECIPIENT].join('|')
/** "to me", "to my wallet", "to the pool", "to spot": not a third party. */
const NOT_A_PERSON_RE =
  /^(?:me|myself|us|ourselves|here|it|self|mine|cash|fiat|usd|dollars|work|zero|null|spot|funding|trading|earn|savings|bank|card|my\s+(?:own\s+)?(?:wallet|account|address|balance|portfolio)|(?:my|the|a|an)\s+(?:bank|card|exchange|cex|pool|vault|contract|protocol|market|savings))\b/i

/** Things a "transfer" can move that are not tokens. */
const SEND_NOT_TOKENS_RE = /\b(?:ownership|owner|admin|role|domain|subdomain|ens|delegation|voting\s+power|liquidity|lp)\b/i

/** Send verbs in a sense that moves nothing. */
const SEND_IDIOM_RE =
  /\b(?:send|give|pay|tip|wire|forward|transfer)\s+(?:me|us)\b|\bpay\s+(?:attention|respects?|homage|a\s+visit)\b|\bgive\s+(?:(?:me|us|it|him|her|them)\s+)?(?:a|an|some|more)\s+(?:shout|follow|look|hint|hand|try|example|summary|overview|rundown|breakdown)\b|\b(?:forward|drop|send|ship)\s+(?:this|that|the|a)\s+(?:message|email|link|note|chart|report|file|screenshot|receipt)\b|\bmove\s+on\b|\bship\s+it\b|\bgive\s+up\b|\bpay\s+off\b/i

function detectSend(p: Prepared): SendShape | null {
  if (p.form === 'question' || READ_LEAD_RE.test(p.text)) return null
  const { rest, recipients } = liftRecipients(p.text)
  const verb = imperativeVerb(rest, SEND_VERBS)
  if (!verb || SEND_IDIOM_RE.test(rest) || SEND_NOT_TOKENS_RE.test(rest)) return null
  if (NEGATION_RE.test(rest) || PAST_RE.test(rest) || SCHEDULED_RE.test(rest)) return null
  if (VENUE_RE.test(rest) || BRIDGE_RE.test(rest) || OTHER_ACTION_RE.test(rest) || JOB_SPLIT_RE.test(rest)) return null
  if (/\b(?:un)?wrap\b|\b(?:revoke|approve|unapprove)\b|\ballowances?\b|\bapprovals?\b|\bpermissions?\b/i.test(rest)) return null

  const norm = normalizeWorth(normalizeArrows(rest))
  const { legs: rawLegs, work } = readLegs(norm, /[a-z]/.test(norm))
  const { chains, toChain } = readChains(work)
  // A destination chain is a bridge.
  if (toChain) return null
  const legs: SendLeg[] = rawLegs.map((l) => ({ amount: l.amount, token: l.token, chain: chainAfter(work, l.end) }))
  const sized = rawLegs.filter((l) => l.amount.kind !== 'none')
  // Two chains around one amount ("5 USDC on base to 0x… on arbitrum", "from
  // base to 0x… on arbitrum") read as a ROUTE: leave one chain, arrive at the
  // address on the other. That is not a plain send, and it is not safe to
  // leave to the bridge grammar either: with a bare "to 0x…" it reads the
  // address as the token to buy. So the shape is kept, marked, and the reply
  // asks which the user meant. Two chains are NOT a route when each part
  // names its own ("5 USDC on base and 1 ETH on arbitrum") or the sentence
  // offers them as a choice ("on base or arbitrum").
  let route: SendShape['route'] = null
  if (chains.length >= 2) {
    const eachPartNamesItsChain = sized.length >= 2 && legs.filter((l) => l.amount.kind !== 'none').every((l) => l.chain !== null)
    if (!eachPartNamesItsChain && !/\bor\b/i.test(work)) {
      if (recipients.length === 0 || chains.length !== 2) return null
      const fromWord = dropChainSuffixes(work).match(/\bfrom\s+(?:the\s+)?([a-z]{2,14})\b/i)?.[1]
      const fromKey = fromWord ? canonicalChainWord(fromWord) : null
      const origin = chains.find((c) => c.key === fromKey) ?? chains[0]
      route = { from: origin, to: chains.find((c) => c !== origin) as ChainSlot }
    }
  }
  const each = /\beach\b|\bapiece\b/i.test(rest)
  const shape: SendShape = { kind: 'send', form: p.form, verb, recipients, legs, chains, each, route }

  if (recipients.length > 0) {
    // A how-to is a send only when it names how much ("can you send 5 USDC to 0x…").
    if (p.form === 'howto' && sized.length === 0) return null
    // "withdraw", "move", "drop" beside an address mean a send only with something to send.
    if (!SEND_CORE.includes(verb) && rawLegs.length === 0) return null
    return shape
  }

  // No address in the sentence. Only a plain command with one real amount of
  // a real token is claimed; the reply asks for the one missing thing.
  if (p.form !== 'command' || !SEND_CORE.includes(verb)) return null
  if (sized.length !== 1) return null
  const leg = sized[0]
  if (leg.amount.kind === 'vague' || leg.amount.kind === 'unreadable') return null
  if (leg.token === null ? leg.amount.kind !== 'usd' : !leg.strong) return null
  const target = work.match(/\bto\s+([^,.;!?]{1,40})/i)?.[1]?.trim()
  if (target !== undefined) {
    if (NOT_A_PERSON_RE.test(target)) return null
    const first = target.replace(/^(?:my|the|a|an)\s+/i, '').split(/\s+/)[0] ?? ''
    if (!first || strongToken(first, true) || canonicalChainWord(first) !== null) return null
  } else {
    // "send 5 USDC", "transfer 5 usdc on base": nothing but the amount.
    if (!/^(?:send|transfer)$/.test(verb) || /\bto\b/i.test(work)) return null
    if (rest.split(/\s+/).length > 8) return null
  }
  return shape
}

// ── Wrap / unwrap ────────────────────────────────────────────────────────────

const WRAP_IDIOM_RE = /\bwrap\s+(?:my|your|our|his|her|their)\s+(?:head|mind|arms?|brain)\b|\bwrap\s+(?:(?:it|this|that|things)\s+)?up\b|\bwrap\s+around\b|\bgift[\s-]?wrap\b/i
const WRAP_OTHER_ACTION_RE = /\b(?:swap|convert|buy|sell|stake|supply|borrow|lend|long|short|send|transfer|deposit|withdraw)\b/i
/** "swap 0.1 ETH to WETH": 1:1, no venue, no fee. A wrap wearing a swap verb. */
const SWAP_SPELLED_RE = /\b(?:swap|convert|turn|trade|exchange|change|flip|sell)\b[\s\S]{0,60}?(?<![\w$])\$?(w?eth|ether)\b\s+(?:(?:in)?to|for)\s+\$?(w?eth|ether)\b/i
/** "buy WETH with 0.1 ETH": the same pair, bought. Group 1 is what is bought. */
const BUY_SPELLED_RE = /\bbuy\b[\s\S]{0,40}?(?<![\w$])\$?(w?eth|ether)\b\s+(?:with|using|from)\s+[\s\S]{0,30}?(?<![\w$])\$?(w?eth|ether)\b/i
const SWAP_VERBS = 'swap|convert|turn|trade|exchange|change|flip|sell|buy'

function detectWrap(p: Prepared): WrapShape | null {
  if (p.form === 'question' || READ_LEAD_RE.test(p.text)) return null
  const { rest, recipients } = liftRecipients(p.text)
  if (recipients.length > 0) return null
  if (NEGATION_RE.test(rest) || SCHEDULED_RE.test(rest) || VENUE_RE.test(rest) || BRIDGE_RE.test(rest) || JOB_SPLIT_RE.test(rest)) return null
  const norm = normalizeWorth(normalizeArrows(rest))
  const verb = norm.match(/\b(un)?wrap\b/i)
  const bought = verb ? null : norm.match(BUY_SPELLED_RE)
  // [whole, from, to]: "sell WETH for ETH" reads left to right, "buy WETH with ETH" right to left.
  const swapSpelled = verb ? null : bought ? [bought[0], bought[2], bought[1]] : norm.match(SWAP_SPELLED_RE)
  if (!verb && !swapSpelled) return null
  if (!imperativeVerb(norm, verb ? '(?:un)?wrap' : SWAP_VERBS)) return null
  if (verb && (WRAP_IDIOM_RE.test(norm) || WRAP_OTHER_ACTION_RE.test(norm))) return null

  const { legs, work } = readLegs(norm, /[a-z]/.test(norm))
  const { chains, toChain } = readChains(work)
  if (toChain || chains.length >= 2) return null
  const tokens = [...new Set(legs.map((l) => l.token).filter((t): t is string => t !== null))]
  // Only the ETH pair is a core wrap; "wrap 1 stETH" and "swap ETH to USDC" are not.
  if (tokens.some((t) => t !== 'ETH' && t !== 'WETH')) return null
  const sized = legs.filter((l) => l.amount.kind !== 'none')
  if (tokens.length === 0 && sized.length === 0) return null
  if (p.form === 'howto' && !sized.some((l) => l.amount.kind !== 'vague' && l.amount.kind !== 'unreadable')) return null
  const amount: AmountSlot =
    sized.length === 1 ? sized[0].amount : sized.length === 0 ? { kind: 'none', raw: '' } : { kind: 'unreadable', raw: sized.map((l) => l.amount.raw).join(' and ') }

  if (swapSpelled) {
    const from = /^w/i.test(swapSpelled[1]) ? 'WETH' : 'ETH'
    const to = /^w/i.test(swapSpelled[2]) ? 'WETH' : 'ETH'
    if (from === to) return null
    return { kind: 'wrap', form: p.form, direction: from === 'ETH' ? 'wrap' : 'unwrap', amount, token: from, chains, spelledAsSwap: true }
  }
  // The object: the sized leg's token, else the first ETH-pair token named.
  const object = (sized[0]?.token ?? legs[0]?.token ?? null) as 'ETH' | 'WETH' | null
  return { kind: 'wrap', form: p.form, direction: verb![1] ? 'unwrap' : 'wrap', amount, token: object, chains, spelledAsSwap: false }
}

// ── Allowances ───────────────────────────────────────────────────────────────

const ALLOW_NOUN_RE = /\b(?:allowances?|approvals?|permissions?\s+to\s+(?:spend|move|use|pull)|token\s+permissions?)\b/i
const REVOKE_VERB_RE = /\b(?:revoke|unapprove|disapprove|deauthori[sz]e|rescind)\b/i
const CLEAR_VERB_RE = /\b(?:remove|cancel|clear|reset|delete|zero(?:\s+out)?|kill|end|undo)\b/i
const APPROVE_VERB_RE = /\b(?:approve|authori[sz]e)\b/i
const GRANT_VERB_RE = /\b(?:allow|permit|grant|let|give|increase|raise|set|change|update)\b/i
const SPEND_WORD_RE = /\b(?:spend|spending|spender)\b/i
/** Every verb that can open an allowance ask (the reads included). */
const ALLOWANCE_VERBS = String.raw`revoke|unapprove|disapprove|deauthori[sz]e|rescind|remove|cancel|clear|reset|delete|zero|kill|end|undo|approve|authori[sz]e|allow|permit|grant|let|give|increase|raise|set|change|update|check|show|see|view|read|get|list`
const SPENDER_NAME_RE = /\b(permit2|universal\s+router|uniswap|1inch|paraswap|sushi(?:swap)?|curve|cow\s?swap|0x\s+protocol|router)\b/i
/** Approvals and allowances that are not token allowances: governance, the
 *  plan and its answers, and Pantessa's OWN spend limit ("set my spending limit
 *  to $50 a day" is the account's policy, not an ERC-20 allowance). */
const ALLOWANCE_NOT_RE =
  /\b(?:proposals?|votes?|voting|snapshot|governance|dao|delegat\w+|guardian|agent|session|api\s+key|autopilot|dca|orders?|listings?|offers?|bids?|kyc|daily|weekly|monthly|answers?|plan|plus|subscription|quota|billing|transaction|tx|signature|request|pull\s+request|loan|budget|pocket\s+money|spend(?:ing)?\s+(?:limit|cap|policy)s?|spend\s+policy|limits?|kill\s+switch|account)\b/i

function detectAllowance(p: Prepared): AllowanceShape | null {
  // "send 5 USDC to 0x… and approve it" is not an allowance ask.
  if (/^(?:send|transfer|pay|tip|wire|forward|move)\b/i.test(p.text)) return null
  const { rest, recipients } = liftRecipients(p.text)
  // "remove permission for 0x… to move my USDC": the noun and its verb sit apart.
  const noun = ALLOW_NOUN_RE.test(rest) || (/\bpermissions?\b/i.test(rest) && /\b(?:spend|move|pull|use|transfer)\b/i.test(rest))
  const revokeVerb = REVOKE_VERB_RE.test(rest)
  const approveVerb = APPROVE_VERB_RE.test(rest)
  const grants = GRANT_VERB_RE.test(rest) && SPEND_WORD_RE.test(rest)
  if (!noun && !revokeVerb && !approveVerb && !grants) return null
  if (NEGATION_RE.test(rest) || SCHEDULED_RE.test(rest) || ALLOWANCE_NOT_RE.test(rest) || JOB_SPLIT_RE.test(rest)) return null
  if (OTHER_ACTION_RE.test(rest) || BRIDGE_RE.test(rest) || /\b(?:un)?wrap\b/i.test(rest)) return null

  const norm = normalizeWorth(normalizeArrows(rest))
  const { legs, work } = readLegs(norm, /[a-z]/.test(norm))
  const { chains } = readChains(work)
  const tokens = [...new Set(legs.map((l) => l.token).filter((t): t is string => t !== null))]
  const spender = recipients.find((r) => r.kind !== 'handle') ?? null
  const spenderName = rest.match(SPENDER_NAME_RE)?.[1]?.toLowerCase().replace(/\s+/g, ' ') ?? null
  const all = /\ball\b|\bevery(?:thing)?\b/i.test(rest)
  const named = tokens.length > 0 || spender !== null
  const shape = (op: AllowanceShape['op']): AllowanceShape => ({ kind: 'allowance', form: p.form, op, tokens, spender, spenderName, chains, all })

  // A question is an allowance READ, and only with both the token and the spender in it.
  if (p.form === 'question') return noun && tokens.length > 0 && spender !== null ? shape('read') : null
  if (p.form === 'howto' && !(tokens.length > 0 && spender !== null)) return null
  // An action is an imperative; "an unlimited approve is not a spend" is a remark.
  const acts = imperativeVerb(rest.replace(/\b(?:max|unlimited|infinite|fully|completely)\s+/gi, ''), ALLOWANCE_VERBS)
  if (!acts) return null
  if (revokeVerb && (noun || named)) return shape('revoke')
  if (CLEAR_VERB_RE.test(rest) && noun && (named || all || /\bmy\b/i.test(rest))) return shape('revoke')
  if (/^(?:check|show|see|view|read|get|list)\b/i.test(rest)) return noun && named ? shape('read') : null
  if (approveVerb && !/\bapprove\s+of\b/i.test(rest) && (spender !== null || tokens.length > 0 || SPEND_WORD_RE.test(rest) || noun || (spenderName !== null && rest.split(/\s+/).length <= 8))) return shape('approve')
  if (grants && named) return shape('approve')
  if (GRANT_VERB_RE.test(rest) && noun && named) return shape('approve')
  return null
}

// ── The detector ─────────────────────────────────────────────────────────────

const CORE_WORD_RE = new RegExp(
  String.raw`\b(?:${[...SEND_CORE, ...SEND_WITH_RECIPIENT].join('|')}|(?:un)?wrap|weth|revoke|unapprove|disapprove|deauthori[sz]e|rescind|approve|authori[sz]e|allowances?|approvals?|permissions?|spend(?:ing)?|spender)\b`,
  'i',
)

/**
 * The loose core-action shape of a sentence, with every slot it carries, or
 * null. Pure and cheap: one prefilter regex rejects almost every turn before
 * anything else runs.
 */
export function detectCoreShape(message: string): CoreShape | null {
  if (typeof message !== 'string') return null
  const hidden = message.search(HIDDEN_RE) !== -1
  const visible = hidden ? message.replace(HIDDEN_RE, '') : message
  if (!CORE_WORD_RE.test(visible)) return null
  const p = prepare(visible)
  if (!p || NFT_RE.test(p.text) || HYPOTHETICAL_RE.test(p.text)) return null
  try {
    // Allowance first: "give 0x… permission to move my USDC" carries two send verbs.
    const shape: CoreShape | null = detectAllowance(p) ?? detectWrap(p) ?? detectSend(p)
    return shape && hidden ? { ...shape, hidden: true } : shape
  } catch {
    return null
  }
}

/**
 * Is this sentence send-shaped: would a reading of it move value to someone
 * the sentence names? For the origin fences (lib/content-origin, the /i belt in
 * lib/intent-links): a sentence this is true for must be HELD on a link or an
 * embed until the visitor presses send, whatever verb or name form it uses.
 * Pure and client-safe, like the rest of this file.
 */
export function sendShaped(message: string): boolean {
  return detectCoreShape(message)?.kind === 'send'
}

/** Registry chain by id, as a slot (the chain picker's selection). */
export function chainSlotById(id: number | null | undefined): ChainSlot | null {
  const c = id ? APP_CHAINS.find((x) => x.id === id) : null
  return c ? { key: c.key, name: c.name, id: c.id } : null
}

/** The chains Pantessa builds on, as slots, in registry order. */
export const REGISTRY_CHAINS: readonly ChainSlot[] = APP_CHAINS.map((c) => ({ key: c.key, name: c.name, id: c.id }))
