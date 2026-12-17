// lib/core-actions/near-miss.ts — the last native stop before the planner.
// Squad chain-actions, lane "net".
//
// A sentence that reaches this layer is plainly a core chain action (a send, a
// wrap, an allowance: ./detect) and no strict grammar built it. The planner
// below only knows the connected apps, so it used to map the ask onto one of
// them or say the action "isn't connected" (prod 2026-12-01, a send answered
// "I don't have a send capability connected this turn"). Here it is answered
// natively instead: what was read, what is missing or ambiguous, and chips.
//
// THE RULES THIS FILE KEEPS
//   · It never builds. No txRequest, no wallet read, no connect door. A chip
//     is a sentence; the tap re-enters the ladder and the strict layer builds,
//     guards and prices it as if the user had typed it.
//   · A chip is offered only if the STRICT grammar reads it, checked at run
//     time by calling that grammar (parseTransferSegment, the layers' claims).
//     Nothing about those grammars is copied here, so they can widen freely:
//     a sentence one of them now reads never reaches this layer at all, and a
//     canonical sentence one of them stops reading stops being a chip.
//   · A chip is offered only if the strict grammar reads it BACK AS WHAT THE
//     LABEL SAYS: same recipient, token, chain and amount. A grammar that read
//     "$2.50 worth of ETH" as 2.50 ETH would get no chip from here.
//   · Every slot of a send chip is the user's own: the recipient exactly as
//     typed (never repaired, completed or re-cased), the amount, the token.
//     The only slot a chip may fill is the chain, and then every chip names
//     its chain. An amount or a recipient is never invented.
//   · No model. See the lane report for why; in short, a model could only
//     re-order slots a regex already reads, and it could not run where the
//     harness or a link turn can see it.
//   · Link and embed turns get NO send chip. The sentence on those origins is
//     a stranger's (lib/content-origin). The strict send path already holds
//     such a sentence to a prefill the visitor must press send on; a chip here
//     would be Pantessa re-wording that stranger's sentence into its own
//     button, one tap from a signature, on a reading the visitor never saw
//     spelled out. The reply still says what was read, and to type it.
//     Wraps (value stays in the wallet) and revokes (the allowance lane's own
//     rule: any origin may revoke) keep their chips.
import { parseAnswersAsk } from '@/lib/answers-ask'
import { isThirdPartyOrigin, type ContentOrigin } from '@/lib/content-origin'
import { parseCrossChainSwap } from '@/lib/cross-chain-swap'
import { compileJobAsk, splitJobSegments } from '@/lib/jobs'
import { mentionsNft } from '@/lib/nft-layer'
import { parseMultiSendSegments, parseTransferSegment } from '@/lib/transfer-exec'
import { allowanceLayer } from './allowance'
import {
  bindNativeOwner,
  chainSlotById,
  detectCoreShape,
  nativeOwnerOf,
  REGISTRY_CHAINS,
  type AllowanceShape,
  type AmountSlot,
  type ChainSlot,
  type CoreShape,
  type RecipientSlot,
  type SendLeg,
  type SendShape,
  type WrapShape,
} from './detect'
import { readsLayer } from './reads'
import type { CoreActionLayer, CoreTurnBody, CoreTurnCtx } from './types'
import { wrapLayer } from './wrap'

export const CORE_NET_BUILD_PATH = 'native-core-net'

// ── The strict half of the detector (bound into ./detect) ────────────────────

const quiet = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn()
  } catch {
    return fallback
  }
}

/**
 * Who owns a sentence among the strict native grammars, in the ladder's own
 * order (the jobs compiler runs before the send layer). Every answer comes
 * from CALLING the grammar that would answer the turn.
 */
export function strictOwner(message: string, opts?: { selectedChainId?: number | null }): 'core' | 'other' | null {
  const fallbackChainId = opts?.selectedChainId ?? null
  // A multi-clause send compiles as a job, and is still a send.
  if (quiet(() => parseMultiSendSegments(message), null) !== null) return 'core'
  const job = quiet(() => compileJobAsk(message), null)
  if (job !== null) {
    // A job made only of sends is a send. Anything else compound is the jobs
    // compiler's: it needs its apps and is not a core chain action.
    if ('steps' in job && job.steps.length > 0 && job.steps.every((s) => s.builder === 'native-transfer')) return 'core'
    if (!('steps' in job) && quiet(() => splitJobSegments(message).length, 2) < 2 && detectCoreShape(message)?.kind === 'send') return 'core'
    return 'other'
  }
  if (quiet(() => mentionsNft(message), false)) return 'other'
  if (quiet(() => parseTransferSegment(message, { fallbackChainId }), null) !== null) return 'core'
  if ([wrapLayer, allowanceLayer, readsLayer].some((l) => quiet(() => l.claims(message, opts), false))) return 'core'
  // Pantessa's own credit (lib/answers-ask): the balance and the pack are answered natively too.
  if (quiet(() => parseAnswersAsk(message), null) !== null) return 'core'
  return null
}
bindNativeOwner(strictOwner)

