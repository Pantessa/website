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
// Every state says what the buyer can do next (2026-12-21): nobody connected (what a press does, and how to pay with
// no wallet yet), a paused store, an app's own browser (wallets rarely open from there: how to leave it), the
// signature and the wait (three named steps and a running clock, so a slow confirmation never looks stuck), and paid:
// a receipt the buyer can keep (what, to whom, when, the order's id, and the transaction where this device knows it),
// with the way back to the store as the one main button. The return is counted down in plain sight and can be
// stopped, so the receipt is never taken away before it is read.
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
import { explorerTxFor } from '@/lib/community/proof-words'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { androidChromeIntent, inAppBrowserOf, inAppEscapeCopy, safeStorage, type InAppBrowser } from '@/lib/inapp-browser'
import FundOrder from './FundOrder'
import OwnStoreLine from './OwnStoreLine'
import { LINK_PAGE } from './link/words'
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
  /** What the order is for, in the store's words (lib/checkout/description). Plain text. */
  description?: string | null
  /** When it was paid. */
  paidAt?: string | null
  /** The store is not taking payments just now. */
  paused?: boolean
  /** The server's stocks switch: shares are named only when this is true. */
  stocks?: boolean
  /** An order from a pay link that can no longer be paid: the link, to start again. */
  restartUrl?: string | null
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
/** Seconds the receipt stays before the buyer is taken back to the store, unless they stop it. */
export const RETURN_AFTER_SECONDS = 8
/** Robinhood Chain, where shares a store takes as they are move (lib/checkout/stock-direct). */
const SHARES_CHAIN_ID = 4663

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

// The transaction of a payment made on THIS device, kept here so the receipt still links to it after a reload. The
// server's public read never gives a transaction (it names the payer on chain, to anyone who holds the order's id).
type Kept = { tx: string; chainId: number }
const keptKey = (id: string) => `pantessa.cko.receipt.${id}`
const keep = (id: string, v: Kept) => {
  try {
    safeStorage(window)?.setItem(keptKey(id), JSON.stringify(v))
  } catch {
    // The receipt simply has no transaction link after a reload.
  }
}
const kept = (id: string): Kept | null => {
  try {
    const v = JSON.parse(safeStorage(window)?.getItem(keptKey(id)) ?? 'null') as Kept | null
    return v && /^0x[0-9a-f]{64}$/.test(v.tx) && Number.isInteger(v.chainId) ? v : null
  } catch {
    return null
  }
}

type Phase = 'check' | 'sign' | 'confirm'
const PHASES: { key: Phase; label: string }[] = [
  { key: 'check', label: 'Check the wallet' },
  { key: 'sign', label: 'Sign in your wallet' },
  { key: 'confirm', label: 'Confirm on the chain' },
]

