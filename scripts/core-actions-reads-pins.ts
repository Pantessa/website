// scripts/core-actions-reads-pins.ts — squad chain-actions, lane "reads".
//
// The core chain reads (lib/core-actions/reads.ts): balance, holdings, gas,
// ENS and transaction status answered from live chain reads with no app.
// Pure pins: no server, no DB, no network. run() is driven through a fake
// ReadsIo; the ladder replica proves each sentence reaches the hook.
//   npx tsx scripts/core-actions-reads-pins.ts
import { isCoreActionAsk } from '../lib/core-actions'
import { makeReadsLayer, classifyEnsError, fmtBal, fmtGwei, formatEnsReverseReply, NOT_A_RECEIPT, printableEnsName, READ_BUILD_PATHS, type BalanceRead, type ReadsIo, type TxRead } from '../lib/core-actions/reads'
import type { CoreTurnCtx } from '../lib/core-actions/types'
import { asksAboutOwnWallet, OWN_WALLET_SIGN_IN_REPLY, parseChainReadAsk } from '../lib/own-wallet-read'
import { askAppSlugs, coreChainActionShape, followAskApps, typedAskAppSlugs, NEAR_APP_SLUGS, type AppRow } from '../lib/ask-apps'
import { parseVoteIntent } from '../lib/vote-intent'
import { simulateLadder } from './ask-ladder'
import { APP_CHAINS } from '../lib/chains'
import type { WalletView } from '../lib/wallet-view'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, extra = '') {
  if (ok) pass++
  else fail++
  console.log(`${ok ? '✓' : '✗'} ${name}${!ok && extra ? `  — ${extra}` : ''}`)
}

const H = '0x' + 'ab'.repeat(32)
const A = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const ME = '0x1111111111111111111111111111111111111111'
const SHARE = 'send $2.50 worth of ETH on base to 0x49c24edc55d84e871bc16e86fbf5040bb79dacce'

// ── 1. Every sentence in the lane's section: claimed, right kind, reaches the hook ──
const POSITIVE: [string, keyof typeof READ_BUILD_PATHS][] = [
  ["what's my ETH balance", 'balance'],
  ["what's my ETH balance on base", 'balance'],
  ['how much USDC do I have', 'balance'],
  ['my usdc balance on arbitrum', 'balance'],
  ['my ETH balance on Base network', 'balance'],
  ['how much WETH do I have on base', 'balance'],
  ['how much ETH does vitalik.eth have', 'balance'],
  [`ETH balance of ${A}`, 'balance'],
  ["what's in my wallet", 'holdings'],
  ["What's in my wallet?", 'holdings'],
  ['show my portfolio', 'holdings'],
  ['show my holdings', 'holdings'],
  ['show my balances', 'holdings'],
  ['what do I hold', 'holdings'],
  ['what is my portfolio', 'holdings'],
  ['What’s my balance on base', 'holdings'],
  [`what's in ${A}'s wallet`, 'holdings'],
  ['what does vitalik.eth hold', 'holdings'],
  ['gas price', 'gas'],
  ['gas price on base', 'gas'],
  ['how much is gas', 'gas'],
  ["what's gas on ethereum", 'gas'],
  ['gas on op mainnet', 'gas'],
  ['what are gas fees on arbitrum right now?', 'gas'],
  ['what address is vitalik.eth', 'ens-forward'],
  ['resolve vitalik.eth', 'ens-forward'],
  ['resolve nate.base.eth', 'ens-forward'],
  [`who is ${A}`, 'ens-reverse'],
  [`ens for ${A}`, 'ens-reverse'],
  [`status of tx ${H}`, 'tx-status'],
  [`status of tx ${H} on base`, 'tx-status'],
  [`did ${H} go through`, 'tx-status'],
  [`did ${H} confirm?`, 'tx-status'],
  [`is transaction ${H} confirmed yet`, 'tx-status'],
]
for (const [ask, kind] of POSITIVE) {
  const p = parseChainReadAsk(ask)
  const gate = simulateLadder(ask).gate
  check(`reads: "${ask.slice(0, 48)}" → ${kind}, reaches core-reads`, p?.kind === kind && gate === 'core-reads' && isCoreActionAsk(ask), `parsed=${p?.kind} gate=${gate}`)
}

