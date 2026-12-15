'use client'

// The voice door: a mic in the composer pill. Press → the ask is recorded
// (lib/voice-recorder) until the speaker pauses, presses again or reaches 20
// seconds; the recording goes to POST /api/voice/transcribe, which hands it
// to a transcription model with the tickers to listen for and answers with
// the words (lib/voice-transcribe; nothing is stored). The transcript is
// normalized (lib/voice-ask.ts) and SENT as an ordinary ask. "Show me the
// ETH chart" pops the overlay, "buy ten dollars of ETH" builds the swap — and
// the wallet signature stays the only real gate, exactly as with a typed ask
// or a chip tap (the chip-send contract: the gesture is the send).
//
// Until 2026-12-15 the ears were the browser's own recognizer (Web Speech
// API). It heard "open the HYPE chart" as "pipe chart", knew no tickers and
// did not exist in Firefox. It is still the fallback where the route is
// switched off (no key, or VOICE_TRANSCRIBE=off): there, words land in the
// composer as they are heard, and no audio touches our servers.
//
// Renders NOTHING where neither engine exists — a dead mic is worse than no
// mic. A blocked microphone (permission denied, or an embed host that
// didn't delegate `microphone`) reports through onStateChange so the
// composer can say so in words instead of failing silently, and so does an
// ask that could not be heard.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Mic, MicOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { canRecordVoice, markVoiceServerOff, sendVoice, startVoiceCapture, voiceServerOn, type VoiceCapture, type VoiceCaptureEnd } from '@/lib/voice-recorder'

/** 'transcribing' = the recording is with the model (server engine only). */
export type VoiceState = 'idle' | 'listening' | 'transcribing' | 'denied' | 'unsupported'

/** Which ears this page has: the transcription route, or the browser's own recognizer. */
type VoiceEngine = 'server' | 'browser'

/** What the mic says when an ask did not come through. */
export const VOICE_NOTE_UNHEARD = 'Nothing came through. Press the mic and say it again, or type the ask.'
export const VOICE_NOTE_FAILED = 'The mic could not write that down. Try again, or type the ask.'
export const VOICE_NOTE_DENIED = 'The microphone is blocked. Allow it for this site in your browser, or type the ask.'

