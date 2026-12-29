// lib/checkout/samples.ts — fixed, plainly fake examples of what Checkout answers and sends (2026-12-29).
//
// For a docs page and for tests: a paid order and its `checkout.order.paid` event, once paid in USDC and once paid
// in shares (two holdings in one transaction), and a store read. Nothing here is typed out by hand as JSON. Each
// example is a made-up ROW handed to the same functions the real routes and the real webhook use:
//   · the order      ./buyer-view describedOrder   (GET /api/checkout/orders and GET /api/checkout/orders/:id)
//   · the event      ./spec paidEvent              (the webhook's body)
//   · the request    ./webhook buildDelivery       (the webhook's headers and signature)
//   · what arrived   ./stock-direct composeLegs and receivedOf   (the amounts priced, then the list written when
//                    the transaction was read), with `minedAt` added the way the server adds it
//   · the store      ./store-view storeView        (GET /api/checkout/store)
// So when a field is added to a real answer it is in these examples the same day, and they cannot drift.
//
// PLAINLY FAKE, so an example can never be mistaken for a payment: ids start `co_sample`, the store is
// "Sample Store", the transaction hashes and the wallet addresses are zeros with a digit at the end, the share
// tokens are made-up contracts, the share prices are round numbers that were never read from a market, and
// `livemode` is false everywhere. No order with these ids exists on any server.
//
// No database and no network is touched and no environment is read: every date and amount is a constant. Server
// side only (./webhook signs with Node's crypto): import it from a server component, a route or a script.
import { describedOrder } from './buyer-view'
import { atomicOfCents, paidEvent, usdcOn, type OrderRow } from './spec'
import { composeLegs, receivedOf, type DirectHolding } from './stock-direct'
import { storeView } from './store-view'
import { buildDelivery } from './webhook'

export const SAMPLE_STORE_NAME = 'Sample Store'
/** The site the examples' pay-page addresses are written under. */
export const SAMPLE_ORIGIN = 'https://www.pantessa.com'
export const SAMPLE_USDC_ORDER_ID = 'co_sample00000000000000usdc'
export const SAMPLE_SHARES_ORDER_ID = 'co_sample000000000000shares'
/** A webhook secret for the signed examples. It signs nothing real: no store has it. */
export const SAMPLE_WEBHOOK_SECRET = 'whsec_sample_not_a_real_secret'

const zeroish = (bytes: number, tail: string) => `0x${tail.padStart(bytes * 2, '0')}`
const SAMPLE_PAYER = zeroish(20, 'b1')
/** On the rows only. No builder prints where a store is paid, and the pins hold these examples to that. */
const SAMPLE_PAYOUT = zeroish(20, 'c1')
const SAMPLE_USDC_TX = zeroish(32, '1')
const SAMPLE_SHARES_TX = zeroish(32, '2')

const NETWORK = 'eip155:8453'
const MADE = new Date('2026-01-01T12:00:00.000Z')
const PAID = new Date('2026-01-01T12:03:00.000Z')
/** The price of both sample orders, in cents of USDC. */
const PRICE_CENTS = 430_00

type SampleRow = OrderRow & { description: string }

const baseRow = (id: string, reference: string): SampleRow => ({
  id,
  merchantId: 'cm_sample',
  payoutAddress: SAMPLE_PAYOUT,
  network: NETWORK,
  asset: (usdcOn(NETWORK)?.address ?? '').toLowerCase(),
  amountAtomic: atomicOfCents(PRICE_CENTS),
  displayCurrency: 'USD',
  displayAmount: '430.00',
  fxRate: null,
  reference,
  description: 'Sample order: two nights',
  metadata: { cart: 'sample-cart' },
  successUrl: 'https://shop.example/thanks',
  cancelUrl: 'https://shop.example/cart',
  status: 'paid',
  expiresAt: new Date(MADE.getTime() + 15 * 60_000),
  payer: SAMPLE_PAYER,
  payKey: null,
  validBefore: null,
  txHash: null,
  paidAt: PAID,
  settlingAt: null,
  checkedAt: null,
  note: null,
  webhookAttempts: 1,
  webhookLastAt: PAID,
  webhookDeliveredAt: PAID,
  // Not live: `livemode` is false on every example.
  isInternal: true,
  createdAt: MADE,
})

