// ─────────────────────────────────────────────────────────────────────────
//  Wrap and unwrap: ETH <-> WETH, a core chain action (squad chain-actions).
//
//  "wrap 0.01 ETH on base", "unwrap 0.01 WETH", and every swap-shaped
//  spelling of the same pair ("swap 0.01 ETH for WETH", "convert my WETH to
//  ETH") build ONE call on the registry's wrappedNative contract: WETH9's
//  `deposit()` with value, or `withdraw(uint256)` with none. An ETH <-> WETH
//  pair is never a swap: it is 1:1, no fee, no slippage, no venue. Before
//  this layer the swap grammar sent it to Uniswap, which threw "sellToken and
//  buyToken must differ" behind a Try again chip that looped.
//
//  The grammar is strict and reads the WHOLE sentence: verb, amount, token,
//  optional target token, optional chain clause, nothing else. A sentence it
//  claims is always answered: a guarded build, a named problem with chips
//  whose resume this same grammar builds, or the connect door.
//
//  Chain: named in the sentence, else the picker, else Base (a wrap never
//  leaves the wallet, so the swap layer's default is safe). A chain whose gas
//  is a stable (Arc) has no ETH: a named refusal.
//
//  Money: the amount is the user's own (a token amount, a dollar figure sized
//  at build time from a depth-fenced live price and rounded DOWN, all/max, or
//  a fraction of the live balance). The build reads the live ETH and WETH
//  balances, keeps the per-chain gas reserve back on a wrap
//  (wrapGasReserveWei), re-reads the built call with an independent guard,
//  and passes the account's kill switch at TRANSFER_POLICY_HOST. Like the
//  Aave job's wrap step (lib/aave-exec buildWethWrapArtifact) it books no
//  money moved (valueUsd null): the value stays in the same wallet.
//
//  Nothing here reads the working set (lib/core-actions/types.ts).
// ─────────────────────────────────────────────────────────────────────────

import { erc20Abi, formatEther, parseUnits } from 'viem'
import { APP_CHAINS, chainById, chainByKey, gasIsStable, publicClientFor, DEFAULT_CHAIN_ID, type AppChain } from '@/lib/chains'
import { canonicalChainWord, normalizeArrows, normalizeChainWords, normalizeWorth, prettyChainWord } from '@/lib/chain-lexicon'
import { getActiveGrant, recordLedger, spentTodayUsd, toPolicy } from '@/lib/grant-store'
import type { GrantViolation } from '@/lib/spend-grant'
import { TRANSFER_POLICY_HOST } from '@/lib/transfer-exec'
import { buildReport, policyCheck, type GuardrailCheck, type GuardrailReport } from '@/lib/tx-guardrails'
import { usdPerToken } from '@/lib/usd-probe'
import { buildWethUnwrapTx, buildWethWrapTx, guardWethUnwrap, guardWethWrap, wrapGasReserveWei } from '@/lib/weth-wrap'
import type { CoreActionLayer, CoreTurnBody, CoreTurnCtx } from './types'

// ── The parse (pure) ────────────────────────────────────────────────────────

export type WrapOp = 'wrap' | 'unwrap'

export type WrapAmount =
  | { kind: 'exact'; human: string }
  | { kind: 'usd'; usd: number }
  | { kind: 'all' }
  /** A share of the live balance, in basis points (half = 5000). */
  | { kind: 'fraction'; bps: number }

export interface WrapAsk {
  op: WrapOp
  amount: WrapAmount
  chainId: number
  chainName: string
  /** True when the sentence named the chain (vs the picker or the default). */
  chainNamed: boolean
}

export interface WrapChip {
  label: string
  resume: string
}

export interface WrapProblem {
  op: WrapOp
  problem: string
  /** The chip row's question ("Which chain?", "How much?"). */
  question?: string
  chips?: WrapChip[]
}

export type WrapParse = WrapAsk | WrapProblem

/** Registry chains whose gas token is ETH: the only places a wrap exists. */
export function wrapChains(): AppChain[] {
  return APP_CHAINS.filter((c) => c.nativeSymbol === 'ETH')
}

const chainList = (): string => {
  const names = wrapChains().map((c) => c.name)
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('')
}

