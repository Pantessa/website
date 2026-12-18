// THE TOUR · INTENT ACTIONS — the scan, on a made-up wallet (2026-12-15;
// the Intent Actions side's since 2026-12-17, the Charts side's before). Nate: "on
// the landing, let's show off our scanning system ... showing this animation
// (for a made up wallet) as they won't be connected".
//
// A stranger on the landing has no wallet connected, so the Ways picture on a
// symbol page (components/markets/asset: ways-plan + ways-radar) could only
// show them venues. This file writes the picture a CONNECTED wallet would get,
// for one fixed specimen wallet, so the first side of the tour can show what
// "we do the rest" means: every chain read, the one that can pay found, the
// route planned.
//
// PURE: no React, no fetch, no clock. The wallet is invented and says so on
// the panel; nothing here reads a chain. The shapes are ways-plan's own
// (WayNode, WayStep) and the words on a node are the ones ways-plan writes
// for the same status, so the specimen reads like the real picture. The only
// live number is the market's price, handed in by the panel.

import { coverOf, type WayNode, type WayStep } from '@/components/markets/asset/ways-plan'
import { FUNDING_ORIGIN_CHAINS } from '@/lib/funding-origins'
import { ROBINHOOD_CHAIN_ID, SPOT_CHAINS, venueChainLabel } from '@/lib/symbol-venues'
import type { MiniKind, MiniSide } from './mini-market'

/** The specimen wallet: dollars of USDC by chain. A chain not listed holds nothing. */
export const SAMPLE_HOLDINGS: Readonly<Record<number, number>> = { 8453: 412, 1: 96, 42161: 18 }
const SAMPLE_TOKEN = 'USDC'
/** The chain a coin buy runs on in the specimen: the first spot chain. */
const SAMPLE_COIN_CHAIN = SPOT_CHAINS[0].id
const HL_CHAIN_ID = 1337

export interface SampleScan {
  /** False for a perp: that picture is the venue's, with no wallet in it. */
  sample: boolean
  nodes: WayNode[]
  /** Node keys the money travels through, the paying one first. */
  path: string[]
  canPay: boolean
  /** One mono line under the picture. */
  status: string
  /** What the scan found, in one or two plain sentences. */
  sentence: string
  steps: WayStep[]
}

const chainKey = (chainId: number) => `chain:${chainId}`
const usdWord = (n: number) => `$${n.toLocaleString('en-US')}`
const steps = (labels: string[], done: number): WayStep[] => labels.map((label, i) => ({ label, done: i < done }))
const node = (chainId: number, value: string, word: string, tone: WayNode['tone'], cover: number | null = null): WayNode => ({ key: chainKey(chainId), chainId, title: venueChainLabel(chainId), value, word, tone, pick: null, cover })
const held = (chainId: number): number | null => SAMPLE_HOLDINGS[chainId] ?? null
const holding = (usd: number | null) => (usd == null ? 'nothing to spend' : `${usdWord(usd)} ${SAMPLE_TOKEN}`)

export function sampleScan(input: { symbol: string; kind: MiniKind; side: MiniSide; usd: number; lastWord: string | null }): SampleScan {
  const { symbol, usd } = input
  const size = usdWord(usd)

  // A perp opens on its venue: there is no chain to choose and no bridge to plan.
  if (input.kind === 'perp' || input.side === 'long') {
    const key = `venue:hyperliquid:${HL_CHAIN_ID}`
    return {
      sample: false,
      nodes: [{ key, chainId: HL_CHAIN_ID, title: 'Hyperliquid', value: input.lastWord ? `${input.lastWord} mark` : 'mark price', word: '', tone: 'venue', pick: null }],
      path: [key],
      canPay: false,
      status: 'PERP · HYPERLIQUID',
      sentence: `A long on ${symbol} opens on Hyperliquid at the mark price, so there is no bridge to plan. Leverage raises the loss as much as the gain.`,
      steps: steps(['Sign', 'Order', 'Fill'], 0),
    }
  }

  const stock = input.kind === 'stock'
  const settleId = stock ? ROBINHOOD_CHAIN_ID : SAMPLE_COIN_CHAIN
  const scanned = stock ? [ROBINHOOD_CHAIN_ID, ...FUNDING_ORIGIN_CHAINS] : SPOT_CHAINS.map((c) => c.id)
  const covers = (id: number) => (held(id) ?? 0) >= usd
  // The buy's own chain pays when it can; else the first chain in scan order that covers the size.
  const payer = covers(settleId) ? settleId : (scanned.find((id) => id !== settleId && covers(id)) ?? null)
  const settlePays = payer === settleId

  const nodes = scanned.map((id): WayNode => {
    const h = held(id)
    if (id === settleId && !settlePays) return node(id, holding(h), 'THE BUY RUNS HERE', h == null ? 'nothing' : 'short', coverOf(h, usd))
    if (h == null) return node(id, holding(null), '', 'nothing')
    if (!covers(id)) return node(id, holding(h), 'NOT ENOUGH', 'short', coverOf(h, usd))
    // With the money already where the buy runs, another chain's is not needed; a stock can be funded from any that covers it.
    return id === payer || !settlePays ? node(id, holding(h), 'CAN PAY', 'pays', 1) : node(id, holding(h), 'NOT NEEDED', 'idle', 1)
  })
  const pays = nodes.filter((n) => n.tone === 'pays').length
  const status = `SAMPLE WALLET · ${scanned.length} CHAINS SCANNED · ${pays > 0 ? `${pays} CAN PAY` : 'NONE CAN PAY'}`

  if (payer == null) {
    return {
      sample: true,
      nodes,
      path: [],
      canPay: false,
      status,
      sentence: `No one chain in the sample wallet covers ${size}. Pantessa says what is missing before anything is signed.`,
      steps: steps(['Scan', 'Route', 'Swap'], 1),
    }
  }
  const from = `The sample wallet's ${usdWord(held(payer) ?? 0)} of ${SAMPLE_TOKEN} on ${venueChainLabel(payer)}`
  if (settlePays) {
    return {
      sample: true,
      nodes,
      path: [chainKey(payer)],
      canPay: true,
      status,
      sentence: `${from} pays for it, with no bridge. The buy fills there at the market price.`,
      steps: steps(['Scan', 'Route', 'Swap'], 1),
    }
  }
  // The chain the buy runs on sits first and the payer beside it, so the line rides the ring between neighbours (ways-plan's own order).
  const ordered = [...nodes.filter((n) => n.chainId === settleId), ...nodes.filter((n) => n.chainId === payer), ...nodes.filter((n) => n.chainId !== settleId && n.chainId !== payer)]
  return {
    sample: true,
    nodes: ordered,
    path: [chainKey(payer), chainKey(settleId)],
    canPay: true,
    status,
    sentence: `${from} pays for it. Pantessa bridges it to ${venueChainLabel(settleId)}, with a little ETH for gas, then buys ${symbol} there. One signed job.`,
    steps: steps(['Scan', 'Gas', 'Bridge', 'Swap'], 1),
  }
}
