'use client'

// Dashboard · Checkout — the merchant's own page (Pantessa Checkout, lib/checkout, 2026-12-18). Behind the
// dashboard's SIWE gate like every page here, and the API it calls takes a session only: an API key can make orders
// and can never change where they are paid.
//   · create the merchant (name, payout address, webhook URL); the webhook secret is shown ONCE
//   · change the payout address or webhook URL; orders already made keep the address they were made with
//   · recent orders with their status

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useAccount, useSignMessage } from 'wagmi'
import { payoutChangeMessage } from '@/lib/checkout/spec'

interface Merchant {
  id: string
  name: string
  payoutAddress: string
  webhookUrl: string | null
  paused: boolean
}
interface Order {
  id: string
  url: string
  status: string
  /** The buyer is converting other holdings into USDC to pay this (step 3). */
  funding?: boolean
  amountUsdc: string
  displayAmount: string
  displayCurrency: string
  reference: string | null
  payer: string | null
  txHash: string | null
  createdAt: string
  livemode: boolean
}
interface State {
  on: boolean
  reason: string | null
  chain: string | null
  test: boolean
  mayCreate: boolean
  suggestedPayout?: string | null
  merchant: Merchant | null
  orders: Order[]
}

const field = 'w-full bg-transparent border border-[color:var(--line)] px-3 py-2 text-sm mono'
const label = 'mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] block mb-1 mt-4'