// A number as people type it: 0.5, .5, 5, 1,000, 1,000.50, 2.5k. A comma
// is a thousands separator ONLY in the strict form [1-9]\d{0,2}(,\d{3})+:
// any other comma ("0,005", "1,5", "0,500") is still read into the slot so
// the layer can answer it by name, but it never becomes a number (review M1:
// "0,005" used to read as 5).
const NUM = String.raw`(?:[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?|\d+(?:,\d+)+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?:\s?k\b)?`
const STRICT_THOUSANDS_RE = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/
// The amount slot. The dollar form first, then a percentage, then a bare
// number, then the words.
const AMT = String.raw`(?<amt>\$\s?${NUM}(?:\s+worth)?(?:\s+(?:of|in))?|${NUM}\s?%(?:\s+of)?|${NUM}|all(?:\s+of)?|max(?:imum)?|my\s+(?:entire|whole|full)|the\s+(?:entire|whole|full)|half(?:\s+of)?|a\s+quarter\s+of|one\s+quarter\s+of|a\s+third\s+of)`
const MY = String.raw`(?:\s*(?:of\s+)?(?:my|the)\s+)?`
const ETH_WORD = String.raw`(?:eth|ether)`
const WETH_WORD = String.raw`weth`
const BAL = String.raw`(?:\s+(?:balance|bal))?`
const INTO = String.raw`(?:in\s?to|to|as|for)`

// "wrap 0.01 ETH [into|to|as WETH]" / "wrap all my ETH" / "wrap $5 of ETH"
const WRAP_RE = new RegExp(String.raw`^wrap\s+(?:up\s+)?${AMT}${MY}\s*(?<tok>${ETH_WORD}|${WETH_WORD})${BAL}(?:\s+${INTO}\s+(?:${WETH_WORD}|wrapped\s+(?:eth|ether)))?$`, 'i')
// "unwrap 0.01 WETH [to|into|back to ETH]"
const UNWRAP_RE = new RegExp(String.raw`^unwrap\s+${AMT}${MY}\s*(?<tok>${WETH_WORD}|${ETH_WORD})${BAL}(?:\s+(?:back\s+)?${INTO}\s+(?:native\s+)?${ETH_WORD})?$`, 'i')
// "swap|convert|turn|trade|exchange|change 0.01 ETH to|for|into WETH" and the reverse.
const SWAP_VERB = String.raw`(?:swap|convert|turn|trade|exchange|change|switch)`
const SWAP_RE = new RegExp(String.raw`^${SWAP_VERB}\s+${AMT}${MY}\s*(?<a>${WETH_WORD}|${ETH_WORD})${BAL}\s+(?:back\s+)?(?:in\s?to|to|for)\s+(?<b>${WETH_WORD}|${ETH_WORD})$`, 'i')
// No amount: "wrap ETH", "wrap my ETH", "unwrap WETH", "swap ETH for WETH".
const BARE_WRAP_RE = new RegExp(String.raw`^wrap\s+(?:(?:some|my)\s+)?${ETH_WORD}(?:\s+${INTO}\s+${WETH_WORD})?$`, 'i')
const BARE_UNWRAP_RE = new RegExp(String.raw`^unwrap\s+(?:(?:some|my)\s+)?${WETH_WORD}(?:\s+(?:back\s+)?${INTO}\s+${ETH_WORD})?$`, 'i')
const BARE_SWAP_RE = new RegExp(String.raw`^${SWAP_VERB}\s+(?:(?:some|my)\s+)?(?<a>${WETH_WORD}|${ETH_WORD})\s+(?:back\s+)?(?:in\s?to|to|for)\s+(?<b>${WETH_WORD}|${ETH_WORD})$`, 'i')

// A venue clause adds nothing to a wrap: the contract IS the venue.
const VENUE_CLAUSE_RE = /\s+(?:on|via|using|through|with)\s+(?:uniswap|cow\s?swap|cow|1inch|paraswap|odos|matcha)\b/gi
// The chain clause, anywhere in the sentence. Two-word names first.
const CHAIN_CLAUSE_RE =
  /\s+(?:on|via|using|over)\s+(?:the\s+)?(eth(?:ereum)?\s+mainnet|arbitrum\s+one|op\s+mainnet|robinhood\s+chain|[a-z][a-z0-9]*)(?:\s+(?:network|chain|mainnet|l2))?(?=\s|$)/gi

const LEAD_RE = /^(?:(?:please|pls|plz|ok|okay|now|so|hey)\s*,?\s+|(?:can|could|would)\s+you\s+(?:please\s+)?|i\s+(?:want|wanna|need)\s+(?:to\s+)?|i'?d\s+like\s+to\s+|let'?s\s+|go\s+ahead\s+and\s+|help\s+me\s+)/i
const TAIL_RE = /\s+(?:please|pls|plz|for\s+me|now|thanks|thank\s+you|thx)$/i

function canonicalChainOf(phrase: string): string | null {
  const p = phrase.toLowerCase().replace(/\s+/g, ' ').trim()
  if (/^(?:eth(?:ereum)?\s+mainnet|mainnet|eth|l1)$/.test(p)) return 'ethereum'
  if (p === 'arbitrum one') return 'arbitrum'
  if (p === 'op mainnet' || p === 'op') return 'optimism'
  if (p === 'robinhood chain') return 'robinhood'
  return canonicalChainWord(p)
}

