'use client'

// The ways in of the "Add it with AI" seat (./FrontAi): a segmented control that swaps the instruction between a
// terminal, an editor, an app builder and a chat (./copy-ai AI_WAYS, the vetted words of app/checkout/copy).
//
// All four panels are drawn by the server and stay in the HTML, stacked in one grid cell: the picked one shows, the
// others are only invisible, so a crawler reads every way and the block keeps the height of its tallest panel.

import { useRef, useState, type KeyboardEvent } from 'react'
import AiBreakable from './AiBreakable'
import AiCopy from './AiCopy'
import { AI_PROMPT_SUMMARY, AI_WAYS, AI_WAYS_LABEL, type AiWayId } from './copy-ai'

export default function AiWays() {
  const [picked, setPicked] = useState<AiWayId>('terminal')
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = AI_WAYS.findIndex((w) => w.id === picked)
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? AI_WAYS.length - 1 : -1
    if (next === -1) return
    e.preventDefault()
    const to = (next + AI_WAYS.length) % AI_WAYS.length
    setPicked(AI_WAYS[to].id)
    tabs.current[to]?.focus()
  }

  return (
    <div className="hfa-ways">
      <p className="hf-sub hfa-ways__label mono" id="hfa-ways-label">
        {AI_WAYS_LABEL}
      </p>
      <div className="hfa-ways__seg sk-seg" role="tablist" aria-labelledby="hfa-ways-label" onKeyDown={onKey}>
        {AI_WAYS.map((w, i) => (
          <button
            key={w.id}
            ref={(el) => { tabs.current[i] = el }}
            type="button"
            role="tab"
            id={`hfa-tab-${w.id}`}
            aria-selected={picked === w.id}
            aria-controls={`hfa-way-${w.id}`}
            tabIndex={picked === w.id ? 0 : -1}
            data-journey={`Front AI: way ${w.id}`}
            onClick={() => setPicked(w.id)}
          >
            {w.tab}
          </button>
        ))}
      </div>
      <div className="hfa-ways__panels">
        {AI_WAYS.map((w) => (
          <div key={w.id} className="hfa-way" role="tabpanel" id={`hfa-way-${w.id}`} aria-labelledby={`hfa-tab-${w.id}`} data-on={picked === w.id ? '1' : undefined} aria-hidden={picked === w.id ? undefined : true}>
            <p className="hfa-way__where mono">{w.where}</p>
            <p className="hfa-way__tools">{w.tools}</p>
            <p className="hfa-way__how">{w.how}</p>
            {w.long ? (
              <div className="hfa-way__long">
                <AiCopy text={w.code} label={w.copy} className="hfa-copy--line" journey="Front AI: copy prompt" />
                <details className="hfa-way__prompt">
                  <summary className="mono">{AI_PROMPT_SUMMARY}</summary>
                  <pre className="mono">{w.code}</pre>
                </details>
              </div>
            ) : (
              <div className="hfa-way__code">
                <code className="mono">
                  <AiBreakable text={w.code} />
                </code>
                <AiCopy text={w.code} label={w.copy} className="hfa-copy--line" journey={`Front AI: copy ${w.id}`} />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
