// Server transcription for the mic (2026-12-15). The browser's own speech
// recognizer (Web Speech API) was the weak part of the voice door: it heard
// "open the HYPE chart" as "pipe chart", it knows no tickers, it behaves
// differently in every browser and Firefox has none. The mic now records the
// ask and POST /api/voice/transcribe turns it into text with a transcription
// model that is handed the tickers to listen for. Measured on synthetic
// speech the day this was written: "Open the hike chart." without the
// keywords, "Open the HYPE chart." with them.
//
// What this module holds: the switch, the limits, the keyword list and the
// one upstream call. Nothing here stores audio or text. The route reads the
// bytes, forwards them and answers with the words.
//
// Pure helpers up top (pinned in scripts/voice-transcribe-pins.ts without a
// server); the fence and the upstream call below them.

import { chartableSymbols, chartPairFor } from './charts'
import { clientIpFrom, hashIp, hourStartUTC } from './turn-limits'

type Env = Record<string, string | undefined>

/** On when the key is present. `VOICE_TRANSCRIBE=off` is the kill switch:
 *  the mic falls back to the browser's recognizer where there is one. */
export function voiceTranscribeOn(env: Env = process.env): boolean {
  return !!env.OPENAI_API_KEY && (env.VOICE_TRANSCRIBE ?? '').toLowerCase() !== 'off'
}

/** The transcription model. The request below uses `keywords[]` and
 *  `languages[]`, which the gpt-transcribe family reads; an override must be
 *  of that family (a dated snapshot, say). */
export const VOICE_MODEL_DEFAULT = 'gpt-transcribe'
export function voiceModel(env: Env = process.env): string {
  const m = (env.VOICE_TRANSCRIBE_MODEL ?? '').trim()
  return /^[a-z0-9][a-z0-9.-]{2,63}$/.test(m) ? m : VOICE_MODEL_DEFAULT
}

/** A spoken ask is a sentence. The recorder stops at 20 seconds; at the
 *  bitrates a browser records speech that is well under 1 MB. */
export const VOICE_MAX_SECONDS = 20
export const VOICE_MAX_BYTES = 2 * 1024 * 1024
/** Under this there is a container header and no speech: answer with no
 *  words and make no upstream call. */
export const VOICE_MIN_BYTES = 1000
/** What comes back is one ask; the chart parser itself reads 200 characters. */
export const VOICE_MAX_TEXT = 400

/** Model calls per address per hour. A person speaks a handful of asks. */
export const VOICE_IP_HOURLY_CAP_DEFAULT = 40
export function voiceIpCap(env: Env = process.env): number {
  const n = Number(env.VOICE_IP_HOURLY_CAP)
  return Number.isInteger(n) && n > 0 ? n : VOICE_IP_HOURLY_CAP_DEFAULT
}

/** The containers a browser's MediaRecorder writes, and the file name the
 *  upstream needs to tell them apart. Anything else is refused. */
const AUDIO_KINDS: Record<string, { mime: string; ext: string }> = {
  'audio/webm': { mime: 'audio/webm', ext: 'webm' },
  'video/webm': { mime: 'audio/webm', ext: 'webm' },
  'audio/mp4': { mime: 'audio/mp4', ext: 'mp4' },
  'video/mp4': { mime: 'audio/mp4', ext: 'mp4' },
  'audio/m4a': { mime: 'audio/mp4', ext: 'm4a' },
  'audio/x-m4a': { mime: 'audio/mp4', ext: 'm4a' },
  'audio/ogg': { mime: 'audio/ogg', ext: 'ogg' },
  'audio/wav': { mime: 'audio/wav', ext: 'wav' },
  'audio/x-wav': { mime: 'audio/wav', ext: 'wav' },
  'audio/mpeg': { mime: 'audio/mpeg', ext: 'mp3' },
}
export function voiceAudioKind(contentType: string | null | undefined): { mime: string; ext: string } | null {
  const base = (contentType ?? '').split(';')[0].trim().toLowerCase()
  return AUDIO_KINDS[base] ?? null
}

/** "en-US" → "en". Anything that is not a plain two-letter code is left
 *  out and the model detects the language itself. */
export function voiceLanguage(raw: string | null | undefined): string | null {
  const m = /^([a-z]{2})(?:[-_][a-z0-9]{2,8})*$/i.exec((raw ?? '').trim())
  return m ? m[1].toLowerCase() : null
}

/** Tickers that are also plain spoken words. As a keyword the model writes
 *  them in capitals wherever the word is said ("as WELL", "NEAR the top"),
 *  and capitals are how a ticker is typed. Left out, they come back as
 *  heard, and the chart ask still reads "the near chart" as NEAR. ZRO is
 *  here because "zero" is a number in an ask ("zero point five eth"). */
