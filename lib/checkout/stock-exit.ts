// lib/checkout/stock-exit.ts — sell a tokenized stock on Robinhood Chain for USDC on Base, to the SELLER's own wallet
// (Checkout step 3, 2026-12-18). OFF unless CHECKOUT_STOCK_SOURCES=1: selling a regulated asset inside a checkout has
// not had a lawyer's read.
//
// lib/lifi-bridge funds INTO Robinhood Chain; this is the way out, measured read-only on 2026-12-18
// (scripts/probe-checkout-stock-exit.ts: AAPL, TSLA, NVDA, SPY at $50 to $2,000, one LiFi quote that swaps on the
// chain and bridges through across or relaydepository, addressed to the chain's pinned LiFi router). NO REAL FILL HAS
// EVER RUN THROUGH THIS FILE.
//
// Trust shape, the same as the funding legs (lib/lifi-bridge), whose pure guards this reuses:
//   1. ROUTER PINNING: transactionRequest.to and approvalAddress are the chain's pinned LiFi router (lifiRoutersFor).
//   2. QUOTE ECHO: our token, our amount, Robinhood Chain to Base, USDC's own contract, delivery to the SENDER
//      (verifyLifiBridgeEcho refuses any other destination), no native value.
//   3. PRICE SANITY: the guaranteed minimum is at least STOCK_EXIT_MIN_OUT_BPS of the shares' worth AT THE TAPE
//      (lib/usd-probe prices a 4663 stock at its tape, never its pool). No tape, no leg.
//   4. Exact-amount approval, and a dry-run of the first transaction the wallet would send (lib/dry-run).
// It names no merchant and no order: the dollars land with the seller, and the order is paid by the job's last step.
import { encodeFunctionData, erc20Abi, parseUnits } from 'viem'
import { chainById, publicClientFor } from '@/lib/chains'
import { resolveToken, formatAtoms } from '@/lib/cow'
import { dryRunTx } from '@/lib/dry-run'
import { fetchLifiQuote, lifiRoutersFor, LIFI_QUOTE_TTL_SEC } from '@/lib/lifi-venue'
import { guardLifiBridgeBuild, verifyLifiBridgeEcho, type ChainArrival, type LifiBridgeExpectations, type LifiBridgeStep } from '@/lib/lifi-bridge'
import { isRobinhoodStockSymbol } from '@/lib/stock-list'
import { dynamicTokensFor, ensureTokenList } from '@/lib/token-list'
import { usdPerToken } from '@/lib/usd-probe'
import { stockSourcesOn } from './spec'
export { STOCK_EXIT_BUILDER, parseStockExitSegment } from './order-step'

export const STOCK_CHAIN_ID = 4663
const BASE_ID = 8453
/** The route's guaranteed minimum, against the tape: a sale and a bridge in one quote, so wider than a dollar leg. */
export const STOCK_EXIT_MIN_OUT_BPS = 9_600
export const STOCK_EXIT_SLIPPAGE_BPS = 100

export const STOCK_EXIT_OFF = 'Paying with shares is not switched on here. Nothing was sold.'

