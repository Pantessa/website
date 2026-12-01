// "What's in my wallet?" — a read about the ASKER's own wallet.
//
// With no wallet connected the planner had nothing to read: the wallet MCP's
// `owner` param needs $USER_ADDRESS, the call was skipped, and the house model
// promised "fetching your tokens now — one sec" over a diagnostics block
// (/live ask door, 2026-10-06). The honest answer is the sign-in door, with
// the ask held so it runs the moment an address lands.
//
// Also the GRAMMAR of the core chain reads (squad chain-actions, 2026-12-01):
// balance, holdings, gas, ENS and transaction status. lib/core-actions/reads
// answers what parseChainReadAsk reads with live RPC calls. The grammar lives
// here because lib/ask-apps (client bundle) needs the same answer to "is this
// a read Pantessa answers itself?" and must not import an RPC reader.
//
// Pure, so the harness pins it without a server.

import { APP_CHAINS, chainByKey, type AppChain } from '@/lib/chains'
import { canonicalChainWord, prettyChainWord } from '@/lib/chain-lexicon'
import { isMoneyAssetWord } from '@/lib/charts'

/** Every symbol the chain registry pins, plus each chain's gas token. */
const REGISTRY_SYMBOLS: ReadonlySet<string> = new Set(
  APP_CHAINS.flatMap((c) => [c.nativeSymbol, ...Object.keys(c.tokens)]).map((s) => s.toUpperCase()),
)

/** A word the TOKEN slot may read as a token: a registry symbol, or a known
 *  asset (lib/charts isMoneyAssetWord: listed coins, the static perp set and
 *  charted stocks, behind its English-word fence). Static on purpose, so
 *  the claim never depends on which token lists this process has warmed.
 *  "do i have plus", "my rewards balance" are not balance asks. */
export function isKnownTicker(word: string): boolean {
  const w = word.replace(/^\$/, '')
  return REGISTRY_SYMBOLS.has(w.toUpperCase()) || isMoneyAssetWord(w)
}

/** A question about the asker's own holdings/positions/balances. An ask that
 *  names someone else's address (0x…, name.eth) reads THAT wallet and needs
 *  no sign-in, so it never matches. */
export function asksAboutOwnWallet(message: string): boolean {
  const m = message.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim()
  if (!m || m.length > 200) return false
  if (/\b0x[0-9a-f]{6,}|\b[a-z0-9-]+\.eth\b/.test(m)) return false
  // "my wallet", "my portfolio", "my holdings", "my balance(s)", "my bags",
  // "my positions", "my tokens", "my nfts", "my account" (crypto sense).
  if (/\bmy (?:wallet|portfolio|holdings?|balances?|bags?|positions?|tokens?|nfts?|assets|funds|crypto|stocks?)\b/.test(m)) return true
  // "what do I hold / own / have", "how much do I have / hold", "what am I holding".
  if (/\bwhat (?:do|did) i (?:hold|own|have)\b|\bhow much (?:\w+ )?(?:do|did) i (?:hold|own|have)\b|\bwhat am i holding\b/.test(m)) return true
  // The wallet's own history: "did my last tx go through", "what did I buy last week".
  if (/\b(?:did|has|is) my (?:last |latest |recent )?(?:tx|txn|transaction|transfer|swap|send|trade)\b|\bmy (?:last|latest|recent) (?:tx|txs|txn|transactions?|transfers?|swaps?|trades?|activity)\b|\bwhat did i (?:buy|sell|swap|send|trade|receive)\b/.test(m)) return true
  return false
}

export const OWN_WALLET_SIGN_IN_REPLY =
  '👛 Sign in first — I read your holdings from your own wallet, and none is connected yet. Sign in below (wallet, Google or email) and I’ll answer right after.'

// ── The core chain reads ─────────────────────────────────────────────────────

/** Whose wallet a balance or holdings read is about: the asker's (needs a
 *  connected wallet) or an address/ENS name the sentence typed. */
export type ReadOwner = { kind: 'self' } | { kind: 'address'; address: `0x${string}` } | { kind: 'ens'; name: string }

