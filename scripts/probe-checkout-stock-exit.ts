// npx tsx scripts/probe-checkout-stock-exit.ts — is there a way OUT of Robinhood Chain for a checkout payment?
//
// Pantessa Checkout step 3 would let a guest pay with a tokenized stock: sell it for USDG on Robinhood Chain, then
// move the dollars to USDC on Base. lib/lifi-bridge funds INTO Robinhood Chain; the way out was never measured.
// Read-only: LiFi quotes only, from an address that signs nothing. Nothing is built, approved or sent.
//
//   SYMBOLS=AAPL,TSLA,SPY SIZES=50,500,2000 npx tsx scripts/probe-checkout-stock-exit.ts
import fs from 'node:fs'
import path from 'node:path'
import { chainById } from '../lib/chains'
import { dynamicTokensFor, ensureTokenList } from '../lib/token-list'
import { ROBINHOOD_CHAIN_ID } from '../lib/lifi-destinations'
import { TREASURY_ADDRESS } from '../lib/fees'

if (!process.env.LIFI_API_KEY) {
  try {
    const m = fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8').match(/^LIFI_API_KEY=(.*)$/m)
    if (m) process.env.LIFI_API_KEY = m[1].replace(/^["']|["']$/g, '').trim()
  } catch {}
}
const BASE = 8453
const SYMBOLS = (process.env.SYMBOLS ?? 'AAPL,TSLA,NVDA,SPY').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
const SIZES = (process.env.SIZES ?? '50,500,2000').split(',').map(Number).filter((n) => n > 0)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type Q = { ok: true; tool: string; toAmount: bigint; toAmountMin: bigint; seconds: number | null; steps: string } | { ok: false; error: string }
async function quote(fromChain: number, fromToken: string, toChain: number, toToken: string, atoms: bigint): Promise<Q> {
  const url = new URL('https://li.quest/v1/quote')
  const q: Record<string, string> = { fromChain: String(fromChain), toChain: String(toChain), fromToken, toToken, fromAmount: atoms.toString(), fromAddress: TREASURY_ADDRESS, slippage: '0.01' }
  for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v)
  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Response
    try {
      res = await fetch(url, { headers: { accept: 'application/json', ...(process.env.LIFI_API_KEY ? { 'x-lifi-api-key': process.env.LIFI_API_KEY } : {}) }, signal: AbortSignal.timeout(25_000) })
    } catch (err) {
      return { ok: false, error: `no answer: ${(err as Error).message.slice(0, 60)}` }
    }
    if (res.status === 429) { await sleep(8_000); continue }
    const body = await res.json().catch(() => null)
    if (!res.ok || !body?.estimate) return { ok: false, error: `${res.status} ${String(body?.message ?? body?.code ?? '').slice(0, 110)}` }
    const steps = Array.isArray(body.includedSteps) ? body.includedSteps.map((s: { tool?: string; type?: string }) => `${s.type}:${s.tool}`).join(' > ') : ''
    return { ok: true, tool: String(body.tool), toAmount: BigInt(body.estimate.toAmount), toAmountMin: BigInt(body.estimate.toAmountMin), seconds: Number.isFinite(body.estimate.executionDuration) ? Number(body.estimate.executionDuration) : null, steps }
  }
  return { ok: false, error: 'rate limited' }
}
const usd6 = (a: bigint) => (Number(a) / 1e6).toFixed(2)

async function main() {
  await ensureTokenList(ROBINHOOD_CHAIN_ID)
  const listed = dynamicTokensFor(ROBINHOOD_CHAIN_ID)
  const hood = chainById(ROBINHOOD_CHAIN_ID)
  const usdg = hood?.tokens.USDG
  const usdc = chainById(BASE)?.tokens.USDC
  if (!hood || !usdg || !usdc) throw new Error('registry is missing Robinhood Chain, USDG or Base USDC')
  console.log(`probe at ${new Date().toISOString()} (New York ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit' })})`)
  console.log(`USDG ${usdg.address} (${usdg.decimals} dp) on ${ROBINHOOD_CHAIN_ID}; USDC ${usdc.address} on ${BASE}\n`)

  console.log('── leg B: USDG on Robinhood Chain → USDC on Base ──')
  for (const usd of SIZES) {
    const r = await quote(ROBINHOOD_CHAIN_ID, usdg.address, BASE, usdc.address, BigInt(Math.round(usd * 10 ** usdg.decimals)))
    console.log(r.ok ? `  $${usd}: ${r.tool} [${r.steps}] → ${usd6(r.toAmount)} USDC (min ${usd6(r.toAmountMin)}, ${(100 * (1 - Number(r.toAmountMin) / 1e6 / usd)).toFixed(2)}% short), ~${r.seconds ?? '?'}s` : `  $${usd}: NO ROUTE (${r.error})`)
    await sleep(1200)
  }

  for (const sym of SYMBOLS) {
    const t = hood.tokens[sym] ?? listed.find((x) => x.symbol.toUpperCase() === sym)
    if (!t) { console.log(`\n${sym}: not in the registry`); continue }
    console.log(`\n── ${sym} ${t.address} (${t.decimals} dp) ──`)
    const one = await quote(ROBINHOOD_CHAIN_ID, t.address, ROBINHOOD_CHAIN_ID, usdg.address, BigInt(10) ** BigInt(t.decimals) / BigInt(100))
    if (!one.ok) { console.log(`  leg A (sell 0.01 ${sym} → USDG): NO ROUTE (${one.error})`); await sleep(1200); continue }
    const px = (Number(one.toAmount) / 10 ** usdg.decimals) * 100
    console.log(`  leg A, 0.01 share: ${one.tool} [${one.steps}] → implies $${px.toFixed(2)} a share`)
    for (const usd of SIZES) {
      const atoms = BigInt(Math.round((usd / px) * 1e6)) * BigInt(10) ** BigInt(t.decimals - 6)
      await sleep(1200)
      const a = await quote(ROBINHOOD_CHAIN_ID, t.address, ROBINHOOD_CHAIN_ID, usdg.address, atoms)
      console.log(a.ok ? `  leg A $${usd}: ${a.tool} → ${(Number(a.toAmount) / 10 ** usdg.decimals).toFixed(2)} USDG (min ${(Number(a.toAmountMin) / 10 ** usdg.decimals).toFixed(2)}; ${(100 * (1 - Number(a.toAmount) / 10 ** usdg.decimals / usd)).toFixed(2)}% under the small-size price)` : `  leg A $${usd}: NO ROUTE (${a.error})`)
      await sleep(1200)
      const d = await quote(ROBINHOOD_CHAIN_ID, t.address, BASE, usdc.address, atoms)
      console.log(d.ok ? `  direct $${usd} → USDC on Base: ${d.tool} [${d.steps}] → ${usd6(d.toAmount)} (min ${usd6(d.toAmountMin)}), ~${d.seconds ?? '?'}s` : `  direct $${usd} → USDC on Base: NO ROUTE (${d.error})`)
    }
  }
}
main().catch((err) => { console.error(err); process.exit(1) })
