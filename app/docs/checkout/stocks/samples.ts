// app/docs/checkout/stocks/samples.ts: the JSON examples of the tokenized-stocks guide and of install.md's stocks
// section. ONE adapter: the page and the install file read GUIDE_SAMPLES and nothing else, so where the examples come
// from is decided in this file alone.
//
// Every example is the output of the code that builds the real answer (describedOrder for an order read, paidEvent
// for the webhook, composeLegs and receivedOf for the shares), from rows that are plainly not real: ids that start
// co_sample, transaction hashes and addresses of zeros with a digit at the end, made-up token contracts, round
// prices nobody read from a market, and livemode false. Server side only.

// ── STAND-IN: BEGIN ──────────────────────────────────────────────────────────────────────────────────────────────
// The server's own samples are lib/checkout/samples.ts. Until that file is on this branch, the rows below stand in
// for it: the same made-up rows, handed to the same builders, so the page reads the same before and after.
// TO SWAP: delete everything from "STAND-IN: BEGIN" to "STAND-IN: END" and put these two lines in its place:
//
//   import { SAMPLE_SHARES_ORDER, SAMPLE_SHARES_PAID_EVENT, SAMPLE_STORE, SAMPLE_USDC_ORDER, SAMPLE_USDC_PAID_EVENT } from '@/lib/checkout/samples'
//   export const GUIDE_SAMPLES_STAND_IN: boolean = false
//
// Nothing below the block, and nothing in the page or in install-doc, changes.
import { describedOrder } from '@/lib/checkout/buyer-view'
import { atomicOfCents, paidEvent, usdcOn, type OrderRow } from '@/lib/checkout/spec'
import { composeLegs, receivedOf, type DirectHolding } from '@/lib/checkout/stock-direct'

const zeroish = (bytes: number, tail: string) => `0x${tail.padStart(bytes * 2, '0')}`
const NETWORK = 'eip155:8453'
const MADE = new Date('2026-01-01T12:00:00.000Z')
const PAID = new Date('2026-01-01T12:03:00.000Z')
const SHARES_TX = zeroish(32, '2')

const baseRow = (id: string, reference: string): OrderRow & { description: string } => ({
  id,
  merchantId: 'cm_sample',
  payoutAddress: zeroish(20, 'c1'),
  network: NETWORK,
  asset: (usdcOn(NETWORK)?.address ?? '').toLowerCase(),
  amountAtomic: atomicOfCents(430_00),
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
  payer: zeroish(20, 'b1'),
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
  isInternal: true,
  createdAt: MADE,
})
const E18 = BigInt(10) ** BigInt(18)
const holding = (symbol: string, tail: string, shares: number, priceUsd: number): DirectHolding => ({ symbol, token: zeroish(20, tail), decimals: 18, balance: (BigInt(Math.round(shares * 100)) * E18) / BigInt(100) + BigInt(10) ** BigInt(10), priceUsd, priceAsOf: MADE.getTime() + 60_000, feed: 'sample' })
const priced = composeLegs(430, [holding('AAPL', 'a1', 1.2, 250), holding('SPY', 'a2', 5, 650)], () => BigInt(0))
const usdcRow = { ...baseRow('co_sample00000000000000usdc', 'sample-usdc-1042'), txHash: zeroish(32, '1') }
const sharesRow = { ...baseRow('co_sample000000000000shares', 'sample-shares-1043'), txHash: SHARES_TX, received: priced.ok ? receivedOf({ legs: priced.legs }, SHARES_TX).map((r) => ({ ...r, minedAt: PAID.toISOString() })) : [] }

const SAMPLE_USDC_ORDER = describedOrder(usdcRow, 'https://www.pantessa.com', PAID.getTime())
const SAMPLE_SHARES_ORDER = describedOrder(sharesRow, 'https://www.pantessa.com', PAID.getTime())
const SAMPLE_USDC_PAID_EVENT = paidEvent(usdcRow)
const SAMPLE_SHARES_PAID_EVENT = paidEvent(sharesRow)
// GET /api/checkout/store of a store that receives shares as they are, on a server that offers stocks.
const SAMPLE_STORE = { name: 'Sample Store', paused: false, livemode: false, stocks: { offered: true, shares: true } }
/** True while the rows above stand in for the server's own samples. A check reads it. */
export const GUIDE_SAMPLES_STAND_IN: boolean = true
// ── STAND-IN: END ────────────────────────────────────────────────────────────────────────────────────────────────

const pretty = (v: unknown) => JSON.stringify(v, null, 2)
/** The three fields that tell the two ways apart, cut from an event's data. */
const paidFields = (event: { data: { amountUsdc: unknown; paidWith: unknown; received: unknown } }) => ({ amountUsdc: event.data.amountUsdc, paidWith: event.data.paidWith, received: event.data.received })

/** The examples as objects, for a check that wants their keys. */
export const GUIDE_SAMPLE_OBJECTS = { store: SAMPLE_STORE, usdcOrder: SAMPLE_USDC_ORDER, sharesOrder: SAMPLE_SHARES_ORDER, usdcEvent: SAMPLE_USDC_PAID_EVENT, sharesEvent: SAMPLE_SHARES_PAID_EVENT }

/** The examples as the page prints them. */
export const GUIDE_SAMPLES = {
  /** GET /api/checkout/store. */
  store: pretty(SAMPLE_STORE),
  /** The whole webhook event of an order paid in shares. */
  sharesEvent: pretty(SAMPLE_SHARES_PAID_EVENT),
  /** The whole order, read with the key, of an order paid in shares. */
  sharesOrder: pretty(SAMPLE_SHARES_ORDER),
  /** For the contrast: only the three fields of an order paid in USDC. */
  usdcPaid: pretty(paidFields(SAMPLE_USDC_PAID_EVENT)),
} as const
