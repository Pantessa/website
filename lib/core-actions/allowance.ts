// lib/core-actions/allowance.ts — the allowance layer (squad chain-actions,
// lane "allowance").
//
// An ERC-20 allowance is something a wallet does with no app in between, so
// Pantessa answers it itself, the same way whatever is connected:
//
//   REVOKE  "revoke my USDC approval for 0x… on base", "revoke 0x…'s USDC
//           allowance", "remove|cancel|clear|reset …", "set … to 0".
//           Reads the live allowance first: already 0 → say so, build
//           nothing. Otherwise builds approve(spender, 0) on the pinned token
//           contract, re-decoded by an independent guard (function, spender,
//           amount 0, target = the resolved token, value 0, exact length).
//           buildPath 'native-revoke'. A USDT-style token (approve() refuses
//           a non-zero → non-zero change) is fine: a revoke IS the reset to
//           zero it demands, so it is always valid.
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
// Never claimed: governance approvals ("approve the proposal", "vote to
// approve"), billing ("what is my daily allowance"), questions about
// approving ("do I need to approve USDC before swapping"), and any sentence
// that also names a trade (the trade's own builder attaches its approval).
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
const TOK = String.raw`([A-Za-z][A-Za-z0-9]{1,11}|${ADDR})`
const ALLOW = String.raw`(?:token\s+)?(?:approvals?|allowances?|spend(?:ing)?\s+(?:limits?|caps?|approvals?|permissions?)|permissions?)`
const ALLOW_RE = new RegExp(String.raw`\b${ALLOW}\b`, 'i')

/** Spender names that map to contracts the registry pins. */
export type KnownApp = 'uniswap' | 'permit2' | 'cow'
const APP_ALT = String.raw`uniswap|permit\s?2|cow\s?swap|cow\s+protocol|cow`
const APP_RE = new RegExp(String.raw`\b(${APP_ALT})\b`, 'i')
const appOf = (w: string): KnownApp => (/^uni/i.test(w) ? 'uniswap' : /^permit/i.test(w) ? 'permit2' : 'cow')
const APP_WORDS: Record<KnownApp, string> = { uniswap: 'uniswap', permit2: 'permit2', cow: 'cow' }
const APP_NAMES: Record<KnownApp, string> = { uniswap: 'Uniswap', permit2: 'Permit2', cow: 'CoW Protocol' }
// Other app names: enough to recognise an approve-shaped ask ("approve aave"),
// never used to resolve a spender.
const OTHER_APP_RE = /\b(?:aave|morpho|1inch|opensea|seaport|curve|sushi(?:swap)?|paraswap|lifi|li\.fi|across|stargate|hyperliquid|pancake(?:swap)?|balancer|compound|router|dex|contract|spender|dapp)\b/i

const GOVERNANCE_RE = /\b(?:vote|voting|votes|proposal|proposals|motion|snapshot|governance|dao|ballot|quorum)\b/i
/** A sentence that also names a trade belongs to that trade's builder. */
const TRADE_RE = /\b(?:swap|swapping|trade|trading|buy|sell|bridge|bridging|supply|deposit|lend|stake|send|transfer|withdraw|borrow|repay|wrap|unwrap)\b/i
/** Advice and how-it-works questions stay with the planner. */
const ADVICE_RE = /^(?:should|why|when|how\s+do|how\s+does|how\s+can\s+i|what\s+is\s+an?\b|what\s+are\s+(?!my\b)|what\s+does|is\s+it|are\s+(?:token\s+)?(?:approvals|allowances)|do\s+i|does\s+a|explain|tell\s+me\s+about)\b/i

