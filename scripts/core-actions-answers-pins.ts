// scripts/core-actions-answers-pins.ts — Pantessa's own credit, asked about in chat (2026-12-17).
//
// "How many answers do I have?" and "Buy more answers" (lib/answers-ask, lib/core-actions/answers), and the swap a
// wallet short of USDC is offered (lib/crypto-pay/fund-ask). Pure pins: no server, no database, no network. run() is
// driven through a fake reader; the ladder replica proves each sentence reaches the hook.
//   npx tsx scripts/core-actions-answers-pins.ts        (also run by `npm run pins:core-actions`)
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ANSWERS_BALANCE_ASK, ANSWERS_BUY_ASK, parseAnswersAsk } from '../lib/answers-ask'
import { CORE_ACTION_LAYERS, isCoreActionAsk } from '../lib/core-actions'
import { ANSWERS_BUILD_PATHS, ANSWERS_CARD_HREF, formatAnswersBalance, formatAnswersBuy, makeAnswersLayer, type AnswersIo, type AnswersUsage } from '../lib/core-actions/answers'
import type { CoreTurnCtx } from '../lib/core-actions/types'
import { askAppSlugs, coreChainActionShape, typedAskAppSlugs } from '../lib/ask-apps'
import { arrivalAllowed, arrivalSourceAllowed, arrivalTextProblem } from '../lib/arrival-fence'
import { arrivalSourceLabel } from '../lib/arrival-copy'
import { parseChainReadAsk } from '../lib/own-wallet-read'
import { parseCrossChainSwap } from '../lib/cross-chain-swap'
import { parseSwapIntent } from '../lib/swap-intent'
import { ceilUnits, fundPlan, fundSentence, fundTargetFor, FUND_PAD, GAS_RESERVE_USD, type FundChain } from '../lib/crypto-pay/fund-ask'
import { stepsAt } from '../lib/crypto-pay/run-phase'
import { PACK_RETURN_TTL_MS, PACK_STEP_BUILDER, answersPackOf, newPackReturn, packJobAsk, packSegment, packStepArtifact, packStepTitle, parsePackReturn, parsePackSegment } from '../lib/crypto-pay/pack-step'
import { compileJobAsk } from '../lib/jobs'
import { requirementsOf, spendsOfPayload } from '../lib/affordability'
import { PAY_TOKENS, packProduct } from '../lib/crypto-pay/spec'
import { EXAMPLE_PROMPTS } from '../lib/examples'
import { ANSWER_PACK } from '../lib/plans'
import { SCAN_ANSWER_PRICE } from '../lib/called-it/spec'
import { safeBackPath } from '../lib/pricing-return'
import { signInGateOf } from '../lib/sign-in-gate'
import { simulateLadder } from './ask-ladder'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, extra = '') {
  if (ok) pass++
  else fail++
  console.log(`${ok ? '✓' : '✗'} ${name}${!ok && extra ? `  — ${extra}` : ''}`)
}

const here = dirname(fileURLToPath(import.meta.url))
const src = (rel: string) => readFileSync(join(here, '..', rel), 'utf8')
const ME = '0x1111111111111111111111111111111111111111'
const noTrace = () => {}
const ctx = (message: string, over: Partial<CoreTurnCtx> = {}): CoreTurnCtx => ({ message, selectedChainId: null, contentOrigin: 'first-party', trace: noTrace, ...over })

// ── 1. The grammar ────────────────────────────────────────────────────────
const BALANCE = [
  'How many answers do I have?',
  'how many credits do i have',
  'how many credits do I have left',
  'show me how many credits I have',
  'Show me how many answers I have left.',
  'how many answers are left',
  'my credits',
  'my answers balance',
  'credit balance',
  'answers left',
  "what's my credits balance",
  'check my answers',
  'do I have any credits left?',
  'how many AI answers do I have',
  'hey pantessa, how many answers do I have right now?',
  'can you show my credits',
]
const BUY = [
  'Buy more answers',
  'buy more credits',
  'Buy more credits.',
  'buy credits',
  'buy 1,000 answers',
  'buy 1000 answers with USDC',
  'buy more answers with usdt',
  'get more answers',
  'top up my answers',
  'top up credits',
  'I need more credits',
  'more answers',
  'buy an answer pack',
  'how do I buy more answers?',
  'I want to buy more credits',
  'purchase answers by card',
]
for (const s of BALANCE) check(`grammar: "${s}" is a balance ask`, parseAnswersAsk(s)?.kind === 'balance', JSON.stringify(parseAnswersAsk(s)))
for (const s of BUY) check(`grammar: "${s}" is a buy ask`, parseAnswersAsk(s)?.kind === 'buy', JSON.stringify(parseAnswersAsk(s)))
const NOT = [
  'answer',
  'credit',
  'I need answers',
  'get answers',
  'what answers does Morpho give lenders',
  'buy $10 of ETH',
  'Buy $10 of Tesla',
  'buy more ETH',
  'how many ETH do I have',
  "what's my balance",
  'my balance',
  'Swap $1 of ETH to USDC',
  'what is the answer to life',
  'credit me 5 USDC on base',
  'send my credits to 0x49c24edc55d84e871bc16e86fbf5040bb79dacce',
  'buy more answers then swap 1 USDC to ETH',
  'how many answers does a scan cost',
  '',
  'x'.repeat(200),
]
for (const s of NOT) check(`grammar: "${s.slice(0, 48)}" is NOT an answers ask`, parseAnswersAsk(s) === null, JSON.stringify(parseAnswersAsk(s)))
check('grammar: the two chips the app itself sends parse as what they say', parseAnswersAsk(ANSWERS_BALANCE_ASK)?.kind === 'balance' && parseAnswersAsk(ANSWERS_BUY_ASK)?.kind === 'buy')
check('grammar: no answers sentence is also a wallet read (two layers never claim one sentence)', [...BALANCE, ...BUY].every((s) => parseChainReadAsk(s) === null))
check('grammar: lib/answers-ask.ts is pure (no import at all: lib/ask-apps ships it to the browser)', !/^import /m.test(src('lib/answers-ask.ts')))

