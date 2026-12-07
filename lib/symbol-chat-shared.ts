// The asset page's open chat: what the browser and the server both read
// (lib/symbol-chat.ts holds the store and must never reach a client bundle).

export const CHAT_BODY_MAX = 500

export interface ChatMessage {
  id: string
  author: string
  authorLabel: string
  body: string
  /** Unix milliseconds. */
  at: number
}

/** Who may take a message down: its author, or an admin. */
export function canRemoveChat(message: { author: string }, viewer: string | null, viewerIsAdmin: boolean): boolean {
  if (!viewer) return false
  return viewerIsAdmin || message.author === viewer.toLowerCase()
}

/** Messages a poll brought back, folded into what is on screen: no row twice, oldest first, a removed row gone. */
export function mergeChat(shown: ChatMessage[], fresh: ChatMessage[], opts: { replace?: boolean } = {}): ChatMessage[] {
  const byId = new Map<string, ChatMessage>()
  if (!opts.replace) for (const m of shown) byId.set(m.id, m)
  for (const m of fresh) byId.set(m.id, m)
  return [...byId.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}
