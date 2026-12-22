// The words of three seats of the Checkout front: who it is for (FrontFits), the money (FrontTrust) and the
// hand-over to the market (FrontBridge). The sentences about the money are app/checkout/copy.ts's CHECKOUT_STORY,
// the ones /checkout tells too.
//
// Honesty rules kept here:
//   · every `stocks` sentence is drawn only while lib/checkout/spec stockSourcesOn() is true, and each seat reads
//     complete without them;
//   · no price, count or figure of any kind;
//   · the three cases are kinds of people, not customers: no business is named and none is implied.

import { CHECKOUT_STORY } from '@/app/checkout/copy'

// ── Who it is for ───────────────────────────────────────────────────────

export const REST_FITS = {
  label: 'WHO IT IS FOR',
  h2: 'For anyone paid by people who hold crypto.',
  h2Stocks: 'For anyone paid by people who hold crypto or stocks.',
  cards: [
    { tag: 'YOU SEND INVOICES', title: 'Put a pay link on the invoice', body: 'One link for one job, with the amount fixed in dollars or euros. It is done once it is paid.' },
    { tag: 'YOU RENT OUT A PLACE', title: 'Take a deposit or a whole stay', body: 'Send your guest a link for the dates you agreed. Or add a pay button to your own booking site.' },
    { tag: 'YOU SELL FROM A SITE', title: 'Add one more way to pay', body: 'A pay button beside the checkout you already have. Your prices and your site stay as they are.' },
  ] as readonly { tag: string; title: string; body: string }[],
}

// ── The money ───────────────────────────────────────────────────────────

export const REST_TRUST = {
  label: 'THE MONEY',
  h2: 'It lands in your own wallet.',
  /** Three rows, each a bold line and its sentence. */
  rows: [CHECKOUT_STORY.receive, CHECKOUT_STORY.holds, CHECKOUT_STORY.paid] as readonly (readonly [string, string])[],
  /** A fourth row, drawn only while stocks are on. */
  rowStocks: CHECKOUT_STORY.shares as readonly [string, string],
  go: CHECKOUT_STORY.go,
  goNote: CHECKOUT_STORY.goNote,
  /** The developer's doors: the steps, and every field and limit. */
  dev: { href: '/checkout', label: 'Adding it to a site? The developer guide' },
  docs: { href: '/docs/checkout', label: 'The API reference' },
}

// ── The hand-over to the market ─────────────────────────────────────────

export const REST_BRIDGE = {
  label: 'THE MARKET',
  h2: 'The same engine runs a live market.',
  body: 'What converts a buyer’s holdings at the pay page is what runs the market right below.',
  bodyStocks: 'What converts a buyer’s holdings at the pay page, stocks included, is what runs the market right below.',
  more: 'Every price there is a button, and looking needs no account.',
  down: 'See the market',
  chartDoor: 'Open a chart',
  /** The chart the quiet door opens: a stock while this server lists stocks as a way to pay, a coin otherwise, so the
   *  front names no stock while the switch is off. */
  chartSymbol: 'AAPL',
  chartSymbolPlain: 'ETH',
}
