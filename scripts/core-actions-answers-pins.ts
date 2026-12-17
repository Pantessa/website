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
import { PACK_WAIT_TTL_MS, newPackWait, packWaitDelayMs, packWaitFunded, packWaitMayAsk, packWaitServes, parsePackWait, type PackWait } from '../lib/crypto-pay/pack-wait'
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

  // ── 8. Swap, then pay: the wait (lib/crypto-pay/pack-wait) ──
  {
    const W = '0xF22D74C54CaF07041928A0FF8Db07D2E25c139c1'
    const now = 1_800_000_000_000
    check('wait: only USDC on Base can be waited for (not a test network, not USDT on Arbitrum)', packWaitServes('USDC', 'Base') && !packWaitServes('USDC', 'Base Sepolia') && !packWaitServes('USDT', 'Arbitrum') && !packWaitServes('USDT', 'Base'))
    const w = newPackWait({ address: W, backHref: '/x/kylesamani/SOL', backLabel: 'Go back to @kylesamani on SOL' }, now)
    check('wait: a new wait is the wallet (lowercased), the time and the way back, not asked, not done', !!w && w.address === W.toLowerCase() && w.openedAt === now && w.asked === false && w.done === false && w.backHref === '/x/kylesamani/SOL' && w.backLabel === 'Go back to @kylesamani on SOL')
    check('wait: it carries no amount and no payee: the server names both when the payment is asked', !!w && Object.keys(w).sort().join(',') === 'address,asked,backHref,backLabel,done,openedAt,v')
    check('wait: something that is not a wallet starts no wait', newPackWait({ address: '0x123' }, now) === null && newPackWait({ address: 'vitalik.eth' }, now) === null && newPackWait({ address: '' }, now) === null)
    const unsafe = ['https://evil.example/x', '//evil.example', '/pricing', '/api/x402/answers', '/x/../api', 'javascript:alert(1)']
    check('wait: a way back that is not a safe path of ours is dropped, and its label with it', unsafe.every((b) => { const x = newPackWait({ address: W, backHref: b, backLabel: 'Go back' }, now); return !!x && x.backHref === undefined && x.backLabel === undefined }))
    check('wait: a label is cut to 80 characters', (newPackWait({ address: W, backHref: '/x/a/SOL', backLabel: 'x'.repeat(300) }, now)?.backLabel ?? '').length === 80)
    const raw = JSON.stringify(w)
    check('wait: what was written reads back the same', JSON.stringify(parsePackWait(raw, now + 1_000)) === raw)
    check('wait: it runs out after 45 minutes, and a record from the future is not one', PACK_WAIT_TTL_MS === 45 * 60_000 && parsePackWait(raw, now + PACK_WAIT_TTL_MS - 1) !== null && parsePackWait(raw, now + PACK_WAIT_TTL_MS) === null && parsePackWait(raw, now - 120_000) === null)
    const forged = (o: Record<string, unknown>) => parsePackWait(JSON.stringify({ ...w, ...o }), now + 1_000)
    check('wait: a record of another shape is refused (version, a mixed-case or short address, no time, not JSON, oversized)', forged({ v: 2 }) === null && forged({ address: W }) === null && forged({ address: '0xabc' }) === null && forged({ openedAt: 'now' }) === null && parsePackWait('{', now) === null && parsePackWait(null, now) === null && parsePackWait(`{"pad":"${'x'.repeat(2_000)}"}`, now) === null)
    const extra = forged({ amount: '999', payTo: '0x000000000000000000000000000000000000dEaD', token: 'ETH', backHref: 'https://evil.example' })
    check('wait: keys this file does not know never travel, and a forged way back is dropped', !!extra && Object.keys(extra).sort().join(',') === 'address,asked,done,openedAt,v')
    check('wait: asked and done are true only when stored as true', forged({ asked: 'yes', done: 1 })?.asked === false && forged({ asked: 'yes', done: 1 })?.done === false && forged({ asked: true })?.asked === true)
    check('wait: reads are tight at first, looser later, and stop when the wait runs out', packWaitDelayMs(0) === 5_000 && packWaitDelayMs(3 * 60_000) === 10_000 && packWaitDelayMs(10 * 60_000) === 20_000 && packWaitDelayMs(PACK_WAIT_TTL_MS) === null)
    check('wait: the price is there only on a read that says so (unread is never yes)', packWaitFunded(10, 10) && packWaitFunded(10.31, 10) && !packWaitFunded(9.99, 10) && !packWaitFunded(null, 10) && !packWaitFunded(Number.NaN, 10) && !packWaitFunded(50, 0))
    const live = w as PackWait
    const ok = { wait: live, connected: W, funded: true, visible: true }
    check('wait: the wallet is asked with no press only when the price is there, for the waiting wallet, in a visible tab', packWaitMayAsk(ok) && packWaitMayAsk({ ...ok, connected: W.toUpperCase().replace('0X', '0x') }))
    check('wait: any one of those missing and nothing is asked', !packWaitMayAsk({ ...ok, funded: false }) && !packWaitMayAsk({ ...ok, visible: false }) && !packWaitMayAsk({ ...ok, connected: null }) && !packWaitMayAsk({ ...ok, connected: '0x00000000000000000000000000000000000000aa' }) && !packWaitMayAsk({ ...ok, wait: null }))
    check('wait: it asks once: a wait that has asked, or is done, never asks again by itself', !packWaitMayAsk({ ...ok, wait: { ...live, asked: true } }) && !packWaitMayAsk({ ...ok, wait: { ...live, done: true } }))
    const lib = src('lib/crypto-pay/pack-wait.ts').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
    check('wait: the module pays, signs and fetches nothing', !/\bfetch\(|signTypedData|sendTransaction|x402/.test(lib))
    const strip = src('components/pay/PackWaitStrip.tsx')
    const stripCode = strip.replace(/\/\/[^\n]*|\{\/\*[\s\S]*?\*\/\}/g, '')
    check('strip (wait): the ask is recorded BEFORE the prompt opens, so a reload or a second tab cannot repeat it', /if \(!mayAsk\) return\s*markPackWaitAsked\(\)\s*setAuto\(true\)/.test(strip))
    check('strip (wait): the payment is the pay button itself, handed the token; the strip signs and settles nothing', strip.includes('autoStart={auto ? PACK_WAIT_TOKEN : null}') && !/signTypedData|sendTransaction|\/api\/x402/.test(stripCode) && (stripCode.match(/\bfetch\(/g) ?? []).length === 1 && stripCode.includes('fetch(`/api/wallet/balances?address=${wait.address}&chains=${PACK_WAIT_CHAIN.key}`'))
    check('strip (wait): a hidden tab reads nothing, and the price and the count come from lib/crypto-pay', strip.includes('if (!document.hidden) {') && strip.includes('const pack = packProduct()') && !/\$10\b|\b1,000\b/.test(stripCode))
    const pay2 = src('components/PayWithUsdc.tsx')
    check('pay (wait): autoStart is one press of the token\'s button, nothing more, and a paid pack ends the wait', /useEffect\(\(\) => \{\s*if \(autoStart\) setWanted\(autoStart\)\s*\}, \[autoStart\]\)/.test(pay2) && /end = 'done'\s*settlePackWait\(address\)/.test(pay2))
    const fund2 = src('components/pay/FundFromWallet.tsx')
    check('fund (wait): a wait starts only on the press, and only where it can be served', fund2.includes('const thenPay = packWaitServes(token, chainName)') && fund2.includes('if (thenPay) savePackWait({ address, backHref, backLabel })') && (fund2.match(/savePackWait\(/g) ?? []).length === 1)
    const chat = src('components/ChatInterface.tsx')
    check('chat (wait): the strip is drawn in the first-party chat only, and takes nothing from the chat (a stalled reply cannot hold a payment)', chat.includes('{firstParty && <PackWaitStrip />}') && (chat.match(/<PackWaitStrip/g) ?? []).length === 1)
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
void main()
