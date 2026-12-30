// app/checkout/install-doc.ts: the whole of /checkout/install.md. An AI coding tool is pointed at this one file, so it
// must be enough alone: the env names, the two calls, the webhook check, the event, and the mistakes to avoid. The code
// is app/checkout/snippets.ts, the same code /checkout and /docs/checkout show.
//
// Stock words follow the server's switch (lib/checkout/spec stockSourcesOn), which the route reads on each request and
// hands in here: checkoutInstallDoc(false) carries no stock word at all, and checkoutInstallDoc(true) adds one short
// section written for a coding tool (what to branch on, what never to do). Its code is
// app/docs/checkout/stocks/snippets.ts and its sample event is app/docs/checkout/stocks/samples.ts.
import { DEFAULT_LIFETIME_SECONDS, MAX_LIFETIME_SECONDS, MAX_ORDER_CENTS, METADATA_MAX_CHARS, METADATA_MAX_KEYS, MIN_LIFETIME_SECONDS, MIN_ORDER_CENTS, REFERENCE_MAX, WEBHOOK_EVENT, WEBHOOK_ROUND_GAPS_MIN } from '@/lib/checkout/spec'
import { ORDER_DESCRIPTION_MAX } from '@/lib/checkout/description'
import { CHECKOUT_AI_PROMPT } from './copy'
import { SNIPPET_CURL_ORDER, SNIPPET_CURL_READ, SNIPPET_EXPRESS, SNIPPET_NEXT_PAY, SNIPPET_NEXT_THANKS, SNIPPET_NEXT_WEBHOOK, SNIPPET_VERIFY } from './snippets'
import { MAX_DIRECT_LEGS, STOCK_CHAIN_LABEL } from '@/lib/checkout/stock-direct'
import { STOCKS_SNIPPET_PAID_HTTP, STOCKS_SNIPPET_STORE_CURL, STOCKS_SNIPPET_TEST_HTTP } from '@/app/docs/checkout/stocks/snippets'
import { GUIDE_SAMPLES } from '@/app/docs/checkout/stocks/samples'
import { STOCKS_GUIDE, STOCKS_HELPERS_FROM } from '@/app/docs/checkout/stocks/words'

const n = (x: number) => x.toLocaleString('en-US')
const HOURS = Math.round(WEBHOOK_ROUND_GAPS_MIN.reduce<number>((a, b) => a + b, 0) / 60)
const fence = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\``

/**
 * The stocks section, for a coding tool: short, exact, imperative. Only ever part of the file while the server offers
 * tokenized stocks.
 */