/** Normalize a typed number ("1,000.50", ".5", "2.5k") to a plain decimal
 *  string, or null when it isn't one. */
export function normalizeNumber(raw: string): string | null {
  let s = raw.replace(/\s+/g, '').toLowerCase()
  let k = false
  if (s.endsWith('k')) {
    k = true
    s = s.slice(0, -1)
  }
  if (s.includes(',')) {
    if (!STRICT_THOUSANDS_RE.test(s)) return null
    s = s.replace(/,/g, '')
  }
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return null
  if (s.startsWith('.')) s = `0${s}`
  if (k) {
    const [i, f = ''] = s.split('.')
    const frac = f.padEnd(3, '0')
    s = `${i}${frac.slice(0, 3)}${frac.length > 3 ? `.${frac.slice(3)}` : ''}`
  }
  s = s.replace(/^0+(?=\d)/, '')
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '')
  return s
}

/** The named problem for a comma that is not a strict thousands group. */
function commaProblem(typed: string): { problem: string } {
  return {
    problem:
      `I can't tell what ${typed} means: a comma there could be a decimal point or a thousands separator. ` +
      'Write decimals with a dot (0.005) and use commas only between groups of three digits (1,000). Nothing was built.',
  }
}

function amountOf(raw: string): WrapAmount | { problem: string } {
  const a = raw.trim().toLowerCase().replace(/\s+/g, ' ')
  const digits = a.replace(/^\$\s?/, '').replace(/\s?%.*$/, '').replace(/\s+(?:worth|of|in)\b.*$/, '').trim()
  if (digits.includes(',') && normalizeNumber(digits) === null) return commaProblem(digits)
  if (a.startsWith('$')) {
    const n = normalizeNumber(digits)
    if (!n || !(Number(n) > 0)) return { problem: 'That dollar amount is zero. Say how many dollars of ETH to move.' }
    return { kind: 'usd', usd: Number(n) }
  }
  const pct = a.match(/^(.+?)\s?%/)
  if (pct) {
    const n = normalizeNumber(pct[1])
    const v = n === null ? NaN : Number(n)
    if (!(v > 0) || v > 100) return { problem: 'A share of the balance has to be above 0% and at most 100%.' }
    return v === 100 ? { kind: 'all' } : { kind: 'fraction', bps: Math.round(v * 100) }
  }
  if (/^(?:all|max|maximum|my |the )/.test(a)) return { kind: 'all' }
  if (a.startsWith('half')) return { kind: 'fraction', bps: 5000 }
  if (/quarter/.test(a)) return { kind: 'fraction', bps: 2500 }
  if (/third/.test(a)) return { kind: 'fraction', bps: 3333 }
  const n = normalizeNumber(a)
  if (!n) return { problem: `I couldn't read ${raw.trim()} as an amount. Write it as a plain number, for example 0.01.` }
  if (!(Number(n) > 0)) return { problem: 'That amount is zero. Say how much ETH to move.' }
  const dec = n.split('.')[1] ?? ''
  if (dec.length > 18) return { problem: `${n} has more decimal places than ETH supports (18).` }
  return { kind: 'exact', human: n }
}

function trimPct(bps: number): string {
  return String(Number((bps / 100).toFixed(2)))
}

