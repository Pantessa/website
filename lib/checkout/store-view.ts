// lib/checkout/store-view.ts — what a store's own secret key may read about the store (2026-12-29).
//
// GET /api/checkout/store answers with this and nothing else, so a site can label its own pay button truthfully:
//   · name      the store's name, as the buyer reads it on the pay page.
//   · paused    the store is not taking payments just now: an order cannot be made or paid until it is resumed.
//   · livemode  what `livemode` will be on an order this same call would make (see livemodeFor).
//   · stocks.offered   this server lets a buyer pay from tokenized stocks at all: the buyer sells just enough for USDC
//                      in their own wallet, and the store is paid USDC as usual. The server's switch, not the store's.
//   · stocks.shares    this store receives shares as they are: the store opted in AND the server offers stocks.
//
// NEVER here: the payout address, a key, the webhook secret or URL, the owner's wallet, an email address, an
// internal id. storeView copies three named fields from the row it is handed and builds everything else from two
// booleans, so a new column on the store's row cannot reach the answer.
//
// Pure and client-safe: no Node imports, no database, no environment.
import { orderIsInternal } from './spec'

export interface StoreView {
  name: string
  paused: boolean
  livemode: boolean
  stocks: { offered: boolean; shares: boolean }
}

/** The keys of the answer, in order. The pins hold the route to exactly these. */
export const STORE_VIEW_KEYS = ['name', 'paused', 'livemode', 'stocks'] as const
export const STORE_STOCKS_KEYS = ['offered', 'shares'] as const

/**
 * `livemode` as an order would carry it. An order is live unless it is one of three things (./spec orderIsInternal):
 * made through the payment double, made on a test network, or made by a call that marked itself as a test run. This
 * asks the same function the same question, so the store read and an order made by the same call agree. One case
 * differs: an order whose body marks itself a test run. A read has no body, so it cannot know that.
 */
export function livemodeFor(choice: { kind: 'fake' | 'cdp' | 'public'; network: string }, internalRun: boolean): boolean {
  return !orderIsInternal({ internalRun, fake: choice.kind === 'fake', network: choice.network })
}

export function storeView(store: { name: string; paused?: boolean; acceptStocks?: boolean }, server: { stocksOffered: boolean; livemode: boolean }): StoreView {
  const offered = server.stocksOffered === true
  return {
    name: store.name,
    paused: store.paused === true,
    livemode: server.livemode === true,
    stocks: { offered, shares: offered && store.acceptStocks === true },
  }
}
