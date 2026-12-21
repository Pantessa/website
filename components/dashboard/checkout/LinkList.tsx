'use client'

// Dashboard · Checkout · PAY LINKS · the list: each link with what it is for, the amount, open or closed, how many
// times it was paid (when the server could count), Copy, and Close / Open again. One card per link, so it reads on a
// phone as well as on a wide screen.

import { useCallback, useState } from 'react'
import type { PayLink } from './types'

/** Copy text, and say so for two seconds. Falls back to a hidden field where the clipboard API is not offered. */
export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null)
  const copy = useCallback(async (text: string) => {
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      const t = document.createElement('textarea')
      t.value = text
      t.setAttribute('readonly', '')
      t.style.position = 'fixed'
      t.style.opacity = '0'
      document.body.appendChild(t)
      t.select()
      try {
        ok = document.execCommand('copy')
      } catch {}
      t.remove()
    }
    if (ok) {
      setCopied(text)
      setTimeout(() => setCopied((c) => (c === text ? null : c)), 2000)
    }
  }, [])
  return { copied: copied !== null, copiedText: copied, copy }
}

export function moneyOf(amount: string | null, currency: string | null): string {
  if (!amount || !currency) return ''
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(Number(amount))
  } catch {
    return `${amount} ${currency}`
  }
}

type State = 'open' | 'closed' | 'paid'
const stateOf = (l: PayLink): State => (l.once && (l.paidCount ?? 0) > 0 ? 'paid' : l.active ? 'open' : 'closed')
const STATE_WORD: Record<State, string> = { open: 'Open', closed: 'Closed', paid: 'Paid' }

function paidLine(l: PayLink): string | null {
  if (l.paidCount === undefined) return null
  if (l.paidCount === 0) return 'Not paid yet'
  return l.paidCount === 1 ? 'Paid once' : `Paid ${l.paidCount} times`
}

export default function LinkList({ links, loaded, busy, onActive }: { links: PayLink[]; loaded: boolean; busy: boolean; onActive: (id: string, active: boolean) => void }) {
  const { copiedText, copy } = useCopy()
  if (!loaded) return <p className="mono text-xs text-[color:var(--muted)] mt-6">Reading your links…</p>
  if (!links.length) {
    return (
      <div className="max-w-xl mt-6 border border-dashed border-[color:var(--line)] p-4" data-checkout-links-empty>
        <p className="text-sm">No links yet.</p>
        <p className="text-[13px] leading-relaxed text-[color:var(--muted)] mt-1">Your first one takes a name and an amount. Each link you make shows up here, with whether it was paid.</p>
      </div>
    )
  }
  return (
    <div className="mt-8" data-checkout-links>
      <h3 className="mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] mb-2">Your links ({links.length})</h3>
      <ul className="max-w-3xl border-t border-[color:var(--line)] list-none m-0 p-0">
        {links.map((l) => {
          const st = stateOf(l)
          const paid = paidLine(l)
          return (
            <li key={l.id} className="border-b border-[color:var(--line)] py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4" data-checkout-link-row={l.id} data-state={st}>
              <div className="min-w-0 flex-1">
                <p className="text-sm [overflow-wrap:anywhere]">
                  {l.title}
                  {l.livemode ? '' : <span className="mono text-[11px] text-[color:var(--muted)]"> (test)</span>}
                </p>
                <p className="mono text-[12px] text-[color:var(--muted)] mt-0.5 flex flex-wrap gap-x-3">
                  <span>{l.priced === 'fixed' ? moneyOf(l.amount, l.currency) : 'Priced by your server'}</span>
                  <span>{l.once ? 'One payment' : 'Many payments'}</span>
                  {paid ? <span>{paid}</span> : null}
                </p>
              </div>
              <div className="flex items-center gap-3 flex-none">
                <span
                  className="mono text-[11px] uppercase tracking-wider px-2 py-0.5 border"
                  style={st === 'paid' ? { color: 'var(--up)', borderColor: 'var(--up)' } : st === 'open' ? { borderColor: 'var(--line-2, var(--line))' } : { color: 'var(--muted-2)', borderColor: 'var(--line)' }}
                  data-checkout-link-state
                >
                  {STATE_WORD[st]}
                </span>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => void copy(l.url)} aria-label={`Copy the link for ${l.title}`}>
                  {copiedText === l.url ? 'Copied' : 'Copy'}
                </button>
                {st === 'paid' ? null : (
                  <button type="button" className="underline underline-offset-4 text-[13px]" disabled={busy} onClick={() => onActive(l.id, !l.active)} data-checkout-link-toggle>
                    {l.active ? 'Close' : 'Open again'}
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
