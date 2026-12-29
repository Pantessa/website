// app/docs/checkout/stocks/samples.ts: the JSON examples of the tokenized-stocks guide and of install.md's stocks
// section. ONE adapter: the page and the install file read GUIDE_SAMPLES and nothing else.
//
// Every example is the server's own (lib/checkout/samples.ts): a made-up row handed to the functions that build the
// real answers, so an example cannot drift from what a store receives. They are plainly not real: ids that start
// co_sample, transaction hashes and addresses of zeros with a digit at the end, made-up token contracts, round
// prices nobody read from a market, and livemode false. Server side only (that file signs with Node's crypto).
import { SAMPLE_SHARES_ORDER, SAMPLE_SHARES_PAID_EVENT, SAMPLE_STORE, SAMPLE_USDC_ORDER, SAMPLE_USDC_PAID_EVENT } from '@/lib/checkout/samples'

const pretty = (v: unknown) => JSON.stringify(v, null, 2)
/** The three fields that tell the two ways apart, cut from an event's data. */
const paidFields = (event: { data: { amountUsdc: unknown; paidWith: unknown; received: unknown } }) => ({ amountUsdc: event.data.amountUsdc, paidWith: event.data.paidWith, received: event.data.received })

/** The examples as objects, for a check that wants their keys. */
export const GUIDE_SAMPLE_OBJECTS = { store: SAMPLE_STORE, usdcOrder: SAMPLE_USDC_ORDER, sharesOrder: SAMPLE_SHARES_ORDER, usdcEvent: SAMPLE_USDC_PAID_EVENT, sharesEvent: SAMPLE_SHARES_PAID_EVENT }

/** The examples as the page prints them. */
export const GUIDE_SAMPLES = {
  /** GET /api/checkout/store, of a store that receives shares as they are. */
  store: pretty(SAMPLE_STORE),
  /** The whole webhook event of an order paid in shares. */
  sharesEvent: pretty(SAMPLE_SHARES_PAID_EVENT),
  /** The whole order, read with the key, of an order paid in shares. */
  sharesOrder: pretty(SAMPLE_SHARES_ORDER),
  /** For the contrast: only the three fields of an order paid in USDC. */
  usdcPaid: pretty(paidFields(SAMPLE_USDC_PAID_EVENT)),
} as const
