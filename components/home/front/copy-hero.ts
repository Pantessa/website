// The words of the Checkout front's first screen (./FrontHero) and of its picture of one payment (./FrontFlow).
//
// Honesty rules kept here (app/checkout/copy.ts keeps the same ones):
//   · every sentence about paying with stocks is chosen by `stocks` (lib/checkout/spec stockSourcesOn), and the
//     page reads complete without it;
//   · no price or fee for Checkout, no merchant count, no "instant";
//   · the picture is an example and says so in visible words. Its shop, amount and holdings are made up;
//   · the pay page's rows use the real page's own words (components/checkout/WaysToPay: "covers it",
//     "covers part", "sells shares", "N ways to pay from this wallet.").

import { CHECKOUT_MOCK } from '@/app/checkout/copy'

export const HERO_COPY = {
  label: 'PANTESSA CHECKOUT',
  /** The page's one h1. `lead` is the words the headline is about; the rest follows it on the same line. */
  h1: { lead: 'USDC', before: 'Accept ', after: ' on your site.' },
  h1Stocks: { lead: 'stocks', before: 'Accept USDC and ', after: ' on your site.' },
  /** What a buyer can pay with, drawn as marks under the doors: the site's own token art (public/tokens), each a
   *  thing a buyer holds. `pay` names no stock; `payStocks` is drawn only while stocks are a way to pay. */
  payLabel: 'Buyers pay with',
  pay: { marks: ['/tokens/USDC.svg', '/tokens/ETH.svg', '/tokens/USDT.svg'], text: 'USDC, ETH or USDT they already hold.' },
  payStocks: {
    marks: [
      '/tokens/USDC.svg',
      '/tokens/ETH.svg',
      '/tokens/stocks/NVDA.svg',
      '/tokens/stocks/AAPL.svg',
      '/tokens/stocks/TSLA.svg',
      '/tokens/stocks/GOOGL.svg',
      '/tokens/stocks/AMZN.svg',
      '/tokens/stocks/MSFT.svg',
    ],
    text: 'USDC, ETH, and tokenized stocks such as NVDA, AAPL, TSLA, GOOGL, AMZN and MSFT.',
  },
  lede: 'Add one button to your checkout. The buyer pays from what they already hold, Pantessa converts just enough of it, and the money goes straight to your own address.',
  go: 'Start taking payments',
  how: 'See how it works',
  /** The quiet way past the front, for a visitor who came for the charts (an anchor to the market's own hero). */
  market: 'Here for the charts? Go to the live market',
  /** Three facts, each one lib/checkout enforces. */
  facts: [
    ['Your own address', 'The money goes straight to it. Pantessa never holds it.'],
    ['One signature', 'pays an order in USDC on Base. The buyer pays no gas for it.'],
    ['One webhook', 'tells your server the chain shows the payment.'],
  ] as readonly [string, string][],
}

export type FlowActor = 'shop' | 'buyer' | 'pantessa'

/** Who does what, in the order it happens. `n` is the beat of the picture that shows it. */
export const FLOW_ACTORS: readonly { id: FlowActor; name: string; does: readonly { n: number; text: string }[] }[] = [
  { id: 'shop', name: 'THE SHOP', does: [{ n: 1, text: 'Adds one button' }, { n: 7, text: 'Gets a signed webhook' }] },
  { id: 'buyer', name: 'THE BUYER', does: [{ n: 3, text: 'Picks a way to pay' }, { n: 5, text: 'Signs the payment' }] },
  { id: 'pantessa', name: 'PANTESSA', does: [{ n: 2, text: 'Reads the wallet' }, { n: 4, text: 'Converts just enough' }, { n: 6, text: 'Checks the chain' }] },
]

/** How many beats the picture has. */
export const FLOW_BEATS = 7

export interface FlowRow {
  logo: string
  name: string
  meta: string
  stock?: boolean
  /** The row the buyer picks in the picture. */
  pick?: boolean
}

export interface FlowScript {
  payButton: string
  /** The marks on the shop's button in beat 1: what that button takes. */
  payMarks: readonly string[]
  rows: readonly FlowRow[]
  ways: string
  /** The conversion: what is sold or converted, and what it becomes. */
  from: { logo: string; amount: string; where: string; stock?: boolean }
  to: { logo: string; amount: string; where: string }
  /** Ten tiles stand for the holding; each number is how much of one tile is used (1 = all of it). */
  tiles: readonly number[]
  /** The two ends of the line over the tiles: whose holding, and how much of it is used. */
  holding: string
  used: string
  convertSay: string
}

