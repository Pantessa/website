// The words of three seats of the Checkout front: where it fits (FrontFits), the hard part (FrontTrust) and the
// hand-over to the market (FrontBridge). Vetted sentences are imported from app/checkout/copy.ts; a sentence written
// here instead is one whose /checkout wording no longer holds on every server (shares may now be received as they
// are, lib/checkout/stock-direct) or would say more than the home should.
//
// Honesty rules kept here:
//   · every `stocks` sentence is drawn only while lib/checkout/spec stockSourcesOn() is true, and each seat reads
//     complete without them;
//   · no price, fee, count or figure of any kind;
//   · Shopify and Airbnb are named in plain text with their limits: no Shopify app, and the host's OWN site.

import { CHECKOUT_EXAMPLE, CHECKOUT_FITS, CHECKOUT_RULES } from '@/app/checkout/copy'

// ── Where it fits ───────────────────────────────────────────────────────

const fit = (tag: string) => {
  const f = CHECKOUT_FITS.find((x) => x.tag === tag)
  if (!f) throw new Error(`copy-rest: no CHECKOUT_FITS entry tagged ${tag}`)
  return f
}

export const REST_FITS = {
  label: 'WHERE IT FITS',
  h2: 'It fits where you already sell.',
  lede: 'Checkout sits beside the checkout you have and takes the payment on your own site. It does not plug into anyone else’s marketplace.',
  cards: [
    fit('HOLIDAY RENTALS'),
    fit('STORES'),
    fit('NO CODE'),
    // /checkout titles this one "Apps, subscriptions and agents". Checkout has no recurring billing, so the home
    // names what a single order can do.
    { ...fit('ANY SERVER'), title: 'Apps, services and agents' },
  ] as readonly { tag: string; title: string; body: string }[],
  example: {
    label: CHECKOUT_EXAMPLE.label,
    // The vetted h2Stocks claims the live site takes stocks; the home says nothing about a real site's switches.
    title: 'A holiday apartment’s own booking site.',
    body: CHECKOUT_EXAMPLE.lede,
    fine: CHECKOUT_EXAMPLE.fine,
    site: CHECKOUT_EXAMPLE.site,
    href: CHECKOUT_EXAMPLE.href,
    door: `Open ${CHECKOUT_EXAMPLE.site}`,
  },
}

// ── The hard part ───────────────────────────────────────────────────────

const rule = (lead: string): readonly [string, string] => {
  const r = CHECKOUT_RULES.find(([l]) => l === lead)
  if (!r) throw new Error(`copy-rest: no CHECKOUT_RULES entry "${lead}"`)
  return r
}

export const REST_TRUST = {
  label: 'THE HARD PART',
  h2: 'The hard part is ours.',
  lede: 'You make an order and read one webhook. Reading the buyer’s wallet, converting what it holds and checking the chain happen on Pantessa’s side.',
  takesLabel: 'WHAT PANTESSA TAKES ON',
  takes: [
    ['It reads the buyer’s wallet.', 'The pay page lists every way that wallet can pay: whether a holding covers the order alone or in part, how many signatures it takes and about how long.'],
    ['It converts just enough, in the buyer’s own wallet.', 'ETH, USDC or USDT on Base, Arbitrum, Optimism or Ethereum becomes just enough USDC on Base before the one payment. If a conversion stops halfway, the buyer still holds their money and the order is unpaid.'],
    ['It checks the chain before it says paid.', 'An order is marked paid only when the chain shows the transfer to your address, for the full amount. Then the signed webhook goes out.'],
  ] as readonly [string, string][],
  /** Drawn only while stocks are on: its own band under the two columns. */
  stocksLabel: 'WHEN A BUYER PAYS WITH STOCKS',
  takesStocks: [
    ['It can sell a tokenized stock to cover the order.', 'A buyer can sell some of a stock token on Robinhood Chain, such as AAPL or TSLA. The page says first that this is a sale and that a sale can be a taxable event.'],
    ['Or it sends the shares as they are.', 'A shop that opts in can receive the shares themselves at its payout address on Robinhood Chain. The order is paid only when the chain shows exactly the quoted shares arrived.'],
  ] as readonly [string, string][],
  rulesLabel: 'WHAT THE DESIGN RULES OUT',
  rules: [
    // The vetted body says "the buyer’s one signature": a payment in shares can take more than one.
    ['Pantessa never holds the money.', 'The buyer’s own wallet pays your address. Nothing passes through a Pantessa account on the way.'],
    rule('A leaked key cannot redirect a payment.'),
    // The vetted rule "Paid means the chain says so." is the third row of `takes` above, said once.
    // The vetted body ("a payment takes the order before it settles") describes the USDC path only.
    ['An order is paid once.', 'An order is marked paid one time, and one transaction can pay only one order.'],
  ] as readonly (readonly [string, string])[],
  docs: { href: '/docs/checkout', label: 'Read the reference' },
  agents: { href: '/docs/for-agents', label: 'What an AI agent can check' },
}

// ── The hand-over to the market ─────────────────────────────────────────

export const REST_BRIDGE = {
  label: 'THE MARKET',
  h2: 'The same engine runs a live market.',
  body: 'The wallet door, the builders and the checks that convert a buyer’s holdings are the ones behind the market right below.',
  bodyStocks: 'The wallet door, the builders and the checks that convert a buyer’s holdings, stocks included, are the ones behind the market right below.',
  more: 'Every price there is a button, and looking needs no account.',
  down: 'See the market',
  chartDoor: 'Open a chart',
  /** The chart the quiet door opens: a stock while this server lists stocks as a way to pay, a coin otherwise, so the
   *  front names no stock while the switch is off. */
  chartSymbol: 'AAPL',
  chartSymbolPlain: 'ETH',
}
