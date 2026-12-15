// Pins for the mic's server transcription (2026-12-15; lib/voice-transcribe,
// lib/voice-recorder, app/api/voice/transcribe, components/VoiceButton).
// The browser's recognizer heard "open the HYPE chart" as "pipe chart"; the
// mic now records the ask and a transcription model, handed the tickers to
// listen for, writes it down. Pure: no server, no network, no DB. Called from
// scripts/test-api.ts, and runnable alone:
//   npx tsx scripts/voice-transcribe-pins.ts
import { readFileSync } from 'node:fs'
import { FUSE_CAPS, fuseBlown, fuseKey } from '../lib/inference-fuse'
import { END_SILENCE_MS, NO_SPEECH_MS, RECORD_MAX_MS, pickRecordMime, vadStart, vadStep } from '../lib/voice-recorder'
import {
  VOICE_MAX_BYTES,
  VOICE_MAX_SECONDS,
  VOICE_MODEL_DEFAULT,
  VOICE_PROMPT,
  cleanTranscript,
  transcribeForm,
  voiceAudioKind,
  voiceIpCap,
  voiceKeywords,
  voiceLanguage,
  voiceModel,
  voiceTranscribeOn,
} from '../lib/voice-transcribe'

type Check = (name: string, ok: boolean, extra?: string) => void
const rf = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
/** Source with comments removed: a pin on what the code DOES must not pass on a sentence in a header. */
const code = (p: string) => rf(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** Feed the level meter a script of [rms, ms] stretches; the step it ends on and when. */
function runVad(script: [number, number][]): { step: string; atMs: number } {
  const s = vadStart()
  for (const [rms, ms] of script) {
    for (let t = 0; t < ms; t += 50) {
      const step = vadStep(s, rms, 50)
      if (step !== 'continue') return { step, atMs: s.totalMs }
    }
  }
  return { step: 'continue', atMs: s.totalMs }
}

export function voiceTranscribePins(check: Check) {
  // ── the switch ──────────────────────────────────────────────────────────
  check(
    'voice (server): on with the key, off without it, and VOICE_TRANSCRIBE=off is the kill switch; the model is gpt-transcribe unless an override reads as a model id',
    voiceTranscribeOn({ OPENAI_API_KEY: 'k' }) &&
      !voiceTranscribeOn({}) &&
      !voiceTranscribeOn({ OPENAI_API_KEY: 'k', VOICE_TRANSCRIBE: 'off' }) &&
      !voiceTranscribeOn({ OPENAI_API_KEY: 'k', VOICE_TRANSCRIBE: 'OFF' }) &&
      voiceModel({}) === VOICE_MODEL_DEFAULT &&
      VOICE_MODEL_DEFAULT === 'gpt-transcribe' &&
      voiceModel({ VOICE_TRANSCRIBE_MODEL: 'gpt-transcribe-2027-01-01' }) === 'gpt-transcribe-2027-01-01' &&
      voiceModel({ VOICE_TRANSCRIBE_MODEL: 'not a model\n' }) === VOICE_MODEL_DEFAULT,
  )

  // ── what the model is told to listen for ────────────────────────────────
  const kw = voiceKeywords()
  const upper = kw.map((k) => k.toUpperCase())
  check(
    'voice (server): the keywords name the tickers a recognizer mangles (HYPE, ETH, ENA, SOL…) and the product, never twice, never a plain spoken word (NEAR, LINK, WELL, ZRO) and never a stock ticker',
    ['HYPE', 'ETH', 'BTC', 'SOL', 'ENA', 'AAVE', 'FARTCOIN', 'VIX', 'Pantessa', 'Hyperliquid', 'USDC'].every((k) => kw.includes(k)) &&
      ['NEAR', 'LINK', 'WELL', 'W', 'OP', 'DOT', 'ZRO', 'AAPL', 'NVDA', 'COST'].every((k) => !upper.includes(k)) &&
      new Set(upper).size === kw.length &&
      kw.length >= 40 &&
      kw.length <= 120 &&
      kw.every((k) => !/[<>\r\n]/.test(k)),
    `${kw.length} keywords`,
  )
  const form = transcribeForm(new ArrayBuffer(2000), { mime: 'audio/webm', ext: 'webm' }, 'en', { OPENAI_API_KEY: 'k' })
  const file = form.get('file') as File
  const formNoLang = transcribeForm(new ArrayBuffer(2000), { mime: 'audio/mp4', ext: 'mp4' }, null, {})
  check(
    'voice (server): the upstream form carries the recording under a name with its extension, the model, the context sentence, every keyword, and the language only when one was read',
    file.name === 'ask.webm' &&
      file.type === 'audio/webm' &&
      file.size === 2000 &&
      form.get('model') === 'gpt-transcribe' &&
      form.get('response_format') === 'json' &&
      form.get('prompt') === VOICE_PROMPT &&
      form.getAll('keywords[]').length === kw.length &&
      form.getAll('languages[]').join() === 'en' &&
      formNoLang.getAll('languages[]').length === 0 &&
      (formNoLang.get('file') as File).name === 'ask.mp4',
  )

  // ── what the route accepts ──────────────────────────────────────────────
  check(
    'voice (server): only the containers a browser records are taken (webm, mp4, ogg, wav, mp3), codec suffix or not; text, JSON and a missing type are refused',
    voiceAudioKind('audio/webm;codecs=opus')?.ext === 'webm' &&
      voiceAudioKind('audio/mp4')?.ext === 'mp4' &&
      voiceAudioKind('AUDIO/OGG; codecs=opus')?.ext === 'ogg' &&
      voiceAudioKind('audio/wav')?.ext === 'wav' &&
      voiceAudioKind('application/json') === null &&
      voiceAudioKind('text/plain') === null &&
      voiceAudioKind(null) === null &&
      pickRecordMime((m) => m === 'audio/mp4') === 'audio/mp4' &&
      pickRecordMime(() => true) === 'audio/webm;codecs=opus' &&
      pickRecordMime(() => false) === '' &&
      ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].every((m) => voiceAudioKind(m) !== null),
  )
  check(
    'voice (server): a browser language becomes its two letters or nothing; a transcript is one bounded line and punctuation alone is no words',
    voiceLanguage('en-US') === 'en' &&
      voiceLanguage('pt-BR') === 'pt' &&
      voiceLanguage('de') === 'de' &&
      voiceLanguage('') === null &&
      voiceLanguage('english') === null &&
      voiceLanguage('en\r\nx: y') === null &&
      cleanTranscript('  Open the\n HYPE  chart. ') === 'Open the HYPE chart.' &&
      cleanTranscript('...') === '' &&
      cleanTranscript(undefined) === '' &&
      cleanTranscript('x'.repeat(5000)).length === 400,
  )

  // ── the fences ──────────────────────────────────────────────────────────
  check(
    'voice (server): 40 asks an hour per address unless the env says otherwise; one daily fuse of its own for all callers; 2 MB and 20 seconds, the same 20 seconds the recorder stops at',
    voiceIpCap({}) === 40 &&
      voiceIpCap({ VOICE_IP_HOURLY_CAP: '5' }) === 5 &&
      voiceIpCap({ VOICE_IP_HOURLY_CAP: '0' }) === 40 &&
      voiceIpCap({ VOICE_IP_HOURLY_CAP: 'lots' }) === 40 &&
      fuseKey('voice') === 'f:voice' &&
      !fuseBlown('voice', FUSE_CAPS.voice) &&
      fuseBlown('voice', FUSE_CAPS.voice + 1) &&
      VOICE_MAX_BYTES === 2 * 1024 * 1024 &&
      VOICE_MAX_SECONDS * 1000 === RECORD_MAX_MS,
  )
  const route = code('app/api/voice/transcribe/route.ts')
  const lib = code('lib/voice-transcribe.ts')
  // The handler only: the import list names the same helpers in another order.
  const post = route.slice(route.indexOf('export async function POST'))
  const at = (s: string) => post.indexOf(s)
  check(
    'voice (server, wired): the route refuses in order of cost (off, type, declared size, automated browser, hourly window) before it reads the body, and draws the daily fuse only for a recording it will send',
    at('voiceTranscribeOn()') > 0 &&
      at('voiceTranscribeOn()') < at('voiceAudioKind(') &&
      at('voiceAudioKind(') < at("req.headers.get('content-length')") &&
      at("req.headers.get('content-length')") < at('automatedCaller(') &&
      at('automatedCaller(') < at('bumpAndCheckVoice(') &&
      at('bumpAndCheckVoice(') < at('req.arrayBuffer()') &&
      at('req.arrayBuffer()') < at('VOICE_MIN_BYTES') &&
      at('VOICE_MIN_BYTES') < at("bumpFuse('voice')") &&
      at("bumpFuse('voice')") < at('transcribeAudio('),
  )
  check(
    'voice (server, wired): nothing is kept: the route and its module write no row, no file and no log of the audio or the words, and every answer is no-store',
    !/console\.|prisma\.\w+\.(?:create|update|upsert)|writeFile|recordTraceLine|analytics/.test(route) &&
      !/console\.|prisma\.\w+\.(?:create|update|upsert)|writeFile/.test(lib) &&
      (lib.match(/prisma\./g) ?? []).length === 1 &&
      /INSERT INTO unsigned_turn_windows/.test(lib) &&
      (route.match(/headers: noStore/g) ?? []).length >= 9,
  )

  // ── the recorder's ear ──────────────────────────────────────────────────
  const said = runVad([[0.004, 400], [0.12, 1200], [0.004, 3000]])
  const breath = runVad([[0.004, 300], [0.12, 800], [0.004, 1000], [0.12, 800], [0.004, 3000]])
  const quiet = runVad([[0.004, 10_000]])
  const cough = runVad([[0.004, 500], [0.3, 100], [0.004, 9000]])
  const talker = runVad([[0.12, 30_000]])
  const loudRoom = runVad([[0.03, 600], [0.2, 1000], [0.03, 3000]])
  check(
    'voice (recorder): the ask ends 1.5 seconds after the speaker stops, a breath in the middle does not end it, silence or a cough alone sends nothing after 7 seconds, and nobody talks past 20',
    said.step === 'send' && said.atMs === 400 + 1200 + END_SILENCE_MS &&
      breath.step === 'send' && breath.atMs === 300 + 800 + 1000 + 800 + END_SILENCE_MS &&
      quiet.step === 'cancel' && quiet.atMs === NO_SPEECH_MS &&
      cough.step === 'cancel' && cough.atMs === NO_SPEECH_MS &&
      talker.step === 'send' && talker.atMs === RECORD_MAX_MS &&
      loudRoom.step === 'send',
    JSON.stringify({ said, breath, quiet, cough, talker, loudRoom }),
  )

  // ── the button and the page ─────────────────────────────────────────────
  const btn = code('components/VoiceButton.tsx')
  const privacy = rf('app/docs/privacy/page.tsx')
  check(
    'voice (wired): the mic records where the route is on and falls back to the browser recognizer where it is off; an unheard ask and a failed one each say so in words; Esc reaches the recording and the request in flight',
    /canRecordVoice\(\)\) void voiceServerOn\(\)\.then\(\(on\) => settle\(on \? 'server' : browser\(\)\)\)/.test(btn) &&
      /engineRef\.current === 'server'\) void startServer\(\)\s+else startBrowser\(\)/.test(btn) &&
      /end\.why === 'silence' \? VOICE_NOTE_UNHEARD : VOICE_NOTE_FAILED/.test(btn) &&
      /markVoiceServerOff\(\)/.test(btn) &&
      /capRef\.current\.stop\(!cancel\)/.test(btn) &&
      /sendAbortRef\.current\.abort\(\)/.test(btn) &&
      /state !== 'listening' && state !== 'transcribing'\) return/.test(btn),
  )
  check(
    'voice (privacy): the policy says a spoken request is recorded, sent to OpenAI and not kept, and lists OpenAI among the processors',
    /<strong>Spoken requests\.<\/strong>/.test(privacy) &&
      /recording to OpenAI, which turns it into text/.test(privacy) &&
      /not keep the recording/.test(privacy) &&
      /OpenAI \(turning a\s+spoken request into text\)/.test(privacy),
  )
}

// Runnable alone (the harness imports this file, so the run is argv-gated).
if (process.argv[1] && /voice-transcribe-pins\.ts$/.test(process.argv[1])) {
  let pass = 0
  let fail = 0
  voiceTranscribePins((name, ok, extra) => {
    if (ok) pass += 1
    else fail += 1
    console.log(`${ok ? '✅' : '❌'} ${name}${extra ? `\n     ${extra}` : ''}`)
  })
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
