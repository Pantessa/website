// REVIEW PROBE (read-only lane). Pure calls; deleted after the review.
import { simulateLadder } from './ask-ladder'
import { isCoreActionAsk } from '../lib/core-actions'
import { runAllowanceTurn } from '../lib/core-actions/allowance'
import { makeReadsLayer, type ReadsIo } from '../lib/core-actions/reads'
import { encodeFunctionData, erc20Abi } from 'viem'
const j = (x: unknown) => JSON.stringify(x)
const S = '0x49c2a8a2cd1d8e1f0f4b2e5d7c3a9b8e6f1d2c3b'
const fakeIo = new Proxy({}, { get: (_t, k) => async (...a: unknown[]) => (k === 'balance' ? { chainId: a[0], status: 'unlisted' } : k === 'ensAddress' ? { status: 'ok', value: null } : { status: 'failed', chainId: a[0] }) }) as unknown as ReadsIo
const reads = makeReadsLayer(fakeIo)
async function main() {
  for (const s of ['set my spending limit to $50 a day', 'increase my daily spend limit', 'raise my allowance', 'give me access to plus', 'grant access', 'remove spending limit', 'cancel my spending cap', 'revoke permissions', 'reset permissions', 'clear my approvals']) {
    const body = await runAllowanceTurn({ message: s, selectedChainId: null, contentOrigin: 'first-party', trace: () => {} } as never, {} as never)
    console.log(j(s), '\n   ladder=', j(simulateLadder(s)).slice(0, 90), 'autoRouterBypass=', isCoreActionAsk(s), '\n   reply=', body?.reply.slice(0, 210))
  }
  for (const s of ['do i have plus', 'my creator balance', 'my base balance', 'how much time do i have left']) {
    const noWallet = await reads.run({ message: s, selectedChainId: null, contentOrigin: 'first-party', trace: () => {} } as never)
    const withWallet = await reads.run({ message: s, walletAddress: S, selectedChainId: null, contentOrigin: 'first-party', trace: () => {} } as never)
    console.log(j(s), 'autoRouterBypass=', isCoreActionAsk(s), '\n   no wallet ->', noWallet?.reply.slice(0, 120), '\n   wallet    ->', withWallet?.reply.slice(0, 200))
  }
  const ens = await reads.run({ message: 'what address is nate.base.eth', selectedChainId: null, contentOrigin: 'first-party', trace: () => {} } as never)
  console.log('ENS null (viem maps a CCIP gateway HttpError to null) ->', ens?.reply)
  try {
    encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: ['0x49C2a8a2cd1d8e1f0f4b2e5d7c3a9b8e6f1d2c3B' as `0x${string}`, BigInt(1)] })
    console.log('bad-checksum address ENCODED')
  } catch (e) {
    console.log('bad-checksum address throws at encode:', (e as Error).message.split('\n')[0])
  }
}
main().then(() => process.exit(0))
