'use client'

// Dashboard · Checkout · RECENT ORDERS, for a person to read: status in words, the amount, what arrived, when, the
// reference, the transaction on the chain's explorer, the order's pay page, and whether its webhook was delivered.
// Draws the orders the page already read (GET /api/checkout/merchant); the webhook state comes from
// /api/checkout/merchant/deliveries (SignalsShared). Mounted by app/dashboard/checkout/page.tsx.

import { heading, type Merchant, type Order } from './types'
import { txHref, useDeliveries, when, type OrderHook } from './SignalsShared'
import { SETTINGS_STOCKS } from './SetupWords'

function statusWords(o: Order): { text: string; tone: 'done' | 'fail' | 'wait' | 'quiet' } {
  if (o.status === 'paid') return { text: 'Paid', tone: 'done' }
  if (o.status === 'processing') return { text: 'Payment being confirmed', tone: 'wait' }
  if (o.status === 'failed') return { text: 'Payment failed', tone: 'fail' }
  if (o.status === 'expired') return { text: 'Expired, not paid', tone: 'quiet' }
  if (o.funding) return { text: 'Buyer converting to pay', tone: 'wait' }
  return { text: 'Waiting for payment', tone: 'wait' }
}
const toneColor = { done: 'var(--done)', fail: 'var(--fail)', wait: 'var(--fg)', quiet: 'var(--muted)' } as const

function hookWords(o: Order, hook: OrderHook | undefined, hasUrl: boolean): { text: string; ok: boolean | null } | null {
  if (o.status !== 'paid') return null
  if (hook?.deliveredAt) return { text: `Webhook delivered ${when(hook.deliveredAt)}`, ok: true }
  // A store with no webhook address has no server to tell: the row says Paid and nothing about a webhook.
  if (!hasUrl) return null
  if (!hook) return { text: 'Webhook: reading...', ok: null }
  if (hook.last) return { text: `Webhook not delivered yet${hook.last.status !== null ? ` (answered ${hook.last.status})` : ''}. See Webhook messages above.`, ok: false }
  return { text: 'Webhook not delivered yet', ok: false }
}

export default function OrdersPanel({ merchant: m, orders }: { merchant: Merchant; orders: Order[] }) {
  const { orders: hooks, deliveries } = useDeliveries()
  return (
    <section data-checkout-orders-panel>
      <h2 className={heading}>Recent orders</h2>
      {orders.length === 0 ? (
        <div className="max-w-xl border border-[color:var(--line)] p-3" data-checkout-orders-empty>
          <p className="text-sm">No orders yet.</p>
          <p className="text-sm text-[color:var(--muted)] mt-1">An order appears here the moment someone opens one of your pay links, or your server makes one with your key. Make a pay link above and open it yourself to see what a buyer sees: nothing is paid until a wallet signs.</p>
        </div>
      ) : (
        <>
          {/* A plain link to a file. `download` keeps the dashboard on screen if the sign-in ran out meanwhile. */}
          <p className="mb-2 text-xs">
            <a className="underline inline-flex items-center min-h-[44px] sm:min-h-0" href="/api/checkout/merchant/export" download data-checkout-orders-export>Download orders (CSV)</a>
          </p>
          <ul className="max-w-3xl" data-checkout-orders>
            {orders.map((o) => {
              const st = statusWords(o)
              const hook = hookWords(o, hooks[o.id], !!m.webhookUrl)
              const received = o.status === 'paid' && o.received?.length ? o.received : null
              const tx = received?.[0] as { txHash?: string; chainId?: number } | undefined
              const href = txHref(tx?.txHash ?? o.txHash, tx?.chainId ?? null, o.network)
              // Paid in shares: the USDC figure is the order's price, and no USDC arrived.
              const inShares = o.status === 'paid' && o.paidWith === 'stock'
              const eur = o.displayCurrency !== 'USDC' && o.displayCurrency !== 'USD' && o.displayAmount ? ` (${o.displayCurrency} ${o.displayAmount})` : ''
              return (
                <li key={o.id} className="border-t border-[color:var(--line)] py-3" data-checkout-order={o.status}>
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <span className="text-sm font-medium" style={{ color: toneColor[st.tone] }}>{st.text}</span>
                    <span className="mono text-sm" data-checkout-order-amount={inShares ? 'price' : 'usdc'}>{inShares ? `${SETTINGS_STOCKS.orderPrice} ` : ''}{o.amountUsdc} USDC{eur}</span>
                    <span className="mono text-xs text-[color:var(--muted)] whitespace-nowrap">{o.status === 'paid' && o.paidAt ? `paid ${when(o.paidAt)}` : `made ${when(o.createdAt)}`}</span>
                    {o.livemode ? null : <span className="mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)]">test</span>}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[color:var(--muted)]">
                    {received ? <span data-checkout-order-arrived>Arrived: {received.map((r) => `${r.amount} ${r.symbol}${r.chain ? ` on ${r.chain}` : ''}${inShares && typeof r.valueUsd === 'number' ? ` (worth ${r.valueUsd.toFixed(2)} USD at the price read for this payment)` : ''}`).join(' + ')}</span> : null}
                    {inShares ? <span data-checkout-order-shares>{SETTINGS_STOCKS.orderNoUsdc}</span> : null}
                    {o.reference ? <span className="break-all">Your reference: <span className="mono">{o.reference}</span></span> : null}
                    <span className="mono break-all">{o.id}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    <a className="underline inline-flex items-center min-h-[44px] sm:min-h-0" href={o.url} target="_blank" rel="noreferrer">Pay page</a>
                    {href ? <a className="underline inline-flex items-center min-h-[44px] sm:min-h-0" href={href} target="_blank" rel="noreferrer">Transaction</a> : null}
                    {hook ? <span style={{ color: hook.ok === true ? 'var(--done)' : hook.ok === false ? 'var(--fail)' : 'var(--muted)' }} data-checkout-order-hook={hook.ok === true ? 'delivered' : hook.ok === false ? 'pending' : 'none'}>{deliveries === null && hook.ok === null && m.webhookUrl ? 'Webhook: reading...' : hook.text}</span> : null}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
