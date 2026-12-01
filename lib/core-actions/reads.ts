// lib/core-actions/reads.ts — wallet and chain reads Pantessa answers itself.
//
// Balance, holdings, gas price, ENS (forward and reverse) and a transaction's
// status. Each answer is a live RPC read taken during the turn, states its
// chain, and says when a chain did not answer: "I could not read X on Base
// just now" is the reply for a failed read, never a zero. No app, no planner,
// no model: the grammar is lib/own-wallet-read parseChainReadAsk (pure, shared
// with lib/ask-apps), and the I/O sits behind `ReadsIo` so the pins drive
// run() with a fake reader.
//
// Holdings reuse the Wallet panel's own reader (lib/wallet-view
// getWalletViewCached); there is no second scanner.

import { erc20Abi, formatGwei, formatUnits, getAddress } from 'viem'
import { normalize } from 'viem/ens'
import { APP_CHAINS, chainById, gasIsStable, publicClientFor } from '@/lib/chains'
import { resolveToken, tokenDecimals } from '@/lib/cow'
import { ensureTokenList } from '@/lib/token-list'
import { usdPerToken } from '@/lib/usd-probe'
import { getWalletViewCached, type WalletView } from '@/lib/wallet-view'
import {
  OWN_WALLET_SIGN_IN_REPLY,
  parseChainReadAsk,
  readNeedsOwnWallet,
  type ChainReadAsk,
  type NamedChain,
} from '@/lib/own-wallet-read'
import type { CoreActionLayer, CoreTurnBody, CoreTurnCtx } from './types'

export const READ_BUILD_PATHS = {
  balance: 'native-balance',
  holdings: 'native-holdings',
  gas: 'native-gas',
  'ens-forward': 'native-ens',
  'ens-reverse': 'native-ens',
  'tx-status': 'native-tx-status',
} as const satisfies Record<ChainReadAsk['kind'], string>

// ── The reader (I/O) ─────────────────────────────────────────────────────────

/** One token balance on one chain. `unlisted`: the token is not one we know
 *  on that chain (nothing was read). `failed`: the RPC did not answer. */
export type BalanceRead =
  | { chainId: number; status: 'ok'; amount: string; usd: number | null }
  | { chainId: number; status: 'unlisted' }
  | { chainId: number; status: 'failed' }

export type GasRead = { chainId: number; status: 'ok'; gasPriceWei: bigint; gasTokenUsd: number | null } | { chainId: number; status: 'failed' }

export type TxRead =
  | {
      chainId: number
      status: 'success' | 'reverted'
      blockNumber: bigint
      confirmations: bigint
      from: `0x${string}`
      /** null: a contract creation. */
      to: `0x${string}` | null
      /** The native value the transaction carried; null when that read failed. */
      valueWei: bigint | null
    }
  | { chainId: number; status: 'pending' }
  | { chainId: number; status: 'not-found' }
  | { chainId: number; status: 'failed' }

/** `invalid`: a typed name that does not normalize. `unsafe`: a reverse
 *  record whose name is not in ENS normal form, or that does not resolve
 *  back to the address: it is never printed. */
export type EnsRead = { status: 'ok'; value: string | null } | { status: 'invalid' } | { status: 'unsafe' } | { status: 'failed' }

export interface ReadsIo {
  balance(chainId: number, token: string, owner: `0x${string}`): Promise<BalanceRead>
  /** `fresh` only for the asker's own wallet; a typed address reads the
   *  cached view (no unmetered fresh compose on a stranger's say-so). */
  holdings(owner: `0x${string}`, opts: { fresh: boolean }): Promise<WalletView | null>
  gas(chainId: number): Promise<GasRead>
  tx(chainId: number, hash: `0x${string}`): Promise<TxRead>
  ensAddress(name: string): Promise<EnsRead>
  ensName(address: `0x${string}`): Promise<EnsRead>
}

/** Every error in a viem error's chain, by name. A not-found is chain state;
 *  anything else (timeout, 429, 5xx, a lagging node) is "could not read". */