interface SpeechResultLike {
  isFinal: boolean
  0: { transcript: string }
}
interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  maxAlternatives: number
  onresult: ((e: { results: ArrayLike<SpeechResultLike> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike

/** The browser's recognizer constructor, or null (SSR / unsupported). */
export function speechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export default function VoiceButton({
  onInterim,
  onFinal,
  onCancel,
  onStateChange,
  disabled = false,
  className,
}: {
  /** Words as they're recognized — the composer mirrors them live (the
   *  browser engine only; the server engine answers once, with onFinal). */
  onInterim: (text: string) => void
  /** The finished transcript — the caller normalizes + sends. */
  onFinal: (text: string) => void
  /** Listening ended with nothing to send (Esc, no speech, error). */
  onCancel?: () => void
  onStateChange?: (state: VoiceState) => void
  disabled?: boolean
  className?: string
}) {
  const [state, setStateRaw] = useState<VoiceState | null>(null)
  const recRef = useRef<SpeechRecognitionLike | null>(null)
  // Latest text seen + whether the user asked to cancel — read in onend,
  // which fires after every path (final, stop(), abort(), error).
  const textRef = useRef('')
  const cancelRef = useRef(false)
  const deniedRef = useRef(false)
  const cbRef = useRef({ onInterim, onFinal, onCancel, onStateChange })
  cbRef.current = { onInterim, onFinal, onCancel, onStateChange }

  const setState = useCallback((s: VoiceState) => {
    setStateRaw(s)
    cbRef.current.onStateChange?.(s)
  }, [])

  // The server engine's recording, the transcription in flight, and a
  // guard for the moment between the press and the permission answer.
  const engineRef = useRef<VoiceEngine | null>(null)
  const capRef = useRef<VoiceCapture | null>(null)
  const openingRef = useRef(false)
  const sendAbortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)
  const [note, setNote] = useState<string | null>(null)

  // Feature-detect after mount (SSR renders nothing; hydration stays clean).
  // The route is asked once per page whether it is on; where it is off or
  // this browser cannot record, the browser's recognizer is the engine.
  useEffect(() => {
    mountedRef.current = true
    let live = true
    const browser = () => (speechRecognitionCtor() ? 'browser' : null)
    const settle = (engine: VoiceEngine | null) => {
      if (!live) return
      engineRef.current = engine
      setStateRaw(engine ? 'idle' : 'unsupported')
    }
    if (canRecordVoice()) void voiceServerOn().then((on) => settle(on ? 'server' : browser()))
    else settle(browser())
    return () => {
      live = false
      mountedRef.current = false
    }
  }, [])

  const stop = useCallback((cancel: boolean) => {
    if (capRef.current) {
      capRef.current.stop(!cancel)
      return
    }
    if (cancel && sendAbortRef.current) {
      sendAbortRef.current.abort()
      return
    }
    const rec = recRef.current
    if (!rec) return
    cancelRef.current = cancel
    try {
      if (cancel) rec.abort()
      else rec.stop()
    } catch {
      /* already ended */
    }
  }, [])

  // ── Server engine: record → transcribe → onFinal ──────────────────────
  const onCaptureEnd = useCallback(
    async (end: VoiceCaptureEnd) => {
      capRef.current = null
      if (!mountedRef.current) return
      if (end.kind === 'cancel') {
        cbRef.current.onCancel?.()
        if (end.why !== 'user') setNote(end.why === 'silence' ? VOICE_NOTE_UNHEARD : VOICE_NOTE_FAILED)
        setState('idle')
        return
      }
      setState('transcribing')
      const abort = new AbortController()
      sendAbortRef.current = abort
      const res = await sendVoice(end.blob, abort.signal)
      sendAbortRef.current = null
      if (!mountedRef.current) return
      if ('text' in res && res.text) {
        cbRef.current.onFinal(res.text)
      } else {
        cbRef.current.onCancel?.()
        if ('error' in res && res.error === 'off') {
          // Switched off since this page loaded: the browser's recognizer
          // takes over for the next press.
          markVoiceServerOff()
          engineRef.current = speechRecognitionCtor() ? 'browser' : null
          setNote(VOICE_NOTE_FAILED)
          setState(engineRef.current ? 'idle' : 'unsupported')
          return
        }
        if (!('error' in res) || res.error !== 'aborted') setNote('error' in res ? (res.message ?? VOICE_NOTE_FAILED) : VOICE_NOTE_UNHEARD)
      }
      setState('idle')
    },
    [setState],
  )

  const startServer = useCallback(async () => {
    if (capRef.current || openingRef.current || sendAbortRef.current) return
    openingRef.current = true
    setNote(null)
    try {
      const cap = await startVoiceCapture((end) => void onCaptureEnd(end))
      // Unmounted while the permission prompt was up: let the mic go.
      if (!mountedRef.current) return cap.stop(false)
      capRef.current = cap
      setState('listening')
    } catch (e) {
      if (!mountedRef.current) return
      const name = e instanceof DOMException ? e.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') setState('denied')
      else {
        // No microphone on this machine, or it is in use elsewhere.
        setNote(VOICE_NOTE_FAILED)
        setState('idle')
      }
    } finally {
      openingRef.current = false
    }
  }, [onCaptureEnd, setState])

  // ── Browser engine: the Web Speech recognizer, as before ───────────────
  const startBrowser = useCallback(() => {
    const Ctor = speechRecognitionCtor()
    if (!Ctor || recRef.current) return
    const rec = new Ctor()
    rec.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US'
    rec.interimResults = true
    rec.continuous = false
    rec.maxAlternatives = 1
    textRef.current = ''
    cancelRef.current = false
    deniedRef.current = false
    rec.onresult = (e) => {
      let text = ''
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i]
        text += r[0]?.transcript ?? ''
      }
      text = text.trim()
      textRef.current = text
      if (text) cbRef.current.onInterim(text)
    }
    rec.onerror = (e) => {
      // 'not-allowed' / 'service-not-allowed' = the mic is blocked (site
      // permission, or an embed host that didn't delegate it). Everything
      // else ('no-speech', 'aborted', 'network') just returns to idle.
      cancelRef.current = true
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') deniedRef.current = true
    }
    rec.onend = () => {
      recRef.current = null
      const text = textRef.current
      if (!cancelRef.current && text) {
        // Chrome delivers the final result before onend on stop(); Safari
        // sometimes ends on interim text alone — the last thing heard is
        // what the user meant to send.
        cbRef.current.onFinal(text)
      } else {
        cbRef.current.onCancel?.()
      }
      setState(deniedRef.current ? 'denied' : 'idle')
    }
    recRef.current = rec
    try {
      rec.start()
      setState('listening')
    } catch {
      recRef.current = null
      setState('idle')
    }
  }, [setState])

  const start = useCallback(() => {
    if (engineRef.current === 'server') void startServer()
    else startBrowser()
  }, [startServer, startBrowser])

  // Esc cancels while listening or while the words are being written;
  // unmount aborts.
  useEffect(() => {
    if (state !== 'listening' && state !== 'transcribing') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stop(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state, stop])
  useEffect(() => () => stop(true), [stop])
  // The refusal in WORDS, for a few seconds after it lands (pre-gtm POLISH r2,
  // DEADENDS F9): the MicOff glyph + a title was all a refused mic got, so the
  // press read as dead.
  // The same goes for an ask that was not heard or could not be written down.
  useEffect(() => {
    if (state === 'denied') setNote(VOICE_NOTE_DENIED)
  }, [state])
  // The note opens above the mic, where the composer has room. In the search
  // panel the mic sits in the panel's top row and a note above it was cut
  // off by the panel's own edge (seen 2026-12-15), so it opens below when the
  // nearest clipping ancestor leaves no room above.
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const [noteBelow, setNoteBelow] = useState(false)
  useEffect(() => {
    if (!note) return
    const btn = btnRef.current
    if (btn) {
      let clipTop = 0
      for (let el = btn.parentElement; el; el = el.parentElement) {
        if (getComputedStyle(el).overflowY !== 'visible') {
          clipTop = Math.max(0, el.getBoundingClientRect().top)
          break
        }
      }
      setNoteBelow(btn.getBoundingClientRect().top - clipTop < 72)
    }
    const t = setTimeout(() => setNote(null), 5000)
    return () => clearTimeout(t)
  }, [note])

  if (state === null || state === 'unsupported') return null

  const listening = state === 'listening'
  const transcribing = state === 'transcribing'
  const denied = state === 'denied'
  const label = listening ? 'Stop listening and send' : transcribing ? 'Writing down what you said' : denied ? 'Microphone is blocked' : 'Speak your ask'
  return (
    <button
      ref={btnRef}
      type="button"
      onClick={() => (listening ? stop(false) : start())}
      disabled={(disabled && !listening) || transcribing}
      aria-busy={transcribing || undefined}
      aria-label={label}
      aria-pressed={listening}
      title={label}
      data-voice-state={state}
      className={cn(
        'relative flex-shrink-0 w-11 h-11 md:w-9 md:h-9 rounded-full flex items-center justify-center transition-all duration-200',
        listening
          ? 'voice-live bg-[color:var(--accent)] text-[color:var(--bg)] shadow-[0_0_18px_rgba(52,227,160,0.35)]'
          : denied
            ? 'text-[color:var(--muted-2)]'
            : transcribing
              ? 'text-[color:var(--accent)]'
              : 'text-[color:var(--muted)] hover:text-[color:var(--fg)] hover:bg-[var(--surf-2)]',
        disabled && !listening && !transcribing && 'opacity-40 cursor-not-allowed',
        className,
      )}
    >
      {denied ? <MicOff className="w-4 h-4" /> : transcribing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
      {note && !listening && !transcribing && (
        <span
          role="status"
          className={cn(
            'pointer-events-none absolute right-0 z-10 w-max max-w-[240px] rounded-lg',
            'border border-solid border-[var(--line)] bg-[var(--surf-1)] px-2.5 py-1.5 text-left text-[11.5px] leading-snug text-[color:var(--fg)] shadow-lg',
            noteBelow ? 'top-full mt-2' : 'bottom-full mb-2',
          )}
          data-voice-note
          {...(denied ? { 'data-voice-denied': '' } : {})}
        >
          {note}
        </span>
      )}
    </button>
  )
}
