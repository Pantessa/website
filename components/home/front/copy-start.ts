// The words of the second seat of the Checkout front (./FrontStart): the two ways to use Checkout, the steps that
// open a store, and the pay-link try-it under them (./LinkTry). One file so the page, a crawler and a model read the
// same sentences.
//
// Honesty rules these words keep:
//   · a drawing shows the real first run in its own order (components/dashboard/checkout: sign in, name the store,
//     say where the money goes, make the first link). The words drawn in it are written here, plainly, one line
//     each, so a wording change on the real screen is a one-line change here;
//   · a store, an address or an amount shown in a drawing is an EXAMPLE and the page says so;
//   · no price or fee for Checkout, no count of stores, nothing about how long a payment takes;
//   · a sentence about paying with stocks is used only while the server lists them (the `stocks` prop).

import { CHECKOUT_MOCK, CHECKOUT_STORY } from '@/app/checkout/copy'

/** The example store every drawing on this seat uses: the one /checkout's own example pay page names. */
export const EXAMPLE_SHOP = CHECKOUT_MOCK.shop

// ── Two ways, and opening a store ───────────────────────────────────────

export const START = {
  label: 'HOW IT WORKS',
  h2: 'Send a link, or add it to your site.',
  lede: 'Both are the same store and the same pay page. Most people start with a link.',
  /** The two ways (app/checkout/copy CHECKOUT_STORY, the words /checkout uses too). */
  link: { ...CHECKOUT_STORY.link, fits: 'For an invoice, a deposit, a booking, an order taken by message.' },
  site: { ...CHECKOUT_STORY.site, door: 'How a developer adds it', href: '/checkout' },
  stepsHead: 'OPENING A STORE',
  door: CHECKOUT_STORY.go,
  doorNote: CHECKOUT_STORY.goNote,
  caption: 'Drawings of the real screens. The store, the address and the amount are examples.',
  replay: 'Play the steps again',
  /** Read by a screen reader as the steps' group name. */
  stepsLabel: 'The steps to a first pay link',
  /** The try-it is one press away: closed, it costs the page one line. */
  tryShow: 'Try a pay link here first',
  tryNote: 'A preview. Nothing is saved or sent.',
}

export interface StartStepCopy {
  key: 'signin' | 'name' | 'payout' | 'link'
  title: string
  body: string
  /** Added to the body only while the server lists stocks as a way to pay. */
  bodyStocks?: string
}

export const START_STEPS: readonly StartStepCopy[] = [
  { key: 'signin', title: 'Sign in', body: 'With an email address, Google or Apple. No wallet yet? Signing in gives you one.' },
  { key: 'name', title: 'Name', body: 'Give your store the name buyers will see. Then say how you will use it: send pay links, or add it to your site.' },
  { key: 'payout', title: 'Payout', body: 'Say where the money goes: a wallet address you control. Check it twice. A payment to a wrong address cannot be taken back.' },
  {
    key: 'link',
    title: 'First link',
    body: 'Say what it is for and how much. Send the link or show its QR code. When it is paid, your dashboard shows it.',
    bodyStocks: 'A buyer who holds tokenized stocks can sell just enough of them to pay you.',
  },
]

/** 1. The sign-in door in its store wording (components/CreateAccountButton): email first, a wallet second. */
export const SHOT_DOOR = {
  where: 'Sign in',
  title: 'Open your store',
  promise: 'Sign in with an email address. No wallet needed.',
  email: 'you@example.com',
  lanes: ['Google', 'Apple'],
  wallet: 'I already have a wallet',
  alt: 'A drawing of the sign-in screen: an email address first, or Google or Apple, and a second line for someone who already has a wallet.',
}

/** 2. The first run's name step and its one question (components/dashboard/checkout/SetupFlow). */
export const SHOT_NAME = {
  where: 'Your store',
  title: 'Name your store',
  label: 'Name buyers see',
  ask: 'How will you use it?',
  links: 'Send pay links',
  linksNote: 'No website, no code',
  site: 'Add it to my site',
  siteNote: 'A developer or an AI tool does it',
  alt: 'A drawing of naming a store. One field, the name buyers see, then two choices: send pay links, or add it to my site.',
}

/** 3. Where the money goes (the same first run's payout step). */
export const SHOT_PAYOUT = {
  where: 'Your store',
  title: 'Where the money goes',
  label: 'Payout address',
  example: '0x52e1…9c40',
  note: 'You receive USDC, a digital dollar, in your own wallet. It is yours at once.',
  submit: 'Open my store',
  alt: 'A drawing of the payout step. One field, the wallet address the store is paid at, and the button that opens the store.',
}

/** 4. The first link, as the store sees it once it is made: the link, Copy, Open and its QR code. */
export const SHOT_LINK = {
  where: 'Your store',
  title: 'Your first link',
  what: CHECKOUT_MOCK.what,
  amount: CHECKOUT_MOCK.amount,
  host: 'pantessa.com/pay/l/',
  copy: 'Copy',
  open: 'Open',
  qr: 'QR code',
  note: 'Send it or show the code. This page shows the order when it is paid.',
  alt: 'A drawing of a first pay link: what it is for, the amount, the link with Copy and Open buttons, and its QR code. The link is an example.',
}

// ── The pay-link try-it (./LinkTry) ─────────────────────────────────────

export const LINK = {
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
  emptyShop: LINK.emptyShop,
  emptyTitle: LINK.emptyTitle,
  alt: 'A preview of the page a buyer opens: {merchant}, {what}, {amount}. One button, {go}.',
} as const
export type LinkTryWords = { readonly [K in keyof typeof LINK_TRY_WORDS]: string }

/** lib/checkout/pay.ts refuses an order outside these, in these words. */
export const linkRangeLine = (min: string, max: string) => `An order is between $${min} and $${max} of USDC.`
