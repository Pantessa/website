// app/docs/checkout/stocks/snippets.ts: every code sample of the tokenized-stocks guide (/docs/checkout/stocks) and of
// the stocks section of /checkout/install.md, as strings in ONE file, so each can be compiled and run by a check.
//
// Two kinds, said on each entry of STOCKS_SNIPPETS:
//   · needs 'nothing': plain HTTP and node:crypto. Works with any version of anything. A TypeScript one compiles
//     alone under `strict` (what the reader must write themselves is a `declare function` at its foot).
//   · needs 'pantessa@1.4.0': the same logic with the helpers `pantessa/checkout` has from 1.4.0. The guide shows each
//     of these BESIDE its 'nothing' twin, never alone.
//
// The no-helper functions carry the helpers' own names (paidInShares, sharesReceived) on purpose: a reader who later
// installs the package deletes their copy and changes one import.

/** Any server: ask the store what it takes. The answer's JSON is drawn on the page from the server's own sample. */
export const STOCKS_SNIPPET_STORE_CURL = `curl -s https://www.pantessa.com/api/checkout/store \\
  -H "authorization: Bearer $PANTESSA_API_KEY"`

/** Ask the store, with fetch. Server only: it sends the secret key. */
export const STOCKS_SNIPPET_STORE_HTTP = `// lib/pantessa-store.ts: ask your own store what it takes. Server only: it sends the secret key.
export interface StoreStocks {
  /** This server lets a buyer pay from tokenized stocks at all. */
  offered: boolean
  /** Your store receives shares as they are. False: shares are sold and you receive USDC. */
  shares: boolean
}

// Keep the answer for about a minute on your side. Do not ask on every page view.
export async function storeStocks(): Promise<StoreStocks> {
  const res = await fetch('https://www.pantessa.com/api/checkout/store', {
    headers: { authorization: \`Bearer \${process.env.PANTESSA_API_KEY}\` },
    cache: 'no-store',
  })
  // Anything but a clean answer: say nothing about stocks on your page. That covers an error, and a server
  // that answers this address with a web page because it does not have the read yet.
  if (!res.ok) return { offered: false, shares: false }
  const store = (await res.json().catch(() => null)) as { stocks?: { offered?: unknown; shares?: unknown } } | null
  return { offered: store?.stocks?.offered === true, shares: store?.stocks?.shares === true }
}

/** The words for your pay button and the line under it. Change the wording, keep the three cases. */
export function payWords(s: StoreStocks): { button: string; note: string } {
  if (!s.offered) return { button: 'Pay from your crypto wallet', note: 'We receive USDC.' }
  if (!s.shares) return { button: 'Pay with crypto or tokenized stocks', note: 'Stocks are sold for USDC in your own wallet. We receive USDC.' }
  return { button: 'Pay with crypto or tokenized stocks', note: 'Stocks are sent to us as they are. Nothing is sold.' }
}`

/** The same read with the package. */
export const STOCKS_SNIPPET_STORE_SDK = `// The same read with pantessa 1.4.0 or later.
import { CheckoutError, createCheckout } from 'pantessa/checkout'

const checkout = createCheckout({ apiKey: process.env.PANTESSA_API_KEY! })

export async function storeStocks(): Promise<{ offered: boolean; shares: boolean }> {
  try {
    return (await checkout.store.retrieve()).stocks
  } catch (err) {
    // A server that does not have this read yet answers not_found: say nothing about stocks.
    if (err instanceof CheckoutError && err.code === 'not_found') return { offered: false, shares: false }
    throw err
  }
}`