export function errorNames(e: unknown): string[] {
  const out: string[] = []
  let cur: unknown = e
  for (let i = 0; cur && i < 8; i++) {
    const name = (cur as { name?: unknown }).name
    if (typeof name === 'string') out.push(name)
    cur = (cur as { cause?: unknown }).cause
  }
  return out
}
export const isNotFound = (e: unknown) => errorNames(e).some((n) => /^(?:TransactionReceiptNotFoundError|TransactionNotFoundError)$/.test(n))

/** The Universal Resolver's revert names anywhere in the cause chain. */
function ensErrorNames(e: unknown): string[] {
  const out: string[] = []
  let cur: unknown = e
  for (let i = 0; cur && i < 10; i++) {
    const n = (cur as { data?: { errorName?: unknown } }).data?.errorName
    if (typeof n === 'string') out.push(n)
    cur = (cur as { cause?: unknown }).cause
  }
  return out
}

/** A strict ENS read that threw: is it chain state ("there is no record")
 *  or a read that failed? Only a resolver that does not exist or does not
 *  support the record is "none". A gateway (HttpError), a resolver that
 *  errored (ResolverError), a timeout or a 429 is "failed": never reported
 *  as "no record". */
export function classifyEnsError(e: unknown): 'none' | 'failed' {
  const names = ensErrorNames(e)
  if (names.some((n) => n === 'HttpError' || n === 'ResolverError')) return 'failed'
  if (names.some((n) => /^(?:ResolverNotFound|ResolverNotContract|UnsupportedResolverProfile|ReverseAddressMismatch)$/.test(n))) return 'none'
  return 'failed'
}