const USDC_BASE_SHORT: FlowRow = { logo: '/tokens/USDC.svg', name: 'USDC on Base', meta: 'Covers part' }
const USDC_ETHEREUM: FlowRow = { logo: '/tokens/USDC.svg', name: 'USDC on Ethereum', meta: 'Covers it · 2 signatures, about 6 min' }
const ETH_ARBITRUM: FlowRow = { logo: '/tokens/ETH.svg', name: 'ETH on Arbitrum', meta: 'Covers it · 3 signatures, about 4 min' }

/** The picture while the server lists tokenized stocks: the buyer pays from AAPL. */
export const FLOW_STOCKS: FlowScript = {
  payButton: 'Pay with USDC or stocks',
  payMarks: ['/tokens/USDC.svg', '/tokens/stocks/NVDA.svg', '/tokens/stocks/AAPL.svg', '/tokens/stocks/TSLA.svg'],
  rows: [
    USDC_BASE_SHORT,
    ETH_ARBITRUM,
    { logo: '/tokens/stocks/AAPL.svg', name: 'AAPL on Robinhood Chain', meta: 'Covers it · sells shares', stock: true, pick: true },
    { logo: '/tokens/stocks/TSLA.svg', name: 'TSLA on Robinhood Chain', meta: 'Covers part · sells shares', stock: true },
  ],
  ways: '4 ways to pay from this wallet.',
  from: { logo: '/tokens/stocks/AAPL.svg', amount: '2.3 AAPL', where: 'Robinhood Chain', stock: true },
  to: { logo: '/tokens/USDC.svg', amount: 'USDC', where: 'Base' },
  tiles: [1, 1, 0.3],
  holding: 'THE BUYER’S AAPL',
  used: '2.3 OF 10 SOLD',
  convertSay: 'Just enough to cover the order, sold in the buyer’s own wallet once the buyer approves. The other shares stay where they are.',
}

/** The picture without stocks: the buyer pays from ETH on another chain. Nothing in it names a stock. */
export const FLOW_PLAIN: FlowScript = {
  payButton: 'Pay with USDC',
  payMarks: ['/tokens/USDC.svg'],
  rows: [USDC_BASE_SHORT, USDC_ETHEREUM, { ...ETH_ARBITRUM, pick: true }],
  ways: '3 ways to pay from this wallet.',
  from: { logo: '/tokens/ETH.svg', amount: '0.19 ETH', where: 'Arbitrum' },
  to: { logo: '/tokens/USDC.svg', amount: 'USDC', where: 'Base' },
  tiles: [1, 0.9],
  holding: 'THE BUYER’S ETH',
  used: '0.19 OF 1 CONVERTED',
  convertSay: 'Just enough to cover the order, converted in the buyer’s own wallet once the buyer approves. The rest stays where it is.',
}

export const FLOW_COPY = {
  title: 'AN EXAMPLE: ONE PAYMENT',
  replay: 'Replay',
  pause: 'Pause',
  /** The visible label that says this is not a receipt (README: a made-up figure is labelled). */
  caption: 'An example. The shop’s figures and the buyer’s holdings are made up.',
  aria: 'An example of one payment, in seven steps, from the shop’s button to paid.',
  /** A board button's name for a screen reader. */
  stepAria: (n: number, text: string) => `Show step ${n}: ${text}`,
  shop: CHECKOUT_MOCK.shop,
  what: CHECKOUT_MOCK.what,
  amount: CHECKOUT_MOCK.amount,
  screens: { shop: 'THE SHOP’S SITE', pay: 'PANTESSA PAY PAGE', wallet: 'THE BUYER’S WALLET' },
  total: 'Total',
  cardButton: 'Pay by card',
  payWith: 'PAY WITH',
  converting: 'CONVERTING JUST ENOUGH',
  sign: {
    kicker: 'ONE SIGNATURE PAYS THE ORDER',
    rows: [
      ['Pay', CHECKOUT_MOCK.shop],
      ['Amount', `${CHECKOUT_MOCK.amount} in USDC on Base`],
      ['To', 'The shop’s own address'],
      ['Gas', 'None for the buyer'],
    ] as readonly [string, string][],
    button: 'Sign to pay',
  },
  checking: 'CHECKING THE CHAIN',
  checks: ['The chain shows the transfer', 'To the shop’s own address', 'For the full amount'],
  paid: 'Paid',
  hook: { to: 'THE SHOP’S SERVER GETS', event: 'checkout.order.paid', ok: 'Signed' },
  confirmed: 'Booking confirmed',
  confirmedSay: 'The money is at the shop’s own address. Pantessa never held it.',
}
