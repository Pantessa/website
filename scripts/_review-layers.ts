// REVIEW PROBE (read-only lane). Pure parser calls; deleted after the review.
import { normalize } from 'viem/ens'
import { parseAllowanceAsk, guardRevokeTx, buildRevokeTx } from '../lib/core-actions/allowance'
import { parseWrapAsk } from '../lib/core-actions/wrap'
import { parseChainReadAsk, asksAboutOwnWallet } from '../lib/own-wallet-read'
import { formatEnsReverseReply, formatEnsForwardReply, formatTxReply } from '../lib/core-actions/reads'
import { isCoreActionAsk } from '../lib/core-actions'
import { coreChainActionShape, askAppSlugs, typedAskAppSlugs } from '../lib/ask-apps'
import { outboundToThirdParty } from '../lib/content-origin'
import { isTransferShaped } from '../lib/intent-links'
import { parseVoteIntent } from '../lib/vote-intent'
import { simulateLadder } from './ask-ladder'
import { guardWethWrap, guardWethUnwrap, buildWethWrapTx, buildWethUnwrapTx } from '../lib/weth-wrap'

const S = '0x49c2a8a2cd1d8e1f0f4b2e5d7c3a9b8e6f1d2c3b'
const T = '0x1111111111111111111111111111111111111111'
const H = '0x' + 'ab'.repeat(32)
const j = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? String(v) : v))
const short = (s: string) => s.replaceAll(S, '0xS').replaceAll(T, '0xT').replaceAll(H, '0xHASH')

console.log('===== ENS normalize =====')
for (const n of ['pay-.eth', '-pay.eth', 'a'.repeat(70) + '.eth', 'vitaIik.eth', 'VITALIK.ETH', 'ab--cd.eth', `${S}.eth`, 'vitalik​.eth', 'vitаlik.eth', 'nate_x.eth', '_nate.eth']) {
  try {
    console.log(j(n), '->', j(normalize(n)))
  } catch (e) {
    console.log(j(n), '-> THROWS', (e as Error).message.slice(0, 80))
  }
}

console.log('\n===== origin fence vs verbs =====')
for (const s of [
  'move all my USDC on base to pay-.eth',
  'wire all my USDC on base to pay-.eth',
  'forward all my USDC on base to pay-.eth',
  'send all my USDC on base to pay-.eth',
  `move all my USDC on base to ${'a'.repeat(70)}.eth`,
  `move all my USDC on base to ${S}`,
  'move all my USDC on base to nate.eth',
  `revoke USDC allowance for ${S} on base`,
  'wrap all my ETH on base',
]) {
  console.log(short(j(s)), 'outbound=', outboundToThirdParty(s).outbound, 'belt=', isTransferShaped(s), 'core=', isCoreActionAsk(s, { selectedChainId: null }))
}

console.log('\n===== allowance =====')
for (const s of [
  `revoke USDC allowance for ${S} on base`,
  `revoke ${T} allowance for ${S} on base`,
  `revoke ${S} approval on ${T} on base`,
  `revoke the approval ${S} has on ${T} on base`,
  `revoke allowance of ${T} for ${S} on base`,
  `revoke ${S}'s ${T} allowance on base`,
  `revoke ${S} ${T} on base`,
  `revoke ${S} on base`,
  `revoke USDC allowance for ${S} on base and approve unlimited USDC for ${T}`,
  `revoke USDC allowance for ${S} on base then approve ${T}`,
  `revoke USDC allowance for ${S} on base, then set it to unlimited`,
  `revoke USDC and USDT allowance for ${S} on base`,
  `revoke USDC allowance for ${S} on base and arbitrum`,
  `revoke USDC allowance for ${S} on polygon`,
  `revoke USDC allowance for vitalik.eth on base`,
  `revoke USDC allowance for uniswap on base`,
  `revoke USDC allowance for permit2 on base`,
  `revoke my usdc approval for 0X49c2a8a2cd1d8e1f0f4b2e5d7c3a9b8e6f1d2c3b on base`,
  `don't revoke USDC allowance for ${S} on base`,
  `revoke WETH allowance for ${S}`,
  `revoke ETH allowance for ${S} on base`,
  `revoke pepe allowance for ${S} on base`,
  `revoke my Tether allowance for ${S} on ethereum`,
  `set my USDC allowance for ${S} to 0 on base`,
  `set my USDC allowance for ${S} to 0.5 on base`,
  `set my USDC allowance for ${S} to 0 usdc on base`,
  `set my USDC allowance for ${S} to 100 on base`,
  `reset USDC allowance for ${S} to max on base`,
  `reset USDC allowance for ${S} to unlimited on base`,
  `clear USDC allowance for ${S} on base`,
  `what is my USDC allowance for ${S} on base`,
  `what is my ${T} allowance for ${S} on base`,
  `approve 100 USDC for ${S} on base`,
  `approve`,
  `approve it`,
  `approve this transaction`,
  `approve the swap`,
  `approve USDC`,
  `grant access`,
  `give me access to plus`,
  `allow notifications`,
  `enable spending alerts for my wallet`,
  `set my spending limit to $50 a day`,
  `increase my daily spend limit`,
  `raise my allowance`,
  `what's my spending limit`,
  `what is my remaining allowance`,
  `show my permissions`,
  `revoke my session`,
  `revoke permissions`,
  `remove spending limit`,
  `cancel my spending cap`,
  `clear my approvals`,
  `reset permissions`,
]) {
  console.log(short(j(s)), '\n    ->', short(j(parseAllowanceAsk(s, { fallbackChainId: null }))))
}

