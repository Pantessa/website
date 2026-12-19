'use client'

// The hosted pay page's one island (Pantessa Checkout, lib/checkout, 2026-12-18).
//
// One press, one wallet signature, no gas: the wallet signs an EIP-3009 authorization for exactly the order's amount,
// to the address the SERVER's challenge names (the order's snapshotted payee; this page never holds or shows one of
// its own), and POST /api/checkout/orders/<id>/pay settles it. Then the buyer is sent to the merchant's success
// address, which the server hands back with the paid answer.
//
// Connect to act (rule 6): a press with no wallet opens the unified door on its connect-only lanes; no sign-in is
// asked, the payment signature is the proof. The wallet is moved to the order's chain before it signs. A wallet short
// of USDC is told how much is needed and is not asked to sign. What the wallet signs is typed data whose every string
// is ASCII (the token's own domain from lib/crypto-pay/spec).
//
// Pay with anything you hold (step 3): a wallet short of USDC is shown what else it holds (components/checkout/
// FundOrder) and can convert some of it into USDC in its own wallet, then pay. The same component is the last step of
// that job in the chat (`step`): compact, and it offers no second conversion.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useAccount, useSignTypedData, useSwitchChain } from 'wagmi'
import { useConnectToAct } from '@/lib/use-connect-to-act'
import { TRANSFER_WITH_AUTHORIZATION_TYPES, prepareBrowserPayment } from '@/lib/crypto-pay/browser'
import { readStableBalances } from '@/lib/use-stable-balances'
import { reportWalletRefusal, walletErrorWords, isReportableWalletError } from '@/lib/wallet-refusal'
import FundOrder from './FundOrder'
import './checkout.css'

export interface PublicOrder {
  id: string
  merchant: string
  status: 'open' | 'funding' | 'processing' | 'paid' | 'expired' | 'failed'
  amountUsdc: string
  displayAmount: string
  displayCurrency: string
  chain: string
  chainId: number | null
  expiresAt: string
  converted?: boolean
  /** A paid order: what the shop received (USDC on Base, or shares on Robinhood Chain). */
  received?: { symbol: string; amount: string; chain: string }[]
  returnUrl: string | null
}

const payable = (s: PublicOrder['status']) => s === 'open' || s === 'funding'

const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`
const hostOf = (url: string | null) => {
  try {
    return url ? new URL(url).host : null
  } catch {
    return null
  }
}
const httpUrl = (url: unknown): url is string => typeof url === 'string' && /^https?:\/\//i.test(url)
const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`

/** Dollars of USDC this wallet holds on Base, or null when that could not be read (then the payment is simply tried). */
async function usdcOnBase(address: string): Promise<number | null> {
  const read = await readStableBalances(address, 5_000)
  const base = read?.chains.find((c) => c.id === 8453)
  if (!base?.ok || !base.stable || base.stable.symbol !== 'USDC') return null
  return base.stable.balance
}

function payFailure(reason: string | undefined, usdc: string, chain: string): string {
  const r = (reason ?? '').toLowerCase()
  if (r.includes('insufficient')) return `This wallet does not hold ${usdc} USDC on ${chain}. Nothing was charged.`
  if (r.includes('valid_before') || r.includes('expired')) return 'The signature expired before it was used. Nothing was charged. Press Pay again.'
  if (r.includes('kyt') || r.includes('risk') || r.includes('sanction')) return 'The payment service declined this wallet. Nothing was charged.'
  return 'The payment did not go through. Nothing was charged. You can try again.'
}

