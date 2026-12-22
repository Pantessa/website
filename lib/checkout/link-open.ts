// lib/checkout/link-open.ts — what a pay link's PAGE, its preview and its open route say (2026-12-21).
//
// The rules of a link are in ./link-spec and its reading and opening in ./links. This file adds only what a person
// opening `/pay/l/<id>` is TOLD: which ways to pay are true on this server for this store, why a link cannot be paid
// and what to do next, and the words of the preview a chat app draws. Nothing here reaches an amount, a payee or a
// check: it reads the stored link and store and writes sentences. No I/O.
import { MAX_ORDER_CENTS, MIN_ORDER_CENTS, centsOf, stockSourcesOn } from './spec'
import type { LinkState, PayLinkRow } from './link-spec'

type Env = Record<string, string | undefined>

/** Why a link that exists cannot be paid now. `low` and `high`: its own amount is outside what an order may be. */
export type LinkStop = 'closed' | 'paused' | 'low' | 'high'

export interface LinkFacts {
  /** The server lists stocks as a way to pay (CHECKOUT_STOCK_SOURCES=1, ./spec stockSourcesOn). */
  stocks: boolean
  /** Stocks are listed AND this store chose to take shares as they are (./stock-direct-server directOn, the same rule). */
  shares: boolean
  stop: LinkStop | null
  /** The smallest and largest order, as dollars a person reads: "$1", "$50,000". */
  min: string
  max: string
}

const dollars = (cents: number) => `$${(cents / 100).toLocaleString('en-US')}`

/**
 * A fixed amount that can never be an order. Dollars are compared as createOrder compares them (a dollar is a USDC).
 * A euro amount is only called out of range when it is so at every rate createOrder would accept (./spec
 * usdcCentsFor takes a rate between 0.5 and 2), so this never refuses a link the order route would take.
 */
export function amountStop(amount: string | null, currency: string | null): 'low' | 'high' | null {
  if (!amount) return null
  const cents = centsOf(amount)
  if (cents === null) return null
  const [least, most] = currency === 'EUR' ? [cents / 2, cents * 2] : [cents, cents]
  if (most < MIN_ORDER_CENTS) return 'low'
  if (least > MAX_ORDER_CENTS) return 'high'
  return null
}

export function linkFacts(link: Pick<PayLinkRow, 'active' | 'amount' | 'currency'>, store: { paused: boolean; acceptStocks?: boolean | null }, env: Env = process.env): LinkFacts {
  const stocks = stockSourcesOn(env)
  return {
    stocks,
    shares: stocks && store.acceptStocks === true,
    stop: !link.active ? 'closed' : store.paused ? 'paused' : amountStop(link.amount, link.currency),
    min: dollars(MIN_ORDER_CENTS),
    max: dollars(MAX_ORDER_CENTS),
  }
}

// ── The press that did not open a payment ───────────────────────────────

export type OpenReason = 'missing' | 'closed' | 'paused' | 'busy' | 'refused' | 'unreachable' | 'range' | 'rate' | 'off' | 'later'

/** What openLink answers when it makes no order (./links Opened, its `ok: false` side). */
export interface NotOpened {
  http: number
  error: string
  state?: LinkState
  says?: string | null
  log?: string
}

/**
 * The answer a visitor's page is given for a press that opened nothing: one sentence that says what happened and that
 * nothing was charged, a reason the page can act on, and the next step. The words of ./links are kept where they
 * already say it; the ones written for a store's developer (an order's range, the euro rate, a server switch) are
 * said again for a buyer. The HTTP status is openLink's own. `next` is empty when the sentence already says it.
 */
export function openRefusal(o: NotOpened, store: string): { error: string; reason: OpenReason; next: string } {
  const log = o.log ?? ''
  const min = dollars(MIN_ORDER_CENTS)
  const max = dollars(MAX_ORDER_CENTS)
  if (o.http === 404) return { reason: 'missing', error: o.error, next: 'Ask whoever sent this link for a new one.' }
  if (o.http === 410) return { reason: 'closed', error: o.error, next: `Ask ${store} for a new link.` }
  if (o.http === 403 || /merchant is paused/i.test(log)) return { reason: 'paused', error: `${store} is not taking payments just now. Nothing was charged.`, next: `Try this link again later, or ask ${store}.` }
  if (o.http === 429) return { reason: 'busy', error: o.error, next: 'Wait a few minutes and press again.' }
  if (o.http === 409) return { reason: 'refused', error: o.error, next: `Ask ${store} what to do next.` }
  if (/^An order is between/.test(log)) return { reason: 'range', error: `The price ${store} set is outside what can be paid here: a payment is between ${min} and ${max}. No order was made and nothing was charged.`, next: `Ask ${store} for a new link.` }
  if (/euro rate/i.test(log) || /euro rate/i.test(o.error)) return { reason: 'rate', error: 'The euro rate could not be read just now, so no order was made. Nothing was charged.', next: 'Press again in a minute.' }
  if (/^(unreachable|unsigned|malformed):/.test(log)) return { reason: 'unreachable', error: o.error, next: `If it keeps happening, tell ${store}.` }
  if (o.http === 503 && !/could not be opened just now/.test(o.error)) return { reason: 'off', error: `Payments are switched off here just now. Nothing was charged.`, next: `Try again later, or ask ${store} for another way to pay.` }
  return { reason: 'later', error: o.error, next: '' }
}

// ── The preview a chat app draws ────────────────────────────────────────

export const moneyOf = (amount: string, currency: string | null): string => `${currency === 'EUR' ? '€' : '$'}${amount}`

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`)

/**
 * The title and the one line under it when a link is pasted into a chat or an email. It carries what the link's own
 * page shows a stranger and nothing more: the store's name, what the payment is for, a fixed amount. Never the
 * link's details, the return addresses or anything about a payer.
 */
export function linkPreview(link: { title: string; amount: string | null; currency: string | null }, store: string, state: LinkState, stop: LinkStop | null): { title: string; description: string; tag: string } {
  const what = cut(link.title, 90)
  const money = link.amount ? moneyOf(link.amount, link.currency) : null
  if (state === 'paid') return { tag: 'Paid', title: `Paid: ${what} · ${store}`, description: `This payment to ${store} was made. There is nothing more to pay on this link.` }
  if (state === 'closed' || stop === 'closed' || stop === 'paused') return { tag: 'Closed', title: `${store}: this pay link is closed`, description: `${store} is not taking this payment now. Ask them for a new link.` }
  return {
    tag: 'Payment request',
    title: money ? `Pay ${store} ${money} · ${what}` : `Pay ${store} · ${what}`,
    description: `${store} asks you to pay${money ? ` ${money}` : ''} for: ${what}. The money goes straight to ${store}'s own wallet. Pantessa never holds it.`,
  }
}
