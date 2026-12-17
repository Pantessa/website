// lib/crypto-pay/pack-wait.ts — "swap, then pay": a pack a wallet asked for, waiting on the swap that funds it (2026-12-17).
//
// A wallet short of USDC is offered the swap that covers the pack (lib/crypto-pay/fund-ask). Until now that was two
// errands: sign the swap, then come back and press pay again. A PackWait makes it one press. It is written when the
// swap is handed to the chat, a strip in the chat (components/pay/PackWaitStrip) reads USDC on Base until the price
// is there, and then the wallet is asked to sign the payment: the same x402 payment components/PayWithUsdc runs.
//
// What this is not: nothing here pays, signs or holds anything. The wallet signs the swap, and it signs the payment.
// A wait only decides WHEN the wallet is asked, and it asks once (`asked`): a "no" in the wallet leaves the pay
// button, never a second prompt.
//
// The record is the browser's (localStorage), so anything on the page could have written it. It can do one thing:
// have this wallet ASKED for the pack's price, to Pantessa's own payee, both of which the server names at that
// moment. So it carries no amount and no payee, only which wallet is waiting and the way back.
//
// The pure parts are pinned in scripts/core-actions-answers-pins.ts.
import { useSyncExternalStore } from 'react'
import { safeBackPath } from '@/lib/pricing-return'

export interface PackWait {
  v: 1
  /** The wallet that is swapping and will pay, lowercased. */
  address: string
  /** When the swap was handed to the chat. */
  openedAt: number
  /** The wallet has been asked to sign the payment once. It is not asked again without a press. */
  asked: boolean
  /** A pack was paid for by this wallet since: the wait is over. */
  done: boolean
  /** The page the purchase came from (a Called it record), offered once the pack is paid. */
  backHref?: string
  backLabel?: string
}

export const PACK_WAIT_KEY = 'pantessa.pack-wait.v1'
/** A swap that crosses chains lands in minutes. Past this the wait is over and nothing is asked. */
export const PACK_WAIT_TTL_MS = 45 * 60_000
/** The one door a wait serves: USDC on Base, the token the light balance read (GET /api/wallet/balances) reports. */
export const PACK_WAIT_TOKEN = 'USDC' as const
export const PACK_WAIT_CHAIN = { key: 'base', name: 'Base' } as const
const LABEL_MAX = 80

/** May a payment in this token on this chain be waited for? Only USDC on Base (not a test network, not USDT). */
export function packWaitServes(token: string, chainName: string): boolean {
  return token === PACK_WAIT_TOKEN && chainName === PACK_WAIT_CHAIN.name
}

/** A new wait for a wallet, or null when the address is not one. The way back is kept only when it is a safe path. */
export function newPackWait(i: { address: string; backHref?: string | null; backLabel?: string | null }, now: number = Date.now()): PackWait | null {
  if (!/^0x[0-9a-fA-F]{40}$/.test(i.address)) return null
  const back = safeBackPath(i.backHref)
  const label = typeof i.backLabel === 'string' ? i.backLabel.trim().slice(0, LABEL_MAX) : ''
  return { v: 1, address: i.address.toLowerCase(), openedAt: now, asked: false, done: false, ...(back ? { backHref: back, ...(label ? { backLabel: label } : {}) } : {}) }
}

/** Pure: a stored value as a live wait, or null (malformed, another version, expired, from the future). */
export function parsePackWait(raw: string | null, now: number = Date.now()): PackWait | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 1_000) return null
  let p: unknown
  try {
    p = JSON.parse(raw)
  } catch {
    return null
  }
  if (!p || typeof p !== 'object') return null
  const w = p as Partial<PackWait>
  if (w.v !== 1 || typeof w.address !== 'string' || !/^0x[0-9a-f]{40}$/.test(w.address)) return null
  if (typeof w.openedAt !== 'number' || !Number.isFinite(w.openedAt) || w.openedAt > now + 60_000 || now - w.openedAt >= PACK_WAIT_TTL_MS) return null
  const back = safeBackPath(w.backHref)
  const label = back && typeof w.backLabel === 'string' ? w.backLabel.trim().slice(0, LABEL_MAX) : ''
  // Only the fields this file knows travel on: an extra key in storage is dropped here.
  return { v: 1, address: w.address, openedAt: w.openedAt, asked: w.asked === true, done: w.done === true, ...(back ? { backHref: back, ...(label ? { backLabel: label } : {}) } : {}) }
}