/** The heart of the guide: what to do with a paid order, whatever arrived. No package. */
export const STOCKS_SNIPPET_PAID_HTTP = `// lib/pantessa-paid.ts: what to do with a paid order, whatever it was paid with. Nothing to install.
// \`data\` is event.data of a VERIFIED checkout.order.paid webhook. A paid order read with your key has the same fields.

export interface Received {
  symbol: string
  /** The token's contract. */
  token: string
  decimals: number
  /** Exact, in the token's smallest unit. Do sums on this one. */
  amountAtomic: string
  /** For people to read. Never do sums on it. */
  amount: string
  chain: string
  chainId: number | null
  txHash: string | null
  /** Shares only: the price one share was valued at, when that price was read, and what the shares were worth at it. */
  priceUsd?: number
  priceAsOf?: string
  valueUsd?: number
}

export interface PaidData {
  id: string
  reference: string | null
  /** The order's PRICE in dollars. When paidWith is 'stock' it is not what arrived. */
  amountUsdc: string
  paidWith?: 'usdc' | 'stock' | null
  received?: Received[] | null
}

export type ShareReceived = Received & { priceUsd: number; priceAsOf: string; valueUsd: number }

/** True when the store was sent shares as they are. Then no USDC moved. */
export const paidInShares = (data: PaidData): boolean => data.paidWith === 'stock'

/** The shares that arrived, each with the price it was valued at. Empty unless the order was paid in shares. */
export function sharesReceived(data: PaidData): ShareReceived[] {
  if (!paidInShares(data) || !Array.isArray(data.received)) return []
  return data.received.filter(
    (r): r is ShareReceived => typeof r.priceUsd === 'number' && typeof r.priceAsOf === 'string' && typeof r.valueUsd === 'number',
  )
}

/** One line for a log or an email. Never for sums. */
export function whatArrived(data: PaidData): string {
  if (!paidInShares(data)) return \`\${data.amountUsdc} USDC\`
  const shares = sharesReceived(data)
  if (shares.length === 0) return 'shares (read received on the order)'
  const cents = shares.reduce((sum, s) => sum + Math.round(s.valueUsd * 100), 0)
  return \`\${shares.map((s) => \`\${s.amount} \${s.symbol}\`).join(' + ')} (worth $\${(cents / 100).toFixed(2)})\`
}

/** Call this from your webhook, after the signature check. */
export async function onPaid(event: { id: string; data: PaidData }): Promise<void> {
  const { data } = event
  // A sample event is not a payment: its order id starts co_sample. Answer 200; ship nothing, record nothing.
  if (data.id.startsWith('co_sample')) return

  // 1. Fulfil. Paid is paid, whatever arrived. event.id is the same on every retry: do the work once.
  // Your fulfilOnce ships only an order your own system made: it looks the order up in your own records first.
  await fulfilOnce(event.id, data.reference)

  // 2. Record what ARRIVED.
  await recordArrived(data)
}

/** Write down what ARRIVED for a paid order. Your own tests call this one with a sample event's data. */
export async function recordArrived(data: PaidData): Promise<void> {
  if (paidInShares(data)) {
    // Shares arrived on Robinhood Chain. data.amountUsdc is the order's price: no USDC moved, so book none.
    for (const s of sharesReceived(data)) {
      await recordShares({
        orderId: data.id,
        symbol: s.symbol,
        token: s.token,
        chainId: s.chainId,
        sharesAtomic: s.amountAtomic, // exact: divide by 10 ** s.decimals to read it as shares
        decimals: s.decimals,
        priceUsd: s.priceUsd,
        priceAsOf: s.priceAsOf,
        valueUsd: s.valueUsd,
        txHash: s.txHash,
      })
    }
  } else {
    // USDC arrived on Base: exactly the order's amount.
    await recordUsdc({ orderId: data.id, usdc: data.amountUsdc, txHash: data.received?.[0]?.txHash ?? null })
  }
}

// Your own code:
declare function fulfilOnce(eventId: string, reference: string | null): Promise<void>
declare function recordShares(line: {
  orderId: string
  symbol: string
  token: string
  chainId: number | null
  sharesAtomic: string
  decimals: number
  priceUsd: number
  priceAsOf: string
  valueUsd: number
  txHash: string | null
}): Promise<void>
declare function recordUsdc(line: { orderId: string; usdc: string; txHash: string | null }): Promise<void>`

/** Where the function above is called from: the Next.js webhook of /docs/checkout, one line changed. */
export const STOCKS_SNIPPET_ROUTE_HTTP = `// app/api/pantessa/webhook/route.ts: the webhook from the quickstart, with one line changed.
import { signedByPantessa } from '@/lib/pantessa' // the check from /docs/checkout
import { onPaid } from '@/lib/pantessa-paid' // the file above

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const raw = await request.text() // the RAW body. Never request.json() before the check.
  if (!signedByPantessa(request.headers.get('x-pantessa-signature'), raw, process.env.PANTESSA_WEBHOOK_SECRET!)) {
    return new Response('signature not verified', { status: 400 })
  }
  const event = JSON.parse(raw)
  if (event.type === 'checkout.order.paid') await onPaid(event)
  return new Response('ok') // any 2xx ends the retries. Answer 2xx to event types you do not handle.
}`

