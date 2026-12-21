// The words of two seats of the Checkout front: "Open an account" (./FrontStart) and "Make a pay link"
// (./FrontLink). One file so the page, a crawler and a model read the same sentences.
//
// Honesty rules these words keep:
//   · a field, a button or a note drawn in a preview is the real screen's own wording. The source of each is named
//     beside it, so a change there is easy to carry here;
//   · a shop, an address, an amount or a secret shown in a preview is an EXAMPLE and the page says so. A secret is
//     drawn as dots, never as characters that could pass for a real one;
//   · no price or fee for Checkout, no count of merchants, nothing about how fast a payment is;
//   · a sentence about paying with stocks is used only while the server lists them (the `stocks` prop).

import { CHECKOUT_KEYS, CHECKOUT_MOCK } from '@/app/checkout/copy'
import { KEYS, SETUP } from '@/components/dashboard/checkout/SetupWords'

/** The example shop every preview on these two seats uses: the one /checkout's own example pay page names. */
export const EXAMPLE_SHOP = CHECKOUT_MOCK.shop

// ── Open an account ─────────────────────────────────────────────────────

export const START = {
  label: 'GET STARTED',
  h2: 'Open an account.',
  lede: 'Sign in, name your store and say where you want to be paid. Two fields open it.',
  door: 'Open your dashboard',
  doorNote: 'It asks you to sign in first, then opens Checkout.',
  caption: 'Previews of the real screens, drawn here. The store and the address are examples.',
  replay: 'Play the steps again',
  /** Read by a screen reader as the steps' group name. */
  stepsLabel: 'The steps to a first payment',
}

export interface StartStepCopy {
  key: 'signin' | 'shop' | 'keys' | 'paid'
  title: string
  body: string
  /** Added to the body only while the server lists stocks as a way to pay. */
  bodyStocks?: string
}

export const START_STEPS: readonly StartStepCopy[] = [
  { key: 'signin', title: 'Sign in', body: `${CHECKOUT_KEYS[0].body} No wallet yet? Email, Google or Apple gives you one.` },
  {
    key: 'shop',
    title: 'Your store',
    body: 'Give it the name buyers will see, then the address on Base you want to be paid at. One thing per step. Check the address twice: changing it later asks your wallet for a signature.',
  },
  {
    key: 'keys',
    title: 'Your keys',
    body: 'One press makes your secret key, starting yf_. It is shown beside your webhook secret, each with a copy button, and the two lines for your .env. Both are shown once and both are for a server. A pay link needs neither.',
  },
  {
    key: 'paid',
    title: 'Get paid',
    body: 'Hand the two secrets to a developer or to your AI, and your site takes orders. Or skip the server and make a pay link.',
    bodyStocks: 'A buyer who holds tokenized stocks can sell just enough of them to pay you.',
  },
]

/** The sign-in door, as components/CreateAccountButton draws it. */
export const SHOT_DOOR = {
  where: 'Sign in',
  title: 'Sign in to Pantessa',
  promiseLead: 'Your wallet is the only signer.',
  promise: 'We never hold your funds or your keys.',
  wallet: 'Connect a wallet',
  lanes: ['Google', 'Apple'],
  email: 'you@example.com',
  alt: 'A preview of the sign-in screen: connect a wallet, or continue with Google, Apple or an email address.',
}

/** The first run's second step, as components/dashboard/checkout/SetupFlow draws it: the words are that screen's own (SetupWords). */
export const SHOT_SHOP = {
  where: 'pantessa.com/dashboard/checkout',
  h1: SETUP.h1,
  name: SETUP.nameLabel,
  payout: SETUP.payoutLabel,
  payoutExample: '0x52e1…9c40',
  payoutNote: SETUP.payoutNote,
  submit: SETUP.create,
  alt: `A preview of opening a store. Two fields: the name buyers see, and the payout address on Base. The button reads ${SETUP.create}.`,
}

/** The two secrets, as the same page shows them together once the store is open (components/dashboard/checkout/KeysCard). */
export const SHOT_KEYS = {
  where: 'pantessa.com/dashboard/checkout',
  title: KEYS.title,
  once: KEYS.once,
  keyLabel: KEYS.keyLabel,
  keyEnv: KEYS.keyEnv,
  keyPrefix: 'yf_',
  hookLabel: KEYS.hookLabel,
  hookEnv: KEYS.hookEnv,
  hookPrefix: 'whsec_',
  copy: KEYS.copy,
  envTitle: KEYS.envTitle,
  alt: 'A preview of the two secrets on one screen. The secret key, starting yf_, and the webhook secret, starting whsec_, each with a copy button, and the two lines for a .env file. Each is shown once.',
}

/** The last step is not a screen: it is the two ways on, as real links to their sections of this page. */
export const SHOT_PATHS = {
  where: 'Two ways to a first payment',
  ai: { tag: 'WITH A SERVER', title: 'Hand it to a developer or your AI', body: 'One line tells an AI coding tool to add the pay button and the webhook to your site.', go: 'See the one line', href: '#front-ai' },
  link: { tag: 'NO CODE', title: 'Make a pay link', body: 'Say what it is for and how much. Send the link to your buyer.', go: 'Try a link', href: '#front-link' },
  stocks: 'Want the shares themselves, not dollars? Switch on “Accept stock tokens as they are” in your dashboard. It is off by default.',
}