// ── The strict grammars this layer verifies against (injectable for pins) ────

export interface StrictGrammars {
  parseSend: typeof parseTransferSegment
  parseMultiSend: typeof parseMultiSendSegments
  wrapClaims: (message: string, opts?: { selectedChainId?: number | null }) => boolean
  allowanceClaims: (message: string, opts?: { selectedChainId?: number | null }) => boolean
  /** Does the bridge grammar read `sentence` as exactly this move, delivered to `recipient`? */
  crossChainReads: (sentence: string, want: { amount: string; token: string; from: string; to: string; recipient: string }) => boolean
}

export const LIVE_GRAMMARS: StrictGrammars = {
  parseSend: (m, o) => parseTransferSegment(m, o),
  parseMultiSend: (m) => parseMultiSendSegments(m),
  wrapClaims: (m, o) => wrapLayer.claims(m, o),
  allowanceClaims: (m, o) => allowanceLayer.claims(m, o),
  crossChainReads: (sentence, want) => {
    const x = parseCrossChainSwap(sentence)
    return (
      !!x && !('problem' in x) && Number(x.amount) === Number(want.amount) && x.originToken.toUpperCase() === want.token && x.destinationToken.toUpperCase() === want.token &&
      x.originChain === want.from && x.destinationChain === want.to && typeof x.recipient === 'string' && x.recipient.toLowerCase() === want.recipient.toLowerCase()
    )
  },
}

export interface NetChip {
  label: string
  resume: string
}

export interface NetAnswer {
  /** A stable code for the harness and the trace: what kind of miss this was. */
  problem: string
  text: string
  question?: string
  chips: NetChip[]
}

export interface NetCtx {
  selectedChainId: number | null
  contentOrigin: ContentOrigin
}

// ── Shared wording ───────────────────────────────────────────────────────────

const STABLES = /^(?:USDC|USDG|USDT|DAI|USDBC|USDE)$/
const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
const shortTo = (r: RecipientSlot) => (r.kind === 'address' ? shortAddr(r.raw) : r.raw)
const list = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)
const pct = (bps: number) => `${Number((bps / 100).toFixed(2))}%`
const originLine = (origin: ContentOrigin) =>
  `This ask came from ${origin === 'link' ? 'a link' : 'the page hosting this chat'}, not from you, so there is no button for a send here. If you mean it, type the send yourself.`
const NO_APP = 'Pantessa builds this itself: no app needs to be connected.'
// HOW A REPLY NAMES THE NEXT STEP. The POST wrapper turns every double-quoted
// sentence in a reply that the ladder builds into a live chip
// (lib/refusal-next-step). An example like 'Send 5 USDC on Base to name.eth'
// in quotes would become a button that sends an amount, a token and a chain
// the user never typed, to a real name. So a reply here never quotes a
// sentence: the order is described in plain words that cannot parse, and the
// user's own fragments are shown in single quotes. Pinned.
const SEND_ORDER = 'Say it in this order: send, the amount, the token, the chain, then the 0x address or .eth name.'
const WRAP_ORDER = (direction: 'wrap' | 'unwrap') => `Say it in this order: ${direction}, the amount, ${direction === 'wrap' ? 'ETH' : 'WETH'}, then the chain.`
const REVOKE_ORDER = "Say it in this order: revoke, the token, the word allowance, the spender's 0x address, then the chain."
const READ_ORDER = "Ask it in this order: my allowance, the token, the spender's 0x address, then the chain."

/** How an amount reads in a label, in front of a token. */
function amountWords(a: AmountSlot, token: string | null): string {
  const t = token ?? ''
  switch (a.kind) {
    case 'token': return `${a.value} ${t}`.trim()
    case 'usd': return token ? `$${a.value} worth of ${t}` : `$${a.value}`
    case 'all': return token ? `all my ${t}` : 'everything'
    case 'fraction': return `${a.bps === 5000 ? 'half' : pct(a.bps ?? 0)} of my ${t}`.trim()
    default: return t || 'tokens'
  }
}

// ── Send ─────────────────────────────────────────────────────────────────────

/** The canonical sentences one leg could be, most explicit first. */
function sendSentences(a: AmountSlot, token: string | null, chainKey: string, to: string): string[] {
  const tail = `on ${chainKey} to ${to}`
  if (a.kind === 'token' && token) return [`send ${a.value} ${token} ${tail}`]
  if (a.kind === 'usd' && token) return [`send $${a.value} worth of ${token} ${tail}`, `send $${a.value} of ${token} ${tail}`, ...(STABLES.test(token) ? [`send $${a.value} ${token} ${tail}`] : [])]
  if (a.kind === 'usd') return [`send $${a.value} ${tail}`]
  if (a.kind === 'all' && token) return [`send all my ${token} ${tail}`]
  if (a.kind === 'fraction' && token && a.bps) return [`send ${pct(a.bps)} of my ${token} ${tail}`, ...(a.bps === 5000 ? [`send half my ${token} ${tail}`, `send half of my ${token} ${tail}`] : [])]
  return []
}

