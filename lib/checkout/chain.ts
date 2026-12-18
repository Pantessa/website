// lib/checkout/chain.ts — did the money really arrive (2026-12-18).
//
// A merchant is never told "paid" on a facilitator's word alone. After a settle is reported, the transaction is read
// from the chain (the lib/receipt-verify approach) and must show BOTH:
//   · USDC's AuthorizationUsed(payer, nonce): this transaction spent THIS order's authorization, not some other
//     payment between the same two wallets;
//   · a USDC Transfer from the payer to the order's payee for at least the order's amount.
import { decodeEventLog, parseAbi, type Log, type PublicClient } from 'viem'
import { publicClientFor } from '@/lib/chains'
import { chainIdOf } from '@/lib/crypto-pay/spec'

export const USDC_EVENTS = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)',
  'event AuthorizationCanceled(address indexed authorizer, bytes32 indexed nonce)',
  'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
])

export interface Expect {
  network: string
  asset: string
  payer: string
  payee: string
  amountAtomic: string
  nonce: string
}

/** Pure: whether a mined transaction's logs prove this order's payment. */
export function receiptProves(receipt: { status: string; logs: readonly Pick<Log, 'address' | 'data' | 'topics'>[] }, e: Expect): boolean {
  if (receipt.status !== 'success') return false
  const asset = e.asset.toLowerCase()
  let used = false
  let moved = BigInt(0)
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== asset) continue
    try {
      const ev = decodeEventLog({ abi: USDC_EVENTS, data: log.data, topics: log.topics })
      if (ev.eventName === 'AuthorizationUsed' && ev.args.authorizer.toLowerCase() === e.payer.toLowerCase() && ev.args.nonce.toLowerCase() === e.nonce.toLowerCase()) used = true
      if (ev.eventName === 'Transfer' && ev.args.from.toLowerCase() === e.payer.toLowerCase() && ev.args.to.toLowerCase() === e.payee.toLowerCase()) moved += ev.args.value
    } catch {
      // Not one of the two events.
    }
  }
  return used && moved >= BigInt(e.amountAtomic)
}

export type Proof = 'yes' | 'no' | 'unknown'

/** Read the transaction and judge it. `unknown`: not mined yet or the node did not answer; ask again later. */
export async function confirmOnChain(txHash: string, e: Expect, waitMs = 20_000, client: PublicClient | null = publicClientFor(chainIdOf(e.network))): Promise<Proof> {
  if (!client || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return 'unknown'
  try {
    const receipt = waitMs > 0 ? await client.waitForTransactionReceipt({ hash: txHash as `0x${string}`, timeout: waitMs, pollingInterval: 1_500 }) : await client.getTransactionReceipt({ hash: txHash as `0x${string}` })
    return receiptProves(receipt, e) ? 'yes' : 'no'
  } catch {
    return 'unknown'
  }
}

export type NonceFate =
  /** The authorization was spent by this transaction. */
  | { kind: 'used'; txHash: string }
  /** The nonce is unspent on chain. */
  | { kind: 'unused' }
  /** An AuthorizationCanceled log was found: its signer cancelled it. */
  | { kind: 'cancelled' }
  /** Not readable, or spent with neither log found yet (a lagging node): decide nothing. */
  | { kind: 'unknown' }

/**
 * What became of an authorization whose settle nobody confirmed. A spent nonce alone proves nothing (the signer can
 * cancel one), so a spent nonce is followed to its log: AuthorizationUsed names the transaction, AuthorizationCanceled
 * says it was cancelled, and NEITHER is `unknown`, never a guess (the state and the logs can be answered by two nodes).
 * Everything is read as of one block. The log search is tried in one call, then in ten-block windows (a free-tier
 * node caps eth_getLogs at ten blocks), over the minutes the authorization could live.
 */
export async function fateOfNonce(e: Expect, fromUnix: number, toUnix: number, client: PublicClient | null = publicClientFor(chainIdOf(e.network))): Promise<NonceFate> {
  if (!client) return { kind: 'unknown' }
  try {
    const latest = await client.getBlock()
    const spent = await client.readContract({ address: e.asset as `0x${string}`, abi: USDC_EVENTS, functionName: 'authorizationState', args: [e.payer as `0x${string}`, e.nonce as `0x${string}`], blockNumber: latest.number })
    if (!spent) return { kind: 'unused' }
    // Base makes a block every two seconds.
    const at = (unix: number) => latest.number - BigInt(Math.max(0, Math.ceil((Number(latest.timestamp) - unix) / 2)))
    const from = at(fromUnix - 120)
    const to = toUnix + 120 >= Number(latest.timestamp) ? latest.number : at(toUnix + 120)
    const args = { authorizer: e.payer as `0x${string}`, nonce: e.nonce as `0x${string}` }
    const find = async (event: (typeof USDC_EVENTS)[1] | (typeof USDC_EVENTS)[2]): Promise<string | null> => {
      const search = (fromBlock: bigint, toBlock: bigint) => client.getLogs({ address: e.asset as `0x${string}`, event, args, fromBlock, toBlock })
      let logs: Awaited<ReturnType<typeof search>> = []
      try {
        logs = await search(from, to)
      } catch {
        for (let lo = from; lo <= to && logs.length === 0; lo += BigInt(100)) {
          const batch: Promise<typeof logs>[] = []
          for (let w = lo; w < lo + BigInt(100) && w <= to; w += BigInt(10)) batch.push(search(w, w + BigInt(9) > to ? to : w + BigInt(9)))
          logs = (await Promise.all(batch)).flat()
        }
      }
      return logs.find((l) => l.transactionHash)?.transactionHash?.toLowerCase() ?? null
    }
    const usedIn = await find(USDC_EVENTS[1])
    if (usedIn) return { kind: 'used', txHash: usedIn }
    return (await find(USDC_EVENTS[2])) ? { kind: 'cancelled' } : { kind: 'unknown' }
  } catch {
    return { kind: 'unknown' }
  }
}
