'use client'

// The x402 payment, drawn as its four steps (2026-12-17).
//
// "Pay with USDC" is an x402 call: the browser asks the price, Pantessa answers 402 Payment Required, the wallet
// signs that exact amount, and a facilitator settles it. An AI agent buys answers with the very same call. This strip
// says so, one brand tile per step (the stone of the Cut P: a square, two cut corners, one diagonal cut, flat tones).
//
// Two lives. Before a press it plays the steps in turn as a quiet loop (CSS only, and still under reduced motion).
// During a payment it follows the real one, phase by phase, from lib/crypto-pay/run-phase: a tile lights when its
// step is finished, the running step's tile blinks, and a run that stops says where.
//
// Every number is handed in by the caller from the constants the payment itself obeys.

import { useId } from 'react'
import { stepsAt, usePayPhase } from '@/lib/crypto-pay/run-phase'
import './pay.css'

// The tile, in a 72 box: corners 16, the cut a gap of 0.064 of the side (brand guidelines, 5).
const S = 72
const C = 16
const G = (S * 0.064) / Math.SQRT2
const f = (v: number) => +v.toFixed(2)
const LIT = `M ${C} 0 L ${f(S - G)} 0 L 0 ${f(S - G)} L 0 ${C} Z`
const SHADE = `M ${S} ${f(G)} L ${S} ${S - C} L ${S - C} ${S} L ${f(G)} ${S} Z`

function Tile() {
  return (
    <svg className="x4r__tile" viewBox={`0 0 ${S} ${S}`} width="28" height="28" aria-hidden="true" focusable="false">
      <path className="x4r__lit" d={LIT} />
      <path className="x4r__shade" d={SHADE} />
    </svg>
  )
}

export default function X402Run({ usd, answers, chainName, usdtChain = null }: { usd: number; answers: number; chainName: string; usdtChain?: string | null }) {
  const phase = usePayPhase()
  const titleId = useId()
  const { finished, running } = stepsAt(phase)
  const live = phase !== 'idle'
  const where = usdtChain ? `USDC on ${chainName} or USDT on ${usdtChain}` : `USDC on ${chainName}`
  const steps = [
    { code: 'POST /api/x402/answers', say: 'Your browser asks what the answers cost.' },
    { code: '402 Payment Required', say: `Pantessa answers with the price: $${usd}, in ${where}.` },
    { code: 'PAYMENT-SIGNATURE', say: `Your wallet signs for exactly $${usd}. One signature, no gas.` },
    { code: '200 OK', say: `The payment settles on-chain, and ${answers.toLocaleString('en-US')} answers go to the wallet that paid.` },
  ]
  const status =
    phase === 'done'
      ? 'Paid. The answers were added.'
      : phase === 'short'
        ? 'Stopped before signing: the wallet is short. Nothing was charged.'
        : phase === 'stopped'
          ? 'Stopped. Nothing was charged.'
          : phase === 'idle'
            ? null
            : 'Running now.'
  return (
    <section className="x4r" data-x402-run data-phase={phase} aria-labelledby={titleId}>
      <span className="x4r__eyebrow mono">X402 · PAYING WITH USDC</span>
      <h3 className="x4r__title" id={titleId}>
        One call, one signature.
      </h3>
      <p className="x4r__lede">The same call an AI agent makes to buy answers. This is what runs when you press the USDC button.</p>
      <ol className="x4r__steps">
        {steps.map((s, i) => {
          const state = !live ? 'demo' : i < finished ? 'done' : i === running || (phase === 'price' && i === 1) ? 'running' : 'waiting'
          return (
            <li key={s.code} className="x4r__step" data-step={i + 1} data-state={state} style={{ ['--x4r-i' as string]: i }}>
              <Tile />
              <span className="x4r__words">
                <code className="x4r__code mono">{s.code}</code>
                <span className="x4r__say">{s.say}</span>
              </span>
            </li>
          )
        })}
      </ol>
      <p className="x4r__status mono" role="status" aria-live="polite">
        {status}
      </p>
      <p className="x4r__fine">
        x402 is an open standard for paying over HTTP. Pantessa never holds your money: the {usdtChain ? 'USDC or USDT' : 'USDC'} leaves your wallet only after you sign.
      </p>
    </section>
  )
}
