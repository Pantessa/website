// The dry-run gate shared by POST /api/tx/refresh and POST /api/swap/build
// (moved out of the refresh route, squad app-transact; behaviour unchanged).
//
// Dry-run a built tx before offering it. A tx that reverts at estimation
// must NEVER reach the wallet: MetaMask's estimate fails too and its fee
// display falls back to the block gas limit — which Arbitrum-family chains
// report as the 2^50 sentinel, painting a "$32M network fee" dead-end (the
// 2026-07-14 AAPL incident). Returns null when the tx may be offered: it
// estimates clean, or the RPC never answered — that is NOT chain evidence
// (the 2026-09-08 SPY withhold), and the calldata's own slippage bound still
// protects the fill. Otherwise the body the caller should answer: `pending`
// for a node that hasn't indexed a just-confirmed approval, `blocked` for a
// real revert or an unfunded gas account. Every non-clean verdict is logged
// with the node's own words.
import { chainById, publicClientFor } from '@/lib/chains'
import { dryRunTx, isAllowanceLag } from '@/lib/dry-run'

export type DryRunGateBody =
  | { pending: true; note: string }
  | { blocked: true; blockKind: 'execution'; reasons: string }

export async function dryRunGateBody(
  chainId: number,
  from: string,
  tx: { to: string; data: string; value: string },
  what: 'swap' | 'bridge' | 'approval',
  kind: string,
  tag = '[tx/refresh]',
): Promise<DryRunGateBody | null> {
  const client = publicClientFor(chainId)
  if (!client) return null
  const chainName = chainById(chainId)?.name ?? `chain ${chainId}`
  const verdict = await dryRunTx(client, { from, ...tx }, { chainName, gasSymbol: chainById(chainId)?.nativeSymbol })
  if (verdict.kind === 'clean') return null
  if (verdict.kind === 'unavailable') {
    console.warn(`${tag} dry-run unavailable — offering the slippage-bounded tx`, JSON.stringify({ kind, chainId, detail: verdict.detail.slice(0, 300) }))
    return null
  }
  if (verdict.kind === 'revert' && isAllowanceLag(verdict.reason)) {
    // The builder just read the allowance on-chain; a node that reverts on
    // it hasn't indexed the approval yet — the card waits and retries.
    console.warn(`${tag} dry-run allowance lag — retry`, JSON.stringify({ kind, chainId, raw: verdict.raw.slice(0, 200) }))
    return { pending: true, note: 'allowance not visible to the chain node yet' }
  }
  const reasons =
    verdict.kind === 'no-gas'
      ? `${verdict.reason} — send a little ETH there, then reopen this step`
      : `the rebuilt ${what} would revert on-chain (${verdict.reason.slice(0, 200)})`
  console.warn(`${tag} withheld`, JSON.stringify({ kind, chainId, verdict: verdict.kind, raw: verdict.raw.slice(0, 200) }))
  return { blocked: true, blockKind: 'execution', reasons }
}
