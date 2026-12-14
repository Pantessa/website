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
//   funding (7 days, paged) and the account mode      every 5 min
// A hidden tab reads nothing; coming back reads at once.
//
// A refresh that fails keeps the last good part on screen (and `staleSince`
// says the account state is old); a part that has NEVER been read stays null
// and the view names it in `unread`.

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
const TICK_MS = 2_500
const STALE_MS = 45_000

interface Entry {
  raw: HlAccountRaw
  /** When the account state last read cleanly. */
  at: number | null
}

/** Per tab, per address: a remount (a density change, a second section)
 *  draws what was last read instead of a skeleton. */
const cache = new Map<string, Entry>()

const emptyRaw = (): HlAccountRaw => ({ states: {}, orders: {} })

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
  const [entry, setEntry] = useState<Entry | null>(null)
  const [failed, setFailed] = useState(false)
  const [staleSince, setStaleSince] = useState<number | null>(null)
  const kick = useRef<() => void>(() => {})

  useEffect(() => {
    if (!key) {
      setEntry(null)
      setFailed(false)
      setStaleSince(null)
      return
    }
    const ctl = new AbortController()
    let live = true
    let cur: Entry = cache.get(key) ?? { raw: emptyRaw(), at: null }
    setEntry(cache.has(key) ? cur : null)
    setFailed(false)
    const due: Record<Part, number> = { state: 0, orders: 0, portfolio: 0, fills: 0, slow: 0 }
    const busy: Record<Part, boolean> = { state: false, orders: false, portfolio: false, fills: false, slow: false }
    let dexes = ['', 'xyz']

    const commit = (patch: (raw: HlAccountRaw) => HlAccountRaw, stateOk?: boolean) => {
      if (!live) return
      cur = { raw: patch(cur.raw), at: stateOk ? Date.now() : cur.at }
      cache.set(key, cur)
      setEntry(cur)
      if (stateOk) setStaleSince(null)
    }
    /** Keep the last good value when a refresh fails. */
    const keep = <T,>(next: T | null, prev: T | null | undefined): T | null => (next != null ? next : prev ?? null)

    const run = async (part: Part) => {
      if (busy[part]) return
      busy[part] = true
      due[part] = Date.now() + EVERY[part]
      try {
        if (part === 'state') {
          const { states, spot } = await readHlStates(key, dexes, ctl.signal)
          const ok = states[''] != null
          commit((raw) => {
            const merged: HlAccountRaw['states'] = { ...raw.states }
            for (const d of dexes) merged[d] = keep(states[d] ?? null, raw.states[d])
            return { ...raw, states: merged, spot: keep(spot, raw.spot) }
          }, ok)
          if (live && !ok && cur.at == null) setFailed(true)
          if (live && ok) setFailed(false)
        } else if (part === 'orders') {
          const orders = await readHlOrders(key, dexes, ctl.signal)
          commit((raw) => {
            const merged: HlAccountRaw['orders'] = { ...raw.orders }
            for (const d of dexes) merged[d] = keep(orders[d] ?? null, raw.orders[d])
            return { ...raw, orders: merged }
          })
        } else if (part === 'portfolio') {
          const portfolio = await readHlPortfolio(key, ctl.signal)
          commit((raw) => ({ ...raw, portfolio: keep(portfolio, raw.portfolio) }))
        } else if (part === 'fills') {
          const fills = await readHlFills(key, ctl.signal)
          commit((raw) => ({ ...raw, fills: keep(fills, raw.fills) }))
        } else {
          // The mode first and on its own: "available to trade" waits on it,
          // and the funding read can take several pages.
          const abstraction = await readHlAbstraction(key, ctl.signal)
          commit((raw) => ({ ...raw, abstraction: keep(abstraction, raw.abstraction) }))
          const funding = await readHlFunding(key, Date.now(), ctl.signal)
          commit((raw) => ({ ...raw, funding: keep(funding, raw.funding) }))
        }
        // A builder dex first seen in the fills or the funding joins the
        // next state and orders reads.
        if (part === 'fills' || part === 'slow') {
          const more = hlDexesSeen(cur.raw)
          if (more.length > 0) {
            dexes = [...dexes, ...more.filter((d) => !dexes.includes(d))]
            due.state = 0
            due.orders = 0
          }
        }
      } finally {
        busy[part] = false
      }
    }

    const tick = () => {
      if (!live || document.hidden) return
      const t = Date.now()
      for (const part of Object.keys(EVERY) as Part[]) if (t >= due[part]) void run(part)
      setStaleSince(cur.at != null && t - cur.at > STALE_MS ? cur.at : null)
    }
    kick.current = () => {
      for (const part of Object.keys(EVERY) as Part[]) due[part] = 0
      tick()
    }
    tick()
    const timer = setInterval(tick, TICK_MS)
    const onVisible = () => {
      if (!document.hidden) tick()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      ctl.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [key])

  const account = useMemo(() => (entry && entry.raw.states[''] != null ? hlAccountView(entry.raw) : null), [entry])
  const refresh = useCallback(() => kick.current(), [])
  return { account, failed, staleSince, refresh }
}
