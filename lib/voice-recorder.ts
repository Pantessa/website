// The mic's recorder (client). Press → the browser records the ask; the
// recording ends when the speaker pauses, presses the mic again, or reaches
// 20 seconds, and the audio goes to POST /api/voice/transcribe
// (lib/voice-transcribe), which answers with the words. Esc throws the
// recording away and nothing is sent.
//
// The browser's own recognizer used to end the ask at the first pause by
// itself; a recorder has to decide that here, so a small level meter listens
// for speech and then for the silence after it (`vadStep`, pure, pinned in
// scripts/voice-transcribe-pins.ts).

/** Mirrors lib/voice-transcribe VOICE_MAX_SECONDS (that module is server
 *  code; the pins hold the two numbers together). */
export const RECORD_MAX_MS = 20_000
/** Silence after speech that ends the ask. Long enough for a breath between
 *  "buy ten dollars of" and "ETH". */
export const END_SILENCE_MS = 1_500
/** No speech at all for this long: stop listening, send nothing. */
export const NO_SPEECH_MS = 7_000
/** Speech has to last this long to count; a click or a cough does not. */
const HEARD_MS = 150
/** RMS of the waveform (0..1). Room noise sits under 0.01; speech into a
 *  laptop or phone mic sits well over 0.03. The floor measured in the first
 *  moments lifts the line in a loud room. */
const SPEECH_RMS = 0.018

export interface VadState {
  totalMs: number
  speechMs: number
  silentMs: number
  heard: boolean
  /** Running estimate of the room's own level. */
  floor: number
}
export const vadStart = (): VadState => ({ totalMs: 0, speechMs: 0, silentMs: 0, heard: false, floor: 0 })

/** One meter reading → keep listening, send what was said, or give up. Pure. */
export function vadStep(s: VadState, rms: number, dtMs: number): 'continue' | 'send' | 'cancel' {
  s.totalMs += dtMs
  // The room's level: learned from the opening quarter second, then only
  // ever follows quieter readings (speech must not raise its own bar).
  if (s.totalMs <= 250) s.floor = Math.max(s.floor, rms)
  else if (rms < s.floor) s.floor = s.floor * 0.9 + rms * 0.1
  const speaking = rms >= Math.max(SPEECH_RMS, Math.min(s.floor * 2.5, 0.08))
  if (speaking) {
    s.speechMs += dtMs
    s.silentMs = 0
    if (s.speechMs >= HEARD_MS) s.heard = true
  } else {
    s.silentMs += dtMs
    if (!s.heard) s.speechMs = 0
  }
  if (s.totalMs >= RECORD_MAX_MS) return s.heard ? 'send' : 'cancel'
  if (s.heard && s.silentMs >= END_SILENCE_MS) return 'send'
  if (!s.heard && s.totalMs >= NO_SPEECH_MS) return 'cancel'
  return 'continue'
}

/** The first container this browser records that the route accepts
 *  (lib/voice-transcribe AUDIO_KINDS). '' = let the browser choose. */
export const RECORD_MIMES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'] as const
export function pickRecordMime(supported: (mime: string) => boolean): string {
  return RECORD_MIMES.find((m) => supported(m)) ?? ''
}

/** Can this browser record at all? (SSR and old WebViews: no.) */
export function canRecordVoice(): boolean {
  return typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
}

let serverOn: Promise<boolean> | null = null
/** Is the transcription route switched on? Asked once per page load. A
 *  failed probe reads as off for now and is asked again on the next mount. */
export function voiceServerOn(): Promise<boolean> {
  if (!serverOn) {
    serverOn = fetch('/api/voice/transcribe')
      .then((r) => (r.ok ? r.json() : { on: false }))
      .then((b: { on?: unknown }) => b.on === true)
      .catch(() => {
        serverOn = null
        return false
      })
  }
  return serverOn
}
/** The route answered "off" mid-session: stop offering it on this page. */
export function markVoiceServerOff(): void {
  serverOn = Promise.resolve(false)
}

export type VoiceCaptureEnd =
  | { kind: 'audio'; blob: Blob }
  /** 'silence' = nothing was heard; 'user' = Esc or unmount; 'error' = the recorder failed. */
  | { kind: 'cancel'; why: 'silence' | 'user' | 'error' }