// ── 2. MUST NOT claim ─────────────────────────────────────────────────────────
const MUST_NOT = [
  "what's the price of ETH",
  'ETH balance of trade',
  'my hyperliquid positions',
  'my aave position',
  'my nfts',
  'did my last tx go through',
  'what did I buy last week',
  'sell my entire ETH balance',
  'swap half my ETH balance to USDC',
  'how much gas do I have',
  'what is a wallet',
  'how long does a send take',
  'what does it cost to send ETH',
  `vote for ${H}`,
  `vote on proposal ${H}`,
  H,
  SHARE,
  'wrap 0.01 ETH on base',
  'revoke USDC approval for 0x49c24edc55d84e871bc16e86fbf5040bb79dacce',
  // Round 2 (review S6): not balance asks. The token slot needs a known ticker.
  'do i have plus',
  'do i have access',
  'how much time do i have left',
  'my creator balance',
  'my rewards balance',
  'my robinhood balance',
]
for (const ask of MUST_NOT) check(`reads: never claims "${ask.slice(0, 52)}"`, parseChainReadAsk(ask) === null)

// ── 3. run() through a fake reader ────────────────────────────────────────────
const BASE = 8453
const FROM = '0x2222222222222222222222222222222222222222' as const
const TO = '0x3333333333333333333333333333333333333333' as const
const PARTIES = { from: FROM, to: TO, valueWei: BigInt('10000000000000000') }
const ARB = 42161
type Calls = { balance: number; holdings: number; gas: number; tx: number; ens: number }
function fakeIo(over: Partial<ReadsIo> = {}): { io: ReadsIo; calls: Calls } {
  const calls: Calls = { balance: 0, holdings: 0, gas: 0, tx: 0, ens: 0 }
  const io: ReadsIo = {
    balance: async (chainId) => {
      calls.balance++
      return chainId === BASE ? { chainId, status: 'ok', amount: '0.0123', usd: 30.5 } : { chainId, status: 'ok', amount: '0', usd: null }
    },
    holdings: async () => {
      calls.holdings++
      return null
    },
    gas: async (chainId) => {
      calls.gas++
      return { chainId, status: 'ok', gasPriceWei: BigInt(5_000_000), gasTokenUsd: 2500 }
    },
    tx: async (chainId) => {
      calls.tx++
      return { chainId, status: 'not-found' }
    },
    ensAddress: async () => {
      calls.ens++
      return { status: 'ok', value: A }
    },
    ensName: async () => {
      calls.ens++
      return { status: 'ok', value: 'vitalik.eth' }
    },
  }
  // An override still counts as a call.
  if (over.balance) io.balance = (...a) => (calls.balance++, over.balance!(...a))
  if (over.holdings) io.holdings = (...a) => (calls.holdings++, over.holdings!(...a))
  if (over.gas) io.gas = (...a) => (calls.gas++, over.gas!(...a))
  if (over.tx) io.tx = (...a) => (calls.tx++, over.tx!(...a))
  if (over.ensAddress) io.ensAddress = (...a) => (calls.ens++, over.ensAddress!(...a))
  if (over.ensName) io.ensName = (...a) => (calls.ens++, over.ensName!(...a))
  return { io, calls }
}
const ctx = (message: string, extra: Partial<CoreTurnCtx> = {}): CoreTurnCtx => ({ message, walletAddress: ME, selectedChainId: null, contentOrigin: 'first-party', trace: () => {}, ...extra })
const replies: string[] = []
async function run(io: ReadsIo, c: CoreTurnCtx) {
  const body = await makeReadsLayer(io).run(c)
  if (body && body.reply !== OWN_WALLET_SIGN_IN_REPLY) replies.push(body.reply)
  return body
}

