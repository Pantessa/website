// The shapes the merchant's Checkout dashboard reads (GET /api/checkout/merchant and /api/checkout/links), and the two
// class strings its forms share. One file so the page and its panels agree. A panel that needs a new field adds it
// here as OPTIONAL, so the other panels keep compiling.

export interface Merchant {
  id: string
  name: string
  payoutAddress: string
  webhookUrl: string | null
  quoteUrl?: string | null
  paused: boolean
  acceptStocks?: boolean
  /** When the store was made (ISO). */
  createdAt?: string
}
export interface PayLink {
  id: string
  url: string
  title: string
  amount: string | null
  currency: string | null
  priced: 'fixed' | 'quote'
  once: boolean
  active: boolean
  createdAt: string
  livemode: boolean
  /** Where the buyer goes after paying. */
  successUrl?: string
  /** The buyer ends on Pantessa's own thank-you page (no return page was given). */
  thanksPage?: boolean
  /** Orders paid through this link, when the server could count them. */
  paidCount?: number
}
export interface Order {
  id: string
  url: string
  status: string
  /** The buyer is converting other holdings into USDC to pay this (step 3). */
  funding?: boolean
  amountUsdc: string
  displayAmount: string
  displayCurrency: string
  reference: string | null
  payer: string | null
  txHash: string | null
  /** What arrived: USDC on Base, or shares on Robinhood Chain. */
  received?: { symbol: string; amount: string; chain: string }[] | null
  createdAt: string
  livemode: boolean
  /** CAIP-2 network of the order, e.g. eip155:8453 (lane signals: the explorer link). */
  network?: string
  /** When it was paid (lane signals). */
  paidAt?: string | null
  /** When an unpaid order stops taking payment (lane signals). */
  expiresAt?: string
}
export interface CheckoutState {
  /** Stocks are offered on this server at all. */
  stocksOffered?: boolean
  on: boolean
  reason: string | null
  chain: string | null
  test: boolean
  mayCreate: boolean
  suggestedPayout?: string | null
  merchant: Merchant | null
  orders: Order[]
  /** The account's one secret key, as the keys page lists it (never the secret). Null: none made yet. */
  key?: { prefix: string; createdAt: string; lastUsedAt: string | null } | null
  /** What the store has so far, counted on the server. Absent with no store. */
  counts?: { links: number; openLinks: number; orders: number; paidOrders: number }
  /** The last `checkout.test` event sent to the webhook address, once the server reads it. Null: none sent yet. */
  testEvent?: { at: string; ok: boolean } | null
}

export const field = 'w-full bg-transparent border border-[color:var(--line)] px-3 py-2 text-sm mono'
export const label = 'mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] block mb-1 mt-4'
export const heading = 'mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] mb-2 mt-10'