const PLAIN_WORD_TICKERS = new Set(['NEAR', 'LINK', 'WELL', 'W', 'OP', 'COMP', 'DOT', 'ATOM', 'VIRTUAL', 'SYRUP', 'BRETT', 'ZRO'])

/** Names a recognizer gets wrong and a trader says: the product, the
 *  venues, the tokens that are not chart symbols. */
const VOICE_NAMES = [
  'Pantessa', 'Hyperliquid', 'Uniswap', 'Aave', 'Morpho', 'Lido', 'CoW Swap', 'NEAR Intents', 'Ethena', 'EigenLayer',
  'Pendle', 'Aerodrome', 'Synthetix', 'Celestia', 'Arbitrum', 'Dogecoin', 'USDC', 'USDT', 'WETH', 'WBTC', 'stETH',
  'DCA', 'perp',
]

/** What the model is told to listen for: every coin and perp the site
 *  charts from its static lists, less the plain words, plus the two indexes
 *  said as letters and the names. Stock tickers stay out: a person says
 *  "Apple", and the chart ask already reads the company name. */
export function voiceKeywords(): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (k: string) => {
    // A keyword may not carry these (the upstream refuses the whole request).
    if (/[<>\r\n]/.test(k) || seen.has(k.toUpperCase())) return
    seen.add(k.toUpperCase())
    out.push(k)
  }
  for (const s of chartableSymbols()) {
    const source = chartPairFor(s)?.source
    if (source !== 'coinbase' && source !== 'hyperliquid') continue
    if (!PLAIN_WORD_TICKERS.has(s)) push(s)
  }
  for (const s of ['VIX', 'DXY']) push(s)
  for (const n of VOICE_NAMES) push(n)
  return out
}

/** Context for the model, in a sentence. The literal terms are the keywords. */
export const VOICE_PROMPT =
  'A short spoken request to Pantessa, a trading app for crypto and stocks: open a chart, or buy, sell, swap, long or short a ticker, often with a dollar amount or a percent.'

/** One line of text, trimmed and bounded. A transcript that is only
 *  punctuation is no words at all. */
export function cleanTranscript(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const s = raw.replace(/\s+/g, ' ').trim().slice(0, VOICE_MAX_TEXT)
  return /[\p{L}\p{N}]/u.test(s) ? s : ''
}

/** The refusals, in words the mic can show. */
export const VOICE_WALL_LIMIT = 'The mic has heard a lot from this connection this hour. Type the ask, or try again within the hour.'
export const VOICE_WALL_BOT = 'The mic is for people, and this browser reads as automated. Type the ask instead.'
export const VOICE_WALL_RESTING = 'The mic is resting until midnight UTC. Type the ask instead.'

/** Bump this address's hourly window (`v:<hash>`, the shared limiter table)
 *  and report whether it tripped the cap. Loopback is exempt and a store
 *  hiccup fails open, like every other fence in lib/turn-limits. */
export async function bumpAndCheckVoice(headers: Headers): Promise<boolean> {
  const ip = clientIpFrom(headers)
  if (!ip) return false
  const key = `v:${hashIp(ip)}`
  try {
    const { default: prisma } = await import('@/lib/db')
    const windowStart = hourStartUTC()
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${key}, ${windowStart}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > voiceIpCap()
  } catch {
    return false
  }
}

export type TranscribeResult = { ok: true; text: string } | { ok: false; reason: 'upstream' | 'timeout' }

/** The multipart body for the upstream. Exported so the pins can read what
 *  is sent without a network call. */
export function transcribeForm(bytes: ArrayBuffer, kind: { mime: string; ext: string }, language: string | null, env: Env = process.env): FormData {
  const form = new FormData()
  form.append('file', new Blob([bytes], { type: kind.mime }), `ask.${kind.ext}`)
  form.append('model', voiceModel(env))
  form.append('response_format', 'json')
  form.append('prompt', VOICE_PROMPT)
  for (const k of voiceKeywords()) form.append('keywords[]', k)
  if (language) form.append('languages[]', language)
  return form
}

/** Send the recording, get the words. The bytes are held only for the
 *  length of this call. Never throws. */
export async function transcribeAudio(bytes: ArrayBuffer, kind: { mime: string; ext: string }, language: string | null): Promise<TranscribeResult> {
  try {
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: transcribeForm(bytes, kind, language),
      signal: AbortSignal.timeout(20_000),
    })
    if (!res.ok) return { ok: false, reason: 'upstream' }
    const body = (await res.json()) as { text?: unknown }
    return { ok: true, text: cleanTranscript(body.text) }
  } catch (e) {
    return { ok: false, reason: e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'upstream' }
  }
}
