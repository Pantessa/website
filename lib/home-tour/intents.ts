// THE TOUR · INTENT ACTIONS (2026-12-17, Nate: "a new tab top, that says
// Intent Actions, and put the scanner in that tab and the charts can be next
// tab"). The first side a stranger meets: what happens between a sentence
// and a signature. Rules: lib/home-tour/types.ts.
//
// The three sentences are the ones the panel's own picker composes at the
// ticket's default size (components/home/tour/sides/Intents.tsx over
// ./a/mini-market and lib/order-ticket): a stock buy, a coin buy and a
// leveraged perp long. The panel draws the picker, not these chips; they stay
// here so the served sentence audit covers them (pinned against the composer
// in scripts/landing-sides-a-pins.ts).
import type { TourSideMeta } from './types'

export const meta: TourSideMeta = {
  id: 'intents',
  label: 'Intent Actions',
  claim: 'You have an intent. We do the rest.',
  line: 'Pantessa finds the money and the route.',
  body: 'An intent is one plain sentence. Before anything is built, Pantessa reads your chains for money that can pay, plans the route and writes the guarded transaction. Your own wallet signs it.',
  facts: ['Money on another chain is bridged for you, gas included', 'If no chain can pay, it says what is missing first', 'Nothing moves until your own wallet signs'],
  doors: [
    { label: 'Scan your own wallet', href: '/t/ETH', kind: 'primary' },
    { label: 'How a transaction is built', href: '/docs/trust', kind: 'quiet' },
  ],
  asks: [
    { ask: 'Buy $25 of AAPL', label: 'Buy $25 of AAPL', via: 'Robinhood Chain' },
    { ask: 'Buy $25 of ETH', label: 'Buy $25 of ETH', via: 'Spot' },
    { ask: '2x Long $25 of HYPE on Hyperliquid', label: 'Long HYPE 2x', via: 'Hyperliquid' },
  ],
}