/** A made-up order row, paid in USDC on Base. */
export function sampleUsdcRow(): SampleRow {
  return { ...baseRow(SAMPLE_USDC_ORDER_ID, 'sample-usdc-1042'), txHash: SAMPLE_USDC_TX }
}

// Two made-up holdings. The prices are round numbers on purpose: nobody read them from a market.
const E18 = BigInt(10) ** BigInt(18)
const hundredths = (shares: number) => (BigInt(Math.round(shares * 100)) * E18) / BigInt(100)
const holding = (symbol: string, tail: string, shares: number, priceUsd: number): DirectHolding => ({
  symbol,
  token: zeroish(20, tail),
  decimals: 18,
  // The wallet holds a hair more than it gives: an amount keeps room for its own last digits (./stock-direct).
  balance: hundredths(shares) + BigInt(10) ** BigInt(10),
  priceUsd,
  priceAsOf: MADE.getTime() + 60_000,
  feed: 'sample',
})
const SAMPLE_HOLDINGS = [holding('AAPL', 'a1', 1.2, 250), holding('SPY', 'a2', 5, 650)] as const

/** A made-up order row, paid with shares as they are: two holdings sent together in one transaction. */
export function sampleSharesRow(): SampleRow {
  // The real pricing: the first holding gives all it can, the second only what is still missing.
  const priced = composeLegs(PRICE_CENTS / 100, SAMPLE_HOLDINGS, () => BigInt(0))
  if (!priced.ok) throw new Error('the sample holdings do not cover the sample order')
  // The real list of what arrived, with the time the transaction was mined added as the server adds it.
  const received = receivedOf({ legs: priced.legs }, SAMPLE_SHARES_TX).map((r) => ({ ...r, minedAt: PAID.toISOString() }))
  return { ...baseRow(SAMPLE_SHARES_ORDER_ID, 'sample-shares-1043'), txHash: SAMPLE_SHARES_TX, received }
}

/** The order as its store reads it (GET /api/checkout/orders/:id), paid in USDC. */
export const sampleUsdcOrder = (origin: string = SAMPLE_ORIGIN) => describedOrder(sampleUsdcRow(), origin, PAID.getTime())
/** The order as its store reads it, paid in shares: `paidWith` is `stock`, and `amountUsdc` is still the price. */
export const sampleSharesOrder = (origin: string = SAMPLE_ORIGIN) => describedOrder(sampleSharesRow(), origin, PAID.getTime())
/** The `checkout.order.paid` event of the USDC-paid order: the webhook's body, before it is signed. */
export const sampleUsdcPaidEvent = () => paidEvent(sampleUsdcRow())
/** The `checkout.order.paid` event of the share-paid order. */
export const sampleSharesPaidEvent = () => paidEvent(sampleSharesRow())

/**
 * The webhook request for an event, exactly as it is sent: the raw body and the headers, signed with `secret` at
 * `nowSec` (unix seconds). The defaults give the same bytes every time, for a docs page.
 */
export function sampleDelivery(event: { id: string; type: string } = sampleSharesPaidEvent(), secret: string = SAMPLE_WEBHOOK_SECRET, nowSec: number = Math.floor(PAID.getTime() / 1000)) {
  return buildDelivery(secret, event, nowSec)
}

/** The store read (GET /api/checkout/store) of a store that receives shares as they are, on a server that offers stocks. */
export const sampleStore = () => storeView({ name: SAMPLE_STORE_NAME, paused: false, acceptStocks: true }, { stocksOffered: true, livemode: false })

export const SAMPLE_USDC_ORDER = sampleUsdcOrder()
export const SAMPLE_SHARES_ORDER = sampleSharesOrder()
export const SAMPLE_USDC_PAID_EVENT = sampleUsdcPaidEvent()
export const SAMPLE_SHARES_PAID_EVENT = sampleSharesPaidEvent()
export const SAMPLE_STORE = sampleStore()
