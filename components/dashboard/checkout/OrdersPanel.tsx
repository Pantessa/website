'use client'

// Dashboard · Checkout · RECENT ORDERS. Draws the orders the page already read (GET /api/checkout/merchant).
// Mounted by app/dashboard/checkout/page.tsx.

import { heading, type Merchant, type Order } from './types'

export default function OrdersPanel({ orders }: { merchant: Merchant; orders: Order[] }) {
  return (
    <>
      <h2 className={heading}>Recent orders</h2>
      {orders.length === 0 ? <p className="text-sm text-[color:var(--muted)]">No orders yet.</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full text-sm mono" data-checkout-orders>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id} className="border-t border-[color:var(--line)]">
                <td className="py-2 pr-3 whitespace-nowrap">{new Date(o.createdAt).toISOString().slice(0, 16).replace('T', ' ')}</td>
                <td className="py-2 pr-3">{o.status}{o.funding ? ', buyer converting' : ''}{o.livemode ? '' : ' (test)'}</td>
                <td className="py-2 pr-3 whitespace-nowrap">{o.amountUsdc} USDC{o.displayCurrency === 'EUR' ? ` (EUR ${o.displayAmount})` : ''}{o.status === 'paid' && o.received?.length && o.received[0].symbol !== 'USDC' ? `, received ${o.received.map((r) => `${r.amount} ${r.symbol}`).join(' + ')}` : ''}</td>
                <td className="py-2 pr-3">{o.reference ?? ''}</td>
                <td className="py-2 whitespace-nowrap">{o.txHash ? `${o.txHash.slice(0, 10)}...` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
