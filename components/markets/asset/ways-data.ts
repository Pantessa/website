'use client'

// The Ways picture's data (squad asset-page, lane `ways`, 2026-12-08): the
// venue map with live quotes (GET /api/markets/routes) and the wallet's own
// funding answer (GET /api/markets/routes/funding), read the way the route
// table reads them: on mount, every 30s while the tab is visible, and again
// when the size changes. The wallet's answer is keyed by wallet + symbol, so
// a switched wallet never shows another wallet's chains.
//
// The first render has neither: the first HTML is the wallet-less, quote-less
// state, the same on the server and in a cold browser.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from '@/lib/session'
import type { RoutesResponse } from '@/lib/symbol-venues'
import type { WalletRead } from './ways-plan'
import type { FundRoutesWithChains } from './ways-wallet'

const POLL_MS = 30_000

/**
 * DEVELOPMENT ONLY: `?previewWallet=0x…` draws that public address's picture
 * without connecting anything, so the wallet states can be looked at locally.
 * `process.env.NODE_ENV` is inlined at build time, so in a production build
 * this function is `return null` and the parameter's name is not in the
 * bundle. It only ever READS balances; a button pressed in a preview still
 * goes through the page's own door, where no wallet is connected.
 */
function usePreviewWallet(): string | null {
  const [address, setAddress] = useState<string | null>(null)
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return
    const v = new URLSearchParams(window.location.search).get('previewWallet')
    if (v) setAddress(v)
  }, [])
  return process.env.NODE_ENV === 'production' ? null : address
}

export interface WaysData {
  data: RoutesResponse | null
  state: 'idle' | 'loading' | 'ready' | 'error'
  wallet: WalletRead
  /** The address the wallet read is for (null = nobody). */
  address: string | null
  /** True when the address is a development preview, not a connected wallet. */
  preview: boolean
}

export function useWaysData(pairSymbol: string, usd: number, last: number | null, debounceMs: number): WaysData {
  const { walletAddress } = useSession()
  const previewAddress = usePreviewWallet()
  const address = previewAddress ?? walletAddress ?? null
  const [data, setData] = useState<RoutesResponse | null>(null)
  const [state, setState] = useState<WaysData['state']>('idle')
  const [funding, setFunding] = useState<{ key: string; body: FundRoutesWithChains | null } | null>(null)
  const seq = useRef(0)
  const fundSeq = useRef(0)
  const fundBase = address ? `${address.toLowerCase()}|${pairSymbol}|` : null

  const loadFunding = useCallback(async () => {
    const id = ++fundSeq.current
    if (!address || !fundBase) return
    const key = `${fundBase}${usd}`
    const qs = new URLSearchParams({ symbol: pairSymbol, amount: String(usd), address })
    try {
      const res = await fetch(`/api/markets/routes/funding?${qs}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      const body = (await res.json()) as FundRoutesWithChains
      if (id === fundSeq.current) setFunding({ key, body })
    } catch {
      // Keep the last good read for this wallet; a first read that fails is "could not read".
      if (id === fundSeq.current) setFunding((f) => (f?.key.startsWith(fundBase) && f.body ? f : { key, body: null }))
    }
  }, [address, fundBase, pairSymbol, usd])

  const load = useCallback(async () => {
    void loadFunding()
    const id = ++seq.current
    setState((s) => (s === 'ready' ? s : 'loading'))
    const qs = new URLSearchParams({ symbol: pairSymbol, amount: String(usd) })
    if (last && Number.isFinite(last) && last > 0) qs.set('last', String(last))
    try {
      const res = await fetch(`/api/markets/routes?${qs}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      const body = (await res.json()) as RoutesResponse
      if (id !== seq.current) return
      setData(body)
      setState('ready')
    } catch {
      if (id !== seq.current) return
      setState((s) => (s === 'ready' ? s : 'error'))
    }
  }, [pairSymbol, usd, last, loadFunding])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let alive = true
    const tick = async () => {
      if (!alive) return
      if (document.visibilityState === 'visible') await load()
      timer = setTimeout(tick, POLL_MS)
    }
    const debounce = setTimeout(tick, debounceMs)
    return () => {
      alive = false
      clearTimeout(debounce)
      if (timer) clearTimeout(timer)
    }
  }, [load, debounceMs])

  const wallet = useMemo<WalletRead>(() => {
    if (!address || !fundBase) return { kind: 'none' }
    if (!funding?.key.startsWith(fundBase)) return { kind: 'pending' }
    // A scan that could not run has no chains to draw; a partial one names each chain it missed.
    if (!funding.body || (funding.body.state === 'unread' && !funding.body.chains?.length)) return { kind: 'unread' }
    return { kind: 'read', body: funding.body }
  }, [address, fundBase, funding])

  return { data, state, wallet, address, preview: !!previewAddress }
}
