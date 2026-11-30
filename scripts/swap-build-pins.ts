// Pins for squad app-transact, lane SERVER (2026-11-30): wire C, one spot
// swap as JSON (POST /api/swap/build, GET /api/swap/allowlist) and the
// unsigned-turn meter on it and on POST /api/tx/refresh.
//   npx tsx scripts/swap-build-pins.ts                    (pure + direct halves)
//   BASE=http://localhost:PORT npx tsx scripts/swap-build-pins.ts
// Every build is for a THROWAWAY random address on Base. Nothing is funded,
// signed or sent. The direct half calls lib/app-swap buildAppSwap with a
// stand-in balance reader and dry-run (its test seams) so the unblocked
// shape is pinned without money; it reads live Base quotes over RPC and the
// TEST database (DATABASE_URL in this process), and is skipped without one.
import { decodeFunctionData, erc20Abi, parseEther, parseUnits } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { APP_SWAP_VENUE, buildAppSwap, parseAppSwapBody, swapAllowlist, type AppSwapInput } from '../lib/app-swap'
import { limitKeysFor, UNSIGNED_IP_HOURLY_CAP, UNSIGNED_WALLET_HOURLY_CAP } from '../lib/turn-limits'
import { SWAP_ROUTER_02_ABI } from '../lib/uniswap-venue'
import { LINK_SWAP_FEE_BPS, SWAP_FEE_BPS } from '../lib/fees'
import type { BalanceReader } from '../lib/affordability'

type Check = (name: string, ok: boolean, extra?: string) => void

const BASE_ROUTER = '0x2626664c2603336e57b271c5c0b26f421741e481'
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const throwaway = () => privateKeyToAccount(generatePrivateKey()).address

type Allow = { chains: Record<string, { routers: { uniswapV3SwapRouter02: string }; spenders: { uniswapV3SwapRouter02: string }; treasury: string; tokens: Record<string, { address: string; decimals: number }> }> }

export function swapBuildPins(check: Check) {
  const ok = (b: unknown) => parseAppSwapBody(b)
  const from = '0x1111111111111111111111111111111111111111'
  const good = ok({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '0.001', chainId: '8453', from })
  check('swap-build: a well-formed body parses (chainId as a string)', good.ok && good.input.chainId === 8453 && good.input.sellToken === 'ETH')
  check('swap-build: chainId as a number is read too', ok({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '1', chainId: 8453, from }).ok)
  check('swap-build: a chain other than Base is refused', !ok({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '1', chainId: '1', from }).ok && !ok({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '1', chainId: '42161', from }).ok && !ok({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '1', from }).ok)
  check('swap-build: tokens are symbols, never addresses', !ok({ sellToken: BASE_USDC, buyToken: 'ETH', amountHuman: '1', chainId: '8453', from }).ok)
  check('swap-build: a zero, negative or malformed amount is refused', ['0', '-1', '1e3', '', '1.', 'abc', '0.0000000000000000001'].every((a) => !ok({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: a, chainId: '8453', from }).ok))
  check('swap-build: the same token on both sides, a bad from, a non-object body are refused', !ok({ sellToken: 'usdc', buyToken: 'USDC', amountHuman: '1', chainId: '8453', from }).ok && !ok({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '1', chainId: '8453', from: '0x12' }).ok && !ok(null).ok && !ok([1]).ok)
  const sneaky = ok({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '1', chainId: '8453', from, feeBps: 0, bps: 0, creator: from, recipient: from })
  check('swap-build: a caller-supplied feeBps / creator / recipient is never read into the build input', sneaky.ok && Object.keys(sneaky.input).sort().join(',') === 'amountHuman,buyToken,chainId,from,sellToken', sneaky.ok ? Object.keys(sneaky.input).join(',') : '')
  const slugs = [ok({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '1', chainId: '8453', from, linkSlug: 'Bad Slug!' }), ok({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '1', chainId: '8453', from, linkSlug: 'abcd' })]
  check('swap-build: a malformed linkSlug is simply no slug; a well-formed one is carried for the server to look up', slugs[0].ok && slugs[0].input.linkSlug === undefined && slugs[1].ok && slugs[1].input.linkSlug === 'abcd')
  const allow = swapAllowlist() as unknown as Allow
  const b = allow.chains['8453']
  check('swap-build: the allowlist pins Base SwapRouter02 as router AND approval spender, the treasury, and USDC', !!b && b.routers.uniswapV3SwapRouter02 === BASE_ROUTER && b.spenders.uniswapV3SwapRouter02 === BASE_ROUTER && /^0x[0-9a-f]{40}$/.test(b.treasury) && b.tokens.USDC?.address === BASE_USDC && b.tokens.USDC?.decimals === 6, JSON.stringify(b?.routers))
  check('swap-build: the allowlist carries Base only, for now', Object.keys(allow.chains).join(',') === '8453')
  check('swap-build: meter keys are scoped per route and never collide with chat windows', limitKeysFor('h', '0xAB', 'sb').join(',') === 'i:sb:h,w:sb:0xab' && limitKeysFor('h', '0xAB', 'tr').join(',') === 'i:tr:h,w:tr:0xab' && limitKeysFor('h', '0xAB').join(',') === 'i:h,w:0xab')
  check('swap-build: the caps are the chat caps (60 per wallet, 150 per IP, per hour)', UNSIGNED_WALLET_HOURLY_CAP === 60 && UNSIGNED_IP_HOURLY_CAP === 150)
  check('swap-build: the two fee tiers are 20 and 50 bps', SWAP_FEE_BPS === 20 && LINK_SWAP_FEE_BPS === 50)
}

