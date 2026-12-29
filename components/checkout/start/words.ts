// The words of /start, the page where opening a store begins (squad first-sale, 2026-12-22). One file, so the page,
// its metadata and scripts/first-sale-door-pins.ts read the same sentences.
//
// The reader may own a shop and not know what a wallet or USDC is: say what happens to them and to their money.
// Stocks are named only while this server takes them (lib/checkout/spec stockSourcesOn), never by default.

export const START_TITLE = 'Open a store and take payments in USDC · Pantessa'
export const START_DESCRIPTION =
  'Open a store with an email address. Send a pay link or add a pay button to your site, and the money goes straight to you. Pantessa never holds it.'

export const START = {
  h1: 'Open your store',
  /** What they are about to do. */
  lede: 'Take payments in USDC, a digital dollar.',
  ledeStocks: 'Take payments in USDC, a digital dollar, and in stocks.',
  /** What it takes. */
  takesLabel: 'What it takes',
  takes: 'An email address and about two minutes. You do not need a wallet: signing in makes one for you.',
  /** What happens next. */
  nextLabel: 'What happens next',
  next: ['Name your store.', 'Say where the money goes.', 'Make a pay link to send, or a key for your site.'],
  /** Where the money is. */
  moneyLabel: 'Your money',
  money: 'Pantessa never holds it. Each payment goes from the buyer straight to you.',
  /** The one main button, and the quiet second way in. */
  open: 'Open my store',
  haveWallet: 'I already have a wallet',
  signing: 'Signing you in…',
} as const