/** Characters that would render as markup or break a line in a chat reply. */
const MARKUP_RE = /[\s\[\]()*`<>|#\\~]/

/** A reverse-record name is printable only when it IS its own ENS normal
 *  form and carries no markup. Nothing is stripped: a name that fails is
 *  refused whole. Pure. */
export function printableEnsName(name: string): boolean {
  if (!name || name.length > 255 || MARKUP_RE.test(name)) return false
  return safeNormalize(name) === name
}
function safeNormalize(name: string): string | null {
  try {
    return normalize(name)
  } catch {
    return null
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function retryOnce<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f()
  } catch {
    await sleep(400)
    return f()
  }
}

export const liveReadsIo: ReadsIo = {
  async balance(chainId, token, owner) {
    const chain = chainById(chainId)
    const client = publicClientFor(chainId)
    if (!chain || !client) return { chainId, status: 'failed' }
    const sym = token.toUpperCase()
    const native = sym === chain.nativeSymbol && !gasIsStable(chain)
    let address: `0x${string}` | null = null
    let decimals = 18
    if (!native) {
      await ensureTokenList(chainId).catch(() => {})
      const a = resolveToken(sym, chainId)
      // resolveToken maps ETH to WETH; a stable-gas chain (Arc) has no ETH.
      if (!a || sym === 'ETH') return { chainId, status: 'unlisted' }
      address = a as `0x${string}`
      decimals = tokenDecimals(sym, chainId) ?? -1
    }
    try {
      if (decimals < 0 && address) {
        const token = address
        decimals = Number(await retryOnce(() => client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' })))
      }
      const atoms = address
        ? await retryOnce(() => client.readContract({ address: address!, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }))
        : await retryOnce(() => client.getBalance({ address: owner }))
      const amount = formatUnits(atoms, decimals)
      let usd: number | null = null
      if (atoms > BigInt(0)) {
        const p = await usdPerToken(chainId, sym).catch(() => null)
        if (p && Number.isFinite(p.usd)) usd = Number(amount) * p.usd
      }
      return { chainId, status: 'ok', amount, usd }
    } catch {
      return { chainId, status: 'failed' }
    }
  },
  async holdings(owner, opts) {
    try {
      return (await getWalletViewCached(owner, { fresh: opts.fresh })).view
    } catch {
      return null
    }
  },
  async gas(chainId) {
    const chain = chainById(chainId)
    const client = publicClientFor(chainId)
    if (!chain || !client) return { chainId, status: 'failed' }
    try {
      const gasPriceWei = await retryOnce(() => client.getGasPrice())
      const p = gasIsStable(chain) ? { usd: 1 } : await usdPerToken(8453, 'ETH').catch(() => null)
      return { chainId, status: 'ok', gasPriceWei, gasTokenUsd: p && Number.isFinite(p.usd) ? p.usd : null }
    } catch {
      return { chainId, status: 'failed' }
    }
  },
  async tx(chainId, hash) {
    const client = publicClientFor(chainId)
    if (!client) return { chainId, status: 'failed' }
    try {
      const receipt = await client.getTransactionReceipt({ hash })
      const [head, tx] = await Promise.all([
        client.getBlockNumber().catch(() => receipt.blockNumber),
        client.getTransaction({ hash }).catch(() => null),
      ])
      return {
        chainId,
        status: receipt.status === 'success' ? 'success' : 'reverted',
        blockNumber: receipt.blockNumber,
        confirmations: head >= receipt.blockNumber ? head - receipt.blockNumber + BigInt(1) : BigInt(1),
        from: receipt.from,
        to: receipt.to ?? null,
        valueWei: tx ? tx.value : null,
      }
    } catch (e) {
      if (!isNotFound(e)) return { chainId, status: 'failed' }
    }
    try {
      await client.getTransaction({ hash })
      return { chainId, status: 'pending' }
    } catch (e) {
      return { chainId, status: isNotFound(e) ? 'not-found' : 'failed' }
    }
  },
  async ensAddress(name) {
    let normalized: string
    try {
      normalized = normalize(name)
    } catch {
      return { status: 'invalid' }
    }
    const client = publicClientFor(1)
    if (!client) return { status: 'failed' }
    try {
      // strict: a gateway or resolver error throws instead of reading as null.
      return { status: 'ok', value: await retryOnce(() => client.getEnsAddress({ name: normalized, strict: true })) }
    } catch (e) {
      return classifyEnsError(e) === 'none' ? { status: 'ok', value: null } : { status: 'failed' }
    }
  },
  async ensName(address) {
    const client = publicClientFor(1)
    if (!client) return { status: 'failed' }
    const addr = getAddress(address)
    let name: string | null
    try {
      name = await retryOnce(() => client.getEnsName({ address: addr, strict: true }))
    } catch (e) {
      return classifyEnsError(e) === 'none' ? { status: 'ok', value: null } : { status: 'failed' }
    }
    if (!name) return { status: 'ok', value: null }
    // The resolver checks the name points back but cannot normalize it. We
    // print it only in ENS normal form AND after our own forward read.
    if (!printableEnsName(name)) return { status: 'unsafe' }
    try {
      const back = await retryOnce(() => client.getEnsAddress({ name, strict: true }))
      return back && back.toLowerCase() === addr.toLowerCase() ? { status: 'ok', value: name } : { status: 'unsafe' }
    } catch (e) {
      return classifyEnsError(e) === 'none' ? { status: 'unsafe' } : { status: 'failed' }
    }
  },
}

// ── Formatting (pure) ────────────────────────────────────────────────────────

/** The Wallet panel's balance format (components/WalletPanel fmtBal). */
export function fmtBal(s: string): string {
  const n = Number(s)
  if (!Number.isFinite(n)) return s
  if (n === 0) return '0'
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 4 })
  return n.toPrecision(3).replace(/\.?0+$/, '')
}

/** The Wallet panel's dollar format. A sub-cent value says so. */
export function fmtUsd(n: number): string {
  if (n > 0 && n < 0.01) return 'under $0.01'
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const nameOf = (id: number) => chainById(id)?.name ?? `chain ${id}`
const shortHex = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const appChainNames = () => APP_CHAINS.map((c) => c.name)

/** A chain the sentence named that is not one we read. */
export function otherChainReply(name: string, what: string): string {
  return `I read ${what} on ${list(appChainNames())}. ${name} is not one of them, so there is nothing for me to read there. Name one of those chains and I'll read it.`
}