function fmtUsd(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

/** The amount as a sentence would say it again (chips, summaries). */
export function amountWords(a: WrapAmount, token: 'ETH' | 'WETH'): string {
  switch (a.kind) {
    case 'exact':
      return `${a.human} ${token}`
    case 'usd':
      return `$${fmtUsd(a.usd)} of ${token}`
    case 'all':
      return `all my ${token}`
    case 'fraction':
      return a.bps === 5000 ? `half my ${token}` : `${trimPct(a.bps)}% of my ${token}`
  }
}

/** "Wrap 0.01 ETH on Base" / "Unwrap all my WETH on Arbitrum": the canonical
 *  sentence chips resume with. Every one round-trips parseWrapAsk. */
export function wrapSentence(op: WrapOp, amount: WrapAmount, chainName: string): string {
  const verb = op === 'wrap' ? 'Wrap' : 'Unwrap'
  return `${verb} ${amountWords(amount, op === 'wrap' ? 'ETH' : 'WETH')} on ${chainName}`
}

/** A chip whose label IS the sentence it sends (review S7: chip = contract). */
function sentenceChip(op: WrapOp, amount: WrapAmount, chainName: string): WrapChip {
  const s = wrapSentence(op, amount, chainName)
  return { label: s, resume: s }
}

/** One chip per ETH chain, carrying ONLY the amount the user typed. With no
 *  typed amount there are no chain chips: the reply asks for the amount
 *  first (a chain chip must never add an amount nobody typed). */
function chainChips(op: WrapOp, amount: WrapAmount | null, exclude?: number): WrapChip[] {
  if (!amount) return []
  return wrapChains()
    .filter((c) => c.id !== exclude)
    .map((c) => sentenceChip(op, amount, c.name))
}

/** The "how much?" chips on a chain the user typed or picked: the answer
 *  to the question asked, each labelled with the whole sentence. */
function amountChips(op: WrapOp, chainName: string): WrapChip[] {
  return [sentenceChip(op, { kind: 'all' }, chainName), sentenceChip(op, { kind: 'fraction', bps: 5000 }, chainName)]
}

/** "Wrapping works on …", plus the amount question when none was typed. */
function chainProblem(op: WrapOp, lead: string, amount: WrapAmount | null): string {
  const tok = op === 'wrap' ? 'ETH' : 'WETH'
  const ask = amount ? '' : ` Say how much ${tok} to ${op} and on which of those chains.`
  return `${lead} Wrapping works on ${chainList()}.${ask}`
}

const tokOf = (w: string): 'ETH' | 'WETH' => (/^weth$/i.test(w) ? 'WETH' : 'ETH')

/**
 * Read a sentence as a wrap or unwrap. Null = not this layer's (the sentence
 * is something else, or a cross-chain ask the bridge layers own). A
 * `{problem}` result is still a claim: the layer answers it by name.
 */
export function parseWrapAsk(message: string, opts: { selectedChainId?: number | null } = {}): WrapParse | null {
  if (typeof message !== 'string' || message.length > 200) return null
  // Fast reject: the sentence must name WETH, or say wrap/unwrap.
  if (!/\b(?:un)?wrap\b|\bweth\b/i.test(message)) return null
  let s = normalizeArrows(normalizeWorth(message)).replace(/\s+/g, ' ').trim()
  s = s.replace(/[.!?]+$/, '').trim()
  for (let i = 0; i < 2; i++) s = s.replace(LEAD_RE, '').trim()
  for (let i = 0; i < 2; i++) s = s.replace(TAIL_RE, '').trim()
  s = normalizeChainWords(s)

  // The chain clause(s), lifted out wherever they sit.
  const chainWords: string[] = []
  s = s.replace(VENUE_CLAUSE_RE, '')
  s = s
    .replace(CHAIN_CLAUSE_RE, (_full, phrase: string) => {
      chainWords.push(phrase)
      return ''
    })
    .replace(/\s+/g, ' ')
    .trim()

  let op: WrapOp | null = null
  let amountRaw: string | null = null
  let fromTok: 'ETH' | 'WETH' | null = null
  let m: RegExpMatchArray | null
  if ((m = s.match(WRAP_RE))) {
    op = 'wrap'
    amountRaw = m.groups!.amt
    fromTok = tokOf(m.groups!.tok)
  } else if ((m = s.match(UNWRAP_RE))) {
    op = 'unwrap'
    amountRaw = m.groups!.amt
    fromTok = tokOf(m.groups!.tok)
  } else if ((m = s.match(SWAP_RE))) {
    const a = tokOf(m.groups!.a)
    if (a === tokOf(m.groups!.b)) return null // "swap ETH to ETH" is not a wrap
    op = a === 'ETH' ? 'wrap' : 'unwrap'
    fromTok = a
    amountRaw = m.groups!.amt
  } else if (BARE_WRAP_RE.test(s)) {
    op = 'wrap'
  } else if (BARE_UNWRAP_RE.test(s)) {
    op = 'unwrap'
  } else if ((m = s.match(BARE_SWAP_RE))) {
    const a = tokOf(m.groups!.a)
    if (a === tokOf(m.groups!.b)) return null
    op = a === 'ETH' ? 'wrap' : 'unwrap'
  }
  if (!op) return null
  const bare = amountRaw === null
  // A typed amount that doesn't read (a decimal comma, zero, >100%) is named
  // first, with no chips: any chip would carry an amount nobody typed.
  let askedAmount: WrapAmount | null = null
  if (!bare) {
    const parsed = amountOf(amountRaw ?? '')
    if ('problem' in parsed) return { op, problem: parsed.problem }
    askedAmount = parsed
  }

  // Chain: named, else the picker, else Base.
  const canon = [...new Set(chainWords.map((w) => canonicalChainOf(w) ?? `?${w}`))]
  if (canon.length > 1) return null // two chains = a cross-chain move; the bridge layers own it
  let chain: AppChain | null = null
  let named = false
  if (canon.length === 1) {
    named = true
    const word = canon[0]
    if (word.startsWith('?')) {
      return { op, problem: chainProblem(op, `I don't know “${word.slice(1)}” as a chain.`, askedAmount), question: 'Which chain?', chips: chainChips(op, askedAmount) }
    }
    chain = chainByKey(word)
    if (!chain) {
      return { op, problem: chainProblem(op, `Pantessa doesn't ${op} on ${prettyChainWord(word)}.`, askedAmount), question: 'Which chain?', chips: chainChips(op, askedAmount) }
    }
  } else {
    chain = (opts.selectedChainId != null ? chainById(opts.selectedChainId) : null) ?? chainById(DEFAULT_CHAIN_ID)
  }
  if (!chain) return null
  if (gasIsStable(chain)) {
    return {
      op,
      problem: chainProblem(op, `${chain.name} has no ETH to ${op === 'wrap' ? 'wrap' : 'unwrap into'}: its gas token is ${chain.nativeSymbol}.`, askedAmount),
      question: 'Which chain?',
      chips: chainChips(op, askedAmount, chain.id),
    }
  }

  if (bare) {
    return {
      op,
      problem: op === 'wrap' ? `How much ETH should I wrap into WETH on ${chain.name}?` : `How much WETH should I unwrap into ETH on ${chain.name}?`,
      question: 'How much?',
      chips: amountChips(op, chain.name),
    }
  }

  // "wrap 0.01 WETH" / "unwrap 0.01 ETH": the wrong token for the verb.
  if (op === 'wrap' && fromTok === 'WETH') {
    return {
      op: 'unwrap',
      problem: 'WETH is already wrapped. To turn it back into ETH, unwrap it.',
      question: 'Unwrap instead?',
      chips: [sentenceChip('unwrap', askedAmount!, chain.name)],
    }
  }
  if (op === 'unwrap' && fromTok === 'ETH') {
    return {
      op: 'wrap',
      problem: 'ETH is already unwrapped. To turn it into WETH, wrap it.',
      question: 'Wrap instead?',
      chips: [sentenceChip('wrap', askedAmount!, chain.name)],
    }
  }

  return { op, amount: askedAmount!, chainId: chain.id, chainName: chain.name, chainNamed: named }
}

// ── The plan (pure): how many wei, from the live balances ────────────────────

export type WrapPlanResult = { ok: true; wei: bigint; detail: string | null } | { ok: false; problem: string }

/**
 * Dollars to wei at a USD-per-ETH rate, rounded DOWN to 8 decimals (a dollar
 * ask never wraps a wei more than the figure buys). Integer math on micro-
 * dollars, because lib/usd-probe usdToTokenAmount rounds to NEAREST (toFixed).
 */
export function usdToWeiDown(usd: number, usdPerEth: number): bigint {
  if (!Number.isFinite(usd) || usd <= 0 || !Number.isFinite(usdPerEth) || usdPerEth <= 0) return BigInt(0)
  const micro = BigInt(Math.round(usd * 1e6))
  const priceMicro = BigInt(Math.round(usdPerEth * 1e6))
  if (priceMicro <= BigInt(0)) return BigInt(0)
  const wei = (micro * BigInt(10) ** BigInt(18)) / priceMicro
  const step = BigInt(10) ** BigInt(10)
  return wei - (wei % step)
}

/** Wei as the exact canonical ETH string ("0.005", "2.999900574825265541").
 *  Every amount the user moves or holds prints this way, so the summary, the
 *  guard note and the calldata agree to the wei. */
export function fmtEth(wei: bigint): string {
  return formatEther(wei)
}

/** A rounded ETH figure (6 decimals), only for the "about … after it" line. */
function approxEth(wei: bigint): string {
  const s = formatEther(wei)
  if (!s.includes('.')) return s
  const [i, f] = s.split('.')
  const cut = f.slice(0, 6).replace(/0+$/, '')
  if (cut) return `${i}.${cut}`
  return i === '0' && wei > BigInt(0) ? s : i
}

/**
 * Resolve the asked amount against the wallet's live balances. A wrap keeps
 * `wrapGasReserveWei` of ETH back (an all-wrap and a fraction are taken of
 * the balance minus that reserve); an unwrap takes WETH only (all = the full
 * WETH balance). A short wallet is a named problem that states the balance.
 */
export function planWrapAmount(args: {
  op: WrapOp
  amount: WrapAmount
  chainId: number
  chainName: string
  ethWei: bigint
  wethWei: bigint
  /** USD per whole ETH (depth-fenced), only read for a dollar ask. */
  usdPerEth?: { usd: number; via: string } | null
}): WrapPlanResult {
  const { op, amount, chainId, chainName, ethWei, wethWei } = args
  const zero = BigInt(0)
  const reserve = wrapGasReserveWei(chainId)
  const tok = op === 'wrap' ? 'ETH' : 'WETH'
  // What the wallet can move: a wrap keeps the gas reserve back.
  const spendable = op === 'wrap' ? (ethWei > reserve ? ethWei - reserve : zero) : wethWei
  let wei: bigint
  let detail: string | null = null
  switch (amount.kind) {
    case 'exact':
      wei = parseUnits(amount.human, 18)
      break
    case 'usd': {
      const p = args.usdPerEth
      if (!p || !(p.usd > 0)) {
        return {
          ok: false,
          problem: `I couldn't read a live ETH price on ${chainName} just now, so I can't size $${fmtUsd(amount.usd)}. Say the amount in ${tok} instead of dollars, or try again in a moment.`,
        }
      }
      wei = usdToWeiDown(amount.usd, p.usd)
      if (wei <= zero) return { ok: false, problem: `$${fmtUsd(amount.usd)} rounds to nothing at $${p.usd.toFixed(2)} per ETH.` }
      detail = `$${fmtUsd(amount.usd)} at $${p.usd.toLocaleString('en-US', { maximumFractionDigits: 2 })} per ETH (${p.via}), rounded down.`
      break
    }
    case 'all':
      wei = spendable
      if (wei <= zero) {
        return {
          ok: false,
          problem:
            op === 'wrap'
              ? `The wallet holds ${fmtEth(ethWei)} ETH on ${chainName}, which doesn't clear the ~${fmtEth(reserve)} ETH a wrap keeps back for gas. Nothing to wrap.`
              : `The wallet holds no WETH on ${chainName}. Nothing to unwrap.`,
        }
      }
      detail = op === 'wrap' ? `Your full ETH balance, minus ~${fmtEth(reserve)} ETH kept for gas.` : 'Your full WETH balance.'
      break
    case 'fraction':
      wei = (spendable * BigInt(amount.bps)) / BigInt(10_000)
      if (wei <= zero) {
        return {
          ok: false,
          problem:
            op === 'wrap'
              ? `The wallet holds ${fmtEth(ethWei)} ETH on ${chainName}; after the ~${fmtEth(reserve)} ETH kept for gas there's nothing to take a share of.`
              : `The wallet holds no WETH on ${chainName}. Nothing to unwrap.`,
        }
      }
      detail = `${trimPct(amount.bps)}% of your ${fmtEth(spendable)} ${tok}${op === 'wrap' ? ' after the gas keep-back' : ''}.`
      break
  }
  if (wei <= zero) return { ok: false, problem: 'That amount rounds to nothing.' }
  if (op === 'wrap' && ethWei < wei + reserve) {
    return {
      ok: false,
      problem: `The wallet holds ${fmtEth(ethWei)} ETH on ${chainName}. Wrapping ${fmtEth(wei)} ETH and keeping ~${fmtEth(reserve)} ETH back for gas needs ${fmtEth(wei + reserve)} ETH. Nothing was built.`,
    }
  }
  if (op === 'unwrap' && wethWei < wei) {
    return { ok: false, problem: `The wallet holds ${fmtEth(wethWei)} WETH on ${chainName}, less than the ${fmtEth(wei)} WETH asked. Nothing was built.` }
  }
  return { ok: true, wei, detail }
}

// ── The build ────────────────────────────────────────────────────────────────

export interface WrapBuilt {
  tx: { to: string; data: string; value: string; chainId: number; action: WrapOp }
  summary: string
  note: string
  guardrails: GuardrailReport
  blocked: boolean
  refusal?: string
}

export interface WrapPolicyGate {
  check: GuardrailCheck
  violation: GrantViolation | null
  host: string
}

/**
 * Build, guard and report a planned amount. Pure (no RPC): the pins drive
 * the guard end to end through it. `builders` exists only so a pin can hand
 * in a tampered builder and watch the guard refuse.
 */
export function assembleWrap(args: {
  op: WrapOp
  chainId: number
  chainName: string
  wei: bigint
  ethWei: bigint
  wethWei: bigint
  detail: string | null
  policy?: WrapPolicyGate | null
  builders?: { wrap?: typeof buildWethWrapTx; unwrap?: typeof buildWethUnwrapTx }
}): WrapBuilt | { problem: string } {
  const { op, chainId, chainName, wei, ethWei, wethWei } = args
  const chain = chainById(chainId)
  if (!chain || gasIsStable(chain)) return { problem: `${chainName} has no ETH to ${op}.` }
  const built = op === 'wrap' ? (args.builders?.wrap ?? buildWethWrapTx)(chainId, wei) : (args.builders?.unwrap ?? buildWethUnwrapTx)(chainId, wei)
  if (!built) return { problem: `Could not build the ${op} on ${chainName}.` }
  const guard = op === 'wrap' ? guardWethWrap(built, { chainId, wrapWei: wei }) : guardWethUnwrap(built, { chainId, unwrapWei: wei })
  const amt = fmtEth(wei)
  const pinCheck: GuardrailCheck = guard.ok
    ? {
        id: `${op}-guard`,
        level: 'block',
        ok: true,
        note:
          op === 'wrap'
            ? `Calldata verified: deposit() on ${chainName}'s WETH (${chain.wrappedNative}), sending exactly ${amt} ETH. Nothing else.`
            : `Calldata verified: withdraw(${amt} WETH) on ${chainName}'s WETH (${chain.wrappedNative}), no ETH attached. Nothing else.`,
      }
    : { id: `${op}-guard`, level: 'block', ok: false, note: `The built ${op} does not match the ask: ${guard.reasons.join(' ')} Refusing.` }
  const reserve = wrapGasReserveWei(chainId)
  const balanceOk = op === 'wrap' ? ethWei >= wei + reserve : wethWei >= wei
  const balanceCheck: GuardrailCheck = {
    id: 'balance',
    level: 'block',
    ok: balanceOk,
    note: !balanceOk
      ? op === 'wrap'
        ? `The wallet holds ${fmtEth(ethWei)} ETH on ${chainName}, short of ${amt} ETH plus ~${fmtEth(reserve)} ETH for gas.`
        : `The wallet holds ${fmtEth(wethWei)} WETH on ${chainName}, short of ${amt} WETH.`
      : op === 'wrap'
        ? `Live balance verified: ${fmtEth(ethWei)} ETH on ${chainName} covers ${amt} ETH plus ~${fmtEth(reserve)} ETH for gas.`
        : `Live balance verified: ${fmtEth(wethWei)} WETH on ${chainName} covers the ${amt} WETH.`,
  }
  const checks: GuardrailCheck[] = [balanceCheck, pinCheck]
  if (op === 'unwrap' && ethWei < reserve) {
    checks.push({ id: 'gas', level: 'warn', ok: false, note: `The wallet holds ${fmtEth(ethWei)} ETH on ${chainName}. The unwrap's gas is paid in ETH and may not be covered.` })
  }
  checks.push({
    id: 'same-wallet',
    level: 'warn',
    ok: true,
    note: `Nothing leaves your wallet: ${op === 'wrap' ? 'ETH becomes WETH' : 'WETH becomes ETH'} 1:1 in WETH's own contract. No fee, no slippage, no venue.`,
  })
  if (args.policy) checks.push(args.policy.check)
  const violation = args.policy?.violation ?? null
  const guardrails = buildReport(null, checks, violation ? { violation, valueUsd: null, host: args.policy!.host } : null)
  const blocked = !guardrails.ok
  const afterEth = op === 'wrap' ? ethWei - wei : ethWei + wei
  const afterWeth = op === 'wrap' ? wethWei + wei : wethWei - wei
  const summary = op === 'wrap' ? `Wrap ${amt} ETH into WETH on ${chainName}.` : `Unwrap ${amt} WETH into ETH on ${chainName}.`
  const note = [
    args.detail,
    `${op === 'wrap' ? 'deposit()' : 'withdraw()'} on WETH itself: 1:1, no fee, no slippage. After it you hold about ${approxEth(afterEth)} ETH and ${approxEth(afterWeth)} WETH, less gas.`,
  ]
    .filter(Boolean)
    .join('\n')
  return {
    tx: { ...built, action: op },
    summary,
    note,
    guardrails,
    blocked,
    ...(blocked ? { refusal: guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note).join(' ') } : {}),
  }
}

