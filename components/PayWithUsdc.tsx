'use client'

// "Pay with USDC" for the answer pack (lib/crypto-pay, 2026-12-15). One wallet signature, no gas: the wallet signs an
// EIP-3009 authorization for exactly the pack's price, and POST /api/x402/answers settles it and adds the answers to
// THE WALLET THAT SIGNED. It is the same call an agent makes; this is its button.
//
// Where the server also takes USDT (on Arbitrum, `usdtChain`), a second button pays the same price the same way.
//
// Drawn only where the server says the door is open, and only for a visitor with a connected wallet: the card button
// beside it is the sign-in door, so this one never has to be. The wallet is moved to the payment's chain before it is
// asked to sign (MetaMask refuses typed data for another chain), and a wallet error that is not a plain "no" is filed
// with reportWalletRefusal.

import { useState } from 'react'
import { useAccount, useSignTypedData, useSwitchChain } from 'wagmi'
import { useSession } from '@/lib/session'
import { TRANSFER_WITH_AUTHORIZATION_TYPES, payFailureWords, prepareBrowserPayment } from '@/lib/crypto-pay/browser'
import { packProduct, type PaySymbol } from '@/lib/crypto-pay/spec'
import { reportWalletRefusal, walletErrorWords, isReportableWalletError } from '@/lib/wallet-refusal'

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

// /pricing can draw this twice (the scan offer and the pack card). One payment at a time on the page, whichever copy
// was pressed: two wallet prompts on two chains at once is how a person buys two packs by accident.
let inFlight = false

export default function PayWithUsdc({ open, chainName = 'Base', usdtChain = null, backHref = null, backLabel = 'Go back' }: { open: boolean; chainName?: string; usdtChain?: string | null; backHref?: string | null; backLabel?: string }) {
  const { address, isConnected, chainId: walletChainId, connector } = useAccount()
  const { address: sessionAddress } = useSession()
  const { signTypedDataAsync } = useSignTypedData()
  const { switchChainAsync } = useSwitchChain()
  const [busy, setBusy] = useState<string | null>(null)
  const [paying, setPaying] = useState<PaySymbol | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const pack = packProduct()

  if (!open || !isConnected || !address) return null

  const pay = async (token: PaySymbol) => {
    if (inFlight) {
      setNote('A payment is already waiting on your wallet. Finish or cancel that one first.')
      return
    }
    inFlight = true
    setNote(null)
    setPaying(token)
    setBusy('Asking for the price…')
    try {
      const ask = await fetch('/api/x402/answers', { method: 'POST' })
      if (ask.status !== 402) {
        const data = (await ask.json().catch(() => ({}))) as { reason?: string }
        setNote(data.reason ?? `Paying with ${token} is not available just now. Nothing was charged. You can pay by card.`)
        return
      }
      const prepared = prepareBrowserPayment(await ask.json().catch(() => null), address, { usd: pack.usd, token })
      if ('error' in prepared) {
        setNote(prepared.error)
        return
      }
      const what = `Pay $${pack.usd} in ${token} for ${pack.answers.toLocaleString('en-US')} answers`
      let signature: string
      try {
        if (walletChainId !== prepared.chainId) {
          setBusy(`Switch your wallet to ${prepared.chainName}…`)
          await switchChainAsync({ chainId: prepared.chainId })
        }
        setBusy('Sign the payment in your wallet…')
        signature = await signTypedDataAsync({ domain: prepared.domain, types: TRANSFER_WITH_AUTHORIZATION_TYPES, primaryType: 'TransferWithAuthorization', message: prepared.message })
      } catch (e) {
        const words = walletErrorWords(e)
        reportWalletRefusal({ wallet: address, artifact: 'consent', ask: `${what} (x402, ${prepared.chainName})`, detail: words, connector: connector?.id ?? connector?.name, chainId: walletChainId, valueUsd: pack.usd })
        setNote(isReportableWalletError(words) ? `Your wallet could not sign this on ${prepared.chainName}. Nothing was charged. You can pay by card instead.` : 'You did not sign, so nothing was charged.')
        return
      }
      setBusy('Settling the payment…')
      const res = await fetch('/api/x402/answers', { method: 'POST', headers: { 'PAYMENT-SIGNATURE': prepared.header(signature) } })
      const data = (await res.json().catch(() => ({}))) as { status?: string; answers?: number; reason?: string; error?: string; payment?: { answers_left?: number | null; note?: string } }
      if (res.status === 402) {
        setNote(payFailureWords(data.error ?? data.reason, pack.usd, prepared.chainName, token))
        return
      }
      if (!res.ok || data.status !== 'paid') {
        setNote(data.reason ?? 'The payment did not go through. Nothing was charged. Try again, or pay by card.')
        return
      }
      const landed = `${pack.answers.toLocaleString('en-US')} answers were added to ${short(address)}.`
      const balance = typeof data.payment?.answers_left === 'number' ? ` It now holds ${data.payment.answers_left.toLocaleString('en-US')}.` : ''
      const other = sessionAddress && sessionAddress.toLowerCase() !== address.toLowerCase() ? ` You are signed in as ${short(sessionAddress)}: sign in with ${short(address)} to use them.` : ''
      setDone(true)
      setNote(`${landed}${balance}${other}`)
    } catch {
      setNote(`The payment did not finish. If your wallet shows ${token} sent, write to hello@pantessa.com. Otherwise nothing was charged.`)
    } finally {
      inFlight = false
      setBusy(null)
      setPaying(null)
    }
  }

  return (
    <div className="pricing__usdc" data-pay-usdc>
      {!done && (
        <button type="button" className="btn btn--ghost pricing__cta" data-pay-token="USDC" disabled={busy !== null} onClick={() => void pay('USDC')}>
          {paying === 'USDC' && busy ? busy : `Pay $${pack.usd} in USDC`}
        </button>
      )}
      {!done && usdtChain ? (
        <button type="button" className="btn btn--ghost pricing__cta" data-pay-token="USDT" disabled={busy !== null} onClick={() => void pay('USDT')}>
          {paying === 'USDT' && busy ? busy : `Pay $${pack.usd} in USDT`}
        </button>
      ) : null}
      {!done && !note && (
        <p className="pricing__usdcfine">
          From {short(address)}, {usdtChain ? `in USDC on ${chainName} or USDT on ${usdtChain}` : `on ${chainName}`}. One signature, no gas. The answers go to the wallet that pays.
        </p>
      )}
      {note && (
        <p className={`pricing__usdcnote mono${done ? ' pricing__usdcnote--done' : ''}`} role="status">
          {note}
        </p>
      )}
      {done && backHref ? (
        <a className="pricing__backlink" href={backHref}>
          {backLabel}
        </a>
      ) : null}
    </div>
  )
}
