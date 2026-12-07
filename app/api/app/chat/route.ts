import { NextRequest, NextResponse } from 'next/server'
import { appError, getDevice, isJsonContentType } from '@/lib/app-device'
import { isAdminAddress } from '@/lib/admin'
import { isInternalRun } from '@/lib/internal-run'
import { clientIpFrom } from '@/lib/turn-limits'
import { addChat, bumpAndCheckChatWrite, chatRoomFor, cleanChatBody, removeChat } from '@/lib/symbol-chat'

// The asset chat from the iPhone app (2026-12-07). Bearer yfa_ ONLY.
//   POST   { symbol, body }   one message in that market's room, as the phone's account
//   DELETE ?id=               the message's author (or an admin) takes it down
// The room is read at GET /api/symbol-chat, which is public and takes no token.
//
// This is the ONE thing a phone's token may write (lib/app-device.ts). It is
// the same store, the same text rules and the same hourly fences as the site's
// own route (lib/symbol-chat.ts): a phone and a browser on one wallet share one
// `sc:w:` window. No cookie is read here, so there is no cross-site door to
// close; a session or a `yf_` key is simply not a device and answers 401.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'no-store' }

export async function POST(req: NextRequest) {
  const device = await getDevice(req)
  if (!device) return NextResponse.json(appError('unauthorized'), { status: 401, headers: NO_STORE })
  if (!isJsonContentType(req.headers.get('content-type'))) return NextResponse.json(appError('bad_request'), { status: 400, headers: NO_STORE })
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(appError('bad_request'), { status: 400, headers: NO_STORE })
  }
  const input = (body ?? {}) as { symbol?: unknown; body?: unknown }
  const text = cleanChatBody(input.body)
  if (!text.ok) return NextResponse.json({ ...appError('bad_request'), message: text.reason }, { status: 400, headers: NO_STORE })
  const room = await chatRoomFor(input.symbol)
  if (!room) return NextResponse.json(appError('not_found'), { status: 404, headers: NO_STORE })
  const tripped = await bumpAndCheckChatWrite(clientIpFrom(req.headers), device.address)
  if (tripped) return NextResponse.json({ ...appError('rate_limited'), rateGate: tripped }, { status: 429, headers: NO_STORE })
  const internal = isInternalRun(req.headers, body)
  try {
    const message = await addChat(room, device.address, text.body, internal)
    return NextResponse.json({ message, ...(internal ? { internal: true } : {}) }, { status: 201, headers: NO_STORE })
  } catch {
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE })
  }
}

export async function DELETE(req: NextRequest) {
  const device = await getDevice(req)
  if (!device) return NextResponse.json(appError('unauthorized'), { status: 401, headers: NO_STORE })
  try {
    const r = await removeChat(req.nextUrl.searchParams.get('id'), device.address, isAdminAddress(device.address))
    // 403 would read as "this phone was removed" in the app; a message that is not yours is a 404 there.
    if (r !== 'ok') return NextResponse.json(appError('not_found'), { status: 404, headers: NO_STORE })
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch {
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE })
  }
}