/** The chain a sentence named: a registry chain, a chain we don't read
 *  (named back to the user, never silently swapped), or none. */
export type NamedChain = { kind: 'none' } | { kind: 'app'; chainId: number; name: string } | { kind: 'other'; name: string }

export type ChainReadAsk =
  | { kind: 'balance'; token: string; owner: ReadOwner; chain: NamedChain }
  | { kind: 'holdings'; owner: ReadOwner; chain: NamedChain }
  | { kind: 'gas'; chain: NamedChain }
  | { kind: 'ens-forward'; name: string }
  | { kind: 'ens-reverse'; address: `0x${string}` }
  | { kind: 'tx-status'; hash: `0x${string}`; chain: NamedChain }

const ADDR = String.raw`(0x[0-9a-f]{40})`
const ENS = String.raw`((?:[a-z0-9-]+\.)+eth)`
const OWNER = String.raw`(0x[0-9a-f]{40}|(?:[a-z0-9-]+\.)+eth)`
const HASH = String.raw`(0x[0-9a-f]{64})`
const TOKEN = String.raw`\$?([a-z][a-z0-9]{1,11})`
const LEAD = String.raw`(?:(?:what(?:'s| is| are)|whats|show(?: me)?|check|get|tell me|give me|read|see|view|list|display|fetch|look up|lookup)\s+)`
const TXW = String.raw`(?:(?:the|my|this|that)\s+)?(?:(?:tx|txn|transaction)(?:\s+hash)?\s+|hash\s+)?`
const HOLD_NOUN = String.raw`(?:wallet|portfolio|holdings?|balances|bags?|tokens|coins|assets|funds|crypto)`

/** Words a TOKEN slot must never read as a ticker ("how much money do I have"
 *  is a holdings read, "my wallet balance" is not a token called WALLET). */
const NOT_TOKEN = new Set([
  'my', 'the', 'a', 'an', 'your', 'our', 'all', 'total', 'wallet', 'account', 'money', 'cash', 'crypto', 'funds', 'fund',
  'stuff', 'it', 'that', 'this', 'much', 'many', 'token', 'tokens', 'coin', 'coins', 'asset', 'assets', 'gas', 'portfolio',
  'net', 'current', 'available', 'free', 'spendable', 'onchain', 'chain', 'bank', 'card', 'credit', 'trade', 'any',
  'do', 'did', 'i', 'have', 'left', 'is', 'of', 'in', 'on', 'for', 'and', 'or', 'nft', 'nfts', 'position', 'positions',
  'stock', 'stocks', 'share', 'shares', 'usd', 'dollar', 'dollars', 'fiat', 'eur', 'euro', 'euros', 'gbp', 'pound', 'pounds',
])

/** A sentence about a venue position, an NFT, a price, history or a money
 *  verb is never a plain wallet read: other layers and tools own it. */
const NOT_A_WALLET_READ =
  /\b(?:hyperliquid|aave|morpho|lido|compound|uniswap|cow|opensea|positions?|perps?|leverage|margin|nfts?|collections?|staked|staking|lp|liquidity|yield|apy|apr|earn(?:ing|ings)?|pnl|profit|loss|performance|history|trades?|bought|sold|last (?:week|month|year)|yesterday|price|prices|buy|sell|swap|send|transfer|bridge|deposit|withdraw|stake|supply|borrow|repay|lend|allowance|approval|approve|revoke)\b/

