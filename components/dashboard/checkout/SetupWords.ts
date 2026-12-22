// The words of the store's first run and its settled view (/dashboard/checkout). One file so the page, its cards and
// the home page's drawings of these screens (components/home/front/copy-start.ts) read the same sentences.
//
// Rules these words keep: the visible word is "store" (the API and the database say merchant); no price for
// Checkout; nothing about how long a payment takes; a word about stock tokens only where the server offers them;
// plain words, and "webhook" is explained the first time it is met.

/** How a store means to take payments, asked once in the first run. Nothing stores the answer: a store with no
 *  secret key is a links store, and making a key (always one press away) turns it into a site store. */
export type SetupWay = 'links' | 'site'

/** The four steps of the first run, as the stepper names them: before the question is answered, then on each way. */
export const SETUP_STEPS = {
  unsure: ['Store', 'Payout', 'Set up', 'Next'],
  links: ['Store', 'Payout', 'Link', 'Share'],
  site: ['Store', 'Payout', 'Keys', 'Next'],
} as const

export const SETUP = {
  h1: 'Checkout',
  sub: 'Take payments in USDC, a digital dollar, with a pay link or on your own site. The money goes from the buyer straight to you. Pantessa never holds it.',
  // Step 1
  nameTitle: 'Name your store',
  nameLabel: 'Name buyers see',
  nameHint: 'Buyers read this on the pay page, beside the amount. Use the name they know you by. You can change it later.',
  namePreview: 'On the pay page',
  nameNext: 'Next',
  nameShort: 'Give the store a name of 2 to 60 characters.',
  // The one question, still step 1
  wayTitle: 'How do you want to take payments?',
  wayLede: 'Pick where to start. You can add the other one at any time.',
  wayEnd: 'You end with',
  ways: {
    links: { title: 'Send pay links', what: 'No website and no code. Say what the payment is for and how much, then send the link by message or email.', end: 'A link, ready to send.' },
    site: { title: 'Add it to my site', what: 'You have a website, and a developer or an AI coding tool will add the pay button.', end: 'Two secrets to give to whoever builds your site.' },
  },
  // Step 2
  payoutTitle: 'Where the money goes',
  payoutLabel: 'Payout address (a wallet you control on Base)',
  payoutNote: 'Every order is paid here, in USDC on Base. Check it twice: a payment to a wrong address cannot be taken back.',
  getTitle: 'What do I receive, and what can I do with it?',
  getWhat: 'You receive USDC, a digital dollar, in your own wallet on Base (the network it moves on). It is yours at once. You can hold it, send it, or move it to an exchange or a bank through a service you choose.',
  payoutLater: 'Changing it later asks your wallet for a signature.',
  payoutFromSession: 'This is your own wallet, the one you signed in with. If you used email, Google or Apple, it was made for you then. Paste another address if you want to be paid somewhere else.',
  payoutUseMine: 'Use the wallet I signed in with',
  payoutCheck: 'Read it back',
  payoutBad: 'That is not a full address. It starts with 0x and has 40 more characters.',
  back: 'Back',
  create: 'Open my store',
  creating: 'Opening your store',
  failed: 'The store was not opened. Nothing was saved.',
  offline: 'That did not reach Pantessa. Check your connection and try again. Nothing was saved.',
} as const

/** The links way's last two steps: make the first link in place, then share it. */
export const FIRST_LINK = {
  title: 'Make your first link',
  lede: 'Your store is open. Say what the payment is for and how much. Whoever you send the link to opens it and pays from their own wallet.',
  madeTitle: 'Send it to your buyer',
  madeLede: 'When it is paid, the money goes straight to you, and the order shows as paid on your store page.',
  /** Added to it only when the owner's sign-in has an email address on file. */
  madeMail: ' We also email you.',
  done: 'Go to my store',
  later: 'I will make one later',
} as const