// ── 2. The hook: the sentences reach the layer, light no app, skip the Auto-Router ──
{
  const layer = CORE_ACTION_LAYERS.find((l) => l.id === 'answers')
  check('wiring: the answers layer is one of the core layers, and it is last', !!layer && CORE_ACTION_LAYERS[CORE_ACTION_LAYERS.length - 1]?.id === 'answers')
  for (const s of [ANSWERS_BALANCE_ASK, ANSWERS_BUY_ASK, 'buy more credits', 'show me how many credits I have']) {
    check(`ladder: "${s}" reaches core-answers`, simulateLadder(s).gate === 'core-answers', simulateLadder(s).gate)
    check(`router: "${s}" is a core action ask (never handed to the Auto-Router, never metered)`, isCoreActionAsk(s))
    check(`ask-apps: "${s}" lights no app, typed or as a chip`, coreChainActionShape(s) && askAppSlugs(s).length === 0 && typedAskAppSlugs(s).length === 0, JSON.stringify(askAppSlugs(s)))
  }
  check('ladder: a real buy still goes where it went ("Buy $10 of Tesla" is not answers)', simulateLadder('Buy $10 of Tesla').gate !== 'core-answers' && !coreChainActionShape('Buy $10 of Tesla'))
  const route = src('app/api/chat/route.ts')
  check('route: the core hook is handed the SIWE session address, and never the embed host or the plan owner', /const coreCtx: CoreTurnCtx = \{ message, walletAddress, sessionAddress, selectedChainId, contentOrigin, trace: nativeTrace \}/.test(route))
}