/** Live ETH + WETH balances of `wallet` on `chainId` (RPC reads only). */
export async function readEthAndWethOn(chainId: number, wallet: string): Promise<{ ethWei: bigint; wethWei: bigint }> {
  const chain = chainById(chainId)
  const client = publicClientFor(chainId)
  if (!chain || !client) throw new Error(`No RPC client configured for chain ${chainId}.`)
  const owner = wallet as `0x${string}`
  const [ethWei, wethWei] = await Promise.all([
    client.getBalance({ address: owner }),
    client.readContract({ address: chain.wrappedNative, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }) as Promise<bigint>,
  ])
  return { ethWei, wethWei }
}

/** Read the live balances, size the amount, build, guard and gate. */
export async function buildWrapArtifact(ask: WrapAsk, wallet: string): Promise<WrapBuilt | { problem: string }> {
  const { ethWei, wethWei } = await readEthAndWethOn(ask.chainId, wallet)
  const usdPerEth = ask.amount.kind === 'usd' ? await usdPerToken(ask.chainId, 'ETH').catch(() => null) : null
  const plan = planWrapAmount({ op: ask.op, amount: ask.amount, chainId: ask.chainId, chainName: ask.chainName, ethWei, wethWei, usdPerEth })
  if (!plan.ok) return { problem: plan.problem }

  // The account's kill switch, at the venue-neutral native host the send
  // layer uses. A wrap moves no value out of the wallet, so nothing is valued
  // or booked (valueUsd null, as the Aave job's wrap step); only a frozen or
  // revoked account (or a gate that cannot run) refuses.
  const grant = await getActiveGrant(wallet.toLowerCase())
  const policy = grant ? toPolicy(grant) : null
  const { check, violation } = policyCheck(null, policy, grant ? await spentTodayUsd(grant.id) : 0, TRANSFER_POLICY_HOST)
  if (violation && grant) {
    await recordLedger({
      grantId: grant.id,
      orgId: grant.orgId ?? undefined,
      host: TRANSFER_POLICY_HOST,
      serviceName: ask.op === 'wrap' ? 'Native wrap' : 'Native unwrap',
      amountUsd: 0,
      ok: false,
      note: `blocked: ${violation} (${ask.op})`,
    }).catch(() => {})
  }
  return assembleWrap({
    op: ask.op,
    chainId: ask.chainId,
    chainName: ask.chainName,
    wei: plan.wei,
    ethWei,
    wethWei,
    detail: plan.detail,
    policy: { check, violation, host: TRANSFER_POLICY_HOST },
  })
}