const SEGMENT_CORE_KEYS = new Set(['amountHuman', 'token', 'to', 'chainId', 'chainName'])

/** Does the strict grammar read `resume` back as exactly this send? Returns
 *  the token it read (for a bare "$5", the chain's stable), or null. */
function sendReadsBack(resume: string, want: { amount: AmountSlot; token: string | null; chainId: number; to: string }, g: StrictGrammars): string | null {
  const seg = quiet(() => g.parseSend(resume, { fallbackChainId: null }), null)
  if (!seg || 'problem' in seg) return null
  const token = String(seg.token ?? '').toUpperCase()
  return amountReadsBack(seg as unknown as Record<string, unknown>, token, want) ? token : null
}

function amountReadsBack(seg: Record<string, unknown>, token: string, want: { amount: AmountSlot; token: string | null; chainId: number; to: string }): boolean {
  if (seg.to !== want.to || seg.chainId !== want.chainId) return false
  if (want.token ? token !== want.token : !STABLES.test(token)) return false
  const human = String(seg.amountHuman ?? '')
  const others = Object.entries(seg).filter(([k, v]) => !SEGMENT_CORE_KEYS.has(k) && (typeof v === 'string' || typeof v === 'number') && v !== '')
  const otherIs = (...targets: number[]) => others.some(([, v]) => targets.includes(Number(v)))
  const a = want.amount
  if (a.kind === 'token') return /^\d/.test(human) && Number(human) === Number(a.value)
  if (a.kind === 'all') return human === 'all'
  if (a.kind === 'usd') {
    const dollars = Number(a.value)
    // The dollar of a stable is the stable. For anything else the grammar must
    // carry the dollars in a field of their own, never as the token amount.
    if (STABLES.test(token)) return Number(human) === dollars || otherIs(dollars)
    return otherIs(dollars) && Number(human) !== dollars
  }
  // A share of the balance rides in a field of its own too, never as a token amount.
  if (a.kind === 'fraction' && a.bps) return otherIs(a.bps, a.bps / 100, a.bps / 10000) && !(Number(human) > 0)
  return false
}

function sendChip(leg: SendLeg, chain: ChainSlot, to: RecipientSlot, g: StrictGrammars): NetChip | null {
  if (chain.id === null) return null
  for (const resume of sendSentences(leg.amount, leg.token, chain.key, to.raw)) {
    const token = sendReadsBack(resume, { amount: leg.amount, token: leg.token, chainId: chain.id, to: to.raw }, g)
    if (token) {
      // A bare "$5" is the chain's stable: the label says which, and how many.
      const amount = leg.token ? amountWords(leg.amount, leg.token) : `$${leg.amount.value} (${leg.amount.value} ${token})`
      return { label: `Send ${amount} on ${chain.name} to ${shortTo(to)}`, resume }
    }
  }
  return null
}

/** The strict grammar's own named problem with this send's canonical
 *  sentence, if it has one. A problem that quotes a sentence is not relayed:
 *  the POST wrapper would turn the quote into a chip (see SEND_ORDER). */
