// Past chats, as the chat itself lists them (2026-12-16, Nate: "put chats
// back in so users can see their past chats"). The desktop column lost its
// CHATS seat on 12-10 (it opened the same /chat as APPS), which left a
// desktop visitor no way back to an older thread. The list now lives where
// the conversation is: the dock's header button and its empty state
// (components/apps/DockHistory), and the full-width chat's toolbar.
//
// Pure: the order, the short list and the words for "when". Pinned in
// scripts/apps-dock-pins.ts.

export interface HistoryChat {
  id: string
  title: string
  createdAt: string
  updatedAt?: string
}

/** When a chat last moved: its newest message, else its birth. 0 if unreadable. */
export function chatTime(c: Pick<HistoryChat, 'createdAt' | 'updatedAt'>): number {
  const t = Date.parse(c.updatedAt ?? c.createdAt)
  return Number.isFinite(t) ? t : 0
}

/** Newest first. Chats that tie keep the order they came in. */
export function sortedChats<T extends HistoryChat>(chats: readonly T[]): T[] {
  return chats
    .map((c, i) => ({ c, i, t: chatTime(c) }))
    .sort((a, b) => b.t - a.t || a.i - b.i)
    .map((x) => x.c)
}

/** How many past chats the dock's empty state offers before "All chats". */
export const RECENT_CHATS = 3

/** The newest chats that are not the one on screen. */
export function recentChats<T extends HistoryChat>(chats: readonly T[], currentId: string | null, n = RECENT_CHATS): T[] {
  return sortedChats(chats.filter((c) => c.id !== currentId)).slice(0, n)
}

/** A row's title. A thread with no words of its own still needs a name. */
export function chatTitle(title: string | null | undefined): string {
  const t = (title ?? '').trim()
  return t && t.toLowerCase() !== 'new chat' ? t : 'Untitled chat'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "now" · "12m" · "3h" · "4d" · "Nov 12" · "Nov 12, 2025". Short enough to
 *  sit at the end of a row; a date once "days ago" stops meaning anything. */
export function chatWhen(iso: string | undefined, now: number): string {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, Math.floor((now - t) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86_400) return `${Math.floor(s / 3600)}h`
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d`
  const d = new Date(t)
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`
  return d.getFullYear() === new Date(now).getFullYear() ? day : `${day}, ${d.getFullYear()}`
}

/** The same moment in full, for a row's tooltip and a screen reader. */
export function chatWhenLong(iso: string | undefined): string {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return ''
  const d = new Date(t)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} at ${hh}:${mm}`
}