export const KEYS = {
  title: 'Your two secrets',
  lede: 'Your server needs two things to take orders: a secret key to make them, and a webhook secret to check that a message saying "paid" is really from Pantessa. A pay link needs neither.',
  // A store with no key: the same card, quiet and optional
  bareTitle: 'Add it to your site, when you want to',
  bareLede: 'Pay links need nothing here. If a developer or an AI coding tool adds Pantessa to your website, they will ask you for a secret key. One press makes it and shows it here, once.',
  bareSection: 'Optional',
  section: 'For your server',
  bareSignals: 'Have your own server told when you are paid',
  once: 'Each is shown once. Copy both now, into your server only, never into a page or an app.',
  keyLabel: 'Secret key',
  keyEnv: 'PANTESSA_API_KEY',
  keyMake: 'Make my secret key',
  keyMaking: 'Making your key',
  keyNone: 'No key yet. One press makes it and shows it here.',
  keyExists: 'This account already has its key. It was shown when it was made. If you do not have it, roll it for a new one.',
  keyRoll: 'Roll key',
  keyRollConfirm: 'Rolling makes a new key and stops the old one at once. Anything that uses the old key will need the new one.',
  keyRollYes: 'Roll it now',
  keyFailed: 'The key was not made. Nothing changed.',
  hookLabel: 'Webhook secret',
  hookEnv: 'PANTESSA_WEBHOOK_SECRET',
  hookHidden: 'It is shown only once. If you do not have it, make a new one.',
  hookNew: 'New webhook secret',
  hookNewConfirm: 'A new secret stops the old one at once. Until your server has the new one it will refuse every message from Pantessa.',
  hookNewYes: 'Make a new one now',
  hookFailed: 'A new secret was not made. Nothing changed.',
  cancel: 'Cancel',
  copy: 'Copy',
  copied: 'Copied',
  envTitle: 'Ready to paste into your .env',
  envCopy: 'Copy both lines',
  envPartKey: 'paste-your-secret-key',
  envPartHook: 'paste-your-webhook-secret',
  envPartNote: 'One of the two is not on screen, so its line holds a placeholder. Put your own value there.',
  aiTitle: 'Or hand it to your AI coding tool',
  aiNote: 'Paste this one line into the tool, in your project. It reads the two names above from your .env.',
  lost: 'Lost one later? Roll key makes a new secret key. New webhook secret makes a new webhook secret. The old one stops at once.',
  saved: 'I have saved them',
  savedNote: 'After this they are not shown again.',
  skip: 'I only want pay links',
} as const

export const NEXT = {
  title: 'Your store',
  justOpened: 'Your store is open. Here is what you have, and what is next.',
  live: 'Open',
  paused: 'Paused',
  test: 'Test mode',
  nextLabel: 'Next',
  done: 'Done',
  todo: 'Not yet',
  optional: 'Optional',
  store: 'Store opened',
  key: 'Secret key made',
  keyUsed: 'Your server has used the key',
  hook: 'Webhook address set',
  hookWhat: 'So your server hears of paid orders by itself.',
  site: 'Add it to your site, when you want to',
  siteWhat: 'Only if your own website will take payments. Pay links need nothing more.',
  test1: 'First test event received',
  test1What: 'Send a test event to see that your server hears Pantessa, before a buyer is involved.',
  goTest: 'Send a test event',
  link: 'First pay link made',
  paid: 'First paid order',
  paidNone: 'No order has been paid yet.',
  paidSend: 'No order has been paid yet. Send your link to a buyer.',
  goSend: 'Get my link',
  paidIn: 'in USDC on Base',
  goKey: 'Make the key',
  goHook: 'Add the address',
  goLink: 'Make a pay link',
  goOrders: 'See orders',
  paidTo: 'Paid to',
} as const

export const SETTINGS = {
  title: 'Store settings',
  save: 'Save',
  saved: 'Saved.',
  failed: 'That did not save. Nothing changed.',
  offline: 'That did not save. Check your connection and try again.',
  nameTitle: 'Name',
  nameWhat: 'The name buyers see on the pay page.',
  payoutTitle: 'Payout address',
  payoutWhat: 'Where every new order is paid, in USDC on Base. Orders already made keep the address they were made with.',
  payoutChange: 'Change address',
  payoutNew: 'New payout address',
  payoutConfirmTitle: 'Check the new address',
  payoutConfirm: 'Orders made from now on are paid to the new address. A payment to a wrong address cannot be taken back. Your wallet is asked to sign this change.',
  payoutFrom: 'Now',
  payoutTo: 'New',
  payoutYes: 'Sign and change',
  payoutDone: 'Saved. Orders made from now on are paid to the new address. Orders already made keep the old one.',
  payoutNoWallet: 'Your wallet is not connected in this tab, so it cannot sign the change. Reload the page, sign in again, then try once more. Nothing was changed.',
  payoutNoSign: 'You did not sign, so nothing was changed.',
  payoutBad: 'The payout address is not a full address.',
  payoutConfirmHeld: (hours: number) => `This store has been paid before, so the change waits ${hours} hours before it takes effect. Until then every new order is still paid to the address the store pays now, and one press on this page cancels the change. A payment to a wrong address cannot be taken back. Your wallet is asked to sign this change.`,
  payoutYesHeld: 'Sign and start the wait',
  payoutHeldDone: (when: string) => `Signed. The change takes effect ${when}. Until then every new order is still paid to the address the store pays now.`,
  mailed: ' An email about this change was sent to the address on your sign-in.',
  notMailed: ' No email about this change was sent.',
  pendingTitle: 'A payout address change is waiting',
  pendingNow: 'Pays now',
  pendingTo: 'Changes to',
  pendingWhen: 'Takes effect',
  pendingWhat: 'Until then every new order is still paid to the address the store pays now. If you did not ask for this change, cancel it, then change the password of the email or account you sign in with.',
  pendingMailed: 'An email about it was sent to the address on your sign-in. The link in it cancels the change too, with no sign-in.',
  pendingNotMailed: 'No email about it was sent, so this page is the only place that shows it.',
  pendingCancel: 'Cancel the change',
  pendingCancelled: 'Cancelled. The store keeps paying the same address.',
  pendingLine: (short: string, when: string) => `A change to ${short} is waiting. It takes effect ${when}. Cancel it at the top of this page.`,
  hookTitle: 'Webhook address',
  hookWhat: 'An https address on your own server. Leave it empty if you have no server: paid orders still show on this page.',
  hookLabel: 'Webhook address (optional, https)',
  quoteTitle: 'Quote address',
  quoteWhat: 'Only for a pay link with no fixed amount. When someone opens one, Pantessa asks this address on your server for the price. It never decides where the money goes. Changing it asks your wallet for a signature.',
  quoteLabel: 'Quote address (optional, https)',
  quoteNoWallet: 'Your wallet is not connected in this tab, so it cannot sign the change. Reload the page, sign in again, then try once more. Nothing was changed.',
  quoteAscii: 'The quote address must be written in plain ASCII characters.',
  pauseTitle: 'Pause the store',
  pauseWhat: 'While paused, no new order can be made and an open order cannot be paid. Nothing is deleted, and you can resume at any time.',
  pause: 'Pause the store',
  resume: 'Resume the store',
  pausedNow: 'Paused. No new orders, and open orders cannot be paid.',
  resumedNow: 'Resumed. The store takes orders again.',
} as const

