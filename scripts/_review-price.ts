// REVIEW PROBE (read-only lane). RPC READS only (quoter eth_calls + token list GETs). Deleted after the review.
import { parseUnits } from 'viem'
import { chainById, primaryStable, publicClientFor } from '../lib/chains'
import { resolveToken, tokenDecimals } from '../lib/cow'
import { ensureTokenList } from '../lib/token-list'
import { usdPerToken } from '../lib/usd-probe'
import { FEE_TIERS, QUOTER_V2_ABI } from '../lib/uniswap-venue'
import { usdToAtoms } from '../lib/transfer-exec'

async function main() {
  console.log('parseUnits("0005", 18) =', parseUnits('0005', 18).toString(), '| parseUnits("0500", 6) =', parseUnits('0500', 6).toString())
  console.log('usdToAtoms("5", 0.00025, 18) =', usdToAtoms('5', 0.00025, 18)?.toString(), '(a $5 ask at a planted $0.00025 price = 20,000 tokens)')
  for (const [chainId, syms] of [
    [8453, ['ETH', 'cbBTC', 'AERO', 'BRETT', 'TOSHI', 'DEGEN', 'VIRTUAL', 'ZORA', 'MORPHO', 'WELL', 'cbETH', 'wstETH', 'EURC', 'KAITO', 'HIGHER', 'MOG', 'SPX', 'CLANKER', 'AIXBT', 'DRB']],
    [42161, ['ARB', 'GMX', 'PENDLE', 'MAGIC', 'LINK']],
  ] as [number, string[]][]) {
    const chain = chainById(chainId)!
    const client = publicClientFor(chainId)!
    const stable = primaryStable(chainId)!
    await ensureTokenList(chainId)
    console.log(`\n== ${chain.name} (stable ${stable.symbol}) ==`)
    for (const sym of syms) {
      const addr = resolveToken(sym, chainId)
      if (!addr) {
        console.log(`${sym}: not resolvable`)
        continue
      }
      const dec = tokenDecimals(sym, chainId) ?? 18
      const one = BigInt(10) ** BigInt(dec)
      const tiers: string[] = []
      for (const fee of FEE_TIERS) {
        try {
          const { result } = await client.simulateContract({
            address: chain.uniswap!.quoterV2,
            abi: QUOTER_V2_ABI,
            functionName: 'quoteExactInputSingle',
            args: [{ tokenIn: addr as `0x${string}`, tokenOut: stable.address, amountIn: one, fee, sqrtPriceLimitX96: BigInt(0) }],
          })
          tiers.push(`${fee}:$${(Number(result[0]) / 10 ** stable.decimals).toPrecision(5)}`)
        } catch {
          tiers.push(`${fee}:none`)
        }
      }
      const p = await usdPerToken(chainId, sym).catch((e) => ({ usd: NaN, via: `threw ${(e as Error).message.slice(0, 40)}` }))
      console.log(`${sym.padEnd(8)} ${addr}  tiers[${tiers.join(' ')}]  usdPerToken=${p ? `$${p.usd} via ${p.via}` : 'null'}`)
    }
  }
}
main().then(() => process.exit(0))