const STOCKS_SECTION = `## Tokenized stocks

This server lets a buyer pay from tokenized stocks they hold on ${STOCK_CHAIN_LABEL}. Nothing above changes: the same
order, the same pay page, the same webhook. There are two different outcomes, and your code must tell them apart.

| | Sold for USDC | Shares as they are |
|---|---|---|
| Who turns it on | Nobody. Every store has it. | The store's owner, in the dashboard. Code cannot. |
| What happens | The buyer sells just enough of a stock for USDC in their own wallet, then pays as usual. | The buyer sends the shares themselves. Nothing is sold. |
| What arrives | USDC on Base, exactly the order's amount. | Shares on ${STOCK_CHAIN_LABEL}, at the same payout address. |
| \`paidWith\` | \`usdc\` | \`stock\` |
| \`received\` | One entry: the USDC transfer. | One entry per holding (at most ${MAX_DIRECT_LEGS}), each with \`priceUsd\`, \`priceAsOf\`, \`valueUsd\`. |
| While the buyer pays | \`status: "open"\` and \`funding: true\` | \`status: "open"\` |
| What the buyer needs | A few cents of ETH on ${STOCK_CHAIN_LABEL}, for the sale's transactions. | A few cents of ETH on ${STOCK_CHAIN_LABEL}, for the transfer. |

Do:

- Fulfil exactly as before, on the verified \`${WEBHOOK_EVENT}\` event or on a read order with \`status: "paid"\`. Paid is paid, whatever arrived.
- Fulfil only an order the store's own system made: look the order's \`id\` (or its \`reference\`) up in the store's own records before shipping.
- Branch the store's RECORDS on \`data.paidWith\`. \`usdc\`: record \`amountUsdc\` of USDC. \`stock\`: record each entry of \`data.received\` (\`symbol\`, \`amountAtomic\`, \`decimals\`, \`valueUsd\`, \`priceAsOf\`, \`txHash\`) and no USDC.
- To label a pay button truthfully, ask the store: \`GET https://www.pantessa.com/api/checkout/store\` with the same header. \`stocks.offered\`: a buyer can pay from tokenized stocks here. \`stocks.shares\`: this store receives the shares themselves. Any answer that is not 200 with JSON (an error, or a web page from a server that does not have this read yet): say nothing about stocks. Keep the answer for about a minute; do not ask on every page view.

Never:

- Never record USDC for an order whose \`paidWith\` is \`stock\`. \`amountUsdc\` is the order's PRICE in dollars. No USDC moved.
- Never treat \`funding: true\` as paid. The order is still \`open\`: keep the goods or the dates held for it, fulfil nothing.
- Never fulfil on anything but a verified paid event, or a read order that says \`status: "paid"\`.
- Never do money maths on a display string. \`amount\` is rounded for people. The exact amount is \`amountAtomic\` with \`decimals\`. \`valueUsd\` is rounded to the cent per holding, so several may differ from \`amountUsdc\` by a cent.
- Never send a field to ask for stocks, shares or a network on an order: there is none. Never try to change the store's setting with the key: it cannot.
- Never treat \`expired\` as final for an order a buyer was paying in shares: a transfer found after the time ran out still makes the order \`paid\`. Its \`received\` entries carry \`late: true\` only when the transfer's block was mined after the order's time ran out.
- Never use \`livemode\` to decide whether a payment arrived or whether to ship. It marks an order made in a test run or on a test server, and no more.
- Never tell a buyer what their shares will be worth, and never write tax or investment advice into the store's pages.

Ask the store:

${fence('sh', STOCKS_SNIPPET_STORE_CURL)}

${fence('json', GUIDE_SAMPLES.store)}

The handler logic, with nothing to install. Call \`onPaid(event)\` from the webhook route above, after the signature check:

${fence('ts', STOCKS_SNIPPET_PAID_HTTP)}

The \`pantessa\` npm package has the same helpers from version ${STOCKS_HELPERS_FROM} (\`paidInShares\`, \`sharesReceived\`,
\`describeReceived\`, \`store.retrieve\`, \`samplePaidEvent\`, \`sampleSharesPaidEvent\`, all from \`pantessa/checkout\`). Run
\`npm view pantessa version\` first. If it answers anything older than ${STOCKS_HELPERS_FROM}, use the code above and do not import them.

An event of an order paid in shares. It is a sample: its ids start \`co_sample\`, the transaction and the token
contracts do not exist, and reading this order back answers 404. Tell a sample by that id. \`onPaid\` above stops
at one before it ships or records anything, so a signed sample posted at a deployed handler answers 200 and does
nothing. Keep that line. To test the records, call \`recordArrived\` with the sample's \`data\` in the store's own tests.

${fence('json', GUIDE_SAMPLES.sharesEvent)}

Test the handler by posting that sample at the store's own webhook, signed with the store's own secret:

${fence('js', STOCKS_SNIPPET_TEST_HTTP)}

Not there: no refund call (the store sends back what it received, from its own wallet), no way to try a share payment
without real shares, no second charge later, no selling of received shares by Pantessa. The buyer needs a little ETH
on ${STOCK_CHAIN_LABEL} for either way, to send shares or to sell them for USDC: a few cents, and under a dollar is plenty.

The full guide: https://www.pantessa.com${STOCKS_GUIDE.path}
`