/** Words about stock tokens. Drawn only while the server offers stocks, or while this store already has them on. */
export const SETTINGS_STOCKS = {
  // The page's header and the "Paid to" line, only while the store accepts stock tokens AND the server offers them.
  sub: 'Take payments in USDC, a digital dollar, or in stock tokens, with a pay link or on your own site. The money or the shares go from the buyer straight to you. Pantessa never holds them.',
  paidIn: 'in USDC on Base, or in stock tokens on Robinhood Chain',
  title: 'Accept stock tokens as they are',
  what: 'Off unless you turn it on. When it is on, a buyer who holds tokenized stocks on Robinhood Chain may send you the shares themselves in place of USDC. They arrive at this same payout address on Robinhood Chain, so it must be a plain wallet you control there. The number of shares is set from the last price read when the buyer presses, and after that the price risk is yours: the shares are not converted for you.',
  on: 'Accept stock tokens',
  off: 'Stop accepting stock tokens',
  nowOn: 'On. A buyer may now pay with shares, sent to your payout address on Robinhood Chain.',
  nowOff: 'Off. Every order is paid in USDC on Base again.',
  stateOn: 'On',
  stateOff: 'Off',
  notHere: 'Stocks are not switched on on this server yet, so this has no effect for now.',
} as const

export const STATES = {
  loading: 'Opening your store',
  loadFailed: 'This page could not load your store.',
  loadFailedWhat: 'Nothing was changed. Check your connection and try again.',
  retry: 'Try again',
  signedOut: 'Your sign-in has run out.',
  signedOutWhat: 'Sign in again to see your store. Nothing was changed.',
  signIn: 'Reload and sign in',
  off: 'Checkout is not switched on on this server.',
  offWhat: 'No store can be opened and no order can be paid here until it is. Nothing you see below can take a payment.',
  invite: 'Checkout is by invitation on this server.',
  inviteWhat: 'This wallet is not on the list yet. Write to hello@pantessa.com from the email you use for your business, and say which wallet you signed in with.',
  inviteMail: 'Write to hello@pantessa.com',
  test: (chain: string | null) => `Test mode on this server${chain ? ` (${chain})` : ''}. Orders made here are not real payments.`,
  paused: 'This store is paused. No new order can be made and an open order cannot be paid.',
} as const

/** What the store takes today: stock tokens count only when the store accepts them and the server offers them. */
export const takesStocks = (s: { stocksOffered?: boolean; merchant: { acceptStocks?: boolean } | null } | null) => s?.stocksOffered === true && s.merchant?.acceptStocks === true

/** 0x52e1…9c40 */
export const shortAddress = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a)

/** The two lines of the .env block. A value that is not on screen is a placeholder. */
export const envBlock = (key: string | null, hook: string | null) => `${KEYS.keyEnv}=${key ?? KEYS.envPartKey}\n${KEYS.hookEnv}=${hook ?? KEYS.envPartHook}`

/** A time on the owner's own clock: 22 Dec 2026, 15:42 GMT. */
export const whenText = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
}
