'use client'

// Dashboard · Checkout — the merchant's own page (Pantessa Checkout, lib/checkout, 2026-12-18). Behind the
// dashboard's SIWE gate like every page here, and the API it calls takes a session only: an API key can make orders
// and can never change where they are paid.
//   · create the merchant (name, payout address, webhook URL); the webhook secret is shown ONCE
//   · change the payout address or webhook URL; orders already made keep the address they were made with
//   · recent orders with their status
//   · pay links: an address to hand to whoever pays, with a fixed amount or priced by the merchant's quote address

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useAccount, useSignMessage } from 'wagmi'
import { payoutChangeMessage, quoteUrlChangeMessage } from '@/lib/checkout/spec'
import LinksPanel from '@/components/dashboard/checkout/LinksPanel'
import OrdersPanel from '@/components/dashboard/checkout/OrdersPanel'
import SignalsPanel from '@/components/dashboard/checkout/SignalsPanel'
import { field, label, type CheckoutState as State, type Merchant } from '@/components/dashboard/checkout/types'


export default function DashboardCheckoutPage() {
  const [state, setState] = useState<State | null>(null)
  const [name, setName] = useState('')
  const [payout, setPayout] = useState('')
  const [hook, setHook] = useState('')
  const [quoteUrl, setQuoteUrl] = useState('')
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
      setQuoteUrl(s.merchant.quoteUrl ?? '')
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

  // Where the money goes, and where a link's price is asked, change only with a fresh signature from the owner's
  // wallet (the session is not enough). One signature each, asked only for the one that changed.
  const saveSigned = async (merchant: Merchant, payoutIsNew: boolean) => {
    const body: Record<string, unknown> = { name, webhookUrl: hook }
    const to = payout.trim()
    const issuedAt = Math.floor(Date.now() / 1000)
    if (payoutIsNew) {
      if (!/^0x[0-9a-fA-F]{40}$/.test(to)) {
        setNote('The payout address is not a full address.')
        return
      }
      if (!wallet) {
        setNote('Connect the wallet you signed in with: changing the payout address needs its signature.')
        return
      }
      try {
        body.signature = await signMessageAsync({ message: payoutChangeMessage(merchant.id, to, issuedAt) })
      } catch {
        setNote('You did not sign, so nothing was changed.')
        return
      }
      body.payoutAddress = to
      body.issuedAt = issuedAt
    }
    // The server signs for the address as IT writes it (a trailing slash, lower-case host), so it is asked first:
    // an unsigned change is refused with the exact address to sign, and changes nothing.
    setBusy(true)
    let toSign: string | null = null
    try {
      const res = await fetch('/api/checkout/merchant', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteUrl }) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; sign?: { quoteUrl?: string } }
      if (res.status === 403 && typeof data.sign?.quoteUrl === 'string') toSign = data.sign.quoteUrl
      else if (!res.ok) {
        setNote(data.error ?? 'That did not save. Nothing changed.')
        return
      }
    } catch {
      setNote('That did not save. Check your connection and try again.')
      return
    } finally {
      setBusy(false)
    }
    if (toSign) {
      if (!wallet) {
        setNote('Connect the wallet you signed in with: changing the quote URL needs its signature.')
        return
      }
      const message = quoteUrlChangeMessage(merchant.id, toSign, issuedAt)
      if (!message) {
        setNote('The quote URL must be written in plain ASCII characters.')
        return
      }
      try {
        body.quoteSignature = await signMessageAsync({ message })
      } catch {
        setNote('You did not sign, so nothing was changed.')
        return
      }
      body.quoteUrl = toSign
      body.quoteIssuedAt = issuedAt
    }
    await send('PATCH', body, payoutIsNew ? 'Saved. Orders made from now on are paid to the new address; orders already made keep the old one.' : 'Saved.')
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
            if (m) void saveSigned(m, payoutChanged)
            else void send('POST', { name, payoutAddress: payout, webhookUrl: hook, quoteUrl }, 'Merchant created. Copy the webhook secret below now: it is not shown again.')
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
          <label className={label} htmlFor="cko-quote">Quote URL (optional, https)</label>
          <input id="cko-quote" className={field} value={quoteUrl} onChange={(e) => setQuoteUrl(e.target.value)} placeholder="https://yoursite.com/api/pantessa/quote" spellCheck={false} autoComplete="off" />
          <p className="text-xs text-[color:var(--muted)] mt-1">Only for pay links with no fixed amount. When someone opens one, Pantessa asks this address for the price, signed with your webhook secret, and your answer must be signed with it too. It never decides where the money goes. Changing it asks your wallet for a signature.</p>
          <div className="flex gap-2 mt-5 flex-wrap">
            <button type="submit" className="btn btn--solid" disabled={busy}>{m ? 'Save' : 'Create merchant'}</button>
            {m ? (
              <>
                <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void send('PATCH', { rotateSecret: true }, 'New webhook secret made. Copy it below now: it is not shown again. The old one no longer signs.')}>New webhook secret</button>
                <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void send('PATCH', { paused: !m.paused }, m.paused ? 'Resumed.' : 'Paused: no new orders, and open orders cannot be paid.')}>{m.paused ? 'Resume' : 'Pause'}</button>
              </>
            ) : null}
          </div>
          {m ? (
            <div className="mt-6 pt-5 border-t border-[color:var(--line)]" data-cko-accept-stocks={m.acceptStocks ? 'on' : 'off'}>
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" className="mt-1" checked={!!m.acceptStocks} disabled={busy} onChange={() => void send('PATCH', { acceptStocks: !m.acceptStocks }, m.acceptStocks ? 'Off: every order is paid in USDC on Base again.' : 'On: a buyer may now pay with shares, sent to your payout address on Robinhood Chain.')} />
                <span>
                  Accept stock tokens as they are
                  <span className="block text-xs text-[color:var(--muted)] mt-1">
                    Off by default. When it is on, a buyer who holds tokenized stocks on Robinhood Chain (AAPL, SPY and the rest) may send you the shares themselves in place of USDC: one holding, or several together in one transaction. They arrive at this same payout address on Robinhood Chain, so it must be a plain wallet you control there. The number of shares is set from the last price read when the buyer presses, including outside market hours, and after that the price risk is yours: the shares are not converted for you. Your webhook and order API then say what arrived (token, amount, chain, transaction).{state?.stocksOffered === false ? ' Stocks are not switched on on this server yet, so this has no effect for now.' : ''}
                  </span>
                </span>
              </label>
            </div>
          ) : null}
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
          <SignalsPanel merchant={m} />
          <LinksPanel merchant={m} />
          <OrdersPanel merchant={m} orders={state?.orders ?? []} />
        </>
      ) : null}
    </>
  )
}
