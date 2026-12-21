'use client'

// The moving part of the hero's picture of one payment (./FrontFlow). The server draws every beat's words; this
// only says which beat is showing, as `data-step` and `data-state` on the figure, and front-flow.css does the rest.
//
// Rules it keeps (the squad's motion rules):
//   · the server and the first client render are the SAME still (the last beat, at rest), so nothing mismatches and
//     a browser without scripts, a crawler and a visitor who asked for reduced motion all get a finished picture;
//   · it plays by itself once it scrolls into view, runs the cycle twice, then rests with a Replay control;
//   · `prefers-reduced-motion` never plays by itself. Replay and the step buttons still change the still;
//   · timers stop while the tab is hidden or the picture is off screen and pick the same beat up afterwards, so a
//     paused tab is never left between two beats;
//   · no clock or random value in render.

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'

/** How long each beat holds, in ms. Index 0 is unused: beats count from 1. */
const HOLD = [0, 2600, 2600, 2100, 3000, 2500, 2700, 3400]
const LAST = HOLD.length - 1
/** Cycles played without being asked. */
const AUTO_CYCLES = 2

type Mode = 'rest' | 'play' | 'hold'

interface Props {
  className?: string
  stocks: boolean
  title: string
  replayLabel: string
  pauseLabel: string
  ariaLabel: string
  children: ReactNode
}

export default function FlowPlayer({ className, stocks, title, replayLabel, pauseLabel, ariaLabel, children }: Props) {
  const root = useRef<HTMLElement>(null)
  const [step, setStep] = useState(LAST)
  const [mode, setMode] = useState<Mode>('rest')
  const [live, setLive] = useState(false)
  const cyclesLeft = useRef(0)
  const autoDone = useRef(false)

  // On screen and in a visible tab: the only time a beat's clock runs.
  useEffect(() => {
    const el = root.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    let seen = false
    const sync = () => setLive(seen && !document.hidden)
    const io = new IntersectionObserver(
      (entries) => {
        seen = entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.35)
        sync()
      },
      { threshold: [0, 0.35, 0.6] },
    )
    io.observe(el)
    document.addEventListener('visibilitychange', sync)
    return () => {
      io.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

  // The first time it is on screen it plays by itself, unless the visitor asked for less motion.
  useEffect(() => {
    if (!live || autoDone.current) return
    autoDone.current = true
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    cyclesLeft.current = AUTO_CYCLES
    setStep(1)
    setMode('play')
  }, [live])

  // One beat's clock.
  useEffect(() => {
    if (mode !== 'play' || !live) return
    const t = window.setTimeout(() => {
      if (step < LAST) {
        setStep(step + 1)
        return
      }
      cyclesLeft.current -= 1
      if (cyclesLeft.current > 0) setStep(1)
      else setMode('rest')
    }, HOLD[step])
    return () => window.clearTimeout(t)
  }, [mode, live, step])

  // The step a visitor is on, for a screen reader, on the board's own buttons (the server drew them).
  useEffect(() => {
    const el = root.current
    if (!el) return
    el.querySelectorAll<HTMLElement>('[data-flow-go]').forEach((b) => {
      if (mode !== 'rest' && b.dataset.flowGo === String(step)) b.setAttribute('aria-current', 'step')
      else b.removeAttribute('aria-current')
    })
  }, [mode, step])

  const replay = useCallback(() => {
    autoDone.current = true
    if (mode === 'play') {
      setMode('hold')
      return
    }
    cyclesLeft.current = 1
    setStep(1)
    setMode('play')
  }, [mode])

  // A press on one of the board's steps shows that beat and stays on it.
  const onClick = useCallback((e: MouseEvent<HTMLElement>) => {
    const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-flow-go]')
    const n = hit ? Number(hit.dataset.flowGo) : NaN
    if (!Number.isInteger(n) || n < 1 || n > LAST) return
    autoDone.current = true
    setStep(n)
    setMode('hold')
  }, [])

  return (
    <figure ref={root} className={className} data-front-flow data-stocks={stocks ? 'on' : 'off'} data-step={step} data-state={mode} aria-label={ariaLabel} onClick={onClick}>
      <div className="hff__top">
        <p className="hff__title mono">{title}</p>
        <button type="button" className="hff__replay mono" onClick={replay} data-flow-replay>
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
            {mode === 'play' ? <path d="M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z" fill="currentColor" /> : <path d="M2.5 1.5 10.5 6l-8 4.5z" fill="currentColor" />}
          </svg>
          {mode === 'play' ? pauseLabel : replayLabel}
        </button>
      </div>
      {children}
    </figure>
  )
}
