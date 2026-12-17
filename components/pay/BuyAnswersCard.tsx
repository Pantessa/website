'use client'

// "Buy more answers", answered in the chat (2026-12-17): the pack, the pay buttons and the card checkout, under the
// reply lib/core-actions/answers wrote. The USDC and USDT buttons are components/PayWithUsdc, the same ones /pricing
// draws: one x402 payment, signed by the wallet, credited to the wallet that paid. A wallet short of the token is
// offered the swap that covers it, and here that swap is sent in this same chat (`onAsk`).
//
// The numbers come off the message (they were the server's constants when it answered), never typed here.

import PayWithUsdc from '@/components/PayWithUsdc'
import X402Run from '@/components/pay/X402Run'
import './pay.css'

export interface BuyAnswersDisplay {
  answers: number
  usd: number
  usdc: { open: boolean; chain: string; usdtChain: string | null }
  cardHref: string
}

/** The card's data off a rendered message's meta, or null. Fails closed on any shape that is not the card's. */
export function buyAnswersOf(meta: unknown): BuyAnswersDisplay | null {
  const b = (meta as { buyAnswers?: Partial<BuyAnswersDisplay> } | undefined)?.buyAnswers
  if (!b || typeof b !== 'object') return null
  const { answers, usd, usdc, cardHref } = b
  if (!Number.isInteger(answers) || (answers as number) <= 0 || typeof usd !== 'number' || !(usd > 0)) return null
  if (!usdc || typeof usdc.open !== 'boolean' || typeof usdc.chain !== 'string') return null
  // The card checkout is a path on this site, and nothing else.
  if (typeof cardHref !== 'string' || !/^\/pricing(?:\?[\w=%&.-]*)?$/.test(cardHref)) return null
  return { answers: answers as number, usd, usdc: { open: usdc.open, chain: usdc.chain, usdtChain: typeof usdc.usdtChain === 'string' ? usdc.usdtChain : null }, cardHref }
}

export default function BuyAnswersCard({ data, onAsk }: { data: BuyAnswersDisplay; onAsk?: (ask: string) => void }) {
  return (
    <div className="buyans not-prose" data-buy-answers>
      <div className="buyans__head">
        <span className="buyans__tag mono">ONE-TIME · ${data.usd}</span>
        <span className="buyans__name">{data.answers.toLocaleString('en-US')} answers</span>
      </div>
      <PayWithUsdc open={data.usdc.open} chainName={data.usdc.chain} usdtChain={data.usdc.usdtChain} onAsk={onAsk} />
      <a className="btn btn--ghost pricing__cta buyans__card" href={data.cardHref} data-buy-card>
        Pay by card
      </a>
      {data.usdc.open ? (
        <details className="buyans__how">
          <summary className="mono">HOW THE USDC PAYMENT RUNS</summary>
          <X402Run usd={data.usd} answers={data.answers} chainName={data.usdc.chain} usdtChain={data.usdc.usdtChain} />
        </details>
      ) : null}
    </div>
  )
}
