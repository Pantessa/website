// /api/x402/mcp — Called it for agents, over MCP (Streamable HTTP), paid per call with x402 (lib/crypto-pay).
//
// Four tools:
//   pantessa_prices     free   what a scan and the answer pack cost, and whether the paid door is open
//   called_it_record    free   the record already plotted for a handle on a market (public on the site too)
//   called_it_scan      paid   scan a handle on a market; a record scanned in the last day comes back free
//   buy_answers         paid   the answer pack, added to the paying wallet
//
// THE PAYMENT RIDES IN `_meta`, the way x402's MCP transport does it (the same wire as the `@x402/mcp` package, which
// this file does not use: its wrapper runs the tool BEFORE it settles, and here the payment must settle first, since
// it becomes the answers the scan then spends):
//   · an unpaid call answers isError with the PaymentRequired challenge as structuredContent (and as text);
//   · the client calls again with the signed payment in params._meta["x402/payment"];
//   · a settled answer carries the settlement in _meta["x402/payment-response"].
// The same two functions serve POST /api/x402/scan and /api/x402/answers (lib/crypto-pay/doors), so the HTTP door and
// this one can never drift. No tool here reads a cookie or a session: the wallet is whoever signed the payment.
import { NextRequest, NextResponse } from 'next/server'
import { createMcpHandler } from 'mcp-handler'
import { z } from 'zod'
import { readRecord } from '@/lib/called-it/record'
import { ANSWERS_DESCRIPTION, SCAN_DESCRIPTION, answersMcpDiscovery, scanMcpDiscovery } from '@/lib/crypto-pay/discovery'
import { buyAnswers, paidScan, payOptions, priceList, type DoorAnswer } from '@/lib/crypto-pay/doors'
import { facilitatorChoice } from '@/lib/crypto-pay/facilitator'
import { networkOf } from '@/lib/crypto-pay/spec'
import { isInternalRun } from '@/lib/internal-run'
import { connectionKey } from '@/lib/called-it/connection'
import { bumpAndCheckCryptoPay, clientIpFrom } from '@/lib/turn-limits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** x402's MCP transport keys (the `@x402/mcp` package's MCP_PAYMENT_META_KEY and MCP_PAYMENT_RESPONSE_META_KEY). */
const PAYMENT_META = 'x402/payment'
const PAYMENT_RESPONSE_META = 'x402/payment-response'

const SCAN_TOOL = 'called_it_scan'
const ANSWERS_TOOL = 'buy_answers'

type Extra = { _meta?: Record<string, unknown>; requestInfo?: { headers?: Record<string, string | string[] | undefined> } } | undefined

/** The payment a tool call carries, or null. Only an object is a payment; the facilitator decides the rest. */
function paymentIn(extra: unknown): unknown | null {
  const p = (extra as Extra)?._meta?.[PAYMENT_META]
  return p && typeof p === 'object' ? p : null
}

const internalOf = (extra: unknown) => isInternalRun((extra as Extra)?.requestInfo?.headers ?? null)

const text = (payload: unknown) => [{ type: 'text' as const, text: JSON.stringify(payload) }]

/** A door's answer as a tool result: the challenge, a refusal, or the result with its settlement. */
function toolResult(a: DoorAnswer) {
  if (a.required) return { structuredContent: a.required as unknown as Record<string, unknown>, content: text(a.required), isError: true }
  const meta = a.settle ? { _meta: { [PAYMENT_RESPONSE_META]: a.settle as unknown as Record<string, unknown> } } : {}
  return { content: text(a.body), ...(a.http >= 400 ? { isError: true } : {}), ...meta }
}

async function guarded(run: () => Promise<ReturnType<typeof toolResult>>) {
  try {
    return await run()
  } catch {
    return { content: text({ status: 'refused', reason: 'The call failed before anything was charged. Try again in a moment.' }), isError: true }
  }
}

const HANDLE = z.string().min(1).max(32).describe('The X handle, with or without the @. 1 to 15 letters, numbers or underscores.')
const SYM = z.string().min(1).max(24).describe('The market by its ticker, like BTC, ETH, SOL or AAPL.')

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      'pantessa_prices',
      {
        title: 'What a scan costs',
        description: 'What a Called it scan and the answer pack cost, the network they are paid on, and whether the paid door is open on this server. Free.',
        inputSchema: {},
      },
      async () => ({
        content: text({
          open: facilitatorChoice().kind !== 'none',
          pay: 'x402 v2, USDC or USDT by EIP-3009 authorization, carried in _meta["x402/payment"]',
          network: networkOf(),
          tokens: payOptions(),
          scan: priceList().scan,
          pack: priceList().answers,
          note: 'One answer is the unit. A scan costs the answers shown; a wallet that already holds them pays nothing. `tokens` lists what this server takes: USDC always, USDT on Arbitrum where it is switched on, both by the same EIP-3009 authorization. A record scanned in the last day is free to read.',
        }),
      }),
    )

    server.registerTool(
      'called_it_record',
      {
        title: 'Read a Called it record',
        description:
          'The record already plotted for an X handle on one market: each call the account made, judged by what the price did next (called it, missed, no real move, too early to say), hits and misses together. Free. If nobody has scanned the pair yet, it says so; use called_it_scan to scan it.',
        inputSchema: { handle: HANDLE, sym: SYM },
      },
      async ({ handle, sym }) =>
        guarded(async () => {
          const { http, body } = await readRecord({ handle, symbol: sym, side: undefined, requester: 'ip:x402' })
          return toolResult({ http, body: body as unknown as Record<string, unknown> })
        }),
    )

    server.registerTool(
      SCAN_TOOL,
      {
        title: 'Scan a handle on a market',
        description: `${SCAN_DESCRIPTION} The first call answers with the x402 payment challenge; call again with the signed payment in _meta["x402/payment"]. A scan that can be known not to run is refused before any payment is taken; one that fails after it leaves its answers on the paying wallet. Each signed payment is good for one call.`,
        inputSchema: { handle: HANDLE, sym: SYM },
      },
      async ({ handle, sym }, extra) =>
        guarded(async () =>
          toolResult(await paidScan({ handle, sym, startedAt: Date.now(), payment: paymentIn(extra), resource: { url: `mcp://tool/${SCAN_TOOL}`, description: SCAN_DESCRIPTION, mimeType: 'application/json' }, internal: internalOf(extra), extensions: scanMcpDiscovery(SCAN_TOOL) })),
        ),
    )

    server.registerTool(
      ANSWERS_TOOL,
      {
        title: 'Buy answers',
        description: `${ANSWERS_DESCRIPTION} The first call answers with the x402 payment challenge; call again with the signed payment in _meta["x402/payment"].`,
        inputSchema: {},
      },
      async (_args, extra) =>
        guarded(async () => toolResult(await buyAnswers({ payment: paymentIn(extra), resource: { url: `mcp://tool/${ANSWERS_TOOL}`, description: ANSWERS_DESCRIPTION, mimeType: 'application/json' }, internal: internalOf(extra), extensions: answersMcpDiscovery(ANSWERS_TOOL) }))),
    )
  },
  {},
  { basePath: '/api/x402' },
)

// Tool calls (POST) ride the crypto pay doors' hourly fence per connection (the /64 for IPv6, like the scan route).
// GET and DELETE (the stream and its cancel) pass through. Loopback is exempt and a limiter hiccup fails open, like
// the HTTP doors. ONE message per POST: a JSON-RPC batch would carry many tool calls (each a facilitator check)
// through the fence as one, so a batch is refused (review 2026-12-15).
async function limitedPost(req: NextRequest): Promise<Response> {
  if (await bumpAndCheckCryptoPay(connectionKey(clientIpFrom(req.headers)))) {
    return NextResponse.json({ error: 'Too many calls from this connection in the last hour. Nothing was charged. Try again within the hour.' }, { status: 429 })
  }
  let first = ''
  try {
    first = (await req.clone().text()).trimStart().slice(0, 1)
  } catch {
    first = ''
  }
  if (first === '[') return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Send one JSON-RPC message per request: batches are not taken here.' } }, { status: 400 })
  return handler(req)
}

export { handler as GET, limitedPost as POST, handler as DELETE }
