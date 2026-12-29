// app/docs/checkout/stocks/samples.ts: the JSON examples of the tokenized-stocks guide and of install.md's stocks
// section. ONE adapter: the page and the install file read GUIDE_SAMPLES and nothing else, so where the examples come
// from is decided in this file alone.
//
// Every example is the output of the code that builds the real answer (describedOrder for an order read, paidEvent
// for the webhook, composeLegs and receivedOf for the shares, storeView's shape for the store read), from rows that
// are plainly not real: ids that say "sample", a transaction hash of zeros and ones, livemode false.
import { describedOrder } from '@/lib/checkout/buyer-view'
import { paidEvent, type OrderRow } from '@/lib/checkout/spec'
import { composeLegs, receivedOf, type DirectHolding } from '@/lib/checkout/stock-direct'

// ── STAND-IN: BEGIN ──────────────────────────────────────────────────────────────────────────────────────────────
// Until the server's own samples (lib/checkout/samples.ts) are on this branch, the rows below stand in for them.
// To swap: delete from "STAND-IN: BEGIN" to "STAND-IN: END", import the server's samples, and set the five values of
// GUIDE_SAMPLES_SOURCE from them. Nothing else in this file, the page or install-doc changes.
const SAMPLE_TX_USDC = `0x${'0'.repeat(63)}1`
const SAMPLE_TX_SHARES = `0x${'0'.repeat(63)}2`
const SAMPLE_PAYER = '0x0000000000000000000000000000000000000b0b'

const base: OrderRow = {
  id: 'co_sample_usdc',
  merchantId: 'cm_sample',
  payoutAddress: '0x0000000000000000000000000000000000000000',
  network: 'eip155:8453',
  asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
  amountAtomic: '430000000',
  displayCurrency: 'USD',
  displayAmount: '430.00',
  fxRate: null,
  reference: 'order-1042',
  metadata: { cart: 'c_88' },
  successUrl: 'https://shop.example/thanks',
  cancelUrl: 'https://shop.example/cart',
  status: 'paid',
  expiresAt: new Date('2026-12-29T12:15:00.000Z'),
  payer: SAMPLE_PAYER,
  payKey: null,
  validBefore: null,
  txHash: SAMPLE_TX_USDC,
  paidAt: new Date('2026-12-29T12:03:41.000Z'),
  settlingAt: null,
  checkedAt: null,
  note: null,
  webhookAttempts: 0,
  webhookLastAt: null,
  webhookDeliveredAt: null,
  isInternal: true,
  createdAt: new Date('2026-12-29T12:00:00.000Z'),
}

// Two holdings, priced and cut by the code that prices a real payment: all of the first, and of the second only what
// is still missing.
const PRICED_AT = Date.parse('2026-12-29T12:03:20.000Z')
const holding = (symbol: string, token: string, shares: string, priceUsd: number): DirectHolding => ({ symbol, token, decimals: 18, balance: BigInt(shares) * BigInt(10) ** BigInt(14), priceUsd, priceAsOf: PRICED_AT, feed: 'sample' })
const composed = composeLegs(430, [holding('AAPL', '0x00000000000000000000000000000000000a4a91', '10000', 250), holding('SPY', '0x00000000000000000000000000000000000059e7', '50000', 600)], () => BigInt(0))
const shareRow: OrderRow = {
  ...base,
  id: 'co_sample_shares',
  txHash: SAMPLE_TX_SHARES,
  received: composed.ok ? receivedOf({ legs: composed.legs }, SAMPLE_TX_SHARES).map((r) => ({ ...r, minedAt: '2026-12-29T12:03:38.000Z' })) : [],
}

const ORIGIN = 'https://www.pantessa.com'
const AT = Date.parse('2026-12-29T12:04:00.000Z')
const GUIDE_SAMPLES_SOURCE = {
  usdcOrder: describedOrder(base, ORIGIN, AT) as Record<string, unknown>,
  sharesOrder: describedOrder(shareRow, ORIGIN, AT) as Record<string, unknown>,
  usdcEvent: paidEvent(base) as Record<string, unknown>,
  sharesEvent: paidEvent(shareRow) as Record<string, unknown>,
  // The store read (GET /api/checkout/store): a store that has not opted in, on a server that offers stocks.
  store: { name: 'Sunset Deck', paused: false, livemode: true, stocks: { offered: true, shares: false } } as Record<string, unknown>,
}
/** True while the rows above stand in for the server's own samples. A check reads it. */
export const GUIDE_SAMPLES_STAND_IN: boolean = true
// ── STAND-IN: END ────────────────────────────────────────────────────────────────────────────────────────────────

const pretty = (v: unknown) => JSON.stringify(v, null, 2)
const data = (event: Record<string, unknown>) => (event.data ?? {}) as Record<string, unknown>

/** The examples as objects, for a check that wants their keys. */
export const GUIDE_SAMPLE_OBJECTS = GUIDE_SAMPLES_SOURCE

/** The examples as the page prints them. */
export const GUIDE_SAMPLES = {
  /** GET /api/checkout/store. */
  store: pretty(GUIDE_SAMPLES_SOURCE.store),
  /** The whole webhook event of an order paid in shares. */
  sharesEvent: pretty(GUIDE_SAMPLES_SOURCE.sharesEvent),
  /** The whole order, read with the key, of an order paid in shares. */
  sharesOrder: pretty(GUIDE_SAMPLES_SOURCE.sharesOrder),
  /** For the contrast: only `paidWith` and `received` of an order paid in USDC. */
  usdcPaid: pretty({ amountUsdc: data(GUIDE_SAMPLES_SOURCE.usdcEvent).amountUsdc, paidWith: data(GUIDE_SAMPLES_SOURCE.usdcEvent).paidWith, received: data(GUIDE_SAMPLES_SOURCE.usdcEvent).received }),
  /** The same three fields of the order paid in shares, side by side with the one above. */
  sharesPaid: pretty({ amountUsdc: data(GUIDE_SAMPLES_SOURCE.sharesEvent).amountUsdc, paidWith: data(GUIDE_SAMPLES_SOURCE.sharesEvent).paidWith, received: data(GUIDE_SAMPLES_SOURCE.sharesEvent).received }),
} as const
