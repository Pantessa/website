// Pins for Hyperliquid auto trades (squad hyper, lane `auto`): the whole
// safety story of lib/hl-auto.ts, with no server, no chain and no venue.
// Every wallet here is a throwaway key generated in this process; the submit
// function is injected and counted. Nothing is ever sent anywhere.
//
//   npx tsx scripts/hl-auto-pins.ts          the pure pins
//   npx tsx scripts/hl-auto-pins.ts --db     plus the store pins against the
//                                            database in .env.local (TEST):
//                                            the atomic claim, the period
//                                            key's unique constraint, and a
//                                            practice sweep on injected
//                                            market facts. Rows it makes are
//                                            its own and are removed.

import { readFileSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import {
  HL_AUTO_CONSENT_MAX_AGE_MS,
  HL_AUTO_DAILY_CAP_USD,
  HL_AUTO_MAX_DAYS,
  HL_AUTO_MAX_LEVERAGE,
  HL_AUTO_MAX_BUILDER_FEE_TENTH_BPS,
  HL_AUTO_MAX_RULES,
  HL_AUTO_MAX_SAME_REJECTIONS,
  HL_AUTO_MAX_TIMES,
  HL_AUTO_MAX_USD,
  HL_AUTO_MAX_WEEKLY_TIMES,
  HL_AUTO_MIN_DAY_VOLUME_USD,
  HL_AUTO_MIN_USD,
  HL_AUTO_ORACLE_MAX_DIVERGENCE_PCT,
  evaluateHlAutoRule,
  fireHlAutoRule,
  hlAutoAsk,
  hlAutoConsentText,
  hlAutoDefaultExpiry,
  hlAutoExamples,
  hlAutoLifetimeUsd,
  hlAutoPeriodKey,
  hlAutoStateWord,
  hlAutoSummaryLines,
  hlAutoTermsProblem,
  hlAutoWindowProblem,
  isAscii,
  isHlAutoAsk,
  isoWeekKey,
  parseHlAutoAsk,
  planHlAutoFire,
  utcDayKey,
  verifyHlAutoConsent,
  type HlAutoAccount,
  type HlAutoFireFacts,
  type HlAutoMarket,
  type HlAutoRecord,
  type HlAutoSubmitInput,
  type HlAutoTerms,
} from '../lib/hl-auto'
import { canonicalizeHlAction } from '../lib/hyperliquid-exec'

let failed = 0
let passed = 0
const check = (name: string, ok: boolean, extra?: string) => {
  if (ok) passed++
  else {
    failed++
    console.log(`  FAIL  ${name}${extra ? `  (${extra})` : ''}`)
  }
}

const NOW = Date.UTC(2026, 11, 14, 18, 0, 0) // Monday 14 Dec 2026, 18:00 UTC
const DAY = 86_400_000

const price: HlAutoTerms = { kind: 'price', coin: 'ETH', side: 'long', usd: 50, leverage: null, direction: 'falls', triggerPx: 1300, period: null, times: 1, stopPct: null }
const sched: HlAutoTerms = { kind: 'schedule', coin: 'HYPE', side: 'long', usd: 20, leverage: null, direction: null, triggerPx: null, period: 'day', times: 7, stopPct: null }

const ethMarket = (over: Partial<HlAutoMarket> = {}): HlAutoMarket => ({
  coin: 'ETH',
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  delisted: false,
  markPx: 1299.5,
  midPx: 1299.6,
  oraclePx: 1300.1,
  dayVolumeUsd: 600_000_000,
  ...over,
})
const account = (over: Partial<HlAutoAccount> = {}): HlAutoAccount => ({ collateralUsd: 500, accountLeverage: { type: 'cross', value: 3 }, approvedBuilderFeeTenthBps: null, positionSzi: 0, ...over })

async function signed(terms: HlAutoTerms, over: Partial<HlAutoRecord> = {}): Promise<{ record: HlAutoRecord; key: `0x${string}` }> {
  const key = generatePrivateKey()
  const acct = privateKeyToAccount(key)
  const base = { wallet: acct.address.toLowerCase(), network: 'Mainnet' as const, mode: 'live' as HlAutoRecord['mode'], terms, issuedAt: NOW, expiresAt: hlAutoDefaultExpiry(terms, NOW), nonce: 'a1b2c3d4e5f60718', ...over }
  const signature = await acct.signMessage({ message: hlAutoConsentText(base) })
  return { record: { ...base, signature }, key }
}

const facts = (over: Partial<HlAutoFireFacts> = {}): HlAutoFireFacts => ({
  now: NOW + 60_000,
  network: 'Mainnet',
  claimWon: true,
  killSwitchPaused: false,
  delegation: { status: 'active', expiresAt: NOW + 30 * DAY, network: 'Mainnet' },
  market: ethMarket(),
  account: account(),
  spentTodayUsd: 0,
  firesDone: 0,
  firedKeys: [],
  builderFee: false,
  ...over,
})

async function main() {
  // ── The grammar ───────────────────────────────────────────────────────────
  check('grammar: the contract sentence (price) parses', JSON.stringify(parseHlAutoAsk('Auto long $50 of ETH on Hyperliquid when it falls to 1300')) === JSON.stringify({ ok: true, terms: price }))
  check('grammar: the contract sentence (schedule) parses', JSON.stringify(parseHlAutoAsk('Auto long $20 of HYPE on Hyperliquid every day, 7 times')) === JSON.stringify({ ok: true, terms: sched }))
  const full: HlAutoTerms = { kind: 'price', coin: 'BTC', side: 'short', usd: 100, leverage: 3, direction: 'rises', triggerPx: 52000, period: null, times: 1, stopPct: 10 }
  check('grammar: composer writes the full sentence', hlAutoAsk(full) === 'Auto 3x short $100 of BTC on Hyperliquid when it rises to 52000 with a 10% stop', hlAutoAsk(full))
  const variants: HlAutoTerms[] = [
    price,
    sched,
    full,
    { ...sched, period: 'week', times: 4, leverage: 2, stopPct: 5 },
    { ...price, coin: 'kPEPE', usd: 12.5, triggerPx: 0.0000123 },
    { ...price, side: 'short', direction: 'rises', triggerPx: 1600.5 },
    ...hlAutoExamples(),
  ]
  for (const t of variants) {
    const s = hlAutoAsk(t)
    const back = parseHlAutoAsk(s)
    check(`grammar: round trip "${s}"`, !!back && back.ok && JSON.stringify(back.terms) === JSON.stringify(t), JSON.stringify(back))
    check(`grammar: sentence is ASCII "${s}"`, isAscii(s))
    check(`grammar: starts with Auto and names Hyperliquid "${s}"`, /^Auto /.test(s) && / on Hyperliquid /.test(s))
  }
  check('grammar: lowercase, "hl", a dollar sign on the price and a full stop', parseHlAutoAsk('auto 2x short $1,000 of btc on hl when it rises to $52,000.')?.ok === true)
  check('grammar: thousands separators read as one number', (parseHlAutoAsk('auto 2x short $1,000 of btc on hl when it rises to $52,000') as { terms: HlAutoTerms }).terms.triggerPx === 52000)
  for (const not of ['long $50 of ETH on Hyperliquid', 'automatically rebalance my wallet', 'buy $10 of AAPL every week', 'auto sell my ETH at 2000', 'what is an auto trade?', 'Autos are fun on hyperliquid']) {
    check(`grammar: not ours "${not}"`, parseHlAutoAsk(not) === null && !isHlAutoAsk(not))
  }
  for (const ours of [
    'Auto long ETH on Hyperliquid',
    'auto long $50 of ETH when it falls to 1300', // no venue: ours by the side word, refused by name
    'Auto buy $20 of HYPE on Hyperliquid every day, 7 times',
    'Auto long $50 of ETH on Hyperliquid when it falls to 1300 and then close it',
    'Auto long $50 of ETH on Hyperliquid every month, 3 times',
    'Auto close my ETH on Hyperliquid when it falls to 1300',
    'Auto long $50 of ETH on Hyperliquid when it falls to 1300 with a trailing stop',
    'Auto long $50 of ETH on Hyperliquid',
  ]) {
    const p = parseHlAutoAsk(ours)
    check(`grammar: ours and refused by name "${ours}"`, !!p && p.ok === false && p.problem.length > 20, JSON.stringify(p))
  }
  check('grammar: a builder-dex market is refused by name', /main Hyperliquid book only/.test((parseHlAutoAsk('Auto long $50 of xyz:TSLA on Hyperliquid when it falls to 300') as { problem: string }).problem))
  check('grammar: every refusal is ASCII', ['Auto long ETH on Hyperliquid', 'Auto 9x long $50 of ETH on Hyperliquid when it falls to 1300'].every((s) => isAscii((parseHlAutoAsk(s) as { problem: string }).problem)))

  // ── Every hard limit refuses one step past its edge ──────────────────────
  check('limit: the constants are the contract', HL_AUTO_MIN_USD === 10 && HL_AUTO_MAX_USD === 1000 && HL_AUTO_MAX_LEVERAGE === 5 && HL_AUTO_MAX_DAYS === 30 && HL_AUTO_MAX_TIMES === 30 && HL_AUTO_MAX_RULES === 10 && HL_AUTO_DAILY_CAP_USD === 2500 && HL_AUTO_MIN_DAY_VOLUME_USD === 1_000_000 && HL_AUTO_ORACLE_MAX_DIVERGENCE_PCT === 2)
  check('limit: $10 passes', hlAutoTermsProblem({ ...price, usd: 10 }) === null)
  check('limit: $9.99 refuses', /at least \$10/.test(hlAutoTermsProblem({ ...price, usd: 9.99 }) ?? ''))
  check('limit: $1000 passes', hlAutoTermsProblem({ ...price, usd: 1000 }) === null)
  check('limit: $1000.01 refuses', /at most \$1000/.test(hlAutoTermsProblem({ ...price, usd: 1000.01 }) ?? ''))
  check('limit: 5x passes', hlAutoTermsProblem({ ...price, leverage: 5 }) === null)
  check('limit: 6x refuses', /at most 5x/.test(hlAutoTermsProblem({ ...price, leverage: 6 }) ?? ''))
  check('limit: 2.5x refuses (whole numbers only)', /whole-number/.test(hlAutoTermsProblem({ ...price, leverage: 2.5 }) ?? ''))
  check('limit: 4x on a 3x coin refuses', /at most 3x/.test(hlAutoTermsProblem({ ...price, leverage: 4 }, { maxLeverage: 3 }) ?? ''))
  check('limit: 3x on a 3x coin passes', hlAutoTermsProblem({ ...price, leverage: 3 }, { maxLeverage: 3 }) === null)
  check('limit: 30 daily fires pass', hlAutoTermsProblem({ ...sched, times: 30 }) === null)
  check('limit: 31 daily fires refuse', /at most 30 times/.test(hlAutoTermsProblem({ ...sched, times: 31 }) ?? ''))
  check('limit: 4 weekly fires pass', hlAutoTermsProblem({ ...sched, period: 'week', times: HL_AUTO_MAX_WEEKLY_TIMES }) === null)
  check('limit: 5 weekly fires refuse (would outlive 30 days)', /weekly schedule runs at most 4/.test(hlAutoTermsProblem({ ...sched, period: 'week', times: 5 }) ?? ''))
  check('limit: 0 fires refuse', hlAutoTermsProblem({ ...sched, times: 0 }) !== null)
  check('limit: a price rule that fires twice refuses', hlAutoTermsProblem({ ...price, times: 2 }) !== null)
  check('limit: a 51% stop refuses, 50% passes', hlAutoTermsProblem({ ...price, stopPct: 51 }) !== null && hlAutoTermsProblem({ ...price, stopPct: 50 }) === null)
  check('limit: a zero or negative trigger refuses', hlAutoTermsProblem({ ...price, triggerPx: 0 }) !== null && hlAutoTermsProblem({ ...price, triggerPx: -5 }) !== null)
  check('limit: a $10 ask that rounds under the venue minimum is refused with the real floor', /about \$\d+/.test(hlAutoTermsProblem({ ...price, usd: 10 }, { maxLeverage: 25, px: 1440, szDecimals: 4 }) ?? ''))
  check('limit: lifetime is usd x times', hlAutoLifetimeUsd(sched) === 140 && hlAutoLifetimeUsd(price) === 50)
  check('limit: default expiry is 30 days for a price rule', hlAutoDefaultExpiry(price, NOW) === NOW + 30 * DAY)
  check('limit: default expiry of a schedule is a day past its last period, capped at 30', hlAutoDefaultExpiry(sched, NOW) === NOW + 8 * DAY && hlAutoDefaultExpiry({ ...sched, times: 30 }, NOW) === NOW + 30 * DAY && hlAutoDefaultExpiry({ ...sched, period: 'week', times: 4 }, NOW) === NOW + 29 * DAY)
  const win = { issuedAt: NOW, expiresAt: NOW + 30 * DAY, nonce: 'a1b2c3d4e5f60718' }
  check('window: 30 days passes', hlAutoWindowProblem(win, NOW, { fresh: true }) === null)
  check('window: 30 days and 1 ms refuses', /at most 30 days/.test(hlAutoWindowProblem({ ...win, expiresAt: NOW + 30 * DAY + 1 }, NOW, { fresh: true }) ?? ''))
  check('window: issuedAt from the future refuses', /future/.test(hlAutoWindowProblem({ ...win, issuedAt: NOW + 3 * 60_000, expiresAt: NOW + 10 * DAY }, NOW, { fresh: true }) ?? ''))
  check('window: issuedAt too old refuses', /too old/.test(hlAutoWindowProblem(win, NOW + HL_AUTO_CONSENT_MAX_AGE_MS + 1, { fresh: true }) ?? ''))
  check('window: an old issuedAt is fine once armed (fresh: false)', hlAutoWindowProblem(win, NOW + 20 * DAY, { fresh: false }) === null)
  check('window: a short or non-hex nonce refuses', hlAutoWindowProblem({ ...win, nonce: 'abc' }, NOW, { fresh: true }) !== null && hlAutoWindowProblem({ ...win, nonce: 'zzzzzzzzzzzzzzzz' }, NOW, { fresh: true }) !== null)

  // ── The consent text ─────────────────────────────────────────────────────
  const { record } = await signed(full)
  const text = hlAutoConsentText(record)
  check('consent: pure ASCII', isAscii(text))
  check('consent: no em dash, curly quote, ellipsis or middle dot', !/[—–‘’“”…·]/.test(text))
  check('consent: carries the sentence', text.includes(`Rule: ${hlAutoAsk(full)}`))
  check('consent: says the agent can never withdraw', text.includes('The agent can never withdraw.'))
  check('consent: names the per-trade size, the count and the lifetime total', text.includes('Size: $100 per trade at most, counted at 1% above the mark (the limit price of a buy). 1 trade in all, $100 at most over the life of this rule.'))
  check('consent: names the leverage', text.includes('Leverage: 3x on BTC'))
  check('consent: names the daily limit', text.includes('at most $2500 in one UTC day'))
  check('consent: names the oracle fence, the volume floor, the margin, the kill switch and the agent', /differ by more than 2%/.test(text) && /less than \$1000000 today/.test(text) && /collateral does not cover the margin/.test(text) && /kill switch is on/.test(text) && /agent is no longer approved/.test(text))
  check('consent: names the order shape', /immediate-or-cancel, priced from the BTC mark, with a limit at most 1% away from it/.test(text) && /Main book only/.test(text))
  check('consent: names the expiry, the wallet, the network, issuedAt and the nonce', text.includes(`Expires: ${new Date(record.expiresAt).toISOString()}`) && text.includes(`Wallet: ${record.wallet}`) && text.includes('Network: Mainnet') && text.includes(`Issued: ${new Date(NOW).toISOString()}`) && text.includes('Nonce: a1b2c3d4e5f60718'))
  check('consent: a rule with no leverage says what it does to a higher account setting', hlAutoConsentText({ ...record, terms: price }).includes("Leverage: your account's setting on ETH. If that is above 5x, the rule lowers it to 5x on ETH before the order. Never higher than 5x. Your margin mode (cross or isolated) is never changed."))
  check('consent: the stop is named', text.includes('arms a 10% stop'))
  // Round 2 (security review): the text says exactly what the code does.
  const plainText = hlAutoConsentText({ ...record, terms: price })
  check('consent (M1): a named leverage says the margin mode is never changed', text.includes('Leverage: 3x on BTC, set before the order when your setting differs. Never higher. Your margin mode (cross or isolated) is never changed.'))
  check('consent (M2): the will-not-trade list names the opposite side, the margin mode and an unread position', /you hold a long on BTC/.test(text) && /you hold a short on ETH/.test(plainText) && /would have to change your margin mode on BTC/.test(text) && /your BTC position or leverage setting could not be read/.test(text))
  check('consent (M2): a rule with a stop says it trades only into a flat coin with no Guardian policy, and what happens if the stop fails', /^Stop: a rule with a stop trades only while you hold no BTC position and have no Guardian stop or target on BTC, so it never changes a stop of your own\. If the stop cannot be armed after a fill, the rule pauses and Pantessa tells you the position has no stop\.$/m.test(text))
  check('consent (M2): a rule with no stop carries no Stop line', !/^Stop:/m.test(plainText))
  check('consent (M5): the will-not-trade list names the mark and mid fence', /the mark and the book's mid price differ by more than 1%/.test(text))
  check('consent (L9): the fee line names the cap and promises nothing', text.includes("Fee: Hyperliquid charges its own trading fee. If this wallet has approved Pantessa's builder fee on Hyperliquid, an order may also carry it: at most 0.1% of the order. If not, the order carries no Pantessa fee.") && HL_AUTO_MAX_BUILDER_FEE_TENTH_BPS === 100)
  check('consent (H2, M7, L6): it says how to stop everything and when it stops itself', /pause every auto trade on this wallet at once/.test(text) && /you turn trading off for this wallet \(it stays paused until you resume it\)/.test(text) && /rejects the same order 3 times in a row/.test(text) && HL_AUTO_MAX_SAME_REJECTIONS === 3)
  check('consent: the last line no longer says "place these orders ... and nothing else"', text.includes('do what this text says for you, and nothing else.') && !text.includes('place these orders for you'))
  check('consent: the text has no env value in it (the browser and the server must write the same words)', !/process\.env/.test(readFileSync(new URL('../lib/hl-auto.ts', import.meta.url), 'utf8')))
  const changes: [string, Partial<HlAutoRecord> | { terms: Partial<HlAutoTerms> }][] = [
    ['coin', { terms: { coin: 'ETH' } }],
    ['side', { terms: { side: 'long' } }],
    ['usd', { terms: { usd: 101 } }],
    ['leverage', { terms: { leverage: 4 } }],
    ['leverage removed', { terms: { leverage: null } }],
    ['direction', { terms: { direction: 'falls' } }],
    ['trigger', { terms: { triggerPx: 52001 } }],
    ['stop', { terms: { stopPct: 11 } }],
    ['stop removed', { terms: { stopPct: null } }],
    ['expiresAt', { expiresAt: record.expiresAt - 1000 }],
    ['issuedAt', { issuedAt: record.issuedAt + 1000 }],
    ['nonce', { nonce: 'a1b2c3d4e5f60719' }],
    ['network', { network: 'Testnet' }],
    ['mode', { mode: 'practice' }],
    ['wallet', { wallet: '0x00000000000000000000000000000000000000aa' }],
  ]
  for (const [name, over] of changes) {
    const changed = 'terms' in over && over.terms ? { ...record, terms: { ...record.terms, ...over.terms } } : { ...record, ...(over as Partial<HlAutoRecord>) }
    check(`consent: the text changes when ${name} changes`, hlAutoConsentText(changed as HlAutoRecord) !== text)
    const v = await verifyHlAutoConsent(changed as HlAutoRecord)
    check(`consent: a row tampered in ${name} fails signature recovery`, v.ok === false, v.note)
  }
  const schedRec = (await signed(sched)).record
  for (const [name, t] of [['times', { times: 8 }], ['period', { period: 'week' as const, times: 4 }]] as const) {
    check(`consent: a schedule tampered in ${name} fails signature recovery`, (await verifyHlAutoConsent({ ...schedRec, terms: { ...schedRec.terms, ...t } })).ok === false)
  }
  check('consent: the untouched row recovers to its wallet', (await verifyHlAutoConsent(record)).ok === true)
  check('consent: no signature is a no', (await verifyHlAutoConsent({ ...record, signature: null })).ok === false)
  check('consent: a malformed signature is a no', (await verifyHlAutoConsent({ ...record, signature: '0x1234' })).ok === false)
  const other = await signed(full)
  check("consent: another wallet's signature over the same terms is a no", (await verifyHlAutoConsent({ ...record, signature: other.record.signature })).ok === false)
  const lines = hlAutoSummaryLines(sched, NOW + 8 * DAY)
  check('summary: says the most it can ever open', lines.most === 'The most it can ever open is $140: $20 a time, 7 times.' && isAscii(Object.values(lines).join('\n')), lines.most)
  check('summary: says what happens to leverage', /lowered to 5x first if it is higher/.test(lines.leverage) && /sets 3x on BTC before the order/.test(hlAutoSummaryLines(full, NOW).leverage))
  check('summary: says when it stops and that the agent cannot withdraw', lines.until.includes('2026-12-22') && /can never withdraw/.test(lines.stop))

  // ── The period key ───────────────────────────────────────────────────────
  check('period: UTC day', utcDayKey(Date.UTC(2026, 11, 14, 23, 59, 59)) === '2026-12-14' && utcDayKey(Date.UTC(2026, 11, 15, 0, 0, 0)) === '2026-12-15')
  check('period: ISO week of Mon 14 Dec 2026 is W51', isoWeekKey(NOW) === '2026-W51', isoWeekKey(NOW))
  check('period: Sunday belongs to the week that began Monday', isoWeekKey(Date.UTC(2026, 11, 20, 23, 0, 0)) === '2026-W51' && isoWeekKey(Date.UTC(2026, 11, 21, 0, 0, 0)) === '2026-W52')
  check('period: 1 Jan 2027 (a Friday) is still 2026-W53', isoWeekKey(Date.UTC(2027, 0, 1)) === '2026-W53', isoWeekKey(Date.UTC(2027, 0, 1)))
  check('period: 4 Jan 2027 is 2027-W01', isoWeekKey(Date.UTC(2027, 0, 4)) === '2027-W01')
  check('period: a price rule has the one key', hlAutoPeriodKey(price, NOW) === 'once' && hlAutoPeriodKey(sched, NOW) === '2026-12-14' && hlAutoPeriodKey({ ...sched, period: 'week' }, NOW) === '2026-W51')

  // ── The trigger ──────────────────────────────────────────────────────────
  const ev = (t: HlAutoTerms, markPx: number | null, over: Partial<{ now: number; firesDone: number; firedKeys: string[] }> = {}) =>
    evaluateHlAutoRule({ terms: t, expiresAt: NOW + 30 * DAY }, { now: NOW, markPx, firesDone: 0, firedKeys: [], ...over })
  check('trigger: falls fires at the price', ev(price, 1300).due === true)
  check('trigger: falls fires below the price', ev(price, 1299.9).due === true)
  check('trigger: falls holds one tick above', ev(price, 1300.1).due === false)
  const rises = { ...price, direction: 'rises' as const, triggerPx: 1600 }
  check('trigger: rises fires at and above, holds below', ev(rises, 1600).due && ev(rises, 1700).due && !ev(rises, 1599.9).due)
  check('trigger: an unread mark never fires a price rule', !ev(price, null).due && !ev(price, NaN).due && !ev(price, 0).due)
  check('trigger: a fired price rule never fires again', !ev(price, 1200, { firedKeys: ['once'] }).due && !ev(price, 1200, { firesDone: 1 }).due)
  check('trigger: an expired rule never fires and says so', ev(price, 1200, { now: NOW + 30 * DAY }).due === false && ev(price, 1200, { now: NOW + 30 * DAY }).expired === true)
  check('trigger: a schedule is due once per day', ev(sched, null).due && !ev(sched, null, { firedKeys: ['2026-12-14'] }).due && ev(sched, null, { now: NOW + DAY, firedKeys: ['2026-12-14'], firesDone: 1 }).due)
  check('trigger: a schedule stops at its count', !ev(sched, null, { now: NOW + 7 * DAY, firesDone: 7 }).due)

  // ── The guard ────────────────────────────────────────────────────────────
  const live = await signed(price)
  const okPlan = planHlAutoFire(live.record, await verifyHlAutoConsent(live.record), facts())
  check('guard: a due, signed, funded rule passes', okPlan.ok && okPlan.refusal === null, JSON.stringify(okPlan.refusal))
  const o = okPlan.order!.orders[0]
  check('guard: the order is the order layer\'s IOC open', okPlan.order!.type === 'order' && okPlan.order!.grouping === 'na' && okPlan.order!.orders.length === 1 && o.r === false && o.b === true && o.t.limit.tif === 'Ioc' && o.a === 1)
  check('guard (M5): the limit is 1% above the MARK, not the mid', o.p === '1312.5' && Math.abs(Number(o.p) - 1299.5) / 1299.5 <= 0.0101, o.p)
  check('guard (L2): the size is cut at the limit price, so the fill is at most the rule\'s dollars even at the limit', Number(o.s) * Number(o.p) <= 50 && Number(o.s) * Number(o.p) > 49.8 && Number(o.s) === Math.floor((50 / 1312.5) * 1e4) / 1e4, o.s)
  check('guard: no leverage action when the rule names none', okPlan.leverageAction === null && okPlan.leverage === 3)
  check('guard: the action keeps the venue key order through a jsonb-style round trip', JSON.stringify(canonicalizeHlAction(JSON.parse(JSON.stringify({ grouping: 'na', orders: [{ a: o.a, b: o.b, p: o.p, r: o.r, s: o.s, t: o.t }], type: 'order' })))) === JSON.stringify(okPlan.order))

  const refuses = async (name: string, code: string, over: Partial<HlAutoFireFacts>, rec: HlAutoRecord = live.record) => {
    const p = planHlAutoFire(rec, await verifyHlAutoConsent(rec), facts(over))
    check(`guard: refuses ${name}`, !p.ok && p.refusal?.code === code, `${p.refusal?.code}: ${p.refusal?.note}`)
  }
  await refuses('when the kill switch is on', 'kill-switch', { killSwitchPaused: true })
  await refuses('with no delegation', 'delegation', { delegation: null })
  await refuses('with an expired delegation', 'delegation', { delegation: { status: 'active', expiresAt: NOW, network: 'Mainnet' } })
  await refuses('with a revoked delegation', 'delegation', { delegation: { status: 'revoked', expiresAt: NOW + DAY, network: 'Mainnet' } })
  await refuses("with the other network's delegation", 'delegation', { delegation: { status: 'active', expiresAt: NOW + DAY, network: 'Testnet' } })
  await refuses('a rule signed for the other network', 'network', { network: 'Testnet', delegation: { status: 'active', expiresAt: NOW + DAY, network: 'Testnet' } })
  await refuses('when the claim was lost', 'single-fire', { claimWon: false })
  await refuses('when the market could not be read', 'mark-read', { market: null })
  await refuses('when the mark could not be read', 'mark-read', { market: ethMarket({ markPx: null }) })
  await refuses('when the oracle could not be read', 'mark-read', { market: ethMarket({ oraclePx: null }) })
  await refuses('a delisted market', 'main-book', { market: ethMarket({ delisted: true }) })
  await refuses('a builder-dex asset id', 'main-book', { market: ethMarket({ assetIndex: 110_052 }) })
  await refuses('a market that is not the rule\'s coin', 'main-book', { market: ethMarket({ coin: 'BTC' }) })
  await refuses('a market whose name differs only by case (L3: kPEPE is not KPEPE)', 'main-book', { market: ethMarket({ coin: 'eth' }) })
  const kpepe = await signed({ ...sched, coin: 'kPEPE' })
  const kMarket = (coin: string) => ethMarket({ coin, markPx: 0.01, midPx: 0.01, oraclePx: 0.01, szDecimals: 0 })
  check('guard (L3): a rule signed for kPEPE is refused against a market named KPEPE', planHlAutoFire(kpepe.record, await verifyHlAutoConsent(kpepe.record), facts({ market: kMarket('KPEPE') })).refusal?.code === 'main-book')
  check('guard (L3): the same rule passes against kPEPE itself', planHlAutoFire(kpepe.record, await verifyHlAutoConsent(kpepe.record), facts({ market: kMarket('kPEPE') })).ok)
  // M5, the reviewer's case: trigger 99, mark 98.1, mid 101.9, oracle 100.
  const m5 = await signed({ ...price, triggerPx: 99 })
  const m5Market = (over: Partial<HlAutoMarket> = {}) => ethMarket({ markPx: 98.1, midPx: 101.9, oraclePx: 100, szDecimals: 2, ...over })
  const m5Plan = planHlAutoFire(m5.record, await verifyHlAutoConsent(m5.record), facts({ market: m5Market() }))
  check('guard (M5): mark 98.1 with mid 101.9 is held back by the mark and mid fence, not fired', !m5Plan.ok && m5Plan.refusal?.code === 'mark-mid', `${m5Plan.refusal?.code}: ${m5Plan.refusal?.note}`)
  check('guard (M5): whatever was built in that case is priced from the mark: 99.081, never 102.92', m5Plan.order?.orders[0].p === '99.081', m5Plan.order?.orders[0].p)
  const m5Close = planHlAutoFire(m5.record, await verifyHlAutoConsent(m5.record), facts({ market: m5Market({ midPx: 98.6, oraclePx: 99 }) }))
  check('guard (M5): with the mid inside 1% of the mark the rule fires, limit 99.081 (1% over the mark 98.1)', m5Close.ok && m5Close.order?.orders[0].p === '99.081' && m5Close.report.checks.some((c) => c.id === 'priced-from-mark' && c.ok), JSON.stringify(m5Close.refusal))
  check('mark and mid fence: exactly 1% apart passes, a hair over refuses', planHlAutoFire(m5.record, { ok: true, note: '' }, facts({ market: m5Market({ markPx: 50, midPx: 50.5, oraclePx: 50.2 }) })).ok && planHlAutoFire(m5.record, { ok: true, note: '' }, facts({ market: m5Market({ markPx: 50, midPx: 50.51, oraclePx: 50.2 }) })).refusal?.code === 'mark-mid')
  // L2, the reviewer's case: a $1,000 rule must never be more than $1,000 at its limit.
  const big = await signed({ ...sched, coin: 'ETH', usd: 1000 })
  const bigPlan = planHlAutoFire(big.record, await verifyHlAutoConsent(big.record), facts({ market: ethMarket() }))
  const bo = bigPlan.order?.orders[0]
  check('guard (L2): a $1,000 long is at most $1,000 at its own limit price', bigPlan.ok && !!bo && Number(bo.s) * Number(bo.p) <= 1000 && Number(bo.s) * Number(bo.p) > 999, bo ? `${bo.s} at ${bo.p}` : JSON.stringify(bigPlan.refusal))
  const bigShort = await signed({ ...sched, coin: 'ETH', usd: 1000, side: 'short' })
  const bsPlan = planHlAutoFire(bigShort.record, await verifyHlAutoConsent(bigShort.record), facts({ market: ethMarket() }))
  const bso = bsPlan.order?.orders[0]
  check('guard (L2): a $1,000 short is the same size as the long, limit 1% under the mark', bsPlan.ok && !!bso && bso.s === bo?.s && bso.b === false && Number(bso.p) < 1299.5 && Number(bso.s) * 1299.5 * 1.01 <= 1000.01, bso ? `${bso.s} at ${bso.p}` : '')
  // M2: what the account already holds.
  await refuses('(M2) a long when the account holds a short on that coin', 'no-opposite', { account: account({ positionSzi: -2.5 }) })
  await refuses('(M2) when the position could not be read', 'position-read', { account: account({ positionSzi: null }) })
  check('guard (M2): a long on top of a long of the same coin is allowed when the rule carries no stop', planHlAutoFire(live.record, { ok: true, note: '' }, facts({ account: account({ positionSzi: 10 }) })).ok)
  const shortRule = await signed({ ...price, side: 'short', direction: 'rises', triggerPx: 1290 })
  check('guard (M2): a short is refused when the account holds a long, and not fatal', planHlAutoFire(shortRule.record, await verifyHlAutoConsent(shortRule.record), facts({ account: account({ positionSzi: 0.4 }) })).refusal?.code === 'no-opposite')
  const stopRule = await signed({ ...price, stopPct: 10 })
  const stopPlan = async (over: Partial<HlAutoFireFacts>) => planHlAutoFire(stopRule.record, await verifyHlAutoConsent(stopRule.record), facts({ guardianPolicyOnCoin: false, ...over }))
  check('guard (M2): a rule with a stop fires into a flat coin with no Guardian policy', (await stopPlan({})).ok)
  check('guard (M2): a rule with a stop is refused on top of ANY position on that coin, same side included', (await stopPlan({ account: account({ positionSzi: 10 }) })).refusal?.code === 'stop-clear')
  check('guard (M2): a rule with a stop is refused when a Guardian policy already exists on that coin', (await stopPlan({ guardianPolicyOnCoin: true })).refusal?.code === 'stop-clear')
  check('guard (M2): a rule with a stop is refused when the Guardian policies could not be read', (await stopPlan({ guardianPolicyOnCoin: null })).refusal?.code === 'stop-clear' && (await stopPlan({ guardianPolicyOnCoin: undefined })).refusal?.code === 'stop-clear')
  check('guard (M2): a rule with no stop does not ask about Guardian policies', planHlAutoFire(live.record, { ok: true, note: '' }, facts({ guardianPolicyOnCoin: true })).ok)
  // The oracle fence: 2% passes, a hair over refuses, on the mark AND on the mid.
  check('oracle fence: mark exactly 2% under the oracle passes', planHlAutoFire(live.record, { ok: true, note: '' }, facts({ market: ethMarket({ markPx: 1274, midPx: 1274, oraclePx: 1300 }) })).refusal?.code !== 'oracle-fence')
  await refuses('a mark 2.01% under the oracle (a wick)', 'oracle-fence', { market: ethMarket({ markPx: 1273.8, midPx: 1299, oraclePx: 1300 }) })
  await refuses('a mid 2.01% over the oracle', 'oracle-fence', { market: ethMarket({ markPx: 1299, midPx: 1326.2, oraclePx: 1300 }) })
  await refuses('a coin that traded $999,999 today', 'volume', { market: ethMarket({ dayVolumeUsd: 999_999 }) })
  check('volume: exactly $1,000,000 passes', planHlAutoFire(live.record, { ok: true, note: '' }, facts({ market: ethMarket({ dayVolumeUsd: 1_000_000 }) })).ok)
  await refuses('a coin whose volume could not be read', 'volume', { market: ethMarket({ dayVolumeUsd: null }) })
  await refuses('when the trigger is no longer true', 'condition-live', { market: ethMarket({ markPx: 1300.5, midPx: 1300.6, oraclePx: 1300.4 }) })
  await refuses('when the account could not be read', 'account-read', { account: null })
  const high = planHlAutoFire(live.record, await verifyHlAutoConsent(live.record), facts({ account: account({ accountLeverage: { type: 'cross', value: 20 } }) }))
  check('leverage: an account at 20x with a rule that names none is LOWERED to 5x first, never traded at 20x', high.ok && high.leverage === 5 && high.leverageAction?.type === 'updateLeverage' && high.leverageAction.leverage === 5 && high.leverageAction.isCross === true && high.leverageAction.asset === 1)
  const highThin = planHlAutoFire(live.record, { ok: true, note: '' }, facts({ account: account({ accountLeverage: { type: 'cross', value: 20 }, collateralUsd: 9.99 }) }))
  check('leverage: the margin is then judged at 5x, not at 20x', !highThin.ok && highThin.refusal?.code === 'margin')
  const lowCoin = planHlAutoFire(live.record, { ok: true, note: '' }, facts({ market: ethMarket({ maxLeverage: 3 }), account: account({ accountLeverage: { type: 'cross', value: 3 } }) }))
  check('leverage: an account already inside the limit is left alone', lowCoin.ok && lowCoin.leverageAction === null && lowCoin.leverage === 3)
  await refuses('an isolated account above the limit (the rule never changes a margin mode)', 'leverage', { account: account({ accountLeverage: { type: 'isolated', value: 20 } }) })
  await refuses('an unread leverage setting when the rule names none', 'leverage', { account: account({ accountLeverage: null }) })
  check('leverage: an account at exactly 5x passes', planHlAutoFire(live.record, { ok: true, note: '' }, facts({ account: account({ accountLeverage: { type: 'cross', value: 5 } }) })).ok)
  await refuses('$2,451 already fired today plus this $50', 'daily-cap', { spentTodayUsd: 2451 })
  check('daily cap: $2,450 already fired plus this $50 is exactly the limit and passes', planHlAutoFire(live.record, { ok: true, note: '' }, facts({ spentTodayUsd: 2450 })).ok)
  await refuses('collateral one cent under the margin', 'margin', { account: account({ collateralUsd: 16.66 }) })
  check('margin: collateral that covers usd / leverage passes', planHlAutoFire(live.record, { ok: true, note: '' }, facts({ account: account({ collateralUsd: 16.67 }) })).ok)
  await refuses('zero collateral', 'margin', { account: account({ collateralUsd: 0 }) })
  await refuses('a fired price rule', 'fires-left', { firesDone: 1 })
  await refuses('an expired rule', 'unexpired', { now: NOW + 30 * DAY })
  // A row edited past a limit: the signature fails first, and the limit fails on its own too.
  const edited = { ...live.record, terms: { ...live.record.terms, usd: 5000 } }
  const editedPlan = planHlAutoFire(edited, await verifyHlAutoConsent(edited), facts())
  check('guard: a row edited to $5,000 fails the signature AND the limit', !editedPlan.ok && editedPlan.report.checks.some((c) => c.id === 'consent' && !c.ok) && editedPlan.report.checks.some((c) => c.id === 'terms' && !c.ok))
  const overCap = planHlAutoFire(edited, { ok: true, note: 'pretend' }, facts({ account: account({ collateralUsd: 100_000 }) }))
  check('guard: even with a (pretend) valid signature, $5,000 is refused by the limit', !overCap.ok && overCap.refusal?.code === 'terms')
  const stretched = { ...live.record, expiresAt: NOW + 31 * DAY }
  check('guard: a row whose expiry was stretched past 30 days is refused', planHlAutoFire(stretched, { ok: true, note: 'pretend' }, facts()).refusal?.code === 'window')
  // Leverage named by the rule.
  const lev = await signed({ ...price, leverage: 2 })
  const levPlan = planHlAutoFire(lev.record, await verifyHlAutoConsent(lev.record), facts())
  check('guard: a 2x rule on an account at 3x sets 2x first', levPlan.ok && levPlan.leverageAction?.type === 'updateLeverage' && levPlan.leverageAction.leverage === 2 && levPlan.leverageAction.asset === 1 && levPlan.leverageAction.isCross === true && levPlan.leverage === 2)
  const levSame = planHlAutoFire(lev.record, await verifyHlAutoConsent(lev.record), facts({ account: account({ accountLeverage: { type: 'cross', value: 2 } }) }))
  check('guard: a 2x rule on an account already at 2x sends no leverage action', levSame.ok && levSame.leverageAction === null)
  // M1: a named leverage never switches cross and isolated.
  const isoPlan = planHlAutoFire(lev.record, await verifyHlAutoConsent(lev.record), facts({ account: account({ accountLeverage: { type: 'isolated', value: 3 } }) }))
  check('guard (M1): a 2x rule on an account that is ISOLATED on that coin is refused, and no leverage update is built', !isoPlan.ok && isoPlan.refusal?.code === 'leverage' && isoPlan.leverageAction === null && /does not change your margin mode/.test(isoPlan.refusal.note), JSON.stringify(isoPlan.refusal))
  const isoSame = planHlAutoFire(lev.record, await verifyHlAutoConsent(lev.record), facts({ account: account({ accountLeverage: { type: 'isolated', value: 2 } }) }))
  check('guard (M1): even at the same multiple, isolated on a cross market is refused (the fire would trade in a mode it cannot promise)', !isoSame.ok && isoSame.refusal?.code === 'leverage' && isoSame.leverageAction === null)
  const unreadLev = planHlAutoFire(lev.record, await verifyHlAutoConsent(lev.record), facts({ account: account({ accountLeverage: null }) }))
  check('guard (M1): a named leverage with an unread account setting is refused, never sent blind', !unreadLev.ok && unreadLev.refusal?.code === 'leverage' && unreadLev.leverageAction === null)
  const isoMarket = planHlAutoFire(lev.record, await verifyHlAutoConsent(lev.record), facts({ market: ethMarket({ onlyIsolated: true }), account: account({ accountLeverage: { type: 'isolated', value: 3 } }) }))
  check('guard (M1): on an isolated-only market an isolated account keeps isolated (isCross false)', isoMarket.ok && isoMarket.leverageAction?.isCross === false && isoMarket.report.checks.some((c) => c.id === 'mode-kept' && c.ok), JSON.stringify(isoMarket.refusal))
  check('guard (M1): the refusal is not one of the codes that stop a rule for good', !['consent', 'terms', 'window', 'mode', 'network'].includes(isoPlan.refusal?.code ?? ''))
  check('guard (M1): every leverage update that passes keeps the account\'s own mode', [levPlan, high].every((p) => p.leverageAction?.isCross === true && p.report.checks.some((c) => c.id === 'mode-kept' && c.ok)))
  const lev4 = await signed({ ...price, leverage: 4 })
  check('guard: a 4x rule on a coin whose max fell to 3x refuses', planHlAutoFire(lev4.record, await verifyHlAutoConsent(lev4.record), facts({ market: ethMarket({ maxLeverage: 3 }) })).refusal?.code === 'terms')
  // Small asks.
  const tiny = await signed({ ...price, usd: 10 })
  check('guard: a $10 fire that rounds under the venue minimum is refused, not sent', planHlAutoFire(tiny.record, await verifyHlAutoConsent(tiny.record), facts()).refusal?.code === 'order:min-notional')

  // ── Practice mode never reaches the submit function ──────────────────────
  const calls: HlAutoSubmitInput[] = []
  const submit = async (input: HlAutoSubmitInput) => {
    calls.push(input)
    return { status: 'filled' as const, totalSz: input.order.orders[0].s, avgPx: '1299.7', oid: 1, raw: { pinned: true } }
  }
  const practice = await fireHlAutoRule(live.record, facts(), false, submit)
  check('practice: a due rule records what it would have sent', practice.kind === 'practice' && practice.mode === 'practice' && !!practice.plan.order && practice.valueUsd > 49)
  check('practice: the submit function was never called', calls.length === 0)
  const practiceLev = await fireHlAutoRule(lev.record, facts(), false, submit)
  check('practice: a leverage rule never reaches submit either', practiceLev.kind === 'practice' && calls.length === 0)
  const refusedLive = await fireHlAutoRule(live.record, facts({ killSwitchPaused: true }), true, submit)
  // The mode is signed: a practice rule stays practice when the server goes live.
  const practiceSigned = await signed(price, { mode: 'practice' })
  const stays = await fireHlAutoRule(practiceSigned.record, facts(), true, submit)
  check('practice: a rule signed as practice never reaches submit, even with the server live', stays.kind === 'practice' && calls.length === 0)
  check('practice: the consent text says so', hlAutoConsentText(practiceSigned.record).includes('Mode: practice. Pantessa records what this rule would have done and sends nothing to Hyperliquid.') && hlAutoConsentText(live.record).includes('Mode: live. These are real orders'))
  const flipped = { ...practiceSigned.record, mode: 'live' as const }
  const flippedOut = await fireHlAutoRule(flipped, facts(), true, submit)
  check('practice: a practice row edited to live fails its signature and never reaches submit', flippedOut.kind === 'refused' && flippedOut.plan.refusal?.code === 'consent' && calls.length === 0)
  const noMode = await fireHlAutoRule({ ...live.record, mode: 'LIVE' as unknown as 'live' }, facts(), true, submit)
  check('practice: an unknown mode never reaches submit', noMode.kind === 'refused' && calls.length === 0)
  check('live: a refused fire never reaches submit', refusedLive.kind === 'refused' && calls.length === 0)
  const tamperedLive = await fireHlAutoRule(edited, facts({ account: account({ collateralUsd: 100_000 }) }), true, submit)
  check('live: a tampered row never reaches submit', tamperedLive.kind === 'refused' && calls.length === 0)
  const unsignedLive = await fireHlAutoRule({ ...live.record, signature: null }, facts(), true, submit)
  check('live: an unsigned row never reaches submit', unsignedLive.kind === 'refused' && unsignedLive.plan.refusal?.code === 'consent' && calls.length === 0)
  const fired = await fireHlAutoRule(live.record, facts(), true, submit)
  check('live (injected submit): one call, with exactly the guarded order', fired.kind === 'filled' && calls.length === 1 && JSON.stringify(calls[0].order) === JSON.stringify(fired.plan.order) && calls[0].wallet === live.record.wallet && calls[0].leverageAction === null)
  const unfilled = await fireHlAutoRule(live.record, facts(), true, async () => ({ status: 'unfilled', error: 'IOC unfilled', raw: null }))
  check('live (injected submit): an unfilled IOC is reported as unfilled', unfilled.kind === 'unfilled')

  // ── The panel's state word ───────────────────────────────────────────────
  const row = { status: 'armed', expiresAt: NOW + DAY, firesDone: 0, times: 1, lastCode: null as string | null }
  check('state: watching', hlAutoStateWord(row, NOW).word === 'Watching')
  check('state: held back names a refusal', hlAutoStateWord({ ...row, lastCode: 'margin' }, NOW).word === 'Held back')
  check('state: paused, fired, expired', hlAutoStateWord({ ...row, status: 'paused' }, NOW).word === 'Paused' && hlAutoStateWord({ ...row, status: 'done', firesDone: 1 }, NOW).word === 'Fired' && hlAutoStateWord(row, NOW + 2 * DAY).word === 'Expired')

  // ── Source fences ────────────────────────────────────────────────────────
  const pure = readFileSync(new URL('../lib/hl-auto.ts', import.meta.url), 'utf8')
  check('source: the pure half imports no database, no fetch, no env, no exchange client', !/from '@\/lib\/db'|\bfetch\(|process\.env|ExchangeClient|InfoClient|prisma/.test(pure))
  const store = (() => {
    try {
      return readFileSync(new URL('../lib/hl-auto-store.ts', import.meta.url), 'utf8')
    } catch {
      return ''
    }
  })()
  if (store) {
    check('source: the store has ONE exchange client, inside the live submit function', (store.match(/new ExchangeClient\(/g) ?? []).length === 1)
    check('source: the store decides practice or live by handing hlAutoLive() to the pure fire', /fireHlAutoRule\([^)]*\blive\b/.test(store) && /export function hlAutoLive\(\): boolean \{\s*return process\.env\.HL_AUTO_LIVE === '1'/.test(store))
    // Round 2 source fences.
    check('source (H1): the armed-to-firing flip carries the count this pass read, and the count is written as an increment', /where: \{ id: row\.id, status: 'armed', firesDone: row\.firesDone \}, data: \{ status: 'firing'/.test(store) && /firesDone: \{ increment: 1 \}/.test(store) && !/firesDone: row\.firesDone \+ 1/.test(store) && !/data: \{[^}]*\bfiresDone,/.test(store))
    check('source (H2): the sweep and the arm read the freeze from ANY grant row, never from getActiveGrant', !/getActiveGrant/.test(store) && /killSwitchPaused: frozen/.test(store) && /paused: true \}, select/.test(store) && (store.match(/hlAutoWalletFrozen\(/g) ?? []).length >= 3)
    check('source (L4): delete overwrites the signature', /data: \{ status: 'deleted', signature: DELETED_SIGNATURE/.test(store))
    check('source (L7): a pass has a time budget and a practice rule cut short goes back to watching', /HL_AUTO_SWEEP_BUDGET_MS = 20_000/.test(store) && /clock\(\) - startedAt > HL_AUTO_SWEEP_BUDGET_MS/.test(store) && /if \(row\.mode !== 'live'\) \{/.test(store))
    const guardian = readFileSync(new URL('../lib/hl-guardian-store.ts', import.meta.url), 'utf8')
    check('source (M7): revoking and retiring the agent both pause the wallet\'s auto trades', (guardian.match(/await pauseAutoRulesOf\(/g) ?? []).length === 2 && /pauseHlAutoRulesForAgentOff/.test(guardian))
    const idRoute = readFileSync(new URL('../app/api/hl/auto/[id]/route.ts', import.meta.url), 'utf8')
    const pauseAllRoute = readFileSync(new URL('../app/api/hl/auto/pause-all/route.ts', import.meta.url), 'utf8')
    const armRoute = readFileSync(new URL('../app/api/hl/auto/route.ts', import.meta.url), 'utf8')
    const cronRoute = readFileSync(new URL('../app/api/cron/hl-auto/route.ts', import.meta.url), 'utf8')
    check('source (M4): pause, resume, delete and pause-all carry no per-IP fence; they are fenced by the session wallet', [idRoute, pauseAllRoute].every((r) => !/bumpAndCheckBrokerCall|clientIpFrom/.test(r) && /hlAutoOwnerCallOver\(addr\)/.test(r)))
    check('source (L11): every mutation checks it came from our own page', [idRoute, pauseAllRoute, armRoute].every((r) => /if \(!sameOrigin\(req\.headers\)\) return NextResponse\.json\(CROSS_SITE_REFUSAL, \{ status: 403 \}\)/.test(r)))
    check('source (L10): no route answers a 500 with the raw error text', [idRoute, pauseAllRoute, armRoute, cronRoute].every((r) => !/error: \(e as Error\)\.message/.test(r)))
    const panel = readFileSync(new URL('../components/apps/hl/AutoTrades.tsx', import.meta.url), 'utf8')
    check('source (M3): the panel draws the exact text it signs, and signs the text it drew', /data-hl-auto-signed-text/.test(panel) && /signMessageAsync\(\{ message: signText \}\)/.test(panel) && (panel.match(/hlAutoConsentText\(signRecord\)/g) ?? []).length === 1 && (panel.match(/signMessageAsync\(/g) ?? []).length === 1)
    check('source (M3): live mode has its own plain line and its own button words; a linked form says so', /Real orders with real money/.test(panel) && /Sign to arm, live/.test(panel) && /filled in from a link/.test(panel))
    check('source (L8): badge and button read the mode from the same answer as the signed text', /const signMode = /.test(panel) && !/practice \? 'Sign to arm, in practice mode' : 'Sign to arm'\}/.test(panel))
    check('source: the sweep reads only armed rows of its own network and env', /status: 'armed'/.test(store) && /network: envNetwork/.test(store) && /originEnv: hlAutoEnv\(\)/.test(store))
  }


  check('grammar: a question about auto-deleveraging on Hyperliquid is not claimed', parseHlAutoAsk('Auto-deleveraging on Hyperliquid: how does it work?') === null && parseHlAutoAsk('autopilot on hyperliquid') === null)
  // ── The chat turn (no venue, no database: the reads are injected) ────────
  const { hlAutoChatTurn, hlAutoPanelHref } = await import('../lib/hl-auto-chat')
  const hlServer = [{ slug: 'hyperliquid-free', name: 'Hyperliquid', endpoint: 'https://example.invalid/mcp' }] as never
  const chatDeps: import('../lib/hl-auto-chat').HlAutoChatDeps = {
    check: async (t: HlAutoTerms) => ({ ok: true as const, terms: t, market: { markPx: 1439.1 } }),
    delegationActive: async () => true,
    mode: () => 'practice' as const,
    now: () => NOW,
  }
  const turn = (message: string, over: Partial<{ walletAddress: string | null; walletProven: boolean; activeServers: never }> = {}, deps: Partial<import('../lib/hl-auto-chat').HlAutoChatDeps> = {}) =>
    hlAutoChatTurn({ message, walletAddress: '0x00000000000000000000000000000000000000aa', walletProven: true, activeServers: hlServer, internalRun: true, trace: () => {}, ...over }, { ...chatDeps, ...deps })
  check('chat: a sentence that is not an auto trade falls through', (await turn('long $50 of ETH on Hyperliquid')) === null && (await turn('buy $10 of AAPL every week')) === null)
  const okTurn = await turn('Auto long $50 of ETH on Hyperliquid when it falls to 1300')
  const okReply = String(okTurn?.reply ?? '')
  check('chat: the reply says what the rule does, the most it can open, when it stops, and that the agent cannot withdraw', /at or below 1300/.test(okReply) && /The most it can ever open is \$50/.test(okReply) && /stops for good on 2027-01-13/.test(okReply) && /can never withdraw/.test(okReply))
  check('chat: the reply says practice mode and that nothing is armed until a signature', /Practice mode/.test(okReply) && /Nothing is armed until you sign/.test(okReply))
  check('chat: the reply leads to the one signature in the panel, with the sentence in the fragment', okReply.includes(`(${hlAutoPanelHref('Auto long $50 of ETH on Hyperliquid when it falls to 1300')})`) && hlAutoPanelHref('Auto long $50 of ETH on Hyperliquid when it falls to 1300') === '/chat?tab=mcps&mcps=hyperliquid-free#auto=Auto%20long%20%2450%20of%20ETH%20on%20Hyperliquid%20when%20it%20falls%20to%201300')
  check('chat: the fragment round-trips to the same terms', JSON.stringify(parseHlAutoAsk(decodeURIComponent(hlAutoPanelHref(hlAutoAsk(full)).split('#auto=')[1]))) === JSON.stringify({ ok: true, terms: full }))
  check('chat: no em dash in a reply a visitor reads', !/[\u2014\u2013]/.test(okReply))
  check('chat: a turn carries no signable artifact', !!okTurn && !('orderRequest' in okTurn) && !('txRequest' in okTurn))
  const gated = await turn('Auto long $50 of ETH on Hyperliquid when it falls to 1300', { walletProven: false })
  check('chat: an unproven wallet gets the sign-in door and no link', (gated?.signInGate as { kind?: string; signInLifts?: boolean } | undefined)?.signInLifts === true && /signed in as this wallet/.test(String(gated?.reply)) && !/#auto=/.test(String(gated?.reply)))
  const walletless = await turn('Auto long $50 of ETH on Hyperliquid when it falls to 1300', { walletAddress: null, walletProven: false })
  check('chat: no wallet gets the connect door', walletless?.connectWallet === true && !/#auto=/.test(String(walletless?.reply)))
  const noApp = await turn('Auto long $50 of ETH on Hyperliquid when it falls to 1300', { activeServers: [] as never })
  check('chat: without the Hyperliquid app the turn offers to add it', (noApp?.door as { mcps?: string } | undefined)?.mcps === 'hyperliquid-free')
  const offGrammar = await turn('Auto long ETH on Hyperliquid')
  check('chat: an off-grammar Auto ask is refused by name with chips that parse', Array.isArray((offGrammar?.clarify as { options?: { resume: string }[] } | undefined)?.options) && (offGrammar!.clarify as { options: { resume: string }[] }).options.every((o) => parseHlAutoAsk(o.resume)?.ok === true))
  const overLimit = await turn('Auto long $5000 of ETH on Hyperliquid when it falls to 1300')
  check('chat: an over-limit ask is refused by the limit, never checked or linked', /at most \$1000/.test(String(overLimit?.reply)) && !/#auto=/.test(String(overLimit?.reply)))
  const liveRefusal = await turn('Auto long $50 of ETH on Hyperliquid when it falls to 1300', {}, { check: async () => ({ ok: false as const, status: 400, error: 'ETH is at 1200 now, so this rule would fire at once.' }) })
  check('chat: a live-check refusal is the reply, with no link', /fire at once/.test(String(liveRefusal?.reply)) && !/#auto=/.test(String(liveRefusal?.reply)))
  const venueDown = await turn('Auto long $50 of ETH on Hyperliquid when it falls to 1300', {}, { check: async () => ({ ok: false as const, status: 502, error: 'Hyperliquid did not answer with its prices just now. Nothing was armed. Try again in a minute.' }) })
  const retryChips = (venueDown?.clarify as { options?: { label: string; resume: string }[] } | undefined)?.options ?? []
  check('chat: when the venue does not answer the one chip is the same sentence again', retryChips.length === 1 && retryChips[0].resume === 'Auto long $50 of ETH on Hyperliquid when it falls to 1300' && !/#auto=/.test(String(venueDown?.reply)))
  const firstTime = await turn('Auto long $20 of HYPE on Hyperliquid every day, 7 times', {}, { delegationActive: async () => false })
  check('chat: a wallet with no approved agent is told about the one-time approval', /First time only/.test(String(firstTime?.reply)))

  if (process.argv.includes('--db')) {
    const { runDbPins } = await import('./hl-auto-db-pins')
    await runDbPins(check)
  }

  console.log(`\nhl-auto pins: ${passed} passed, ${failed} failed`)
  if (failed) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
