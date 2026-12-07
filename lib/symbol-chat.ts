// The asset page's open chat — /t/<SYMBOL>?tab=chat (2026-12-07).
//
// One room per market. Anyone reads it, signed in or not; a signed-in wallet
// writes. It is the forum's UGC posture (lib/chart-posts) with nothing added:
//   - text only: a message is a plain string, control and invisible characters
//     stripped, capped at 500; the tab renders it as a text node. No markdown,
//     no HTML, and a URL in a message is never a link.
//   - no display names: an author is a short 0x or the @handle the wallet
//     claimed (creator_handles), never something typed.
//   - spam: per-wallet and per-IP hourly windows on the unsigned_turn_windows
//     bucket (`sc:` keys), loopback exempt, fail-open.
//   - a message is taken down by its author or an admin (`removed_at`); a
//     removed row is never read again.
//   - public reads fence is_internal:false, so a harness run never shows.
//
// A room is keyed by the chart pair's own symbol, so `/t/weth` and `/t/ETH`
// are one room and a symbol the site does not chart has none.

import prisma from '@/lib/db'
import { resolveChartPair } from '@/lib/charts'
import { mintSlug } from '@/lib/intent-links'
import { hashIp, hourStartUTC } from '@/lib/turn-limits'
import { authorLabel, cleanText, decideWriteLimit, handlesFor } from '@/lib/chart-posts'
import { CHAT_BODY_MAX, canRemoveChat, type ChatMessage } from '@/lib/symbol-chat-shared'

export { CHAT_BODY_MAX, canRemoveChat, mergeChat, type ChatMessage } from '@/lib/symbol-chat-shared'

/** What one read returns: the newest messages, oldest first. */
export const CHAT_PAGE = 100
export const CHAT_WALLET_HOURLY_CAP = 120
export const CHAT_IP_HOURLY_CAP = 300

const CHAT_ID_RE = /^[a-z0-9]{6,16}$/

// ── pure helpers (harness-pinned) ────────────────────────────────────────────

export type ChatBodyVerdict = { ok: true; body: string } | { ok: false; reason: string }

/** One message: plain text, one paragraph (a chat line, so newlines fold to spaces). */
export function cleanChatBody(raw: unknown): ChatBodyVerdict {
  if (typeof raw !== 'string') return { ok: false, reason: 'A message is plain text.' }
  if (raw.length > CHAT_BODY_MAX) return { ok: false, reason: `A message is capped at ${CHAT_BODY_MAX} characters.` }
  const body = cleanText(raw, CHAT_BODY_MAX).replace(/\s*\n\s*/g, ' ')
  if (body.length < 1) return { ok: false, reason: 'Say something.' }
  return { ok: true, body }
}

export function chatLimitReply(scope: 'ip' | 'wallet'): string {
  return scope === 'wallet' ? 'That is a lot of messages from one wallet in an hour. The chat reopens for you within the hour.' : 'This connection has hit the hourly message cap. It reopens within the hour.'
}

// ── the room ─────────────────────────────────────────────────────────────────

/** The room's key for a symbol as typed, or null when the site does not chart it. */
export async function chatRoomFor(symbolRaw: unknown): Promise<string | null> {
  if (typeof symbolRaw !== 'string' || symbolRaw.length < 1 || symbolRaw.length > 32) return null
  const pair = await resolveChartPair(symbolRaw).catch(() => null)
  return pair?.symbol ?? null
}

// ── fence (DB, fail-open) ────────────────────────────────────────────────────

export async function bumpAndCheckChatWrite(ip: string | null, wallet: string): Promise<'ip' | 'wallet' | null> {
  if (!ip) return null
  const keys = [`sc:i:${hashIp(ip)}`, `sc:w:${wallet.toLowerCase()}`]
  try {
    const windowStart = hourStartUTC()
    const counts = await prisma.$queryRaw<{ key: string; count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      SELECT unnest(${keys}::text[]), ${windowStart}, 1
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING key, count
    `
    return decideWriteLimit(counts.map((c) => ({ key: c.key, count: Number(c.count) })), { ip: CHAT_IP_HOURLY_CAP, wallet: CHAT_WALLET_HOURLY_CAP })
  } catch {
    return null
  }
}

// ── reads and writes ─────────────────────────────────────────────────────────

type Row = { id: string; author: string; body: string; createdAt: Date }

async function decorate(rows: Row[]): Promise<ChatMessage[]> {
  const handles = await handlesFor(rows.map((r) => r.author))
  return rows.map((r) => ({ id: r.id, author: r.author, authorLabel: authorLabel(r.author, handles.get(r.author)), body: r.body, at: r.createdAt.getTime() }))
}

/** The room's newest messages, oldest first. */
export async function listChat(room: string): Promise<ChatMessage[]> {
  const rows = await prisma.symbolChatMessage.findMany({
    where: { symbol: room, isInternal: false, removedAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: CHAT_PAGE,
    select: { id: true, author: true, body: true, createdAt: true },
  })
  return decorate(rows.reverse())
}

export async function addChat(room: string, author: string, body: string, isInternal: boolean): Promise<ChatMessage> {
  const row = await prisma.symbolChatMessage.create({
    data: { id: mintSlug(10), symbol: room, author: author.toLowerCase(), body, isInternal },
    select: { id: true, author: true, body: true, createdAt: true },
  })
  const [message] = await decorate([row])
  return message
}

/** Take a message down. 'gone' covers an id that never existed and one already removed. */
export async function removeChat(id: unknown, viewer: string, viewerIsAdmin: boolean): Promise<'ok' | 'gone' | 'refused'> {
  if (typeof id !== 'string' || !CHAT_ID_RE.test(id)) return 'gone'
  const row = await prisma.symbolChatMessage.findUnique({ where: { id }, select: { author: true, removedAt: true } })
  if (!row || row.removedAt) return 'gone'
  if (!canRemoveChat(row, viewer, viewerIsAdmin)) return 'refused'
  await prisma.symbolChatMessage.update({ where: { id }, data: { removedAt: new Date() } })
  return 'ok'
}
