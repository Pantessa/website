'use client'

// "Pay with USDC" for the answer pack (lib/crypto-pay, 2026-12-15). One wallet signature, no gas: the wallet signs an
// EIP-3009 authorization for exactly the pack's price, and POST /api/x402/answers settles it and adds the answers to
// THE WALLET THAT SIGNED. It is the same call an agent makes; this is its button.
//
// Where the server also takes USDT (on Arbitrum, `usdtChain`), a second button pays the same price the same way.
//
// `marks` (the pack card in the plan row, 2026-12-17): each button reads "Buy $10" with the token's mark beside it,
// to sit under the card button drawn the same way. The token's name stays in the label for a screen reader.
//
// Drawn wherever the server says the door is open, wallet or no wallet (Nate, 2026-12-15: a visitor should see that
// USDC is taken before connecting anything). A press with no wallet goes through lib/use-connect-to-act: the
// connect-only door opens, and the payment starts the moment a wallet lands. No sign-in is asked: the signature on
// the payment is the proof. The wallet is moved to the payment's chain before it is asked to sign (MetaMask refuses
// typed data for another chain), and a wallet error that is not a plain "no" is filed with reportWalletRefusal.
//
// A wallet that does not hold the price in that token (2026-12-17): it is not asked to sign a payment that cannot
// settle. USDC on Base is read first (lib/use-stable-balances), and a wallet that is short gets
// components/pay/FundFromWallet under the buttons: what it does hold, and the one swap Pantessa's chat can build to
// cover it. The same panel answers a facilitator that says the funds are not there. Each stage is also published to
// lib/crypto-pay/run-phase, which components/pay/X402Run draws as the x402 steps.
//
// `autoStart` (swap, then pay, 2026-12-17): components/pay/PackWaitStrip mounts this once the swapped USDC has
// landed and hands the token here, which is the same as one press of that token's button: the price is asked, the
// balance is read, the wallet is asked to sign. A pack that is paid ends any wait for that wallet (settlePackWait).

import { useEffect, useState } from 'react'
import { useAccount, useSignTypedData, useSwitchChain } from 'wagmi'
import { useSession } from '@/lib/session'
import { useConnectToAct } from '@/lib/use-connect-to-act'
import { TRANSFER_WITH_AUTHORIZATION_TYPES, payFailureWords, prepareBrowserPayment } from '@/lib/crypto-pay/browser'
import { packProduct, type PaySymbol } from '@/lib/crypto-pay/spec'
import { setPayPhase, type PayPhase } from '@/lib/crypto-pay/run-phase'
import { fundTargetFor } from '@/lib/crypto-pay/fund-ask'
import { settlePackWait } from '@/lib/crypto-pay/pack-wait'
import { readStableBalances } from '@/lib/use-stable-balances'
import FundFromWallet from '@/components/pay/FundFromWallet'
import '@/components/pay/pay.css'
import { reportWalletRefusal, walletErrorWords, isReportableWalletError } from '@/lib/wallet-refusal'
import { BuyLabel, TokenMark } from '@/app/pricing/buy-label'

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

// /pricing can draw this twice (the scan offer and the pack card). One payment at a time on the page, whichever copy
// was pressed: two wallet prompts on two chains at once is how a person buys two packs by accident.
let inFlight = false

/** Dollars of USDC this wallet holds on Base, or null when that could not be read (then the payment is simply tried). */
async function usdcOnBase(address: string): Promise<number | null> {
  const read = await readStableBalances(address, 5_000)
  const base = read?.chains.find((c) => c.id === 8453)
  if (!base?.ok || !base.stable || base.stable.symbol !== 'USDC') return null
  return base.stable.balance
}