/** A reader that says the wallet holds plenty: the unblocked shape, with no money anywhere. */
const richReader: BalanceReader = {
  native: async () => parseEther('100'),
  erc20: async (_c, token) => ({ balance: parseUnits('1000000', 18), decimals: token.toLowerCase() === BASE_USDC ? 6 : 18, symbol: token.toLowerCase() === BASE_USDC ? 'USDC' : 'TOKEN' }),
}
const emptyReader: BalanceReader = {
  native: async () => BigInt(0),
  erc20: async (_c, token) => ({ balance: BigInt(0), decimals: token.toLowerCase() === BASE_USDC ? 6 : 18, symbol: token.toLowerCase() === BASE_USDC ? 'USDC' : 'TOKEN' }),
}
const cleanDryRun = async () => null

type Built = {
  summary?: string
  quote?: { sell: { symbol: string; amount: string; usd?: number }; buyExpected: { symbol: string; amount: string | null }; buyMin: { symbol: string; amount: string }; slippageBps: number }
  fee?: { bps: number; usd?: number; creator?: string }
  steps?: { kind: string; label: string; title: string; tx: { to: string; data: string; value: string; chainId: number }; validUntil?: number }[]
  refresh?: { kind: string; stepIndex: number; params: Record<string, string> }
  expect?: { chainId: number; router: string; sellTokenAddress: string; buyTokenAddress: string; spender: string; treasury: string }
  guardrails?: unknown[]
  venue?: string
  blocked?: boolean
  blockKind?: string
  reasons?: string[]
  error?: string
}

/** The fee bips the swap's own multicall pays the treasury (sweepTokenWithFee / unwrapWETH9WithFee). */
function treasuryFeeBips(data: string): number | null {
  const mc = decodeFunctionData({ abi: SWAP_ROUTER_02_ABI, data: data as `0x${string}` })
  if (mc.functionName !== 'multicall') return null
  const calls = mc.args[1] as readonly `0x${string}`[]
  for (const c of calls) {
    const d = decodeFunctionData({ abi: SWAP_ROUTER_02_ABI, data: c })
    if (d.functionName === 'sweepTokenWithFee') return Number(d.args[3])
    if (d.functionName === 'unwrapWETH9WithFee') return Number(d.args[2])
  }
  return null
}