/** How long until the next balance read, or null when the wait is over. Tight at first: a swap on Base lands in seconds. */
export function packWaitDelayMs(elapsedMs: number): number | null {
  if (elapsedMs >= PACK_WAIT_TTL_MS) return null
  if (elapsedMs < 3 * 60_000) return 5_000
  if (elapsedMs < 10 * 60_000) return 10_000
  return 20_000
}

/** Is the price there? An unread balance (null) is never "yes". */
export function packWaitFunded(heldUsd: number | null, priceUsd: number): boolean {
  return heldUsd !== null && Number.isFinite(heldUsd) && priceUsd > 0 && heldUsd >= priceUsd
}

/**
 * May the wallet be asked to sign the payment now, with no press? Only when all of it holds: the price is there, this
 * wait has not asked before, the connected wallet is the one that is waiting, and the tab is in front of the person.
 * It does not wait on the chat: a reply that stalls must not hold a payment whose money has already landed.
 */
export function packWaitMayAsk(i: { wait: PackWait | null; connected: string | null | undefined; funded: boolean; visible: boolean }): boolean {
  const { wait } = i
  if (!wait || wait.asked || wait.done || !i.funded || !i.visible) return false
  return typeof i.connected === 'string' && i.connected.toLowerCase() === wait.address
}

// ── The browser's copy (one wait per browser; every call guarded) ───────────────────────────────────────────────

let current: PackWait | null = null
let loaded = false
const listeners = new Set<() => void>()

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function load(): void {
  const s = storage()
  let raw: string | null = null
  try {
    raw = s?.getItem(PACK_WAIT_KEY) ?? null
  } catch {
    raw = null
  }
  current = parsePackWait(raw)
  loaded = true
}

function write(next: PackWait | null): void {
  current = next
  loaded = true
  const s = storage()
  try {
    if (next) s?.setItem(PACK_WAIT_KEY, JSON.stringify(next))
    else s?.removeItem(PACK_WAIT_KEY)
  } catch {
    /* storage blocked: the wait lives in this tab only */
  }
  for (const l of listeners) l()
}

/** The live wait, or null. Reads storage on first use. */
export function readPackWait(): PackWait | null {
  if (!loaded) load()
  // A wait can run out while the tab sits open. Dropped quietly: this is read during a render, so nobody is told.
  if (current && Date.now() - current.openedAt >= PACK_WAIT_TTL_MS) {
    current = null
    try {
      storage()?.removeItem(PACK_WAIT_KEY)
    } catch {
      /* nothing to remove */
    }
  }
  return current
}

/** Start waiting for this wallet's swap. Returns false when the address is not one (nothing is written). */
export function savePackWait(i: { address: string; backHref?: string | null; backLabel?: string | null }): boolean {
  const w = newPackWait(i)
  if (!w) return false
  write(w)
  return true
}

export function clearPackWait(): void {
  write(null)
}

/** The wallet is about to be asked: recorded first, so a reload or a second tab never asks again by itself. */
export function markPackWaitAsked(): void {
  const w = readPackWait()
  if (w && !w.asked) write({ ...w, asked: true })
}

/** A pack was paid for by `address` (anywhere on the site): a wait for that wallet is over. */
export function settlePackWait(address: string): void {
  const w = readPackWait()
  if (w && !w.done && w.address === address.toLowerCase()) write({ ...w, asked: true, done: true })
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  // Another tab asked, paid or stopped: this one follows.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== PACK_WAIT_KEY) return
    load()
    l()
  }
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(l)
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
  }
}

/** The live wait in this browser, kept current. Null on the server and until the page has mounted. */
export function usePackWait(): PackWait | null {
  return useSyncExternalStore(subscribe, readPackWait, () => null)
}
