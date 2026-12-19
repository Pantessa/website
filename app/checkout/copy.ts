// /checkout — the words of Pantessa Checkout's front door, in one file so the
// page, its JSON-LD and /llms.txt read the same sentences.
//
// Honesty rules (the same ones /docs/checkout keeps):
//   · every claim here is one lib/checkout/* enforces; the reference at
//     /docs/checkout carries the numbers, read from the code;
//   · the merchant is paid USDC on Base and nothing else. A buyer may START
//     from something else; it is converted in the buyer's own wallet first;
//   · tokenized stocks are named as a way to pay only while the server has
//     them switched on (lib/checkout/spec stockSourcesOn). The page asks;
//   · nothing here promises a return, and nothing says a sale is tax-free.

export const CHECKOUT_PATH = '/checkout'
export const CHECKOUT_TITLE = 'Pantessa Checkout: take USDC payments on your site'
export const CHECKOUT_DESCRIPTION =
  'A hosted pay page for your site. Buyers pay in USDC on Base from what they hold, and the money goes straight to your own address. One API key.'

export const CHECKOUT_HERO = {
  eyebrow: 'PANTESSA CHECKOUT',
  h1: 'Take a payment in USDC. It lands in your own wallet.',
  sub: 'Your server makes an order. The buyer pays on a Pantessa pay page from what they already hold. The USDC goes straight to your address on Base, and your server gets a signed webhook. Pantessa never holds the money.',
}

/** How one payment moves, in order. `who` names the actor of each step. */
export const CHECKOUT_FLOW: readonly { who: string; title: string; body: string }[] = [
  { who: 'YOUR SERVER', title: 'Makes an order', body: 'One call with your secret key: the amount, in dollars or euros, and where to send the buyer afterwards. The answer carries the pay page’s address.' },
  { who: 'THE BUYER', title: 'Opens the pay page', body: 'It shows your name, the amount and the time left. The buyer connects a wallet, or signs in with email, Google or Apple and gets one.' },
  { who: 'THE BUYER', title: 'Signs one payment', body: 'One signature pays exactly the order’s amount in USDC on Base, to your address. The buyer pays no gas for it.' },
  { who: 'PANTESSA', title: 'Checks the chain', body: 'The order is marked paid only when the chain shows the transfer to your address, for the full amount.' },
  { who: 'YOUR SERVER', title: 'Gets a signed webhook', body: 'The event checkout.order.paid arrives signed with your webhook secret. Fulfil the order then, or read the order to be sure.' },
]

/** What a buyer can pay from. The stock row is added by the page only while the server has it on. */
export const CHECKOUT_SOURCES: readonly [string, string][] = [
  ['USDC on Base', 'Pays directly. One signature.'],
  ['ETH, USDC or USDT on Base, Arbitrum, Optimism or Ethereum', 'The pay page converts just enough into USDC on Base, in the buyer’s own wallet, then asks for the same one payment.'],
]
export const CHECKOUT_STOCK_SOURCE: readonly [string, string] = [
  'Tokenized stocks on Robinhood Chain',
  'The buyer can sell some of a stock token to cover the order. The page says first that this is a sale, that a sale can be a taxable event, and that you receive dollars, not shares.',
]
export const CHECKOUT_STOCK_OFF = 'Paying by selling a tokenized stock is built and switched off for now.'

/** The first site wired to Checkout. No figures: none are ours to quote here. */
export const CHECKOUT_EXAMPLE = {
  label: 'THE FIRST INTEGRATION',
  h2: 'A holiday apartment that takes a booking in USDC.',
  lede: 'Checkout was built first for a holiday apartment’s own booking site. The site already took cards through a hosted card checkout. Checkout was added beside it, in the same shape.',
  steps: [
    ['The guest picks dates', 'The site prices the stay in euros with its own rules, exactly as it does for a card.'],
    ['The site makes an order', 'Its server calls Pantessa with the amount in euros and its own booking details as metadata. The buyer never sees the metadata.'],
    ['The guest pays', 'The guest is sent to the pay page, pays in USDC on Base, and comes back to the site’s own thank-you page.'],
    ['The site confirms the booking', 'On the signed webhook the site blocks the dates and sends the booking emails. An open order holds the dates until it is paid or runs out.'],
  ] as readonly [string, string][],
  fine: 'The integration is plain HTTP and one webhook check: no database and no Pantessa code on the page.',
}

