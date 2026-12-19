// npx tsx scripts/probe-checkout-stock-ways.ts: what the pay page's list of ways would show for a real wallet (2026-12-19).
// Read-only: the same wallet read and the same rules the fund door uses. HOLDER_ENS=name.eth to pick the wallet.
import fs from 'node:fs'
for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) { const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim() }
process.env.CHECKOUT_STOCK_SOURCES = '1'
import { createPublicClient, http } from 'viem'
import { mainnet } from 'viem/chains'
const R = '..'
async function main() {
  const { readHoldings, rulesFor } = await import(`${R}/lib/checkout/fund-server`)
  const { sourcesOf } = await import(`${R}/lib/checkout/funding`)
  const { fundTargetFor } = await import(`${R}/lib/crypto-pay/fund-ask`)
  const { directWays } = await import(`${R}/lib/checkout/stock-direct-server`)
  const holder = (await createPublicClient({ chain: mainnet, transport: http(`https://eth-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`) }).getEnsAddress({ name: process.env.HOLDER_ENS ?? 'nategeier.eth' }))!
  const chains = await readHoldings(holder, true)
  if (!chains) return console.log('wallet not read')
  const src = sourcesOf(chains, fundTargetFor('USDC', 'Base')!, rulesFor(process.env))
  console.log('rows in server order:', src.length, '| robinhood gas $', chains.find((c: any) => c.key === 'robinhood')?.nativeUsd)
  src.forEach((s: any, i: number) => console.log(String(i + 1).padStart(2), s.kind.padEnd(6), s.symbol.padEnd(6), s.chainName.padEnd(16), '$' + s.valueUsd.toFixed(2), s.unavailable ?? ''))
  for (const amount of [40, 60, 150, 250]) {
    const w = directWays(amount, chains, src, null, false)
    console.log(`direct, order $${amount}:`, w.plan ? `${(w.plan as any).kind} ${((w.plan as any).legs ?? []).map((l: any) => `${l.amount} ${l.symbol}`).join(' + ')}` : 'no plan', '| most', w.mostUsd)
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
