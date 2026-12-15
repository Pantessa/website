// ───────────────────────────────────────────────────────────
//  /api/voice/transcribe — the mic's ears (lib/voice-transcribe).
//
//  GET  → { on }. The mic asks once which engine to use: this route, or
//         the browser's own recognizer where the route is off.
//  POST → { text }. The body is the recording itself (audio/webm, audio/mp4
//         …), at most 20 seconds. It is forwarded to the transcription
//         model with the tickers to listen for and the words come back.
//
//  Nothing is stored and nothing is logged: not the audio, not the words.
//  The words become an ordinary ask on the caller's side, and every money
//  outcome of an ask still ends at the wallet signature.
//
//  Open to signed-out visitors like the mic itself, so it is fenced in
//  order of cost: content type and size before any read, the automated-
//  browser wall, an hourly window per address, then a daily fuse across
//  all callers (the bound on what a proxy pool can spend).
// ───────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { bumpFuse } from '@/lib/inference-fuse'
import { automatedCaller } from '@/lib/markets-ai-fence'
import {
  VOICE_MAX_BYTES,
  VOICE_MIN_BYTES,
  VOICE_WALL_BOT,
  VOICE_WALL_LIMIT,
  VOICE_WALL_RESTING,
  bumpAndCheckVoice,
  transcribeAudio,
  voiceAudioKind,
  voiceLanguage,
  voiceTranscribeOn,
} from '@/lib/voice-transcribe'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const noStore = { 'cache-control': 'no-store' }

export async function GET() {
  return NextResponse.json({ on: voiceTranscribeOn() }, { headers: { 'cache-control': 'public, max-age=300' } })
}

export async function POST(req: NextRequest) {
  if (!voiceTranscribeOn()) return NextResponse.json({ error: 'off' }, { status: 503, headers: noStore })

  const kind = voiceAudioKind(req.headers.get('content-type'))
  if (!kind) return NextResponse.json({ error: 'type' }, { status: 415, headers: noStore })
  const declared = Number(req.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > VOICE_MAX_BYTES) return NextResponse.json({ error: 'size' }, { status: 413, headers: noStore })

  if (automatedCaller(req.headers)) return NextResponse.json({ error: 'bot', message: VOICE_WALL_BOT }, { status: 429, headers: noStore })
  if (await bumpAndCheckVoice(req.headers)) return NextResponse.json({ error: 'limit', message: VOICE_WALL_LIMIT }, { status: 429, headers: noStore })

  let bytes: ArrayBuffer
  try {
    bytes = await req.arrayBuffer()
  } catch {
    return NextResponse.json({ error: 'body' }, { status: 400, headers: noStore })
  }
  if (bytes.byteLength > VOICE_MAX_BYTES) return NextResponse.json({ error: 'size' }, { status: 413, headers: noStore })
  // A header and no speech: no words, and no model call spent on it.
  if (bytes.byteLength < VOICE_MIN_BYTES) return NextResponse.json({ text: '' }, { headers: noStore })

  if (await bumpFuse('voice')) return NextResponse.json({ error: 'resting', message: VOICE_WALL_RESTING }, { status: 429, headers: noStore })

  const out = await transcribeAudio(bytes, kind, voiceLanguage(req.headers.get('x-voice-lang')))
  if (!out.ok) return NextResponse.json({ error: out.reason }, { status: out.reason === 'timeout' ? 504 : 502, headers: noStore })
  return NextResponse.json({ text: out.text }, { headers: noStore })
}