export function formatBalanceReply(token: string, whose: string, reads: BalanceRead[], named: boolean): string {
  const held = reads.filter((r): r is Extract<BalanceRead, { status: 'ok' }> => r.status === 'ok' && Number(r.amount) > 0)
  const zero = reads.filter((r) => r.status === 'ok' && !(Number(r.amount) > 0))
  const failed = reads.filter((r) => r.status === 'failed')
  if (reads.every((r) => r.status === 'unlisted')) {
    const where = named ? nameOf(reads[0]?.chainId ?? 0) : list(appChainNames())
    return `${token} is not a token I know on ${where}, so there is nothing to read. Name it by its ticker (for example USDC or ETH).`
  }
  const out: string[] = []
  if (held.length > 0) {
    out.push(`👛 ${whose} ${token}, read from the chain just now:`)
    for (const r of held) out.push(`• ${nameOf(r.chainId)}: ${fmtBal(r.amount)} ${token}${r.usd !== null ? ` (${fmtUsd(r.usd)})` : ''}`)
    if (!named && zero.length > 0) out.push(`None on ${list(zero.map((r) => nameOf(r.chainId)))}.`)
  } else if (zero.length > 0) {
    const subject = whose === 'Your' ? 'You hold' : `${whose.replace(/'s$/, '')} holds`
    out.push(`👛 ${subject} no ${token} on ${list(zero.map((r) => nameOf(r.chainId)))} (read just now).`)
  }
  for (const r of failed) out.push(`I could not read ${token} on ${nameOf(r.chainId)} just now. Ask again in a moment.`)
  return out.join('\n')
}

export function formatHoldingsReply(whose: string, view: WalletView, onlyChainId: number | null): string {
  const chains = view.chains.filter((c) => onlyChainId === null || c.id === onlyChainId)
  const held = chains.filter((c) => c.holdings.length > 0)
  const unread = chains.filter((c) => c.unread && c.holdings.length === 0)
  const out: string[] = []
  if (held.length === 0) {
    const read = chains.filter((c) => !c.unread).map((c) => c.name)
    if (read.length > 0) out.push(`👛 ${whose} wallet holds nothing on ${list(read)} (read just now).`)
  } else {
    const total = held.reduce((s, c) => s + c.totalUsd, 0)
    out.push(`👛 ${whose} wallet, read just now${total > 0 ? `: ${fmtUsd(total)} in all` : ''}.`)
    for (const c of held) {
      const shown = c.holdings.slice(0, 6).map((h) => `${fmtBal(h.balance)} ${h.symbol}${h.valueUsd != null ? ` (${fmtUsd(h.valueUsd)})` : ''}`)
      const more = c.holdings.length > 6 ? `, and ${c.holdings.length - 6} more` : ''
      out.push(`• ${c.name}: ${shown.join(', ')}${more}`)
    }
  }
  for (const c of unread) out.push(`I could not read ${c.name} just now. Ask again in a moment.`)
  if (out.length === 0) out.push('I could not read this wallet just now. Ask again in a moment.')
  return out.join('\n')
}

/** Gas in gwei, readable at any size (Base sits near 0.005 gwei). */
export function fmtGwei(wei: bigint): string {
  const n = Number(formatGwei(wei))
  if (n === 0) return '0'
  if (n >= 10) return n.toFixed(1)
  if (n >= 1) return n.toFixed(2)
  return n.toPrecision(2).replace(/\.?0+$/, '')
}

export function formatGasReply(reads: GasRead[]): string {
  const out: string[] = []
  const ok = reads.filter((r): r is Extract<GasRead, { status: 'ok' }> => r.status === 'ok')
  if (ok.length > 0) out.push(`⛽ Gas, read just now${ok.length === 1 ? ` on ${nameOf(ok[0].chainId)}` : ''}:`)
  for (const r of ok) {
    const chain = chainById(r.chainId)
    const stable = chain ? gasIsStable(chain) : false
    // A plain native send is 21,000 gas.
    const costUnits = Number(formatUnits(r.gasPriceWei * BigInt(21000), 18))
    const cost = r.gasTokenUsd !== null ? fmtUsd(costUnits * r.gasTokenUsd) : `${fmtBal(String(costUnits))} ${stable ? 'USDC' : 'ETH'}`
    const costs = cost.startsWith('under ') ? `costs ${cost}` : `costs about ${cost}`
    out.push(`• ${nameOf(r.chainId)}: ${fmtGwei(r.gasPriceWei)} gwei${stable ? ' (paid in USDC)' : ''}. A plain send ${costs}.`)
  }
  for (const r of reads) if (r.status === 'failed') out.push(`I could not read gas on ${nameOf(r.chainId)} just now. Ask again in a moment.`)
  return out.join('\n')
}