export default function PayWithUsdc({ open, chainName = 'Base', usdtChain = null, backHref = null, backLabel = 'Go back', marks = false, onAsk, autoStart = null }: { open: boolean; chainName?: string; usdtChain?: string | null; backHref?: string | null; backLabel?: string; marks?: boolean; /** Inside the chat: a suggested swap is sent in the same thread. */ onAsk?: (ask: string) => void; /** Pay in this token as if its button had been pressed, once it is set. Only PackWaitStrip sets it. */ autoStart?: PaySymbol | null }) {
  const { address, isConnected, chainId: walletChainId, connector } = useAccount()
  const { address: sessionAddress } = useSession()
  const { signTypedDataAsync } = useSignTypedData()
  const { switchChainAsync } = useSwitchChain()
  const [busy, setBusy] = useState<string | null>(null)
  const [paying, setPaying] = useState<PaySymbol | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  // The wallet does not hold the price in this token on this chain: the panel under the buttons offers the swap.
  const [lacking, setLacking] = useState<{ token: PaySymbol; chainName: string; address: `0x${string}` } | null>(null)
  // The token a visitor pressed before a wallet was here. It is paid once the wallet's address is known.
  const [wanted, setWanted] = useState<PaySymbol | null>(null)
  const pack = packProduct()
  const { act, door } = useConnectToAct({
    run: (token) => setWanted(token === 'USDT' ? 'USDT' : 'USDC'),
    // Read on press, never while rendering: the page the visitor is on, with its way back.
    redirectFor: () => (typeof window === 'undefined' ? '/pricing' : `${window.location.pathname}${window.location.search}`),
  })

  const pay = async (token: PaySymbol, address: `0x${string}`) => {
    if (inFlight) {
      setNote('A payment is already waiting on your wallet. Finish or cancel that one first.')
      return
    }
    inFlight = true
    let end: PayPhase = 'stopped'
    setNote(null)
    setLacking(null)
    setPaying(token)
    setBusy('Asking for the price…')
    setPayPhase('price')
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
      // Short of the token: say so before the wallet is asked to sign something that cannot settle.
      if (token === 'USDC' && fundTargetFor(token, prepared.chainName)) {
        const held = await usdcOnBase(address)
        if (held !== null && held < pack.usd) {
          end = 'short'
          setLacking({ token, chainName: prepared.chainName, address })
          setNote(`This wallet holds $${held.toFixed(2)} of USDC on ${prepared.chainName}, and the pack costs $${pack.usd}. Nothing was charged.`)
          return
        }
      }
      const what = `Pay $${pack.usd} in ${token} for ${pack.answers.toLocaleString('en-US')} answers`
      let signature: string
      try {
        if (walletChainId !== prepared.chainId) {
          setBusy(`Switch your wallet to ${prepared.chainName}…`)
          await switchChainAsync({ chainId: prepared.chainId })
        }
        setBusy('Sign the payment in your wallet…')
        setPayPhase('sign')
        signature = await signTypedDataAsync({ domain: prepared.domain, types: TRANSFER_WITH_AUTHORIZATION_TYPES, primaryType: 'TransferWithAuthorization', message: prepared.message })
      } catch (e) {
        const words = walletErrorWords(e)
        reportWalletRefusal({ wallet: address, artifact: 'consent', ask: `${what} (x402, ${prepared.chainName})`, detail: words, connector: connector?.id ?? connector?.name, chainId: walletChainId, valueUsd: pack.usd })
        setNote(isReportableWalletError(words) ? `Your wallet could not sign this on ${prepared.chainName}. Nothing was charged. You can pay by card instead.` : 'You did not sign, so nothing was charged.')
        return
      }
      setBusy('Settling the payment…')
      setPayPhase('settle')
      const res = await fetch('/api/x402/answers', { method: 'POST', headers: { 'PAYMENT-SIGNATURE': prepared.header(signature) } })
      const data = (await res.json().catch(() => ({}))) as { status?: string; answers?: number; reason?: string; error?: string; payment?: { answers_left?: number | null; note?: string } }
      if (res.status === 402) {
        const why = data.error ?? data.reason
        if ((why ?? '').toLowerCase().includes('insufficient')) {
          end = 'short'
          setLacking({ token, chainName: prepared.chainName, address })
        }
        setNote(payFailureWords(why, pack.usd, prepared.chainName, token))
        return
      }
      if (!res.ok || data.status !== 'paid') {
        setNote(data.reason ?? 'The payment did not go through. Nothing was charged. Try again, or pay by card.')
        return
      }
      const landed = `${pack.answers.toLocaleString('en-US')} answers were added to ${short(address)}.`
      const balance = typeof data.payment?.answers_left === 'number' ? ` It now holds ${data.payment.answers_left.toLocaleString('en-US')}.` : ''
      const other = sessionAddress && sessionAddress.toLowerCase() !== address.toLowerCase() ? ` You are signed in as ${short(sessionAddress)}: sign in with ${short(address)} to use them.` : ''
      end = 'done'
      settlePackWait(address)
      setDone(true)
      setNote(`${landed}${balance}${other}`)
    } catch {
      setNote(`The payment did not finish. If your wallet shows ${token} sent, write to hello@pantessa.com. Otherwise nothing was charged.`)
    } finally {
      inFlight = false
      setBusy(null)
      setPaying(null)
      setPayPhase(end)
    }
  }

  // A wallet is here for the token that was pressed: pay with it, once.
  useEffect(() => {
    if (!wanted || !isConnected || !address) return
    setWanted(null)
    void pay(wanted, address)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pay is this render's own closure; the press and the wallet are what this waits on
  }, [wanted, isConnected, address])

  // The strip that waited for a swap hands the token over: the same as a press, for a wallet that is connected.
  useEffect(() => {
    if (autoStart) setWanted(autoStart)
  }, [autoStart])

  if (!open) return null

  const here = isConnected && address ? address : null
  const where = usdtChain ? `USDC on ${chainName} or USDT on ${usdtChain}` : `USDC on ${chainName}`
  const label = (token: PaySymbol) =>
    marks ? (
      <BuyLabel usd={pack.usd} how={`in ${token}`}>
        <TokenMark symbol={token} />
      </BuyLabel>
    ) : (
      `Pay $${pack.usd} in ${token}`
    )
  return (
    <div className="pricing__usdc" data-pay-usdc data-pay-wallet={here ? 'connected' : 'none'}>
      {!done && (
        <button type="button" className="btn btn--ghost pricing__cta" data-pay-token="USDC" disabled={busy !== null} onClick={() => act('USDC')}>
          {paying === 'USDC' && busy ? busy : label('USDC')}
        </button>
      )}
      {!done && usdtChain ? (
        <button type="button" className="btn btn--ghost pricing__cta" data-pay-token="USDT" disabled={busy !== null} onClick={() => act('USDT')}>
          {paying === 'USDT' && busy ? busy : label('USDT')}
        </button>
      ) : null}
      {!done && !note && (
        <p className="pricing__usdcfine">
          {here ? `From ${short(here)}, in ${where}.` : `In ${where}, from your own wallet. You connect it when you press.`} One signature, no gas. The answers go to the wallet that pays.
        </p>
      )}
      {door}
      {note && (
        <p className={`pricing__usdcnote mono${done ? ' pricing__usdcnote--done' : ''}`} role="status">
          {note}
        </p>
      )}
      {lacking && !done ? <FundFromWallet address={lacking.address} token={lacking.token} chainName={lacking.chainName} priceUsd={pack.usd} onAsk={onAsk} backHref={backHref} backLabel={backLabel} /> : null}
      {done && backHref ? (
        <a className="pricing__backlink" href={backHref}>
          {backLabel}
        </a>
      ) : null}
    </div>
  )
}
