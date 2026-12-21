'use client'

// The moving part of "Open an account" (./FrontStart): which step is shown.
//
// Every word and every drawing arrives from the server already in the HTML (the steps as text, the drawings as
// children). This component only picks one: it sets `data-on` on the picked step and the sheet (./front-start.css)
// shows that step's drawing. Nothing is fetched and nothing is created.
//
// Motion rules it keeps (the squad's contract):
//   · it plays ONCE, when the section first scrolls into view, one step after another, then RESTS on the last step
//     (the two ways to a first payment) with a replay control;
//   · a press or a key on any step stops the play and shows that step;
//   · it waits while the section is off screen or the tab is hidden, and starts the waiting step again from its
//     beginning, so nothing is left half way;
//   · `prefers-reduced-motion` never plays: the first step stays, and every step is still a press away;
//   · every drawing sits in the same grid cell, so the tallest one sets the height and nothing below moves.

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

/** How long one step stays up while the steps play by themselves. */
const STEP_MS = 3400

export interface StartStepView {
  key: string
  title: string
  body: string
}

type Mode = 'wait' | 'play' | 'rest'

export default function StartSteps({ steps, shots, label, replay, caption }: { steps: readonly StartStepView[]; shots: readonly ReactNode[]; label: string; replay: string; caption: string }) {
  const [active, setActive] = useState(0)
  const [mode, setMode] = useState<Mode>('wait')
  // The section is on screen and the tab is in front. Read in the browser only, so the server HTML never differs.
  const [seen, setSeen] = useState(false)
  const [front, setFront] = useState(true)
  const root = useRef<HTMLDivElement | null>(null)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    const el = root.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((entries) => setSeen(entries.some((e) => e.isIntersecting)), { threshold: 0.45 })
    io.observe(el)
    const onVis = () => setFront(document.visibilityState !== 'hidden')
    onVis()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      io.disconnect()
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [])

  // The first time it is seen, it plays. Never for a visitor who asked for less motion.
  useEffect(() => {
    if (mode !== 'wait' || !seen) return
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setMode(still ? 'rest' : 'play')
  }, [mode, seen])

  const playing = mode === 'play' && seen && front
  useEffect(() => {
    if (!playing) return
    const t = window.setTimeout(() => {
      if (active >= steps.length - 1) setMode('rest')
      else setActive(active + 1)
    }, STEP_MS)
    return () => window.clearTimeout(t)
  }, [playing, active, steps.length])

  const pick = useCallback((i: number) => {
    setMode('rest')
    setActive(i)
  }, [])

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const last = steps.length - 1
    const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.min(i + 1, last) : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? Math.max(i - 1, 0) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1
    if (to < 0) {
      if (e.key === 'j' || e.key === 'k') e.stopPropagation()
      return
    }
    // The market below walks its rows on j, k and the arrow keys from anywhere on the page: on a step, these keys are the stepper's.
    e.preventDefault()
    e.stopPropagation()
    if (to === i) return
    pick(to)
    tabs.current[to]?.focus()
  }

  return (
    <div className="hfs-steps" ref={root} data-mode={mode} data-playing={playing ? '' : undefined} data-hfs-steps>
      <ol className="hfs-steps__list" aria-label={label}>
        {steps.map((s, i) => (
          <li key={s.key} className="hfs-step" data-on={i === active ? '' : undefined} data-step={s.key}>
            <button
              type="button"
              className="hfs-step__tab"
              ref={(el) => {
                tabs.current[i] = el
              }}
              aria-current={i === active ? 'step' : undefined}
              aria-controls={`hfs-shot-${s.key}`}
              onClick={() => pick(i)}
              onKeyDown={(e) => onKey(e, i)}
            >
              <span className="hfs-step__num mono" aria-hidden>
                {i + 1}
              </span>
              <span className="hfs-step__title">{s.title}</span>
            </button>
            {/* The time left on this step, drawn only while the steps play by themselves. */}
            {playing && i === active ? <i className="hfs-step__run" aria-hidden /> : null}
            {/* A pointer may press the sentence too; the button above is the keyboard's and a screen reader's. */}
            <p className="hfs-step__body" onClick={() => pick(i)}>
              {s.body}
            </p>
            <div className="hfs-step__shot" id={`hfs-shot-${s.key}`}>
              {shots[i]}
            </div>
          </li>
        ))}
      </ol>
      <p className="hfs-steps__foot">
        <span className="hfs-steps__caption">{caption}</span>
        <span className="hfs-steps__count mono" aria-live={playing ? 'off' : 'polite'}>
          Step {active + 1} of {steps.length}
        </span>
        {mode === 'rest' ? (
          <button
            type="button"
            className="hfs-steps__replay"
            onClick={() => {
              setActive(0)
              setMode('play')
            }}
          >
            {replay}
          </button>
        ) : null}
      </p>
    </div>
  )
}
