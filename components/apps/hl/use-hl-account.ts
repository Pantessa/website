'use client'

// The Hyperliquid account, kept fresh while the tab is visible (squad hyper,
// lane `account`). The browser reads the venue's keyless info API itself
// (lib/hl-account): no route of ours, no key, nothing stored.
//
// How often, and why not faster: the venue budgets reads per IP, and the page
// shares that budget with the markets block and the live tape.
//   account state (positions, value, margin) + spot   every 5 s (the cheapest read the venue has)
//   resting orders                                    every 20 s
//   P&L history                                       every 30 s
//   fills                                             every 60 s
//   the account mode, then funding (7 days, paged)    every 5 min
// A hidden tab reads nothing; coming back reads at once. A read that fails
// waits twice as long before it tries again (up to a minute), so a venue
// that is refusing us is not asked harder.
//
// ONE poller per address per tab, however many sections ask (the desktop
// page and the phone screen can both be mounted): the first subscriber starts
// it; a few seconds after the last one leaves it stops and aborts what is in
// flight.
//
// A refresh that fails keeps the last good part on screen (`staleSince` says
// the account state is old); a part that has NEVER been read stays null and
// the view names it in `unread`.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  hlAccountView,
  hlDexesSeen,
  readHlAbstraction,
  readHlFills,
  readHlFunding,
  readHlOrders,
  readHlPortfolio,
  readHlStates,
  type HlAccount,
  type HlAccountRaw,
} from '@/lib/hl-account'

const EVERY = { state: 5_000, orders: 20_000, portfolio: 30_000, fills: 60_000, slow: 300_000 } as const
type Part = keyof typeof EVERY
const PARTS = Object.keys(EVERY) as Part[]
const TICK_MS = 2_500
const STALE_MS = 45_000
const BACKOFF_CAP_MS = 60_000
const IDLE_STOP_MS = 4_000

interface Snapshot {
  /** What has been read. null until the account state has landed once. */
  raw: HlAccountRaw | null
  /** The first state read failed and there is nothing to draw. */
  failed: boolean
  /** When the account state last read cleanly, once that is over 45 s ago. */
  staleSince: number | null
}

interface Poller {
  subscribe: (fn: (s: Snapshot) => void) => () => void
  kick: () => void
}

const EMPTY: Snapshot = { raw: null, failed: false, staleSince: null }

/** Per tab, per address: a remount (a density change, the other layout)
 *  draws what was last read instead of a skeleton. */
const lastRead = new Map<string, { raw: HlAccountRaw; at: number | null }>()
const pollers = new Map<string, Poller>()

