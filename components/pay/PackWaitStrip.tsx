'use client'

// "Swap, then pay", the part that waits (2026-12-17).
//
// A wallet short of USDC pressed "Swap … and pay" (components/pay/FundFromWallet): the swap went to this chat, and a
// PackWait was written (lib/crypto-pay/pack-wait). This strip sits above the composer while that wait is live. It
// reads the wallet's USDC on Base until the pack's price is there, and then asks the wallet to sign the payment by
// mounting components/PayWithUsdc with `autoStart`: the same button, pressed for the person, once.
//
// It never pays by itself. The wallet signs the swap and it signs the payment; a "no" in the wallet leaves the pay
// button here and nothing is asked again. Stop ends the wait and touches nothing else (a swap already signed still
// lands: the USDC is then simply in the wallet).
//
// The price and the count come from lib/crypto-pay (the constants the payment itself obeys), never typed here.

import { useEffect, useState } from 'react'
import { useAccount } from 'wagmi'
import PayWithUsdc from '@/components/PayWithUsdc'
import { packProduct } from '@/lib/crypto-pay/spec'
import { usePayPhase } from '@/lib/crypto-pay/run-phase'
import { PACK_WAIT_CHAIN, PACK_WAIT_TOKEN, clearPackWait, markPackWaitAsked, packWaitDelayMs, packWaitFunded, packWaitMayAsk, usePackWait } from '@/lib/crypto-pay/pack-wait'
import './pay.css'

type BalancesReply = { chains?: { key: string; ok: boolean; stable?: { symbol: string; balance: number } | null }[] }

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
const usd = (v: number) => `$${v.toFixed(2)}`

