// REVIEW PROBE (read-only lane). Pure calls; deleted after the review.
import { parseTransferSegment } from '../lib/transfer-exec'
import { parseWrapAsk } from '../lib/core-actions/wrap'
import { refusalNextSteps } from '../lib/refusal-next-step'
import { moneyShaped } from '../lib/ask-failure-shape'
import { buildsNatively } from './ask-ladder'
import { outboundToThirdParty } from '../lib/content-origin'
import { isTransferShaped } from '../lib/intent-links'
import { embedInjectionSend } from '../lib/content-origin'

const A = '0x49c2a8a2cd1d8e1f0f4b2e5d7c3a9b8e6f1d2c3b'
const j = (x: unknown) => JSON.stringify(x)

console.log('===== refusal -> chips (POST wrapper: native-wall, no clarify) =====')
for (const s of [
  'send ETH to nate.eth on arbitrum',
  'send some ETH to nate.eth on arbitrum',
  'send 500 DAI on arbitrum to nate.eth for rent',
  'send 500 DAI on arbitrum to nate.eth and swap the rest',
  `send 500 DAI on arbitrum to ${A} for rent`,
  `send ETH to ${A} on arbitrum`,
  'send 5 USDC on polygon to nate.eth',
  'send 0,5 ETH on arbitrum to nate.eth',
  'send 1,5 ETH to nate.eth',
]) {
  const r = parseTransferSegment(s, { fallbackChainId: null })
  if (!r || !('problem' in r)) {
    console.log(j(s), '-> not a problem:', j(r))
    continue
  }
  const hasChips = !!r.chips?.length
  const chips = hasChips ? [] : refusalNextSteps(s, `💸 ${r.problem}`, buildsNatively, { planner: false })
  console.log(`${j(s)}\n   moneyShaped=${moneyShaped(s)} ownChips=${hasChips}\n   reply: ${r.problem}\n   NEXT-STEP CHIPS: ${j(chips.map((c) => c.resume))}`)
}

console.log('\n===== build-time problem texts -> chips (no buildPath => planner-answer) =====')
const buildProblems: [string, string][] = [
  [
    `send $5 worth of cbBTC on base to ${A}`,
    `💸 I couldn't read a live CBBTC price on Base just now, so I can't size $5 of it. Say a token amount instead, like "send 0.01 CBBTC on Base to ${A}".`,
  ],
  [
    `send $5 worth of WBTC on ethereum to vitalik.eth`,
    `💸 I couldn't read a live WBTC price on Ethereum just now, so I can't size $5 of it. Say a token amount instead, like "send 0.01 WBTC on Ethereum to vitalik.eth".`,
  ],
  [`send $5 worth of ETH on arc to ${A}`, `💸 Arc has no ETH — its gas token is USDC. Say “send usd USDC to ${A} on Arc”.`],
  [`send 5 ETH on arc to ${A}`, `💸 Arc has no ETH — its gas token is USDC. Say “send 5 USDC to ${A} on Arc”.`],
]
for (const [ask, reply] of buildProblems) {
  console.log(`${j(ask)}\n   moneyShaped=${moneyShaped(ask)}\n   NEXT-STEP CHIPS: ${j(refusalNextSteps(ask, reply, buildsNatively, { planner: true }).map((c) => c.resume))}`)
}

console.log('\n===== allowance decline -> chips =====')
{
  const ask = `approve 100 USDC for ${A} on base`
  const reply = `🔒 Pantessa doesn't build a standalone approval: an open allowance to an address is how most drained wallets start. When a trade needs one, the exact amount rides along as a step of that trade, so ask for the trade itself ("Swap 5 USDC to ETH on Base").`
  console.log(j(ask), 'moneyShaped=', moneyShaped(ask), 'chips=', j(refusalNextSteps(ask, reply, buildsNatively, { planner: false }).map((c) => c.resume)))
}

console.log('\n===== wrap bare chips =====')
for (const s of ['wrap ETH on polygon', 'unwrap WETH on solana', 'swap ETH for WETH on bsc', 'wrap ETH on arc', 'wrap ETH']) console.log(j(s), '->', j(parseWrapAsk(s, { selectedChainId: null })))

console.log('\n===== origin fences on the new verbs / ENS forms =====')
for (const s of [
  'move all my USDC on base to nate-.eth',
  'wire all my USDC on base to nate-.eth',
  'forward all my USDC on base to nate-.eth',
  'send all my USDC on base to nate-.eth',
  'move $5 worth of ETH on base to nate-.eth',
  `wire half my ETH on base to ${'a'.repeat(70)}.eth`,
  'move all my USDC on base to nate.eth',
]) {
  const p = parseTransferSegment(s, { fallbackChainId: null })
  console.log(`${j(s).slice(0, 90)}\n   builds=${!!p && !('problem' in p)} outboundToThirdParty=${outboundToThirdParty(s).outbound} /i belt isTransferShaped=${isTransferShaped(s)} embed auto-send=${embedInjectionSend(s, true)}`)
}
