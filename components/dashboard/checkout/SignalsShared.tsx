'use client'

// Dashboard · Checkout · what SignalsPanel and OrdersPanel share: the deliveries read (GET
// /api/checkout/merchant/deliveries), a nudge so both panels re-read after a test or a "Send again", the plain words
// for a delivery's outcome, and a transaction's explorer address.

import { useCallback, useEffect, useState } from 'react'

export interface DeliveryView {
  id: string
  eventType: string
  eventId: string
  orderId: string | null
  host: string | null
  status: number | null
  error: string | null
  ms: number | null
  attempt: number
  manual: boolean
  at: string
}
export interface OrderHook {
  deliveredAt: string | null
  rounds: number
  last: { status: number | null; error: string | null; at: string } | null
}
export interface SignalResult {
  ok: boolean
  eventId: string
  eventType: string
  host: string | null
  last: { status: number | null; error: string | null; ms: number } | null
  tries: number
}

export const TEST_EVENT = 'checkout.test'
export const PAID_EVENT = 'checkout.order.paid'

const NUDGE = 'pantessa:checkout-deliveries'
export const nudgeDeliveries = () => window.dispatchEvent(new Event(NUDGE))

/** The store's latest deliveries and its orders' webhook state. `null` until the first read lands. */
export function useDeliveries(): { deliveries: DeliveryView[] | null; orders: Record<string, OrderHook>; reload: () => Promise<void> } {
  const [deliveries, setDeliveries] = useState<DeliveryView[] | null>(null)
  const [orders, setOrders] = useState<Record<string, OrderHook>>({})
  const reload = useCallback(async () => {
    const r = await fetch('/api/checkout/merchant/deliveries', { cache: 'no-store' }).catch(() => null)
    if (!r?.ok) {
      setDeliveries((d) => d ?? [])
      return
    }
    const data = (await r.json().catch(() => null)) as { deliveries?: DeliveryView[]; orders?: Record<string, OrderHook> } | null
    setDeliveries(data?.deliveries ?? [])
    setOrders(data?.orders ?? {})
  }, [])
  useEffect(() => {
    void reload()
    const on = () => void reload()
    window.addEventListener(NUDGE, on)
    return () => window.removeEventListener(NUDGE, on)
  }, [reload])
  return { deliveries, orders, reload }
}

/** One line for what happened, and up to two things to check when it did not land. */
export function outcomeWords(o: { status: number | null; error: string | null; ms: number | null }): { ok: boolean; line: string; checks: string[] } {
  const ms = o.ms !== null ? ` in ${o.ms} ms` : ''
  if (o.status !== null && o.status >= 200 && o.status < 300) return { ok: true, line: `Delivered. Your server answered ${o.status}${ms}.`, checks: [] }
  if (o.status !== null) {
    if (o.status === 400 || o.status === 401 || o.status === 403)
      return { ok: false, line: `Your server answered ${o.status}${ms}: it refused the message.`, checks: ['The secret on your server (PANTESSA_WEBHOOK_SECRET) is the one this store was given. A new webhook secret replaces the old one.', 'Your handler checks the signature against the raw body, before it parses the JSON.'] }
    if (o.status === 404 || o.status === 405)
      return { ok: false, line: `Your server answered ${o.status}${ms}: nothing there takes this message.`, checks: ['The webhook address and its path are spelled exactly as your server serves them.', 'That address accepts a POST request.'] }
    if (o.status >= 500)
      return { ok: false, line: `Your server answered ${o.status}${ms}: it failed while handling the message.`, checks: ['Your server\'s logs, at the time shown.', 'Your handler answers 200 to an event type it does not use, such as checkout.test.'] }
    return { ok: false, line: `Your server answered ${o.status}${ms}. Only a 2xx answer counts as delivered.`, checks: ['Your handler answers 200 once it has the message.', 'Nothing in front of it (a login page, a firewall) answers instead.'] }
  }
  switch (o.error) {
    case 'timeout':
      return { ok: false, line: 'No answer within 5 seconds.', checks: ['Your server is running and can be reached from the internet.', 'Your handler answers first and does slow work (emails, calendars) after.'] }
    case 'redirect':
      return { ok: false, line: 'Your server answered with a redirect. Webhooks do not follow redirects.', checks: ['Use the final address, often the one with www or with https.', 'Open the address in a browser and copy where it ends up.'] }
    case 'not_public':
      return { ok: false, line: 'The address does not lead to a public server, so nothing was sent.', checks: ['The hostname is spelled right and its DNS points at your server.', 'It is not a private or local address (Pantessa only sends to the public internet).'] }
    case 'bad_url':
      return { ok: false, line: 'Pantessa may not send to this address, so nothing was sent.', checks: ['It starts with https:// and has no port or password in it.', 'It is a hostname, not a bare IP address.'] }
    default:
      return { ok: false, line: 'Your server could not be reached.', checks: ['The address is spelled right and the server is up.', 'It can be reached from the internet, not only from your own network.'] }
  }
}

/** The explorer page for a transaction, when the chain is one we know. */
export function txHref(txHash: string | null | undefined, chainId?: number | null, network?: string | null): string | null {
  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return null
  const id = chainId ?? (network?.startsWith('eip155:') ? Number(network.slice(7)) : null)
  const base: Record<number, string> = { 8453: 'https://basescan.org/tx/', 84532: 'https://sepolia.basescan.org/tx/', 4663: 'https://robinhoodchain.blockscout.com/tx/' }
  return id && base[id] ? base[id] + txHash : null
}

export const when = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}
