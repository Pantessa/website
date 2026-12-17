// lib/crypto-pay/run-phase.ts — where the one x402 payment on the page is, for anything that draws it (2026-12-17).
//
// components/PayWithUsdc runs the payment; components/pay/X402Run draws its steps. A page can hold two pay buttons
// and one strip, and only one payment runs at a time (PayWithUsdc's own rule), so the phase is one value for the tab
// and not a prop. Client-safe: no Node, no database, no network.
import { useSyncExternalStore } from 'react'

/**
 * idle: nothing has been pressed. price: the browser is asking the price (the 402). sign: the wallet is being asked
 * to sign. settle: the signed payment is with the facilitator. done: the answers were added. short: the wallet does
 * not hold the price in that token. stopped: the run ended any other way, and nothing was charged.
 */
export type PayPhase = 'idle' | 'price' | 'sign' | 'settle' | 'done' | 'short' | 'stopped'

let phase: PayPhase = 'idle'
const listeners = new Set<() => void>()

export function setPayPhase(next: PayPhase): void {
  if (next === phase) return
  phase = next
  for (const l of listeners) l()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** The phase of the payment running in this tab. 'idle' on the server and before a press. */
export function usePayPhase(): PayPhase {
  return useSyncExternalStore(subscribe, () => phase, () => 'idle' as const)
}

/** How many of the strip's four steps are finished at a phase, and which one is running (-1: none). Pure. */
export function stepsAt(p: PayPhase): { finished: number; running: number } {
  if (p === 'price') return { finished: 0, running: 0 }
  if (p === 'sign') return { finished: 2, running: 2 }
  if (p === 'settle') return { finished: 3, running: 3 }
  if (p === 'done') return { finished: 4, running: -1 }
  if (p === 'short') return { finished: 2, running: -1 }
  return { finished: 0, running: -1 }
}
