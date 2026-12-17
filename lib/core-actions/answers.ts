// lib/core-actions/answers.ts — the two asks about Pantessa's own credit, answered in chat (2026-12-17).
//
// "How many answers do I have?" reads the ledger (lib/billing). "Buy more answers" answers with the price and a card
// the chat draws (components/pay/BuyAnswersCard): pay with USDC or USDT through x402, or go to the card checkout.
// Neither reaches the model, so neither costs an answer, and neither reads the working set.
//
// WHOSE BALANCE. The ledger is keyed by a wallet, and a balance is shown only to the SIWE session that owns it:
// `walletAddress` on a chat turn is whatever the client typed. With no session the turn answers the sign-in door and
// holds the ask (lib/sign-in-gate), the same door the standing-state mutations use.
//
// BUYING needs no session: an x402 payment credits the wallet that signed it, and the signature is the proof.
//
// No database and no network here: the reader is handed in (./answers-live.ts), so the pins drive run() with a fake.
import { ANSWER_PACK } from '@/lib/plans'
import { SCAN_ANSWER_PRICE } from '@/lib/called-it/spec'
import { ANSWERS_BUY_ASK, parseAnswersAsk } from '@/lib/answers-ask'
import { pricingHref } from '@/lib/pricing-return'
import type { CoreActionLayer, CoreTurnBody, CoreTurnCtx } from './types'

export const ANSWERS_BUILD_PATHS = { balance: 'native-answers-balance', buy: 'native-answers-buy' } as const

/** What the balance reply is made of. Every field is the ledger's own (lib/billing PlanUsage). */
export interface AnswersUsage {
  planName: string
  /** The plan's monthly allowance: 0 on the free tier. */
  allowance: number
  /** Answers bought or earned and not yet spent. They never expire. */
  bank: number
  /** Plan answers left this month plus the bank. */
  remaining: number
  /** The free daily chat answers for a wallet (the cap). */
  tasteDaily: number
}

/** How the pack can be paid for in crypto on this server. `open` false: card only. */
export interface AnswersDoor {
  open: boolean
  chain: string
  usdtChain: string | null
}

/** What the chat draws under a "buy" reply (components/pay/BuyAnswersCard reads it off the message). */
export interface BuyAnswersMeta {
  answers: number
  usd: number
  usdc: AnswersDoor
  /** The card checkout, with the way back to the chat. */
  cardHref: string
}

export interface AnswersIo {
  usage(owner: string): Promise<AnswersUsage | null>
  door(): AnswersDoor
}

const n = (v: number) => Math.max(0, Math.floor(v)).toLocaleString('en-US')
const shortHex = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

/** The card checkout from a chat: /pricing, which sends the buyer back to the chat when it is done. */
export const ANSWERS_CARD_HREF = pricingHref('/chat')

const USES = `A chat reply uses 1. A Called it scan past the free daily one uses ${n(SCAN_ANSWER_PRICE)}.`

/** The balance, in words. Pure. */
export function formatAnswersBalance(owner: string, u: AnswersUsage): string {
  const planLeft = Math.max(0, u.remaining - u.bank)
  const lines: string[] = []
  if (u.remaining <= 0) lines.push(`🪙 **${shortHex(owner)} has no answers to spend** beyond the free daily ones.`)
  else lines.push(`🪙 **${shortHex(owner)} has ${n(u.remaining)} ${Math.floor(u.remaining) === 1 ? 'answer' : 'answers'} to spend.**`)
  if (u.allowance > 0) lines.push(`- ${n(planLeft)} of this month's ${n(u.allowance)} on ${u.planName}. They are spent first, and a new ${n(u.allowance)} arrive each calendar month.`)
  if (u.bank > 0 || u.allowance > 0) lines.push(`- ${n(u.bank)} bought or earned by swapping. They never expire.`)
  lines.push('')
  lines.push(`On top of that, chat gives a wallet up to ${n(u.tasteDaily)} free answers a day, and those are used before any of yours. ${USES} Building a trade never uses one.`)
  lines.push('')
  lines.push('The full record is in [Plan & usage](/dashboard/plan).')
  return lines.join('\n')
}

/** The price, in words. Pure. */
export function formatAnswersBuy(door: AnswersDoor, firstParty: boolean): string {
  const pack = `**${n(ANSWER_PACK.answers)} answers cost $${ANSWER_PACK.priceUsd}**, paid once. They never expire.`
  if (!firstParty) return `🪙 ${pack} ${USES} You can buy them on [the pricing page](/pricing).`
  const where = door.usdtChain ? `USDC on ${door.chain} or USDT on ${door.usdtChain}` : `USDC on ${door.chain}`
  const how = door.open
    ? `Pay from your wallet in ${where}: one signature, no gas, and the answers go to the wallet that pays. Or pay by card.`
    : "You pay by card, on Stripe's checkout page."
  return `🪙 ${pack} ${USES}\n\n${how}`
}

export function makeAnswersLayer(io: AnswersIo): CoreActionLayer {
  return {
    id: 'answers',
    claims: (message) => parseAnswersAsk(message) !== null,
    async run(ctx: CoreTurnCtx): Promise<CoreTurnBody | null> {
      const ask = parseAnswersAsk(ctx.message)
      if (!ask) return null
      const buildPath = ANSWERS_BUILD_PATHS[ask.kind]
      ctx.trace({ type: 'status', label: `answers (${ask.kind}): answered from the ledger and the price list, no app and no planner` })

      if (ask.kind === 'buy') {
        const door = io.door()
        // A card that asks a wallet to sign a payment is drawn on Pantessa's own pages only. A shared link or an
        // embed gets the price and a link to the pricing page.
        const firstParty = ctx.contentOrigin === 'first-party'
        const reply = formatAnswersBuy(door, firstParty)
        if (!firstParty) return { reply, buildPath }
        const buyAnswers: BuyAnswersMeta = { answers: ANSWER_PACK.answers, usd: ANSWER_PACK.priceUsd, usdc: door, cardHref: ANSWERS_CARD_HREF }
        return { reply, buildPath, buyAnswers }
      }

      const owner = ctx.sessionAddress
      if (!owner || !/^0x[0-9a-fA-F]{40}$/.test(owner)) {
        return {
          reply: '🪙 Sign in to see your answers. It is one free signature: nothing moves and nothing is spent. A balance is shown only to the wallet it belongs to.',
          buildPath,
          signInGate: { kind: 'answers-read', signInLifts: true },
        }
      }
      const usage = await io.usage(owner)
      if (!usage) return { reply: '🪙 I could not read your answers just now. Nothing changed. Ask again in a moment.', buildPath }
      return {
        reply: formatAnswersBalance(owner, usage),
        buildPath,
        clarify: { question: 'Need more?', options: [{ label: ANSWERS_BUY_ASK, resume: ANSWERS_BUY_ASK }] },
      }
    },
  }
}