export default function PayOrder({ order: first, step, what }: { order: PublicOrder; step?: { onPaid: () => void }; /** What is being paid for when the order has no words of its own: the title of the pay link it was opened from, read by the server. */ what?: string | null }) {
  const { address, isConnected, chainId: walletChainId, connector, status: walletStatus } = useAccount()
  const { signTypedDataAsync } = useSignTypedData()
  const { switchChainAsync } = useSwitchChain()
  const [order, setOrder] = useState(first)
  const [busy, setBusy] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [redirect, setRedirect] = useState<string | null>(null)
  const [wanted, setWanted] = useState(false)
  // The wallet was read and holds less USDC than the order needs: what it holds, in dollars.
  const [lacking, setLacking] = useState<number | null>(null)
  const [left, setLeft] = useState<number | null>(null)
  // Seconds a confirmation has been waited on, so the wait is seen to move.
  const [waited, setWaited] = useState(0)
  // The paid receipt: the transaction this device knows, when the browser showed it, the way back counted down.
  const [receipt, setReceipt] = useState<Kept | null>(null)
  const [returnIn, setReturnIn] = useState<number | null>(null)
  const [stay, setStay] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  // Other ways this wallet can pay, as the server read them (null until read).
  const [otherWays, setOtherWays] = useState<number | null>(null)
  const [inApp, setInApp] = useState<InAppBrowser | null>(null)
  // Wallet state exists only in the browser: the words for a visitor with no wallet wait until it is known there is none.
  const [mounted, setMounted] = useState(false)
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

  // What only the browser knows: whether this is an app's own browser, and a receipt this device kept.
  useEffect(() => {
    setMounted(true)
    const b = inAppBrowserOf(navigator.userAgent)
    if (b.inApp && !b.walletInjected) setInApp(b)
    setReceipt((r) => r ?? kept(first.id))
  }, [first.id])

  // A wait that is seen to move: seconds since the confirmation began.
  const waiting = phase === 'confirm' || order.status === 'processing'
  useEffect(() => {
    if (!waiting) {
      setWaited(0)
      return
    }
    const t0 = Date.now()
    const t = setInterval(() => setWaited(Math.floor((Date.now() - t0) / 1000)), 1000)
    return () => clearInterval(t)
  }, [waiting])

  // Paid: on to the store. The address is the server's (the order's success address), never one this page built.
  const onward = redirect ?? (order.status === 'paid' ? order.returnUrl : null)
  // The buyer is taken back only when the order was paid while this page was open, after a count they can see and
  // stop. An order found already paid stays put: the receipt, and a button.
  const paidHere = first.status !== 'paid' && order.status === 'paid'
  useEffect(() => {
    // As a job's step the buyer is sent on by the press that paid (below), never for an order found already paid.
    if (!paidHere || !httpUrl(onward) || step || stay) {
      setReturnIn(null)
      return
    }
    const until = Date.now() + RETURN_AFTER_SECONDS * 1000
    setReturnIn(RETURN_AFTER_SECONDS)
    const t = setInterval(() => {
      const s = Math.ceil((until - Date.now()) / 1000)
      if (s <= 0) {
        clearInterval(t)
        window.location.assign(onward)
      } else setReturnIn(s)
    }, 250)
    return () => clearInterval(t)
  }, [paidHere, onward, step, stay])

  const pay = async (from: `0x${string}`) => {
    if (inFlight.current) return
    inFlight.current = true
    setNote(null)
    setLacking(null)
    setPhase('check')
    setBusy('Checking the order...')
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
        setBusy('Reading your wallet...')
        const held = await usdcOnBase(from)
        if (held !== null && held < Number(order.amountUsdc)) {
          setLacking(held)
          const missing = (Number(order.amountUsdc) - held).toFixed(2)
          setNote(
            `This wallet holds ${held.toFixed(2)} USDC on Base. This order needs ${order.amountUsdc}, so ${missing} USDC is missing. Nothing was charged. ${
              otherWays ? `Pick another way to pay from the list, or add ${missing} USDC on Base to this wallet and press Pay again.` : `Add ${missing} USDC on Base to this wallet, or connect another wallet, then press Pay again.`
            }`,
          )
          return
        }
      }
      let signature: string
      try {
        if (walletChainId !== prepared.chainId) {
          setBusy(`Switch your wallet to ${prepared.chainName}...`)
          await switchChainAsync({ chainId: prepared.chainId })
        }
        setPhase('sign')
        setBusy('Sign the payment in your wallet...')
        signature = await signTypedDataAsync({ domain: prepared.domain, types: TRANSFER_WITH_AUTHORIZATION_TYPES, primaryType: 'TransferWithAuthorization', message: prepared.message })
      } catch (e) {
        const words = walletErrorWords(e)
        reportWalletRefusal({ wallet: from, artifact: 'consent', ask: `Pay ${order.amountUsdc} USDC to ${order.merchant} (checkout, ${prepared.chainName})`, detail: words, connector: connector?.id ?? connector?.name, chainId: walletChainId, valueUsd: Number(order.amountUsdc) })
        setNote(isReportableWalletError(words) ? `Your wallet could not sign this on ${prepared.chainName}. Nothing was charged.` : 'You did not sign, so nothing was charged.')
        return
      }
      setPhase('confirm')
      setBusy(`Confirming on ${prepared.chainName}...`)
      const res = await fetch(path, { method: 'POST', headers: { 'PAYMENT-SIGNATURE': prepared.header(signature) } })
      const data = (await res.json().catch(() => ({}))) as { status?: string; reason?: string; error?: string; redirect?: string; txHash?: string }
      // The transaction of this device's own payment, for its receipt. Kept whenever the server names one.
      if (typeof data.txHash === 'string' && /^0x[0-9a-f]{64}$/.test(data.txHash)) {
        const mine = { tx: data.txHash, chainId: prepared.chainId }
        keep(order.id, mine)
        setReceipt(mine)
      }
      if (res.ok && data.status === 'paid') {
        if (httpUrl(data.redirect)) setRedirect(data.redirect)
        setOrder((o) => ({ ...o, status: 'paid', paidAt: o.paidAt ?? new Date().toISOString() }))
        if (step) {
          // The job card redraws this step as done (a new mount), so the way on is not left to this component's life.
          const to = data.redirect
          if (httpUrl(to)) setTimeout(() => window.location.assign(to), 1800)
          step.onPaid()
        } else {
          // The receipt's facts are the server's: when it was paid, what was received, the way back.
          void refresh()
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
      setPhase(null)
    }
  }

  // A wallet is here for the press: pay with it, once.
  useEffect(() => {
    if (!wanted || !isConnected || !address) return
    setWanted(false)
    void pay(address)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pay is this render's own closure; the press and the wallet are what this waits on
  }, [wanted, isConnected, address])

  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 2500)
    } catch {
      setCopied(null)
    }
  }

  const here = isConnected && address ? address : null
  // Known to have no wallet (not a wallet that is still coming back after a reload).
  const nobody = mounted && !here && walletStatus === 'disconnected'
  const back = hostOf(order.returnUrl)
  const fiat = order.displayCurrency === 'EUR' ? `€${order.displayAmount}` : `$${order.displayAmount}`
  const whatFor = order.description ?? what ?? null
  const open = payable(order.status) && !order.paused
  const others = order.stocks ? 'other coins or stocks it holds' : 'other coins it holds'
  // What the store received, in words: USDC, or the shares a store that takes them was sent.
  const got = order.received?.length ? order.received.map((r) => `${r.amount} ${r.symbol}`).join(' and ') : `${order.amountUsdc} USDC`
  const gotChain = order.received?.length ? (order.received[0].chain || 'Robinhood Chain') : order.chain
  // Words only: a paid order whose store was sent shares as they are. No USDC moved, so its receipt never says USDC.
  const paidInShares = order.status === 'paid' && !!order.received?.length && order.received.some((r) => r.symbol !== 'USDC')
  const paidAt = order.paidAt ? new Date(order.paidAt) : null
  const paidWhen = paidAt && !Number.isNaN(paidAt.getTime()) ? paidAt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null
  const txUrl = receipt ? explorerTxFor(receipt.chainId, receipt.tx) : null
  const receiptText = [
    `Paid to ${order.merchant}`,
    ...(whatFor ? [`For: ${whatFor}`] : []),
    ...(paidInShares ? [`Price: ${fiat}`, `Paid with: ${got} on ${gotChain} (shares as they are, worth $${order.amountUsdc} at the prices read when pay was pressed; nothing was sold)`] : [`Amount: ${fiat} (${got} on ${gotChain})`]),
    ...(paidWhen ? [`When: ${paidWhen}`] : []),
    `Order: ${order.id}`,
    ...(txUrl ? [`Transaction: ${txUrl}`] : []),
    'Paid through Pantessa Checkout, straight to the store\'s own wallet.',
    'A store picks its own name. Pantessa does not check who a store is.',
  ].join('\n')

  const payBlock = (
    <>
      <button type="button" className="btn btn--solid cko__pay" data-cko-pay disabled={busy !== null || left === 0} onClick={() => act('pay')}>
        {busy ?? (here || step ? `Pay ${order.amountUsdc} USDC` : 'Connect a wallet to pay')}
      </button>
      {phase ? (
        <ol className="cko__steps" data-cko-steps={phase} role="status">
          {PHASES.map((p, i) => {
            const at = PHASES.findIndex((x) => x.key === phase)
            return (
              <li key={p.key} data-cko-step={i < at ? 'done' : i === at ? 'now' : 'next'}>
                <span className="cko__stepname">{p.label}</span>
                {i === at ? (
                  <span className="cko__stepwhat">
                    {p.key === 'check'
                      ? 'Nothing is asked of your wallet yet.'
                      : p.key === 'sign'
                        ? `Your wallet shows one message to sign: ${order.amountUsdc} USDC to ${order.merchant}. No gas, and nothing else is approved.`
                        : `${waited > 0 ? `${waited} s. ` : ''}Usually under half a minute. Keep this page open and do not pay again.`}
                  </span>
                ) : null}
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="cko__fine" data-cko-fine>
          {here
            ? `From ${short(here)}. One signature, no gas. The USDC goes straight to ${order.merchant}'s own wallet. Pantessa never holds it.`
            : step
              ? `One signature, no gas. The USDC goes straight to ${order.merchant}.`
              : `Nothing is charged when you connect. You see what the wallet can pay with before you sign anything. The money goes straight to ${order.merchant}'s own wallet. Pantessa never holds it.`}
        </p>
      )}
    </>
  )

  return (
    <section className={step ? 'cko cko--step' : 'cko'} data-cko-status={order.status} data-cko-wallet={here ? 'connected' : 'none'} data-cko-paused={order.paused ? '1' : undefined}>
      <p className="cko__to mono">{order.status === 'paid' ? 'Paid to' : LINK_PAGE.from}</p>
      <h1 className={whatFor ? 'cko__merchant cko__merchant--what' : 'cko__merchant'}>{order.merchant}</h1>
      {whatFor ? <p className="cko__what" data-cko-what>{whatFor}</p> : null}
      <p className="cko__amount">{fiat}</p>
      {/* The hold's countdown sits with the amount it holds, above the button and the ways to pay. */}
      <div className="cko__sub">
        <p className="cko__usdc mono">
          {paidInShares ? `Paid in shares on ${gotChain}` : `${order.amountUsdc} USDC on ${order.chain}`}
        </p>
        {payable(order.status) && left !== null && (
          <p className="cko__clock mono" data-cko-clock>
            {left > 0 ? `This price is held for ${clock(left)}` : 'Time is up. Checking the order...'}
          </p>
        )}
      </div>

      {payable(order.status) && order.paused && (
        <p className="cko__state" role="status" data-cko-paused-note>
          {order.merchant} is not taking payments just now. Nothing was charged. {back ? `Go back to ${back} and try again later.` : 'Try again later, or ask the store.'}
        </p>
      )}
      {open && (
        <>
          {/* An app's own browser (a link opened inside a social app): wallets rarely open from there. Said before the press. */}
          {inApp && nobody && !step ? (
            <div className="cko__inapp" data-cko-inapp={inApp.vendor ?? 'webview'}>
              <p>
                You are inside {inAppEscapeCopy(inApp).app === 'this app' ? "an app's own browser" : `${inAppEscapeCopy(inApp).app}'s browser`}. A wallet app usually cannot open from here. To pay with one, {inAppEscapeCopy(inApp).where}.
              </p>
              <p className="cko__inappacts">
                {androidChromeIntent(typeof window === 'undefined' ? '' : window.location.href, inApp) ? (
                  <a className="cko__link" href={androidChromeIntent(window.location.href, inApp) ?? undefined}>
                    Open in Chrome
                  </a>
                ) : null}
                <button type="button" className="cko__link" data-cko-copy-page onClick={() => void copy('page', window.location.href)}>
                  {copied === 'page' ? 'Copied. Paste it in your browser.' : "Copy this page's address"}
                </button>
              </p>
            </div>
          ) : null}
          {order.status === 'funding' && !step && (
            <p className="cko__fine cko__midway" data-cko-funding>
              You started converting what you hold into USDC. Finish it in the chat, or press Pay here once the USDC is in your wallet. If a step fails or the time runs out first, nothing is charged and your money is still in your wallet{order.stocks ? ', as USDC for anything already sold or converted' : ''}.
            </p>
          )}
          {/* A connected wallet gets the list of ways to pay (the Pay button is the "USDC on Base" way inside it);
              anyone else, and the job card's step, gets the button alone. */}
          {here && !step && left !== 0 ? (
            <FundOrder
              orderId={order.id}
              payer={here}
              merchant={order.merchant}
              onStarted={() => void refresh()}
              onPaid={(tx) => {
                if (tx && /^0x[0-9a-f]{64}$/.test(tx)) {
                  const mine = { tx, chainId: SHARES_CHAIN_ID }
                  keep(order.id, mine)
                  setReceipt(mine)
                }
                void refresh()
              }}
              onWays={setOtherWays}
            >
              {payBlock}
            </FundOrder>
          ) : (
            payBlock
          )}
          {nobody && !step ? (
            <ol className="cko__how" data-cko-how>
              <li>
                {/* The email, Google and Apple lanes are promised only where the door has them (lib/embedded-wallet). */}
                <strong>Connect a wallet.</strong> Any wallet works. {embeddedEnabled ? 'No wallet yet? Make one at the same step with your email, Google or Apple. A new wallet starts empty.' : `It needs to hold USDC on ${order.chain}, or something that can be converted into it.`}
              </li>
              <li>
                <strong>See how it can pay.</strong> USDC on {order.chain} pays in one signature with no gas. Short of that, {others} can be converted in your own wallet first.
              </li>
              <li>
                <strong>Sign.</strong> You see every step before you sign it. The money goes straight to {order.merchant}, and you get a receipt.
              </li>
            </ol>
          ) : null}
        </>
      )}
      {order.status === 'processing' && (
        <div className="cko__state" role="status" data-cko-processing>
          <p className="cko__statehead">Your payment is being confirmed on {order.chain}.</p>
          <p>
            Do not pay again: nothing more is charged. This page checks every few seconds and updates by itself{waited > 0 ? ` (waiting ${clock(waited * 1000)})` : ''}. Most payments confirm in under a minute.
          </p>
        </div>
      )}
      {order.status === 'paid' && step && (
        <p className="cko__state cko__state--done" role="status">
          Paid. {got} went to {order.merchant}.
        </p>
      )}
      {order.status === 'paid' && !step && (
        <div className="cko__receipt cko__state--done" data-cko-receipt role="status">
          <p className="cko__receipthead">
            <span className="cko__tick" aria-hidden>
              ✓
            </span>
            {paidInShares
              ? `${paidHere ? 'Paid in shares.' : 'This order is paid, in shares.'} ${got} went straight to ${order.merchant}, as they are. Nothing was sold.${paidHere ? '' : ' Nothing more is owed.'}`
              : `${paidHere ? 'Paid.' : 'This order is paid.'} ${got} went straight to ${order.merchant}.${paidHere ? '' : ' Nothing more is owed.'}`}
          </p>
          <dl className="cko__rows">
            <div>
              <dt>To</dt>
              <dd>{order.merchant}</dd>
            </div>
            {whatFor ? (
              <div>
                <dt>For</dt>
                <dd>{whatFor}</dd>
              </div>
            ) : null}
            {paidInShares ? (
              <>
                <div>
                  <dt>Price</dt>
                  <dd className="mono">{fiat}</dd>
                </div>
                <div data-cko-paid-shares>
                  <dt>Paid with</dt>
                  <dd>
                    <span className="mono">
                      {got} on {gotChain}
                    </span>
                    <span className="cko__rownote">Shares as they are, worth ${order.amountUsdc} at the prices read when pay was pressed. Nothing was sold, and the store received the shares themselves.</span>
                  </dd>
                </div>
              </>
            ) : (
              <div>
                <dt>Amount</dt>
                <dd className="mono">
                  {fiat} · {got} on {gotChain}
                </dd>
              </div>
            )}
            {!paidInShares && order.converted ? (
              <div data-cko-paid-converted>
                <dt>How</dt>
                <dd>
                  Paid in USDC. Before paying, a conversion into USDC was started in the paying wallet. This receipt shows what the store received. Anything {order.stocks ? 'sold or converted' : 'converted'} beyond the price is still in that wallet as USDC.
                </dd>
              </div>
            ) : null}
            {paidWhen ? (
              <div>
                <dt>When</dt>
                <dd className="mono">
                  <time dateTime={order.paidAt ?? undefined}>{paidWhen}</time>
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Order</dt>
              <dd className="mono">{order.id}</dd>
            </div>
            {txUrl ? (
              <div>
                <dt>Transaction</dt>
                <dd>
                  <a className="cko__link" href={txUrl} target="_blank" rel="noopener noreferrer" data-cko-tx>
                    See it on the chain's explorer
                  </a>
                </dd>
              </div>
            ) : null}
          </dl>
          <p className="cko__vouch" data-cko-vouch>A store picks its own name. Pantessa does not check who a store is.</p>
          {httpUrl(onward) ? (
            <a className="btn btn--solid cko__pay cko__go" href={onward} data-cko-continue>
              Back to {hostOf(onward)}
            </a>
          ) : (
            <p className="cko__fine">You can close this page.</p>
          )}
          {httpUrl(onward) && returnIn !== null ? (
            <p className="cko__fine" data-cko-return>
              Taking you back in {returnIn} s.{' '}
              <button type="button" className="cko__link" data-cko-stay onClick={() => setStay(true)}>
                Stay on this receipt
              </button>
            </p>
          ) : null}
          <p className="cko__receiptacts">
            <button type="button" className="cko__link" data-cko-copy-receipt onClick={() => void copy('receipt', receiptText)}>
              {copied === 'receipt' ? 'Copied' : 'Copy receipt'}
            </button>
            <button type="button" className="cko__link" onClick={() => window.print()}>
              Print or save
            </button>
          </p>
        </div>
      )}
      {order.status === 'expired' && (
        <p className="cko__state" role="status">
          This order expired before it was paid. Nothing was charged.{order.converted ? ` Anything you converted is still in your wallet as USDC.${order.stocks ? ' Shares that were already sold stay sold: what they sold for is that USDC.' : ''}` : ''} {order.restartUrl ? 'Start again to get a fresh price.' : back ? `Go back to ${back} and start again to get a fresh price.` : 'Go back to the store and start again to get a fresh price.'}
        </p>
      )}
      {order.status === 'failed' && (
        <div className="cko__state" role="status">
          <p className="cko__statehead">This order could not be completed.</p>
          <p>
            {order.merchant} was not told it was paid. If {order.stocks ? 'USDC or shares' : 'USDC'} left your wallet, write to{' '}
            <a className="cko__link" href={`mailto:hello@pantessa.com?subject=${encodeURIComponent(`Order ${order.id}`)}`}>
              hello@pantessa.com
            </a>{' '}
            with order {order.id}.{' '}
            <button type="button" className="cko__link" onClick={() => void copy('order', order.id)}>
              {copied === 'order' ? 'Copied' : 'Copy the order id'}
            </button>
          </p>
        </div>
      )}

      {door}
      {note && order.status !== 'paid' && (
        <p className="cko__note mono" role="status" data-cko-note data-cko-lacking={lacking !== null ? lacking.toFixed(2) : undefined}>
          {note}
        </p>
      )}
      {order.status !== 'paid' && (order.status === 'expired' || order.status === 'failed') && order.restartUrl ? (
        <a className="btn btn--ghost cko__pay cko__go" href={order.restartUrl} data-cko-restart>
          Start again
        </a>
      ) : null}
      {order.status !== 'paid' && httpUrl(order.returnUrl) && back ? (
        (order.status === 'expired' || order.status === 'failed' || order.paused) && !order.restartUrl ? (
          <a className="btn btn--ghost cko__pay cko__go" href={order.returnUrl} data-cko-back>
            Back to {back}
          </a>
        ) : order.status !== 'processing' ? (
          // Not while a payment is being confirmed: the way back then is the store's own page for a finished order.
          <a className="cko__back" href={order.returnUrl} data-cko-back>
            Cancel and go back to {back}
          </a>
        ) : null
      ) : null}
      <p className="cko__foot mono">Order {order.id}. Payments by Pantessa: the money goes from your wallet straight to the store and never passes through us.</p>
      {/* Paid, and only then: one line for the reader, last on the page. The same test as the receipt above. */}
      {order.status === 'paid' && !step && <OwnStoreLine className="cko__own" />}
    </section>
  )
}
