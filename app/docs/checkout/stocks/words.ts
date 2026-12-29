// app/docs/checkout/stocks/words.ts: the words about the tokenized-stocks guide that more than one file says, so the
// guide, /docs/checkout, /checkout and /checkout/install.md cannot name it differently. Pure strings.

/** The guide's address and names. */
export const STOCKS_GUIDE = {
  slug: 'checkout/stocks',
  path: '/docs/checkout/stocks',
  /** The breadcrumb's last part. */
  crumb: 'TOKENIZED STOCKS',
  title: 'Take payments from tokenized stocks',
  h1: 'Take payments from tokenized stocks',
  /** At most 60 characters. */
  seoTitle: 'Take payments from tokenized stocks: Pantessa Checkout',
  /** At most 160 characters. */
  description: 'A buyer pays your store from tokenized stocks: sold for USDC in their own wallet, or sent to you as shares. What arrives, the code and the payloads.',
  /** What a link to the guide says. */
  link: 'Take payments from tokenized stocks',
} as const

/** The guide while the server's switch is off: one screen, no code. */
export const STOCKS_GUIDE_OFF = {
  seoTitle: 'Tokenized stocks in Pantessa Checkout: switched off here',
  description: 'Paying with tokenized stocks is built and switched off on this server. A buyer pays with USDC, or with ETH and dollar tokens they hold.',
  lead: 'Paying with tokenized stocks is built and switched off on this server.',
  now: 'Today a buyer here pays with USDC on Base, or with ETH, USDC or USDT they hold on Base, Arbitrum, Optimism or Ethereum, and the store receives USDC on Base. Nothing on this server lists, sells or sends a tokenized stock.',
  next: 'When it is switched on, this page holds the guide: what the buyer does, what arrives, and the code.',
} as const

/** The first version of the `pantessa` npm package that has the helpers the guide names. */
export const STOCKS_HELPERS_FROM = '1.4.0'
