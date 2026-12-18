'use client'

// A Checkout order as the last step of a job (lib/checkout/order-step, 2026-12-18): the pay page's own button, inside
// the job card. It reads the order the way the pay page does (the public read: name, amount, status, way back) and
// draws components/checkout/PayOrder in its compact form. Where the money goes is named by the server's challenge at
// press time; nothing in the job or on this card holds an address.
import { useEffect, useState } from 'react'
import PayOrder, { type PublicOrder } from './PayOrder'

export default function OrderStepPay({ orderId, onPaid }: { orderId: string; onPaid?: () => void }) {
  const [order, setOrder] = useState<PublicOrder | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (!/^co_[a-z0-9]{24}$/.test(orderId)) {
      setMissing(true)
      return
    }
    let alive = true
    fetch(`/api/checkout/orders/${orderId}/public`, { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error('unread')
        const data = (await r.json()) as PublicOrder
        if (alive) setOrder(data)
      })
      .catch(() => {
        if (alive) setMissing(true)
      })
    return () => {
      alive = false
    }
  }, [orderId])
  if (missing) return <p className="cko__note mono">This order could not be read just now. Nothing was charged. Reload to try again.</p>
  if (!order) return null
  return (
    <div data-order-step={orderId}>
      <PayOrder order={order} step={{ onPaid: onPaid ?? (() => {}) }} />
    </div>
  )
}
