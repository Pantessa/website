// npx tsx scripts/probe-checkout-stock-direct.ts: can a buyer pay a Checkout order by SENDING a Robinhood Chain
// stock token straight to the merchant (2026-12-19)?
//
// Read-only. eth_call, eth_getCode, eth_estimateGas and ENS reads; nothing is signed, approved or sent.
//   HOLDER=0x… SYMBOLS=AAPL,SPY,ANT,MSFT,GOOGL,COIN npx tsx scripts/probe-checkout-stock-direct.ts
import fs from 'node:fs'
import path from 'node:path'
import { createPublicClient, encodeFunctionData, erc20Abi, formatEther, formatUnits, http, parseAbi } from 'viem'
import { mainnet } from 'viem/chains'
import { chainById, publicClientFor } from '../lib/chains'
import { dynamicTokensFor, ensureTokenList } from '../lib/token-list'
import { isRobinhoodStockSymbol } from '../lib/stock-list'
import { robinhoodStockTokens } from '../lib/wallet-view'
import { usdPerToken } from '../lib/usd-probe'

for (const line of (() => { try { return fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8').split('\n') } catch { return [] } })()) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim()
}
const CHAIN = 4663
const SYMBOLS = (process.env.SYMBOLS ?? 'AAPL,SPY,ANT,MSFT,GOOGL,COIN,TSLA,NVDA').split(',').map((s) => s.trim().toUpperCase())
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11'
const SEL = { permit: 'd505accf', transferWithAuthorization: 'e3ee160e', receiveWithAuthorization: 'ef55bec6', authorizationState: 'e94a0102', nonces: '7ecebe00', DOMAIN_SEPARATOR: '3644e515', eip712Domain: '84b0196e' }
const IMPL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
const BEACON_SLOT = '0xa3f0ad74e5423aeb0fa4a5a5c46a5e1a8b0b6e0d5d0f7c9a3b8e0c1a3d4c5d50'
const PROBE = parseAbi(['function DOMAIN_SEPARATOR() view returns (bytes32)', 'function nonces(address) view returns (uint256)', 'function authorizationState(address,bytes32) view returns (bool)', 'function paused() view returns (bool)'])
const RECIPIENT = '0x1111111111111111111111111111111111111111' as const

async function main() {
  const client = publicClientFor(CHAIN)
  if (!client) throw new Error('no client for 4663')
  await ensureTokenList(CHAIN)
  const listed = dynamicTokensFor(CHAIN)
  const stocks = new Map(robinhoodStockTokens().map((t) => [t.symbol.toUpperCase(), t]))
  console.log(`probe at ${new Date().toISOString()} (New York ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit' })})`)
  console.log(`chain list: ${listed.length} tokens, ${stocks.size} stocks`)

  let holder = process.env.HOLDER as `0x${string}` | undefined
  if (!holder) {
    try {
      const eth = createPublicClient({ chain: mainnet, transport: http(process.env.ALCHEMY_API_KEY ? `https://eth-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}` : undefined) })
      holder = (await eth.getEnsAddress({ name: process.env.HOLDER_ENS ?? 'nategeier.eth' })) ?? undefined
    } catch (e) { console.log(`ENS not resolved: ${(e as Error).message.slice(0, 80)}`) }
  }
  console.log(`holder: ${holder ? `${holder.slice(0, 6)}…${holder.slice(-4)}` : 'none'}`)

  const gasPrice = await client.getGasPrice()
  const fees = await client.estimateFeesPerGas().catch(() => null)
  const ethUsd = (await usdPerToken(8453, 'ETH').catch(() => null))?.usd ?? 0
  const native = holder ? await client.getBalance({ address: holder }) : BigInt(0)
  console.log(`gas price ${formatUnits(gasPrice, 9)} gwei${fees?.maxFeePerGas ? ` (max fee ${formatUnits(fees.maxFeePerGas, 9)})` : ''}; ETH ~$${ethUsd.toFixed(0)}; holder native ${formatEther(native)} ETH`)
  for (const [name, addr] of [['Permit2', PERMIT2], ['Multicall3', MULTICALL3]] as const) {
    const code = await client.getCode({ address: addr }).catch(() => undefined)
    console.log(`${name} at ${addr}: ${code && code !== '0x' ? `${(code.length - 2) / 2} bytes of code` : 'NO CODE'}`)
  }
  // EIP-7702: an EOA can carry code only on a chain that has it. A cheap tell is whether the node knows the tx type.
  console.log('')

  for (const symbol of SYMBOLS) {
    const t = stocks.get(symbol)
    const inList = listed.find((x) => x.symbol.toUpperCase() === symbol)
    if (!t) { console.log(`${symbol}: NOT a stock source (in chain list: ${!!inList}; isRobinhoodStockSymbol: ${isRobinhoodStockSymbol(symbol)})\n`); continue }
    const addr = t.address as `0x${string}`
    const code = (await client.getCode({ address: addr })) ?? '0x'
    const implRaw = await client.getStorageAt({ address: addr, slot: IMPL_SLOT }).catch(() => undefined)
    const impl = implRaw && BigInt(implRaw) !== BigInt(0) ? (`0x${implRaw.slice(26)}` as `0x${string}`) : null
    const implCode = impl ? ((await client.getCode({ address: impl })) ?? '0x') : ''
    const body = (code + implCode).toLowerCase()
    const has = Object.fromEntries(Object.entries(SEL).map(([k, s]) => [k, body.includes(s)]))
    const call = async (fn: 'DOMAIN_SEPARATOR' | 'paused') => client.readContract({ address: addr, abi: PROBE, functionName: fn }).then((v) => String(v).slice(0, 14)).catch(() => 'reverts')
    const nonces = await client.readContract({ address: addr, abi: PROBE, functionName: 'nonces', args: [RECIPIENT] }).then(String).catch(() => 'reverts')
    const authState = await client.readContract({ address: addr, abi: PROBE, functionName: 'authorizationState', args: [RECIPIENT, `0x${'00'.repeat(32)}`] }).then(String).catch(() => 'reverts')
    const probe = await usdPerToken(CHAIN, symbol).catch(() => null)
    const price = probe?.usd ?? null
    let line = `${symbol} ${addr} dp ${t.decimals}; code ${(code.length - 2) / 2}b${impl ? `, proxy -> ${impl.slice(0, 10)}… ${(implCode.length - 2) / 2}b` : ', no 1967 impl slot'}\n`
    line += `  selectors in bytecode: ${Object.entries(has).map(([k, v]) => `${k}=${v ? 'yes' : 'no'}`).join(' ')}\n`
    line += `  calls: DOMAIN_SEPARATOR ${await call('DOMAIN_SEPARATOR')} · nonces ${nonces} · authorizationState ${authState} · paused ${await call('paused')}\n`
    line += `  price read: ${probe ? `$${probe.usd.toFixed(2)} via ${probe.via}` : "none"}\n`
    if (holder) {
      const bal = await client.readContract({ address: addr, abi: erc20Abi, functionName: 'balanceOf', args: [holder] })
      line += `  holder balance ${formatUnits(bal, t.decimals)}${price ? ` (~$${(Number(formatUnits(bal, t.decimals)) * price).toFixed(2)})` : ''}\n`
      if (bal > BigInt(0)) {
        const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [RECIPIENT, bal / BigInt(2)] })
        try {
          const gas = await client.estimateGas({ account: holder, to: addr, data })
          const wei = gas * (fees?.maxFeePerGas ?? gasPrice)
          line += `  transfer of half to a fresh address: estimates ${gas} gas = ${formatEther(wei)} ETH (~$${(Number(formatEther(wei)) * ethUsd).toFixed(5)}); holder ${native >= wei ? 'CAN' : 'CANNOT'} pay it\n`
        } catch (e) { line += `  transfer simulation REFUSED: ${(e as Error).message.split('\n')[0].slice(0, 160)}\n` }
      }
    }
    console.log(line)
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
