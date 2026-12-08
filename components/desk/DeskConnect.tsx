'use client'

// The connect block on /desk: one endpoint, four ways to reach it. Tabs with a copy button.
// The snippets come from app/desk/copy.ts as props, so they are in the served HTML too.

import { useState } from 'react'
import type { DeskSnippet } from '@/app/desk/copy'

export default function DeskConnect({ snippets }: { snippets: DeskSnippet[] }) {
  const [on, setOn] = useState(snippets[0].id)
  const [copied, setCopied] = useState(false)
  const cur = snippets.find((s) => s.id === on) ?? snippets[0]

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cur.code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* clipboard blocked: the block can still be selected by hand */
    }
  }

  return (
    <div className="agd-connect">
      <div className="agd-tabs" role="tablist" aria-label="Ways to connect">
        {snippets.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            id={`agd-tab-${s.id}`}
            aria-selected={s.id === cur.id}
            aria-controls={`agd-panel-${s.id}`}
            className="agd-tab"
            data-on={s.id === cur.id ? '1' : '0'}
            onClick={() => {
              setOn(s.id)
              setCopied(false)
            }}
          >
            {s.tab}
          </button>
        ))}
      </div>
      {/* Every panel is in the HTML (a crawler, or an agent reading the page, sees all four). */}
      {snippets.map((s) => (
        <div key={s.id} role="tabpanel" id={`agd-panel-${s.id}`} aria-labelledby={`agd-tab-${s.id}`} hidden={s.id !== cur.id} className="agd-panel">
          <p className="agd-panel__note">{s.note}</p>
          <pre className="agd-code mono">{s.code}</pre>
        </div>
      ))}
      <button type="button" className="agd-btn agd-btn--ghost agd-connect__copy" onClick={copy} data-journey={`Copy desk snippet: ${cur.tab}`}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}