// ── 3. The balance: shown to the session that owns it, and to nobody else ──
const usage = (over: Partial<AnswersUsage> = {}): AnswersUsage => ({ planName: 'Free', allowance: 0, bank: 1000, remaining: 1000, tasteDaily: 10, ...over })
const DOOR = { open: true, chain: 'Base', usdtChain: 'Arbitrum' as string | null }
function fakeIo(u: AnswersUsage | null, door = DOOR): AnswersIo & { asked: string[] } {
  const asked: string[] = []
  return { asked, usage: async (owner) => (asked.push(owner), u), door: () => door }
}
async function main() {
  {
    const io = fakeIo(usage())
    const layer = makeAnswersLayer(io)
    const none = await layer.run(ctx(ANSWERS_BALANCE_ASK, { walletAddress: ME }))
    check('balance: a connected wallet with NO session gets the sign-in door, and the ledger is never read', !!none && io.asked.length === 0 && /Sign in to see your answers/.test(none.reply) && none.buildPath === ANSWERS_BUILD_PATHS.balance)
    check('balance: that door is the chat sign-in gate, holding the ask (lib/sign-in-gate reads it)', signInGateOf({ signInGate: none?.signInGate, signInAsk: ANSWERS_BALANCE_ASK })?.ask === ANSWERS_BALANCE_ASK)
    check('balance: the door never says a number', !/\d/.test((none?.reply ?? '').replace('one free signature', '')))
    const bad = await layer.run(ctx(ANSWERS_BALANCE_ASK, { sessionAddress: 'not-an-address', walletAddress: ME }))
    check('balance: a malformed session address is no session', !!bad?.signInGate && io.asked.length === 0)

    const mine = await layer.run(ctx(ANSWERS_BALANCE_ASK, { sessionAddress: ME, walletAddress: '0x2222222222222222222222222222222222222222' }))
    check('balance: with a session the ledger is read for the SESSION address, never the client-typed wallet', io.asked.join() === ME && !!mine && /0x1111…1111 has 1,000 answers to spend/.test(mine.reply), mine?.reply)
    check('balance: the reply offers the pack as a chip that is itself a buy ask', JSON.stringify(mine?.clarify) === JSON.stringify({ question: 'Need more?', options: [{ label: ANSWERS_BUY_ASK, resume: ANSWERS_BUY_ASK }] }))
    check('balance: no sign-in gate once the session is there', !mine?.signInGate)
    const down = await makeAnswersLayer(fakeIo(null)).run(ctx(ANSWERS_BALANCE_ASK, { sessionAddress: ME }))
    check('balance: an unreadable ledger says so and invents no number', !!down && /could not read your answers/.test(down.reply) && !/\d/.test(down.reply))
    check('balance: a sentence that is not an answers ask is passed on (null)', (await layer.run(ctx('swap 1 USDC to ETH', { sessionAddress: ME }))) === null && !layer.claims('swap 1 USDC to ETH'))
  }
  {
    const free = formatAnswersBalance(ME, usage())
    check('balance words: the free tier says the bank and that it never expires, and no plan line', /1,000 bought or earned by swapping\. They never expire\./.test(free) && !/this month's/.test(free))
    const plus = formatAnswersBalance(ME, usage({ planName: 'Plus', allowance: 600, bank: 1000, remaining: 1240 }))
    check('balance words: Plus says what is left of the month (remaining minus the bank), then the bank', /has 1,240 answers to spend/.test(plus) && /240 of this month's 600 on Plus/.test(plus) && /1,000 bought or earned/.test(plus) && plus.indexOf("this month's") < plus.indexOf('bought or earned'))
    const zero = formatAnswersBalance(ME, usage({ bank: 0, remaining: 0 }))
    check('balance words: nothing to spend is said plainly, with the free daily ones named', /has no answers to spend\*\* beyond the free daily ones/.test(zero) && /up to 10 free answers a day/.test(zero))
    check('balance words: one answer is singular', /has 1 answer to spend/.test(formatAnswersBalance(ME, usage({ bank: 1, remaining: 1 }))))
    check('balance words: what an answer buys comes from the constants (a scan is SCAN_ANSWER_PRICE)', free.includes(`uses ${SCAN_ANSWER_PRICE.toLocaleString('en-US')}.`) && /A chat reply uses 1\./.test(free))
    check('balance words: plain punctuation only (no em dash, no curly quote)', ![free, plus, zero].some((t) => /[—–“”’]/.test(t)))
  }

  // ── 4. Buying: the price and the card, for anyone; the signing card on Pantessa's own pages only ──
  {
    const io = fakeIo(usage())
    const layer = makeAnswersLayer(io)
    const buy = await layer.run(ctx('buy more credits'))
    const card = buy?.buyAnswers as { answers: number; usd: number; usdc: typeof DOOR; cardHref: string } | undefined
    check('buy: no wallet and no session still gets the price and the card (buying needs neither)', !!buy && !buy.signInGate && !buy.connectWallet && io.asked.length === 0 && buy.buildPath === ANSWERS_BUILD_PATHS.buy)
    check('buy: the card carries the pack from lib/plans, the door as the server reads it, and the card checkout', card?.answers === ANSWER_PACK.answers && card?.usd === ANSWER_PACK.priceUsd && card.usdc.open === true && card.usdc.chain === 'Base' && card.usdc.usdtChain === 'Arbitrum' && card.cardHref === ANSWERS_CARD_HREF)
    check('buy: the pack in chat is the pack the x402 door sells', packProduct().answers === ANSWER_PACK.answers && packProduct().usd === ANSWER_PACK.priceUsd)
    check('buy: the card checkout is /pricing with the way back to the chat, and that way back is one /pricing accepts', ANSWERS_CARD_HREF === '/pricing?back=%2Fchat' && safeBackPath('/chat') === '/chat')
    check('buy words: the price, both tokens, one signature, the wallet that pays', /1,000 answers cost \$10\*\*, paid once/.test(buy?.reply ?? '') && /USDC on Base or USDT on Arbitrum: one signature, no gas, and the answers go to the wallet that pays\. Or pay by card\./.test(buy?.reply ?? ''))
    for (const origin of ['link', 'embed'] as const) {
      const out = await layer.run(ctx(ANSWERS_BUY_ASK, { contentOrigin: origin }))
      check(`buy: on a ${origin} the reply is the price and a link, and NO signing card`, !!out && out.buyAnswers === undefined && /\[the pricing page\]\(\/pricing\)/.test(out.reply))
    }
    const closed = formatAnswersBuy({ open: false, chain: 'Base', usdtChain: null }, true)
    check('buy words: with the crypto door closed the reply names the card only', /by card, on Stripe's checkout page/.test(closed) && !/USDC|USDT|signature/.test(closed))
    const usdcOnly = formatAnswersBuy({ open: true, chain: 'Base', usdtChain: null }, true)
    check('buy words: USDC alone is said as USDC alone', /in USDC on Base: one signature/.test(usdcOnly) && !/USDT/.test(usdcOnly))
    check('buy words: plain punctuation only', ![buy?.reply ?? '', closed, usdcOnly].some((t) => /[—–“”’]/.test(t)))
  }

  // ── 5. The client: the card is kept in its own shape, and drawn ──
  {
    const chat = src('components/ChatInterface.tsx')
    check('client: the reply keeps `buyAnswers` only through buyAnswersOf (the card fails closed on any other shape)', chat.includes('...(buyAnswersOf(data) ? { buyAnswers: buyAnswersOf(data) } : {})'))
    check('client: BuyAnswersCard is drawn under the reply and sends a suggested swap in the same chat', /const b = buyAnswersOf\(msg\.meta\)\s*return b \? <BuyAnswersCard data=\{b\} onAsk=\{\(ask\) => runExample\(ask\)\} \/> : null/.test(chat))
    const cardSrc = src('components/pay/BuyAnswersCard.tsx')
    check('client: the card checkout link must be a /pricing path (a stored message cannot point the button elsewhere)', cardSrc.includes("/^\\/pricing(?:\\?[\\w=%&.-]*)?$/.test(cardHref)"))
    check('examples: the balance question is an example chip, placed after the price question (the landing tour takes the first question without "my")', EXAMPLE_PROMPTS.some((p) => p.prompt === ANSWERS_BALANCE_ASK) && EXAMPLE_PROMPTS.find((p) => p.prompt.endsWith('?') && !/\bmy\b/i.test(p.prompt))?.prompt !== ANSWERS_BALANCE_ASK)
  }

  // ── 6. A wallet short of USDC: the one swap that covers it ──
  const USDC_BASE = PAY_TOKENS.find((t) => t.symbol === 'USDC' && t.chainName === 'Base')!.address
  const USDT_ARB = PAY_TOKENS.find((t) => t.symbol === 'USDT' && t.chainName === 'Arbitrum')!.address
  const base = fundTargetFor('USDC', 'Base')!
  const arb = fundTargetFor('USDT', 'Arbitrum')!
  const chain = (key: string, name: string, holdings: FundChain['holdings'], nativeUsd: number | null = null): FundChain => ({ key, name, nativeUsd: nativeUsd ?? holdings.find((h) => h.native)?.valueUsd ?? 0, holdings })
  const eth = (units: number, price = 1435) => ({ symbol: 'ETH', address: '0x0000000000000000000000000000000000000000', balance: String(units), priceUsd: price, valueUsd: Math.round(units * price * 100) / 100, native: true })
  const tok = (symbol: string, units: number, address = '0x00000000000000000000000000000000000000aa', price = 1) => ({ symbol, address, balance: String(units), priceUsd: price, valueUsd: Math.round(units * price * 100) / 100 })
  {
    check('fund: the targets are the door’s own two tokens, by contract; a test network has none', base.chainKey === 'base' && base.address === USDC_BASE && arb.chainKey === 'arbitrum' && arb.address === USDT_ARB && fundTargetFor('USDC', 'Base Sepolia') === null && fundTargetFor('USDT', 'Base') === null)
    // The wallet in the report: ETH and a little USDC on Ethereum, nothing on Base.
    const reported = [chain('base', 'Base', []), chain('ethereum', 'Ethereum', [eth(0.01306), tok('LINK', 1.3289, '0x514910771af9ca656af840dff83e8264ecf986ca', 7.44), tok('USDC', 1.98651, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48')])]
    const p = fundPlan(10, base, reported)
    check('fund: $18.74 of ETH on Ethereum and no USDC on Base: short the whole $10, and the swap sells ETH on Ethereum', p.heldUsd === 0 && p.shortUsd === 10 && p.swap?.symbol === 'ETH' && p.swap.chainName === 'Ethereum' && !p.swap.sameChain, JSON.stringify(p))
    check('fund: the sentence is sized in ETH, rounded UP, and worth the price plus the pad', p.swap?.ask === `Swap ${p.swap?.amount} ETH on Ethereum to USDC on Base` && Number(p.swap?.amount) * 1435 >= 10 + Math.max(FUND_PAD.minUsd, 10 * FUND_PAD.pct) && Number(p.swap?.amount) * 1435 < 10 + Math.max(FUND_PAD.minUsd, 10 * FUND_PAD.pct) + 0.02, p.swap?.ask)
    check('fund: that sentence is one the cross-chain grammar reads, to USDC on Base', JSON.stringify(parseCrossChainSwap(p.swap!.ask)) === JSON.stringify({ amount: p.swap!.amount, originToken: 'ETH', originChain: 'ethereum', destinationToken: 'USDC', destinationChain: 'base' }))
    check('fund: and one the arrival fence lets run from /pricing', arrivalTextProblem(p.swap!.ask) === null && arrivalSourceAllowed('/pricing') && arrivalAllowed({ v: 1, at: 1000, from: '/pricing', text: p.swap!.ask, mcps: askAppSlugs(p.swap!.ask) }, 1000).ok)
    check('fund: LINK is never proposed (only gas and the dollar tokens are sold for you)', fundPlan(10, base, [chain('base', 'Base', []), chain('ethereum', 'Ethereum', [eth(0.004), tok('LINK', 100, '0x514910771af9ca656af840dff83e8264ecf986ca', 7.44)])]).swap === null)
    check('fund: ETH that would leave no gas is not proposed (mainnet keeps $4 back)', GAS_RESERVE_USD.ethereum === 4 && fundPlan(10, base, [chain('base', 'Base', []), chain('ethereum', 'Ethereum', [eth(0.0098)])]).swap === null && fundPlan(10, base, [chain('base', 'Base', []), chain('ethereum', 'Ethereum', [eth(0.0101)])]).swap !== null)
  }
  {
    const partial = fundPlan(10, base, [chain('base', 'Base', [eth(0.01), tok('USDC', 6.5, USDC_BASE)])])
    check('fund: $6.50 of USDC already on Base: short $3.50, covered by a plain swap of ETH on Base', partial.heldUsd === 6.5 && partial.shortUsd === 3.5 && partial.swap?.sameChain === true && partial.swap.ask === `Swap ${partial.swap.amount} ETH to USDC on Base` && Number(partial.swap.amount) * 1435 >= 3.75, JSON.stringify(partial))
    check('fund: a same-chain sentence is one the swap grammar reads', !!parseSwapIntent(partial.swap!.ask) && parseCrossChainSwap(partial.swap!.ask) === null, JSON.stringify(parseSwapIntent(partial.swap!.ask)))
    const enough = fundPlan(10, base, [chain('base', 'Base', [eth(0.01), tok('USDC', 10, USDC_BASE)])])
    check('fund: a wallet that holds the price is not short and gets no swap', enough.shortUsd === 0 && enough.swap === null)
    const spoof = fundPlan(10, base, [chain('base', 'Base', [eth(0.01), tok('USDC', 500, '0x00000000000000000000000000000000000000ff')])])
    check('fund: a token on Base that only wears the name USDC is not the pay token (short the whole price), and is never the source', spoof.heldUsd === 0 && spoof.shortUsd === 10 && spoof.swap?.symbol === 'ETH')
    const order = fundPlan(10, base, [chain('base', 'Base', [eth(0.02)]), chain('arbitrum', 'Arbitrum', [eth(0.01), tok('USDC', 500)]), chain('ethereum', 'Ethereum', [eth(5)])])
    check('fund: the pay chain itself comes first (cents of gas), whatever is richer elsewhere', order.swap?.sameChain === true && order.swap.chainName === 'Base')
    const stable = fundPlan(10, base, [chain('base', 'Base', []), chain('arbitrum', 'Arbitrum', [eth(0.01), tok('USDC', 50)]), chain('ethereum', 'Ethereum', [eth(5)])])
    check('fund: then a dollar token on another chain, before ETH anywhere', stable.swap?.ask === 'Swap 10.3 USDC on Arbitrum to USDC on Base' && !!parseCrossChainSwap(stable.swap.ask), stable.swap?.ask)
    const noGas = fundPlan(10, base, [chain('base', 'Base', []), chain('arbitrum', 'Arbitrum', [tok('USDC', 50)], 0.05)])
    check('fund: a token with no gas beside it cannot be sent, so it is not proposed', noGas.swap === null && noGas.shortUsd === 10)
    const elsewhere = fundPlan(10, base, [chain('base', 'Base', []), chain('robinhood', 'Robinhood Chain', [eth(5)]), chain('arc', 'Arc', [tok('USDC', 500)], 500)])
    check('fund: only Base, Arbitrum, Optimism and Ethereum are sources', elsewhere.swap === null)
    const usdt = fundPlan(10, arb, [chain('arbitrum', 'Arbitrum', [eth(0.001), tok('USDC', 40)]), chain('base', 'Base', [])])
    check('fund: paying in USDT on Arbitrum, USDC on Arbitrum is swapped on Arbitrum', usdt.swap?.ask === 'Swap 10.3 USDC to USDT on Arbitrum' && usdt.swap.sameChain, usdt.swap?.ask)
    check('fund: ceilUnits rounds up and writes plainly', ceilUnits(0.0071777, 5) === '0.00718' && ceilUnits(10.3, 2) === '10.3' && ceilUnits(10.301, 2) === '10.31' && ceilUnits(10, 2) === '10' && ceilUnits(100, 0) === '100' && ceilUnits(0.1 + 0.2, 1) === '0.3')
    check('fund: fundSentence names the origin chain only when the swap crosses chains', fundSentence('1', 'ETH', { key: 'base', name: 'Base' }, base) === 'Swap 1 ETH to USDC on Base' && fundSentence('1', 'ETH', { key: 'optimism', name: 'Optimism' }, base) === 'Swap 1 ETH on Optimism to USDC on Base')
    check('fund: lib/crypto-pay/fund-ask.ts reads nothing itself (no fetch, no window): it is handed holdings', !/\b(fetch|window|document)\b/.test(src('lib/crypto-pay/fund-ask.ts').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')))
  }

  // ── 7. The hand-off and the strip ──
  {
    check('arrival: the banner calls the sender Pricing, and still never echoes a pathname', arrivalSourceLabel('/pricing') === 'Pricing' && arrivalSourceLabel('/pricing?back=%2Fx') === 'Pricing' && arrivalSourceLabel('/pricingx') === 'Markets')
    check('arrival: /pricing is a sender exactly; a look-alike path is not', arrivalSourceAllowed('/pricing') && !arrivalSourceAllowed('/pricingx') && !arrivalSourceAllowed('/pricing?back=/chat'))
    const fund = src('components/pay/FundFromWallet.tsx')
    check('hand-off: the swap panel writes an arrival intent from the page it is on and falls back to the chat prefill', fund.includes("writeArrivalIntent({ text: ask, from: pathname ?? '', mcps: askAppSlugs(ask) })") && fund.includes('router.push(handed ? ARRIVAL_APP_HREF : promptHref(ask))') && !/window\.location/.test(fund))
    check('hand-off: inside the chat the swap is sent in the same thread and nothing navigates', /if \(onAsk\) \{\s*onAsk\(ask\)\s*return\s*\}/.test(fund))
    const pay = src('components/PayWithUsdc.tsx')
    check('pay: USDC on Base is read BEFORE the wallet is asked to sign, and a short wallet is never asked', pay.indexOf('const held = await usdcOnBase(address)') > 0 && pay.indexOf('const held = await usdcOnBase(address)') < pay.indexOf('signTypedDataAsync(') && /if \(held !== null && held < pack\.usd\) \{[\s\S]*?return\s*\}/.test(pay))
    check('pay: a balance that could not be read does not block the payment (null: the payment is tried)', /if \(!base\?\.ok \|\| !base\.stable \|\| base\.stable\.symbol !== 'USDC'\) return null/.test(pay))
    check('pay: a facilitator that says the funds are not there opens the same panel', /includes\('insufficient'\)\) \{\s*end = 'short'\s*setLacking\(/.test(pay))
    check('pay: every run ends by publishing how it ended', /finally \{[\s\S]*?setPayPhase\(end\)\s*\}/.test(pay) && pay.includes("let end: PayPhase = 'stopped'") && pay.includes("end = 'done'"))
    check('strip: the phases map onto the four steps', JSON.stringify([stepsAt('idle'), stepsAt('price'), stepsAt('sign'), stepsAt('settle'), stepsAt('done'), stepsAt('short'), stepsAt('stopped')]) === JSON.stringify([{ finished: 0, running: -1 }, { finished: 0, running: 0 }, { finished: 2, running: 2 }, { finished: 3, running: 3 }, { finished: 4, running: -1 }, { finished: 2, running: -1 }, { finished: 0, running: -1 }]))
    const css = src('components/pay/pay.css')
    check('strip: flat fills only (no gradient, no shadow, no glow, no blur)', !/gradient\(|box-shadow|text-shadow|filter:\s*(?:blur|drop-shadow)|backdrop-filter/.test(css))
    check('strip: tones switch in steps, never blend, and all motion stops under reduced motion', (css.match(/steps\(1, end\)/g) ?? []).length >= 4 && /@media \(prefers-reduced-motion: reduce\) \{\s*\.x4r__step \.x4r__tile, \.x4r__step \.x4r__lit, \.x4r__step \.x4r__shade \{ animation: none; \}/.test(css))
    const run = src('components/pay/X402Run.tsx')
    check('strip: every number in it is handed in (no typed price or count)', !/\$\d|\b1,000\b|\b1000\b/.test(run.replace(/\/\/[^\n]*/g, '')))
    const offer = src('app/pricing/offer.tsx')
    check('pricing: the strip is drawn only where the server takes USDC, with the pack from lib/crypto-pay', offer.includes('{usdcOpen ? <X402Run usd={pack.usd} answers={pack.answers} chainName={usdcChain} usdtChain={usdtChain} /> : null}') && offer.includes('const pack = packProduct()'))
    const sleek = src('app/pricing/pricing-sleek.css')
    check('pricing: the offer is centred in the column, and spans it when the strip is beside it', /\.pricing \.pricing__offer \{\s*margin: 0 auto 56px;/.test(sleek) && /\.pricing \.pricing__offer--run \{ max-width: none; display: grid;/.test(sleek))
  }

  // ── 8. Swap, then pay: the pack as the last step of a job (lib/crypto-pay/pack-step) ──
  {
    const W = '0xF22D74C54CaF07041928A0FF8Db07D2E25c139c1'
    const now = 1_800_000_000_000
    const strip = (t: string) => t.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
    const SWAP = 'Swap 0.00707 ETH on Ethereum to USDC on Base'
    const ask = packJobAsk(SWAP, 'USDC', 'Base')
    check('job: the sentence is the swap, then the pack, in the token and on the chain the door takes', ask === `${SWAP}, then buy 1,000 answers with USDC on Base` && packSegment('USDT') === 'buy 1,000 answers with USDT on Arbitrum', String(ask))
    check('job: a token on a chain it is not paid on gets no job sentence (the swap alone is offered)', packJobAsk(SWAP, 'USDC', 'Arbitrum') === null && packJobAsk(SWAP, 'USDC', 'Base Sepolia') === null && packJobAsk(SWAP, 'DAI', 'Base') === null)
    check('job: that sentence may run on arrival from /pricing (one line, no address, no verb that leaves the wallet)', arrivalTextProblem(ask!) === null && arrivalAllowed({ v: 1, at: 1000, from: '/pricing', text: ask!, mcps: [] }, 2000).ok === true, String(arrivalTextProblem(ask!)))
    const job = compileJobAsk(ask!)
    const steps = job && 'steps' in job ? job.steps : []
    check('job: it compiles to three steps: the bridge to sign, the solver wait, the pack to pay', steps.length === 3 && steps[0].builder === 'native-cross-chain' && steps[0].kind === 'sign' && steps[1].kind === 'wait' && steps[2].builder === PACK_STEP_BUILDER && steps[2].kind === 'sign', JSON.stringify(steps.map((x) => x.builder)))
    check('job: the pay step is compiled with the token and nothing else (no amount, no payee, no chain to trust)', JSON.stringify(steps[2]?.params) === '{"token":"USDC"}' && steps[2]?.title === packStepTitle('USDC') && packStepTitle('USDC') === 'Pay $10 in USDC on Base for 1,000 answers')
    const same = compileJobAsk(packJobAsk('Swap 0.0071 ETH to USDC on Base', 'USDC', 'Base')!)
    check('job: a swap on Base itself compiles to two steps: the swap, then the pack', !!same && 'steps' in same && same.steps.length === 2 && same.steps[0].builder === 'native-swap' && same.steps[1].builder === PACK_STEP_BUILDER)
    const usdtJob = compileJobAsk(packJobAsk('Swap 0.00707 ETH on Ethereum to USDT on Arbitrum', 'USDT', 'Arbitrum')!)
    check('job: paying in USDT on Arbitrum compiles the same way', !!usdtJob && 'steps' in usdtJob && usdtJob.steps.length === 3 && JSON.stringify(usdtJob.steps[2].params) === '{"token":"USDT"}')
    check('job: the pack alone is not a job, and neither is the swap alone', compileJobAsk('buy 1,000 answers with USDC on Base') === null && compileJobAsk('Buy more answers') === null && compileJobAsk(SWAP) === null)
    const reads = (t: string) => { const r = parsePackSegment(t); return !!r && 'token' in r ? r.token : r && 'problem' in r ? 'problem' : null }
    check('segment: the ways it is said', reads('buy 1,000 answers with USDC on Base') === 'USDC' && reads('buy 1000 answers') === 'USDC' && reads('buy more credits') === 'USDC' && reads('Buy the answer pack with USDT') === 'USDT' && reads('pay for 1k answers in usdt on arbitrum one') === 'USDT' && reads('top up my answers') === 'USDC')
    check('segment: a count that is not the pack, or a token on the wrong chain, is refused in words (never guessed)', reads('buy 5,000 answers') === 'problem' && reads('buy 10 answers with USDC') === 'problem' && reads('buy 1,000 answers with USDC on Arbitrum') === 'problem' && reads('buy 1,000 answers with USDT on Base') === 'problem')
    check('segment: a sentence that only contains the word is not it', reads('buy $10 of ETH on Base') === null && reads('what answers does Morpho give lenders') === null && reads('buy 1,000 answers and send them to vitalik') === null && reads('buy a Pudgy Penguin') === null && reads('x'.repeat(200)) === null)
    const art = packStepArtifact('USDC', 'eip155:8453')
    check('artifact: it says what is paid (USDC on Base, by its contract, 10 dollars in atoms) and never to whom', !!art && art.chainId === 8453 && art.asset === PAY_TOKENS.find((t) => t.symbol === 'USDC' && t.chainId === 8453)!.address && art.atoms === '10000000' && art.priceUsd === ANSWER_PACK.priceUsd && art.answers === ANSWER_PACK.answers && !/pay_?to|recipient|payee/i.test(JSON.stringify(art)))
    check('artifact: a token this server does not take on that network builds nothing', packStepArtifact('USDT', 'eip155:8453') === null && packStepArtifact('USDC', 'eip155:1') === null && packStepArtifact('USDT', 'eip155:42161')?.chainId === 42161)
    check('artifact: it reads back strictly (its own contract on its own chain, the pack\'s own figures)', JSON.stringify(answersPackOf({ answersPack: art })) === JSON.stringify(art) && answersPackOf({ answersPack: { ...art, asset: '0x0000000000000000000000000000000000000001' } }) === null && answersPackOf({ answersPack: { ...art, chainId: 1 } }) === null && answersPackOf({ answersPack: { ...art, atoms: '1' } }) === null && answersPackOf({ answersPack: { ...art, priceUsd: 1 } }) === null && answersPackOf({ answersPack: { ...art, answers: 100000 } }) === null && answersPackOf({ txRequest: {} }) === null && answersPackOf(null) === null && answersPackOf({ answersPack: [art] }) === null)
    const spends = spendsOfPayload({ answersPack: art })
    const reqs = requirementsOf(spends.spends, spends.stepCount)
    check('gate: the wallet must HOLD the price in that token on that chain before the step is offered, and needs no gas for it', reqs.length === 1 && reqs[0].chainId === 8453 && reqs[0].token === art!.asset.toLowerCase() && reqs[0].atoms === BigInt(10_000_000) && reqs[0].needsGas === false, JSON.stringify(reqs, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)))
    check('gate: an artifact that does not read as the pack asks for nothing', spendsOfPayload({ answersPack: { ...art, atoms: '1' } }).spends.length === 0)
    const runner = src('lib/jobs-runner.ts')
    const settle = runner.slice(runner.indexOf('async function settlePackStep'), runner.indexOf('/** The signed-step callback'))
    check('runner: the step is finished by the payment\'s own row, for this job\'s wallet, since this job was made', settle.includes('packPaymentsSince(job.wallet, job.createdAt)') && /where: \{ id: step\.id, status: step\.status \}, data: \{ status: 'done'/.test(settle))
    check('runner: one payment finishes one step (a payment another step counted is passed over)', /result: \{ path: \['paymentId'\], equals: p\.id \}/.test(settle) && /if \(counted\) continue/.test(settle) && settle.includes('paymentId: p.id'))
    const complete = runner.slice(runner.indexOf('export async function completeSignStep'), runner.indexOf('/** Re-arm a failed job'))
    const packBranch = complete.slice(complete.indexOf('if (step.builder === PACK_STEP_BUILDER) {'), complete.indexOf('const fenced = fenceLegResult(result)'))
    check('runner: what the browser posts finishes nothing: no payment row, no done step', complete.indexOf('if (step.builder === PACK_STEP_BUILDER) {') > 0 && /if \(!\(await settlePackStep\(job, step\)\)\) return \{ ok: false/.test(packBranch) && !/result\b[^\n]*status: 'done'/.test(packBranch) && !packBranch.includes('recordJobStepMoney'))
    check('runner: a pack already paid for is never built or offered again (read first in the sign branch)', /if \(step\.kind === 'sign'\) \{[\s\S]{0,600}if \(await settlePackStep\(fresh, step\)\) \{\s*await prisma\.job\.update\(\{ where: \{ id: fresh\.id \}, data: \{ currentStep: step\.seq \+ 1, status: 'running' \} \}\)\s*continue\s*\}\s*if \(step\.status === 'offered'\)/.test(runner))
    const build = runner.slice(runner.indexOf('if (builder === PACK_STEP_BUILDER) {'), runner.indexOf("if (builder === 'native-hl-exec') {"))
    check('runner: the step is built from this server\'s own pay door, and names no payee and no trade value', build.includes('payOptions().find((o) => o.token === token)') && build.includes('packStepArtifact(token, rail.network)') && build.includes('valueUsd: null') && !/payTo|pay_to|txRequest|orderRequest/.test(strip(build)))
    check('poll: the open card looks at an offered pack step on every read', /const packOffered = job\.status === 'waiting_signature' && current\?\.builder === PACK_STEP_BUILDER/.test(src('app/api/jobs/[id]/route.ts')))
    const store = src('lib/crypto-pay/store.ts')
    check('ledger: only a pack whose money moved counts (settled or granted), by the wallet that paid', /product: 'pack', status: \{ in: \['settled', 'granted'\] \}, createdAt: \{ gte: since \}/.test(store) && store.includes('payer: payer.toLowerCase()'))
    const lib = strip(src('lib/crypto-pay/pack-step.ts'))
    check('pack-step: it signs, sends and fetches nothing, and the only thing it stores is the way back', !/\bfetch\(|signTypedData|sendTransaction|PAYMENT-SIGNATURE/.test(lib) && (lib.match(/localStorage\.setItem/g) ?? []).length === 1)
    const card = src('components/JobCard.tsx')
    check('card: the pay step draws the pay button only while it is offered on a live job, and reads the artifact strictly', card.includes('const pack = signable && step.builder === PACK_STEP_BUILDER ? answersPackOf(step.artifact) : null') && card.includes('{pack && <PackStepPay pack={pack} onPaid={() => void packPaid(step.seq)} />}'))
    const nudge = card.slice(card.indexOf('const packPaid = async'), card.indexOf('// Explorer link for a confirmed hash'))
    check('card: after the payment it only asks the runner to look (an empty result, no signed beacon)', nudge.includes('body: JSON.stringify({ seq, result: {} })') && !nudge.includes('onStepSigned'))
    const stepPay = src('components/pay/PackStepPay.tsx')
    check('card: it is the same pay button, one token, and a short wallet is not offered a second job', stepPay.includes('<PayWithUsdc open only={pack.token}') && stepPay.includes('fund={false}') && !/\bfetch\(|signTypedData/.test(strip(stepPay)))
    const pay2 = src('components/PayWithUsdc.tsx')
    check('pay: still exactly the two calls to the pay door, and nothing pays without a press', (pay2.match(/fetch\('\/api\/x402\/answers'/g) ?? []).length === 2 && (pay2.match(/\bfetch\(/g) ?? []).length === 2 && !pay2.includes('autoStart'))
    check('pay: `only` hides the other token, `fund` the swap panel, and `onPaid` fires after the pack landed', pay2.includes("const showUsdc = only !== 'USDT'") && pay2.includes("const showUsdt = !!usdtChain && only !== 'USDC'") && pay2.includes('{lacking && !done && fund ? <FundFromWallet') && /end = 'done'\s*setDone\(true\)\s*onPaid\?\.\(\)/.test(pay2))
    const fund2 = src('components/pay/FundFromWallet.tsx')
    check('fund: the button sends the whole job and leaves the way back, only on the press', fund2.includes('const job = packJobAsk(s.ask, token, chainName)') && fund2.includes('onClick={() => run(ask)}') && (fund2.match(/savePackReturn\(/g) ?? []).length === 1 && /const run = \(ask: string\) => \{\s*savePackReturn\(\{ address, backHref, backLabel \}\)/.test(fund2))
    const chat = src('components/ChatInterface.tsx')
    check('chat: the waiting strip is gone (one mechanism: the job)', !chat.includes('PackWaitStrip') && !fund2.includes('pack-wait') && !pay2.includes('pack-wait'))
    const back = newPackReturn({ address: W, backHref: '/x/kylesamani/SOL', backLabel: 'Go back to @kylesamani on SOL' }, now)
    check('way back: it holds the wallet, a path of ours and its label, and nothing about money', !!back && JSON.stringify(back) === JSON.stringify({ v: 1, address: W.toLowerCase(), at: now, href: '/x/kylesamani/SOL', label: 'Go back to @kylesamani on SOL' }))
    const unsafe = ['https://evil.example/x', '//evil.example', '/api/x402/answers', '/pricing', '/x/../api', 'javascript:alert(1)', '', null]
    check('way back: a path that is not a safe one of ours leaves no record at all', unsafe.every((b) => newPackReturn({ address: W, backHref: b as string | null }, now) === null) && unsafe.every((b) => safeBackPath(b) === null))
    check('way back: not a wallet, no record; a long label is cut to 80', newPackReturn({ address: '0x123', backHref: '/x/a/SOL' }, now) === null && newPackReturn({ address: W, backHref: '/x/a/SOL', backLabel: 'x'.repeat(300) }, now)?.label.length === 80)
    const raw = JSON.stringify(back)
    const forged = (o: Record<string, unknown>) => parsePackReturn(JSON.stringify({ ...back, ...o }), now + 1_000)
    check('way back: it reads back the same, runs out after a day, and a record from the future is not one', JSON.stringify(parsePackReturn(raw, now + 1_000)) === raw && PACK_RETURN_TTL_MS === 24 * 60 * 60_000 && parsePackReturn(raw, now + PACK_RETURN_TTL_MS + 1) === null && parsePackReturn(raw, now - 120_000) === null)
    check('way back: a forged record is refused (version, an unsafe path, no time, not JSON, oversized, unknown keys dropped)', forged({ v: 2 }) === null && forged({ href: 'https://evil.example' }) === null && forged({ href: '/api/jobs' }) === null && forged({ at: 'now' }) === null && parsePackReturn('{', now) === null && parsePackReturn('x'.repeat(2000), now) === null && !('payTo' in (forged({ payTo: '0xdead' }) ?? {})))
    const css2 = src('components/pay/pay.css')
    check('styles: the strip\'s styles are gone and the step\'s are flat', !css2.includes('.packw') && css2.includes('.packstep') && !/gradient\(|box-shadow/.test(css2))
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
void main()
