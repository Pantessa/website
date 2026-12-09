'use client'

// The venue map's live quotes for one symbol and size, for a seat that only
// needs to READ them (a limit's "fills on" line, lib/fills-on). The same
// public read the route table makes (GET /api/markets/routes, cached 30s on
// the server), asked only while `enabled`, again every minute while the tab
// is visible. The first render has no data: the line is written without a
// pool until the answer lands, and a failed read leaves it that way.

import { useEffect, useRef, useState } from 'react'
import type { RoutesResponse } from '@/lib/symbol-venues'

const POLL_MS = 60_000
/** A size being typed asks once, when it settles. */
const FIRST_READ_MS = 300

export function useRoutesNow(symbol: string, usd: number, last: number | null, enabled: boolean): RoutesResponse | null {
  const sym = symbol.toUpperCase()
  const amount = Math.max(1, Math.round(usd))
  const key = `${sym}|${amount}`
  const [hit, setHit] = useState<{ key: string; data: RoutesResponse } | null>(null)
  // The chart's price ticks; it rides the request, it does not restart it.
  const lastRef = useRef(last)
  useEffect(() => {
    lastRef.current = last
  }, [last])

  useEffect(() => {
    if (!enabled) return
    let alive = true
    const ctrl = new AbortController()
    const read = async () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      try {
        const qs = new URLSearchParams({ symbol: sym, amount: String(amount) })
        if (lastRef.current != null && lastRef.current > 0) qs.set('last', String(lastRef.current))
        const res = await fetch(`/api/markets/routes?${qs}`, { cache: 'no-store', signal: ctrl.signal })
        if (!res.ok) return
        const data = (await res.json()) as RoutesResponse
        if (alive) setHit({ key, data })
      } catch {
        /* the line stands without a pool */
      }
    }
    const first = setTimeout(() => void read(), FIRST_READ_MS)
    const t = setInterval(() => void read(), POLL_MS)
    return () => {
      alive = false
      clearTimeout(first)
      clearInterval(t)
      ctrl.abort()
    }
  }, [enabled, sym, amount, key])

  return hit && hit.key === key ? hit.data : null
}