/** The same handler with the package's helpers. */
export const STOCKS_SNIPPET_PAID_SDK = `// app/api/pantessa/webhook/route.ts: the same handler with pantessa 1.4.0 or later.
import { describeReceived, nextWebhookHandler, paidInShares, sharesReceived, usdcReceived } from 'pantessa/checkout'

export const runtime = 'nodejs'

export const POST = nextWebhookHandler({
  secret: process.env.PANTESSA_WEBHOOK_SECRET,
  // Called for a verified checkout.order.paid only. event.id is the same on every retry: do the work once.
  onPaid: async (event) => {
    const { data } = event
    // A sample event is not a payment: its order id starts co_sample. Answer 200; ship nothing, record nothing.
    if (data.id.startsWith('co_sample')) return

    // Your fulfilOnce ships only an order your own system made: it looks the order up in your own records first.
    await fulfilOnce(event.id, data.reference) // paid is paid, whatever arrived
    console.log('paid', data.id, describeReceived(event)) // a line for a log or an email, never for sums

    if (paidInShares(event)) {
      // Shares arrived on Robinhood Chain. data.amountUsdc is the order's price: no USDC moved, so book none.
      for (const s of sharesReceived(event)) {
        await recordShares({
          orderId: data.id,
          symbol: s.symbol,
          token: s.token,
          chainId: s.chainId,
          sharesAtomic: s.amountAtomic,
          decimals: s.decimals,
          priceUsd: s.priceUsd,
          priceAsOf: s.priceAsOf,
          valueUsd: s.valueUsd,
          txHash: s.txHash,
        })
      }
    } else {
      // USDC arrived on Base. usdcReceived reads it from \`received\`.
      await recordUsdc({ orderId: data.id, usdc: usdcReceived(event).amount, txHash: data.txHash })
    }
  },
})

// Your own code:
declare function fulfilOnce(eventId: string, reference: string | null): Promise<void>
declare function recordShares(line: {
  orderId: string
  symbol: string
  token: string
  chainId: number | null
  sharesAtomic: string
  decimals: number
  priceUsd: number
  priceAsOf: string
  valueUsd: number
  txHash: string | null
}): Promise<void>
declare function recordUsdc(line: { orderId: string; usdc: string; txHash: string | null }): Promise<void>`

/** Try the handler with no package: sign a saved sample event with the store's own secret and post it. */
export const STOCKS_SNIPPET_TEST_HTTP = `// send-sample.mjs: post a sample event at your OWN webhook, signed with your own secret.
//   PANTESSA_WEBHOOK_SECRET=whsec_... node send-sample.mjs share-paid.json http://localhost:3000/api/pantessa/webhook
// share-paid.json is the share-paid event from this page, saved as a file.
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

const [file, url] = process.argv.slice(2)
const raw = readFileSync(file, 'utf8')
const t = Math.floor(Date.now() / 1000)
const v1 = createHmac('sha256', process.env.PANTESSA_WEBHOOK_SECRET).update(\`\${t}.\${raw}\`).digest('hex')

const res = await fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-pantessa-signature': \`t=\${t},v1=\${v1}\` },
  body: raw,
})
console.log(res.status, JSON.parse(raw).data.paidWith) // 200 stock: your handler verified it, and did nothing with a sample`

/** The same test with the package's sample events. */
export const STOCKS_SNIPPET_TEST_SDK = `// send-samples.mts: the same test with pantessa 1.4.0 or later. One event paid in USDC, one paid in shares.
//   PANTESSA_WEBHOOK_SECRET=whsec_... npx tsx send-samples.mts
// Keep the .mts ending: the file waits at its top level, which a plain .ts file in a CommonJS project cannot.
import { samplePaidEvent, sampleSharesPaidEvent, signWebhookPayload } from 'pantessa/checkout'

const url = 'http://localhost:3000/api/pantessa/webhook' // your OWN webhook
const secret = process.env.PANTESSA_WEBHOOK_SECRET!

for (const event of [samplePaidEvent(), sampleSharesPaidEvent()]) {
  const raw = JSON.stringify(event)
  const signature = await signWebhookPayload(raw, secret, Math.floor(Date.now() / 1000))
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-pantessa-signature': signature },
    body: raw,
  })
  console.log(event.data.paidWith, res.status) // usdc 200, then stock 200: verified, and nothing done with a sample
}`

