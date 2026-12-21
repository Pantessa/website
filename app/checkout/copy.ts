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

/** The title and description while the server lists tokenized stocks as a way to pay (lib/checkout/spec stockSourcesOn). */
export const CHECKOUT_TITLE_STOCKS = 'Pantessa Checkout: accept USDC and stocks on your site'
export const CHECKOUT_DESCRIPTION_STOCKS =
  'Let buyers pay with USDC, ETH or the tokenized stocks they hold. You receive USDC on Base at your own address. One API key, one webhook.'

export const CHECKOUT_HERO = {
  eyebrow: 'PANTESSA CHECKOUT',
  h1: 'Let customers pay with USDC, or the crypto they already hold.',
  h1Stocks: 'Let customers pay with USDC, or the stocks they already hold.',
  sub: 'Add one button beside your card checkout. The buyer picks what to pay from, Pantessa converts just enough of it, and USDC lands at your own address on Base. Pantessa never holds the money.',
  fine: 'For booking sites, stores, invoices and any payment flow with a server.',
}

/** Three facts under the hero. */
export const CHECKOUT_FACTS: readonly [string, string][] = [
  ['One signature', 'pays the order, and the buyer pays no gas for it.'],
  ['Your own address', 'receives USDC on Base. Nothing stops at Pantessa.'],
  ['One webhook', 'tells your server the chain shows the payment.'],
]

/**
 * The example pay page drawn in the hero. Figures are an example, said so on the page. `stock` rows are drawn only
 * while the server lists stocks. The words after each name are the pay page's own ("covers it", "sells shares").
 */
export const CHECKOUT_MOCK = {
  shop: 'Sunset Deck',
  what: '4 nights in Ericeira',
  amount: '€550',
  rows: [
    { logo: '/tokens/USDC.svg', name: 'USDC on Base', meta: 'Pays directly · 1 signature', picked: true },
    { logo: '/tokens/USDC.svg', name: 'USDC on Ethereum', meta: 'Covers it · 2 signatures, about 6 min' },
    { logo: '/tokens/ETH.svg', name: 'ETH on Arbitrum', meta: 'Covers it · 3 signatures, about 4 min' },
    { logo: '/tokens/stocks/AAPL.svg', name: 'AAPL on Robinhood Chain', meta: 'Covers it · sells shares', stock: true },
    { logo: '/tokens/stocks/TSLA.svg', name: 'TSLA on Robinhood Chain', meta: 'Covers part · sells shares', stock: true },
  ] as readonly { logo: string; name: string; meta: string; picked?: boolean; stock?: boolean }[],
  caption: 'An example pay page. The figures are made up; the rows are the real page’s own words.',
}

/** Reverse onboarding: the buyer starts from what they hold, not from the coin the shop wants. */
export const CHECKOUT_REVERSE = {
  label: 'REVERSE ONBOARDING',
  h2: 'Nobody has to go and buy the right coin first.',
  lede: 'Most crypto checkouts ask for one coin on one network, and a buyer who holds something else leaves. Checkout works the other way round. It reads the buyer’s wallet, lists every way that wallet can pay, and converts just enough into USDC on Base, in the buyer’s own wallet, before the one payment.',
  points: [
    ['It lists what the wallet can do', 'Each holding shows whether it covers the order alone or covers part, how many signatures it takes and about how long.'],
    ['The buyer picks, or combines', 'One holding that covers the order, or several that cover it together.'],
    ['No wallet is fine too', 'A buyer can sign in with email, Google or Apple and gets a wallet to pay from.'],
    ['A stopped conversion loses nothing', 'Every conversion happens in the buyer’s own wallet. If it stops halfway, the buyer still holds their money and the order is unpaid.'],
  ] as readonly [string, string][],
}

/** Where Checkout fits. Each says only what works today. */
export const CHECKOUT_FITS: readonly { tag: string; title: string; body: string }[] = [
  { tag: 'HOLIDAY RENTALS', title: 'Direct bookings for Airbnb hosts', body: 'Your own booking site prices the stay and makes an order. The open order holds the dates until it is paid or runs out, and the webhook confirms the booking.' },
  { tag: 'STORES', title: 'Shopify and other online stores', body: 'A custom or headless storefront calls the API from its own server. There is no Pantessa app in the Shopify App Store yet; today a hosted store can send a pay link with an order or an invoice.' },
  { tag: 'NO CODE', title: 'Invoices, deposits and services', body: 'A pay link is an address you hand to anyone. It carries a fixed price, or asks your own server for the price each time it is opened.' },
  { tag: 'ANY SERVER', title: 'Apps, subscriptions and agents', body: 'Anything that can send one HTTP request and check one HMAC can take a payment. An AI agent with a wallet can pay an order the same way a person does.' },
]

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
  'The buyer can sell some of a stock token, such as AAPL, TSLA, NVDA or SPY, to cover the order. The page says first that this is a sale, that a sale can be a taxable event, and that you receive dollars, not shares.',
]
export const CHECKOUT_STOCK_OFF = 'Paying by selling a tokenized stock is built and switched off for now.'