export const lastDirect: { ethUsdc?: Built; usdcEth?: Built; from?: string } = {}

/** Direct half: buildAppSwap with the seams. Live Base RPC + TEST DB. */
export async function swapBuildDirectPins(check: Check) {
  const from = throwaway()
  lastDirect.from = from
  const input = (o: Partial<AppSwapInput> & Record<string, unknown>) => {
    const p = parseAppSwapBody({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '0.001', chainId: '8453', from, ...o })
    if (!p.ok) throw new Error(p.detail)
    return p.input
  }
  const allow = (swapAllowlist() as unknown as Allow).chains['8453']

  // ETH → USDC: one swap step, value = the amount in wei, to = the router.
  const e = (await buildAppSwap(input({}), { reader: richReader, dryRun: cleanDryRun })).body as Built
  lastDirect.ethUsdc = e
  const es = e.steps?.[0]
  check('swap-build (direct): ETH→USDC for a throwaway address is ONE swap step to the allowlisted router, value = the amount in wei, chain 8453',
    e.steps?.length === 1 && es?.kind === 'swap' && es.tx.to === allow.routers.uniswapV3SwapRouter02 && es.tx.value === parseEther('0.001').toString() && es.tx.chainId === 8453 && /^0x[0-9a-f]+$/.test(es.tx.data),
    JSON.stringify({ n: e.steps?.length, kind: es?.kind, to: es?.tx.to, value: es?.tx.value, err: e.error ?? e.reasons }))
  check('swap-build (direct): the swap step carries validUntil (about 10 minutes out)', typeof es?.validUntil === 'number' && Math.abs(es.validUntil - Date.now() / 1000 - 600) < 60)
  check('swap-build (direct): quote, fee (20 bps, decided by the server), venue, guardrails, summary are all there',
    e.quote?.sell.symbol === 'ETH' && e.quote.sell.amount === '0.001' && e.quote.buyExpected.symbol === 'USDC' && Number(e.quote.buyExpected.amount) > 0 && Number(e.quote.buyMin.amount) > 0 && Number(e.quote.buyMin.amount) < Number(e.quote.buyExpected.amount) && e.quote.slippageBps === 50 && e.fee?.bps === 20 && e.venue === APP_SWAP_VENUE && Array.isArray(e.guardrails) && typeof e.summary === 'string',
    JSON.stringify({ quote: e.quote, fee: e.fee }))
  check('swap-build (direct): the swap multicall itself pays the treasury 20 bips', es ? treasuryFeeBips(es.tx.data) === 20 : false, es ? String(treasuryFeeBips(es.tx.data)) : 'no step')
  check('swap-build (direct): expect = { chainId, router, sellTokenAddress, buyTokenAddress, spender, treasury } from the allowlist',
    e.expect?.chainId === 8453 && e.expect.router === allow.routers.uniswapV3SwapRouter02 && e.expect.spender === allow.spenders.uniswapV3SwapRouter02 && e.expect.treasury === allow.treasury && e.expect.buyTokenAddress === BASE_USDC && e.expect.sellTokenAddress === allow.tokens.ETH?.address,
    JSON.stringify(e.expect))
  check('swap-build (direct): refresh re-quotes step 0 with the /api/tx/refresh params (kind uniswap-swap, fee tier as a string)',
    e.refresh?.kind === 'uniswap-swap' && e.refresh.stepIndex === 0 && e.refresh.params.sellToken === 'ETH' && e.refresh.params.buyToken === 'USDC' && e.refresh.params.amountHuman === '0.001' && e.refresh.params.chainId === '8453' && e.refresh.params.feeBps === '20' && !('linkSlug' in e.refresh.params),
    JSON.stringify(e.refresh))

  // USDC → ETH: approve first (to USDC, approve(spender = router, exact amount)), then the swap.
  const u = (await buildAppSwap(input({ sellToken: 'USDC', buyToken: 'ETH', amountHuman: '5' }), { reader: richReader, dryRun: cleanDryRun })).body as Built
  lastDirect.usdcEth = u
  const [ua, us] = u.steps ?? []
  let spender = ''
  let amount = BigInt(-1)
  try {
    const d = decodeFunctionData({ abi: erc20Abi, data: ua.tx.data as `0x${string}` })
    if (d.functionName === 'approve') {
      spender = String(d.args[0]).toLowerCase()
      amount = d.args[1] as bigint
    }
  } catch {
    /* not an approve */
  }
  check('swap-build (direct): USDC→ETH is approve then swap; the approve goes to USDC, value 0, and its calldata is ERC-20 approve(spender = the allowlist spender, exactly 5 USDC)',
    u.steps?.length === 2 && ua.kind === 'approve' && ua.tx.to === BASE_USDC && ua.tx.value === '0' && spender === allow.spenders.uniswapV3SwapRouter02 && amount === parseUnits('5', 6) && us.kind === 'swap' && us.tx.to === allow.routers.uniswapV3SwapRouter02 && us.tx.value === '0',
    JSON.stringify({ n: u.steps?.length, kinds: u.steps?.map((s) => s.kind), to: ua?.tx.to, spender, amount: amount.toString(), err: u.error ?? u.reasons }))
  check('swap-build (direct): USDC→ETH refresh points at the swap (stepIndex 1); the approve carries no validUntil', u.refresh?.stepIndex === 1 && u.refresh.params.sellToken === 'USDC' && ua?.validUntil === undefined && typeof us?.validUntil === 'number', JSON.stringify(u.refresh))
  check('swap-build (direct): USDC→ETH (native out) pays the treasury 20 bips through unwrapWETH9WithFee', us ? treasuryFeeBips(us.tx.data) === 20 : false)

  // Fee tier: a body feeBps changes nothing; a bogus slug is 20; a live link is 50.
  const f = (await buildAppSwap(input({ feeBps: '0', bps: 0 } as Record<string, unknown>), { reader: richReader, dryRun: cleanDryRun })).body as Built
  check('swap-build (direct): a caller-supplied feeBps (0) does not change the fee (still 20 bps in the response AND in the calldata)', f.fee?.bps === 20 && !!f.steps && treasuryFeeBips(f.steps[0].tx.data) === 20, JSON.stringify(f.fee))
  const bogus = (await buildAppSwap(input({ linkSlug: `zz${Date.now().toString(36)}` }), { reader: richReader, dryRun: cleanDryRun })).body as Built
  check('swap-build (direct): a linkSlug that names no link gets 20 bps and no linkSlug in the refresh', bogus.fee?.bps === 20 && !!bogus.refresh && !('linkSlug' in bogus.refresh.params), JSON.stringify(bogus.fee))
  if (process.env.DATABASE_URL) {
    const { PrismaClient } = await import('@prisma/client')
    const prisma = new PrismaClient()
    try {
      // Read-only: any live link on the TEST database.
      const link = await prisma.intentLink.findFirst({ where: { revoked: false, isInternal: false }, select: { id: true } })
      if (link) {
        const l = (await buildAppSwap(input({ sellToken: 'USDC', buyToken: 'ETH', amountHuman: '5', linkSlug: link.id }), { reader: richReader, dryRun: cleanDryRun })).body as Built
        check('swap-build (direct): a live link slug is the 50 bps tier, carried into the refresh params', l.fee?.bps === 50 && l.refresh?.params.feeBps === '50' && l.refresh.params.linkSlug === link.id, JSON.stringify({ fee: l.fee, refresh: l.refresh?.params }))
      } else console.log('  ⚪ swap-build (direct): no live link on this database — 50 bps pin skipped')
    } finally {
      await prisma.$disconnect()
    }
  }

  // Unfunded: the affordability gate withholds the steps.
  const poor = (await buildAppSwap(input({}), { reader: emptyReader, dryRun: cleanDryRun })).body as Built
  check('swap-build (direct): an empty wallet gets { blocked: true, blockKind: "funds", reasons: [sentence] } and no steps', poor.blocked === true && poor.blockKind === 'funds' && Array.isArray(poor.reasons) && typeof poor.reasons[0] === 'string' && !poor.steps, JSON.stringify(poor).slice(0, 200))
  // A revert at the dry-run withholds too.
  const rev = (await buildAppSwap(input({}), { reader: richReader, dryRun: async () => ({ blocked: true, blockKind: 'execution', reasons: 'the rebuilt swap would revert on-chain (test)' }) })).body as Built
  check('swap-build (direct): a dry-run revert answers blocked (execution) and no steps', rev.blocked === true && rev.blockKind === 'execution' && !rev.steps)
  // With an approval in front, only the approval is simulated (the swap would revert on the missing allowance).
  const seen: string[] = []
  await buildAppSwap(input({ sellToken: 'USDC', buyToken: 'ETH', amountHuman: '5' }), { reader: richReader, dryRun: async (_tx, what) => (seen.push(what), null) })
  check('swap-build (direct): with an approval in front, the dry-run covers the approval only; without one, the swap', seen.join(',') === 'approval', seen.join(','))
}

