'use client'

// lib/answers-balance.ts — the signed-in wallet's spendable answers, for the account menu (2026-12-18).
//
// One number from GET /api/billing/answers (plan answers left this month plus the bank). It is read when a wallet
// signs in, when `refreshOn` turns true (the menu opening), and when anything on the page says the balance changed
// (ANSWERS_CHANGED_EVENT: a purchase that just settled). Null until it is known and whenever it could not be read:
// the menu then draws no row, never a zero nobody measured.
import { useEffect, useState } from 'react'

export const ANSWERS_CHANGED_EVENT = 'pantessa:answers-changed'

export function useAnswersBalance(sessionAddress: string | null, refreshOn = false): number | null {
  const [answers, setAnswers] = useState<number | null>(null)

  useEffect(() => {
    if (!sessionAddress) {
      setAnswers(null)
      return
    }
    let live = true
    const read = () => {
      fetch('/api/billing/answers', { cache: 'no-store' })
        .then((r) => (r.ok ? (r.json() as Promise<{ answers?: unknown }>) : null))
        .then((d) => {
          if (live && d && typeof d.answers === 'number' && Number.isFinite(d.answers)) setAnswers(d.answers)
        })
        .catch(() => undefined)
    }
    read()
    window.addEventListener(ANSWERS_CHANGED_EVENT, read)
    return () => {
      live = false
      window.removeEventListener(ANSWERS_CHANGED_EVENT, read)
    }
  }, [sessionAddress, refreshOn])

  return answers
}