/** The prompt a developer hands to a coding assistant. Plain text, copied whole. */
export const CHECKOUT_AI_PROMPT = `Add Pantessa Checkout to this project so buyers can pay in USDC.

Read these first and follow them exactly:
- https://www.pantessa.com/docs/checkout (the API reference)
- https://www.pantessa.com/llms.txt (the site's index for AI)

Then:
1. Add a server route that creates an order with POST https://www.pantessa.com/api/checkout/orders,
   header "Authorization: Bearer $PANTESSA_API_KEY", and redirects the buyer to the returned "url".
   Send amount, currency ("USD" or "EUR"), reference, successUrl and cancelUrl.
2. Add a webhook route. Verify the X-Pantessa-Signature header against the RAW request body with
   PANTESSA_WEBHOOK_SECRET before trusting anything, then fulfil on the event "checkout.order.paid".
   Handle each event id once.
3. On the success page, read the order with GET /api/checkout/orders/<id> and show its status.
   Never fulfil on the redirect alone.
4. Read both secrets from environment variables. Never put them in client code, and never
   put a receiving address in any request: there is no field for one.

Use the "pantessa" npm package, version 1.2.0 or later (import from "pantessa/checkout"), if this is a Node project,
otherwise plain HTTP. Do not invent endpoints or fields that the reference does not list.`

export const CHECKOUT_NPM = `npm install pantessa`

export const CHECKOUT_SDK = `import { createCheckout, verifyWebhook } from 'pantessa/checkout'

const checkout = createCheckout({ apiKey: process.env.PANTESSA_API_KEY }) // yf_..., server side only

// 1. Make an order and send the buyer to order.url
const order = await checkout.orders.create({
  amount: '120.00',
  currency: 'EUR',
  reference: 'booking-481',
  successUrl: 'https://shop.example/thanks',
  cancelUrl: 'https://shop.example/cart',
})

// 2. In your webhook route, with the RAW body
const event = await verifyWebhook(rawBody, request.headers.get('x-pantessa-signature'), process.env.PANTESSA_WEBHOOK_SECRET)
if (event.type === 'checkout.order.paid') await fulfil(event.data.reference)`

export const CHECKOUT_CURL = `curl -s https://www.pantessa.com/api/checkout/orders \\
  -H "authorization: Bearer $PANTESSA_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{ "amount": "120.00", "currency": "EUR", "reference": "booking-481",
        "successUrl": "https://shop.example/thanks", "cancelUrl": "https://shop.example/cart" }'`

/** Getting the two secrets, in order. Hrefs are signed-in pages. */
export const CHECKOUT_KEYS: readonly { title: string; body: string; href?: string; link?: string }[] = [
  { title: 'Sign in', body: 'With a wallet, or with email, Google or Apple.' },
  { title: 'Create your merchant', body: 'Give it a name buyers will see, and the address on Base you want to be paid at. Your webhook secret is shown once, then: keep it.', href: '/dashboard/checkout', link: 'Open Checkout settings' },
  { title: 'Make your secret API key', body: 'Your account has one secret key, starting yf_. Keep it on your server. If it is lost, roll it for a new one.', href: '/dashboard/keys', link: 'Open API key' },
  { title: 'Set two environment variables', body: 'PANTESSA_API_KEY and PANTESSA_WEBHOOK_SECRET, on your server only.' },
]

/** What the design rules out. Each line is enforced in lib/checkout/*. */
export const CHECKOUT_RULES: readonly [string, string][] = [
  ['Pantessa never holds the money.', 'The buyer’s one signature pays your address. Nothing passes through a Pantessa account on the way.'],
  ['A leaked key cannot redirect a payment.', 'No order, link or request has a field for the address to be paid. It is set from your signed-in session, changed only with a fresh signature from your wallet, and copied onto each order when it is made.'],
  ['Paid means the chain says so.', 'An order is paid when the chain shows the transfer, and only then does your webhook go out.'],
  ['An order is paid once.', 'A payment takes the order before it settles, so two buyers cannot both pay it.'],
  ['The buyer sees only what they need.', 'The pay page shows your name, the amount and the time left. Never your metadata, your reference or your payout address.'],
]

/** The visible Q&A, and exactly the FAQPage JSON-LD. */
export const CHECKOUT_FAQ: readonly { q: string; a: string }[] = [
  { q: 'What does the merchant receive?', a: 'USDC on Base, at the merchant’s own address. Nothing else, whatever the buyer started from.' },
  { q: 'Does Pantessa hold the money at any point?', a: 'No. The buyer signs one payment to the merchant’s address. Pantessa builds and checks it, and confirms it on chain.' },
  { q: 'What does it cost?', a: 'Today Pantessa adds no fee to the payment itself. A buyer who converts other holdings first pays Pantessa’s normal swap or cross-chain fee on that conversion, shown before they sign.' },
  { q: 'Can the buyer pay with a card?', a: 'No. Checkout takes USDC on Base. It is made to sit beside a card checkout, not to replace one.' },
  { q: 'How do refunds work?', a: 'The merchant sends the USDC back. Checkout has no refund call.' },
  { q: 'Can an AI coding assistant add it to my site?', a: 'Yes. The integration is one call to make an order and one webhook to verify. The page has a prompt to copy, and the reference at /docs/checkout is written to be read by a model.' },
  { q: 'Is there a test mode?', a: 'Not on pantessa.com: every order there is real USDC on Base. The smallest order is one dollar, which is the way to try the whole flow.' },
]
