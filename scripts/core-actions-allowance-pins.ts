// Pins for the allowance layer (lib/core-actions/allowance.ts), squad
// chain-actions lane "allowance". Pure: no server, no database, no network
// (the turn runs on fake AllowanceDeps).
//   npx tsx scripts/core-actions-allowance-pins.ts
import { decodeFunctionData, encodeFunctionData, erc20Abi } from 'viem'
import {
  ALLOWANCE_POLICY_HOST,
  allowanceLayer,
  buildRevokeTx,
  formatAllowance,
  guardRevokeTx,
  knownSpenders,
  parseAllowanceAsk,
  runAllowanceTurn,
  type AllowanceAsk,
  type AllowanceDeps,
  type ReadFail,
  classifyReadError,
  spendsViaPermit2,
} from '../lib/core-actions/allowance'
import { refusalNextSteps } from '../lib/refusal-next-step'
import { buildsNatively } from './ask-ladder'
import type { CoreTurnBody, CoreTurnCtx } from '../lib/core-actions/types'
import type { ContentOrigin } from '../lib/content-origin'
import { chainById } from '../lib/chains'

type Check = (name: string, ok: boolean, extra?: string) => void
let pass = 0
let fail = 0
const check: Check = (name, ok, extra) => {
  console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? `\n     ${extra}` : ''}`)
  if (ok) pass++
  else fail++
}

const S = '0x2626664c2603336E57B271c5C0b26F421741e481' // a spender (Base SwapRouter02)
const S2 = '0x1111111254EEB25477B68fb85Ed929f73A960582'
const T = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' // Base USDC, typed as an address
const OWNER = '0x00000000000000000000000000000000000000A1'
const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const USDT_ETH = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3'
const UNLIMITED = BigInt(2) ** BigInt(256) - BigInt(1)
const FORBIDDEN = /not connected|isn't connected|don't have a .{0,30}capabilit|no .{0,20}agent/i
const NEW_COPY_BANNED = /—|yeetful/i

function fakeDeps(over: Partial<{ allowance: bigint | ReadFail; frozen: boolean }> = {}): AllowanceDeps & { reads: string[] } {
  const reads: string[] = []
  return {
    reads,
    async readAllowance(chainId, token, owner, spender) {
      reads.push(`${chainId}:${token}:${owner}:${spender}`)
      return over.allowance === undefined ? BigInt(5_000_000) : over.allowance
    },
    async readDecimals() {
      return 6
    },
    async ensureTokens() {},
    async gate() {
      return over.frozen
        ? { check: { id: 'policy', level: 'block' as const, ok: false, note: "Refused by your account's kill switch: your account is frozen, resume it on the dashboard." }, violation: 'ACCOUNT_FROZEN' as const }
        : { check: { id: 'policy', level: 'warn' as const, ok: true, note: 'No spend policy on this wallet, not gated.' }, violation: null }
    },
  }
}

function ctxOf(message: string, o: { wallet?: string | null; chain?: number | null; origin?: ContentOrigin } = {}): CoreTurnCtx {
  return {
    message,
    walletAddress: o.wallet === null ? undefined : (o.wallet ?? OWNER),
    selectedChainId: o.chain ?? null,
    contentOrigin: o.origin ?? 'first-party',
    trace: () => {},
  }
}

async function turn(message: string, o: Parameters<typeof ctxOf>[1] & { deps?: AllowanceDeps } = {}): Promise<CoreTurnBody | null> {
  return runAllowanceTurn(ctxOf(message, o), o.deps ?? fakeDeps())
}

const full = (a: AllowanceAsk | null) => (a && (a.kind === 'revoke' || a.kind === 'read') ? a : null)

async function main() {
  // ── 1. Revoke: every phrasing reads the same tuple ─────────────────────
  const revokes: [string, string, string, number][] = [
    [`revoke my USDC approval for ${S} on base`, 'USDC', S, 8453],
    [`revoke USDC allowance for ${S} on base`, 'USDC', S, 8453],
    [`revoke USDC allowance to ${S} on base`, 'USDC', S, 8453],
    [`revoke my USDC allowance from ${S} on base`, 'USDC', S, 8453],
    [`revoke ${S}'s USDC allowance on base`, 'USDC', S, 8453],
    [`revoke ${S}’s USDC allowance on base`, 'USDC', S, 8453],
    [`remove my USDC approval for ${S} on base`, 'USDC', S, 8453],
    [`cancel my USDC allowance for ${S} on base`, 'USDC', S, 8453],
    [`clear the USDC allowance for ${S} on base`, 'USDC', S, 8453],
    [`reset my USDC allowance for ${S} on base to 0`, 'USDC', S, 8453],
    [`set my USDC allowance for ${S} to 0 on base`, 'USDC', S, 8453],
    [`zero out my USDC approval for ${S} on base`, 'USDC', S, 8453],
    [`revoke the allowance for ${S} on my USDC on base`, 'USDC', S, 8453],
    [`Please revoke my USDC approval for ${S} on Base network.`, 'USDC', S, 8453],
    [`can you revoke my USDC approval for ${S} on base please`, 'USDC', S, 8453],
    [`revoke USDC from ${S} on arbitrum`, 'USDC', S, 42161],
    [`revoke my USDT approval for ${S} on ethereum`, 'USDT', S, 1],
    [`revoke my USDT approval for ${S} on eth mainnet`, 'USDT', S, 1],
    [`revoke my USDC approval for ${S} on arbitrum one`, 'USDC', S, 42161],
    [`revoke my USDC approval for ${S} on op`, 'USDC', S, 10],
    [`revoke my USDC approval for ${S} on Arbitum`, 'USDC', S, 42161],
    [`revoke my USDG approval for ${S} on robinhood`, 'USDG', S, 4663],
    [`revoke ${T} allowance for ${S} on base`, T, S, 8453],
    [`revoke ${S} on USDC on base`, 'USDC', S, 8453],
  ]
  for (const [ask, token, spender, chainId] of revokes) {
    const a = full(parseAllowanceAsk(ask))
    check(`revoke reads: "${ask}"`, !!a && a.kind === 'revoke' && a.token?.toLowerCase() === token.toLowerCase() && a.spender === spender && a.chainId === chainId && !a.problem, JSON.stringify(a))
    check(`revoke claimed: "${ask}"`, allowanceLayer.claims(ask))
  }
  // Chain: named, else the picker, else chips.
  {
    const a = full(parseAllowanceAsk(`revoke my USDC approval for ${S}`, { fallbackChainId: 42161 }))
    check('revoke: no chain named → the picker chain', a?.chainId === 42161 && a.chainNamed === false, JSON.stringify(a))
    const b = full(parseAllowanceAsk(`revoke my USDC approval for ${S} on base`, { fallbackChainId: 42161 }))
    check('revoke: a named chain beats the picker', b?.chainId === 8453 && b.chainNamed === true, JSON.stringify(b))
    const c = full(parseAllowanceAsk(`revoke my USDC approval for ${S}`))
    check('revoke: no chain and no picker → chainId null (chips)', !!c && c.chainId === null, JSON.stringify(c))
  }

  // ── 2. Read ─────────────────────────────────────────────────────────────
  const reads: [string, string, string, number | null][] = [
    [`what is my USDC allowance for ${S} on base`, 'USDC', S, 8453],
    [`what's my USDC allowance for ${S} on base?`, 'USDC', S, 8453],
    [`how much USDC can ${S} spend`, 'USDC', S, null],
    [`how much USDC can ${S} spend on base`, 'USDC', S, 8453],
    [`can ${S} spend my USDC on base?`, 'USDC', S, 8453],
    [`check my USDC allowance for ${S} on base`, 'USDC', S, 8453],
    [`USDC allowance for ${S} on base`, 'USDC', S, 8453],
    [`is ${S} approved to spend my USDC on base`, 'USDC', S, 8453],
  ]
  for (const [ask, token, spender, chainId] of reads) {
    const a = full(parseAllowanceAsk(ask))
    check(`read reads: "${ask}"`, !!a && a.kind === 'read' && a.token === token && a.spender === spender && a.chainId === chainId && !a.problem, JSON.stringify(a))
    check(`read claimed: "${ask}"`, allowanceLayer.claims(ask))
  }

  // ── 3. Approve-shaped → decline, never a build ─────────────────────────
  const declines = [
    `approve 100 USDC for ${S} on base`,
    `allow ${S} to spend my USDC`,
    'approve uniswap',
    `approve unlimited USDC for ${S}`,
    `approve max USDC to ${S} on base`,
    `approve infinite USDC for uniswap on base`,
    `give ${S} unlimited approval on my USDC`,
    `increase my USDC allowance for ${S} to 100`,
    `set my USDC allowance for ${S} to 1000 on base`,
    'approve aave to spend my USDC',
    `grant ${S} permission to spend my USDC`,
  ]
  for (const ask of declines) {
    const a = parseAllowanceAsk(ask)
    check(`decline reads: "${ask}"`, a?.kind === 'decline', JSON.stringify(a))
    const body = await turn(ask)
    check(`decline answers by name, nothing built: "${ask}"`, body?.buildPath === 'native-allowance-decline' && !('txRequest' in (body ?? {})) && /standalone approval/.test(body?.reply ?? ''), JSON.stringify(body))
  }
  {
    const body = await turn(`approve unlimited USDC for ${S} on base`)
    const sentences = (body?.reply ?? '').replace(/\("[^"]*"\)/g, '').split(/(?<=[.!?])\s+/).filter((x) => x.trim())
    check('decline: two short sentences, with the next step (ask for the trade), and no quoted example a chip could build', sentences.length === 2 && /ask for the trade itself/.test(body?.reply ?? '') && !/["\u201c]/.test(body?.reply ?? ''), body?.reply)
  }

  // ── 4. List / revoke all ───────────────────────────────────────────────
  const lists: [string, boolean][] = [
    ['revoke all approvals', true],
    ['revoke all my approvals', true],
    ['revoke all my token approvals on base', true],
    ['revoke everything', true],
    ['list my approvals', false],
    ['show my token approvals', false],
    ['what have I approved', false],
    ['which contracts can spend my tokens', false],
  ]
  for (const [ask, all] of lists) {
    const a = parseAllowanceAsk(ask)
    check(`list reads: "${ask}"`, a?.kind === 'list' && a.revokeAll === all, JSON.stringify(a))
    const body = await turn(ask)
    check(
      `list answers honestly (per token and spender, one example, no scan, no site named): "${ask}"`,
      body?.buildPath === 'native-allowance-list' && /per spender/.test(body.reply) && /Revoke USDC allowance for 0x\.\.\. on Base/.test(body.reply) && !/revoke\.cash|etherscan|debank|https?:/i.test(body.reply) && !('txRequest' in body),
      JSON.stringify(body),
    )
  }

  // ── 5. MUST NOT claim ──────────────────────────────────────────────────
  const notMine = [
    'approve the proposal',
    'vote to approve',
    'vote to approve proposal 3',
    'what is my daily allowance',
    'how many answers do I have left',
    'do I need to approve USDC before swapping',
    'what is an allowance',
    'how do token approvals work',
    'is it safe to give uniswap unlimited approval',
    'should I revoke my USDC approval for uniswap',
    'approve the transaction',
    `approve and swap 5 USDC to ETH on base`,
    `swap 5 USDC to ETH on base`,
    `send 5 USDC on base to ${S}`,
    `give ${S} 5 USDC on base`,
    'withdraw 5 USDC from aave',
    'wrap 0.01 ETH on base',
    "what's my ETH balance on base",
    'cancel my order',
    'reset my password',
    'revoke my vote',
    'revoke the guardian delegation',
    'revoke my link',
    'remove the chart',
    'clear my chat',
    'allow notifications',
    'enable dark mode',
    'how much USDC do I have',
    'what is the price of ETH',
    `bridge 5 USDC from base to arbitrum`,
    'set an alert on ETH at 4000',
  ]
  for (const ask of notMine) check(`not claimed: "${ask}"`, !allowanceLayer.claims(ask) && parseAllowanceAsk(ask) === null, JSON.stringify(parseAllowanceAsk(ask)))

  // ── 6. The revoke build ────────────────────────────────────────────────
  {
    const deps = fakeDeps({ allowance: BigInt(12_500_000) })
    const body = await turn(`revoke my USDC approval for ${S} on base`, { deps })
    const tx = body?.txRequest as { to: string; data: string; value: string; chainId: number; action: string } | undefined
    check('revoke builds: buildPath native-revoke with a txRequest', body?.buildPath === 'native-revoke' && !!tx, JSON.stringify(body))
    check('revoke builds: target = Base USDC, chain 8453, value 0, action revoke', tx?.to.toLowerCase() === USDC_BASE && tx?.chainId === 8453 && tx?.value === '0' && tx?.action === 'revoke')
    const dec = tx ? decodeFunctionData({ abi: erc20Abi, data: tx.data as `0x${string}` }) : null
    check('revoke builds: calldata is approve(spender, 0)', dec?.functionName === 'approve' && (dec.args?.[0] as string).toLowerCase() === S.toLowerCase() && dec.args?.[1] === BigInt(0))
    check('revoke builds: the live allowance was read for the wallet and the spender first', deps.reads[0] === `8453:${USDC_BASE}:${OWNER}:${S}`, deps.reads.join(' | '))
    check('revoke builds: the reply quotes the live allowance (12.5 USDC) and 0 after', /12\.5 USDC now, 0 once you sign/.test(body?.reply ?? ''), body?.reply)
    const g = body?.guardrails as { ok: boolean; valueUsd: number; checks: { id: string; level: string; ok: boolean; note: string }[] } | undefined
    check('revoke builds: guard report ok, valueUsd 0, revoke-guard + allowance + spender + policy checks', !!g && g.ok && g.valueUsd === 0 && ['allowance', 'revoke-guard', 'spender', 'policy'].every((id) => g.checks.some((c) => c.id === id)), JSON.stringify(g))
    check('revoke builds: the spender line prints the spender in full (warn level, shown on the card)', !!g?.checks.find((c) => c.id === 'spender' && c.level === 'warn' && c.note.includes(S)))
    check('revoke builds: guard note names the pinned token contract', !!g?.checks.find((c) => c.id === 'revoke-guard' && c.note.includes(USDC_BASE)))
    check('revoke builds: the built tx re-passes the independent guard', !!tx && guardRevokeTx(tx, { chainId: 8453, token: USDC_BASE, spender: S }).length === 0)
  }
  // Picker chain, and every origin may revoke a NAMED token.
  for (const origin of ['first-party', 'link', 'embed'] as ContentOrigin[]) {
    const body = await turn(`revoke my USDC approval for ${S}`, { chain: 8453, origin })
    check(`revoke builds on the ${origin} origin (a named token; revoking only narrows rights)`, body?.buildPath === 'native-revoke' && !!body.txRequest, JSON.stringify(body))
  }
  // Raw-address token: first-party builds, link/embed refuse by name.
  {
    const fp = await turn(`revoke ${T} allowance for ${S} on base`)
    check('revoke: a token typed as an address builds on first-party', !!fp?.txRequest && (fp.txRequest as { to: string }).to.toLowerCase() === USDC_BASE, JSON.stringify(fp))
    for (const origin of ['link', 'embed'] as ContentOrigin[]) {
      const b = await turn(`revoke ${T} allowance for ${S} on base`, { origin })
      check(`revoke: a token typed as an address is refused by name on the ${origin} origin`, !!b && b.blocked === true && b.originFence === 'raw-address-token' && !b.txRequest && b.buildPath === 'native-revoke' && /type the ask yourself/.test(b.reply), JSON.stringify(b))
    }
  }
  // USDT: the reset-to-zero token.
  {
    const body = await turn(`revoke my USDT approval for ${S} on ethereum`)
    const tx = body?.txRequest as { to: string; chainId: number } | undefined
    const g = body?.guardrails as { checks: { id: string; note: string }[] } | undefined
    check('revoke USDT on Ethereum builds approve(spender, 0) on Tether', tx?.to.toLowerCase() === USDT_ETH && tx.chainId === 1, JSON.stringify(body))
    check('revoke USDT: the guard note says this IS the reset USDT requires (always valid)', !!g?.checks.find((c) => c.id === 'revoke-guard' && /always valid/.test(c.note)))
  }
  // Already zero → say so, build nothing.
  {
    const body = await turn(`revoke my USDC approval for ${S} on base`, { deps: fakeDeps({ allowance: BigInt(0) }) })
    check('revoke: allowance 0 → "no direct allowance", nothing built, never "can\'t spend"', body?.buildPath === 'native-revoke' && !body.txRequest && /no direct USDC allowance/.test(body.reply) && /Nothing to revoke/.test(body.reply) && !/can't spend/.test(body.reply), JSON.stringify(body))
  }
  // Read failed → named problem, no build.
  {
    const body = await turn(`revoke my USDC approval for ${S} on base`, { deps: fakeDeps({ allowance: { fail: 'transient' } }) })
    check("revoke: a transport failure → named problem, ask again, no build", body?.buildPath === 'native-revoke' && !body.txRequest && /couldn't read/.test(body.reply) && /Ask again/.test(body.reply), JSON.stringify(body))
    const nc = await turn(`revoke ${S2} allowance for ${S} on base`, { deps: fakeDeps({ allowance: { fail: 'not-contract' } }) })
    check('revoke: a token address with no code is named as such, never "ask again"', !!nc && !nc.txRequest && /no contract code/.test(nc.reply) && !/again|in a moment|just now|couldn't read/i.test(nc.reply), JSON.stringify(nc))
    const nf = await turn(`revoke ${S2} allowance for ${S} on base`, { deps: fakeDeps({ allowance: { fail: 'no-function' } }) })
    check('revoke: a contract with no allowance() is named as such, never "ask again"', !!nf && !nf.txRequest && /does not answer allowance\(\)/.test(nf.reply) && !/again|in a moment|just now|couldn't read/i.test(nf.reply), JSON.stringify(nf))
    check('classifyReadError: revert / zero data are permanent, transport is transient',
      classifyReadError({ name: 'ContractFunctionExecutionError', cause: { name: 'ContractFunctionZeroDataError' } }) === 'no-function' &&
      classifyReadError({ name: 'ContractFunctionExecutionError', cause: { name: 'ContractFunctionRevertedError' } }) === 'no-function' &&
      classifyReadError({ name: 'ContractFunctionExecutionError', cause: { name: 'HttpRequestError' } }) === 'transient' &&
      classifyReadError(new Error('The request took too long to respond.')) === 'transient')
  }
  // Kill switch.
  {
    const body = await turn(`revoke my USDC approval for ${S} on base`, { deps: fakeDeps({ frozen: true }) })
    const g = body?.guardrails as { ok: boolean; policyBlock?: { host: string } } | undefined
    const pol = (body?.guardrails as { checks: { id: string; level: string; note: string }[] } | undefined)?.checks.find((c) => c.id === 'policy')
    check('revoke: a frozen account may still revoke (kill switch is a warning, no policyBlock)', !!body && !body.blocked && !!body.txRequest && g?.ok === true && !g.policyBlock && pol?.level === 'warn' && /kill switch is on/.test(pol.note) && ALLOWANCE_POLICY_HOST === 'allowance.yeetful.com', JSON.stringify(body))
  }
  // No wallet → the connect door with the ask held.
  for (const ask of [`revoke my USDC approval for ${S} on base`, `what is my USDC allowance for ${S} on base`]) {
    const deps = fakeDeps()
    const body = await turn(ask, { wallet: null, deps })
    check(`no wallet → connect door, ask held, no read: "${ask.slice(0, 30)}…"`, body?.connectWallet === true && body.connectAsk === ask && deps.reads.length === 0 && !body.txRequest, JSON.stringify(body))
  }
  // Unknown token, zero-address spender.
  {
    const b1 = await turn(`revoke my ZZZQ approval for ${S} on base`)
    check('revoke: an unresolvable token is a named problem', b1?.buildPath === 'native-revoke' && !b1.txRequest && /can't find a token called ZZZQ/.test(b1.reply), JSON.stringify(b1))
    const b2 = await turn(`revoke my USDC approval for 0x0000000000000000000000000000000000000000 on base`)
    check('revoke: the zero-address spender is a named problem', !!b2 && !b2.txRequest && /zero address/.test(b2.reply), JSON.stringify(b2))
  }

  // ── 7. Named problems + chips (chip = contract) ────────────────────────
  type Chip = { label: string; resume: string }
  const chipsOf = (b: CoreTurnBody | null): Chip[] => ((b?.clarify as { options?: Chip[] } | undefined)?.options ?? [])
  const roundTrips = (chips: Chip[], kind: 'revoke' | 'read') =>
    chips.length > 0 &&
    chips.every((c) => {
      const a = full(parseAllowanceAsk(c.resume))
      return !!a && a.kind === kind && !!a.token && !!a.spender && !!a.chainId && !a.problem
    })
  {
    const b = await turn(`revoke my USDC approval for ${S}`)
    const chips = chipsOf(b)
    check('revoke, no chain: chain chips (Base, Ethereum, Arbitrum, Optimism), no build', !b?.txRequest && chips.map((c) => c.label).join(',') === 'Base,Ethereum,Arbitrum,Optimism', JSON.stringify(b))
    check('revoke, no chain: every chip round-trips the strict grammar', roundTrips(chips, 'revoke'), JSON.stringify(chips))
    const r = await turn(`how much USDC can ${S} spend`)
    check('read, no chain: chain chips that round-trip as reads', roundTrips(chipsOf(r), 'read') && r?.buildPath === 'native-allowance-read', JSON.stringify(r))
    const g = await turn(`revoke my USDG approval for ${S}`)
    check('revoke USDG, no chain: one chip, Robinhood Chain', chipsOf(g).length === 1 && /on robinhood$/.test(chipsOf(g)[0].resume) && roundTrips(chipsOf(g), 'revoke'), JSON.stringify(g))
  }
  {
    const b = await turn(`revoke approval for ${S} on base`)
    check('revoke, no token: token chips on that chain that round-trip', !b?.txRequest && roundTrips(chipsOf(b), 'revoke') && chipsOf(b).some((c) => c.label === 'USDC'), JSON.stringify(b))
    const n = await turn(`revoke approval for ${S}`)
    check('revoke, no token and no chain: a named problem asking for both, no example with slots the user did not type', !n?.txRequest && /Which token, and on which chain\?/.test(n?.reply ?? '') && !/USDC|Base/.test(n?.reply ?? ''), JSON.stringify(n))
  }
  {
    const b = await turn('revoke my USDC approval')
    check('revoke, no spender: a named problem asking for the 0x address', b?.buildPath === 'native-revoke' && !b.txRequest && /Which spender\?/.test(b.reply), JSON.stringify(b))
    const r = await turn('what is my USDC allowance on base')
    check('read, no spender: a named problem', r?.buildPath === 'native-allowance-read' && /Which spender\?/.test(r.reply), JSON.stringify(r))
  }
  {
    const b = await turn(`revoke my ETH approval for ${S} on base`)
    check('revoke ETH: named (native ETH has no allowance) with a WETH chip that round-trips', !b?.txRequest && /ETH itself has no allowance/.test(b?.reply ?? '') && roundTrips(chipsOf(b), 'revoke'), JSON.stringify(b))
  }
  {
    const b = await turn(`revoke my USDC approval for ${S} on polygon`)
    check('revoke on a chain Pantessa does not build on: named problem', !!b && !b.txRequest && /Polygon isn't a chain Pantessa builds on/.test(b.reply), JSON.stringify(b))
    const two = await turn(`revoke my USDC approval for ${S} on base on arbitrum`)
    check('revoke naming two chains: named problem', !!two && !two.txRequest && /one chain/.test(two.reply), JSON.stringify(two))
    const twoS = await turn(`revoke my USDC approval for ${S} and ${S2} on base`)
    check('revoke naming two spenders: named problem, never a partial build', !!twoS && !twoS.txRequest && /more than one spender/.test(twoS.reply), JSON.stringify(twoS))
    const twoT = await turn(`revoke my USDC and DAI approval for ${S} on base`)
    check('revoke naming two tokens: named problem, never a partial build', !!twoT && !twoT.txRequest && /one at a time/.test(twoT.reply), JSON.stringify(twoT))
  }
  // Spender named by app.
  {
    const b = await turn('revoke my USDC approval for uniswap on base')
    const chips = chipsOf(b)
    check('revoke for "uniswap" on Base: chips for SwapRouter02, Universal Router, Permit2 that round-trip', !b?.txRequest && chips.length === 3 && roundTrips(chips, 'revoke'), JSON.stringify(b))
    const p = await turn('revoke my USDC approval for permit2 on base')
    const ptx = p?.txRequest as { data: string } | undefined
    const pdec = ptx ? decodeFunctionData({ abi: erc20Abi, data: ptx.data as `0x${string}` }) : null
    check('revoke for "permit2" on Base builds approve(Permit2, 0)', (pdec?.args?.[0] as string | undefined)?.toLowerCase() === PERMIT2, JSON.stringify(p))
    const c = await turn('revoke my USDC approval for cow on base')
    check('revoke for "cow" on Base builds against the pinned vault relayer', !!c?.txRequest, JSON.stringify(c))
    const nc = await turn('revoke my USDC approval for uniswap')
    check('revoke for "uniswap", no chain: chain chips that keep the app word', chipsOf(nc).length === 4 && chipsOf(nc).every((x) => / for uniswap on /.test(x.resume)), JSON.stringify(nc))
    check('knownSpenders: Arbitrum Uniswap is the SwapRouter02 pin', knownSpenders('uniswap', 42161).some((k) => k.address === chainById(42161)?.uniswap?.swapRouter02))
  }

  // ── 8. Reads answer with the live number ───────────────────────────────
  {
    const b = await turn(`what is my USDC allowance for ${S} on base`, { deps: fakeDeps({ allowance: BigInt(7_250_000) }) })
    const chips = chipsOf(b)
    check('read: the live number (7.25 USDC), the chain, "read live on-chain"', b?.buildPath === 'native-allowance-read' && /is 7\.25 USDC, read live on-chain/.test(b.reply) && /on Base/.test(b.reply) && !b.txRequest, JSON.stringify(b))
    check('read > 0: one revoke chip that round-trips to the same token, spender and chain', chips.length === 1 && (() => {
      const a = full(parseAllowanceAsk(chips[0].resume))
      return a?.kind === 'revoke' && a.token === 'USDC' && a.spender === S && a.chainId === 8453
    })(), JSON.stringify(chips))
    const u = await turn(`how much USDC can ${S} spend on base`, { deps: fakeDeps({ allowance: UNLIMITED }) })
    check('read: an unlimited allowance says "unlimited"', /unlimited USDC/.test(u?.reply ?? ''), u?.reply)
    const z = await turn(`can ${S} spend my USDC on base`, { deps: fakeDeps({ allowance: BigInt(0) }) })
    check('read = 0: "no direct allowance", never "can\'t spend", no chip for a direct spender', /no direct USDC allowance/.test(z?.reply ?? '') && !/can't spend/.test(z?.reply ?? '') && chipsOf(z).length === 0, JSON.stringify(z))
    const f = await turn(`what is my USDC allowance for ${S} on base`, { deps: fakeDeps({ allowance: { fail: 'transient' } }) })
    check('read failed: named problem, never a guessed number', /couldn't read/.test(f?.reply ?? '') && /guess/.test(f?.reply ?? ''), f?.reply)
    const raw = await turn(`what is my ${T} allowance for ${S} on base`, { origin: 'link' })
    check('read with a raw-address token on a link origin answers (a read grants nothing)', raw?.buildPath === 'native-allowance-read' && /USDC/.test(raw.reply), JSON.stringify(raw))
  }

  // ── 9. The independent guard refuses every drift ───────────────────────
  {
    const good = buildRevokeTx(8453, USDC_BASE, S)
    const exp = { chainId: 8453, token: USDC_BASE, spender: S }
    check('guard: the honest revoke passes', guardRevokeTx(good, exp).length === 0)
    const approveTo = (sp: string, amt: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [sp as `0x${string}`, amt] })
    const cases: [string, Parameters<typeof guardRevokeTx>[0]][] = [
      ['another spender', { ...good, data: approveTo(S2, BigInt(0)) }],
      ['a non-zero amount (an approve wearing a revoke)', { ...good, data: approveTo(S, BigInt(1)) }],
      ['an unlimited amount', { ...good, data: approveTo(S, UNLIMITED) }],
      ['another token contract', { ...good, to: S2 }],
      ['native value attached', { ...good, value: '1' }],
      ['an unreadable value', { ...good, value: 'abc' }],
      ['another chain', { ...good, chainId: 1 }],
      ['trailing bytes after the args', { ...good, data: good.data + 'deadbeef' }],
      ['a transfer instead of approve', { ...good, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [S as `0x${string}`, BigInt(0)] }) }],
      ['undecodable calldata', { ...good, data: '0x12345678' }],
      ['empty calldata', { ...good, data: '0x' }],
    ]
    for (const [name, tx] of cases) check(`guard refuses ${name}`, guardRevokeTx(tx, exp).length > 0, JSON.stringify(guardRevokeTx(tx, exp)))
  }
  check('formatAllowance: 2^255 and above is unlimited', formatAllowance(BigInt(2) ** BigInt(255), 6, 'USDC') === 'unlimited USDC' && formatAllowance(BigInt(1_500_000), 6, 'USDC') === '1.5 USDC')

  // ── 11. Round 2 (review S4, S5, S6, S2) ───────────────────────────────
  // S6: billing and plan sentences are not ERC-20 allowance asks.
  for (const ask of [
    'set my spending limit to $50 a day',
    'increase my daily spend limit',
    'raise my allowance',
    'give me access to plus',
    'grant access',
    'remove spending limit',
    'cancel my spending cap',
    'revoke permissions',
  ]) check(`S6 not claimed: "${ask}"`, !allowanceLayer.claims(ask) && parseAllowanceAsk(ask) === null, JSON.stringify(parseAllowanceAsk(ask)))

  // S5: whole sentence. Leftover words are a named problem, never a partial build.
  for (const [ask, re] of [
    [`revoke USDC allowance for ${S} on base and arbitrum`, /not these words: and arbitrum/],
    [`revoke USDC allowance for ${S} on base, then set it to unlimited`, /not these words: then unlimited/],
    [`revoke my USDC approval for ${S} on base and send 5 USDC to ${S2}`, null],
    [`what is my USDC allowance for ${S} on base and my DAI balance`, null],
  ] as [string, RegExp | null][]) {
    const b = await turn(ask)
    check(`S5 no partial build: "${ask}"`, !b || (!b.txRequest && (re ? re.test(b.reply) : true)), JSON.stringify(b))
  }
  {
    const ask = `revoke ${S} approval on ${S2} on base`
    const a = full(parseAllowanceAsk(ask))
    const deps = fakeDeps()
    const b = await turn(ask, { deps })
    const chips = chipsOf(b)
    check('S5 two addresses, no ticker: asks which is the token, reads nothing, builds nothing', !!a && !!a.problem && a.token === null && !b?.txRequest && deps.reads.length === 0 && /two addresses and no token symbol/.test(b?.reply ?? ''), JSON.stringify(b))
    check('S5 two addresses: two chips, each the canonical shape, each parses to that token and spender', chips.length === 2 &&
      chips.every((c, i) => {
        const x = full(parseAllowanceAsk(c.resume))
        const [tok, sp] = i === 0 ? [S, S2] : [S2, S]
        return x?.kind === 'revoke' && x.token === tok && x.spender === sp && x.chainId === 8453 && !x.problem
      }), JSON.stringify(chips))
    const nochain = await turn(`revoke ${S} approval on ${S2}`)
    check('S5 two addresses, no chain: named problem, no chips (the chain was not typed)', !nochain?.txRequest && chipsOf(nochain).length === 0, JSON.stringify(nochain))
  }

  // S4: Permit2 routers and non-registry tokens.
  {
    const UR = '0x6ff5693b99212da76ad316178a184ab56d299b43'
    check('spendsViaPermit2: the Base Universal Router yes, SwapRouter02 no', spendsViaPermit2(UR, 8453) && !spendsViaPermit2(S, 8453))
    const z = await turn(`what is my USDC allowance for ${UR} on base`, { deps: fakeDeps({ allowance: BigInt(0) }) })
    check('S4 read 0 on the Universal Router: no direct allowance + one Permit2 line + a Permit2 read chip', /no direct USDC allowance/.test(z?.reply ?? '') && /allowance that matters for it is the one you gave Permit2/.test(z?.reply ?? '') && chipsOf(z).length === 1 && full(parseAllowanceAsk(chipsOf(z)[0].resume))?.app === 'permit2', JSON.stringify(z))
    const rz = await turn(`revoke my USDC approval for ${UR} on base`, { deps: fakeDeps({ allowance: BigInt(0) }) })
    check('S4 revoke 0 on the Universal Router: nothing built, Permit2 named', !rz?.txRequest && /Permit2/.test(rz?.reply ?? ''), JSON.stringify(rz))
    const nr = await turn(`revoke ${S2} allowance for ${S} on base`)
    const g = nr?.guardrails as { checks: { id: string; note: string }[] } | undefined
    check('S4 a non-registry token: the reply prints its contract address', (nr?.reply ?? '').toLowerCase().includes(S2.toLowerCase()), nr?.reply)
    check('S4 a non-registry token is never called "pinned"', !!g && !g.checks.some((c) => /pinned/.test(c.note)) && !/pinned/.test(nr?.reply ?? ''), JSON.stringify(g))
    const reg = await turn(`revoke my USDC approval for ${S} on base`)
    check('S4 a registry token keeps the short label (no contract address in the reply)', !(reg?.reply ?? '').toLowerCase().includes(USDC_BASE), reg?.reply)
  }

  // S2: no reply quotes a sentence the ladder builds (the route would make it a chip).
  {
    const replyAsks = [
      ...declines, ...lists.map((l) => l[0]),
      'revoke my USDC approval', `revoke approval for ${S}`, `revoke approval for ${S} on base`, `revoke my USDC approval for ${S}`,
      'revoke my USDC approval for uniswap', 'revoke approval for uniswap on base', `revoke my ETH approval for ${S} on base`,
      `revoke my USDC approval for ${S} on polygon`, `revoke USDC allowance for ${S} on base and arbitrum`, `revoke ${S} approval on ${S2} on base`,
      `what is my USDC allowance for ${S} on base`, `revoke my USDC approval for ${S} on base`, `revoke my ZZZQ approval for ${S} on base`,
    ]
    for (const ask of replyAsks) {
      for (const deps of [fakeDeps(), fakeDeps({ allowance: BigInt(0) }), fakeDeps({ allowance: { fail: 'no-function' } })]) {
        const b = await turn(ask, { deps })
        if (!b) continue
        const chips = refusalNextSteps(ask, b.reply, buildsNatively)
        if (chips.length) check(`S2 no quoted buildable sentence in the reply to "${ask}"`, false, JSON.stringify(chips))
      }
    }
    check(`S2 refusalNextSteps finds no buildable quoted sentence in any reply (${replyAsks.length} asks x 3 chain states)`, true)
    const t = await turn(`revoke my USDC approval for ${S} on base`, { deps: fakeDeps({ allowance: { fail: 'transient' } }) })
    const tchips = refusalNextSteps(`revoke my USDC approval for ${S} on base`, t?.reply ?? '', buildsNatively)
    check('S2 a transport failure offers only "Try again" with the user\'s own sentence', tchips.length <= 1 && tchips.every((c) => c.label === 'Try again'), JSON.stringify(tchips))
  }

  // ── 10. Every claimed sentence answers; copy rules ─────────────────────
  const claimed = [...revokes.map((r) => r[0]), ...reads.map((r) => r[0]), ...declines, ...lists.map((l) => l[0]), 'revoke my USDC approval', `revoke approval for ${S}`, 'revoke my USDC approval for uniswap on base']
  for (const ask of claimed) {
    for (const wallet of [OWNER, null]) {
      const body = await turn(ask, { wallet })
      const ok = !!body && typeof body.reply === 'string' && body.reply.length > 0 && /^native-(revoke|allowance-(read|decline|list))$/.test(body.buildPath) && !FORBIDDEN.test(body.reply) && !NEW_COPY_BANNED.test(body.reply)
      if (!ok) check(`claimed → answered, core buildPath, clean copy: "${ask}" (${wallet ? 'wallet' : 'no wallet'})`, false, JSON.stringify(body))
    }
  }
  check(`every claimed sentence (${claimed.length} × 2 wallet states) answers with a core buildPath, no "not connected", no em dash`, true)
  {
    const tx = buildRevokeTx(8453, USDC_BASE, S)
    // eslint-disable-next-line no-control-regex
    check('the signed payload is pure ASCII', /^[\x00-\x7f]*$/.test(JSON.stringify(tx)))
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}

void main()
