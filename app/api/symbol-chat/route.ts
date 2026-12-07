import { NextRequest, NextResponse } from 'next/server'
import { CROSS_SITE_REFUSAL, sameOrigin, sameOriginJson } from '@/lib/community/origin'
import { getSessionAddress } from '@/lib/auth'
import { isAdminAddress } from '@/lib/admin'
import { isInternalRun } from '@/lib/internal-run'
import { clientIpFrom } from '@/lib/turn-limits'
import { addChat, bumpAndCheckChatWrite, chatLimitReply, chatRoomFor, cleanChatBody, listChat, removeChat } from '@/lib/symbol-chat'

// The asset page's open chat (lib/symbol-chat.ts, /t/<SYMBOL>?tab=chat).
//   GET    ?symbol=            public: the room's newest messages, oldest first
//   POST   { symbol, body }    a signed-in wallet; plain text ≤500, hourly fences
//   DELETE ?id=                the message's author or an admin takes it down

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_ROOM = { error: 'That market has no chat: it is not one we chart.' } as const
const DOWN = { error: 'The chat is not answering right now. The chart and the other tabs still work.' } as const

export async function GET(req: NextRequest) {
  const room = await chatRoomFor(req.nextUrl.searchParams.get('symbol'))
  if (!room) return NextResponse.json(NO_ROOM, { status: 404 })
  try {
    const [messages, viewer] = await Promise.all([listChat(room), getSessionAddress().catch(() => null)])
    // `admin` only tells the page whether to draw Remove on other people's rows; DELETE decides for itself.
    return NextResponse.json({ symbol: room, messages, admin: isAdminAddress(viewer) }, { headers: { 'cache-control': 'no-store' } })
  } catch {
    return NextResponse.json(DOWN, { status: 503 })
  }
}

export async function POST(req: NextRequest) {
  if (!sameOriginJson(req.headers)) return NextResponse.json(CROSS_SITE_REFUSAL, { status: 403 })
  const author = await getSessionAddress().catch(() => null)
  if (!author) return NextResponse.json({ error: 'Sign in to send a message.' }, { status: 401 })
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }
  const input = (body ?? {}) as { symbol?: unknown; body?: unknown }
  const text = cleanChatBody(input.body)
  if (!text.ok) return NextResponse.json({ error: text.reason }, { status: 400 })
  const room = await chatRoomFor(input.symbol)
  if (!room) return NextResponse.json(NO_ROOM, { status: 404 })
  const tripped = await bumpAndCheckChatWrite(clientIpFrom(req.headers), author)
  if (tripped) return NextResponse.json({ error: chatLimitReply(tripped), rateGate: tripped }, { status: 429 })
  const internal = isInternalRun(req.headers, body)
  try {
    const message = await addChat(room, author, text.body, internal)
    return NextResponse.json({ message, ...(internal ? { internal: true } : {}) }, { status: 201 })
  } catch {
    return NextResponse.json(DOWN, { status: 503 })
  }
}

export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req.headers)) return NextResponse.json(CROSS_SITE_REFUSAL, { status: 403 })
  const viewer = await getSessionAddress().catch(() => null)
  if (!viewer) return NextResponse.json({ error: 'Sign in to remove a message.' }, { status: 401 })
  try {
    const r = await removeChat(req.nextUrl.searchParams.get('id'), viewer, isAdminAddress(viewer))
    if (r === 'refused') return NextResponse.json({ error: 'Only the person who wrote a message can remove it.' }, { status: 403 })
    if (r === 'gone') return NextResponse.json({ error: 'That message is already gone.' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json(DOWN, { status: 503 })
  }
}
