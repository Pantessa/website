// Every sentence /pricing says about scans, answers, Plus and the pack (squad
// scan-gtm, lane pricing, 2026-12-01). Pure: the page draws it, the pins read
// it, and each number comes from the constant that the code itself obeys
// (lib/plans.ts, lib/called-it/spec.ts, lib/fees.ts). Nothing here is typed
// as a figure.
//
// The reader this is written for arrived from a Called it scan limit and has
// never heard the word "answers".

import { ANSWER_PACK, EARN_CENTS_PER_ANSWER, PLAN_BY_ID, TASTE } from '@/lib/plans'
import { FREE_SCANS_PER_DAY, JUDGE_DAYS, PAID_SCANS_PER_DAY, SCAN_ANSWER_PRICE, SCAN_POST_CAP, SCAN_WINDOW_DAYS } from '@/lib/called-it/spec'
import { LINK_FEE_PCT, SWAP_FEE_PCT } from '@/lib/fees'

const n = (v: number) => v.toLocaleString('en-US')
const usd2 = (v: number) => `$${v.toFixed(2)}`
const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`

const packScans = Math.floor(ANSWER_PACK.answers / SCAN_ANSWER_PRICE)
const plusScans = Math.floor(PLAN_BY_ID.plus.credits / SCAN_ANSWER_PRICE)

/** The numbers the page says, each from its constant. */
export const SCAN_NUMBERS = {
  freePerDay: FREE_SCANS_PER_DAY,
  price: SCAN_ANSWER_PRICE,
  postCap: SCAN_POST_CAP,
  paidPerDay: PAID_SCANS_PER_DAY,
  packAnswers: ANSWER_PACK.answers,
  packUsd: ANSWER_PACK.priceUsd,
  packScans,
  packUsdPerScan: packScans > 0 ? ANSWER_PACK.priceUsd / packScans : Infinity,
  plusAnswers: PLAN_BY_ID.plus.credits,
  plusUsd: PLAN_BY_ID.plus.priceUsd,
  plusScans,
  plusUsdPerScan: plusScans > 0 ? PLAN_BY_ID.plus.priceUsd / plusScans : Infinity,
  tasteDaily: TASTE.wallet,
  tasteFresh: TASTE.freshWallet,
  tasteGuest: TASTE.guest,
} as const

const N = SCAN_NUMBERS
const PACK = `${n(N.packAnswers)} answers`

/** Which costs less for somebody who only wants scans. Worked out, never asserted. */
function compareForScans(): string {
  if (!Number.isFinite(N.packUsdPerScan) || !Number.isFinite(N.plusUsdPerScan)) return ''
  if (Math.abs(N.packUsdPerScan - N.plusUsdPerScan) < 0.005) return `For scans alone the two cost the same: ${usd2(N.packUsdPerScan)} a scan.`
  return N.packUsdPerScan < N.plusUsdPerScan
    ? `For scans alone the pack costs less: ${usd2(N.packUsdPerScan)} a scan, against ${usd2(N.plusUsdPerScan)} a scan on Plus.`
    : `For scans alone Plus costs less: ${usd2(N.plusUsdPerScan)} a scan, against ${usd2(N.packUsdPerScan)} a scan with the pack.`
}

/** How a visitor signs in here: the unified door offers Google and email only where the embedded wallet is switched on. */
const signInWays = (emailAndGoogle: boolean) => (emailAndGoogle ? 'with a wallet, Google or email' : 'with a wallet')

const placeWords = (p: { handle: string; symbol: string }) => `@${p.handle} on ${p.symbol}`

/** The block a visitor from a scan limit sees first. */
export function scanOfferCopy(place: { handle: string; symbol: string }, opts: { emailAndGoogle?: boolean } = {}) {
  const where = placeWords(place)
  return {
    eyebrow: 'ONE MORE SCAN',
    title: `Another scan of ${where} costs ${n(N.price)} answers.`,
    free: `You get ${plural(N.freePerDay, 'free scan')} a day once you are signed in. Charts, markets and every record already scanned stay free to open, with no account.`,
    answer: `An answer is one reply from Pantessa's AI. A chat reply uses 1. A new scan reads up to ${n(N.postCap)} of the account's posts on that market and uses ${n(N.price)}.`,
    packTag: `ONE-TIME · $${N.packUsd}`,
    packName: PACK,
    packBody: `${plural(N.packScans, 'scan')}. No subscription. The answers stay in your account until you use them.`,
    packButton: `Buy ${PACK} for $${N.packUsd}`,
    plusTag: `PLUS · $${N.plusUsd} A MONTH`,
    plusName: `${n(N.plusAnswers)} answers each month`,
    plusBody: `${plural(N.plusScans, 'scan')} a month. The ${n(N.plusAnswers)} are new each calendar month, and unused ones do not carry over.`,
    plusButton: `Get Plus for $${N.plusUsd} a month`,
    compare: compareForScans(),
    pay: `You pay by card on Stripe's checkout page. Sign in first, ${signInWays(opts.emailAndGoogle ?? true)}, so the answers have an account to land in.`,
    after: `After checkout you go back to ${where}. The answers arrive when Stripe confirms the payment, which can take a moment. Nothing is spent until you press Scan.`,
    backLink: `Go back to ${where} without paying`,
  }
}