const STOP = new Set([
  'my', 'the', 'all', 'every', 'any', 'token', 'tokens', 'approval', 'approvals', 'allowance', 'allowances', 'spending', 'spend',
  'for', 'to', 'from', 'of', 'on', 'in', 'your', 'this', 'that', 'it', 'its', 'an', 'contract', 'spender', 'wallet', 'access',
  'permission', 'permissions', 'limit', 'cap', 'erc20', 'me', 'unlimited', 'infinite', 'max', 'out', 'zero', 'open', 'current',
  'uniswap', 'permit2', 'cow', 'cowswap', 'some', 'remaining', 'left', 'daily', 'monthly', 'free', 'given', 'granted', 'can', 'much',
  'revoke', 'remove', 'cancel', 'clear', 'reset', 'delete', 'undo', 'set', 'change', 'lower', 'reduce', 'drop', 'put',
  'approve', 'allow', 'authorize', 'authorise', 'grant', 'give', 'increase', 'raise', 'bump', 'permit', 'unlock', 'enable',
  'what', 'whats', 'how', 'check', 'show', 'is', 'does', 'has', 'get', 'read', 'see', 'view', 'find', 'tell', 'look', 'up',
  'still', 'active', 'existing', 'outstanding', 'every', 'everything', 'old', 'previous', 'last',
])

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
      return ''
    })
    .replace(/\s+/g, ' ')
    .trim()
  return { rest, chainKeys, unknown }
}

const isTokenWord = (w: string | undefined): w is string =>
  !!w && (ADDR_ONLY.test(w) || (!STOP.has(w.toLowerCase()) && /^[A-Za-z][A-Za-z0-9]{1,11}$/.test(w)))

const TOKEN_SHAPES = [
  new RegExp(String.raw`\b${TOK}\s+${ALLOW}`, 'gi'), // "USDC allowance", "0xT approval"
  new RegExp(String.raw`\b${ALLOW}\s+(?:of|on|in|for)\s+(?:my\s+|the\s+)?${TOK}\b`, 'gi'), // "allowance on USDC"
  new RegExp(String.raw`${ADDR}(?:'s|s')\s+${TOK}\b`, 'gi'), // "0xS's USDC"
  new RegExp(String.raw`${ADDR}\s+(?:on|for|in|of|to\s+spend|spend|can\s+spend)\s+(?:my\s+|the\s+)?${TOK}\b`, 'gi'), // "0xS on USDC"
  new RegExp(String.raw`\bhow\s+much\s+(?:of\s+)?(?:my\s+)?${TOK}\s+(?:can|is|may)\b`, 'gi'), // "how much USDC can 0xS spend"
  new RegExp(String.raw`\bspend\s+(?:my\s+|the\s+)?${TOK}\b`, 'gi'), // "can 0xS spend my USDC"
  new RegExp(String.raw`^revoke\s+(?:my\s+|the\s+)?${TOK}\s+(?:for|from|to)\s+(?:${ADDR}|${APP_ALT})`, 'gi'), // "revoke USDC from 0xS"
]

/** The token slot, by shape. Named symbols win over addresses: an address is
 *  the token only when the sentence holds two addresses. */
