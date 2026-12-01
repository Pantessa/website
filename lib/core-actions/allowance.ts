// lib/core-actions/allowance.ts — the allowance layer (squad chain-actions,
// lane "allowance").
//
// An ERC-20 allowance is something a wallet does with no app in between, so
// Pantessa answers it itself, the same way whatever is connected:
//
//   REVOKE  "revoke my USDC approval for 0x… on base", "revoke 0x…'s USDC
//           allowance", "remove|cancel|clear|reset …", "set … to 0".
//           Reads the live allowance first: already 0 → say so, build
//           nothing. Otherwise builds approve(spender, 0) on the token
//           contract, re-decoded by an independent guard (function, spender,
//           amount 0, target = the resolved token, value 0, exact length).
//           buildPath 'native-revoke'. A USDT-style token (approve() refuses
//           a non-zero → non-zero change) is fine: a revoke IS the reset to
//           zero it demands, so it is always valid. A frozen account may
//           still revoke: a revoke only narrows rights (the kill switch is a
//           warning here, never a block).
//   READ    "what is my USDC allowance for 0x… on base", "how much USDC can
//           0x… spend" → the live number, and a revoke chip when it is above
//           zero. buildPath 'native-allowance-read'.
//   DECLINE "approve 100 USDC for 0x…", "allow 0x… to spend my USDC",
//           "approve uniswap": a standalone approval to an address is the
//           drainer primitive. Claimed, answered in two sentences, nothing
//           built. buildPath 'native-allowance-decline'. Pantessa attaches
//           the exact approval a trade needs as a step of that trade.
//   LIST    "revoke all approvals", "list my approvals": an allowance lives
//           per token and per spender; no chain scan. One example sentence.
//           buildPath 'native-allowance-list'.
//
// Whole-sentence: a revoke or read is built only when every word of the
// sentence is accounted for; leftover words (a second chain, "then set it to
// unlimited") are a named problem. Two addresses with no token symbol ask
// which one is the token, unless the sentence is in the canonical
// "<0xTOKEN> allowance for <0xSPENDER>" shape.
//
// Claims need an anchor: a 0x address, a ticker the chain registry pins, or a
// spender named by app (uniswap, permit2, cow). Billing and plan sentences
// ("raise my allowance", "remove spending limit", "grant access") have none.
//
// Example sentences in replies are written in `backticks`, never in quotes:
// the route turns every QUOTED sentence the ladder builds into a live chip
// (lib/refusal-next-step), and an example must never become a chip with a
// token, spender or chain the user did not type.
//
// The grammar is pure (parseAllowanceAsk); the turn takes its chain reads
// through AllowanceDeps so scripts/core-actions-allowance-pins.ts drives
// every branch with no network and no database.

import { decodeFunctionData, encodeFunctionData, erc20Abi, formatUnits } from 'viem'
import { APP_CHAINS, chainByKey, chainById, publicClientFor, uniswapV4PinsFor } from '@/lib/chains'
import { canonicalChainWord, chainAlt, normalizeChainWords, prettyChainWord } from '@/lib/chain-lexicon'
import { resolveToken, tokenDecimals, tokenLabel } from '@/lib/cow'
import { COW_VAULT_RELAYER } from '@/lib/cow-guardrails'
import { approvalResetRequired } from '@/lib/erc20-approval'
import { ensureTokenList } from '@/lib/token-list'
import { buildReport, policyCheck, type GuardrailCheck, type GuardrailReport } from '@/lib/tx-guardrails'
import { getActiveGrant, spentTodayUsd, toPolicy } from '@/lib/grant-store'
import { rawAddressTokenRefusal } from '@/lib/content-origin'
import type { EvmTxRequest } from '@/lib/transaction-layer'
import type { CoreActionLayer, CoreTurnBody, CoreTurnCtx } from './types'

/** Spend-attribution host for a revoke (the kill-switch gate's ledger label).
 *  Host identifiers keep the old name on purpose (see CLAUDE.md IDENTITY). */
export const ALLOWANCE_POLICY_HOST = 'allowance.yeetful.com'

export const BUILD_PATHS = {
  revoke: 'native-revoke',
  read: 'native-allowance-read',
  decline: 'native-allowance-decline',
  list: 'native-allowance-list',
} as const

// ── Grammar ────────────────────────────────────────────────────────────────

const ADDR = String.raw`0x[0-9a-fA-F]{40}`
const ADDR_G = new RegExp(ADDR, 'g')
const ADDR_ONLY = new RegExp(`^${ADDR}$`)
const WORD = String.raw`([A-Za-z][A-Za-z0-9]{1,11})`
// Only ERC-20 allowance words. "spending limit", "spend cap" and bare
// "permissions" are billing / plan words (review S6) and never count.
const ALLOW = String.raw`(?:token\s+)?(?:approvals?|allowances?|spending\s+approvals?)`
const ALLOW_RE = new RegExp(String.raw`\b${ALLOW}\b`, 'i')

/** Spender names that map to contracts the registry pins. */
export type KnownApp = 'uniswap' | 'permit2' | 'cow'
const APP_ALT = String.raw`uniswap|permit\s?2|cow\s+protocol|cow`
const APP_RE = new RegExp(String.raw`\b(${APP_ALT})(?:'s)?\b`, 'i')
const appOf = (w: string): KnownApp => (/^uni/i.test(w) ? 'uniswap' : /^permit/i.test(w) ? 'permit2' : 'cow')
const APP_WORDS: Record<KnownApp, string> = { uniswap: 'uniswap', permit2: 'permit2', cow: 'cow' }
const APP_NAMES: Record<KnownApp, string> = { uniswap: 'Uniswap', permit2: 'Permit2', cow: 'CoW Protocol' }

const GOVERNANCE_RE = /\b(?:vote|voting|votes|proposal|proposals|motion|snapshot|governance|dao|ballot|quorum)\b/i
/** A sentence that also names a trade belongs to that trade's builder. */
const TRADE_RE = /\b(?:swap|swapping|trade|trading|buy|sell|bridge|bridging|supply|deposit|lend|stake|send|transfer|withdraw|borrow|repay|wrap|unwrap)\b/i
/** Advice and how-it-works questions stay with the planner. */
const ADVICE_RE = /^(?:should|why|when|how\s+do|how\s+does|how\s+can\s+i|what\s+is\s+an?\b|what\s+are\s+(?!my\b)|what\s+does|is\s+it|are\s+(?:token\s+)?(?:approvals|allowances)|do\s+i|does\s+a|explain|tell\s+me\s+about)\b/i

