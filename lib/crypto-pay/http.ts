// lib/crypto-pay/http.ts — the x402 wire, for a Next route handler (2026-12-15).
//
// x402 v2 over HTTP: the challenge is a 402 whose body is the PaymentRequired JSON and whose PAYMENT-REQUIRED header is
// the same thing in base64; the payer retries with a PAYMENT-SIGNATURE header; a settled answer carries
// PAYMENT-RESPONSE. These doors answer any origin on purpose: the payment signature is the proof, and no cookie is read.
import { NextResponse } from 'next/server'
import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from '@x402/core/http'
import type { PaymentRequired, SettleResponse } from '@x402/core/types'
import { SITE_URL } from '@/lib/site-url'
import type { Resource } from './accept'
import { SERVICE } from './discovery'

const NO_STORE = { 'cache-control': 'no-store' }

export const json = (body: unknown, status: number, headers: Record<string, string> = {}) => NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } })

/** The payment a request carries: the decoded payload, null when it carries none, 'bad' when the header is not a payment. */
export function paymentOf(req: Request): unknown | null | 'bad' {
  const header = req.headers.get('payment-signature')
  if (!header) return null
  if (header.length > 16_384) return 'bad'
  try {
    return decodePaymentSignatureHeader(header)
  } catch {
    return 'bad'
  }
}

/** The 402. */
export function challenge(required: PaymentRequired): NextResponse {
  return json(required, 402, { 'PAYMENT-REQUIRED': encodePaymentRequiredHeader(required) })
}

/** A settlement as the payer may see it: without the facilitator's sidechannel, which is this server's alone. */
export function forPayer(settle: SettleResponse): SettleResponse {
  const { extensionResponses: _private, ...rest } = settle
  return rest
}

/** The header a settled answer carries. */
export function receipt(settle: SettleResponse | undefined): Record<string, string> {
  if (!settle) return {}
  try {
    // The facilitator's sidechannel (its verdict on the catalog listing) is for this server only, never the payer.
    return { 'PAYMENT-RESPONSE': encodePaymentResponseHeader(forPayer(settle)) }
  } catch {
    return {}
  }
}

/** The resource a challenge names: always the canonical site's address of this path, never the Host a request claimed. */
export function resourceFor(path: string, description: string): Resource {
  return { url: `${SITE_URL}${path}`, description, mimeType: 'application/json', serviceName: SERVICE.serviceName, tags: [...SERVICE.tags], iconUrl: SERVICE.iconUrl }
}

/** The path the MCP server answers on (streamable HTTP). */
export const MCP_PATH = '/api/x402/mcp'

/**
 * The resource an MCP tool's challenge names: the SERVER's address, the same for every tool. A catalog tells the
 * tools apart by the tool name in the discovery block (the Bazaar's key is the pair), and it has to be an address
 * an indexer can call.
 */
export function mcpResourceFor(description: string): Resource {
  return resourceFor(MCP_PATH, description)
}

/** What the Bazaar extension reads to stamp the HTTP method on a discovery block. */
export function transportFor(req: Request, path: string): unknown {
  const url = `${SITE_URL}${path}`
  return {
    method: req.method,
    path,
    adapter: {
      getHeader: (name: string) => req.headers.get(name) ?? undefined,
      getMethod: () => req.method,
      getPath: () => path,
      getUrl: () => url,
      getAcceptHeader: () => req.headers.get('accept') ?? '',
      getUserAgent: () => req.headers.get('user-agent') ?? '',
    },
  }
}

/** A small JSON object body, or null. These doors take a few short fields at most. */
export async function bodyOf(req: Request): Promise<Record<string, unknown> | null> {
  let text: string
  try {
    text = await req.text()
  } catch {
    return null
  }
  if (!text.trim()) return {}
  if (text.length > 4096) return null
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}