export interface StockExitBuilt {
  summary: string
  steps: LifiBridgeStep[]
  arrival: ChainArrival
  valueUsd: number
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

type ExitQuote = Parameters<typeof verifyLifiBridgeEcho>[0] & { estimate: { toAmountMin: string; approvalAddress: string } }

/**
 * The pure judgement over a quote: the echo, the price against the tape, the assembled steps. Returns the reasons it
 * refuses, empty when it does not. Exported so the pins can play quotes at it.
 */
export function judgeStockExit(quote: ExitQuote, steps: LifiBridgeStep[], exp: LifiBridgeExpectations, tapeUsd: number, units: number): string[] {
  const reasons = [...verifyLifiBridgeEcho(quote, exp)]
  let minOut = 0
  try {
    minOut = Number(BigInt(quote.estimate.toAmountMin)) / 1e6
  } catch {
    reasons.push('The route names no guaranteed minimum.')
  }
  const worth = tapeUsd * units
  if (!(tapeUsd > 0) || !(worth > 0)) reasons.push('The shares could not be priced at the tape.')
  else if (minOut < (worth * STOCK_EXIT_MIN_OUT_BPS) / 10_000) reasons.push(`The route guarantees $${minOut.toFixed(2)} for shares worth $${worth.toFixed(2)} at the tape: too far under.`)
  const guard = guardLifiBridgeBuild(steps, exp)
  if (!guard.ok) reasons.push(...guard.reasons)
  return reasons
}

export async function buildStockExit(params: { symbol: string; amount: string; from: string }): Promise<StockExitBuilt> {
  if (!stockSourcesOn()) throw new Error(STOCK_EXIT_OFF)
  const from = params.from as `0x${string}`
  if (!/^0x[0-9a-fA-F]{40}$/.test(from)) throw new Error('A valid wallet address is required.')
  await ensureTokenList(STOCK_CHAIN_ID)
  const symbol = params.symbol.toUpperCase()
  if (!isRobinhoodStockSymbol(symbol)) throw new Error(`${symbol} is not a stock on Robinhood Chain's list. Nothing was sold.`)
  const sellAddr = resolveToken(symbol, STOCK_CHAIN_ID)
  const info = dynamicTokensFor(STOCK_CHAIN_ID).find((t) => sellAddr && eq(t.address, sellAddr))
  const usdc = chainById(BASE_ID)?.tokens.USDC
  const hood = chainById(STOCK_CHAIN_ID)
  const originClient = publicClientFor(STOCK_CHAIN_ID)
  const baseClient = publicClientFor(BASE_ID)
  if (!sellAddr || !info || !usdc || !hood || !originClient || !baseClient) throw new Error('This route is not configured here. Nothing was sold.')
  const units = Number(params.amount)
  if (!(units > 0)) throw new Error(`Could not read the amount "${params.amount}".`)
  const sellAtoms = parseUnits(params.amount, info.decimals)
  const routers = lifiRoutersFor(STOCK_CHAIN_ID)
  if (routers.length === 0) throw new Error('No pinned router for Robinhood Chain. Nothing was sold.')

  const [held, allowanceTo, baseline, tape] = await Promise.all([
    originClient.readContract({ address: sellAddr as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [from] }),
    originClient.readContract({ address: sellAddr as `0x${string}`, abi: erc20Abi, functionName: 'allowance', args: [from, routers[0]] }),
    baseClient.readContract({ address: usdc.address as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [from] }),
    usdPerToken(STOCK_CHAIN_ID, symbol).catch(() => null),
  ])
  if (held < sellAtoms) throw new Error(`This wallet holds ${formatAtoms(held.toString(), info.decimals)} ${symbol} on Robinhood Chain, less than the ${params.amount} to sell. Nothing was sold.`)
  if (!tape || !(tape.usd > 0)) throw new Error(`${symbol} could not be priced at the tape just now (the market may be closed). Nothing was sold.`)

  const quote = await fetchLifiQuote({ chainId: STOCK_CHAIN_ID, toChainId: BASE_ID, sellAddr, buyAddr: usdc.address, swapAtoms: sellAtoms, from, slippageBps: STOCK_EXIT_SLIPPAGE_BPS })
  const exp: LifiBridgeExpectations = { originChainId: STOCK_CHAIN_ID, destinationChainId: BASE_ID, routers, approvalAddress: quote.estimate.approvalAddress, sellToken: sellAddr, sellAtoms, destinationToken: usdc.address, from }
  const steps: LifiBridgeStep[] = []
  if (allowanceTo < sellAtoms || !eq(quote.estimate.approvalAddress, routers[0])) {
    steps.push({
      label: 'approve',
      title: `Allow exactly ${params.amount} ${symbol} to be sold`,
      tx: { to: sellAddr, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [quote.estimate.approvalAddress as `0x${string}`, sellAtoms] }), value: '0', chainId: STOCK_CHAIN_ID, action: 'approve' },
    })
  }
  steps.push({
    label: 'sell',
    title: `Sell ${params.amount} ${symbol} for USDC on Base`,
    tx: { to: quote.transactionRequest.to, data: quote.transactionRequest.data, value: '0', chainId: STOCK_CHAIN_ID, action: 'bridge' },
    validUntil: Math.floor(Date.now() / 1000) + LIFI_QUOTE_TTL_SEC,
  })
  const reasons = judgeStockExit(quote, steps, exp, tape.usd, units)
  if (reasons.length) throw new Error(`${reasons.join(' ')} Nothing was sold.`)

  // The first transaction the wallet would send must not revert as built. (The sale after an approval cannot be
  // simulated before the approval is mined; the sign surface estimates it again then.)
  const first = steps[0]
  const dry = await dryRunTx(originClient, { from, to: first.tx.to, data: first.tx.data, value: first.tx.value }, { chainName: hood.name, gasSymbol: hood.nativeSymbol })
  if (dry.kind === 'revert') throw new Error('The sale would fail on chain as built. Nothing was sold.')
  if (dry.kind === 'no-gas') throw new Error(`This wallet needs a little ${hood.nativeSymbol} on ${hood.name} to pay for gas. Nothing was sold.`)

  const minOut = BigInt(quote.estimate.toAmountMin)
  const minUsd = Number(minOut) / 1e6
  return {
    summary: `Sell ${params.amount} ${symbol} on ${hood.name} and receive at least ${minUsd.toFixed(2)} USDC on Base, in this wallet. This sells shares: a sale can be a taxable event.`,
    steps,
    arrival: { chainId: BASE_ID, token: usdc.address, decimals: usdc.decimals, symbol: 'USDC', baselineAtoms: baseline.toString(), minDeltaAtoms: ((minOut * BigInt(95)) / BigInt(100)).toString() },
    valueUsd: Math.round(tape.usd * units * 100) / 100,
  }
}