export default function PackWaitStrip() {
  const wait = usePackWait()
  const { address, isConnected } = useAccount()
  const phase = usePayPhase()
  const pack = packProduct()
  const [held, setHeld] = useState<number | null>(null)
  const [visible, setVisible] = useState(true)
  // The price landed for the waiting wallet: the pay button is here from now on, whatever the balance reads next
  // (a paid pack takes it back under the price).
  const [payOpen, setPayOpen] = useState(false)
  const [auto, setAuto] = useState(false)
  const [ranOut, setRanOut] = useState(false)

  const connected = isConnected && address ? address : null
  const mine = !!wait && !!connected && connected.toLowerCase() === wait.address
  const funded = packWaitFunded(held, pack.usd)
  const waitId = wait ? `${wait.address}:${wait.openedAt}` : null

  // A new wait starts clean.
  useEffect(() => {
    setHeld(null)
    setPayOpen(false)
    setAuto(false)
    if (waitId) setRanOut(false)
  }, [waitId])

  useEffect(() => {
    const see = () => setVisible(!document.hidden)
    see()
    document.addEventListener('visibilitychange', see)
    return () => document.removeEventListener('visibilitychange', see)
  }, [])

  // Read USDC on Base until the price is there. A hidden tab reads nothing; a failed read keeps what was known.
  useEffect(() => {
    if (!wait || wait.done || payOpen) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const tick = async () => {
      if (stopped) return
      const delay = packWaitDelayMs(Date.now() - wait.openedAt)
      if (delay === null) {
        setRanOut(true)
        clearPackWait()
        return
      }
      if (!document.hidden) {
        try {
          const res = await fetch(`/api/wallet/balances?address=${wait.address}&chains=${PACK_WAIT_CHAIN.key}`, { cache: 'no-store' })
          const data = (await res.json()) as BalancesReply
          const row = data.chains?.find((c) => c.key === PACK_WAIT_CHAIN.key)
          if (!stopped && res.ok && row?.ok && row.stable?.symbol === PACK_WAIT_TOKEN && typeof row.stable.balance === 'number') setHeld(row.stable.balance)
        } catch {
          /* the next read may answer */
        }
      }
      if (!stopped) timer = setTimeout(tick, delay)
    }
    void tick()
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a wait is its wallet and its start; `asked` must not restart the reads
  }, [waitId, wait?.done, payOpen])

  useEffect(() => {
    if (funded && mine) setPayOpen(true)
  }, [funded, mine])

  // The one unasked prompt: recorded before it opens, so a reload or a second tab cannot repeat it.
  const mayAsk = packWaitMayAsk({ wait, connected, funded, visible })
  useEffect(() => {
    if (!mayAsk) return
    markPackWaitAsked()
    setAuto(true)
  }, [mayAsk])

  // The pack was paid somewhere else (the pricing page) while this wait was live: nothing is left to do here.
  const paidElsewhere = !!wait && wait.done && !payOpen
  useEffect(() => {
    if (paidElsewhere) clearPackWait()
  }, [paidElsewhere])

  if (ranOut && !wait) {
    return (
      <div className="packw" data-pack-wait="ran-out" role="status">
        <p className="packw__say">The {PACK_WAIT_TOKEN} did not reach {PACK_WAIT_CHAIN.name} in time, so the payment was not asked for. Nothing was charged.</p>
        <button type="button" className="packw__stop mono" onClick={() => setRanOut(false)}>
          CLOSE
        </button>
      </div>
    )
  }
  if (!wait || paidElsewhere) return null

  const price = `$${pack.usd}`
  const count = pack.answers.toLocaleString('en-US')
  const paid = wait.done
  // A payment is running right now (the price is being asked, the wallet is signing, or it is settling).
  const paying = phase === 'price' || phase === 'sign' || phase === 'settle'
  const state = paid ? 'paid' : !mine ? 'other-wallet' : payOpen ? (paying ? 'paying' : 'landed') : 'waiting'
  // The wallet's own spelling of the address where it is the one connected (the pay button writes it the same way).
  const who = short(mine && connected ? connected : wait.address)
  const step = paid ? 3 : payOpen ? 2 : 1

  return (
    <div className="packw" data-pack-wait={state} data-pack-wait-asked={wait.asked ? '1' : '0'} role="status" aria-live="polite">
      <div className="packw__head">
        <span className="packw__tag mono">SWAP, THEN PAY · {price}</span>
        <button type="button" className="packw__stop mono" data-pack-wait-stop onClick={() => clearPackWait()}>
          {paid ? 'CLOSE' : 'STOP'}
        </button>
      </div>
      <ol className="packw__steps mono" aria-hidden="true">
        <li data-on={step >= 1 ? '1' : '0'} data-now={step === 1 ? '1' : '0'}>SWAP</li>
        <li data-on={step >= 2 ? '1' : '0'} data-now={step === 2 ? '1' : '0'}>{PACK_WAIT_TOKEN} LANDS</li>
        <li data-on={step >= 3 ? '1' : '0'} data-now="0">{count} ANSWERS</li>
      </ol>
      {!mine && !paid ? (
        <p className="packw__say">
          This is waiting on {short(wait.address)}. Connect that wallet to finish: its {PACK_WAIT_TOKEN} is what pays.
        </p>
      ) : !payOpen ? (
        <p className="packw__say" data-pack-wait-held={held === null ? '' : held.toFixed(2)}>
          Waiting for the swap. {held === null ? `Reading ${PACK_WAIT_TOKEN} on ${PACK_WAIT_CHAIN.name}…` : `${who} holds ${usd(held)} of ${PACK_WAIT_TOKEN} on ${PACK_WAIT_CHAIN.name} so far.`} When {price} is there, your wallet is asked to sign the payment for {count} answers. Nothing is paid until you sign it.
        </p>
      ) : !paid ? (
        <p className="packw__say">
          The {PACK_WAIT_TOKEN} is on {PACK_WAIT_CHAIN.name}.{' '}
          {paying
            ? `Your wallet is asking you to sign ${price} for ${count} answers.`
            : wait.asked
              ? `Press the button to pay ${price} for ${count} answers.`
              : `Your wallet is asked to sign ${price} for ${count} answers. If no prompt opens, press the button.`}
        </p>
      ) : null}
      {payOpen ? <PayWithUsdc open chainName={PACK_WAIT_CHAIN.name} usdtChain={null} backHref={wait.backHref ?? null} backLabel={wait.backLabel ?? 'Go back'} autoStart={auto ? PACK_WAIT_TOKEN : null} /> : null}
    </div>
  )
}