/** One line for a way back that is not a scan: where checkout returns. */
export function backLineCopy(place: { handle: string; symbol: string } | null): string {
  return `After checkout you go back to ${place ? placeWords(place) : 'where you were'}.`
}
export const BACK_LINK_PLAIN = 'Go back without paying'

/** What Plan & usage says to a visitor Stripe just sent back with no other place to return to. Null for anything it does not know. */
export function afterPayCopy(what: string): string | null {
  // The address proves nothing (anyone can open ?pack=1), so the line never says a payment was made: it says what
  // happens if one was, and the balance on the page says what is true.
  if (what === 'pack') return `If you just bought a pack, its ${PACK} arrive when Stripe confirms the payment, which can take a moment. Reload this page if the balance below does not show them yet. They never expire.`
  if (what === 'plus') return `If you just started Plus, it begins when Stripe confirms the payment, which can take a moment. Then you have ${n(N.plusAnswers)} answers each calendar month, on top of the free daily ones.`
  return null
}

/** How the paid things are paid for, where only the card is taken. */
export const PAY_LINE = 'You pay by card, through Stripe, after signing in.'

/** The three cells under the headline: what is free, what a scan costs, how to get more. */
export const FACTS = {
  free: [
    'FREE',
    'Looking, and one scan a day',
    'Every chart and market, with no account.',
    'Every Called it record already scanned.',
    `${plural(N.freePerDay, 'new scan')} a day once you sign in.`,
    `Up to ${n(N.tasteDaily)} AI answers a day in chat.`,
  ],
  scan: [
    'A SCAN PAST THE FREE ONE',
    `${n(N.price)} answers`,
    `An answer is one reply from Pantessa's AI. A chat reply uses 1. A new Called it scan uses ${n(N.price)}.`,
    `A scan reads up to ${n(N.postCap)} of an X account's posts on one market and pins each call to the chart.`,
  ],
  more: [
    'MORE ANSWERS',
    'A pack, or Plus',
    `${PACK} for $${N.packUsd}, once: ${plural(N.packScans, 'scan')}.`,
    `Plus, $${N.plusUsd} a month: ${n(N.plusAnswers)} answers each month, ${plural(N.plusScans, 'scan')}.`,
    PAY_LINE,
  ],
} as const

/** The pack's card in the plan row, beside Free and Plus. */
export const PACK_CARD = {
  name: 'Pack',
  tagline: 'Answers you buy once, with no subscription',
  per: 'once',
  highlights: [
    `${n(N.packAnswers)} AI answers, bought once`,
    `Enough for ${plural(N.packScans, 'Called it scan')}`,
    'They stay in your account until you use them, and never expire',
    'No subscription, nothing to cancel',
  ],
} as const

/** The last line of the "more answers" cell where the USDC door is open (app/pricing/page.tsx swaps it in). */
export const PAY_LINE_USDC = 'Pay by card through Stripe, or pay for the pack in USDC from your wallet.'

export const TITLE = `Pricing: free to look, ${SWAP_FEE_PCT} to trade · Pantessa`
export const DESCRIPTION = `Looking is free. A trade costs ${SWAP_FEE_PCT}, inside the trade you sign. ${plural(N.freePerDay, 'Called it scan')} a day is free. More AI answers: $${N.packUsd} for ${n(N.packAnswers)}, or Plus at $${N.plusUsd} a month.`