/** The whole file. `stocks`: the server offers tokenized stocks (lib/checkout/spec stockSourcesOn), read by the route. */
export const checkoutInstallDoc = (stocks: boolean): string => `# Install Pantessa Checkout

${CHECKOUT_AI_PROMPT}

---

## What you are building

A store's server makes an ORDER with its secret key and sends the buyer to the hosted pay page the answer names.
The buyer pays from their own wallet, and the money goes straight to the store's own payout address. Pantessa never
holds it. The store's server learns the order was paid from a signed webhook (\`${WEBHOOK_EVENT}\`), or by reading
the order. A webhook is a request Pantessa's server sends to yours when something happens.

## Environment (server only)

| Name | What it is | Where it comes from |
|---|---|---|
| \`PANTESSA_API_KEY\` | The secret key, starts \`yf_\`. Makes and reads orders. | https://www.pantessa.com/dashboard/keys |
| \`PANTESSA_WEBHOOK_SECRET\` | Signs every webhook, starts \`whsec_\`. Shown once when the store is made. | https://www.pantessa.com/dashboard/checkout |

## Call 1: make an order

\`POST https://www.pantessa.com/api/checkout/orders\`, \`Authorization: Bearer $PANTESSA_API_KEY\`, a JSON body:

| Field | Required | What it takes |
|---|---|---|
| \`amount\` | yes | At most two decimals, \`"120.50"\`. Between ${n(MIN_ORDER_CENTS / 100)} and ${n(MAX_ORDER_CENTS / 100)} dollars of USDC. |
| \`currency\` | yes | \`"USD"\` or \`"EUR"\`. A euro amount is converted when the order is made. |
| \`successUrl\` | yes | https. A paid buyer is sent here with \`?order=<id>\` added. |
| \`cancelUrl\` | no | https. The way back for a buyer who does not pay. |
| \`reference\` | no | Your own id, up to ${REFERENCE_MAX} characters. Comes back on the order and the webhook. |
| \`description\` | no | One line of plain text the buyer reads on the pay page: what the payment is for. At most ${ORDER_DESCRIPTION_MAX} characters. |
| \`metadata\` | no | A flat object, up to ${METADATA_MAX_KEYS} keys, ${n(METADATA_MAX_CHARS)} characters. The buyer never sees it. |
| \`expiresInSeconds\` | no | ${MIN_LIFETIME_SECONDS} to ${MAX_LIFETIME_SECONDS}, default ${DEFAULT_LIFETIME_SECONDS}. |

The answer is 201 with \`{ id, url, amountUsdc, expiresAt, status, livemode, description }\`. Redirect the buyer to \`url\` (303).
There is no field for a receiving address: every order is paid to the store's payout address.

${fence('sh', SNIPPET_CURL_ORDER)}

## Call 2: read an order

\`GET https://www.pantessa.com/api/checkout/orders/<id>\` with the same header. \`status\` is \`open\`, \`processing\`,
\`paid\`, \`expired\` or \`failed\`. A paid order carries \`txHash\`, \`payer\`, \`paidWith\`${stocks ? ' (\`usdc\` or \`stock\`)' : ''} and
\`received\` (what arrived). Use it on the thank-you page, and as the record if a webhook is lost.

${fence('sh', SNIPPET_CURL_READ)}

## The webhook

Pantessa POSTs JSON to the store's webhook URL, with these headers:

- \`X-Pantessa-Signature: t=<unix seconds>,v1=<hex>\`, where v1 is HMAC-SHA256 of \`<t>.<raw body>\` under the webhook secret.
- \`X-Pantessa-Event: checkout.order.paid\`
- \`X-Pantessa-Delivery: evt_<order id>\`, the same on every retry.

The body: \`{ "id": "evt_co_...", "type": "checkout.order.paid", "created": "...", "data": { "id", "reference",
"metadata", "amountUsdc", "displayAmount", "displayCurrency", "network", "payer", "txHash", "paidWith", "received",
"paidAt", "livemode" } }\`. Answer any 2xx. Anything else is retried, in up to ${WEBHOOK_ROUND_GAPS_MIN.length} rounds over about ${HOURS} hours; after
that, read the order.

Check the signature on the RAW body, before parsing it:

${fence('ts', SNIPPET_VERIFY)}

## Next.js (App Router)

${fence('ts', SNIPPET_NEXT_PAY)}

${fence('ts', SNIPPET_NEXT_WEBHOOK)}

${fence('tsx', SNIPPET_NEXT_THANKS)}

## Express

${fence('js', SNIPPET_EXPRESS)}

## No code at all: a pay link

A store that has no server can make a pay link on https://www.pantessa.com/dashboard/checkout and send it to anyone
(\`https://www.pantessa.com/pay/l/<id>\`). It carries a fixed price. The webhook works the same way for a link.

${stocks ? `${STOCKS_SECTION}\n` : ''}## Mistakes to avoid

- **Parsing the body before the check.** \`request.json()\`, \`express.json()\` or any body parser changes the bytes, and
  the signature no longer matches. Read the raw text, verify, then \`JSON.parse\`.
- **Trusting the return page.** Anyone can open \`successUrl?order=...\`. Fulfil on the verified webhook, or after reading
  the order and seeing \`status: "paid"\`. Either way, check that its \`reference\` is the one you made for this
  buyer, and fulfil each order id once: an old paid order's id can be pasted onto the return address.
- **Putting a secret in the browser.** Both secrets stay on the server. Never in client code, a public env var
  (\`NEXT_PUBLIC_...\`, \`VITE_...\`) or the page.
- **Fulfilling twice.** A webhook can arrive more than once. Record \`event.id\` and do the work once.
- **Taking the price from the browser.** The server prices the cart and makes the order.
- **Refusing an event type you do not know.** Answer 2xx to every verified event; act only on the ones you handle.
- **Inventing fields.** There is no field for the address to be paid, no test-mode flag on a call, and no refund call.
  On pantessa.com every order is real; the smallest is ${n(MIN_ORDER_CENTS / 100)} dollar.

Full reference: https://www.pantessa.com/docs/checkout
`

/** The file as a server that does not offer tokenized stocks serves it. */
export const CHECKOUT_INSTALL_DOC = checkoutInstallDoc(false)
