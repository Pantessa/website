// lib/checkout/order-step.ts — a Checkout order as the last step of a job (step 3, 2026-12-18).
//
// "Swap 0.0074 ETH to USDC on Base, then pay order co_…" is what the pay page's plan reads as (lib/checkout/funding).
// The swaps are the existing job steps. This is the last one, shaped exactly like the answer pack's step
// (lib/crypto-pay/pack-step): a `sign` step whose artifact says WHAT is paid (the token, its chain, the amount) so
// the runner's affordability gate holds it back until the wallet really has the USDC, and so the card can draw the
// pay button. It carries NO payee. The button is the pay page's own (components/checkout/PayOrder), which asks
// POST /api/checkout/orders/<id>/pay for the challenge; the server names where the money goes, from the order's row.
//
// What finishes the step: the order's own row saying `paid` by the job's wallet. The browser saying so finishes nothing.
//
// Pure and client-safe.
import { PAY_TOKENS } from '@/lib/crypto-pay/spec'

export const ORDER_STEP_BUILDER = 'native-checkout-order'
export const ORDER_ID_RE = /^co_[a-z0-9]{24}$/

/** "pay order co_…": the segment the plan appends. */
export function orderSegment(orderId: string): string {
  return `pay order ${orderId}`
}

// Anchored on the whole segment: a sentence that merely contains an order id is somebody else's.
const ORDER_SEG_RE = /^pay\s+(?:for\s+)?(?:the\s+|my\s+)?(?:pantessa\s+)?(?:checkout\s+)?order\s+(co_[a-z0-9]{24})[.!]?$/i

export function parseOrderSegment(segment: string): { orderId: string } | null {
  if (typeof segment !== 'string' || segment.length > 80) return null
  const m = segment.trim().match(ORDER_SEG_RE)
  return m ? { orderId: m[1].toLowerCase() } : null
}

export function orderStepTitle(orderId: string): string {
  return `Pay order ${orderId} in USDC`
}

/** What the step's artifact says: what is paid, never to whom. */
export interface OrderStepArtifact {
  orderId: string
  token: 'USDC'
  chainId: number
  chainName: string
  /** USDC's own contract on that chain. */
  asset: string
  /** The order's amount in atomic units (six decimals). */
  atoms: string
  amountUsd: number
}

/** Build the artifact from the order's own row. Null when the row is not USDC on a chain this code knows. */
export function orderStepArtifact(order: { id: string; network: string; asset: string; amountAtomic: string }): OrderStepArtifact | null {
  const t = PAY_TOKENS.find((x) => x.symbol === 'USDC' && x.network === order.network && x.address.toLowerCase() === order.asset.toLowerCase())
  if (!t || !ORDER_ID_RE.test(order.id) || !/^[1-9]\d{0,17}$/.test(order.amountAtomic)) return null
  return { orderId: order.id, token: 'USDC', chainId: t.chainId, chainName: t.chainName, asset: t.address, atoms: order.amountAtomic, amountUsd: Number(order.amountAtomic) / 1_000_000 }
}

/**
 * The order step inside a job step's artifact, or null. Strict: USDC on its own contract and chain, a whole amount,
 * a well-formed order id. A row that says anything else draws no button and holds nothing back.
 */
export function checkoutOrderOf(artifact: unknown): OrderStepArtifact | null {
  const a = (artifact as { checkoutOrder?: unknown } | null)?.checkoutOrder
  if (!a || typeof a !== 'object' || Array.isArray(a)) return null
  const p = a as Record<string, unknown>
  if (typeof p.orderId !== 'string' || !ORDER_ID_RE.test(p.orderId) || typeof p.atoms !== 'string' || !/^[1-9]\d{0,17}$/.test(p.atoms)) return null
  const t = PAY_TOKENS.find((x) => x.symbol === 'USDC' && x.chainId === p.chainId && typeof p.asset === 'string' && x.address.toLowerCase() === p.asset.toLowerCase())
  if (!t || p.token !== 'USDC') return null
  return { orderId: p.orderId, token: 'USDC', chainId: t.chainId, chainName: t.chainName, asset: t.address, atoms: p.atoms, amountUsd: Number(p.atoms) / 1_000_000 }
}

// ── The stock sale's segment (the builder is lib/checkout/stock-exit, server only) ──
export const STOCK_EXIT_BUILDER = 'native-stock-exit'
// "Sell 0.15 AAPL on Robinhood Chain for USDC on Base": the one sentence lib/checkout/funding writes for a stock.
const STOCK_SEG_RE = /^sell\s+(\d+(?:\.\d{1,8})?)\s+([a-z][a-z0-9.]{0,9})\s+on\s+robinhood(?:\s+chain)?\s+for\s+usdc\s+on\s+base[.!]?$/i

export function parseStockExitSegment(segment: string): { amount: string; symbol: string } | null {
  if (typeof segment !== 'string' || segment.length > 100) return null
  const m = segment.trim().match(STOCK_SEG_RE)
  return m ? { amount: m[1], symbol: m[2].toUpperCase() } : null
}