const STOP = new Set([
  'my', 'the', 'all', 'every', 'any', 'token', 'tokens', 'approval', 'approvals', 'allowance', 'allowances', 'spending', 'spend',
  'for', 'to', 'from', 'of', 'on', 'in', 'your', 'this', 'that', 'it', 'its', 'an', 'contract', 'spender', 'wallet', 'access',
  'permission', 'permissions', 'limit', 'cap', 'erc20', 'me', 'unlimited', 'infinite', 'max', 'out', 'zero', 'open', 'current',
  'uniswap', 'permit2', 'cow', 'some', 'remaining', 'left', 'daily', 'monthly', 'free', 'given', 'granted', 'can', 'much',
  'revoke', 'remove', 'cancel', 'clear', 'reset', 'delete', 'undo', 'set', 'change', 'lower', 'reduce', 'drop', 'put',
  'approve', 'allow', 'authorize', 'authorise', 'grant', 'give', 'increase', 'raise', 'bump', 'permit', 'unlock', 'enable',
  'what', 'whats', 'how', 'check', 'show', 'is', 'does', 'has', 'get', 'read', 'see', 'view', 'find', 'tell', 'look', 'up',
  'still', 'active', 'existing', 'outstanding', 'everything', 'old', 'previous', 'last',
])

/** Words a revoke or read may carry besides its token, spender, app and
 *  chain. Anything else is a leftover: a named problem, never a partial build. */
const FILLER = new Set([
  'my', 'the', 'a', 'an', 'for', 'to', 'from', 'of', 'on', 'in', 'by', 'at', 'given', 'granted', 'i', 'gave', 'have', 'has',
  'approval', 'approvals', 'allowance', 'allowances', 'token', 'tokens', 'spending', 'spend', 'can', 'could', 'how', 'much',
  'what', 'whats', 'what\'s', 'is', 'check', 'show', 'tell', 'me', 'read', 'see', 'view', 'get', 'find', 'look', 'up',
  'current', 'currently', 'still', 'approved', 'allowed', 'able', 'contract', 'spender', 'address', 'wallet', 'out', 'back',
  'revoke', 'remove', 'cancel', 'clear', 'reset', 'delete', 'undo', 'zero', 'set', 'change', 'lower', 'reduce', 'drop', 'put',
  'does', 'do', 'it', 'its', 'there', 'existing', 'active', 'open', 'left', 'remaining', 'that', 'this', 'which', 'protocol',
  'erc20', 'erc-20', 'please', 'now', 'and', 'its',
])
// "and" is only filler between words this layer already read ("my USDC and
// …" with a second token is caught by the one-token rule); a second chain
// after "and" is caught because the chain word itself is a leftover.
FILLER.delete('and')

/** Every symbol the registry pins on any chain (ETH included: it is answered
 *  by name, since native ETH has no allowance). */
const STATIC_SYMBOLS = new Set<string>(APP_CHAINS.flatMap((c) => Object.keys(c.tokens)).map((s) => s.toUpperCase()))

const REGISTRY_CHAIN_KEYS = APP_CHAINS.map((c) => c.key)
const CHAIN_CLAUSE_RE = new RegExp(
  String.raw`\s*\b(?:on|via|using|over|across)\s+(?:the\s+)?(${chainAlt()}|op)(?:\s+(?:network|chain|mainnet|one))?\b`,
  'gi',
)

export type AllowanceAsk =
  | {
      kind: 'revoke' | 'read'
      /** Symbol or 0x address exactly as typed; null when missing. */
      token: string | null
      /** 0x spender; null when missing (or named by app). */
      spender: string | null
      /** A spender named by app ("uniswap", "permit2", "cow"). */
      app: KnownApp | null
      chainId: number | null
      /** The chain came from the sentence (not the picker). */
      chainNamed: boolean
      /** A named problem decided by the grammar alone. */
      problem?: string
      /** Chips for that problem (every slot one the user typed). */
      chips?: { label: string; resume: string }[]
    }
  | { kind: 'decline'; token: string | null; spender: string | null }
  | { kind: 'list'; revokeAll: boolean }

