// lib/core-actions/types.ts — the contract every core chain action layer meets.
//
// A CORE CHAIN ACTION is something a wallet can do with no app in between:
// send a token, wrap or unwrap ETH, set or clear an allowance, read its own
// balances. Pantessa builds these itself. They must behave the same whatever
// MCP servers the turn arrived with, so nothing in this folder may read the
// working set: a layer sees the sentence, the wallet, the picked chain and
// the content origin, and nothing else.
//
// The send layer is older than this folder and lives in lib/transfer-exec.ts
// (its route block sits just above the hook that runs these layers).

import type { ContentOrigin } from '@/lib/content-origin'

export interface CoreTurnCtx {
  /** The user's sentence, exactly as typed. */
  message: string
  /** The connected wallet (client-asserted, checksummed) or undefined. */
  walletAddress?: string
  /** The SIWE session's address, or null. The ONLY proof of who is asking:
   *  a layer that shows something private to a wallet (its answers balance)
   *  keys on this and never on `walletAddress`. Never the embed host's. */
  sessionAddress?: string | null
  /** The chain picker's selection, sanitized by the route; null when unset. */
  selectedChainId: number | null
  /** 'first-party' | 'link' | 'embed'. A layer that moves value to, or grants
   *  rights to, an address the sentence names must fence third-party origins. */
  contentOrigin: ContentOrigin
  /** One engine-pane trace line (same shape the route's nativeTrace takes). */
  trace: (event: unknown) => void
}

/** The JSON body of the chat turn. `buildPath` is required: it is how the
 *  harness, the matrix drive and the telemetry tell which layer answered. */
export type CoreTurnBody = Record<string, unknown> & { reply: string; buildPath: string }

export interface CoreActionLayer {
  id: 'wrap' | 'allowance' | 'reads' | 'answers' | 'near-miss'
  /** Pure and cheap: is this sentence this layer's to answer? A layer that
   *  claims a sentence MUST answer it in run() (a build, a named problem, or
   *  a connect door) and never pass it on to the planner. */
  claims(message: string, opts?: { selectedChainId?: number | null }): boolean
  /** The turn's body, or null when claims() is false. */
  run(ctx: CoreTurnCtx): Promise<CoreTurnBody | null>
}