/** The first site wired to Checkout. No figures: none are ours to quote here. */
export const CHECKOUT_EXAMPLE = {
  label: 'LIVE EXAMPLE',
  h2: 'A holiday apartment that takes a booking in USDC.',
  h2Stocks: 'A holiday apartment that takes a booking in USDC or stocks.',
  site: 'ericeira.space',
  href: 'https://www.ericeira.space/',
  lede: 'Checkout was built first for a holiday apartment’s own booking site, ericeira.space. The site already took cards through a hosted card checkout. Checkout was added beside it, in the same shape, as a second button.',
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

Use plain HTTP (fetch). In a Node project you may use the "pantessa" npm package instead, but only if
"npm view pantessa version" answers 1.2.0 or later (import from "pantessa/checkout").
Do not invent endpoints or fields that the reference does not list.

When you are done, tell the user to:
- sign in at https://www.pantessa.com/dashboard/checkout, create their merchant and copy the webhook secret,
- make their secret key at https://www.pantessa.com/dashboard/keys,
- set PANTESSA_API_KEY and PANTESSA_WEBHOOK_SECRET on the server, and point the merchant's webhook at the new route.`

/** The same prompt at an address of its own, so one line installs Checkout from any assistant that can open a link. */
export const CHECKOUT_INSTALL_PATH = '/checkout/install.md'
export const CHECKOUT_ONE_LINE = 'Read https://www.pantessa.com/checkout/install.md and add Pantessa Checkout to this project.'

/** Where the one line goes, by the kind of AI builder. Names are the tools' own; nothing here is a partnership. */
export const CHECKOUT_BUILDERS: readonly { where: string; tools: string; how: string; code?: string }[] = [
  { where: 'IN YOUR TERMINAL', tools: 'Claude Code · Codex', how: 'Run it from your project folder. The assistant reads the install file, then the reference, and writes the two routes.', code: `claude "${'Read https://www.pantessa.com/checkout/install.md and add Pantessa Checkout to this project.'}"` },
  { where: 'IN YOUR EDITOR', tools: 'Cursor · Windsurf · GitHub Copilot', how: 'Paste the line into the agent chat with your project open. Review the diff it proposes like any other change.' },
  { where: 'IN AN APP BUILDER', tools: 'Lovable · v0 · Bolt · Replit', how: 'Paste the line into the builder’s chat. Checkout needs server code, so the project must have a backend or server functions. Put the two secrets where the builder keeps environment variables.' },
  { where: 'IN A CHAT', tools: 'Claude · ChatGPT', how: 'Paste the full prompt below together with your code. A chat that cannot open links still gets every instruction from it.' },
]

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
  { q: 'What if the buyer holds no USDC?', a: 'The pay page lists what else the wallet holds, ETH, USDC or USDT on Base, Arbitrum, Optimism or Ethereum, and converts just enough into USDC on Base in the buyer’s own wallet before the one payment.' },
  { q: 'Does it work for an Airbnb host’s direct booking site?', a: 'Yes. That is the first live integration: a holiday apartment’s own booking site takes a stay through Checkout beside its card checkout. Checkout does not connect to Airbnb itself; it takes the payment on the host’s own site.' },
  { q: 'Does it work with Shopify?', a: 'A custom or headless storefront can call the API from its own server. There is no Pantessa app in the Shopify App Store yet; a hosted store can send a pay link with an order or an invoice.' },
  { q: 'Which AI coding tools can install it?', a: 'Any that can edit your project: Claude Code, Codex, Cursor, Windsurf, GitHub Copilot, Lovable, v0, Bolt and Replit among them. One line points the assistant at /checkout/install.md, which carries the whole instruction.' },
  { q: 'Can the buyer pay with a card?', a: 'No. Checkout takes USDC on Base. It is made to sit beside a card checkout, not to replace one.' },
  { q: 'How do refunds work?', a: 'The merchant sends the USDC back. Checkout has no refund call.' },
  { q: 'Can an AI coding assistant add it to my site?', a: 'Yes. The integration is one call to make an order and one webhook to verify. The page has a prompt to copy, and the reference at /docs/checkout is written to be read by a model.' },
  { q: 'Is there a test mode?', a: 'Not on pantessa.com: every order there is real USDC on Base. The smallest order is one dollar, which is the way to try the whole flow.' },
]

/** Asked and answered only while the server lists stocks as a way to pay. */
export const CHECKOUT_FAQ_STOCK: { q: string; a: string } = {
  q: 'Can a buyer pay with stocks?',
  a: 'Yes, with tokenized stocks held on Robinhood Chain, such as AAPL, TSLA, NVDA or SPY. The pay page sells just enough of the shares for USDC, says first that this is a sale and that a sale can be a taxable event, and the merchant receives dollars, not shares.',
}