// ── The layer ────────────────────────────────────────────────────────────────

const ICON = '🔁'

export function wrapBuildPath(op: WrapOp): 'native-wrap' | 'native-unwrap' {
  return op === 'wrap' ? 'native-wrap' : 'native-unwrap'
}

async function runWrap(ctx: CoreTurnCtx): Promise<CoreTurnBody | null> {
  const ask = parseWrapAsk(ctx.message, { selectedChainId: ctx.selectedChainId })
  if (!ask) return null
  const buildPath = wrapBuildPath(ask.op)
  if ('problem' in ask) {
    ctx.trace({ type: 'status', label: `core wrap layer claimed the turn: ${ask.problem.slice(0, 120)} (no build)` })
    return {
      reply: `${ICON} ${ask.problem}`,
      ...(ask.chips?.length ? { clarify: { question: ask.question ?? 'Which one?', options: ask.chips } } : {}),
      buildPath,
    }
  }
  if (!ctx.walletAddress) {
    ctx.trace({ type: 'note', level: 'info', label: `${ask.op} ask but no wallet connected: asking to connect before building` })
    return {
      reply: `${ICON} Connect your wallet first: ${ask.op === 'wrap' ? 'a wrap' : 'an unwrap'} builds against your live balance, and you sign it yourself.`,
      connectWallet: true,
      connectAsk: ctx.message,
      buildPath,
    }
  }
  ctx.trace({
    type: 'select',
    service: 'Native wrap layer',
    endpoint: `${ask.op} ${amountWords(ask.amount, ask.op === 'wrap' ? 'ETH' : 'WETH')} on ${ask.chainName}`,
    priceUsd: 0,
    reason: `core wrap layer: ${ask.op === 'wrap' ? 'deposit()' : 'withdraw(uint256)'} on the registry WETH, re-decoded by an independent guard, live balance and kill switch checked`,
  })
  try {
    const built = await buildWrapArtifact(ask, ctx.walletAddress)
    if ('problem' in built) {
      ctx.trace({ type: 'note', level: 'info', label: `${ask.op} not buildable: ${built.problem.slice(0, 160)}` })
      return { reply: `${ICON} ${built.problem}`, buildPath }
    }
    if (built.blocked) {
      ctx.trace({ type: 'note', level: 'warn', label: `${ask.op} REFUSED: ${(built.refusal ?? '').slice(0, 200)}` })
      return { reply: `🚫 ${built.refusal ?? 'A safety check failed. Nothing was built.'}`, guardrails: built.guardrails, blocked: true, buildPath }
    }
    ctx.trace({ type: 'status', label: `${ask.op} guard passed, awaiting signature` })
    return { reply: `${ICON} ${built.summary}\n${built.note}`, txRequest: built.tx, guardrails: built.guardrails, buildPath }
  } catch (e) {
    ctx.trace({ type: 'note', level: 'warn', label: `${ask.op} build failed: ${(e as Error).message.slice(0, 160)}` })
    const again = wrapSentence(ask.op, ask.amount, ask.chainName)
    return {
      reply: `${ICON} I couldn't read your ETH and WETH balances on ${ask.chainName} just now, so nothing was built. Try again in a moment.`,
      clarify: { question: 'Try again?', options: [{ label: again, resume: again }] },
      buildPath,
    }
  }
}

export const wrapLayer: CoreActionLayer = {
  id: 'wrap',
  claims: (message, opts) => parseWrapAsk(message, { selectedChainId: opts?.selectedChainId ?? null }) !== null,
  run: runWrap,
}