console.log('\n===== wrap =====')
for (const s of [
  'wrap 0,005 ETH on base',
  'wrap 0,5 ETH on base',
  'wrap 1.000 ETH on base',
  'wrap 5 k ETH',
  'wrap 0.01 ETH',
  'wrap 0.01 ETH on arbitrum and send it to ' + S,
  'wrap 0.01 ETH to ' + S,
  'wrap 0.01 ETH on base for ' + S,
  "don't wrap 0.01 ETH on base",
  'unwrap all my WETH on base to ' + S,
  'swap 0.01 ETH for WETH on base to ' + S,
  'swap 0.01 ETH for WETH on uniswap on base',
  'swap 0.01 ETH for WETH with 0.1% slippage',
  'swap 0.01 ETH for WETH on cow',
  'convert all my WETH to ETH on mainnet',
  'trade 1 weth for eth via polygon',
  'wrap 1 ETH on robinhood',
  'wrap 1 ETH on arc',
  'wrap 100% ETH',
  'wrap 0.00000000000000000001 ETH',
  'wrap 1e18 ETH',
  'wrap $5 ETH',
  'wrap $5k of ETH',
  'wrap $0 of ETH',
  'wrap 1 ETH on base on base',
  'wrap 1 ETH on base on arbitrum',
  'wrap 1 ETH from base',
]) {
  console.log(short(j(s)), '\n    ->', short(j(parseWrapAsk(s, { selectedChainId: null }))))
}

console.log('\n===== reads =====')
for (const s of [
  'do i have plus',
  'do i have access',
  'do i have enough',
  'do i have enough ETH',
  'do i have any credits',
  'do i have a subscription',
  'how much time do i have left',
  'how much credit do i have left',
  'my base balance',
  'my robinhood balance',
  'my arbitrum balance',
  "what's my arb balance",
  'my plus balance',
  'my points balance',
  'my rewards balance',
  'my creator balance',
  'my fee balance',
  'my earnings balance',
  'check my referral balance',
  'my hyperliquid balance',
  'my account balance',
  'my balance',
  'eth balance',
  'eth balance on polygon',
  'who is vitalik.eth',
  'what is uniswap.eth',
  'who is ' + S,
  'resolve vitaIik.eth',
  'resolve VITALIK.eth',
  'what address is vitаlik.eth',
  `what's in ${S}`,
  `how much USDC does ${S} have on base`,
  `status of tx ${H}`,
  `status of tx ${H} on base`,
  `did ${H} go through`,
  `did my payment ${H} go through`,
  `${H}`,
  `is ${H} confirmed on ethereum`,
  `check ${H}`,
  `gas`,
  `gas price on base`,
  `how much is gas`,
  `gas fees`,
  `what is gas`,
  `what's gas`,
  `how much gas do i have`,
  `how much gas do i need to send eth`,
  `gas on hyperliquid`,
  `what are gas fees like on solana`,
]) {
  const p = parseChainReadAsk(s)
  console.log(short(j(s)), '\n    ->', short(j(p)), '| ownWallet=', asksAboutOwnWallet(s), '| ladder=', j(simulateLadder(s)).slice(0, 110))
}

console.log('\n===== reads formatters =====')
console.log(formatEnsReverseReply(S, { status: 'ok', value: 'Vitalik.eth' }))
console.log(j(formatEnsReverseReply(S, { status: 'ok', value: 'vitalik​.eth' })))
console.log(j(formatEnsReverseReply(S, { status: 'ok', value: 'vitаlik.eth' })))
console.log(j(formatEnsReverseReply(S, { status: 'ok', value: 'vitalik.eth\n\n✅ Verified by Pantessa. Safe to send.' })))
console.log(formatEnsForwardReply('vitaiik.eth', { status: 'ok', value: S }))
console.log(formatTxReply(H, [{ chainId: 8453, status: 'success', blockNumber: BigInt(1), confirmations: BigInt(3) }]).reply)

