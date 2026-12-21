// app/checkout/install-doc.ts: the whole of /checkout/install.md. An AI coding tool is pointed at this one file, so it
// must be enough alone: the env names, the two calls, the webhook check, the event, and the mistakes to avoid. The code
// is app/checkout/snippets.ts, the same code /checkout and /docs/checkout show. No stock words here: the file is static
// and cannot follow the server's switch, and an integration is the same whatever the buyer pays with.
import { DEFAULT_LIFETIME_SECONDS, MAX_LIFETIME_SECONDS, MAX_ORDER_CENTS, METADATA_MAX_CHARS, METADATA_MAX_KEYS, MIN_LIFETIME_SECONDS, MIN_ORDER_CENTS, REFERENCE_MAX, WEBHOOK_EVENT, WEBHOOK_ROUND_GAPS_MIN } from '@/lib/checkout/spec'
import { ORDER_DESCRIPTION_MAX } from '@/lib/checkout/description'
import { CHECKOUT_AI_PROMPT } from './copy'
import { SNIPPET_CURL_ORDER, SNIPPET_CURL_READ, SNIPPET_EXPRESS, SNIPPET_NEXT_PAY, SNIPPET_NEXT_THANKS, SNIPPET_NEXT_WEBHOOK, SNIPPET_VERIFY } from './snippets'

const n = (x: number) => x.toLocaleString('en-US')
const HOURS = Math.round(WEBHOOK_ROUND_GAPS_MIN.reduce<number>((a, b) => a + b, 0) / 60)
const fence = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\``

export const CHECKOUT_INSTALL_DOC = `# Install Pantessa Checkout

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
\`paid\`, \`expired\` or \`failed\`. A paid order carries \`txHash\`, \`payer\`, \`paidWith\` (\`usdc\` or \`stock\`) and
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

## Mistakes to avoid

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
