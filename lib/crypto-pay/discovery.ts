// lib/crypto-pay/discovery.ts — what a paid call says about itself to an agent that has never seen it (2026-12-15).
//
// The block rides in every x402 challenge (the Bazaar extension). Coinbase's facilitator indexes a resource after its
// first real settlement, so these words are how an agent searching "who called it on X" finds the call. Words only:
// no number here is a price (the challenge carries the price), and nothing promises a result.
//
// WHAT A CATALOG READS (Coinbase's seller guide and specs/extensions/bazaar.md, read 2026-12-15):
//   · resource.description   what the call does and when to use it, in plain words, 500 characters at most (the CDP
//                            facilitator refuses a verify or settle past that). It DESCRIBES; it never instructs
//                            the reader, or the metadata screen drops the listing.
//   · resource.serviceName   printable ASCII, 32 at most · resource.tags  5 at most, each ASCII, 32 at most ·
//     resource.iconUrl       an absolute https address of a PNG/JPG/WebP/GIF (never SVG).
//   · the example input      the indexer CALLS the resource with it and lists the call only if the answer is a 402.
//                            So the example names a pair this door can always scan, and an unpaid call is always
//                            answered with the challenge (lib/crypto-pay/doors paidScan).
//   · an MCP tool            resource.url is the SERVER's address; the tool is told apart by toolName. The indexer
//                            passes info.input.example as the tool's arguments.
import { declareDiscoveryExtension } from '@x402/extensions/bazaar'

export const SCAN_DESCRIPTION =
  'Pantessa Called it: read a public X account\'s posts about one market (crypto or a tokenized stock) and judge each call by what the price did next: called it, missed, no real move, or too early to say. Returns the full record, hits and misses. A record scanned in the last day is not charged. Paid in USDC on Base, or in USDT on Arbitrum when the challenge offers it; if the paying wallet already holds enough Pantessa answers they are spent instead and no payment is taken.'

export const ANSWERS_DESCRIPTION =
  'Buy Pantessa answers with USDC on Base (or USDT on Arbitrum when the challenge offers it): the credit that pays for Called it scans and AI answers on pantessa.com. The answers are added to the wallet that pays and never expire.'

/**
 * The service every resource here belongs to, as a catalog draws it. Literals on purpose: the icon must be a public
 * https address (a localhost one is dropped), so it never follows NEXT_PUBLIC_SITE_URL.
 */
export const SERVICE = {
  serviceName: 'Pantessa',
  tags: ['called-it', 'x-posts', 'market-calls', 'crypto', 'stocks'],
  iconUrl: 'https://www.pantessa.com/brand/cut-p/png/pantessa-avatar-400.png',
} as const satisfies { serviceName: string; tags: readonly string[]; iconUrl: string }

/** Where to read more, for the routes' own GET answers. The site's code is public. */
export const ABOUT = {
  service: SERVICE.serviceName,
  mcp: 'https://www.pantessa.com/api/x402/mcp',
  pricing: 'https://www.pantessa.com/pricing',
  source: 'https://github.com/Pantessa/website',
  contact: 'hello@pantessa.com',
} as const

/** The pair the examples name: a public account with a long record on one market, which this door can always scan. */
export const SCAN_EXAMPLE = { handle: 'saylor', sym: 'BTC' } as const

const SCAN_INPUT_SCHEMA = {
  properties: {
    handle: { type: 'string', description: 'The X handle, without the @. 1 to 15 letters, numbers or underscores.' },
    sym: { type: 'string', description: 'The market by its ticker, like BTC, ETH, SOL or AAPL.' },
  },
  required: ['handle', 'sym'],
}

/** The shape of a scan's answer, in the few fields every answer carries. The record itself is longer. */
const SCAN_OUTPUT = {
  example: { status: 'ready', handle: SCAN_EXAMPLE.handle, symbol: SCAN_EXAMPLE.sym, page: `/x/${SCAN_EXAMPLE.handle}/${SCAN_EXAMPLE.sym}`, payment: { charged_usd: 4, paid_in: 'USDC' } },
}

const ANSWERS_OUTPUT = { example: { status: 'paid', answers: 1000, payment: { charged_usd: 10, paid_in: 'USDC' } } }

function safe(build: () => Record<string, unknown>): Record<string, unknown> | undefined {
  try {
    return build() as Record<string, unknown>
  } catch {
    // A discovery block is an advertisement. It never takes the door down.
    return undefined
  }
}

export const scanHttpDiscovery = () => safe(() => declareDiscoveryExtension({ bodyType: 'json', input: { ...SCAN_EXAMPLE }, inputSchema: SCAN_INPUT_SCHEMA, output: SCAN_OUTPUT }))

export const answersHttpDiscovery = () => safe(() => declareDiscoveryExtension({ bodyType: 'json', input: {}, inputSchema: { properties: {} }, output: ANSWERS_OUTPUT }))

export const scanMcpDiscovery = (toolName: string) =>
  safe(() => declareDiscoveryExtension({ toolName, description: SCAN_DESCRIPTION, transport: 'streamable-http', inputSchema: { type: 'object', ...SCAN_INPUT_SCHEMA }, example: { ...SCAN_EXAMPLE }, output: SCAN_OUTPUT }))

export const answersMcpDiscovery = (toolName: string) =>
  safe(() => declareDiscoveryExtension({ toolName, description: ANSWERS_DESCRIPTION, transport: 'streamable-http', inputSchema: { type: 'object', properties: {} }, example: {}, output: ANSWERS_OUTPUT }))