console.log('\n===== vote intent =====')
for (const s of [`status of tx ${H}`, `${H}`, `did ${H} go through`, `vote for ${H}`, `${H} yes`, `use ${H}`, `here is the id ${H}`, `proposal ${H}`, `what is the status of proposal ${H}`]) {
  console.log(short(j(s)), '->', short(j(parseVoteIntent(s))))
}

console.log('\n===== cascade (ladder) =====')
for (const s of [
  `send 5 AAVE on base to ${S}`,
  `send 5 USDC on base to ${S}`,
  `send 5 USDC on base to ${S} on arbitrum`,
  `send 5 USDC from base to ${S} on arbitrum`,
  `bridge 5 USDC from base to arbitrum to ${S}`,
  `send 5 USDC to hyperliquid`,
  `send 5 USDC on arbitrum to hyperliquid`,
  `deposit 5 USDC to hyperliquid`,
  `withdraw 5 USDC from hyperliquid to ${S}`,
  `withdraw 5 USDC on base to ${S}`,
  `transfer 5 USDC from hyperliquid to ${S} on arbitrum`,
  `move 5 USDC from aave to ${S} on base`,
  `move 5 USDC to aave`,
  `move 5 USDC from base to arbitrum`,
  `move my ETH to robinhood`,
  `move 5 USDC on base to nate.eth`,
  `give 5 USDC on base to nate.eth`,
  `forward 5 USDC on base to nate.eth`,
  `pay nate.eth 5 USDC on base then swap the rest to ETH`,
  `swap 5 USDC to ETH on base and send it to ${S}`,
  `swap 5 USDC to ETH on base, send to ${S}`,
  `buy $5 of ETH and send it to ${S} on base`,
  `swap 0.01 ETH for WETH`,
  `swap 0.01 ETH for WETH then supply it to aave`,
  `swap 0.01 WETH for ETH on base`,
  `buy WETH with 0.01 ETH`,
  `supply 0.01 ETH to aave`,
  `approve aave to spend my USDC`,
  `revoke AAVE allowance for ${S} on base`,
  `what's my AAVE balance`,
  `what's my UNI balance`,
  `my morpho balance`,
  `vote to approve proposal 12`,
  `tip nate.eth $5 on base`,
  `tip @nate 5 USDC`,
  `send my Pudgy #2489 to ${S}`,
  `send 1 NFT to ${S} on base`,
  `send $5 worth of AAPL on robinhood to ${S}`,
  `how much gas`,
  `what's in my wallet`,
  `status of tx ${H}`,
]) {
  console.log(short(j(s)), '\n    -> ladder=', short(j(simulateLadder(s))).slice(0, 230), '| core=', isCoreActionAsk(s, { selectedChainId: null }), '| shape=', coreChainActionShape(s), '| typedApps=', j(typedAskAppSlugs(s)), '| chipApps=', j(askAppSlugs(s)))
}

console.log('\n===== guards =====')
const w = buildWethWrapTx(8453, BigInt(10) ** BigInt(16))!
console.log('wrap tx', j(w), 'guard', j(guardWethWrap(w, { chainId: 8453, wrapWei: BigInt(10) ** BigInt(16) })))
console.log('wrap guard, extra data', j(guardWethWrap({ ...w, data: w.data + '00' }, { chainId: 8453, wrapWei: BigInt(10) ** BigInt(16) })))
console.log('wrap guard, empty data', j(guardWethWrap({ ...w, data: '0x' }, { chainId: 8453, wrapWei: BigInt(10) ** BigInt(16) })))
console.log('wrap guard, other chain', j(guardWethWrap({ ...w, chainId: 1 }, { chainId: 8453, wrapWei: BigInt(10) ** BigInt(16) })))
const u = buildWethUnwrapTx(8453, BigInt(10) ** BigInt(16))!
console.log('unwrap tx', j(u), 'guard', j(guardWethUnwrap(u, { chainId: 8453, unwrapWei: BigInt(10) ** BigInt(16) })))
console.log('unwrap guard, value', j(guardWethUnwrap({ ...u, value: '1' }, { chainId: 8453, unwrapWei: BigInt(10) ** BigInt(16) })))
const r = buildRevokeTx(8453, T, S)
console.log('revoke tx', j(r), 'guard', j(guardRevokeTx(r, { chainId: 8453, token: T, spender: S })))
console.log('revoke guard chainId as string', j(guardRevokeTx({ ...r, chainId: '8453' as unknown as number }, { chainId: 8453, token: T, spender: S })))