/** Said under every confirmed transaction: "confirmed" is not "paid". */
export const NOT_A_RECEIPT =
  'Confirmed only means the transaction ran. It says nothing about token transfers inside it: I did not decode it, so check the record below for what it moved.'

/** Who sent it, to what, and the native value it carried. */
export function txParties(t: Extract<TxRead, { status: 'success' | 'reverted' }>): string {
  const chain = chainById(t.chainId)
  const sym = chain?.nativeSymbol ?? 'ETH'
  const to = t.to ? getAddress(t.to) : 'a new contract (a deployment)'
  const value = t.valueWei === null ? `I could not read the ${sym} value it carried just now` : `it carried ${fmtBal(formatUnits(t.valueWei, 18))} ${sym}`
  return `From ${getAddress(t.from)} to ${to}; ${value}.`
}

export function formatTxReply(hash: string, reads: TxRead[]): { reply: string; found: TxRead | null } {
  const hit = reads.find((r) => r.status === 'success' || r.status === 'reverted') ?? reads.find((r) => r.status === 'pending') ?? null
  const link = (id: number) => (chainById(id)?.explorerTx ? `\n${chainById(id)!.explorerTx}${hash}` : '')
  const block = (n: bigint) => n.toLocaleString('en-US')
  if (hit && hit.status === 'success') {
    const conf = hit.confirmations === BigInt(1) ? '1 confirmation' : `${block(hit.confirmations)} confirmations`
    return { found: hit, reply: `✅ ${shortHex(hash)} is confirmed on ${nameOf(hit.chainId)}: block ${block(hit.blockNumber)}, ${conf} (read just now).\n${txParties(hit)}\n${NOT_A_RECEIPT}${link(hit.chainId)}` }
  }
  if (hit && hit.status === 'reverted') {
    return { found: hit, reply: `❌ ${shortHex(hash)} failed on ${nameOf(hit.chainId)}: it reverted in block ${block(hit.blockNumber)}. Nothing it tried to do happened; only the gas fee was paid.\n${txParties(hit)}${link(hit.chainId)}` }
  }
  if (hit && hit.status === 'pending') {
    return { found: hit, reply: `⏳ ${shortHex(hash)} is pending on ${nameOf(hit.chainId)}: the network has it, but it is not in a block yet. Ask again in a few seconds.${link(hit.chainId)}` }
  }
  const searched = reads.filter((r) => r.status === 'not-found').map((r) => nameOf(r.chainId))
  const failed = reads.filter((r) => r.status === 'failed').map((r) => nameOf(r.chainId))
  const out: string[] = []
  if (searched.length > 0) out.push(`🔎 I did not find ${shortHex(hash)} on ${list(searched)} just now. If it was sent a moment ago, ask again in a few seconds. If it was on another chain, name the chain.`)
  if (failed.length > 0) out.push(`I could not read ${list(failed)} just now, so it may be there. Ask again in a moment.`)
  return { found: null, reply: out.join('\n') }
}

export function formatEnsForwardReply(name: string, r: EnsRead): string {
  if (r.status === 'invalid') return `${name} is not a valid ENS name. Check the spelling and ask again.`
  if (r.status !== 'ok') return `I could not read ENS just now, so I can't say where ${name} points. Ask again in a moment.`
  if (!r.value) return `${name} has no address record on ENS (read just now).`
  return `🔎 ${name} points to ${r.value} (ENS, read just now).`
}

export function formatEnsReverseReply(address: string, r: EnsRead): string {
  if (r.status === 'unsafe' || (r.status === 'ok' && r.value && !printableEnsName(r.value))) {
    return `${getAddress(address)} has no valid primary ENS name (read just now). Its record names something that is not a well-formed ENS name, or that does not point back to this address, so I won't show it.`
  }
  if (r.status !== 'ok') return `I could not read ENS just now, so I can't say which name ${shortHex(address)} uses. Ask again in a moment.`
  if (!r.value) return `${getAddress(address)} has no primary ENS name set (read just now).`
  return `🔎 ${getAddress(address)} is ${r.value} (its primary ENS name, read just now).`
}