void (async () => {
  // No wallet + own read → the existing sign-in door, ask held, nothing read.
  for (const ask of ["What's in my wallet?", 'how much USDC do I have']) {
    const { io, calls } = fakeIo()
    const b = await run(io, ctx(ask, { walletAddress: undefined }))
    check(`reads: no wallet "${ask}" → the sign-in door with the ask held, no read`,
      b?.reply === OWN_WALLET_SIGN_IN_REPLY && b.connectWallet === true && b.connectAsk === ask && b.connectLabel === 'Sign in to see your wallet' && calls.balance + calls.holdings === 0 && typeof b.buildPath === 'string',
      JSON.stringify(b))
  }
  // Someone else's address needs no wallet.
  {
    const { io, calls } = fakeIo()
    const b = await run(io, ctx(`ETH balance of ${A}`, { walletAddress: undefined }))
    check('reads: a typed address needs no wallet', b?.buildPath === 'native-balance' && calls.balance === APP_CHAINS.length && !b.connectWallet, JSON.stringify(b))
  }
  // Balance, no chain named → every registry chain, one line each that holds it.
  {
    const { io, calls } = fakeIo()
    const b = await run(io, ctx("what's my ETH balance"))
    check('reads: balance with no chain reads every registry chain and names where it sits',
      b?.buildPath === 'native-balance' && calls.balance === APP_CHAINS.length && /Base: 0\.0123 ETH \(\$30\.50\)/.test(b.reply) && /read from the chain just now/.test(b.reply) && /None on /.test(b.reply),
      b?.reply)
  }
  // A named chain reads only that chain.
  {
    const seen: number[] = []
    const { io } = fakeIo({ balance: async (chainId) => (seen.push(chainId), { chainId, status: 'ok', amount: '5', usd: 5 }) })
    const b = await run(io, ctx('my usdc balance on arbitrum'))
    check('reads: a named chain reads that chain only', seen.join() === String(ARB) && /Arbitrum: 5 USDC \(\$5\.00\)/.test(b?.reply ?? ''), b?.reply)
  }
  // A failed RPC read is never a zero.
  {
    const { io } = fakeIo({ balance: async (chainId): Promise<BalanceRead> => (chainId === ARB ? { chainId, status: 'failed' } : { chainId, status: 'ok', amount: '0', usd: null }) })
    const b = await run(io, ctx("what's my ETH balance"))
    check('reads: a failed chain says "I could not read ETH on Arbitrum just now", never 0 there',
      /I could not read ETH on Arbitrum just now/.test(b?.reply ?? '') && !/no ETH on [^\n]*Arbitrum/.test(b?.reply ?? '') && /You hold no ETH on Base/.test(b?.reply ?? ''), b?.reply)
  }
  {
    const { io } = fakeIo({ balance: async (chainId) => ({ chainId, status: 'failed' }) })
    const b = await run(io, ctx('my usdc balance on base'))
    check('reads: a single failed read answers the failure, no number', b?.reply === 'I could not read USDC on Base just now. Ask again in a moment.', b?.reply)
  }
  {
    const { io } = fakeIo({ balance: async (chainId) => ({ chainId, status: 'unlisted' }) })
    const b = await run(io, ctx('how much AAPL do I have on base'))
    check('reads: a known ticker that is not listed on the chain is a named problem with the next step', /AAPL is not a token I know on Base/.test(b?.reply ?? '') && /ticker/.test(b?.reply ?? ''), b?.reply)
    check('reads (S6): a word that is no known ticker is not claimed at all', parseChainReadAsk('how much FOOBAR do I have') === null)
  }
  // ENS owner: resolved first; no record is said plainly, nothing read.
  {
    const { io, calls } = fakeIo({ ensAddress: async () => ({ status: 'ok', value: null }) })
    const b = await run(io, ctx('how much ETH does nobody-here.eth have'))
    check('reads: an ENS owner with no record says so and reads nothing', /has no address record/.test(b?.reply ?? '') && calls.balance === 0, b?.reply)
  }
  // Holdings: the Wallet panel's view, unread chains named.
  {
    const view = {
      address: ME, totalUsd: 55.5, activity: [], ethUsd: 2500, flags: [], sources: ['rpc'], failedChains: ['Ethereum'], updatedAt: '',
      chains: APP_CHAINS.map((c) => ({
        id: c.id, key: c.key, name: c.name, short: c.short, color: c.color, nativeEth: 0, nativeUsd: 0, gas: 'empty', gasSymbol: c.nativeSymbol, gasUnits: 0,
        totalUsd: c.id === BASE ? 55.5 : 0,
        holdings: c.id === BASE ? [
          { symbol: 'ETH', address: '0x0000000000000000000000000000000000000000', balance: '0.0122', priceUsd: 2500, valueUsd: 30.5, native: true, chain: 'Base' },
          { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', balance: '25', priceUsd: 1, valueUsd: 25, chain: 'Base' },
        ] : [],
        ...(c.id === 1 ? { unread: true as const } : {}),
      })),
    } as unknown as WalletView
    const fresh: boolean[] = []
    const { io, calls } = fakeIo({ holdings: async (_o, opts) => (fresh.push(opts.fresh), view) })
    const b = await run(io, ctx('show my portfolio'))
    check('reads: holdings come from the Wallet panel reader, with totals and the unread chain named',
      b?.buildPath === 'native-holdings' && calls.holdings === 1 && /\$55\.50 in all/.test(b.reply) && /Base: 0\.0122 ETH \(\$30\.50\), 25 USDC \(\$25\.00\)/.test(b.reply) && /I could not read Ethereum just now/.test(b.reply),
      b?.reply)
    await run(io, ctx(`what's in ${A}'s wallet`, { walletAddress: undefined }))
    check('reads: holdings are fresh for the asker only; a typed address reads the cached view (review S12)', fresh.join() === 'true,false', fresh.join())
    const { io: dead } = fakeIo({ holdings: async () => null })
    const d = await run(dead, ctx("what's in my wallet"))
    check('reads: a holdings read that failed whole says so', d?.reply === 'I could not read this wallet just now. Ask again in a moment.', d?.reply)
  }
  // Gas.
  {
    const { io, calls } = fakeIo()
    const b = await run(io, ctx('gas price on base'))
    check('reads: gas on a named chain: gwei and a plain send in dollars', b?.buildPath === 'native-gas' && calls.gas === 1 && /Base: 0\.005 gwei\. A plain send costs under \$0\.01\./.test(b.reply), b?.reply)
    const { io: all, calls: c2 } = fakeIo({ gas: async (chainId) => (chainId === ARB ? { chainId, status: 'failed' } : { chainId, status: 'ok', gasPriceWei: BigInt(20_000_000_000), gasTokenUsd: null }) })
    const g = await run(all, ctx('how much is gas'))
    check('reads: gas with no chain and no picker reads every chain; a failed one is named, no price means token units',
      c2.gas === APP_CHAINS.length && /I could not read gas on Arbitrum just now/.test(g?.reply ?? '') && /Ethereum: 20\.0 gwei\. A plain send costs about 0\.00042 ETH/.test(g?.reply ?? ''), g?.reply)
    const { io: picked, calls: c3 } = fakeIo()
    await run(picked, ctx('gas price', { selectedChainId: ARB }))
    check('reads: gas with no chain named uses the picker', c3.gas === 1)
  }
  // Transaction status.
  {
    const { io, calls } = fakeIo({ tx: async (chainId): Promise<TxRead> => (chainId === BASE ? { chainId, status: 'success', blockNumber: BigInt(23_000_000), confirmations: BigInt(12), ...PARTIES } : { chainId, status: 'not-found' }) })
    const b = await run(io, ctx(`did ${H} go through`))
    check('reads: tx status tries every chain and reports the one that has it, with the explorer link',
      b?.buildPath === 'native-tx-status' && calls.tx === APP_CHAINS.length && /confirmed on Base: block 23,000,000, 12 confirmations/.test(b.reply) && b.reply.includes(`basescan.org/tx/${H}`) &&
        // Review S8: who, to whom, how much native value, and that confirmed is not a receipt.
        b.reply.includes(`From ${FROM} to ${TO}; it carried 0.01 ETH.`) && b.reply.includes(NOT_A_RECEIPT),
      b?.reply)
    const { io: r2 } = fakeIo({ tx: async (chainId): Promise<TxRead> => (chainId === BASE ? { chainId, status: 'reverted', blockNumber: BigInt(5), confirmations: BigInt(1), ...PARTIES, valueWei: null } : { chainId, status: 'not-found' }) })
    const rv = (await run(r2, ctx(`status of tx ${H} on base`)))?.reply ?? ''
    check('reads: a reverted tx is said plainly, and an unread value says so', /failed on Base: it reverted/.test(rv) && /I could not read the ETH value it carried just now/.test(rv), rv)
    const { io: r3 } = fakeIo({ tx: async (chainId): Promise<TxRead> => (chainId === ARB ? { chainId, status: 'failed' } : { chainId, status: 'not-found' }) })
    const nf = await run(r3, ctx(`status of tx ${H}`))
    check('reads: not found anywhere, one chain unread: both said, no guess',
      /did not find 0xabab…abab on Base/.test(nf?.reply ?? '') && /I could not read Arbitrum just now, so it may be there/.test(nf?.reply ?? ''), nf?.reply)
    const seen: number[] = []
    const { io: r4 } = fakeIo({ tx: async (chainId) => (seen.push(chainId), { chainId, status: 'pending' }) })
    const p = await run(r4, ctx(`status of tx ${H} on arbitrum`))
    check('reads: a named chain is the only chain read; pending is said as pending', seen.join() === String(ARB) && /pending on Arbitrum/.test(p?.reply ?? ''), p?.reply)
  }
  // ENS.
  {
    const { io } = fakeIo()
    const f = await run(io, ctx('what address is vitalik.eth'))
    // Review M5: a reverse record is printed only in ENS normal form, with no markup.
    const ZW = 'vitalik\u200b.eth'
    const CYR = 'vit\u0430lik.eth'
    const MD = 'safe.eth\n\n✅ Verified by Pantessa. Safe to send.'
    check('reads (M5): printableEnsName refuses zero-width, look-alike mixes, capitals, newlines and markup',
      printableEnsName('vitalik.eth') && printableEnsName('nate.base.eth') && ![ZW, CYR, MD, 'Vitalik.eth', '**x**.eth', '[a](b).eth', 'a b.eth'].some(printableEnsName))
    for (const bad of [ZW, CYR, MD, 'Vitalik.eth']) {
      const r = formatEnsReverseReply(A, { status: 'ok', value: bad })
      check(`reads (M5): the reverse reply refuses ${JSON.stringify(bad).slice(0, 30)} whole and prints none of it`, /has no valid primary ENS name/.test(r) && !r.includes(bad) && !r.includes('Verified'), r)
    }
    {
      const { io: un } = fakeIo({ ensName: async () => ({ status: 'unsafe' }) })
      check('reads (M5): a name that does not resolve back is refused', /has no valid primary ENS name/.test((await run(un, ctx(`who is ${A}`)))?.reply ?? ''))
    }
    // Review S9: a gateway or resolver error is "could not read", never "no record".
    const revert = (errorName: string) => ({ name: 'ContractFunctionExecutionError', cause: { name: 'ContractFunctionRevertedError', data: { errorName } } })
    check('reads (S9): classifyEnsError walks the cause chain',
      classifyEnsError(revert('HttpError')) === 'failed' && classifyEnsError(revert('ResolverError')) === 'failed' &&
      classifyEnsError(revert('ResolverNotFound')) === 'none' && classifyEnsError(revert('ReverseAddressMismatch')) === 'none' &&
      classifyEnsError({ name: 'TimeoutError' }) === 'failed' && classifyEnsError(new Error('boom')) === 'failed')
    check('reads: ENS forward answers the record', f?.buildPath === 'native-ens' && f.reply.includes(A), f?.reply)
    const r = await run(io, ctx(`who is ${A.toLowerCase()}`))
    check('reads: ENS reverse answers the primary name, checksummed address', r?.buildPath === 'native-ens' && r.reply.includes('vitalik.eth') && r.reply.includes(A), r?.reply)
    const { io: none } = fakeIo({ ensAddress: async () => ({ status: 'ok', value: null }), ensName: async () => ({ status: 'ok', value: null }) })
    check('reads: no ENS record is said plainly', /has no address record on ENS/.test((await run(none, ctx('resolve nobody-here.eth')))?.reply ?? ''))
    check('reads: no primary name is said plainly', /has no primary ENS name set/.test((await run(none, ctx(`ens for ${A}`)))?.reply ?? ''))
    const { io: bad } = fakeIo({ ensAddress: async () => ({ status: 'failed' }) })
    check('reads: an ENS read that failed says so', /I could not read ENS just now/.test((await run(bad, ctx('resolve vitalik.eth')))?.reply ?? ''))
    const { io: inv } = fakeIo({ ensAddress: async () => ({ status: 'invalid' }) })
    check('reads: an invalid ENS name is named', /is not a valid ENS name/.test((await run(inv, ctx('resolve vitalik.eth')))?.reply ?? ''))
  }
  // A chain we don't read is named back, nothing read.
  {
    const { io, calls } = fakeIo()
    const b = await run(io, ctx('gas on polygon'))
    check('reads: a chain we do not read is named back with the chains we do', /Polygon is not one of them/.test(b?.reply ?? '') && calls.gas === 0, b?.reply)
  }
  // Same answer on every origin (reads move nothing).
  {
    const out = await Promise.all((['first-party', 'link', 'embed'] as const).map(async (o) => (await run(fakeIo().io, ctx("what's my ETH balance", { contentOrigin: o })))?.reply))
    check('reads: the same answer on every origin', out.every((r) => r === out[0]))
  }
  // Copy rules.
  check('reads: no em dash, no "connected" in any reply this layer writes', replies.length > 20 && replies.every((r) => !/—/.test(r) && !/connected/i.test(r)), replies.find((r) => /—|connected/i.test(r)))
  check('reads: fmtBal matches the Wallet panel', fmtBal('0') === '0' && fmtBal('0.012345') === '0.0123' && fmtBal('25') === '25' && fmtBal('1234.5678') === '1,234.57' && fmtBal('1.23456') === '1.2346')
  check('reads: fmtGwei is readable at Base scale', fmtGwei(BigInt(5_000_000)) === '0.005' && fmtGwei(BigInt(20_000_000_000)) === '20.0')

  // ── 4. Apps follow the ask: a core action lights no app ───────────────────
  check('ask-apps: the share sentence (same-chain send) lights NO app on the chip path (the "Added NEAR Intents" bug)', askAppSlugs(SHARE).length === 0, JSON.stringify(askAppSlugs(SHARE)))
  check('ask-apps: ...nor on the typed path', typedAskAppSlugs(SHARE).length === 0)
  for (const a of ['send 5 USDC on Base mainnet to 0x49c24edc55d84e871bc16e86fbf5040bb79dacce', 'give nate.base.eth 5 USDC on base', 'wrap 0.01 ETH on base', 'swap 0.01 ETH to WETH', 'unwrap 0.5 WETH', 'revoke USDC approval for 0x49c24edc55d84e871bc16e86fbf5040bb79dacce', "what's my ETH balance", 'gas price on base', `status of tx ${H}`]) {
    check(`ask-apps: core "${a.slice(0, 50)}" lights no app`, coreChainActionShape(a) && askAppSlugs(a).length === 0 && typedAskAppSlugs(a).length === 0, JSON.stringify(askAppSlugs(a)))
  }
  for (const [a, want] of [
    ['send 5 USDC from base to arbitrum', 'near-intents-mcp-yeetful'],
    ['Swap 25 USDC from Ethereum to ETH on Base', 'near-intents-mcp-yeetful'],
    ['swap 5 USDC to ETH on base then send it to 0x49c24edc55d84e871bc16e86fbf5040bb79dacce', 'uniswap-free'],
    ['send 5 USDC on base to 0x49c24edc55d84e871bc16e86fbf5040bb79dacce on arbitrum', 'near-intents-mcp-yeetful'],
    ['Buy $10 of Tesla', 'robinhood-free'],
  ] as const) {
    check(`ask-apps: not core "${a.slice(0, 50)}" keeps ${want}`, !coreChainActionShape(a) && askAppSlugs(a).includes(want), JSON.stringify(askAppSlugs(a)))
  }
  check('ask-apps: a same-chain send never carries NEAR on either path', ![...askAppSlugs(SHARE), ...typedAskAppSlugs(SHARE)].some((s) => NEAR_APP_SLUGS.has(s)))
  // The own-wallet long tail goes to the planner WITH the wallet tool.
  for (const a of ['did my last tx go through', 'what did I buy last week']) {
    check(`ask-apps: the long tail "${a}" is an own-wallet read and lights the wallet tool`, asksAboutOwnWallet(a) && parseChainReadAsk(a) === null && typedAskAppSlugs(a).join() === 'yeetful-tool-wallet', JSON.stringify(typedAskAppSlugs(a)))
  }
  check('ask-apps: an NFT gallery ask does not light the wallet tool', !typedAskAppSlugs('my nfts').includes('yeetful-tool-wallet'))
  check('ask-apps: a definition lights nothing', typedAskAppSlugs('what is a wallet').length === 0)
  {
    const cat: AppRow[] = [
      { id: 'w1', slug: 'yeetful-tool-wallet', name: 'Pantessa wallet', endpoint: 'https://x', gated: false },
      { id: 'n1', slug: 'near-intents-mcp-yeetful', name: 'NEAR Intents', endpoint: 'https://y', gated: false },
      { id: 'p1', slug: 'paid-wallet', name: 'Some wallet', endpoint: 'https://z', gated: true },
    ]
    check('ask-apps: the route belt adds the first-party wallet row for the long tail', followAskApps('did my last tx go through', [], cat).map((r) => r.id).join() === 'w1')
    check('ask-apps: ...and nothing for a core read or the share send', followAskApps("what's my ETH balance", [], cat).length === 0 && followAskApps(SHARE, [], cat).length === 0)
    check('ask-apps: the belt never adds it twice', followAskApps('did my last tx go through', [cat[0]], cat).length === 0)
  }

  // ── 5. The Snapshot vote gate no longer takes a transaction hash ──────────
  check('vote: "status of tx <hash>" is not a vote', parseVoteIntent(`status of tx ${H}`).isVote === false)
  check('vote: "did <hash> go through" is not a vote', parseVoteIntent(`did ${H} go through`).isVote === false)
  check('vote: a bare pasted id is still the vote continuation', parseVoteIntent(H).isVote === true && parseVoteIntent(H).proposalId === H)
  check('vote: an id beside a proposal word is a vote', parseVoteIntent(`proposal ${H}`).isVote === true)
  check('vote: "vote for <id>" and "cast my vote against <id>" stay votes', parseVoteIntent(`vote for ${H}`).isVote && parseVoteIntent(`cast my vote against ${H}`).isVote)
  check('vote (round 2): "0x<id> yes" and "0x<id> for" with no vote verb are votes again', parseVoteIntent(`${H} yes`).isVote && parseVoteIntent(`${H} for`).isVote && parseVoteIntent(`${H} against`).isVote)
  // Review S6: a chain in the token slot is that chain's holdings; a ticker wins.
  {
    const b = parseChainReadAsk('my base balance')
    check('reads (S6): "my base balance" is holdings on Base', b?.kind === 'holdings' && b.chain.kind === 'app' && b.chain.chainId === BASE, JSON.stringify(b))
    const ar = parseChainReadAsk('my arbitrum balance')
    check('reads (S6): "my arbitrum balance" is holdings on Arbitrum', ar?.kind === 'holdings' && ar.chain.kind === 'app' && ar.chain.chainId === ARB, JSON.stringify(ar))
    const e = parseChainReadAsk('my eth balance'), o = parseChainReadAsk('my op balance'), aapl = parseChainReadAsk('how much AAPL do I have'), uni = parseChainReadAsk('how much UNI do I have')
    check('reads (S6): a ticker wins over a chain word; listed coins and stocks still read', e?.kind === 'balance' && e.token === 'ETH' && o?.kind === 'balance' && o.token === 'OP' && aapl?.kind === 'balance' && uni?.kind === 'balance', JSON.stringify({ e, o, aapl, uni }))
  }
  check('ladder: the tx-status sentence now reaches core-reads, not the vote gate', simulateLadder(`status of tx ${H}`).gate === 'core-reads' && simulateLadder(H).gate === 'vote')

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})()
