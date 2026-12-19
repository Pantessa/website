// npx tsx scripts/probe-checkout-stock-batch.ts: is the combined share payment all-or-nothing on Robinhood Chain (2026-12-19)?
// Read-only: eth_call with state overrides for that one call. Nothing is signed, approved or sent.
//   1. Permit2's batch permitTransferFrom moves three real holdings to one payee in one call;
//   2. the same call reverts WHOLE when one token is not approved, or one amount is more than is held;
//   3. lib/checkout/stock-direct receiptPays reads a real mined transfer, and refuses it for another payee or amount.
import fs from 'node:fs'
for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) { const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim() }
import { createPublicClient, encodeAbiParameters, erc20Abi, http, keccak256, maxUint256, toHex, parseAbiItem } from 'viem'
import { mainnet } from 'viem/chains'
import { PERMIT2, batchCalldata, sendPlan, receiptPays, type DirectQuote } from '../lib/checkout/stock-direct'
async function main() {
  const { publicClientFor } = await import('../lib/chains')
  const c = publicClientFor(4663)!
  const holder = (await createPublicClient({ chain: mainnet, transport: http(`https://eth-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`) }).getEnsAddress({ name: 'nategeier.eth' }))!
  const PAYEE = '0x1111111111111111111111111111111111111111' as const
  const toks = { AAPL: '0xaf3d76f1834a1d425780943c99ea8a608f8a93f9', SPY: '0x117cc2133c37b721f49de2a7a74833232b3b4c0c', GOOGL: '0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3' } as const
  // OpenZeppelin v5 namespaced ERC20 storage: balances at base, allowances at base + 1.
  const BASE = BigInt('0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00')
  const slotOf = (key: `0x${string}`, slot: bigint) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [key, slot]))
  const balSlot = slotOf(holder, BASE)
  const bal = await c.readContract({ address: toks.AAPL, abi: erc20Abi, functionName: 'balanceOf', args: [holder] })
  const raw = await c.getStorageAt({ address: toks.AAPL, slot: balSlot })
  console.log('storage layout guess matches balanceOf:', BigInt(raw ?? '0x0') === bal)
  const allowSlot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [PERMIT2, slotOf(holder, BASE + BigInt(1))]))
  const legs = (await Promise.all(Object.entries(toks).map(async ([symbol, token]) => ({ symbol, token, decimals: 18, atoms: ((await c.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [holder] })) / BigInt(3)).toString(), priceUsd: 1, priceAsOf: 0, feed: '', usd: 1 }))))
  const quote = { payer: holder.toLowerCase(), legs, nonce: '987654321987654321', deadline: Math.floor(Date.now() / 1000) + 600 } as unknown as DirectQuote
  const plan = sendPlan(quote, PAYEE)
  if (plan.kind !== 'batch') throw new Error('expected a batch')
  const data = batchCalldata(plan, holder, '0x' + '00'.repeat(65) as `0x${string}`)
  // Read-only: the holder's address is given code that answers EIP-1271 "valid" (standing in for the signature this
  // script cannot make), and each token's allowance to Permit2 is set, for THIS call only. Nothing is sent.
  const erc1271 = '0x631626ba7e60e01b60005260206000f3' as const
  const stateOverride = (tokens: readonly string[]) => [{ address: holder, code: erc1271 }, ...tokens.map((t) => ({ address: t as `0x${string}`, stateDiff: [{ slot: allowSlot, value: toHex(maxUint256) }] }))]
  const run = async (name: string, d: `0x${string}`, toksOverridden: readonly string[]) => {
    try { await c.call({ account: holder, to: PERMIT2, data: d, stateOverride: stateOverride(toksOverridden) }); console.log(name, '-> SUCCEEDS') } catch (e) { console.log(name, '-> REVERTS:', (e as Error).message.split('\n')[0].slice(0, 120)) }
  }
  await run('batch of AAPL + SPY + GOOGL to one payee, all approved', data, Object.values(toks))
  await run('same batch, GOOGL not approved (one leg cannot move)', data, [toks.AAPL, toks.SPY])
  const over = sendPlan({ ...quote, legs: legs.map((l, i) => (i === 1 ? { ...l, atoms: (BigInt(l.atoms) * BigInt(10)).toString() } : l)) } as DirectQuote, PAYEE)
  if (over.kind === 'batch') await run('same batch, SPY amount more than the wallet holds', batchCalldata(over, holder, '0x' + '00'.repeat(65) as `0x${string}`), Object.values(toks))
  try { const g = await c.estimateGas({ account: holder, to: PERMIT2, data, stateOverride: stateOverride(Object.values(toks)) }); console.log('batch gas estimate', g) } catch (e) { console.log('batch gas estimate not available:', (e as Error).message.split('\n')[0].slice(0, 100)) }
  // The proof, against a real mined transfer: the newest AAPL Transfer on chain, treated as if it were a quote's.
  const head = await c.getBlockNumber()
  const logs = await c.getLogs({ address: toks.AAPL, event: parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)'), fromBlock: head - BigInt(200000), toBlock: head })
  const last = logs.at(-1)
  if (!last) return console.log('no recent AAPL transfer to test the proof on')
  const receipt = await c.getTransactionReceipt({ hash: last.transactionHash })
  const q = { legs: [{ symbol: 'AAPL', token: toks.AAPL, decimals: 18, atoms: last.args.value!.toString(), priceUsd: 1, priceAsOf: 0, feed: '', usd: 1 }], fromBlock: (receipt.blockNumber - BigInt(1)).toString() }
  console.log('real receipt', last.transactionHash.slice(0, 12), 'logs', receipt.logs.length, '| proves its own transfer:', receiptPays(receipt, q, last.args.to!).ok, '| to another payee:', receiptPays(receipt, q, PAYEE).ok, '| one atom more:', receiptPays(receipt, { ...q, legs: [{ ...q.legs[0], atoms: (last.args.value! + BigInt(1)).toString() }] }, last.args.to!).ok, '| quote made after it:', receiptPays(receipt, { ...q, fromBlock: receipt.blockNumber.toString() }, last.args.to!).ok)
}
main().catch((e) => { console.error(e); process.exit(1) })
