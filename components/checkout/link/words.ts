// The words of a pay link's page (components/checkout/OpenPayLink), in one place (2026-12-21).
//
// Two things read this file: the page itself, and the home's drawing of it (components/home/front/LinkTry). So the
// drawing cannot drift from the page: it has no sentences of its own. `{store}` is the store's name, filled by the
// reader. Plain strings and pure functions only: this file is safe in a client component and in a pin.

export const fill = (s: string, store: string) => s.replace(/\{store\}/g, () => store)

export const LINK_PAGE = {
  /** Over the store's name: who is asking. */
  from: 'Payment request from',
  /** Under the amount: where the money goes. */
  goes: "Goes straight to {store}'s own wallet. Pantessa never holds it.",
  /** A link with no amount of its own. */
  quote: '{store} confirms the price when you continue.',
  /** A euro amount is charged in USDC. */
  euro: "Charged in USDC at the European Central Bank's rate for the day, shown on the next screen.",
  go: 'Continue to payment',
  goQuote: 'Get the price and continue',
  goAgain: 'Try again',
  opening: 'Opening the payment...',
  asking: 'Asking {store} for the price...',
  fine: 'Nothing is charged by continuing. On the next screen you pick a way to pay and approve it yourself, in your own wallet.',
  slow: 'Still working. One moment.',
  slowQuote: 'Still asking {store} for the price. This can take a few seconds.',
  timedOut: 'This is taking too long, so it was stopped. Nothing was charged. Press again.',
  offline: 'The payment could not be opened. Check your connection and try again. Nothing was charged.',
  failed: 'The payment could not be opened just now. Nothing was charged. Try again in a minute.',
  waysHead: 'Ways to pay',
  waysTail: 'You pick on the next screen, once it has read your wallet.',
  once: 'This link takes one payment.',
  care: 'Only pay a store you know. The money goes to them directly, and Pantessa cannot return it.',
  foot: 'Payments by Pantessa Checkout.',
  how: 'How it works',
} as const

export interface WayLine {
  key: 'usdc' | 'crypto' | 'stocks'
  name: string
  how: string
}

/**
 * The ways to pay a link's order, as the page may truthfully name them before any wallet is read. USDC on Base and
 * other crypto always. Stocks only when the server lists them (`stocks`), and "sent as they are" only when this store
 * chose to take shares (`shares`); otherwise a share is sold for USDC in the buyer's own wallet first.
 */
export function waysFor(store: string, stocks: boolean, shares: boolean): WayLine[] {
  const ways: WayLine[] = [
    { key: 'usdc', name: 'USDC on Base', how: 'One signature, no gas.' },
    { key: 'crypto', name: 'Other crypto you hold', how: 'Converted to USDC in your own wallet first.' },
  ]
  if (stocks) ways.push({ key: 'stocks', name: 'Stocks you hold on Robinhood Chain', how: shares ? `Sent as they are: ${store} takes shares.` : 'Sold for USDC in your own wallet first.' })
  return ways
}

/** One line for a place too small for the list (the preview on the home page). */
export const waysLine = (stocks: boolean): string => (stocks ? 'Pay with USDC on Base, other crypto, or stocks you hold.' : 'Pay with USDC on Base, or other crypto you hold.')

/** Why a link cannot be paid, and what to do next. `min` and `max` are the server's own limits, as dollars. */
export function stopWords(stop: 'closed' | 'paused' | 'low' | 'high', store: string, money: string | null, min: string, max: string): { says: string; next: string } {
  if (stop === 'closed') return { says: `${store} closed this link, so it cannot be paid. Nothing was charged.`, next: `Ask ${store} for a new one.` }
  if (stop === 'paused') return { says: `${store} is not taking payments just now. Nothing was charged.`, next: `Try this link again later, or ask ${store}.` }
  if (stop === 'low') return { says: `This link asks for ${money ?? 'an amount'}, and the smallest payment that can be made here is ${min}. It cannot be paid. Nothing was charged.`, next: `Ask ${store} for a new link.` }
  return { says: `This link asks for ${money ?? 'an amount'}, and the largest payment that can be made here is ${max}. It cannot be paid. Nothing was charged.`, next: `Ask ${store} for a new link.` }
}

export const PAID_WORDS = {
  says: 'This was paid. There is nothing more to pay on this link.',
  see: 'See the payment',
  next: 'Not your payment? This link took its one payment. Ask {store} for a new one.',
} as const

export const UNKNOWN_WORDS = {
  label: 'Pantessa Checkout',
  head: 'There is no pay link at this address',
  says: 'The link may be mistyped or cut short. Nothing was charged.',
  next: 'Check that the whole address was copied, or ask whoever sent it for a new one.',
} as const