function makePoller(key: string): Poller {
  const kept = lastRead.get(key)
  let raw: HlAccountRaw = kept?.raw ?? { states: {}, orders: {} }
  let at: number | null = kept?.at ?? null
  let snap: Snapshot = { raw: raw.states[''] != null ? raw : null, failed: false, staleSince: null }
  const subs = new Set<(s: Snapshot) => void>()
  let ctl: AbortController | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  let dexes = ['', 'xyz']
  const due: Record<Part, number> = { state: 0, orders: 0, portfolio: 0, fills: 0, slow: 0 }
  const busy: Record<Part, boolean> = { state: false, orders: false, portfolio: false, fills: false, slow: false }
  const fails: Record<Part, number> = { state: 0, orders: 0, portfolio: 0, fills: 0, slow: 0 }

  const emit = (next: Snapshot) => {
    snap = next
    for (const fn of subs) fn(snap)
  }
  const commit = (patch: (r: HlAccountRaw) => HlAccountRaw, stateOk?: boolean) => {
    raw = patch(raw)
    if (stateOk) at = Date.now()
    lastRead.set(key, { raw, at })
    emit({ raw: raw.states[''] != null ? raw : null, failed: stateOk ? false : snap.failed, staleSince: stateOk ? null : snap.staleSince })
  }
  /** Keep the last good value when a refresh fails. */
  const keep = <T,>(next: T | null, prev: T | null | undefined): T | null => (next != null ? next : prev ?? null)

  const run = async (part: Part) => {
    const signal = ctl?.signal
    if (busy[part] || !signal) return
    busy[part] = true
    let ok = false
    try {
      if (part === 'state') {
        const { states, spot } = await readHlStates(key, dexes, signal)
        if (signal.aborted) return
        ok = states[''] != null
        commit((r) => {
          const merged: HlAccountRaw['states'] = { ...r.states }
          for (const d of dexes) merged[d] = keep(states[d] ?? null, r.states[d])
          return { ...r, states: merged, spot: keep(spot, r.spot) }
        }, ok)
        if (!ok && at == null && !snap.failed) emit({ ...snap, failed: true })
      } else if (part === 'orders') {
        const orders = await readHlOrders(key, dexes, signal)
        if (signal.aborted) return
        ok = orders[''] != null
        commit((r) => {
          const merged: HlAccountRaw['orders'] = { ...r.orders }
          for (const d of dexes) merged[d] = keep(orders[d] ?? null, r.orders[d])
          return { ...r, orders: merged }
        })
      } else if (part === 'portfolio') {
        const portfolio = await readHlPortfolio(key, signal)
        if (signal.aborted) return
        ok = portfolio != null
        commit((r) => ({ ...r, portfolio: keep(portfolio, r.portfolio) }))
      } else if (part === 'fills') {
        const fills = await readHlFills(key, signal)
        if (signal.aborted) return
        ok = fills != null
        commit((r) => ({ ...r, fills: keep(fills, r.fills) }))
      } else {
        // The mode first and on its own: "available to trade" waits on it,
        // and the funding read can take several pages.
        const abstraction = await readHlAbstraction(key, signal)
        if (signal.aborted) return
        commit((r) => ({ ...r, abstraction: keep(abstraction, r.abstraction) }))
        const funding = await readHlFunding(key, Date.now(), signal)
        if (signal.aborted) return
        ok = funding != null && abstraction != null
        commit((r) => ({ ...r, funding: keep(funding, r.funding) }))
      }
      // A builder dex first seen in the fills or the funding joins the next
      // state and orders reads.
      if (part === 'fills' || part === 'slow') {
        const more = hlDexesSeen(raw).filter((d) => !dexes.includes(d))
        if (more.length > 0) {
          dexes = [...dexes, ...more]
          due.state = 0
          due.orders = 0
        }
      }
    } finally {
      busy[part] = false
      if (!signal.aborted) {
        fails[part] = ok ? 0 : fails[part] + 1
        const wait = ok ? EVERY[part] : Math.max(EVERY[part], Math.min(BACKOFF_CAP_MS, EVERY[part] * 2 ** fails[part]))
        // `due` may have been zeroed above (a new dex): keep that.
        if (due[part] !== 0 || !ok) due[part] = Date.now() + wait
      }
    }
  }

  const tick = () => {
    if (!ctl || document.hidden) return
    const t = Date.now()
    for (const part of PARTS) {
      if (t >= due[part] && !busy[part]) {
        // Claimed now, so the next tick does not start it again; `run` sets
        // the real time when it finishes.
        due[part] = t + EVERY[part]
        void run(part)
      }
    }
    const stale = at != null && t - at > STALE_MS ? at : null
    if (stale !== snap.staleSince) emit({ ...snap, staleSince: stale })
  }
  const onVisible = () => {
    if (!document.hidden) tick()
  }
  const start = () => {
    ctl = new AbortController()
    for (const part of PARTS) {
      due[part] = 0
      busy[part] = false
    }
    tick()
    timer = setInterval(tick, TICK_MS)
    document.addEventListener('visibilitychange', onVisible)
  }
  const stop = () => {
    ctl?.abort()
    ctl = null
    if (timer) clearInterval(timer)
    timer = null
    document.removeEventListener('visibilitychange', onVisible)
    pollers.delete(key)
  }

  // The section remounts when the scan's tiles land (and twice in React's
  // dev double-run). Stopping at once would abort the first reads and start
  // them all over, so the poller idles a few seconds before it lets go.
  let idle: ReturnType<typeof setTimeout> | null = null
  return {
    subscribe(fn) {
      if (idle) clearTimeout(idle)
      idle = null
      subs.add(fn)
      if (!ctl) start()
      fn(snap)
      return () => {
        subs.delete(fn)
        if (subs.size === 0 && !idle) {
          idle = setTimeout(() => {
            idle = null
            if (subs.size === 0) stop()
          }, IDLE_STOP_MS)
        }
      }
    },
    kick() {
      for (const part of PARTS) {
        due[part] = 0
        fails[part] = 0
      }
      tick()
    },
  }
}

export interface HlAccountLive {
  /** null until the account state has been read once. */
  account: HlAccount | null
  /** True when the first state read failed and nothing is on screen. */
  failed: boolean
  /** Set when the last good state read is older than 45 s. */
  staleSince: number | null
  refresh: () => void
}

export function useHlAccount(address: string): HlAccountLive {
  const key = /^0x[0-9a-fA-F]{40}$/.test(address) ? address.toLowerCase() : ''
  // The first render, on the server and in the browser, is the empty state:
  // the wallet and its data arrive after mount.
  const [snap, setSnap] = useState<Snapshot>(EMPTY)
  const kick = useRef<() => void>(() => {})

  useEffect(() => {
    if (!key) {
      setSnap(EMPTY)
      kick.current = () => {}
      return
    }
    let poller = pollers.get(key)
    if (!poller) {
      poller = makePoller(key)
      pollers.set(key, poller)
    }
    kick.current = poller.kick
    return poller.subscribe(setSnap)
  }, [key])

  const account = useMemo(() => (snap.raw ? hlAccountView(snap.raw) : null), [snap.raw])
  const refresh = useCallback(() => kick.current(), [])
  return { account, failed: snap.failed, staleSince: snap.staleSince, refresh }
}
