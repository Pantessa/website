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
import { APP_SWAP_VENUE, appSwapFacts, appSwapRecordOf, buildAppSwap, parseAppSwapBody, swapAllowlist, type AppSwapInput } from '../lib/app-swap'
import { buildUniswapSwap } from '../lib/uniswap-venue'
import { SWAP_DEVICE_HOURLY_CAP, SWAP_IP_HOURLY_CAP, SWAP_SESSION_HOURLY_CAP, SWAP_WALLET_HOURLY_CAP, swapMeterIp, swapMeterKeys, swapMeterOver } from '../lib/swap-meter'
import { createSiweMessage } from 'viem/siwe'
import { readFileSync } from 'node:fs'
import { APP_SIWE_STATEMENT } from '../lib/app-siwe'
import { limitKeysFor, UNSIGNED_IP_HOURLY_CAP, UNSIGNED_WALLET_HOURLY_CAP } from '../lib/turn-limits'
import { SWAP_ROUTER_02_ABI } from '../lib/uniswap-venue'
import { LINK_SWAP_FEE_BPS, SWAP_FEE_BPS } from '../lib/fees'
import type { BalanceReader } from '../lib/affordability'
import { calldataHashOf, CHAT_EXPECTATION_SLUG } from '../lib/link-receipt-verify'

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

  // fix-web (findings 2, 3): lib/swap-meter.
  const W = '0xAbCdEf0000000000000000000000000000000001'
  const kA = swapMeterKeys('sb', '198.51.100.7', { kind: 'open', wallet: W })
  const kB = swapMeterKeys('sb', '198.51.100.8', { kind: 'open', wallet: W })
  check('swap-meter: an open caller bumps the IP window (150) and a wallet window keyed on wallet AND IP (60); another IP has another wallet window',
    kA.length === 2 && kA[0].key.startsWith('i:sb:') && kA[0].cap === 150 && kA[1].key.startsWith('w:sb:') && kA[1].key.endsWith(W.toLowerCase()) && kA[1].cap === 60 && kA[1].key !== kB[1].key && kA[0].key !== kB[0].key,
    JSON.stringify([kA, kB]))
  const kD = swapMeterKeys('tr', '198.51.100.7', { kind: 'device', deviceId: 'dev-1' })
  check('swap-meter: a device token reading for `from` is metered on its own window per device id, same cap (60), and no wallet window', kD.length === 1 && kD[0].key === 'sd:tr:dev-1' && kD[0].cap === SWAP_DEVICE_HOURLY_CAP && SWAP_DEVICE_HOURLY_CAP === 60)
  const kS = swapMeterKeys('sb', '198.51.100.7', { kind: 'session', address: W })
  check('swap-meter: a SIWE session is metered per session address at 300 an hour', kS.length === 1 && kS[0].key === `ss:sb:${W.toLowerCase()}` && kS[0].cap === 300 && SWAP_SESSION_HOURLY_CAP === 300)
  check('swap-meter: over = any window past its own cap', swapMeterOver(kS, [{ key: kS[0].key, count: 300 }]) === false && swapMeterOver(kS, [{ key: kS[0].key, count: 301 }]) === true && swapMeterOver(kA, [{ key: kA[0].key, count: 150 }, { key: kA[1].key, count: 61 }]) === true && SWAP_IP_HOURLY_CAP === 150 && SWAP_WALLET_HOURLY_CAP === 60)
  const h = (ip: string) => new Headers({ 'x-real-ip': ip })
  check('swap-meter: IPv6 is keyed by its /64 (two hosts in one /64 share it), IPv4 as is, loopback exempt',
    swapMeterIp(h('2001:db8:1:2::5')) === '2001:db8:1:2::/64' && swapMeterIp(h('2001:db8:1:2:aaaa::9')) === '2001:db8:1:2::/64' && swapMeterIp(h('198.51.100.7')) === '198.51.100.7' && swapMeterIp(h('127.0.0.1')) === null && swapMeterIp(new Headers()) === null,
    String(swapMeterIp(h('2001:db8:1:2::5'))))
  const buildSrc = readFileSync('app/api/swap/build/route.ts', 'utf8')
  const refreshSrc = readFileSync('app/api/tx/refresh/route.ts', 'utf8')
  check('swap-meter: both routes meter through lib/swap-meter, no session exemption left', /bumpAndCheckSwapMeter\(req, 'sb'/.test(buildSrc) && /bumpAndCheckSwapMeter\(req, 'tr'/.test(refreshSrc) && !/getSessionAddress\(\)\)\)\s*\{\s*const limited/.test(buildSrc + refreshSrc))
  check('tx-refresh: the uniswap-swap answer carries appSwapFacts (quote, fee, expect) beside tx, summary, guardrails, validUntil', /tx: uni\.swapTx,\s*summary: uni\.summary,\s*guardrails: uni\.guardrails,\s*validUntil: uni\.validUntil,\s*\.\.\.appSwapFacts\(uni,/.test(refreshSrc))
  // Receipt binding: what an answered build puts on record.
  const apT = { to: BASE_USDC, data: '0x095ea7b3' + '00'.repeat(64), value: '0', chainId: 8453 }
  const swT = { to: BASE_ROUTER, data: '0x5ae401dcAB', value: '0', chainId: 8453 }
  const stepsOf = [{ kind: 'approve', label: 'a', title: 'a', tx: apT }, { kind: 'swap', label: 's', title: 's', tx: swT }]
  const rec = appSwapRecordOf({ steps: stepsOf, refresh: { params: {} } })
  check('swap-build (receipts): a build records its swap step (lowercased, exact calldata) under the chat slug; the approval is never on record',
    rec?.slug === CHAT_EXPECTATION_SLUG && rec.txs.length === 1 && rec.txs[0].to === BASE_ROUTER && rec.txs[0].data === swT.data.toLowerCase() && rec.txs[0].chainId === 8453, JSON.stringify(rec))
  check('swap-build (receipts): a build for a live link records under that link, the slug its own refresh recipe carries', appSwapRecordOf({ steps: stepsOf, refresh: { params: { linkSlug: 'abcd' } } })?.slug === 'abcd')
  check('swap-build (receipts): a blocked build, an error and an approval alone record nothing',
    appSwapRecordOf({ blocked: true, steps: stepsOf }) === null && appSwapRecordOf({ error: 'bad_request' }) === null && appSwapRecordOf({ steps: [stepsOf[0]] }) === null)
  const iHeads = buildSrc.indexOf('await observeChainHeads(')
  check('swap-build (receipts, source): the route reads the build moment and the head before it answers, and writes after',
    iHeads > buildSrc.indexOf('const recordedAt = new Date()') && buildSrc.indexOf('const recordedAt = new Date()') > buildSrc.indexOf('await buildAppSwap(') && buildSrc.includes('after(() => recordBuiltExpectations({ ...record, wallet: parsed.input.from.toLowerCase(), recordedAt, heads }))') && buildSrc.indexOf('NextResponse.json(out.body') > iHeads)
  check('swap-build: a policy refusal writes the ledger only for a caller that proved the wallet (note 9)', /provenWallet/.test(buildSrc) && /recordBlocked: seams\.provenWallet === true/.test(readFileSync('lib/app-swap.ts', 'utf8')) && /params\.recordBlocked !== false/.test(readFileSync('lib/uniswap-venue.ts', 'utf8')))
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
  // fix-web (finding 4): the re-quote for the build's own recipe answers the
  // same quote / fee / expect objects, computed for the re-quote.
  if (u.refresh) {
    const p = u.refresh.params
    const re = await buildUniswapSwap({ sellToken: p.sellToken, buyToken: p.buyToken, amountHuman: p.amountHuman, chainId: Number(p.chainId), from, feeBps: Number(p.feeBps) })
    const rf = appSwapFacts(re, { sellToken: p.sellToken, buyToken: p.buyToken, amountHuman: p.amountHuman, chainId: Number(p.chainId), feeBps: Number(p.feeBps) })
    const near = (a: string | undefined, b: string | undefined) => !!a && !!b && Math.abs(Number(a) - Number(b)) <= Number(b) * 0.02
    check('tx-refresh (direct): the re-quote of the USDC→ETH recipe carries quote.buyMin (same token, within 2% of the build), fee.bps and expect.router/spender/tokens equal to the build',
      rf.quote.buyMin.symbol === u.quote?.buyMin.symbol && near(rf.quote.buyMin.amount, u.quote?.buyMin.amount) && rf.quote.slippageBps === u.quote?.slippageBps &&
        rf.fee.bps === u.fee?.bps && rf.expect?.router === u.expect?.router && rf.expect?.spender === u.expect?.spender &&
        rf.expect?.sellTokenAddress === u.expect?.sellTokenAddress && rf.expect?.buyTokenAddress === u.expect?.buyTokenAddress && rf.expect?.chainId === 8453,
      JSON.stringify({ build: u.quote?.buyMin, refresh: rf.quote.buyMin, fee: rf.fee, router: rf.expect?.router }))
  }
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

/** fix-web (findings 2, 3): no wallet lockout from another network, a
 *  phone's own window, sessions metered at their own cap. Uses fresh
 *  documentation-range IPs (IPv6, so the /64 keying is exercised) and
 *  throwaway keys; the one test phone is removed at the end. */
export async function swapMeterServedPins(check: Check, base: string) {
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const rnd = () => Math.floor(Math.random() * 0xffff).toString(16)
  const net = () => `2001:db8:${rnd()}:${rnd()}`
  const badBuild = (w: string) => ({ sellToken: 'ETH', buyToken: 'USDC', amountHuman: '1', chainId: '1', from: w })
  const run = async (n: number, path: string, body: unknown, headers: Record<string, string>) => {
    const out: number[] = []
    for (let i = 0; i < n; i++) {
      const r = await post(path, body, headers)
      out.push(r.status)
      await r.body?.cancel()
    }
    return out
  }

  // A stranger on network A burns 61 calls for the victim's address.
  const victim = throwaway()
  const netA = net()
  for (const [path, label, body] of [
    ['/api/swap/build', 'swap/build', badBuild(victim)],
    ['/api/tx/refresh', 'tx/refresh', { kind: 'not-a-kind', from: victim }],
  ] as const) {
    const a = await run(61, path, body, { 'x-real-ip': `${netA}::1` })
    const sameNet = await run(1, path, body, { 'x-real-ip': `${netA}::abcd` })
    const b = await run(1, path, body, { 'x-real-ip': `${net()}::1` })
    check(`swap-meter (served): ${label}: 61 calls for one address from network A end in 429, another host in A's /64 is walled too, and network B is not`,
      a[60] === 429 && a.slice(0, 60).every((x) => x === 400) && sameNet[0] === 429 && b[0] === 400, `${a.slice(-2).join(',')} sameNet=${sameNet[0]} B=${b[0]}`)
  }

  // A phone's own device token: its own window per device, not the wallet-on-IP one.
  const phone = privateKeyToAccount(generatePrivateKey())
  const u = new URL(base)
  const nn = await post('/api/app/siwe/nonce', { address: phone.address })
  const { nonce } = (await nn.json()) as { nonce: string }
  const msg = createSiweMessage({ address: phone.address, chainId: 8453, domain: u.host, uri: u.origin, version: '1', nonce, statement: APP_SIWE_STATEMENT, issuedAt: new Date() })
  const tk = await post('/api/app/siwe/token', { message: msg, signature: await phone.signMessage({ message: msg }), deviceName: 'fix-web meter' })
  const { token } = (await tk.json()) as { token?: string }
  if (!token) {
    check('swap-meter (served): a test phone token was minted', false, String(tk.status))
  } else {
    const T = { authorization: `Bearer ${token}` }
    const netC = net()
    const dev = await run(61, '/api/swap/build', badBuild(phone.address), { ...T, 'x-real-ip': `${netC}::1` })
    const noTokenSameNet = await run(1, '/api/swap/build', badBuild(phone.address), { 'x-real-ip': `${netC}::2` })
    const otherAddrWithToken = await run(1, '/api/swap/build', badBuild(throwaway()), { ...T, 'x-real-ip': `${net()}::1` })
    check('swap-meter (served): a device token whose address is `from` is metered on its own window (61st is 429) and did not touch the wallet-on-IP window',
      dev.slice(0, 60).every((x) => x === 400) && dev[60] === 429 && noTokenSameNet[0] === 400 && otherAddrWithToken[0] === 400, `${dev.slice(-2).join(',')} noToken=${noTokenSameNet[0]} other=${otherAddrWithToken[0]}`)
    const del = await fetch(`${base}/api/app/me`, { method: 'DELETE', headers: T })
    check('swap-meter (served): the test phone is removed', del.status === 200, String(del.status))
  }

  // A SIWE session is metered too, at its own (higher) cap: 61 calls pass.
  const sAcct = privateKeyToAccount(generatePrivateKey())
  const nr = await fetch(`${base}/api/auth/nonce`)
  const nc = (nr.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith('yf_siwe_nonce='))
  const { nonce: sn } = (await nr.json()) as { nonce: string }
  const smsg = createSiweMessage({ address: sAcct.address, chainId: 8453, domain: u.host, nonce: sn, uri: base, version: '1' })
  const vr = await fetch(`${base}/api/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json', ...(nc ? { cookie: nc } : {}) }, body: JSON.stringify({ message: smsg, signature: await sAcct.signMessage({ message: smsg }) }) })
  const sess = (vr.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith('yf_session='))
  check('swap-meter (served): a real site sign-in with a throwaway key returns a session', vr.status === 200 && !!sess, String(vr.status))
  if (sess) {
    const netD = net()
    const s61 = await run(61, '/api/tx/refresh', { kind: 'not-a-kind', from: throwaway() }, { cookie: sess, 'x-real-ip': `${netD}::1` })
    check('swap-meter (served): a signed-in caller is not held to the 60 wallet cap (61 calls answered; its own cap is 300)', s61.every((x) => x === 400), s61.slice(-2).join(','))
  }
}

/** The recording site, driven: a real 0.1 USDC → ETH build for the burner
 *  lands in intent_link_expectations as the exact swap it answered. Needs
 *  DATABASE_URL (the server's own) and PRIVATE_KEY (its address only); skips
 *  by name without them or when the build is withheld. Never signed. */
export async function swapBuildRecordPins(check: Check, base: string) {
  let env = ''
  try {
    env = readFileSync('.env.local', 'utf8')
  } catch {
    /* no file */
  }
  const read = (k: string) => process.env[k] ?? env.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1]?.trim().replace(/^"|"$/g, '')
  const dbUrl = read('DATABASE_URL')
  const pk = read('PRIVATE_KEY')
  if (!dbUrl || !pk) return void console.log('  ⚪ swap-build (receipts, served): skipped (no DATABASE_URL or PRIVATE_KEY)')
  const from = privateKeyToAccount((pk.startsWith('0x') ? pk : `0x${pk}`) as `0x${string}`).address
  const wallet = from.toLowerCase()
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const since = new Date(Date.now() - 2000)
  let mine: string[] = []
  try {
    const r = await fetch(`${base}/api/swap/build`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sellToken: 'USDC', buyToken: 'ETH', amountHuman: '0.1', chainId: '8453', from }) })
    const b = (await r.json()) as Built
    const responded = new Date()
    if (!b.steps) return void console.log(`  ⚪ swap-build (receipts, served): skipped, the build was withheld (${r.status} ${JSON.stringify(b.reasons ?? b.error).slice(0, 160)})`)
    const swap = b.steps.find((s) => s.kind === 'swap')!
    const hash = calldataHashOf(swap.tx.data)
    const others = b.steps.filter((s) => s.kind !== 'swap').map((s) => calldataHashOf(s.tx.data))
    mine = [hash]
    const find = () => db.intentLinkExpectation.findFirst({ where: { slug: CHAT_EXPECTATION_SLUG, wallet, calldataHash: hash, createdAt: { gte: since } } })
    let row = await find()
    for (let i = 0; i < 12 && !row; i++) {
      await new Promise((ok) => setTimeout(ok, 500))
      row = await find()
    }
    check('swap-build (receipts, served): a real build is on record as the keccak256 of the exact swap it answered, at the router, on Base, recorded before the answer arrived, unspent',
      !!row && row.toAddr === swap.tx.to && row.chainId === 8453 && row.recordedAt >= since && row.recordedAt <= responded && (row.recordedBlock == null || row.recordedBlock > 30_000_000) && row.usedTxHash === null,
      JSON.stringify(row))
    const stray = others.length ? await db.intentLinkExpectation.count({ where: { wallet, calldataHash: { in: others }, createdAt: { gte: since } } }) : 0
    check('swap-build (receipts, served): the approval in front of it is not on record', stray === 0, `${others.length} approvals, ${stray} rows`)
  } finally {
    if (mine.length) await db.intentLinkExpectation.deleteMany({ where: { slug: CHAT_EXPECTATION_SLUG, wallet, calldataHash: { in: mine }, createdAt: { gte: since } } }).catch(() => {})
    await db.$disconnect().catch(() => {})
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
    if (process.env.BASE) {
      await swapBuildServedPins(check, process.env.BASE)
      await swapBuildRecordPins(check, process.env.BASE)
      await swapMeterServedPins(check, process.env.BASE)
    }
    console.log(failed ? `\n${failed} of ${n} swap-build pins failed` : `\nall ${n} swap-build pins green`)
    process.exit(failed ? 1 : 0)
  })()
}