function tokenSlot(s: string, addrs: string[]): string | null {
  const named: string[] = []
  const asAddr: string[] = []
  for (const re of TOKEN_SHAPES) {
    for (const m of s.matchAll(re)) {
      const w = m[1]
      if (!isTokenWord(w)) continue
      if (/^0x/i.test(w)) asAddr.push(w)
      else named.push(w)
    }
  }
  if (named.length) return named[0]
  // Fallback: a pinned symbol anywhere in the sentence.
  const anywhere = s.split(/[\s,']+/).find((w) => STATIC_SYMBOLS.has(w.replace(/^\$/, '').toUpperCase()) && !STOP.has(w.toLowerCase()))
  if (anywhere) return anywhere.replace(/^\$/, '')
  if (addrs.length === 2 && asAddr.length) return asAddr[0]
  return null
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
const SPENDER_ALT = String.raw`(?:${ADDR}|uniswap|permit\s?2|cow(?:\s?swap)?)`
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
        if (/^revoke\s+(?:all|every(?:thing)?)\b/i.test(s)) return { kind: 'list', revokeAll: true }
        return null
      }
    }
    const body = s.replace(/\s+(?:back\s+)?(?:to|at)\s+(?:0|zero)(?:\s+[A-Za-z]{2,12})?$/i, '')
    return slots('revoke', body, addrs, app, chainKeys, unknown, opts, /\b(?:all|every|everything)\b/i.test(body))
  }

  // ── DECLINE (approve-shaped) ─────────────────────────────────────────────
  const approveVerb = APPROVE_START.exec(s)?.[0]?.toLowerCase() ?? null
  if (approveVerb) {
    if (TRADE_RE.test(s)) return null
    const limitless = /\b(?:unlimited|infinite|max(?:imum)?)\b/i.test(s)
    const spendWord = /\bspend(?:ing)?\b/i.test(s)
    const accessWord = /\b(?:access|permission)\b/i.test(s)
    const anyToken = staticSymbolsIn(s).length > 0
    const otherApp = OTHER_APP_RE.test(s)
    let shaped: boolean
    if (/^(?:approve|authori[sz]e|permit)$/.test(approveVerb)) {
      shaped = addrs.length > 0 || hasAllowWord || anyToken || !!app || otherApp || limitless || spendWord
    } else if (/^(?:allow|enable|unlock)$/.test(approveVerb)) {
      shaped = (addrs.length > 0 || !!app || otherApp) && (spendWord || hasAllowWord || accessWord || /\b(?:use|move|take)\s+my\b/i.test(s))
    } else if (/^(?:give|grant)$/.test(approveVerb)) {
      shaped = hasAllowWord || spendWord || accessWord
    } else {
      // increase / raise / bump / set / top up: only an allowance.
      shaped = hasAllowWord
    }
    if (!shaped) return null
    const token = tokenSlot(s, addrs)
    return { kind: 'decline', token, spender: addrs.find((a) => !token || a.toLowerCase() !== token.toLowerCase()) ?? null }
  }

  // ── READ ─────────────────────────────────────────────────────────────────
  if (ADVICE_RE.test(s)) return null
  if (TRADE_RE.test(s)) return null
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
  const token = tokenSlot(s, addrs)
  const spenders = addrs.filter((a) => !token || a.toLowerCase() !== token.toLowerCase())
  const named = chainKeys.length === 1 ? chainByKey(chainKeys[0]) : null
  const picked = !chainKeys.length && !unknown.length && opts?.fallbackChainId != null ? chainById(opts.fallbackChainId) : null
  const pickedOk = picked && APP_CHAINS.some((c) => c.id === picked.id) ? picked : null
  const chain = named ?? pickedOk
  const base = {
    kind,
    token,
    spender: spenders.length === 1 ? spenders[0] : null,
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
  if (spenders.length > 1) {
    return { ...base, problem: 'That names more than one spender address. An allowance is per token and per spender: name one of each.' }
  }
  const symbols = staticSymbolsIn(s)
  if (symbols.length > 1) {
    return { ...base, problem: `That names ${symbols.join(' and ')}. An allowance is per token: ask for one at a time.` }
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

const chainWordOf = (chainId: number) => chainById(chainId)?.key ?? 'base'
const chainNameOf = (chainId: number) => chainById(chainId)?.name ?? `chain ${chainId}`
const tokenWord = (token: string) => (/^0x/i.test(token) ? token : token.toUpperCase())

/** The chip sentences. Each one parses back to the same ask (pinned). */
export function revokeSentence(token: string, spender: string, chainWord: string): string {
  return `Revoke ${tokenWord(token)} allowance for ${spender} on ${chainWord}`
}
export function readSentence(token: string, spender: string, chainWord: string): string {
  return `What is my ${tokenWord(token)} allowance for ${spender} on ${chainWord}`
}
const sentenceFor = (kind: 'revoke' | 'read') => (kind === 'revoke' ? revokeSentence : readSentence)
const CHIP_CHAINS = ['base', 'ethereum', 'arbitrum', 'optimism'] as const

// ── The turn ───────────────────────────────────────────────────────────────

export interface AllowanceDeps {
  /** allowance(owner, spender) on the token; null when the read failed. */
  readAllowance(chainId: number, token: string, owner: string, spender: string): Promise<bigint | null>
  /** decimals() when the registry does not know them; null when unreadable. */
  readDecimals(chainId: number, token: string): Promise<number | null>
  /** Warm the dynamic token list for a chain (AAPL, UNI, ...). */
  ensureTokens(chainId: number): Promise<void>
  /** The account's kill switch at the point of signing. */
  gate(from: string): Promise<ReturnType<typeof policyCheck>>
}

export const liveAllowanceDeps: AllowanceDeps = {
  async readAllowance(chainId, token, owner, spender) {
    const client = publicClientFor(chainId)
    if (!client) return null
    try {
      return (await client.readContract({
        address: token as `0x${string}`,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [owner as `0x${string}`, spender as `0x${string}`],
      })) as bigint
    } catch {
      return null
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
const EXAMPLE_ADDR = '0x...'

function declineBody(ask: Extract<AllowanceAsk, { kind: 'decline' }>): CoreTurnBody {
  const tok = ask.token && !/^0x/i.test(ask.token) && ask.token.toUpperCase() !== 'ETH' ? ask.token.toUpperCase() : 'USDC'
  return {
    reply:
      `${ICON}Pantessa doesn't build a standalone approval: an open allowance to an address is how most drained wallets start. ` +
      `When a trade needs one, the exact amount rides along as a step of that trade, so ask for the trade itself ("Swap 5 ${tok} to ETH on Base").`,
    buildPath: BUILD_PATHS.decline,
  }
}

function listBody(ask: Extract<AllowanceAsk, { kind: 'list' }>): CoreTurnBody {
  return {
    reply:
      `${ICON}${ask.revokeAll ? "I can't clear every allowance in one go" : "I don't scan for allowances"}: each one lives on a token's contract and is set per spender. ` +
      `Name the token and the spender and I'll read it live or clear it, for example "Revoke USDC allowance for ${EXAMPLE_ADDR} on Base".`,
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
  if (ask.problem) return problem(kind, ask.problem)

  // Native ETH has no allowance: only tokens do.
  if (ask.token && ask.token.toUpperCase() === 'ETH') {
    const spenderWord = ask.spender ?? (ask.app ? APP_WORDS[ask.app] : null)
    const chips = spenderWord && ask.chainId ? [{ label: 'WETH', resume: say('WETH', spenderWord, chainWordOf(ask.chainId)) }] : undefined
    return problem(kind, 'ETH itself has no allowance: only tokens do. Wrapped ETH is WETH.', chips, 'Did you mean WETH?')
  }

  // A spender named by app: resolve through the registry pins.
  if (!ask.spender && ask.app) {
    const appWord = APP_WORDS[ask.app]
    if (!ask.token) {
      return problem(kind, `Which token? An allowance is per token, for example "${say('USDC', appWord, ask.chainId ? chainWordOf(ask.chainId) : 'base')}".`)
    }
    if (!ask.chainId) {
      const chips = CHIP_CHAINS.map((c) => ({ label: prettyChainWord(c), resume: say(ask.token!, appWord, c) }))
      return problem(kind, `Which chain is the ${tokenWord(ask.token)} allowance on? An allowance lives on one chain.`, chips, 'Which chain?')
    }
    const known = knownSpenders(ask.app, ask.chainId)
    if (!known.length) return problem(kind, `I have no pinned ${APP_NAMES[ask.app]} contract on ${chainNameOf(ask.chainId)}. Name the spender by its 0x address.`)
    if (known.length > 1) {
      const chips = known.map((k) => ({ label: `${k.label} (${shortAddr(k.address)})`, resume: say(ask.token!, k.address, chainWordOf(ask.chainId!)) }))
      return problem(kind, `${APP_NAMES[ask.app]} spends through more than one contract on ${chainNameOf(ask.chainId)}. Pick the one to ${kind === 'revoke' ? 'clear' : 'read'}.`, chips, 'Which contract?')
    }
    return settle({ kind, token: ask.token, spender: known[0].address, chainId: ask.chainId }, ctx, deps, known[0].label)
  }

  if (!ask.spender) {
    const tok = ask.token ? tokenWord(ask.token) : 'USDC'
    return problem(kind, `Which spender? An allowance is per token and per spender: name the contract's 0x address, for example "${say(tok, EXAMPLE_ADDR, ask.chainId ? chainWordOf(ask.chainId) : 'base')}".`)
  }
  if (!ask.token) {
    if (!ask.chainId) {
      return problem(kind, `Which token, and on which chain? An allowance is per token, for example "${say('USDC', ask.spender, 'base')}".`)
    }
    const chain = chainById(ask.chainId)
    const syms = ['USDC', 'USDT', 'USDG', 'WETH', 'DAI'].filter((sym) => chain?.tokens[sym]).slice(0, 3)
    const chips = syms.map((sym) => ({ label: sym, resume: say(sym, ask.spender!, chainWordOf(ask.chainId!)) }))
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
    return problem(kind, `I don't know the token "${token.toUpperCase()}" on ${chain.name}. I only ${kind} allowances on tokens I can resolve to a pinned contract.`)
  }
  const label = tokenLabel(token, chainId)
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
  if (current == null) {
    ctx.trace({ type: 'note', level: 'warn', label: `allowance read failed on ${chain.name}` })
    return problem(kind, `I couldn't read your ${label} allowance on ${chain.name} just now, so I won't ${kind === 'revoke' ? 'build a revoke I cannot check' : 'guess a number'}. Ask again in a moment.`)
  }
  const decimals = tokenDecimals(token, chainId) ?? (await deps.readDecimals(chainId, tokenAddr))
  const shown = formatAllowance(current, decimals, label)

  if (kind === 'read') {
    ctx.trace({ type: 'status', label: `allowance read: ${shown} for ${spender} on ${chain.name}` })
    if (current === ZERO) {
      return { reply: `${ICON}Your ${label} allowance for ${who} on ${chain.name} is 0, read on-chain just now. It can't spend your ${label}.`, buildPath: BUILD_PATHS.read }
    }
    return {
      reply: `${ICON}Your ${label} allowance for ${who} on ${chain.name} is ${shown}, read on-chain just now. That contract can move up to that much of your ${label} without asking you again.`,
      clarify: { question: 'Clear it?', options: [{ label: `Revoke ${label} allowance`, resume: revokeSentence(rawTokenTyped ? tokenAddr : label, spender, chain.key) }] },
      buildPath: BUILD_PATHS.read,
    }
  }

  // ── revoke ──
  if (current === ZERO) {
    ctx.trace({ type: 'status', label: `revoke: ${label} allowance for ${spender} on ${chain.name} is already 0, nothing built` })
    return { reply: `${ICON}Your ${label} allowance for ${who} on ${chain.name} is already 0, read on-chain just now. Nothing to revoke.`, buildPath: BUILD_PATHS.revoke }
  }
  const tx = buildRevokeTx(chainId, tokenAddr, spender)
  const reasons = guardRevokeTx(tx, { chainId, token: tokenAddr, spender })
  const resetToken = approvalResetRequired(chainId, tokenAddr)
  const pinCheck: GuardrailCheck = {
    id: 'revoke-guard',
    level: 'block',
    ok: reasons.length === 0,
    note: reasons.length
      ? reasons.join(' ')
      : `Calldata decoded and verified: approve(${spender}, 0) on the pinned ${label} contract ${tokenAddr} on ${chain.name}, no value, nothing else.${
          resetToken ? ` ${label} needs its allowance set to 0 before any new approval; this is that reset, so it is always valid.` : ''
        }`,
  }
  const readCheck: GuardrailCheck = { id: 'allowance', level: 'block', ok: true, note: `Live allowance read: ${shown} for ${spender} on ${chain.name}.` }
  const spenderCheck: GuardrailCheck = {
    id: 'spender',
    level: 'warn',
    ok: true,
    note: `Sets your ${label} allowance for ${spender}${spenderLabel ? ` (${spenderLabel})` : ''} to 0 on ${chain.name}. No tokens move; you pay only gas.`,
  }
  const { check: polCheck, violation } = await deps.gate(owner)
  const guardrails: GuardrailReport = buildReport(
    0,
    [readCheck, pinCheck, spenderCheck, polCheck],
    violation ? { violation, valueUsd: 0, host: ALLOWANCE_POLICY_HOST } : null,
  )
  if (!guardrails.ok) {
    const why = guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note).join(' ')
    ctx.trace({ type: 'note', level: 'warn', label: `revoke REFUSED: ${why.slice(0, 200)}` })
    return { reply: `🚫 ${why || 'A safety check failed. Nothing was built.'}`, guardrails, blocked: true, buildPath: BUILD_PATHS.revoke }
  }
  ctx.trace({ type: 'status', label: `revoke guard passed: approve(${spender}, 0) on ${label}, awaiting signature` })
  return {
    reply: `${ICON}Revoke your ${label} allowance for ${who} on ${chain.name}: ${shown} now, 0 once you sign.\nNo tokens move; the only cost is gas.`,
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