export interface VoiceCapture {
  /** send=true: end now and hand back what was recorded. false: throw it away. */
  stop(send: boolean): void
}

/**
 * Open the microphone and record one ask. Rejects (the getUserMedia error)
 * when the microphone is blocked. `onEnd` fires exactly once.
 */
export async function startVoiceCapture(onEnd: (end: VoiceCaptureEnd) => void): Promise<VoiceCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  let done = false
  let outcome: 'send' | VoiceCaptureEnd = 'send'
  let meter: ReturnType<typeof setInterval> | null = null
  let ctx: AudioContext | null = null
  const chunks: Blob[] = []

  const release = () => {
    if (meter) clearInterval(meter)
    meter = null
    for (const t of stream.getTracks()) t.stop()
    void ctx?.close().catch(() => {})
    ctx = null
  }
  const finish = (end: VoiceCaptureEnd) => {
    if (done) return
    done = true
    release()
    onEnd(end)
  }

  let rec: MediaRecorder
  try {
    const mime = pickRecordMime((m) => MediaRecorder.isTypeSupported(m))
    rec = mime ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 }) : new MediaRecorder(stream)
  } catch {
    release()
    throw new DOMException('recorder unavailable', 'NotSupportedError')
  }
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data)
  }
  rec.onerror = () => finish({ kind: 'cancel', why: 'error' })
  rec.onstop = () => {
    if (outcome !== 'send') return finish(outcome)
    const blob = new Blob(chunks, { type: rec.mimeType || chunks[0]?.type || 'audio/webm' })
    finish(blob.size ? { kind: 'audio', blob } : { kind: 'cancel', why: 'error' })
  }
  const end = (how: 'send' | VoiceCaptureEnd) => {
    if (done || rec.state === 'inactive') return
    outcome = how
    try {
      rec.stop()
    } catch {
      finish({ kind: 'cancel', why: 'error' })
    }
  }

  // The level meter. If the browser will not give one (no AudioContext),
  // the recording still ends on the second press or at the time limit.
  const vad = vadStart()
  let analyser: AnalyserNode | null = null
  let samples: Float32Array | null = null
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (Ctx) {
      ctx = new Ctx()
      void ctx.resume().catch(() => {})
      analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      ctx.createMediaStreamSource(stream).connect(analyser)
      samples = new Float32Array(analyser.fftSize)
    }
  } catch {
    analyser = null
  }
  const TICK_MS = 50
  const startedAt = Date.now()
  meter = setInterval(() => {
    if (!analyser || !samples) {
      // The speaker pressed and nothing can tell whether they spoke: what
      // was recorded goes to the model, which answers silence with no words.
      if (Date.now() - startedAt >= RECORD_MAX_MS) end('send')
      return
    }
    analyser.getFloatTimeDomainData(samples)
    let sum = 0
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
    const step = vadStep(vad, Math.sqrt(sum / samples.length), TICK_MS)
    if (step === 'send') end('send')
    else if (step === 'cancel') end({ kind: 'cancel', why: 'silence' })
  }, TICK_MS)

  rec.start()
  return {
    stop(send: boolean) {
      end(send ? 'send' : { kind: 'cancel', why: 'user' })
    },
  }
}

export type VoiceSendResult = { text: string } | { error: 'off' | 'limit' | 'failed' | 'aborted'; message?: string }

/** POST the recording, get the words. Never throws. */
export async function sendVoice(blob: Blob, signal?: AbortSignal): Promise<VoiceSendResult> {
  try {
    const res = await fetch('/api/voice/transcribe', {
      method: 'POST',
      headers: {
        'content-type': (blob.type || 'audio/webm').split(';')[0],
        'x-voice-lang': (typeof navigator !== 'undefined' && navigator.language) || '',
      },
      body: blob,
      signal,
    })
    const body = (await res.json().catch(() => ({}))) as { text?: unknown; error?: unknown; message?: unknown }
    if (res.ok) return { text: typeof body.text === 'string' ? body.text : '' }
    const message = typeof body.message === 'string' ? body.message : undefined
    if (res.status === 503 && body.error === 'off') return { error: 'off' }
    if (res.status === 429) return { error: 'limit', message }
    return { error: 'failed' }
  } catch (e) {
    return { error: e instanceof DOMException && e.name === 'AbortError' ? 'aborted' : 'failed' }
  }
}
