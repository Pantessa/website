'use client'

// The terminal drawing of the "Add it with AI" seat (./FrontAi): it types the command, then shows what an assistant
// does with it, row by row (./copy-ai AI_LOG). It is OUR drawing of a terminal and an illustration of a typical run,
// said so in visible words; it is no tool's own screen.
//
// Motion rules it keeps (the squad's):
//   · the server draws the FINISHED still, and that is also what reduced motion and a browser with no script get;
//   · it plays once when it scrolls into view, then rests on the still with a replay control;
//   · every row is always in the layout (an unplayed row is only invisible), so the height never moves;
//   · a tab that is hidden mid-run jumps to the still: nothing is left half typed.

import { useCallback, useEffect, useRef, useState } from 'react'
import { AI_COMMAND, AI_LOG, AI_TERM } from './copy-ai'

const TYPE_MS = 16
const AFTER_TYPING_MS = 520
const ROW_MS = 560

const DONE = { typed: AI_COMMAND.length, rows: AI_LOG.length }

export default function AiTerminal() {
  const [frame, setFrame] = useState(DONE)
  const [playing, setPlaying] = useState(false)
  const box = useRef<HTMLElement | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const played = useRef(false)

  const rest = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setFrame(DONE)
    setPlaying(false)
  }, [])

  const play = useCallback(() => {
    if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return
    if (timer.current) clearTimeout(timer.current)
    played.current = true
    setPlaying(true)
    setFrame({ typed: 0, rows: 0 })
    let typed = 0
    let rows = 0
    const step = () => {
      if (typed < AI_COMMAND.length) {
        // Two or three characters a tick reads as typing and stays under three seconds.
        typed = Math.min(AI_COMMAND.length, typed + 2)
        setFrame({ typed, rows: 0 })
        timer.current = setTimeout(step, typed < AI_COMMAND.length ? TYPE_MS * 2 : AFTER_TYPING_MS)
        return
      }
      if (rows < AI_LOG.length) {
        rows += 1
        setFrame({ typed, rows })
        if (rows < AI_LOG.length) {
          timer.current = setTimeout(step, ROW_MS)
          return
        }
      }
      timer.current = null
      setPlaying(false)
    }
    timer.current = setTimeout(step, 380)
  }, [])

  // Play once, the first time a good third of the terminal is on screen (the command is its top line).
  useEffect(() => {
    const el = box.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        if (played.current || !entries.some((e) => e.isIntersecting)) return
        io.disconnect()
        play()
      },
      { threshold: 0.35 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [play])

  // A hidden tab pauses timers at an arbitrary frame: rest on the still instead.
  useEffect(() => {
    const onHide = () => { if (document.hidden && timer.current) rest() }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [rest])

  const typing = playing && frame.typed < AI_COMMAND.length

  return (
    <figure className="hfa-term" ref={box} data-playing={playing ? '1' : undefined}>
      <div className="hfa-term__bar mono">
        <span className="hfa-term__title">
          {AI_TERM.title} <span className="hfa-term__folder">{AI_TERM.folder}</span>
        </span>
        <span className="hfa-term__tag">{AI_TERM.tag}</span>
      </div>
      <div className="hfa-term__body mono">
        <p className="hfa-term__cmd">
          <span className="hfa-term__prompt" aria-hidden>
            ${' '}
          </span>
          <span>{AI_COMMAND.slice(0, frame.typed)}</span>
          <span className="hfa-term__caret" data-on={typing ? '1' : undefined} aria-hidden />
          <span className="hfa-term__untyped">{AI_COMMAND.slice(frame.typed)}</span>
        </p>
        <ol className="hfa-term__log">
          {AI_LOG.map((row, i) => (
            <li key={row.what} className="hfa-term__row" data-verb={row.verb} data-on={i < frame.rows ? '1' : undefined}>
              <span className="hfa-term__verb">{row.verb}</span>
              <span className="hfa-term__what">{row.what}</span>
              <span className="hfa-term__note">{row.note}</span>
            </li>
          ))}
        </ol>
      </div>
      <figcaption className="hfa-term__foot">
        <span className="hfa-term__caption">{AI_TERM.caption}</span>
        <button type="button" className="hfa-term__replay mono" onClick={play} disabled={playing}>
          {playing ? AI_TERM.playing : AI_TERM.replay}
        </button>
      </figcaption>
    </figure>
  )
}