export default function DashboardCheckoutPage() {
  const [state, setState] = useState<State | null>(null)
  const [name, setName] = useState('')
  const [payout, setPayout] = useState('')
  const [hook, setHook] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const { address: wallet } = useAccount()
  const { signMessageAsync } = useSignMessage()

  const load = useCallback(async () => {
    const res = await fetch('/api/checkout/merchant', { cache: 'no-store' })
    if (!res.ok) return
    const s = (await res.json()) as State
    setState(s)
    if (s.merchant) {
      setName(s.merchant.name)
      setPayout(s.merchant.payoutAddress)
      setHook(s.merchant.webhookUrl ?? '')
    } else if (s.suggestedPayout) {
      // A default only: what is saved is what the owner submits.
      setPayout((now) => now || s.suggestedPayout || '')
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const send = async (method: 'POST' | 'PATCH', body: Record<string, unknown>, done: string) => {
    setBusy(true)
    setNote(null)
    try {
      const res = await fetch('/api/checkout/merchant', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; webhookSecret?: string }
      if (!res.ok) {
        setNote(data.error ?? 'That did not save. Nothing changed.')
        return
      }
      if (data.webhookSecret) setSecret(data.webhookSecret)
      setNote(done)
      await load()
    } catch {
      setNote('That did not save. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const m = state?.merchant ?? null

  // Where the money goes changes only with a fresh signature from the owner's wallet (the session is not enough).
  const savePayout = async (merchant: Merchant) => {
    const to = payout.trim()
    if (!/^0x[0-9a-fA-F]{40}$/.test(to)) {
      setNote('The payout address is not a full address.')
      return
    }
    if (!wallet) {
      setNote('Connect the wallet you signed in with: changing the payout address needs its signature.')
      return
    }
    const issuedAt = Math.floor(Date.now() / 1000)
    let signature: string
    try {
      signature = await signMessageAsync({ message: payoutChangeMessage(merchant.id, to, issuedAt) })
    } catch {
      setNote('You did not sign, so the payout address was not changed.')
      return
    }
    await send('PATCH', { name, payoutAddress: to, webhookUrl: hook, signature, issuedAt }, 'Saved. Orders made from now on are paid to the new address; orders already made keep the old one.')
  }
  const payoutChanged = !!m && payout.trim().toLowerCase() !== m.payoutAddress.toLowerCase()

  return (
    <>
      <h1 className="dash__h1">Checkout</h1>
      <p className="dash__sub">
        Take a USDC payment on your own site. Your server makes an order with a secret API key (<Link href="/dashboard/keys" className="underline">API Keys</Link>), sends the buyer to Pantessa&apos;s pay page, and the USDC goes straight to your payout address on Base. Pantessa never holds it. Refunds are yours to send.
      </p>

      {state && !state.on ? <p className="mono text-xs border border-[color:var(--line)] p-3 mb-4" data-checkout-off>{state.reason ?? 'Checkout is not switched on on this server.'}</p> : null}
      {state?.on && state.test ? <p className="mono text-xs border border-[color:var(--line)] p-3 mb-4">Test mode on this server ({state.chain}): orders made here are not real payments.</p> : null}

      {state && (m || state.mayCreate) ? (
        <form
          className="max-w-xl"
          data-checkout-merchant={m ? 'exists' : 'new'}
          onSubmit={(e) => {
            e.preventDefault()
            if (m && payoutChanged) void savePayout(m)
            else if (m) void send('PATCH', { name, webhookUrl: hook }, 'Saved.')
            else void send('POST', { name, payoutAddress: payout, webhookUrl: hook }, 'Merchant created. Copy the webhook secret below now: it is not shown again.')
          }}
        >
          <label className={label} htmlFor="cko-name">Name buyers see</label>
          <input id="cko-name" className={field} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
          <label className={label} htmlFor="cko-payout">Payout address (a wallet you control on Base)</label>
          <input id="cko-payout" className={field} value={payout} onChange={(e) => setPayout(e.target.value)} placeholder="0x..." spellCheck={false} autoComplete="off" required />
          {!m && state?.suggestedPayout && payout.trim().toLowerCase() === state.suggestedPayout.toLowerCase() ? (
            <p className="text-xs text-[color:var(--muted)] mt-1" data-cko-suggested>Filled in with Pantessa&apos;s own USDC address. Money paid here is mixed with company funds: fine for a test payment, use a separate address for a shop&apos;s real income.</p>
          ) : null}
          <p className="text-xs text-[color:var(--muted)] mt-1">Every order is paid here, in USDC on Base. Check it twice: a payment to a wrong address cannot be taken back. Changing it later asks your wallet for a signature.</p>
          <label className={label} htmlFor="cko-hook">Webhook URL (optional, https)</label>
          <input id="cko-hook" className={field} value={hook} onChange={(e) => setHook(e.target.value)} placeholder="https://yoursite.com/api/pantessa/webhook" spellCheck={false} autoComplete="off" />
          <div className="flex gap-2 mt-5 flex-wrap">
            <button type="submit" className="btn btn--solid" disabled={busy}>{m ? 'Save' : 'Create merchant'}</button>
            {m ? (
              <>
                <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void send('PATCH', { rotateSecret: true }, 'New webhook secret made. Copy it below now: it is not shown again. The old one no longer signs.')}>New webhook secret</button>
                <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void send('PATCH', { paused: !m.paused }, m.paused ? 'Resumed.' : 'Paused: no new orders, and open orders cannot be paid.')}>{m.paused ? 'Resume' : 'Pause'}</button>
              </>
            ) : null}
          </div>
        </form>
      ) : state ? (
        <p className="text-sm">Checkout is limited to invited wallets on this server. Write to hello@pantessa.com to be added.</p>
      ) : null}

      {note ? <p className="mono text-xs mt-4" role="status" data-checkout-note>{note}</p> : null}
      {secret ? (
        <div className="max-w-xl mt-4 border border-[color:var(--line)] p-3" data-checkout-secret>
          <p className="mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] mb-1">Webhook secret · shown once</p>
          <code className="text-sm break-all">{secret}</code>
          <p className="text-xs text-[color:var(--muted)] mt-2">Every webhook is signed with it: X-Pantessa-Signature: t=&lt;seconds&gt;,v1=HMAC-SHA256(secret, &quot;&lt;t&gt;.&lt;body&gt;&quot;).</p>
        </div>
      ) : null}

      {m ? (
        <>
          <h2 className="mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] mb-2 mt-10">Recent orders</h2>
          {state && state.orders.length === 0 ? <p className="text-sm text-[color:var(--muted)]">No orders yet.</p> : null}
          <div className="overflow-x-auto">
            <table className="w-full text-sm mono" data-checkout-orders>
              <tbody>
                {state?.orders.map((o) => (
                  <tr key={o.id} className="border-t border-[color:var(--line)]">
                    <td className="py-2 pr-3 whitespace-nowrap">{new Date(o.createdAt).toISOString().slice(0, 16).replace('T', ' ')}</td>
                    <td className="py-2 pr-3">{o.status}{o.funding ? ', buyer converting' : ''}{o.livemode ? '' : ' (test)'}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{o.amountUsdc} USDC{o.displayCurrency === 'EUR' ? ` (EUR ${o.displayAmount})` : ''}</td>
                    <td className="py-2 pr-3">{o.reference ?? ''}</td>
                    <td className="py-2 whitespace-nowrap">{o.txHash ? `${o.txHash.slice(0, 10)}...` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </>
  )
}