function strictSendProblem(leg: SendLeg, chain: ChainSlot, to: RecipientSlot, g: StrictGrammars): string | null {
  for (const resume of sendSentences(leg.amount, leg.token, chain.key, to.raw)) {
    const read = quiet(() => g.parseSend(resume, { fallbackChainId: null }), null)
    if (read && 'problem' in read && typeof read.problem === 'string' && read.problem.trim() && !/["“”]/.test(read.problem)) return read.problem.trim()
  }
  return null
}

/** One sentence, several (amount, token, chain) parts, one recipient. */
function multiSendChip(legs: SendLeg[], chains: ChainSlot[], to: RecipientSlot, g: StrictGrammars): NetChip | null {
  const parts: { leg: SendLeg; chain: ChainSlot }[] = []
  for (const leg of legs) {
    const chain = leg.chain ?? (chains.length === 1 ? chains[0] : null)
    if (!chain || chain.id === null || !leg.token || (leg.amount.kind !== 'token' && leg.amount.kind !== 'all')) return null
    parts.push({ leg, chain })
  }
  const clause = (p: { leg: SendLeg; chain: ChainSlot }) => `${p.leg.amount.kind === 'all' ? 'all my' : p.leg.amount.value} ${p.leg.token} on ${p.chain.key}`
  const resume = `send ${parts.map(clause).join(' and ')} to ${to.raw}`
  const segs = quiet(() => g.parseMultiSend(resume), null)
  if (!Array.isArray(segs) || segs.length !== parts.length) return null
  const ok = segs.every((s, i) => {
    const p = parts[i]
    const human = String(s.amountHuman)
    return s.to === to.raw && s.chainId === p.chain.id && s.token.toUpperCase() === p.leg.token && (p.leg.amount.kind === 'all' ? human === 'all' : Number(human) === Number(p.leg.amount.value))
  })
  if (!ok) return null
  return { label: `Send ${list(parts.map((p) => `${amountWords(p.leg.amount, p.leg.token)} on ${p.chain.name}`))} to ${shortTo(to)}`, resume }
}

function badRecipient(r: RecipientSlot): NetAnswer | null {
  if (r.kind === 'secret') {
    return {
      problem: 'recipient-not-an-address',
      text: 'I read a send, but what stands where the address should be is 64 hex characters. That is a transaction hash or a private key, not an address: an address is 0x and 40 characters. Never paste a private key into a chat. Nothing was built.',
      chips: [],
    }
  }
  if (r.kind === 'malformed') {
    const shown = `'${r.raw.slice(0, 12)}${r.raw.length > 12 ? '…' : ''}'`
    if (!/^0[xX]/.test(r.raw)) {
      return {
        problem: 'recipient-malformed',
        text: `I read a send, but ${shown} is not a name I can read safely: an ENS name here is letters, digits and hyphens, then .eth. A letter from another alphabet can look the same and point somewhere else. Type the name again by hand, or paste the 0x address. Nothing was built.`,
        chips: [],
      }
    }
    const body = r.raw.slice(2)
    const why = /^[0-9a-fA-F]{40}\./.test(body)
      ? 'it is an address with a name ending after it, and I cannot tell whether you mean the address or an ENS name'
      : /…|\.{2,3}/.test(r.raw)
        ? 'it is a shortened address'
        : /^0X/.test(r.raw) && /^[0-9a-fA-F]{40}$/.test(body)
          ? 'it starts with 0X, and an address starts with a lower-case 0x'
          : /^[0-9a-fA-F]+$/.test(body)
            ? `it has ${body.length} characters after 0x, and an address has 40`
            : 'it has characters that are not hex'
    return {
      problem: 'recipient-malformed',
      text: `I read a send, but ${shown} is not a full address: ${why}. Paste the whole address (0x and 40 characters) or an ENS name, and I build the send. Nothing was built.`,
      chips: [],
    }
  }
  if (r.kind === 'other-name') {
    return {
      problem: 'recipient-unresolvable',
      text: `I read a send to ${r.raw}. I can only look up names that end in .eth, so I cannot find where ${r.raw} points. Use its 0x address and I build the send.`,
      chips: [],
    }
  }
  if (r.kind === 'handle') {
    return {
      problem: 'recipient-handle',
      text: `${r.raw} is a Pantessa handle, not a payable address. Tokens need a 0x address or an ENS name. To hand ${r.raw} something to sign instead, make the ask a link addressed to them from /links.`,
      chips: [],
    }
  }
  return null
}

export function sendAnswer(shape: SendShape, ctx: NetCtx, g: StrictGrammars = LIVE_GRAMMARS): NetAnswer {
  const third = isThirdPartyOrigin(ctx.contentOrigin)
  for (const r of shape.recipients) {
    const bad = badRecipient(r)
    if (bad) return bad
  }
  const sized = shape.legs.filter((l) => l.amount.kind !== 'none')
  const bareTokens = shape.legs.filter((l) => l.amount.kind === 'none' && l.token).map((l) => l.token as string)
  const what = sized.length ? list(sized.map((l) => amountWords(l.amount, l.token))) : bareTokens.length ? list(bareTokens) : ''
  const namedChain = shape.chains.length === 1 ? shape.chains[0] : null

  // Distinct payable recipients, compared as typed apart from case.
  const payable = shape.recipients.filter((r, i, all) => all.findIndex((x) => x.raw.toLowerCase() === r.raw.toLowerCase()) === i)
  if (payable.length === 0) {
    return {
      problem: 'recipient-missing',
      text: `I read a send${what ? ` of ${what}` : ''}, but no address to send it to. Add the 0x address or the .eth name it should go to${namedChain ? '' : ', and the chain'}. ${NO_APP}`,
      chips: [],
    }
  }

  const unsupported = shape.chains.find((c) => c.id === null)
  if (unsupported) {
    return {
      problem: 'chain-unsupported',
      text: `I read a send${what ? ` of ${what}` : ''} on ${unsupported.name}. I build sends on ${list(REGISTRY_CHAINS.map((c) => c.name))}, and ${unsupported.name} is not one of them, so nothing was built. If the tokens sit on one of those chains, name it.`,
      chips: [],
    }
  }

  if (payable.length > 1) {
    // "pay 0xA and 0xB 5 USDC each on base": the same send, once per recipient.
    const leg = sized.length === 1 ? sized[0] : null
    const chain = namedChain ?? chainSlotById(ctx.selectedChainId)
    const chips = shape.each && leg && chain && !third ? payable.slice(0, 4).map((r) => sendChip(leg, chain, r, g)).filter((c): c is NetChip => c !== null) : []
    const all = chips.length === Math.min(payable.length, 4)
    return {
      problem: 'recipients-many',
      text: `I read ${payable.length} recipients. One send goes to one address, so I build these one at a time.${all ? ' Tap each one and I build it for your wallet to sign.' : ' Say each send on its own, with its own amount.'}${third ? ` ${originLine(ctx.contentOrigin)}` : ''}`,
      ...(all ? { question: 'Which send first?' } : {}),
      chips: all ? chips : [],
    }
  }

  const to = payable[0]
  // A name is shown as typed AND as ENS will read it: "vitaIik.eth" with a
  // capital I resolves as vitaiik.eth, which is somebody else.
  const toFull = to.kind === 'ens' && to.raw !== to.raw.toLowerCase() ? `${to.raw} (ENS reads it in lower case: ${to.raw.toLowerCase()})` : to.raw
  if (sized.length === 0) {
    const token = bareTokens.length === 1 ? bareTokens[0] : null
    return {
      problem: 'amount-missing',
      text: `I read a send${token ? ` of ${token}` : ''} to ${toFull}, but not how much${token ? '' : ' or of which token'}. ${SEND_ORDER}`,
      chips: [],
    }
  }
  const unreadable = sized.find((l) => l.amount.kind === 'unreadable')
  if (unreadable) {
    return {
      problem: 'amount-unreadable',
      text: `I read a send to ${toFull}, but I could not read the amount '${unreadable.amount.raw.trim().slice(0, 24)}'. Write it as a plain number greater than zero, with a dot for decimals, like 1.5 or 1000.`,
      chips: [],
    }
  }
  const vague = sized.find((l) => l.amount.kind === 'vague')
  if (vague) {
    return {
      problem: 'amount-vague',
      text: `I read a send${vague.token ? ` of ${vague.token}` : ''} to ${toFull}, but '${vague.amount.raw.trim()}' is not an amount I can build. Say how much, as a number.`,
      chips: [],
    }
  }
  const tokenless = sized.find((l) => l.token === null && l.amount.kind !== 'usd')
  if (tokenless && sized.length > 1) {
    return {
      problem: 'slots-ambiguous',
      text: `I read a send to ${toFull} with more than one amount (${what}), and I cannot tell which one you mean. One send moves one amount of one token. ${SEND_ORDER}`,
      chips: [],
    }
  }
  if (tokenless) {
    return {
      problem: 'token-missing',
      text: `I read a send of ${amountWords(tokenless.amount, null)} to ${toFull}, but not which token. Name the token right after the amount.`,
      chips: [],
    }
  }
  if (bareTokens.length > 0) {
    return {
      problem: 'slots-ambiguous',
      text: `I read a send to ${toFull} with ${what} and also ${list(bareTokens)}, and I cannot tell which one you mean. One send moves one amount of one token. ${SEND_ORDER}`,
      chips: [],
    }
  }

  // Several complete parts to one recipient: the strict multi-send, if it reads it.
  if (sized.length > 1) {
    const chip = multiSendChip(sized, shape.chains, to, g)
    if (chip && !third) {
      return { problem: 'one-reading', text: `I read that as one send with ${sized.length} parts: **${chip.label}**. The full recipient is ${toFull}. Tap it and I build each part for your wallet to sign. Nothing is built yet.`, question: 'Build this send?', chips: [chip] }
    }
    return {
      problem: chip ? 'held-origin' : 'parts-unbuildable',
      text: chip
        ? `I read that as one send with ${sized.length} parts: ${chip.label}. ${originLine(ctx.contentOrigin)}`
        : `I read ${sized.length} amounts going to ${toFull}: ${what}. To build them as one send, each part names its own chain. Or say one send at a time.`,
      chips: [],
    }
  }

  // One recipient, one amount, one token: every slot is read. What is left is
  // the chain, or a wording no strict grammar takes.
  const leg = sized[0]
  const picked = chainSlotById(ctx.selectedChainId)
  const reading = `${amountWords(leg.amount, leg.token)} to ${toFull}`
  const choices: ChainSlot[] =
    shape.chains.length >= 1
      ? shape.chains
      : picked
        ? [picked]
        : REGISTRY_CHAINS.filter((c) => (leg.token === 'USDG' ? c.key === 'robinhood' : ['base', 'ethereum', 'arbitrum', 'optimism'].includes(c.key)))
  const chips = choices.map((c) => ({ chain: c, chip: sendChip(leg, c, to, g) })).filter((x): x is { chain: ChainSlot; chip: NetChip } => x.chip !== null)

  if (chips.length === 0) {
    const where = shape.chains.length === 1 ? ` on ${shape.chains[0].name}` : ''
    // No chip because the strict grammar REFUSED the canonical sentence by
    // name (a checksum that does not match, a name it will not read): say
    // what it said. The reason is the grammar's own, asked for, not copied.
    const said = choices.map((c) => strictSendProblem(leg, c, to, g)).find((x): x is string => x !== null)
    if (said) return { problem: 'strict-problem', text: `I read a send of ${reading}${where}. ${said}`, chips: [] }
    const hint =
      leg.amount.kind === 'usd' && leg.token && !STABLES.test(leg.token)
        ? `I cannot size a send in dollars from this wording. Say the amount in ${leg.token} instead and I build it.`
        : leg.amount.kind === 'fraction'
          ? `I cannot size a share of your balance from this wording. Say the amount in ${leg.token} and I build it.`
          : to.kind === 'ens' && to.raw.split('.').length > 2
            ? `I could not use the name ${to.raw} from this wording. Use its 0x address and I build it.`
            : `I could not turn that into a send I can build. ${SEND_ORDER}`
    return { problem: 'unbuildable', text: `I read a send of ${reading}${where}. ${hint} Nothing was built. ${NO_APP}`, chips: [] }
  }
  if (third) {
    return { problem: 'held-origin', text: `I read a send of ${reading}${chips.length === 1 ? ` on ${chips[0].chain.name}` : ''}. ${originLine(ctx.contentOrigin)} Nothing was built.`, chips: [] }
  }
  if (chips.length === 1 && shape.chains.length <= 1) {
    const whyChain = shape.chains.length > 0 ? '' : picked ? ` ${chips[0].chain.name} is the chain your picker is on.` : ` ${leg.token} lives on ${chips[0].chain.name}.`
    return {
      problem: 'one-reading',
      text: `I read that as a send: **${chips[0].chip.label}**. The full recipient is ${toFull}.${whyChain} Tap it and I build it for your wallet to sign. Nothing is built yet.`,
      question: 'Build this send?',
      chips: [chips[0].chip],
    }
  }
  if (shape.route) {
    // "5 USDC on base to 0x… on arbitrum": a send on one of the two chains, or
    // a move across them delivered to that address. Never guessed. The
    // cross-chain sentence is named only if the bridge grammar reads it back
    // as exactly this move (it checks the address's checksum, for one).
    const { from, to: dest } = shape.route
    const cross = leg.amount.kind === 'token' && leg.amount.value && leg.token && to.kind === 'address' ? `Swap ${leg.amount.value} ${leg.token} from ${from.key} to ${dest.key}, deliver to ${to.raw}` : null
    const crossReads = !!cross && quiet(() => g.crossChainReads(cross, { amount: leg.amount.value as string, token: leg.token as string, from: from.key, to: dest.key, recipient: to.raw }), false)
    return {
      problem: 'route-or-send',
      text: `I read ${reading}, and two chains: ${from.name} and ${dest.name}. A send leaves and arrives on the same chain, so tell me which one. If you meant to move it from ${from.name} to ${dest.name} and have it arrive at that address, that is a cross-chain move${crossReads ? `. Say it this way: ${cross}` : ', not a send: ask for it as a swap from one chain to the other'}.`,
      question: 'A send on which chain?',
      chips: chips.slice(0, 2).map((x) => x.chip),
    }
  }
  const named = shape.chains.length >= 2
  return {
    problem: named ? 'chain-ambiguous' : 'chain-missing',
    text: named
      ? `I read a send of ${reading}, and more than one chain: ${list(shape.chains.map((c) => c.name))}. Which one should it leave from?`
      : `I read a send of ${reading}. Which chain should it leave from? A send never guesses its chain.`,
    question: 'Which chain?',
    chips: chips.slice(0, 4).map((x) => x.chip),
  }
}

// ── Wrap / unwrap ────────────────────────────────────────────────────────────

function wrapSentences(direction: 'wrap' | 'unwrap', a: AmountSlot, chain: ChainSlot | null): { resume: string; label: string }[] {
  const token = direction === 'wrap' ? 'ETH' : 'WETH'
  const verb = direction === 'wrap' ? 'Wrap' : 'Unwrap'
  const sizes: string[] =
    a.kind === 'token' ? [`${a.value} ${token}`]
    : a.kind === 'usd' ? [`$${a.value} of ${token}`, `$${a.value} worth of ${token}`]
    : a.kind === 'all' ? [`all my ${token}`]
    : a.kind === 'fraction' && a.bps ? [...(a.bps === 5000 ? [`half my ${token}`] : []), `${pct(a.bps)} of my ${token}`]
    : []
  return sizes.map((s) => ({ resume: `${verb} ${s}${chain ? ` on ${chain.name}` : ''}`, label: `${verb} ${s}${chain ? ` on ${chain.name}` : ''}` }))
}

export function wrapAnswer(shape: WrapShape, ctx: NetCtx, g: StrictGrammars = LIVE_GRAMMARS): NetAnswer {
  const claims = (s: string) => quiet(() => g.wrapClaims(s, { selectedChainId: ctx.selectedChainId }), false)
  // "wrap 0.1 WETH", "unwrap 0.1 ETH": the token says the opposite of the verb.
  const flipped = !shape.spelledAsSwap && ((shape.direction === 'wrap' && shape.token === 'WETH') || (shape.direction === 'unwrap' && shape.token === 'ETH'))
  const direction = flipped ? (shape.direction === 'wrap' ? 'unwrap' : 'wrap') : shape.direction
  const [from, into] = direction === 'wrap' ? ['ETH', 'WETH'] : ['WETH', 'ETH']
  const doing = direction === 'wrap' ? 'a wrap of ETH into WETH' : 'an unwrap of WETH back into ETH'
  const layerReads = claims(`${direction === 'wrap' ? 'Wrap' : 'Unwrap'} 0.05 ${from} on Base`)
  const sayIt = ` ${WRAP_ORDER(direction)}`
  const flipLine = flipped ? (shape.token === 'WETH' ? 'WETH is already wrapped ETH, so I read this as turning it back into ETH. ' : 'ETH is not wrapped yet, so I read this as wrapping it into WETH. ') : ''

  const unsupported = shape.chains.find((c) => c.id === null)
  if (unsupported) {
    return { problem: 'chain-unsupported', text: `${flipLine}I read ${doing} on ${unsupported.name}. That is not a chain I build on, so nothing was built. Name one of ${list(REGISTRY_CHAINS.map((c) => c.name))}.`, chips: [] }
  }
  if (shape.amount.kind === 'none' || shape.amount.kind === 'vague' || shape.amount.kind === 'unreadable') {
    const why = shape.amount.kind === 'none' ? 'but not how much' : shape.amount.kind === 'vague' ? `but '${shape.amount.raw.trim()}' is not an amount I can build` : `but I could not read the amount '${shape.amount.raw.trim().slice(0, 24)}'`
    return { problem: 'amount-missing', text: `${flipLine}I read ${doing}, ${why}.${sayIt}${layerReads ? ` ${NO_APP}` : ''}`, chips: [] }
  }
  const chain = shape.chains[0] ?? chainSlotById(ctx.selectedChainId)
  const chip = [...wrapSentences(direction, shape.amount, chain), ...(shape.chains.length === 0 ? wrapSentences(direction, shape.amount, null) : [])].find((c) => claims(c.resume))
  if (!chip) {
    return { problem: 'unbuildable', text: `${flipLine}I read ${doing}, but could not build it from this wording. Nothing was built.${sayIt}${layerReads ? ` ${NO_APP}` : ''}`, chips: [] }
  }
  return {
    problem: 'one-reading',
    text: `${flipLine}I read that as **${chip.label}**: 1 ${from} becomes 1 ${into}, with no swap and no fee beyond gas. Tap it and I build it for your wallet to sign. Nothing is built yet.`,
    question: direction === 'wrap' ? 'Build this wrap?' : 'Build this unwrap?',
    chips: [chip],
  }
}

// ── Allowances ───────────────────────────────────────────────────────────────

export function allowanceAnswer(shape: AllowanceShape, ctx: NetCtx, g: StrictGrammars = LIVE_GRAMMARS): NetAnswer {
  const claims = (s: string) => quiet(() => g.allowanceClaims(s, { selectedChainId: ctx.selectedChainId }), false)
  const order = shape.op === 'read' ? READ_ORDER : REVOKE_ORDER
  if (shape.op === 'approve') {
    return {
      problem: 'approve-declined',
      text: `I read a request to approve a spender. Pantessa does not build an approval on its own: when a swap, a supply or another trade needs one, the exact approval is a step of that trade and you sign it there. So ask for the trade itself. I can read or clear an allowance you already gave. ${REVOKE_ORDER}`,
      chips: [],
    }
  }
  const doing = shape.op === 'revoke' ? 'a request to clear a token allowance' : 'a question about a token allowance'
  const need = `I need three things: the token, the spender's 0x address and the chain. ${order}`
  const spender = shape.spender
  if (spender && spender.kind !== 'address') {
    const why = spender.kind === 'secret' ? 'what stands where the spender should be is 64 hex characters, which is a transaction hash or a key, not an address' : spender.kind === 'ens' || spender.kind === 'other-name' ? `the spender is written as a name (${spender.raw}), and I need the contract's 0x address` : 'the spender is not a full address (0x and 40 characters)'
    return { problem: 'spender-malformed', text: `I read ${doing}, but ${why}. ${need}`, chips: [] }
  }
  const unsupported = shape.chains.find((c) => c.id === null)
  if (unsupported) {
    return { problem: 'chain-unsupported', text: `I read ${doing} on ${unsupported.name}. That is not a chain I build on, so nothing was built. Name one of ${list(REGISTRY_CHAINS.map((c) => c.name))}.`, chips: [] }
  }
  if (!spender || shape.tokens.length === 0) {
    const missing = !spender && shape.tokens.length === 0 ? 'neither the token nor the spender' : !spender ? `no spender address${shape.spenderName ? ` (${shape.spenderName} is a name, and an allowance is given to a contract address)` : ''}` : 'no token'
    const allLine = shape.all ? ' An allowance belongs to one token and one spender, so there is no single switch for all of them: I clear them one at a time.' : ''
    return { problem: shape.all ? 'revoke-all' : 'slots-missing', text: `I read ${doing}, but ${missing}.${allLine} ${need} ${NO_APP}`, chips: [] }
  }

  const spenderAddr = spender.raw
  const picked = chainSlotById(ctx.selectedChainId)
  const chains: ChainSlot[] = shape.chains.length ? shape.chains : picked ? [picked] : REGISTRY_CHAINS.filter((c) => ['base', 'ethereum', 'arbitrum', 'optimism'].includes(c.key))
  const sentence = (token: string, chain: ChainSlot): NetChip | null => {
    const forms =
      shape.op === 'revoke'
        ? [`Revoke ${token} allowance for ${spenderAddr} on ${chain.name}`, `Revoke ${token} approval for ${spenderAddr} on ${chain.name}`]
        : [`What is my ${token} allowance for ${spenderAddr} on ${chain.name}`]
    const resume = forms.find(claims)
    if (!resume) return null
    return { label: `${shape.op === 'revoke' ? 'Revoke' : 'Read'} ${token} allowance for ${shortAddr(spenderAddr)} on ${chain.name}`, resume }
  }
  const chips = shape.tokens.slice(0, 4).flatMap((t) => chains.map((c) => sentence(t, c))).filter((c): c is NetChip => c !== null).slice(0, 4)
  if (chips.length === 0) {
    return { problem: 'unbuildable', text: `I read ${doing}: ${list(shape.tokens)} for the spender ${spender.raw}. I could not build it from this wording. Nothing was built. ${order}`, chips: [] }
  }
  if (chips.length === 1) {
    return {
      problem: 'one-reading',
      text: `I read that as **${chips[0].label}**. The full spender is ${spender.raw}. Tap it and I ${shape.op === 'revoke' ? 'read the live allowance and build the revoke for your wallet to sign' : 'read it live'}. Nothing is built yet.`,
      question: shape.op === 'revoke' ? 'Build this revoke?' : 'Read this allowance?',
      chips,
    }
  }
  return {
    problem: shape.tokens.length > 1 ? 'tokens-many' : 'chain-missing',
    text: `I read ${doing}: ${list(shape.tokens)} for the spender ${spender.raw}. ${shape.tokens.length > 1 ? 'An allowance is per token, so I take them one at a time.' : 'Which chain is the allowance on?'}`,
    question: shape.tokens.length > 1 ? 'Which one first?' : 'Which chain?',
    chips,
  }
}

// ── The layer ────────────────────────────────────────────────────────────────

export function netAnswer(shape: CoreShape, ctx: NetCtx, g: StrictGrammars = LIVE_GRAMMARS): NetAnswer {
  if (shape.hidden) {
    // Read without them, never acted on: a hidden character inside a name or
    // an address makes the sentence show one recipient and parse another.
    return {
      problem: 'hidden-characters',
      text: `I read ${shape.kind === 'send' ? 'a send' : shape.kind === 'wrap' ? `${shape.direction === 'wrap' ? 'a wrap' : 'an unwrap'}` : 'an allowance request'}, but the sentence has characters in it that do not show on screen. They can make a name or an address read differently from what you see, so I built nothing and offer no button. Type the sentence again by hand.`,
      chips: [],
    }
  }
  if (shape.kind === 'send') return sendAnswer(shape, ctx, g)
  if (shape.kind === 'wrap') return wrapAnswer(shape, ctx, g)
  return allowanceAnswer(shape, ctx, g)
}

/** The turn body for a core-shaped sentence. Never a build. */
export function netBody(shape: CoreShape, ctx: NetCtx, g: StrictGrammars = LIVE_GRAMMARS): CoreTurnBody {
  const a = netAnswer(shape, ctx, g)
  return {
    reply: `🧭 ${a.text}`,
    ...(a.chips.length ? { clarify: { question: a.question ?? 'Which one?', options: a.chips.map((c) => ({ label: c.label, resume: c.resume })) } } : {}),
    buildPath: CORE_NET_BUILD_PATH,
    coreNet: { kind: shape.kind === 'wrap' ? shape.direction : shape.kind, problem: a.problem, chips: a.chips.length },
  }
}

/** Core-shaped, and no strict grammar (or other native layer) owns it. */
function nearMissShape(message: string, opts?: { selectedChainId?: number | null }): CoreShape | null {
  const shape = detectCoreShape(message)
  if (!shape) return null
  return nativeOwnerOf(message, opts) === null ? shape : null
}

export const nearMissLayer: CoreActionLayer = {
  id: 'near-miss',
  claims: (message, opts) => nearMissShape(message, opts) !== null,
  run: async (ctx: CoreTurnCtx) => {
    const shape = nearMissShape(ctx.message, { selectedChainId: ctx.selectedChainId })
    if (!shape) return null
    const body = netBody(shape, { selectedChainId: ctx.selectedChainId, contentOrigin: ctx.contentOrigin })
    const net = body.coreNet as { kind: string; problem: string; chips: number }
    ctx.trace({
      type: 'status',
      label: `core-action net claimed the turn: a ${net.kind} no strict grammar built (${net.problem}). Answered natively with ${net.chips ? `${net.chips} chip${net.chips === 1 ? '' : 's'} the strict grammar reads back` : 'no chip'}; nothing built, the planner never saw it`,
    })
    return body
  },
}
