'use client'

// A wallet that cannot pay in the token the door takes, and the swap that fixes it (2026-12-17).
//
// components/PayWithUsdc draws this when the wallet is short. It reads what the wallet holds on every chain
// (GET /api/wallet, public by address, the read behind /wallet), and lib/crypto-pay/fund-ask writes the one sentence
// that turns enough of it into the pay token. The button hands that sentence to Pantessa's own chat, which builds the
// swap for the wallet to sign. Nothing is built or sent from here.
//
// On a page (/pricing) the sentence travels as an arrival intent and runs when the chat opens; where that is refused
// it travels as the chat's prefill and waits for a press. Inside the chat (`onAsk`) it is sent in the same thread.
//
// Swap, then pay (2026-12-17): for USDC on Base the press also starts a wait (lib/crypto-pay/pack-wait). The chat's
// strip (components/pay/PackWaitStrip) watches for the USDC and asks the wallet to sign the payment when it lands, so
// the person is not sent back to press pay a second time. USDT on Arbitrum keeps the two errands.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { usePathname } from '@/lib/page-path'
import { ARRIVAL_APP_HREF, writeArrivalIntent } from '@/lib/arrival-intent'
import { askAppSlugs } from '@/lib/ask-apps'
import { FUND_CHAINS, fundPlan, fundTargetFor, type FundChain, type FundPlan } from '@/lib/crypto-pay/fund-ask'
import type { PaySymbol } from '@/lib/crypto-pay/spec'
import { ANSWERS_BUY_ASK } from '@/lib/answers-ask'
import { packWaitServes, savePackWait } from '@/lib/crypto-pay/pack-wait'

type Read = { state: 'reading' } | { state: 'failed' } | { state: 'read'; plan: FundPlan }

const usd = (v: number) => `$${v.toFixed(2)}`
const promptHref = (ask: string) => `${ARRIVAL_APP_HREF}?prompt=${encodeURIComponent(ask)}`
const CHAIN_NAMES = 'Base, Arbitrum, Optimism or Ethereum'

export default function FundFromWallet({ address, token, chainName, priceUsd, onAsk, backHref = null, backLabel = null }: { address: `0x${string}`; token: PaySymbol; chainName: string; priceUsd: number; onAsk?: (ask: string) => void; /** Where the purchase came from, offered again once the pack is paid. */ backHref?: string | null; backLabel?: string | null }) {
  const router = useRouter()
  const pathname = usePathname()
  const [read, setRead] = useState<Read>({ state: 'reading' })
  const target = fundTargetFor(token, chainName)

  useEffect(() => {
    if (!target) return
    let alive = true
    setRead({ state: 'reading' })
    fetch(`/api/wallet?address=${address}&fresh=1`, { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error('unread')
        const view = (await r.json()) as { chains?: FundChain[] }
        if (!Array.isArray(view.chains)) throw new Error('unread')
        if (alive) setRead({ state: 'read', plan: fundPlan(priceUsd, target, view.chains) })
      })
      .catch(() => {
        if (alive) setRead({ state: 'failed' })
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the target is made of token and chainName
  }, [address, token, chainName, priceUsd])

  // A test network, or a chain this file does not know: there is no swap to offer, and the note above already said why.
  if (!target) return null

  // The payment can follow the swap by itself only where the wait can read the token: USDC on Base.
  const thenPay = packWaitServes(token, chainName)

  const run = (ask: string) => {
    if (thenPay) savePackWait({ address, backHref, backLabel })
    if (onAsk) {
      onAsk(ask)
      return
    }
    const handed = writeArrivalIntent({ text: ask, from: pathname ?? '', mcps: askAppSlugs(ask) })
    router.push(handed ? ARRIVAL_APP_HREF : promptHref(ask))
  }

  if (read.state === 'reading') {
    return (
      <p className="fundw fundw--quiet" data-fund="reading" role="status">
        Reading what this wallet holds…
      </p>
    )
  }
  if (read.state === 'failed') {
    return (
      <p className="fundw fundw--quiet" data-fund="unread" role="status">
        This wallet could not be read just now, so no swap is offered. You can pay by card, or try again in a minute.
      </p>
    )
  }
  const { plan } = read
  // The wallet does hold the price after all (the read that said otherwise was stale): pressing Pay again is the fix.
  if (plan.shortUsd <= 0) {
    return (
      <p className="fundw fundw--quiet" data-fund="covered" role="status">
        This wallet now holds {usd(plan.heldUsd)} of {token} on {chainName}. Press the pay button again.
      </p>
    )
  }
  if (!plan.swap) {
    return (
      <p className="fundw fundw--quiet" data-fund="none" role="status">
        Nothing this wallet holds on {CHAIN_NAMES} covers the {usd(plan.shortUsd)} that is missing. Send {token} to it on {chainName}, or pay by card.
      </p>
    )
  }
  const s = plan.swap
  return (
    <div className="fundw" data-fund="swap" data-fund-chains={FUND_CHAINS.length}>
      <p className="fundw__say">
        It does hold {s.symbol} on {s.chainName}. Pantessa can swap {s.amount} {s.symbol}, about {usd(s.usd)}, into {token} on {chainName}. You sign the swap in your own wallet.
      </p>
      <button type="button" className="btn btn--solid pricing__cta fundw__go" data-fund-ask={s.ask} data-fund-then-pay={thenPay ? '1' : '0'} onClick={() => run(s.ask)}>
        {thenPay ? `Swap ${s.amount} ${s.symbol} and pay $${priceUsd}` : `Swap ${s.amount} ${s.symbol} to ${token}`}
      </button>
      <p className="fundw__fine">
        {thenPay
          ? `${onAsk ? 'The swap is built in this chat.' : "This opens Pantessa's chat with the swap ready to sign."} When the ${token} lands on ${chainName}, your wallet is asked to sign the $${priceUsd} payment. Two signatures, both yours. Nothing is paid until the second one.`
          : onAsk
            ? `The swap is built in this chat. When the ${token} lands, press the pay button again.`
            : `This opens Pantessa's chat with the swap ready. When the ${token} lands, say "${ANSWERS_BUY_ASK}" there, or come back to this page.`}
      </p>
    </div>
  )
}
