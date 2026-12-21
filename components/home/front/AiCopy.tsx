'use client'

// The copy button of the "Add it with AI" seat (./FrontAi). The text it copies is printed by the server beside it,
// so the words stay in the HTML and can still be selected by hand where the clipboard is blocked.

import { useEffect, useRef, useState } from 'react'

export default function AiCopy({ text, label, className, journey }: { text: string; label: string; className?: string; journey?: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  async function copy() {
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      // No clipboard permission (an in-app browser, an insecure origin): the older way, through a field.
      try {
        const field = document.createElement('textarea')
        field.value = text
        field.setAttribute('readonly', '')
        field.style.position = 'fixed'
        field.style.opacity = '0'
        document.body.appendChild(field)
        field.select()
        ok = document.execCommand('copy')
        field.remove()
      } catch {
        ok = false
      }
    }
    if (!ok) return
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1800)
  }

  return (
    <button type="button" className={`hfa-copy${className ? ` ${className}` : ''}`} data-copied={copied ? '1' : undefined} data-journey={journey} onClick={copy}>
      {/* Both words share one cell (./front-ai.css), so the button keeps its width when it answers. */}
      <span data-off={copied ? '1' : undefined} aria-hidden={copied ? true : undefined}>
        {label}
      </span>
      <span data-off={copied ? undefined : '1'} aria-hidden={copied ? undefined : true} role="status">
        Copied
      </span>
    </button>
  )
}