// ── The layer ────────────────────────────────────────────────────────────────

const named = (c: NamedChain): number | null => (c.kind === 'app' ? c.chainId : null)

export function makeReadsLayer(io: ReadsIo): CoreActionLayer {
  return {
    id: 'reads',
    claims: (message) => parseChainReadAsk(message) !== null,
    async run(ctx: CoreTurnCtx): Promise<CoreTurnBody | null> {
      const ask = parseChainReadAsk(ctx.message)
      if (!ask) return null
      const buildPath = READ_BUILD_PATHS[ask.kind]
      const answer = (reply: string, extra: Record<string, unknown> = {}): CoreTurnBody => ({ reply, buildPath, ...extra })
      ctx.trace({ type: 'status', label: `core read (${ask.kind}): answered from live chain reads, no app and no planner` })

      if ('chain' in ask && ask.chain.kind === 'other') {
        const what = ask.kind === 'gas' ? 'gas' : ask.kind === 'tx-status' ? 'transactions' : 'balances'
        return answer(otherChainReply(ask.chain.name, what))
      }

      if (ask.kind === 'gas') {
        const one = named(ask.chain) ?? ctx.selectedChainId
        const ids = one !== null && chainById(one) ? [one] : APP_CHAINS.map((c) => c.id)
        return answer(formatGasReply(await Promise.all(ids.map((id) => io.gas(id)))))
      }

      if (ask.kind === 'tx-status') {
        const one = named(ask.chain)
        // Chain named: that chain. Otherwise every registry chain, the picker's first.
        const ids = one !== null ? [one] : APP_CHAINS.map((c) => c.id).sort((a, b) => Number(b === ctx.selectedChainId) - Number(a === ctx.selectedChainId))
        const { reply, found } = formatTxReply(ask.hash, await Promise.all(ids.map((id) => io.tx(id, ask.hash))))
        return answer(reply, found ? { txStatus: { hash: ask.hash, chainId: found.chainId, status: found.status } } : {})
      }

      if (ask.kind === 'ens-forward') return answer(formatEnsForwardReply(ask.name, await io.ensAddress(ask.name)))
      if (ask.kind === 'ens-reverse') return answer(formatEnsReverseReply(ask.address, await io.ensName(ask.address)))

      // Balance and holdings: whose wallet?
      let owner: `0x${string}`
      let whose = 'Your'
      if (readNeedsOwnWallet(ask)) {
        if (!ctx.walletAddress || !/^0x[0-9a-fA-F]{40}$/.test(ctx.walletAddress)) {
          return answer(OWN_WALLET_SIGN_IN_REPLY, { connectWallet: true, connectAsk: ctx.message, connectLabel: 'Sign in to see your wallet' })
        }
        owner = getAddress(ctx.walletAddress)
      } else if (ask.owner.kind === 'address') {
        owner = getAddress(ask.owner.address)
        whose = `${shortHex(owner)}'s`
      } else if (ask.owner.kind === 'ens') {
        const r = await io.ensAddress(ask.owner.name)
        if (r.status !== 'ok' || !r.value) return answer(formatEnsForwardReply(ask.owner.name, r))
        owner = getAddress(r.value)
        whose = `${ask.owner.name}'s`
      } else {
        return null
      }

      if (ask.kind === 'holdings') {
        const view = await io.holdings(owner, { fresh: readNeedsOwnWallet(ask) })
        if (!view) return answer('I could not read this wallet just now. Ask again in a moment.')
        return answer(formatHoldingsReply(whose, view, named(ask.chain)))
      }

      const one = named(ask.chain)
      const ids = one !== null ? [one] : APP_CHAINS.map((c) => c.id)
      const reads = await Promise.all(ids.map((id) => io.balance(id, ask.token, owner)))
      return answer(formatBalanceReply(ask.token, whose, reads, one !== null))
    },
  }
}

export const readsLayer: CoreActionLayer = makeReadsLayer(liveReadsIo)