// ── Make a pay link ─────────────────────────────────────────────────────

export const LINK = {
  label: 'NO CODE',
  h2: 'Make a pay link.',
  lede: 'No server and no developer. Say what the payment is for and how much, and send the link to your buyer.',
  door: 'Make a real link',
  doorNote: 'Links are made in your dashboard, under Pay links.',
  /** The try-it says what it is before anything is typed. */
  tag: 'A preview. Nothing is saved or sent.',
  caption: 'A preview drawn in your browser. The shop and the figures are examples, and this address is not a real link.',
  // The form: the dashboard's own labels (app/dashboard/checkout/page.tsx), word for word. The dashboard says
  // "payer" on this one field; every sentence written for the home says "buyer".
  shop: 'Name buyers see',
  shopHint: 'Set once, on your account.',
  title: 'What it is for (the payer reads this)',
  titleExample: 'Stay 12 to 15 March, 2 guests',
  amount: 'Amount',
  amountExample: '400.00',
  currency: 'Currency',
  once: 'One payment and the link is done',
  // What the try-it says back.
  noteQuote: 'No amount: a real link then asks your own server for the price. That needs a quote URL, so it is not no-code.',
  // The link, as the dashboard lists it.
  cardLabel: 'Your link',
  cardHost: 'pantessa.com/pay/l/',
  cardQuoted: 'quoted',
  cardOnce: 'once',
  // The page a buyer opens (components/checkout/OpenPayLink.tsx): its own words.
  pageLabel: 'What the buyer opens',
  pageChip: 'Connect wallet',
  pagePay: 'Pay',
  pagePaidIn: 'Paid in USDC on Base',
  pageGo: 'Continue to payment',
  pageGoQuote: 'Get the price and continue',
  pageFine: 'Nothing is charged by continuing. On the next screen you see the amount and the ways to pay it from your wallet: USDC on Base, or other things you hold, converted for you. You approve the payment yourself.',
  emptyShop: 'Your shop',
  emptyTitle: 'What it is for',
  next: 'On the next screen the buyer picks what to pay from: USDC on Base, or other crypto they hold, converted to USDC in their own wallet first.',
  nextStocks: 'On the next screen the buyer picks what to pay from: USDC on Base, other crypto they hold, or tokenized stocks they hold, converted to USDC in their own wallet first.',
}

/** What the try-it (./LinkTry, a client component) is handed: plain strings only. `{merchant}` is filled in the browser. */
export const LINK_TRY_WORDS = {
  tag: LINK.tag,
  shop: LINK.shop,
  shopHint: LINK.shopHint,
  title: LINK.title,
  titleExample: LINK.titleExample,
  amount: LINK.amount,
  amountExample: LINK.amountExample,
  currency: LINK.currency,
  once: LINK.once,
  noteFixed: 'In dollars or euros. You are paid in USDC on Base.',
  noteQuote: LINK.noteQuote,
  cardLabel: LINK.cardLabel,
  cardHost: LINK.cardHost,
  cardQuoted: LINK.cardQuoted,
  cardOnce: LINK.cardOnce,
  cardNot: 'Not a real link',
  pageLabel: LINK.pageLabel,
  pageChip: LINK.pageChip,
  pagePay: LINK.pagePay,
  pagePaidIn: LINK.pagePaidIn,
  pageGo: LINK.pageGo,
  pageGoQuote: LINK.pageGoQuote,
  pageFine: LINK.pageFine,
  // components/checkout/OpenPayLink.tsx, with the link's id left out of the foot: a preview has none.
  pageQuote: '{merchant} confirms the price when you continue.',
  pageFoot: 'Payments by Pantessa: the money goes straight to {merchant}, never through us.',
  emptyShop: LINK.emptyShop,
  emptyTitle: LINK.emptyTitle,
  alt: 'A preview of the page a buyer opens: {merchant}, {what}, {amount}. One button, {go}.',
} as const
export type LinkTryWords = { readonly [K in keyof typeof LINK_TRY_WORDS]: string }

/** lib/checkout/pay.ts refuses an order outside these, in these words. */
export const linkRangeLine = (min: string, max: string) => `An order is between $${min} and $${max} of USDC.`

/** What a real link is, each line read from lib/checkout/link-spec.ts and the dashboard. `{range}` is linkRangeLine, filled from lib/checkout/spec. */
export const LINK_FACTS: readonly [string, string][] = [
  ['A fixed price, in dollars or euros', 'You are paid in USDC on Base, at your own address. {range}'],
  ['One payment, or many', 'A link is done after one payment unless you say otherwise. Then the same link can be paid again and again.'],
  ['Close it when you like', 'Nobody can open a closed link. An order already made is untouched.'],
  ['After paying', 'The buyer lands on a thank-you page: your own https page if you name one, Pantessa’s if you do not. The payment shows under Recent orders in your dashboard.'],
]