export async function swapBuildServedPins(check: Check, base: string) {
  const j = async (r: Response) => {
    const t = await r.text()
    try {
      return JSON.parse(t) as Built & Record<string, unknown>
    } catch {
      return { raw: t.slice(0, 120) } as unknown as Built & Record<string, unknown>
    }
  }
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const from = throwaway()

  const al = await fetch(`${base}/api/swap/allowlist`)
  const alB = (await al.json()) as Allow
  check('swap-build (served): GET /api/swap/allowlist answers the pinned addresses', al.status === 200 && JSON.stringify(alB) === JSON.stringify(swapAllowlist()), `${al.status}`)

  const eth = await post('/api/swap/build', { sellToken: 'ETH', buyToken: 'USDC', amountHuman: '0.001', chainId: '8453', from })
  const ethB = await j(eth)
  check('swap-build (served): ETH→USDC for an unfunded throwaway answers 200 { blocked: true, blockKind: "funds", reasons } with no steps', eth.status === 200 && ethB.blocked === true && ethB.blockKind === 'funds' && Array.isArray(ethB.reasons) && !ethB.steps, `${eth.status} ${JSON.stringify(ethB).slice(0, 220)}`)
  const usdc = await post('/api/swap/build', { sellToken: 'USDC', buyToken: 'ETH', amountHuman: '5', chainId: '8453', from })
  const usdcB = await j(usdc)
  check('swap-build (served): USDC→ETH for an unfunded throwaway is blocked on funds the same way', usdc.status === 200 && usdcB.blocked === true && usdcB.blockKind === 'funds' && !usdcB.steps, `${usdc.status} ${JSON.stringify(usdcB).slice(0, 220)}`)
  const sneaky = await post('/api/swap/build', { sellToken: 'ETH', buyToken: 'USDC', amountHuman: '0.001', chainId: '8453', from, feeBps: 0 })
  const sneakyB = await j(sneaky)
  check('swap-build (served): a body feeBps is not a refusal and not a lever (same answer as without it)', sneaky.status === 200 && sneakyB.blocked === ethB.blocked && sneakyB.blockKind === ethB.blockKind, `${sneaky.status}`)
  const unk = await post('/api/swap/build', { sellToken: 'NOPECOINZZ', buyToken: 'USDC', amountHuman: '1', chainId: '8453', from })
  const unkB = await j(unk)
  check('swap-build (served): an unknown token is 400 bad_request', unk.status === 400 && unkB.error === 'bad_request', `${unk.status} ${JSON.stringify(unkB)}`)
  const arb = await post('/api/swap/build', { sellToken: 'ETH', buyToken: 'USDC', amountHuman: '0.001', chainId: '42161', from })
  check('swap-build (served): a non-Base chain is 400 bad_request', arb.status === 400 && (await j(arb)).error === 'bad_request')
  const bogus = await post('/api/swap/build', { sellToken: 'ETH', buyToken: 'USDC', amountHuman: '0.001', chainId: '8453', from, linkSlug: `zz${Date.now().toString(36)}` })
  const bogusB = await j(bogus)
  check('swap-build (served): a bogus linkSlug is no error (base rate; the fee itself is pinned in the direct half)', bogus.status === 200 && bogusB.blocked === true, `${bogus.status}`)
  const garbage = await fetch(`${base}/api/swap/build`, { method: 'POST', body: 'nope' })
  check('swap-build (served): a body that is not JSON is 400 bad_request', garbage.status === 400 && (await j(garbage)).error === 'bad_request')

  // The refresh contract: the direct build's recipe, passed back to /api/tx/refresh.
  if (lastDirect.usdcEth?.refresh && lastDirect.from) {
    const r = lastDirect.usdcEth.refresh
    const rr = await post('/api/tx/refresh', { kind: r.kind, ...r.params, from: lastDirect.from })
    const rrB = await j(rr)
    check('swap-build (served): POST /api/tx/refresh with the USDC→ETH recipe before the approval mines answers { pending: true } (the app waits and retries)', rr.status === 200 && rrB.pending === true, `${rr.status} ${JSON.stringify(rrB).slice(0, 200)}`)
  }

  // Meter: 60 per wallet per hour on each route; the 61st is 429 { error: 'rate_limited' }.
  // A wallet and an IP unique to this run, so no other session is walled.
  for (const [path, label, body] of [
    ['/api/swap/build', 'swap/build', (w: string) => ({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '1', chainId: '1', from: w })],
    ['/api/tx/refresh', 'tx/refresh', (w: string) => ({ kind: 'not-a-kind', from: w })],
  ] as const) {
    const w = throwaway()
    const ip = `203.0.113.${1 + Math.floor(Math.random() * 254)}`
    const statuses: number[] = []
    let last: Record<string, unknown> = {}
    for (let i = 0; i < UNSIGNED_WALLET_HOURLY_CAP + 1; i++) {
      const r = await post(path, body(w), { 'x-real-ip': ip })
      statuses.push(r.status)
      if (i === UNSIGNED_WALLET_HOURLY_CAP) last = await j(r)
      else await r.body?.cancel()
    }
    check(`swap-build (served): ${label}: 60 calls from one wallet are answered, the 61st is 429 { error: rate_limited }`, statuses.slice(0, UNSIGNED_WALLET_HOURLY_CAP).every((s) => s === 400) && statuses[UNSIGNED_WALLET_HOURLY_CAP] === 429 && last.error === 'rate_limited', `${statuses.slice(-3).join(',')} ${JSON.stringify(last)}`)
    // Another wallet from a fresh IP is untouched (the windows are per wallet and per IP).
    const fresh = await post(path, body(throwaway()), { 'x-real-ip': `203.0.113.${1 + Math.floor(Math.random() * 254)}` })
    check(`swap-build (served): ${label}: another wallet is not walled by it`, fresh.status === 400, `${fresh.status}`)
  }
}

if (process.argv[1]?.endsWith('swap-build-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    swapBuildPins(check)
    if (process.env.DATABASE_URL) await swapBuildDirectPins(check)
    else console.log('  ⚪ swap-build (direct): skipped (no DATABASE_URL in this process)')
    if (process.env.BASE) await swapBuildServedPins(check, process.env.BASE)
    console.log(failed ? `\n${failed} of ${n} swap-build pins failed` : `\nall ${n} swap-build pins green`)
    process.exit(failed ? 1 : 0)
  })()
}
