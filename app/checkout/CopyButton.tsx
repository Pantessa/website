'use client'

import { useState } from 'react'

/** Copies `text`. The text itself is printed by the server beside this button, so it stays in the HTML. */
export default function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="pco-copy mono"
      data-copied={copied ? '1' : undefined}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1800)
        } catch {
          /* clipboard blocked: the block beside this button can still be selected */
        }
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  )
}