export const FAQ: { q: string; a: string }[] = [
  {
    q: 'What costs money, exactly?',
    a: `Two things. Trading: ${SWAP_FEE_PCT} on a swap (${LINK_FEE_PCT} through a shared link, half of it to whoever shared it), taken inside the transaction you sign. And AI answers beyond the free ones, which also pay for Called it scans past the free daily one. There is no seat, no account fee and no minimum.`,
  },
  {
    q: 'What is an answer?',
    a: `One reply from Pantessa's AI, such as "what is Morpho" or "why is this moving". Anything that builds a transaction (a swap, a stock buy, a stop) is put together without the AI and never uses an answer. In chat, a wallet that has made a transaction before gets ${n(N.tasteDaily)} a day free, a brand-new wallet gets ${n(N.tasteFresh)}, and a visitor with no wallet gets ${n(N.tasteGuest)}.`,
  },
  {
    q: 'What is a Called it scan, and what does it cost?',
    a: `A scan reads up to ${n(N.postCap)} of an X account's public posts about one market from the last ${n(SCAN_WINDOW_DAYS)} days. A model labels each call bullish or bearish, the call is pinned to its day on the chart, and it is judged on the price ${JUDGE_DAYS} days later. You get ${plural(N.freePerDay, 'new scan')} a day free once you are signed in. Past that, a new scan costs ${n(N.price)} answers, up to ${n(N.paidPerDay)} paid scans a day. Opening a record that is already scanned is always free.`,
  },
  {
    q: 'Which answers pay for a scan?',
    a: 'Answers from a pack, answers from Plus, and answers you earned by swapping. Plus answers are spent first, because they are new each month. Pack and earned answers never expire. The free daily chat answers do not pay for scans, and neither does your own Anthropic API key.',
  },
  {
    q: 'What happens after I pay?',
    a: 'Stripe sends you back to the page you came from, or to Plan & usage in your dashboard if you came here directly. The answers arrive when Stripe confirms the payment, which can take a moment. Nothing is spent on a scan until you press Scan. If a paid scan fails before it reads any posts, the answers come back.',
  },
  {
    q: 'Which trades refill my answers?',
    a: `Swaps that settle through Uniswap on any chain we support, including tokenized stocks on Robinhood Chain: 1 answer for every ${EARN_CENTS_PER_ANSWER}¢ of fee, once the receipt is verified on-chain. CoW orders, Hyperliquid fills and cross-chain swaps do not earn yet, because their fee is not in a single receipt we can verify.`,
  },
  {
    q: 'What happens when I run out?',
    a: 'Chat answers pause until midnight UTC. Trades, guardians, jobs, charts, watchlists and alerts all keep working. You can also add a paid engine like Pantessa · Claude and keep going pay-per-call from your wallet. Answers you earned or bought are spent only for a wallet that has signed in, which takes one free signature.',
  },
  {
    q: 'How do I cancel Plus?',
    a: 'Open Plan & usage in your dashboard and press Manage billing. That opens Stripe\'s billing page, where you can cancel or change your card.',
  },
  {
    q: 'Is my Anthropic API key safe with you?',
    a: 'It is checked with Anthropic\'s free token-counting endpoint, encrypted at rest, and never shown again, not to you and not in a log. Use a key from its own Console workspace with a spend limit, and remove it from Settings whenever you like. A key that stops working never falls back to our bill silently. The chat tells you.',
  },
  {
    q: 'How do creator kickbacks work?',
    a: `A swap that comes through an intent link pays ${LINK_FEE_PCT}, and half of it is the link creator's, for life, on every wallet that link brought. On a Uniswap swap with a stablecoin side, that half is paid to the creator inside the same transaction. Everything else accrues, and claims open at $10 in USDC on Base. Every account earns the same split. Leveraged trades do not pay creators yet.`,
  },
]

export const ALWAYS_FREE = [
  'Every chart, every timeframe, every symbol',
  'Every Called it record already scanned',
  'Unlimited watchlists and sections',
  'Unlimited price alerts',
  'Technicals, news and community on every symbol page',
  'Guardians and multi-step jobs, with no caps',
  'Intent links, your public page, and creator earnings',
]
