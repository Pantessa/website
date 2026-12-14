// AUTO TRADES from the chat (squad hyper, lane `auto`). The chat route calls
// this before every other money layer; null means "not an auto trade ask".
// The seat: the route's call site is fixed; this lane fills the body.

import type { McpServer } from '@/lib/store'

export interface HlAutoChatInput {
  message: string
  walletAddress: string | null | undefined
  /** True when the session owns the asserted wallet (lib/chat-mutation-gate). */
  walletProven: boolean
  activeServers: McpServer[]
  internalRun: boolean
  trace: (event: unknown) => void
}

/** The whole JSON body of the chat reply, or null to let the turn fall through. */
export async function hlAutoChatTurn(_input: HlAutoChatInput): Promise<Record<string, unknown> | null> {
  return null
}