function clean(message: string): string {
  let s = (message ?? '').replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim()
  s = s.replace(/[.!?]+\s*$/, '')
  s = s.replace(
    /^(?:(?:hey|hi|ok|okay|yo)[,\s]+)?(?:please\s+|pls\s+|plz\s+|kindly\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|i\s+(?:want|need|would\s+like|'d\s+like)\s+to\s+|help\s+me\s+|let's\s+|lets\s+)?(?:please\s+)?/i,
    '',
  )
  s = s.replace(/\s+(?:please|pls|plz|for\s+me|now|asap|thanks|thank\s+you)$/i, '')
  return normalizeChainWords(s)
}

/** Pull every chain clause out of the sentence. */
function takeChain(s: string): { rest: string; chainKeys: string[]; unknown: string[] } {
  const chainKeys: string[] = []
  const unknown: string[] = []
  const rest = s
    .replace(CHAIN_CLAUSE_RE, (_full, word: string) => {
      const canon = canonicalChainWord(word)
      if (canon && REGISTRY_CHAIN_KEYS.includes(canon)) {
        if (!chainKeys.includes(canon)) chainKeys.push(canon)
      } else if (canon) {
        if (!unknown.includes(canon)) unknown.push(canon)
      }
      return ' '
    })
    .replace(/\s+/g, ' ')
    .trim()
  return { rest, chainKeys, unknown }
}

const isTokenWord = (w: string | undefined): w is string => !!w && !STOP.has(w.toLowerCase()) && /^[A-Za-z][A-Za-z0-9]{1,11}$/.test(w)

const TOKEN_SHAPES = [
  new RegExp(String.raw`\b${WORD}\s+${ALLOW}`, 'gi'), // "USDC allowance"
  new RegExp(String.raw`\b${ALLOW}\s+(?:of|on|in|for)\s+(?:my\s+|the\s+)?${WORD}\b`, 'gi'), // "allowance on USDC"
  new RegExp(String.raw`${ADDR}(?:'s|s')\s+${WORD}\b`, 'gi'), // "0xS's USDC"
  new RegExp(String.raw`${ADDR}\s+(?:on|for|in|of|to\s+spend|spend|can\s+spend)\s+(?:my\s+|the\s+)?${WORD}\b`, 'gi'), // "0xS on USDC"
  new RegExp(String.raw`\bhow\s+much\s+(?:of\s+)?(?:my\s+)?${WORD}\s+(?:can|is|may)\b`, 'gi'), // "how much USDC can 0xS spend"
  new RegExp(String.raw`\bspend\s+(?:my\s+|the\s+)?${WORD}\b`, 'gi'), // "can 0xS spend my USDC"
  new RegExp(String.raw`^revoke\s+(?:my\s+|the\s+)?${WORD}\s+(?:for|from|to)\s+(?:${ADDR}|${APP_ALT})`, 'gi'), // "revoke USDC from 0xS"
]
/** The one shape where an ADDRESS is the token: "<0xT> allowance for <0xS>". */
const ADDR_TOKEN_RE = new RegExp(
  String.raw`(${ADDR})\s+(?:token\s+)?(?:approvals?|allowances?)\s+(?:for|to|from|given\s+to|granted\s+to)\s+(?:the\s+)?(?:spender\s+|contract\s+)?(${ADDR})`,
  'i',
)

/** The token slot named by a ticker, by shape, else a registry ticker anywhere. */
function namedTokenSlot(s: string): string | null {
  for (const re of TOKEN_SHAPES) {
    for (const m of s.matchAll(re)) if (isTokenWord(m[1])) return m[1]
  }
  const anywhere = s.split(/[\s,']+/).find((w) => STATIC_SYMBOLS.has(w.replace(/^\$/, '').toUpperCase()) && !STOP.has(w.toLowerCase()))
  return anywhere ? anywhere.replace(/^\$/, '') : null
}

function distinctAddrs(s: string): string[] {
  const seen = new Map<string, string>()
  for (const a of s.match(ADDR_G) ?? []) if (!seen.has(a.toLowerCase())) seen.set(a.toLowerCase(), a)
  return [...seen.values()]
}

/** Every distinct pinned symbol named in the sentence (for "one token at a time"). */
function staticSymbolsIn(s: string): string[] {
  const out = new Set<string>()
  for (const w of s.split(/[\s,']+/)) {
    const u = w.replace(/^\$/, '').toUpperCase()
    if (STATIC_SYMBOLS.has(u) && !STOP.has(w.toLowerCase())) out.add(u)
  }
  return [...out]
}

const REVOKE_START = /^(?:revoke|remove|cancel|clear|reset|zero\s+out|delete|undo)\b/i
const SET_ZERO_RE = /^(?:set|change|lower|reduce|drop|put)\b.*\b(?:to|at)\s+(?:0|zero)(?:\s+[A-Za-z]{2,12})?$/i
const APPROVE_START = /^(?:approve|allow|authori[sz]e|grant|give|increase|raise|bump|set|permit|unlock|enable|top\s+up)\b/i
const READ_START = /^(?:what|what's|whats|how|check|show|tell\s+me|is|does|has|can|get|read|see|view|look\s+up|find|my|current|remaining)\b/i
const LIST_RE = [
  /^(?:list|show|see|view|check|find|scan|get|display|fetch|pull\s+up|what\s+are|which\s+are)\s+(?:me\s+)?(?:all\s+)?(?:of\s+)?(?:my|the|our)?\s*(?:token\s+|open\s+|active\s+|current\s+|existing\s+|erc-?20\s+|outstanding\s+)*(?:approvals|allowances)\b/i,
  /^(?:what|which)\s+(?:tokens\s+)?(?:have|did)\s+i\s+approved?\b/i,
  /^(?:which|what)\s+(?:contracts|apps|addresses|spenders|dapps)\s+(?:can|are\s+allowed\s+to|have\s+access\s+to|have\s+approval\s+to)\s+(?:spend|move|use|access)\s+my\b/i,
  /^(?:who|what)\s+can\s+spend\s+my\s+(?:tokens|funds|money|crypto)\b/i,
]
const NON_ALLOWANCE_REVOKE_RE = /\b(?:agent|delegation|guardian|session|key|link|api|invite|subscription|order|vote|sign[-\s]?in)\b/i
const SPENDER_ALT = String.raw`(?:${ADDR}|uniswap|permit\s?2|cow)`
const SPEND_SHAPES = [
  new RegExp(String.raw`\bcan\s+${SPENDER_ALT}\s+(?:still\s+)?spend\b`, 'i'),
  new RegExp(String.raw`${SPENDER_ALT}\s+(?:can|is\s+allowed\s+to|is\s+able\s+to)\s+(?:still\s+)?spend\b`, 'i'),
  new RegExp(String.raw`\bis\s+${SPENDER_ALT}\s+(?:still\s+)?approved\b`, 'i'),
]

/**
 * Read an allowance ask. Pure and cheap. Null = not this layer's sentence.
 * `fallbackChainId` is the picker's chain; it is used only when the sentence
 * names none.
 */
export function parseAllowanceAsk(message: string, opts?: { fallbackChainId?: number | null }): AllowanceAsk | null {
  const raw = (message ?? '').trim()
  if (!raw || raw.length > 400) return null
  if (GOVERNANCE_RE.test(raw)) return null
  const s0 = clean(raw)
  const { rest: s, chainKeys, unknown } = takeChain(s0)
  const addrs = distinctAddrs(s)
  const hasAllowWord = ALLOW_RE.test(s)
  const appMatch = s.match(APP_RE)
  const app = appMatch ? appOf(appMatch[1]) : null
  // Review S6: a claim needs an anchor a wallet allowance has (a 0x address,
  // a registry ticker, a spender named by app). Billing and plan sentences
  // ("raise my allowance", "grant access") have none.
  const anchored = addrs.length > 0 || staticSymbolsIn(s).length > 0 || !!app

  // ── LIST ────────────────────────────────────────────────────────────────
  if (addrs.length === 0 && LIST_RE.some((re) => re.test(s))) return { kind: 'list', revokeAll: false }

  // ── REVOKE ─────────────────────────────────────────────────────────────
  const setZero = SET_ZERO_RE.test(s) && hasAllowWord
  const revokeVerb = REVOKE_START.exec(s)?.[0]?.toLowerCase() ?? null
  if (revokeVerb || setZero) {
    if (TRADE_RE.test(s)) return null
    if (!hasAllowWord) {
      if (revokeVerb !== 'revoke') return null
      if (NON_ALLOWANCE_REVOKE_RE.test(s)) return null
      if (addrs.length === 0 && !app) {
        // "revoke all" / "revoke everything" with no allowance word.
        if (/^revoke\s+(?:all|every(?:thing)?)$/i.test(s)) return { kind: 'list', revokeAll: true }
        return null
      }
    }
    const saysAll = /\b(?:all|every|everything)\b/i.test(s)
    if (!anchored) return saysAll && hasAllowWord ? { kind: 'list', revokeAll: true } : null
    const body = s.replace(/\s+(?:back\s+)?(?:to|at)\s+(?:0|zero)(?:\s+[A-Za-z]{2,12})?$/i, '')
    return slots('revoke', body, addrs, app, chainKeys, unknown, opts, saysAll)
  }

  // ── DECLINE (approve-shaped) ─────────────────────────────────────────────
  const approveVerb = APPROVE_START.exec(s)?.[0]?.toLowerCase() ?? null
  if (approveVerb) {
    if (TRADE_RE.test(s) || !anchored) return null
    const limitless = /\b(?:unlimited|infinite|max(?:imum)?)\b/i.test(s)
    const spendWord = /\bspend(?:ing)?\b/i.test(s)
    const accessWord = /\b(?:access|permission)\b/i.test(s)
    let shaped: boolean
    if (/^(?:approve|authori[sz]e|permit)$/.test(approveVerb)) {
      shaped = true // anchored above: a token, an address or a named spender
    } else if (/^(?:allow|enable|unlock)$/.test(approveVerb)) {
      shaped = (addrs.length > 0 || !!app) && (spendWord || hasAllowWord || accessWord || /\b(?:use|move|take)\s+my\b/i.test(s))
    } else if (/^(?:give|grant)$/.test(approveVerb)) {
      shaped = (addrs.length > 0 || !!app) && (hasAllowWord || spendWord || accessWord || limitless)
    } else {
      // increase / raise / bump / set / top up: only an allowance.
      shaped = hasAllowWord
    }
    if (!shaped) return null
    const token = namedTokenSlot(s)
    return { kind: 'decline', token, spender: addrs[0] ?? null }
  }

  // ── READ ─────────────────────────────────────────────────────────────────
  if (ADVICE_RE.test(s)) return null
  if (TRADE_RE.test(s) || !anchored) return null
  const spendShape = SPEND_SHAPES.some((re) => re.test(s))
  const mine = /\bmy\b/i.test(s)
  const readShaped =
    spendShape ||
    (hasAllowWord &&
      (READ_START.test(s) || /^[A-Za-z0-9]{2,12}\s+(?:allowance|approval)/i.test(s)) &&
      (addrs.length > 0 || (mine && (staticSymbolsIn(s).length > 0 || !!app))))
  if (!readShaped) return null
  return slots('read', s, addrs, app, chainKeys, unknown, opts, false)
}

/** Words of the sentence this layer did not read (review S5). */
function leftoverWords(s: string, token: string | null, addrs: string[]): string[] {
  let rest = s
  for (const a of addrs) rest = rest.split(a).join(' ')
  rest = rest.replace(new RegExp(String.raw`\b(?:${APP_ALT})(?:'s)?\b`, 'gi'), ' ')
  return rest
    .replace(/'s\b|s'(?=\s|$)/gi, ' ')
    .split(/[\s,;:()]+/)
    .map((w) => w.replace(/^\$/, '').toLowerCase())
    .filter((w) => w && !FILLER.has(w) && !(token && w === token.toLowerCase()))
}

function slots(
  kind: 'revoke' | 'read',
  s: string,
  addrs: string[],
  app: KnownApp | null,
  chainKeys: string[],
  unknown: string[],
  opts: { fallbackChainId?: number | null } | undefined,
  saysAll: boolean,
): AllowanceAsk {
  let token: string | null = namedTokenSlot(s)
  let spenders = addrs
  let addrPair: [string, string] | null = null
  if (!token && addrs.length === 2) {
    const m = s.match(ADDR_TOKEN_RE)
    if (m) {
      token = m[1]
      spenders = [m[2]]
    } else addrPair = [addrs[0], addrs[1]]
  }
  const named = chainKeys.length === 1 ? chainByKey(chainKeys[0]) : null
  const picked = !chainKeys.length && !unknown.length && opts?.fallbackChainId != null ? chainById(opts.fallbackChainId) : null
  const pickedOk = picked && APP_CHAINS.some((c) => c.id === picked.id) ? picked : null
  const chain = named ?? pickedOk
  const base = {
    kind,
    token,
    spender: !addrPair && spenders.length === 1 ? spenders[0] : null,
    app: spenders.length ? null : app,
    chainId: chain?.id ?? null,
    chainNamed: !!named,
  }

  if (saysAll && !(token && (spenders.length === 1 || app))) return { kind: 'list', revokeAll: kind === 'revoke' }
  if (unknown.length) {
    return { ...base, problem: `${prettyChainWord(unknown[0])} isn't a chain Pantessa builds on. Allowances work here on ${APP_CHAINS.map((c) => c.name).join(', ')}.` }
  }
  if (chainKeys.length > 1) {
    return { ...base, chainId: null, problem: `That names ${chainKeys.map(prettyChainWord).join(' and ')}. An allowance lives on one chain: ask for one at a time.` }
  }
  if (addrPair) {
    // Two addresses and no ticker: never guess which is the token.
    const chips = chain
      ? [
          { label: `${shortAddr(addrPair[0])} is the token`, resume: sentenceFor(kind)(addrPair[0], addrPair[1], chain.key) },
          { label: `${shortAddr(addrPair[1])} is the token`, resume: sentenceFor(kind)(addrPair[1], addrPair[0], chain.key) },
        ]
      : undefined
    return { ...base, problem: `That names two addresses and no token symbol. Which one is the token contract, and which is the spender?`, chips }
  }
  if (spenders.length > 1) {
    return { ...base, problem: 'That names more than one spender address. An allowance is per token and per spender: name one of each.' }
  }
  const symbols = staticSymbolsIn(s)
  if (symbols.length > 1) {
    return { ...base, problem: `That names ${symbols.join(' and ')}. An allowance is per token: ask for one at a time.` }
  }
  const left = leftoverWords(s, token, addrs)
  if (left.length) {
    const what = kind === 'revoke' ? 'a revoke' : 'an allowance read'
    return {
      ...base,
      problem: `I read ${what}, but not these words: ${left.slice(0, 6).join(' ')}. I build one allowance per message and nothing else, so ask for just that one.`,
    }
  }
  return base
}

// ── Pure builders and guards ───────────────────────────────────────────────

const ZERO = BigInt(0)
/** At or above 2^255 an allowance is "unlimited" in every wallet's words. */
const UNLIMITED_FLOOR = BigInt(2) ** BigInt(255)
const eqAddr = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase()
const shortAddr = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`

/** approve(spender, 0) on the token. Pure. */
export function buildRevokeTx(chainId: number, token: string, spender: string): EvmTxRequest {
  return {
    to: token,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender as `0x${string}`, ZERO] }),
    value: '0',
    chainId,
    action: 'revoke',
  }
}

/** The independent re-decode: accepts exactly approve(spender, 0) on the
 *  resolved token, on the asked chain, with no value and no trailing bytes.
 *  Returns refusal reasons (empty = ok). */
export function guardRevokeTx(
  tx: { to?: string | null; data?: string | null; value?: string | null; chainId?: number },
  exp: { chainId: number; token: string; spender: string },
): string[] {
  const reasons: string[] = []
  if (tx.chainId !== exp.chainId) reasons.push(`The revoke targets chain ${tx.chainId}, not ${exp.chainId}.`)
  if (!eqAddr(tx.to, exp.token)) reasons.push('The revoke does not target the token contract asked for.')
  try {
    if (BigInt(tx.value || '0') !== ZERO) reasons.push('The revoke must carry zero native value.')
  } catch {
    reasons.push('The revoke carries an unreadable native value.')
  }
  const data = tx.data ?? '0x'
  // selector (4 bytes) + two 32-byte words: nothing hidden after the args.
  if (data.length !== 2 + 8 + 128) reasons.push('The revoke calldata is not exactly approve(address, uint256).')
  try {
    const dec = decodeFunctionData({ abi: erc20Abi, data: data as `0x${string}` })
    if (dec.functionName !== 'approve') {
      reasons.push(`The revoke calls "${dec.functionName}", not approve.`)
    } else {
      const [spender, amount] = dec.args as [string, bigint]
      if (!eqAddr(spender, exp.spender)) reasons.push('The revoke names a different spender than the one asked for.')
      if (amount !== ZERO) reasons.push('The revoke sets a non-zero allowance.')
    }
  } catch {
    reasons.push('Could not decode the revoke calldata.')
  }
  return reasons
}

/** An allowance in words: "12.5 USDC", or "unlimited USDC". */
export function formatAllowance(atoms: bigint, decimals: number | null, label: string): string {
  if (atoms >= UNLIMITED_FLOOR) return `unlimited ${label}`
  if (decimals == null) return `${atoms.toString()} base units of ${label}`
  return `${formatUnits(atoms, decimals)} ${label}`
}

/** The contracts a named app spends through on a chain, from the registry. */
export function knownSpenders(app: KnownApp, chainId: number): { label: string; address: string }[] {
  const chain = chainById(chainId)
  if (!chain) return []
  const out: { label: string; address: string }[] = []
  const v4 = chain.uniswapV4 ?? uniswapV4PinsFor(chainId)
  if (app === 'uniswap') {
    if (chain.uniswap) out.push({ label: 'Uniswap SwapRouter02', address: chain.uniswap.swapRouter02 })
    if (v4) out.push({ label: 'Uniswap Universal Router', address: v4.universalRouter })
  }
  if ((app === 'uniswap' || app === 'permit2') && v4) out.push({ label: 'Permit2', address: v4.permit2 })
  if (app === 'cow' && chain.cow) out.push({ label: 'the CoW Protocol vault relayer', address: COW_VAULT_RELAYER })
  return out
}

/** A spender that pulls tokens through Permit2 (the Universal Router), so its
 *  own direct allowance is normally 0 and Permit2's is the one that matters. */
export function spendsViaPermit2(spender: string, chainId: number): boolean {
  const chain = chainById(chainId)
  const v4 = chain?.uniswapV4 ?? uniswapV4PinsFor(chainId)
  return !!v4 && eqAddr(v4.universalRouter, spender)
}

const chainNameOf = (chainId: number) => chainById(chainId)?.name ?? `chain ${chainId}`
const chainKeyOf = (chainId: number) => chainById(chainId)?.key ?? 'base'
const tokenWord = (token: string) => (/^0x/i.test(token) ? token : token.toUpperCase())

/** The chip sentences. Each one parses back to the same ask (pinned). */
export function revokeSentence(token: string, spender: string, chainWord: string): string {
  return `Revoke ${tokenWord(token)} allowance for ${spender} on ${chainWord}`
}
export function readSentence(token: string, spender: string, chainWord: string): string {
  return `What is my ${tokenWord(token)} allowance for ${spender} on ${chainWord}`
}
function sentenceFor(kind: 'revoke' | 'read') {
  return kind === 'revoke' ? revokeSentence : readSentence
}
const CHIP_CHAINS = ['base', 'ethereum', 'arbitrum', 'optimism'] as const

// ── The turn ───────────────────────────────────────────────────────────────

/** Why an allowance read failed. Only 'transient' says "ask again". */
export type ReadFail = { fail: 'transient' | 'not-contract' | 'no-function' }

export interface AllowanceDeps {
  /** allowance(owner, spender) on the token, or why the read failed. */
  readAllowance(chainId: number, token: string, owner: string, spender: string): Promise<bigint | ReadFail>
  /** decimals() when the registry does not know them; null when unreadable. */
  readDecimals(chainId: number, token: string): Promise<number | null>
  /** Warm the dynamic token list for a chain (AAPL, UNI, ...). */
  ensureTokens(chainId: number): Promise<void>
  /** The account's kill switch at the point of signing. */
  gate(from: string): Promise<ReturnType<typeof policyCheck>>
}

/** Classify a viem read error: a revert or empty return is the contract's
 *  answer (permanent); anything else is the transport (transient). Pure. */
export function classifyReadError(e: unknown): ReadFail['fail'] {
  const names: string[] = []
  let cur: unknown = e
  for (let i = 0; cur && i < 8; i++) {
    const c = cur as { name?: unknown; cause?: unknown }
    if (typeof c.name === 'string') names.push(c.name)
    cur = c.cause
  }
  const text = `${names.join(' ')} ${(e as Error)?.message ?? ''}`
  if (/ContractFunctionZeroDataError|returned no data|ContractFunctionRevertedError|execution reverted|AbiDecodingZeroDataError|AbiDecodingDataSizeTooSmallError/i.test(text)) return 'no-function'
  return 'transient'
}

export const liveAllowanceDeps: AllowanceDeps = {
  async readAllowance(chainId, token, owner, spender) {
    const client = publicClientFor(chainId)
    if (!client) return { fail: 'transient' }
    let code: string | undefined
    try {
      code = await client.getCode({ address: token as `0x${string}` })
    } catch {
      return { fail: 'transient' }
    }
    if (!code || code === '0x') return { fail: 'not-contract' }
    try {
      return (await client.readContract({
        address: token as `0x${string}`,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [owner as `0x${string}`, spender as `0x${string}`],
      })) as bigint
    } catch (e) {
      return { fail: classifyReadError(e) }
    }
  },
  async readDecimals(chainId, token) {
    const client = publicClientFor(chainId)
    if (!client) return null
    try {
      return Number(await client.readContract({ address: token as `0x${string}`, abi: erc20Abi, functionName: 'decimals' }))
    } catch {
      return null
    }
  },
  async ensureTokens(chainId) {
    await ensureTokenList(chainId).catch(() => {})
  },
  async gate(from) {
    const grant = await getActiveGrant(from.toLowerCase())
    const policy = grant ? toPolicy(grant) : null
    return policyCheck(0, policy, grant ? await spentTodayUsd(grant.id) : 0, ALLOWANCE_POLICY_HOST)
  },
}

const ICON = '🔒 '

function declineBody(ask: Extract<AllowanceAsk, { kind: 'decline' }>): CoreTurnBody {
  const tok = ask.token && ask.token.toUpperCase() !== 'ETH' ? ask.token.toUpperCase() : null
  return {
    reply:
      `${ICON}Pantessa doesn't build a standalone approval: an open allowance to an address is how most drained wallets start. ` +
      `When a trade needs one, the exact amount rides along as a step of that trade, so ask for the trade itself${tok ? ` (a swap or a deposit of your ${tok})` : ''}.`,
    buildPath: BUILD_PATHS.decline,
  }
}

function listBody(ask: Extract<AllowanceAsk, { kind: 'list' }>): CoreTurnBody {
  return {
    reply:
      `${ICON}${ask.revokeAll ? "I can't clear every allowance in one go" : "I don't scan for allowances"}: each one lives on a token's contract and is set per spender. ` +
      'Name the token and the spender and I\'ll read it live or clear it, for example `Revoke USDC allowance for 0x... on Base`.',
    buildPath: BUILD_PATHS.list,
  }
}

function problem(kind: 'revoke' | 'read', text: string, chips?: { label: string; resume: string }[], question?: string): CoreTurnBody {
  return {
    reply: `${ICON}${text}`,
    ...(chips?.length ? { clarify: { question: question ?? 'Which one?', options: chips } } : {}),
    buildPath: kind === 'revoke' ? BUILD_PATHS.revoke : BUILD_PATHS.read,
  }
}

/** The whole turn for one sentence. Exported so the pins drive it with fake deps. */
export async function runAllowanceTurn(ctx: CoreTurnCtx, deps: AllowanceDeps = liveAllowanceDeps): Promise<CoreTurnBody | null> {
  const ask = parseAllowanceAsk(ctx.message, { fallbackChainId: ctx.selectedChainId })
  if (!ask) return null
  if (ask.kind === 'decline') {
    ctx.trace({ type: 'status', label: 'allowance layer: approve-shaped ask, answered by name (no standalone approval is built)' })
    return declineBody(ask)
  }
  if (ask.kind === 'list') {
    ctx.trace({ type: 'status', label: 'allowance layer: list / revoke-all ask, answered by name (no chain scan)' })
    return listBody(ask)
  }
  const kind = ask.kind
  const say = sentenceFor(kind)
  if (ask.problem) return problem(kind, ask.problem, ask.chips, 'Which is the token?')

  // Native ETH has no allowance: only tokens do.
  if (ask.token && ask.token.toUpperCase() === 'ETH') {
    const spenderWord = ask.spender ?? (ask.app ? APP_WORDS[ask.app] : null)
    const chips = spenderWord && ask.chainId ? [{ label: 'WETH', resume: say('WETH', spenderWord, chainKeyOf(ask.chainId)) }] : undefined
    return problem(kind, 'ETH itself has no allowance: only tokens do. Wrapped ETH is WETH.', chips, 'Did you mean WETH?')
  }

  // A spender named by app: resolve through the registry pins.
  if (!ask.spender && ask.app) {
    const appWord = APP_WORDS[ask.app]
    if (!ask.token) {
      return problem(kind, `Which token? An allowance is per token: name it, for example \`${say('TOKEN', appWord, ask.chainId ? chainKeyOf(ask.chainId) : 'CHAIN')}\`.`)
    }
    if (!ask.chainId) {
      const chips = CHIP_CHAINS.map((c) => ({ label: prettyChainWord(c), resume: say(ask.token!, appWord, c) }))
      return problem(kind, `Which chain is the ${tokenWord(ask.token)} allowance on? An allowance lives on one chain.`, chips, 'Which chain?')
    }
    const known = knownSpenders(ask.app, ask.chainId)
    if (!known.length) return problem(kind, `I have no pinned ${APP_NAMES[ask.app]} contract on ${chainNameOf(ask.chainId)}. Name the spender by its 0x address.`)
    if (known.length > 1) {
      const chips = known.map((k) => ({ label: `${k.label} (${shortAddr(k.address)})`, resume: say(ask.token!, k.address, chainKeyOf(ask.chainId!)) }))
      return problem(kind, `${APP_NAMES[ask.app]} spends through more than one contract on ${chainNameOf(ask.chainId)}. Pick the one to ${kind === 'revoke' ? 'clear' : 'read'}.`, chips, 'Which contract?')
    }
    return settle({ kind, token: ask.token, spender: known[0].address, chainId: ask.chainId }, ctx, deps, known[0].label)
  }

  if (!ask.spender) {
    return problem(kind, 'Which spender? An allowance is per token and per spender: name the contract by its 0x address.')
  }
  if (!ask.token) {
    if (!ask.chainId) {
      return problem(kind, 'Which token, and on which chain? An allowance is per token and lives on one chain: name both.')
    }
    const chain = chainById(ask.chainId)
    const syms = ['USDC', 'USDT', 'USDG', 'WETH', 'DAI'].filter((sym) => chain?.tokens[sym]).slice(0, 3)
    const chips = syms.map((sym) => ({ label: sym, resume: say(sym, ask.spender!, chainKeyOf(ask.chainId!)) }))
    return problem(kind, 'Which token? An allowance is per token and per spender.', chips, 'Which token?')
  }
  if (!ask.chainId) {
    const tok = tokenWord(ask.token)
    const chains: string[] = tok === 'USDG' ? ['robinhood'] : [...CHIP_CHAINS]
    const chips = chains.map((c) => ({ label: prettyChainWord(c), resume: say(tok, ask.spender!, c) }))
    return problem(kind, `Which chain is the ${tok} allowance on? An allowance lives on one chain, so name it.`, chips, 'Which chain?')
  }
  return settle({ kind, token: ask.token, spender: ask.spender, chainId: ask.chainId }, ctx, deps, null)
}

/** Everything is named: read the live allowance, then answer or build. */
async function settle(
  ask: { kind: 'revoke' | 'read'; token: string; spender: string; chainId: number },
  ctx: CoreTurnCtx,
  deps: AllowanceDeps,
  spenderLabel: string | null,
): Promise<CoreTurnBody> {
  const { kind, token, spender, chainId } = ask
  const chain = chainById(chainId)
  if (!chain) return problem(kind, `Chain ${chainId} isn't one Pantessa builds on.`)
  if (/^0x0{40}$/.test(spender)) return problem(kind, 'That spender is the zero address. Name the contract that holds the allowance.')

  // A token written as a contract address, arriving from a link or an
  // embedded page: refuse by name (the same fence the swap layer uses).
  const rawTokenTyped = ADDR_ONLY.test(token)
  if (kind === 'revoke' && rawTokenTyped && rawAddressTokenRefusal({ sellToken: token }, ctx.contentOrigin)) {
    ctx.trace({ type: 'note', level: 'warn', label: `revoke REFUSED on ${ctx.contentOrigin} origin: token written as a contract address` })
    return {
      reply:
        `🚫 ${ctx.contentOrigin === 'link' ? 'This link' : 'This page'} names the token as a contract address (${shortAddr(token)}) instead of a name, so Pantessa won't build from it here. ` +
        'If you meant it, open pantessa.com/chat and type the ask yourself.',
      blocked: true,
      buildPath: BUILD_PATHS.revoke,
      originFence: 'raw-address-token',
    }
  }

  await deps.ensureTokens(chainId)
  const tokenAddr = resolveToken(token, chainId)
  if (!tokenAddr) {
    // Worded so lib/refusal-next-step does not read it as an unknown-token
    // wall (its fallback chips are buys, never the next step of a revoke).
    return problem(kind, `I can't find a token called ${token.toUpperCase()} on ${chain.name}. I only ${kind} allowances on tokens I can resolve to a contract: name it by its ticker or its 0x address.`)
  }
  const label = tokenLabel(token, chainId)
  // Review S4: a token the chain registry does not pin (a token-list match,
  // or an address the user typed) is always shown with its contract address,
  // and never called "pinned".
  const inRegistry = Object.values(chain.tokens).some((t) => eqAddr(t.address, tokenAddr))
  const tokenText = inRegistry ? label : `${label} (contract ${tokenAddr})`
  const contractWords = inRegistry
    ? `the pinned ${label} contract ${tokenAddr}`
    : `the ${label} contract ${tokenAddr} (${rawTokenTyped ? 'the address you typed' : 'matched from the token list, not the chain registry'})`
  const who = spenderLabel ? `${spenderLabel} (${shortAddr(spender)})` : shortAddr(spender)

  if (!ctx.walletAddress) {
    ctx.trace({ type: 'note', level: 'info', label: `allowance ${kind} but no wallet connected: asking to connect` })
    return {
      reply: `${ICON}Connect your wallet first: an allowance belongs to your wallet, and I read it live${kind === 'revoke' ? ' before you sign the revoke' : ''}.`,
      connectWallet: true,
      connectAsk: ctx.message,
      buildPath: kind === 'revoke' ? BUILD_PATHS.revoke : BUILD_PATHS.read,
    }
  }
  const owner = ctx.walletAddress

  ctx.trace({
    type: 'select',
    service: 'Native allowance layer',
    endpoint: `${kind} ${label} allowance for ${spender} on ${chain.name}`,
    priceUsd: 0,
    reason: 'native allowance layer: live allowance read; a revoke is approve(spender, 0) encoded locally and re-decoded by an independent guard',
  })
  const current = await deps.readAllowance(chainId, tokenAddr, owner, spender)
  if (typeof current !== 'bigint') {
    ctx.trace({ type: 'note', level: 'warn', label: `allowance read failed on ${chain.name}: ${current.fail}` })
    if (current.fail === 'not-contract') {
      return problem(kind, `${tokenText} has no contract code on ${chain.name}, so it holds no allowance there. Check the token and the chain.`)
    }
    if (current.fail === 'no-function') {
      return problem(kind, `${tokenText} on ${chain.name} does not answer allowance(), so it is not an ERC-20 token I can ${kind === 'revoke' ? 'revoke on' : 'read'}. Check the token address.`)
    }
    return problem(kind, `I couldn't read your ${label} allowance on ${chain.name}: the network didn't answer, so I won't ${kind === 'revoke' ? 'build a revoke I cannot check' : 'guess a number'}. Ask again in a moment.`)
  }
  const decimals = tokenDecimals(token, chainId) ?? (await deps.readDecimals(chainId, tokenAddr))
  const shown = formatAllowance(current, decimals, label)
  const viaPermit2 = spendsViaPermit2(spender, chainId)
  const v4 = chain.uniswapV4 ?? uniswapV4PinsFor(chainId)
  const permit2Line = viaPermit2 ? ' This router pulls tokens through Permit2, so the allowance that matters for it is the one you gave Permit2.' : ''
  const permit2Chip =
    viaPermit2 && v4 ? [{ label: `Check ${label} allowance for Permit2`, resume: readSentence(rawTokenTyped ? tokenAddr : label, 'permit2', chain.key) }] : []

  if (current === ZERO) {
    ctx.trace({ type: 'status', label: `${kind}: ${label} allowance for ${spender} on ${chain.name} is 0${kind === 'revoke' ? ', nothing built' : ''}` })
    const lead = `${ICON}You have no direct ${tokenText} allowance for ${who} on ${chain.name}: it reads 0 on-chain right now.`
    const tail = kind === 'revoke' ? ' Nothing to revoke here.' : ''
    return {
      reply: `${lead}${tail}${permit2Line}`,
      ...(permit2Chip.length ? { clarify: { question: 'Check Permit2?', options: permit2Chip } } : {}),
      buildPath: kind === 'revoke' ? BUILD_PATHS.revoke : BUILD_PATHS.read,
    }
  }

  if (kind === 'read') {
    ctx.trace({ type: 'status', label: `allowance read: ${shown} for ${spender} on ${chain.name}` })
    return {
      reply: `${ICON}Your ${tokenText} allowance for ${who} on ${chain.name} is ${shown}, read live on-chain. That contract can move up to that much of your ${label} without asking you again.${permit2Line}`,
      clarify: { question: 'Clear it?', options: [{ label: `Revoke ${label} allowance`, resume: revokeSentence(rawTokenTyped || !inRegistry ? tokenAddr : label, spender, chain.key) }] },
      buildPath: BUILD_PATHS.read,
    }
  }

  // ── revoke ──
  const tx = buildRevokeTx(chainId, tokenAddr, spender)
  const reasons = guardRevokeTx(tx, { chainId, token: tokenAddr, spender })
  const resetToken = approvalResetRequired(chainId, tokenAddr)
  const pinCheck: GuardrailCheck = {
    id: 'revoke-guard',
    level: 'block',
    ok: reasons.length === 0,
    note: reasons.length
      ? reasons.join(' ')
      : `Calldata decoded and verified: approve(${spender}, 0) on ${contractWords} on ${chain.name}, no value, nothing else.${
          resetToken ? ` ${label} needs its allowance set to 0 before any new approval; this is that reset, so it is always valid.` : ''
        }`,
  }
  const readCheck: GuardrailCheck = { id: 'allowance', level: 'block', ok: true, note: `Live allowance read: ${shown} for ${spender} on ${chain.name}.` }
  const spenderCheck: GuardrailCheck = {
    id: 'spender',
    level: 'warn',
    ok: true,
    note: `Sets your ${tokenText} allowance for ${spender}${spenderLabel ? ` (${spenderLabel})` : ''} to 0 on ${chain.name}. No tokens move; you pay only gas.`,
  }
  // Coordinator decision (round 2): a frozen or revoked account may still
  // revoke. A revoke only narrows what can spend the wallet's tokens, and a
  // frozen user must be able to cut off a drainer. The kill switch is a
  // WARNING on a revoke, never a block (and no policyBlock card).
  const { check: rawPolicy, violation } = await deps.gate(owner)
  const polCheck: GuardrailCheck = violation
    ? { id: 'policy', level: 'warn', ok: true, note: `Your account's kill switch is on (${violation}), but a revoke only narrows what can spend your tokens, so it is allowed.` }
    : rawPolicy.level === 'block'
      ? { ...rawPolicy, level: 'warn', ok: true }
      : rawPolicy
  const guardrails: GuardrailReport = buildReport(0, [readCheck, pinCheck, spenderCheck, polCheck])
  if (!guardrails.ok) {
    const why = guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note).join(' ')
    ctx.trace({ type: 'note', level: 'warn', label: `revoke REFUSED: ${why.slice(0, 200)}` })
    return { reply: `🚫 ${why || 'A safety check failed. Nothing was built.'}`, guardrails, blocked: true, buildPath: BUILD_PATHS.revoke }
  }
  ctx.trace({ type: 'status', label: `revoke guard passed: approve(${spender}, 0) on ${label}, awaiting signature` })
  return {
    reply: `${ICON}Revoke your ${tokenText} allowance for ${who} on ${chain.name}: ${shown} now, 0 once you sign.\nNo tokens move; the only cost is gas.${permit2Line}`,
    txRequest: tx,
    guardrails,
    buildPath: BUILD_PATHS.revoke,
  }
}

export const allowanceLayer: CoreActionLayer = {
  id: 'allowance',
  claims: (message, opts) => parseAllowanceAsk(message, { fallbackChainId: opts?.selectedChainId ?? null }) !== null,
  run: (ctx) => runAllowanceTurn(ctx),
}