/** Look at what arrived without Pantessa: one read of the token's balance at the payout address. */
export const STOCKS_SNIPPET_BALANCE = `// Read a share balance yourself: one call to any RPC endpoint of Robinhood Chain (chain id 4663). No library.
export async function shareBalance(rpcUrl: string, token: string, holder: string): Promise<bigint> {
  // balanceOf(address): the selector, then the address padded to 32 bytes.
  const data = '0x70a08231' + holder.toLowerCase().replace(/^0x/, '').padStart(64, '0')
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: token, data }, 'latest'] }),
  })
  const answer = (await res.json()) as { result?: string }
  if (!answer.result || answer.result === '0x') throw new Error('The balance could not be read.')
  return BigInt(answer.result) // in the token's smallest unit: divide by 10 ** decimals to read it as shares
}

// token and decimals are on each entry of \`received\`; holder is your payout address.`

export interface StocksSnippet {
  /** The export's name in this file. */
  name: string
  /** The file name a reader would save it as: its extension says how to compile or run it. */
  file: string
  lang: 'sh' | 'ts' | 'js'
  /** 'nothing': plain HTTP. 'pantessa@1.4.0': needs the package at that version or later. */
  needs: 'nothing' | 'pantessa@1.4.0'
  /** Files of the reader's own project it imports, and which snippet each one is. */
  imports?: Record<string, string>
  code: string
}

/** Every snippet above, by name. A check walks this list; the page and install.md draw from the same strings. */
export const STOCKS_SNIPPETS: readonly StocksSnippet[] = [
  { name: 'STOCKS_SNIPPET_STORE_CURL', file: 'store.sh', lang: 'sh', needs: 'nothing', code: STOCKS_SNIPPET_STORE_CURL },
  { name: 'STOCKS_SNIPPET_STORE_HTTP', file: 'pantessa-store.ts', lang: 'ts', needs: 'nothing', code: STOCKS_SNIPPET_STORE_HTTP },
  { name: 'STOCKS_SNIPPET_STORE_SDK', file: 'pantessa-store-sdk.ts', lang: 'ts', needs: 'pantessa@1.4.0', code: STOCKS_SNIPPET_STORE_SDK },
  { name: 'STOCKS_SNIPPET_PAID_HTTP', file: 'pantessa-paid.ts', lang: 'ts', needs: 'nothing', code: STOCKS_SNIPPET_PAID_HTTP },
  { name: 'STOCKS_SNIPPET_ROUTE_HTTP', file: 'webhook-route.ts', lang: 'ts', needs: 'nothing', imports: { '@/lib/pantessa': 'SNIPPET_VERIFY in app/checkout/snippets.ts', '@/lib/pantessa-paid': 'STOCKS_SNIPPET_PAID_HTTP' }, code: STOCKS_SNIPPET_ROUTE_HTTP },
  { name: 'STOCKS_SNIPPET_PAID_SDK', file: 'webhook-route-sdk.ts', lang: 'ts', needs: 'pantessa@1.4.0', code: STOCKS_SNIPPET_PAID_SDK },
  { name: 'STOCKS_SNIPPET_TEST_HTTP', file: 'send-sample.mjs', lang: 'js', needs: 'nothing', code: STOCKS_SNIPPET_TEST_HTTP },
  { name: 'STOCKS_SNIPPET_TEST_SDK', file: 'send-samples.mts', lang: 'ts', needs: 'pantessa@1.4.0', code: STOCKS_SNIPPET_TEST_SDK },
  { name: 'STOCKS_SNIPPET_BALANCE', file: 'share-balance.ts', lang: 'ts', needs: 'nothing', code: STOCKS_SNIPPET_BALANCE },
]
