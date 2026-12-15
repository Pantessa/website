// lib/crypto-pay/discovery.ts — what a paid call says about itself to an agent that has never seen it (2026-12-15).
//
// The block rides in every x402 challenge (the Bazaar extension). Coinbase's facilitator indexes a resource after its
// first real settlement, so these words are how an agent searching "who called it on X" finds the call. Words only:
// no number here is a price (the challenge carries the price), and nothing promises a result.
import { declareDiscoveryExtension } from '@x402/extensions/bazaar'

export const SCAN_DESCRIPTION =
  'Pantessa Called it: read a public X account\'s posts about one market (crypto or a tokenized stock) and judge each call by what the price did next: called it, missed, no real move, or too early to say. Returns the full record, hits and misses. A record scanned in the last day is returned free. Paid in USDC on Base, or in USDT on Arbitrum when the challenge offers it; if the paying wallet already holds enough Pantessa answers they are spent instead and no payment is taken.'

export const ANSWERS_DESCRIPTION =
  'Buy Pantessa answers with USDC on Base (or USDT on Arbitrum when the challenge offers it): the credit that pays for Called it scans and AI answers on pantessa.com. The answers are added to the wallet that pays and never expire.'

const SCAN_INPUT_SCHEMA = {
  properties: {
    handle: { type: 'string', description: 'The X handle, without the @. 1 to 15 letters, numbers or underscores.' },
    sym: { type: 'string', description: 'The market by its ticker, like BTC, ETH, SOL or AAPL.' },
  },
  required: ['handle', 'sym'],
}

function safe(build: () => Record<string, unknown>): Record<string, unknown> | undefined {
  try {
    return build() as Record<string, unknown>
  } catch {
    // A discovery block is an advertisement. It never takes the door down.
    return undefined
  }
}

export const scanHttpDiscovery = () =>
  safe(() => declareDiscoveryExtension({ bodyType: 'json', input: { handle: 'jack', sym: 'BTC' }, inputSchema: SCAN_INPUT_SCHEMA, output: { example: { status: 'ready', record: { handle: 'jack', symbol: 'BTC' } } } }))

export const answersHttpDiscovery = () =>
  safe(() => declareDiscoveryExtension({ bodyType: 'json', input: {}, inputSchema: { properties: {} }, output: { example: { status: 'paid', answers: 1000 } } }))

export const scanMcpDiscovery = (toolName: string) => safe(() => declareDiscoveryExtension({ toolName, inputSchema: { type: 'object', ...SCAN_INPUT_SCHEMA } }))

export const answersMcpDiscovery = (toolName: string) => safe(() => declareDiscoveryExtension({ toolName, inputSchema: { type: 'object', properties: {} } }))