export default function PayOrder({ order: first, step, what }: { order: PublicOrder; step?: { onPaid: () => void }; /** What is being paid for: the title of the pay link the order was opened from, read by the server. */ what?: string | null }) {
  const { address, isConnected, chainId: walletChainId, connector } = useAccount()
  const { signTypedDataAsync } = useSignTypedData()
  const { switchChainAsync } = useSwitchChain()
  const [order, setOrder] = useState(first)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [redirect, setRedirect] = useState<string | null>(null)
  const [wanted, setWanted] = useState(false)
  // The wallet was read and holds less USDC than the order needs: what it holds, in dollars.
  const [lacking, setLacking] = useState<number | null>(null)
  const [left, setLeft] = useState<number | null>(null)
  const inFlight = useRef(false)
  const { act, door } = useConnectToAct({
    run: () => setWanted(true),
    // Read on press, never while rendering: this pay page.
    redirectFor: () => (typeof window === 'undefined' ? `/pay/${first.id}` : window.location.pathname),
  })

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/checkout/orders/${first.id}/public`, { cache: 'no-store' })
      if (res.ok) setOrder((await res.json()) as PublicOrder)
    } catch {
      // The next tick asks again.
    }
  }, [first.id])

  // The countdown, and the order's own status: every 4 seconds while a payment is being confirmed, every 20 while open.
  useEffect(() => {
    if (!payable(order.status)) {
      setLeft(null)
      return
    }
    const tick = () => {
      const ms = new Date(order.expiresAt).getTime() - Date.now()
      setLeft(Math.max(0, ms))
      if (ms <= 0 && !inFlight.current) void refresh()
    }
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [order.status, order.expiresAt, refresh])
  useEffect(() => {
    if (!payable(order.status) && order.status !== 'processing') return
    const t = setInterval(() => {
      if (!inFlight.current && !document.hidden) void refresh()
    }, order.status === 'processing' ? 4_000 : order.status === 'funding' ? 10_000 : 20_000)
    return () => clearInterval(t)
  }, [order.status, refresh])

  // Paid: on to the merchant. The address is the server's (the order's success address), never one this page built.
  const onward = redirect ?? (order.status === 'paid' ? order.returnUrl : null)
  useEffect(() => {
    // As a job's step the buyer is sent on by the press that paid (below), never for an order found already paid.
    if (order.status !== 'paid' || !httpUrl(onward) || step) return
    const t = setTimeout(() => window.location.assign(onward), 1800)
    return () => clearTimeout(t)
  }, [order.status, onward])

  const pay = async (from: `0x${string}`) => {
    if (inFlight.current) return
    inFlight.current = true
    setNote(null)
    setLacking(null)
    setBusy('Asking for the payment details...')
    const path = `/api/checkout/orders/${order.id}/pay`
    try {
      const ask = await fetch(path, { method: 'POST' })
      if (ask.status !== 402) {
        const data = (await ask.json().catch(() => ({}))) as { reason?: string }
        setNote(data.reason ?? 'This order cannot be paid just now. Nothing was charged.')
        void refresh()
        return
      }
      const prepared = prepareBrowserPayment(await ask.json().catch(() => null), from, { usd: Number(order.amountUsdc), token: 'USDC' })
      if ('error' in prepared) {
        setNote(prepared.error.replace(/ You can pay.*$/, '').replace('Reload the page and try again.', 'Reload this page.'))
        return
      }
      if (prepared.chainId === 8453) {
        const held = await usdcOnBase(from)
        if (held !== null && held < Number(order.amountUsdc)) {
          setLacking(held)
          setNote(`This wallet holds ${held.toFixed(2)} USDC on Base, and this order needs ${order.amountUsdc} USDC on Base. Nothing was charged. Add USDC on Base to this wallet, or connect another, then press Pay again.`)
          return
        }
      }
      let signature: string
      try {
        if (walletChainId !== prepared.chainId) {
          setBusy(`Switch your wallet to ${prepared.chainName}...`)
          await switchChainAsync({ chainId: prepared.chainId })
        }
        setBusy('Sign the payment in your wallet...')
        signature = await signTypedDataAsync({ domain: prepared.domain, types: TRANSFER_WITH_AUTHORIZATION_TYPES, primaryType: 'TransferWithAuthorization', message: prepared.message })
      } catch (e) {
        const words = walletErrorWords(e)
        reportWalletRefusal({ wallet: from, artifact: 'consent', ask: `Pay ${order.amountUsdc} USDC to ${order.merchant} (checkout, ${prepared.chainName})`, detail: words, connector: connector?.id ?? connector?.name, chainId: walletChainId, valueUsd: Number(order.amountUsdc) })
        setNote(isReportableWalletError(words) ? `Your wallet could not sign this on ${prepared.chainName}. Nothing was charged.` : 'You did not sign, so nothing was charged.')
        return
      }
      setBusy('Settling the payment...')
      const res = await fetch(path, { method: 'POST', headers: { 'PAYMENT-SIGNATURE': prepared.header(signature) } })
      const data = (await res.json().catch(() => ({}))) as { status?: string; reason?: string; error?: string; redirect?: string }
      if (res.ok && data.status === 'paid') {
        if (httpUrl(data.redirect)) setRedirect(data.redirect)
        setOrder((o) => ({ ...o, status: 'paid' }))
        if (step) {
          // The job card redraws this step as done (a new mount), so the way on is not left to this component's life.
          const to = data.redirect
          if (httpUrl(to)) setTimeout(() => window.location.assign(to), 1800)
          step.onPaid()
        }
        return
      }
      if (data.status === 'processing') {
        setOrder((o) => ({ ...o, status: 'processing' }))
        setNote(data.reason ?? null)
        return
      }
      if (res.status === 402) {
        setNote(payFailure(data.error ?? data.reason, order.amountUsdc, prepared.chainName))
        return
      }
      setNote(data.reason ?? 'The payment did not go through. Nothing was charged.')
      void refresh()
    } catch {
      setNote('The payment did not finish. Do not pay again yet: this page shows whether the order was paid.')
      void refresh()
    } finally {
      inFlight.current = false
      setBusy(null)
    }
  }

  // A wallet is here for the press: pay with it, once.
  useEffect(() => {
    if (!wanted || !isConnected || !address) return
    setWanted(false)
    void pay(address)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pay is this render's own closure; the press and the wallet are what this waits on
  }, [wanted, isConnected, address])

  const here = isConnected && address ? address : null
  const back = hostOf(order.returnUrl)
  const fiat = order.displayCurrency === 'EUR' ? `€${order.displayAmount}` : `$${order.displayAmount}`

  const payBlock = (
    <>
      <button type="button" className="btn btn--solid cko__pay" data-cko-pay disabled={busy !== null || left === 0} onClick={() => act('pay')}>
        {busy ?? `Pay ${order.amountUsdc} USDC`}
      </button>
      <p className="cko__fine">
        {here ? `From ${short(here)}.` : 'Connect your wallet when you press: it can pay with USDC, or with ETH and stocks it holds.'} One signature, no gas. The USDC goes straight to {order.merchant}.
      </p>
    </>
  )

  return (
    <section className={step ? 'cko cko--step' : 'cko'} data-cko-status={order.status} data-cko-wallet={here ? 'connected' : 'none'}>
      <p className="cko__to mono">Pay</p>
      <h1 className={what ? 'cko__merchant cko__merchant--what' : 'cko__merchant'}>{order.merchant}</h1>
      {what ? <p className="cko__what" data-cko-what>{what}</p> : null}
      <p className="cko__amount">{fiat}</p>
      {/* The hold's countdown sits with the amount it holds, above the button and the ways to pay. */}
      <div className="cko__sub">
        <p className="cko__usdc mono">
          {order.amountUsdc} USDC on {order.chain}
        </p>
        {payable(order.status) && left !== null && (
          <p className="cko__clock mono" data-cko-clock>
            {left > 0 ? `This price is held for ${clock(left)}` : 'Time is up. Checking the order...'}
          </p>
        )}
      </div>

      {payable(order.status) && (
        <>
          {/* A connected wallet gets the list of ways to pay (the Pay button is the "USDC on Base" way inside it);
              anyone else, and the job card's step, gets the button alone. */}
          {here && !step && left !== 0 ? (
            <FundOrder orderId={order.id} payer={here} merchant={order.merchant} onStarted={() => void refresh()} onPaid={() => void refresh()}>
              {payBlock}
            </FundOrder>
          ) : (
            payBlock
          )}
          {order.status === 'funding' && !step && (
            <p className="cko__fine" data-cko-funding>
              You started converting what you hold into USDC. Finish it in the chat, or press Pay here once the USDC is in your wallet. If the time runs out first, nothing is charged and the USDC stays in your wallet.
            </p>
          )}
        </>
      )}
      {order.status === 'processing' && (
        <p className="cko__state" role="status">
          Your payment is being confirmed on {order.chain}. Do not pay again. This page updates by itself.
        </p>
      )}
      {order.status === 'paid' && (
        <p className="cko__state cko__state--done" role="status">
          Paid. {order.received?.length ? order.received.map((r) => `${r.amount} ${r.symbol}`).join(' and ') : `${order.amountUsdc} USDC`} went to {order.merchant}.{httpUrl(onward) ? ' Taking you back...' : ''}
        </p>
      )}
      {order.status === 'expired' && (
        <p className="cko__state" role="status">
          This order expired before it was paid. Nothing was charged.{order.converted ? ' Anything you converted is still in your wallet as USDC.' : ''} Go back and start again to get a fresh price.
        </p>
      )}
      {order.status === 'failed' && (
        <p className="cko__state" role="status">
          This order could not be completed. If USDC or shares left your wallet, write to hello@pantessa.com with order {order.id}.
        </p>
      )}

      {door}
      {note && order.status !== 'paid' && (
        <p className="cko__note mono" role="status" data-cko-note>
          {note}
        </p>
      )}
      {order.status === 'paid' && httpUrl(onward) ? (
        <a className="cko__back" href={onward}>
          Continue to {hostOf(onward)}
        </a>
      ) : order.status !== 'paid' && httpUrl(order.returnUrl) && back ? (
        <a className="cko__back" href={order.returnUrl}>
          Back to {back}
        </a>
      ) : null}
      <p className="cko__foot mono">Order {order.id}. Payments by Pantessa: the money never passes through us.</p>
    </section>
  )
}