function clean(message: string): string {
  let s = message.toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim()
  s = s.replace(/[?.!]+$/g, '').trim()
  s = s.replace(/^(?:hey|hi|ok|okay|yo|pantessa)[,:]?\s+/, '')
  s = s.replace(/^(?:please|pls|plz)\s+/, '').replace(/\s+(?:please|pls|plz)$/, '')
  s = s.replace(/^(?:can|could|would|will) (?:you|u) (?:please )?/, '')
  s = s.replace(/^(?:i want to|i'd like to|let me|lemme) (?:know |see |check )?/, (m) => (/\b(?:know|see|check)\b/.test(m) ? 'show ' : ''))
  s = s.replace(/\s+(?:right now|now|today|currently|atm|at the moment)$/, '')
  s = s.replace(/,\s*/g, ' ')
  return s.trim()
}

/** "base", "base network", "eth mainnet", "op mainnet", "arbitrum one",
 *  "robinhood chain" → the registry chain, a chain we don't read, or null
 *  (the phrase is not a chain at all). */
export function chainOfPhrase(phrase: string): NamedChain | null {
  const p = phrase.trim().toLowerCase()
  if (!p || /^0x/.test(p) || p.includes('.')) return null
  const tries = [p, p.replace(/\s+(?:network|chain|mainnet|one|l2)$/, '')]
  for (const t of tries) {
    if (!t) continue
    if (/\s/.test(t) && t !== 'robinhood chain' && t !== 'eth mainnet') continue
    const word = t === 'eth' || t === 'eth mainnet' ? 'ethereum' : t === 'op' ? 'optimism' : canonicalChainWord(t)
    if (!word) continue
    const c: AppChain | null = chainByKey(word)
    return c ? { kind: 'app', chainId: c.id, name: c.name } : { kind: 'other', name: prettyChainWord(word) }
  }
  return null
}

/** Peel one chain clause off the end ("… on base", "… for the base network")
 *  or the front ("on arbitrum, …"). The rest is matched whole. */
function peelChain(s: string): { rest: string; chain: NamedChain } {
  const tail = s.match(/^(.*)\s+(?:on|for|over|in|via|using|across)\s+(?:the\s+)?([a-z]+(?:\s+[a-z0-9]+)?)$/)
  if (tail) {
    const chain = chainOfPhrase(tail[2])
    if (chain) return { rest: tail[1].trim(), chain }
  }
  const head = s.match(/^(?:on|over|in|via|using)\s+(?:the\s+)?([a-z]+(?:\s+(?:network|chain|mainnet|one))?)\s+(.*)$/)
  if (head) {
    const chain = chainOfPhrase(head[1])
    if (chain) return { rest: head[2].trim(), chain }
  }
  return { rest: s, chain: { kind: 'none' } }
}

function ownerOf(raw: string): ReadOwner {
  return /^0x[0-9a-f]{40}$/.test(raw) ? { kind: 'address', address: raw as `0x${string}` } : { kind: 'ens', name: raw }
}

const tokenOk = (t: string | undefined): t is string => !!t && !NOT_TOKEN.has(t)

/**
 * The read a sentence asks for, or null. Whole-sentence and anchored: a
 * sentence that only CONTAINS a balance word ("sell my entire ETH balance",
 * "did my last tx go through", "what did I buy last week") stays with the
 * layer or the planner that owns it.
 */
export function parseChainReadAsk(message: string): ChainReadAsk | null {
  const raw = clean(message)
  if (!raw || raw.length > 180) return null
  const { rest: s, chain } = peelChain(raw)
  const whole = (re: string) => s.match(new RegExp(`^${re}$`))
  let m: RegExpMatchArray | null

  // ── Transaction status (a 64-hex hash) ─────────────────────────────────
  if (/0x[0-9a-f]{64}/.test(s)) {
    if (/\b(?:vote|voting|proposal|snapshot)\b/.test(s)) return null
    m =
      whole(String.raw`${LEAD}?(?:the\s+)?status\s+(?:of|for)\s+${TXW}${HASH}`) ??
      whole(String.raw`${LEAD}?(?:the\s+)?(?:tx|txn|transaction)\s+status\s+(?:of\s+|for\s+)?${HASH}`) ??
      whole(String.raw`(?:did|has|is|was)\s+${TXW}${HASH}\s+(?:go through|gone through|went through|confirm|confirmed|succeed|succeeded|land|landed|fail|failed|work|worked|mine|mined|pending|done|finali[sz]ed|complete|completed|revert|reverted|settle|settled|clear|cleared)(?:\s+yet)?`) ??
      whole(String.raw`(?:check|track|trace|find|look up|lookup|look at)\s+${TXW}${HASH}`) ??
      whole(String.raw`what happened (?:to|with)\s+${TXW}${HASH}`) ??
      whole(String.raw`(?:tx|txn|transaction)\s+${HASH}(?:\s+status)?`) ??
      whole(String.raw`${HASH}\s+status`)
    return m ? { kind: 'tx-status', hash: m[1] as `0x${string}`, chain } : null
  }

  // ── ENS (read on Ethereum), forward and reverse ────────────────────────
  if (chain.kind === 'none') {
    m =
      whole(String.raw`${LEAD}?(?:the\s+)?(?:address|wallet address|wallet|addr)\s+(?:of|for|behind)\s+${ENS}`) ??
      whole(String.raw`what(?:'s| is)\s+${ENS}(?:'s)?\s+(?:address|wallet address|wallet)`) ??
      whole(String.raw`(?:what|which) address is\s+${ENS}`) ??
      whole(String.raw`(?:ens\s+)?(?:resolve|lookup|look up)\s+${ENS}`) ??
      whole(String.raw`${ENS}\s+(?:address|resolves to|resolve)`) ??
      whole(String.raw`(?:who|what)(?:'s| is)\s+${ENS}`)
    if (m) return { kind: 'ens-forward', name: m[1] }
    m =
      whole(String.raw`(?:who(?:'s| is| owns)|whose (?:address|wallet) is)\s+${ADDR}`) ??
      whole(String.raw`${LEAD}?(?:the\s+)?(?:ens|ens name|ens domain|name|primary name|primary ens(?: name)?|reverse record|basename)\s+(?:of|for)\s+${ADDR}`) ??
      whole(String.raw`(?:ens\s+)?(?:reverse resolve|reverse lookup|resolve|lookup|look up)\s+${ADDR}`) ??
      whole(String.raw`${ADDR}(?:'s)?\s+(?:ens|ens name|name|primary name)`)
    if (m) return { kind: 'ens-reverse', address: m[1] as `0x${string}` }
  }

  // ── Gas ────────────────────────────────────────────────────────────────
  if (/\bgas\b/.test(s)) {
    m = whole(
      String.raw`(?:(?:what(?:'s| is| are)|whats|show(?: me)?|check|get|tell me|give me|how much (?:is|are)|how high (?:is|are)|how expensive (?:is|are))\s+)?(?:the\s+)?(?:current\s+)?gas(?:\s+(?:price|prices|fee|fees|cost|costs))?(?:\s+(?:like|at))?`,
    )
    return m ? { kind: 'gas', chain } : null
  }

  if (NOT_A_WALLET_READ.test(s)) return null

  // ── Someone else's wallet (an address or ENS name the sentence typed) ──
  if (/0x[0-9a-f]{40}|\.eth\b/.test(s)) {
    m =
      whole(String.raw`${LEAD}?(?:the\s+)?${TOKEN}\s+balance\s+(?:of|for|in|at)\s+${OWNER}`) ??
      whole(String.raw`how much\s+${TOKEN}\s+(?:does|do)\s+${OWNER}\s+(?:have|hold|own)`) ??
      whole(String.raw`how much\s+${TOKEN}\s+(?:is in|is at|sits in)\s+${OWNER}(?:'s)?(?:\s+wallet)?`) ??
      whole(String.raw`${LEAD}?${OWNER}(?:'s|s)?\s+${TOKEN}\s+balance`)
    if (m) {
      // The groups come in sentence order: token then owner, or owner then token.
      const ownerFirst = /^0x|\.eth$/.test(m[1])
      const token = ownerFirst ? m[2] : m[1]
      const owner = ownerFirst ? m[1] : m[2]
      return tokenOk(token) && isKnownTicker(token) ? { kind: 'balance', token: token.toUpperCase(), owner: ownerOf(owner), chain } : null
    }
    m =
      whole(String.raw`(?:what(?:'s| is)|whats)\s+in\s+${OWNER}(?:'s)?(?:\s+wallet)?`) ??
      whole(String.raw`${LEAD}?(?:the\s+)?(?:holdings|portfolio|balances|tokens|wallet)\s+(?:of|for|in|at)\s+${OWNER}`) ??
      whole(String.raw`what (?:does|do)\s+${OWNER}\s+(?:hold|own|have)`) ??
      whole(String.raw`${LEAD}?${OWNER}(?:'s|s)?\s+(?:holdings|portfolio|balances|wallet|tokens)`)
    return m ? { kind: 'holdings', owner: ownerOf(m[1]), chain } : null
  }

  // ── The asker's own wallet ────────────────────────────────────────────
  const self = { kind: 'self' } as const
  m =
    whole(String.raw`${LEAD}?(?:my\s+|the\s+)?${TOKEN}\s+balances?`) ??
    whole(String.raw`${LEAD}?my\s+balance\s+(?:of|in)\s+${TOKEN}`) ??
    whole(String.raw`how much\s+${TOKEN}\s+(?:do|did) i\s+(?:have|hold|own|got)(?:\s+left)?(?:\s+in my wallet)?`) ??
    whole(String.raw`how much\s+${TOKEN}\s+(?:have i got|am i holding|is in my wallet|i have|i got|do i still have)`) ??
    whole(String.raw`(?:do i have|have i got)\s+(?:any\s+)?${TOKEN}`)
  if (m && tokenOk(m[1])) {
    // "my base balance": a chain in the token slot is that chain's holdings.
    // Robinhood is not read that way: "my robinhood balance" is as likely the
    // brokerage account, so it is left to the planner.
    // A registry symbol wins over a chain word ("my eth balance", "my op
    // balance"); any other chain word is that chain ("my arbitrum balance").
    const asChain = chain.kind === 'none' && !REGISTRY_SYMBOLS.has(m[1].toUpperCase()) ? chainOfPhrase(m[1]) : null
    if (!asChain && isKnownTicker(m[1])) return { kind: 'balance', token: m[1].toUpperCase(), owner: self, chain }
    if (asChain) return asChain.kind === 'app' && asChain.name !== 'Robinhood Chain' ? { kind: 'holdings', owner: self, chain: asChain } : null
    // Not a ticker we know ("do i have plus", "my rewards balance"): not ours.
    return null
  }
  m =
    whole(String.raw`(?:what(?:'s| is| are)|whats)\s+in\s+my\s+(?:wallet|account|portfolio)`) ??
    whole(String.raw`(?:show|list|check|see|view|display|get|open|pull up)(?: me)?\s+(?:all\s+)?(?:of\s+)?my\s+${HOLD_NOUN}`) ??
    whole(String.raw`(?:what(?:'s| is| are)|whats)\s+(?:all\s+)?my\s+(?:${HOLD_NOUN}|balance|total balance|wallet balance|total|net worth)`) ??
    whole(String.raw`my\s+(?:${HOLD_NOUN}|balance|wallet balance|total balance)`) ??
    whole(String.raw`(?:my\s+)?(?:wallet|total)\s+balance`) ??
    whole(String.raw`(?:what(?:'s| is)|whats|how much is)\s+my\s+(?:wallet|portfolio|account)\s+worth`) ??
    whole(String.raw`${LEAD}?(?:the\s+)?(?:total\s+)?value of my\s+(?:wallet|portfolio)`) ??
    whole(String.raw`what\s+(?:do|did) i\s+(?:hold|own|have)(?:\s+in my wallet)?`) ??
    whole(String.raw`what am i holding`) ??
    whole(String.raw`what\s+(?:tokens|coins|crypto|assets)\s+(?:do|did) i\s+(?:have|hold|own)`) ??
    whole(String.raw`how much\s+(?:money\s+|crypto\s+|cash\s+)?(?:do i have|have i got)(?:\s+in (?:my )?(?:wallet|total|crypto))?`)
  if (m) return { kind: 'holdings', owner: self, chain }
  return null
}

/** Does this read need the asker's own wallet? */
export function readNeedsOwnWallet(ask: ChainReadAsk): boolean {
  return (ask.kind === 'balance' || ask.kind === 'holdings') && ask.owner.kind === 'self'
}
