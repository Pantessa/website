// Pins for the Hyperliquid orders that REST ON THE VENUE (squad hyper,
// 2026-12-14): a limit, a stop order, a target order, and cancel. Each is one
// sentence in the chat and one wallet signature (lib/hl-orders +
// lib/hyperliquid-exec).
//
//   npx tsx scripts/hl-orders-pins.ts            pure pins: no server, no DB, no network
//   npx tsx scripts/hl-orders-pins.ts --live     + READ-ONLY builds against the venue's public
//                                                info API (stops at the guard report)
//   BASE=http://localhost:4842 npx tsx scripts/hl-orders-pins.ts --live
//                                                + the chat turn and the relay's refusals over HTTP
//
// NOTHING here signs with a real key or posts to the venue's /exchange. Keys
// are generated in the test and thrown away. The relay checks send only
// actions the relay must REFUSE before the venue (a wallet made a moment ago
// holds no collateral, no position and no order), and assert that it did.
import { readFileSync } from 'node:fs'
import { recoverMessageAddress, recoverTypedDataAddress } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { CancelRequest, OrderRequest } from '@nktkas/hyperliquid/api/exchange'
import { canonicalize, createL1ActionHash, signL1Action } from '@nktkas/hyperliquid/signing'
import { hlCancelAllAsk, hlCancelOrderAsk, hlLimitAsk, hlStopOrderAsk, hlTargetOrderAsk } from '../lib/hl-asks'
import { parseGuardianArm } from '../lib/hl-guardian'
import { rescueIntent } from '../lib/intent-rescue'
import { hlAutoAsk, parseHlAutoAsk } from '../lib/hl-auto'
import { compileJobAsk } from '../lib/jobs'
import {
  HL_ALL_COINS,
  HL_CONSENT_HEADER,
  HL_CONSENT_HEADER_ASCII,
  buildHlExecTurn,
  buildHlOrderAction,
  canonicalizeHlAction,
  guardHlExecBuild,
  hlActionShape,
  hlActionSummary,
  hlActionTypedData,
  hlCanonicalAsk,
  hlConsentMessage,
  hlExpectedCoinOk,
  hlRestingNearMiss,
  hlVenueMarkOf,
  hlShapeForKind,
  isHlRestingAction,
  parseHlIntent,
  type HlCancelIntent,
  type HlExecGuardContext,
  type HlLimitIntent,
  type HlMarketReads,
  type HlMarketSnapshot,
  type HlOrderIntent,
  type HlTriggerIntent,
  type HlWireAction,
  type HlWireCancelAction,
  type HlWireLimitOrderAction,
  type HlWireOrderAction,
  type HlWireTriggerOrderAction,
} from '../lib/hyperliquid-exec'
import {
  HL_CANCEL_MAX,
  HL_FROZEN_CANCEL_ERROR,
  HL_TRIGGER_MIN_AWAY,
  buildHlCancelAction,
  buildHlLimitAction,
  buildHlTriggerAction,
  guardHlCancelBuild,
  guardHlLimitBuild,
  guardHlTriggerBuild,
  hlCancelScope,
  hlOpenOrderLine,
  hlOpenOrderRows,
  hlVenueUnreadable,
  selectHlCancels,
} from '../lib/hl-orders'
import { HL_BUILDER_FEE_TENTH_BPS, TREASURY_ADDRESS } from '../lib/fees'

type Check = (name: string, ok: boolean, extra?: string) => void
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const ASCII = /^[\x20-\x7e\n]*$/
const failedIds = (r: { checks: { id: string; ok: boolean; level: string }[] }): string[] => r.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.id)
/** What Postgres jsonb does to an object: keys shortest first, then bytewise. */
function jsonb<T>(value: T): T {
  if (Array.isArray(value)) return value.map((x) => jsonb(x)) as unknown as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(value as Record<string, unknown>).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))) out[k] = jsonb((value as Record<string, unknown>)[k])
    return out as T
  }
  return value
}

// ── Fixtures: invented account, the venue's real shapes ─────────────────────
// ETH is row 1 of the main book (szDecimals 4), xyz:TSLA row 1 of the xyz dex
// at mainnet slot 1 (id 110001). Marks are round numbers, not a quote.
const ETH: HlMarketSnapshot = { assetIndex: 1, coin: 'ETH', szDecimals: 4, markPx: 1500, positionSzi: 0, maxLeverage: 25, accountLeverage: null, approvedBuilderFeeTenthBps: null }
const ethCtx = (over: Partial<HlExecGuardContext> = {}): HlExecGuardContext => ({ markPx: 1500, assetIndex: 1, withdrawableUsd: 200, positionSzi: 0, szDecimals: 4, ...over })
const XYZ_DEPLOYER = '0x88806a71d74ad0a510b350545c9ae490912f0888'
const READS: HlMarketReads = {
  main: [
    { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
    { name: 'ETH', szDecimals: 4, maxLeverage: 25 },
    { name: 'HYPE', szDecimals: 2, maxLeverage: 10 },
  ],
  perpDexs: [null, { name: 'xyz', deployer: XYZ_DEPLOYER }],
  dexes: { xyz: { universe: [{ name: 'xyz:XYZ100', szDecimals: 4, maxLeverage: 30 }, { name: 'xyz:TSLA', szDecimals: 3, maxLeverage: 20 }], collateralToken: 0 } },
}
/** frontendOpenOrders rows in the venue's own shape (measured 2026-12-14). */
const RAW_MAIN = [
  { coin: 'ETH', side: 'B', limitPx: '1400.0', sz: '0.0178', oid: 5001, timestamp: 1, triggerCondition: 'N/A', isTrigger: false, triggerPx: '0.0', children: [], isPositionTpsl: false, reduceOnly: false, orderType: 'Limit', origSz: '0.0178', tif: 'Gtc', cloid: null },
  { coin: 'ETH', side: 'A', limitPx: '1170.0', sz: '0.5', oid: 5002, timestamp: 2, triggerCondition: 'Price below 1300', isTrigger: true, triggerPx: '1300.0', children: [], isPositionTpsl: false, reduceOnly: true, orderType: 'Stop Market', origSz: '0.5', tif: null, cloid: null },
  { coin: 'ETH', side: 'A', limitPx: '1440.0', sz: '0.0', oid: 5003, timestamp: 3, triggerCondition: 'Price above 1600', isTrigger: true, triggerPx: '1600.0', children: [], isPositionTpsl: true, reduceOnly: true, orderType: 'Take Profit Market', origSz: '0.0', tif: null, cloid: null },
  { coin: 'BTC', side: 'A', limitPx: '99000.0', sz: '0.001', oid: 5004, timestamp: 4, triggerCondition: 'N/A', isTrigger: false, triggerPx: '0.0', children: [], isPositionTpsl: false, reduceOnly: false, orderType: 'Limit', origSz: '0.001', tif: 'Gtc', cloid: null },
  { coin: '@107', side: 'B', limitPx: '20.0', sz: '1.0', oid: 5005, timestamp: 5, triggerCondition: 'N/A', isTrigger: false, triggerPx: '0.0', children: [], isPositionTpsl: false, reduceOnly: false, orderType: 'Limit', origSz: '1.0', tif: 'Gtc', cloid: null },
]
const RAW_XYZ = [
  { coin: 'xyz:TSLA', side: 'B', limitPx: '250.0', sz: '0.1', oid: 6001, timestamp: 6, triggerCondition: 'N/A', isTrigger: false, triggerPx: '0.0', children: [], isPositionTpsl: false, reduceOnly: false, orderType: 'Limit', origSz: '0.1', tif: 'Gtc', cloid: null },
]
const ROWS = hlOpenOrderRows({ main: RAW_MAIN, dexes: { xyz: RAW_XYZ } }, READS)

export function hlOrdersPins(check: Check): void {
  // ── 1. The sentence contract (lib/hl-asks) ───────────────────────────────
  const limitAsks: [string, HlLimitIntent][] = [
    [hlLimitAsk({ coin: 'ETH', side: 'long', usd: 25, price: 1400 }), { kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1400, notionalUsd: 25 }],
    [hlLimitAsk({ coin: 'BTC', side: 'short', usd: 50, price: 48000, leverage: 3 }), { kind: 'limit', coin: 'BTC', isBuy: false, limitPx: 48000, notionalUsd: 50, leverage: 3 }],
    [hlLimitAsk({ coin: 'HYPE', side: 'short', usd: 12.5, price: 31.207 }), { kind: 'limit', coin: 'HYPE', isBuy: false, limitPx: 31.207, notionalUsd: 12.5 }],
    [hlLimitAsk({ coin: 'kPEPE', side: 'long', usd: 20, price: 0.004321, leverage: 2 }), { kind: 'limit', coin: 'KPEPE', isBuy: true, limitPx: 0.004321, notionalUsd: 20, leverage: 2 }],
    [hlLimitAsk({ coin: 'xyz:TSLA', side: 'long', usd: 25, price: 300 }), { kind: 'limit', coin: 'xyz:TSLA', isBuy: true, limitPx: 300, notionalUsd: 25 }],
  ]
  check(
    'asks (limit): every hlLimitAsk sentence reads back as the same resting limit (side, dollars, price, leverage, the dex it named), and the canonical ask of that intent is the sentence itself',
    limitAsks[0][0] === 'Long $25 of ETH at 1400 on Hyperliquid' && limitAsks[1][0] === '3x short $50 of BTC at 48000 on Hyperliquid' &&
      limitAsks.every(([ask, want]) => same(parseHlIntent(ask), want)) &&
      limitAsks.filter(([, want]) => want.coin !== 'KPEPE').every(([ask, want]) => hlCanonicalAsk(want) === ask),
    JSON.stringify(limitAsks.map(([ask]) => [ask, parseHlIntent(ask)])),
  )
  const triggerAsks: [string, HlTriggerIntent][] = [
    [hlStopOrderAsk({ coin: 'ETH', side: 'long', price: 1300 }), { kind: 'stop', coin: 'ETH', triggerPx: 1300, side: 'long' }],
    [hlTargetOrderAsk({ coin: 'ETH', side: 'long', price: 1600 }), { kind: 'target', coin: 'ETH', triggerPx: 1600, side: 'long' }],
    [hlStopOrderAsk({ coin: 'BTC', side: 'short', price: 101250.5 }), { kind: 'stop', coin: 'BTC', triggerPx: 101250.5, side: 'short' }],
    [hlTargetOrderAsk({ coin: 'xyz:TSLA', side: 'short', price: 250 }), { kind: 'target', coin: 'xyz:TSLA', triggerPx: 250, side: 'short' }],
    [hlStopOrderAsk({ coin: 'kPEPE', side: 'long', price: 0.0031 }), { kind: 'stop', coin: 'KPEPE', triggerPx: 0.0031, side: 'long' }],
  ]
  check(
    'asks (stop, target): every hlStopOrderAsk / hlTargetOrderAsk sentence reads back as that venue-side order (coin, price, the side it named), and NONE of them is a sentence the Guardian claims',
    triggerAsks[0][0] === 'Place a stop order at 1300 on my ETH long on Hyperliquid' && triggerAsks[1][0] === 'Place a target order at 1600 on my ETH long on Hyperliquid' &&
      triggerAsks.every(([ask, want]) => same(parseHlIntent(ask), want) && parseGuardianArm(ask) === null) &&
      triggerAsks.filter(([, want]) => want.coin !== 'KPEPE').every(([ask, want]) => hlCanonicalAsk(want) === ask),
    JSON.stringify(triggerAsks.map(([ask]) => [ask, parseHlIntent(ask)])),
  )
  // The intent net (lib/intent-rescue) reads loose perp asks into canonical
  // sentences. It must never offer a reading that drops a stop, a target, a
  // price or an order type the sentence named.
  const reads = (a: string) => parseHlIntent(a) !== null
  const net = (a: string) => rescueIntent(a, reads)
  const stopByPrice = net('long $25 of eth on hyperliquid with a stop loss at 1300')
  const limitAndStop = net('long $25 of eth at 1400 on hyperliquid with a stop loss at 1300')
  const targetByPrice = net('short $50 of btc with take profit 60000')
  check(
    'intent net: a stop or target named by price is never dropped in silence. The open is offered with the missing part said, and the follow-up is the venue-side order sentence this layer reads',
    !!stopByPrice?.dropped && stopByPrice.dropped.what === 'a stop at 1300' && stopByPrice.dropped.then === hlStopOrderAsk({ coin: 'ETH', side: 'long', price: 1300 }) &&
      same(parseHlIntent(stopByPrice.dropped.then), { kind: 'stop', coin: 'ETH', triggerPx: 1300, side: 'long' }) && /no stop yet/.test(stopByPrice.chips[0].label) &&
      !!targetByPrice?.dropped && targetByPrice.dropped.then === hlTargetOrderAsk({ coin: 'BTC', side: 'short', price: 60000 }),
    JSON.stringify([stopByPrice, targetByPrice]),
  )
  check(
    'intent net: a named limit price rides the reading (a resting limit, never a market order), and an order type the grammar does not carry gets no reading at all',
    same(parseHlIntent(limitAndStop?.chips[0]?.resume ?? ''), { kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1400, notionalUsd: 25 }) && !!limitAndStop?.dropped &&
      same(parseHlIntent(net('long $40 of eth @ 1390.5')?.chips[0]?.resume ?? ''), { kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1390.5, notionalUsd: 40 }) &&
      net('long $25 of eth at 1400 post only on hyperliquid') === null && net('long 10x $30 sol reduce only') === null && net('leverage eth with a stop loss at 1300') === null,
    JSON.stringify([limitAndStop, net('long $40 of eth @ 1390.5')]),
  )
  check(
    'intent net: the readings that carried everything before still do (leverage is not a price, a percent stop is still the two-step job)',
    net('long eth at 5x with $20')?.chips[0]?.resume === '5x long $20 of ETH on hyperliquid' && !net('long eth at 5x with $20')?.dropped &&
      net('go 2x long on $12 of HYPE')?.chips[0]?.resume === '2x long $12 of HYPE on hyperliquid' &&
      /then protect my HYPE long with a 5% stop$/.test(rescueIntent('2x long hype $12, 5% stop', () => true)?.chips[0]?.resume ?? ''),
    JSON.stringify([net('long eth at 5x with $20'), net('go 2x long on $12 of HYPE')]),
  )
  const bothLevels = net('long $25 of eth on hyperliquid, sl 1300 tp 1600')
  check(
    'intent net: two levels are both said, and a sentence with a condition, a number nothing carries, a size suffix or a close is never read as a plain open',
    bothLevels?.dropped?.what === 'a stop at 1300 and a target at 1600' && bothLevels.chips.length === 1 &&
      [
        'close my eth long at 1600 on hyperliquid',
        'long $25 of eth when it hits 1300 on hl',
        'long $25 of eth if it drops to 1300 on hyperliquid',
        'long $500 of eth below 1300 on hyperliquid',
        'long $10k of eth',
        '2x long hype $12, 5% stop, tp at 40',
      ].every((a) => (rescueIntent(a, () => true)?.chips ?? []).every((c) => /^Auto /.test(c.resume) && parseHlIntent(c.resume) === null)) &&
      rescueIntent('close my eth long at 1600 on hyperliquid', () => true) === null && rescueIntent('long $10k of eth', () => true) === null,
    JSON.stringify(bothLevels),
  )
  check(
    'intent net and grammar: a negated order and an order for a later time said in words are never read as an order now',
    ["don't long $25 of eth on hl", 'do not buy $20 of hype', 'never short $50 of btc on hyperliquid'].every((a) => rescueIntent(a, () => true) === null) &&
      ['long $25 of eth on hl tomorrow at noon', 'long $25 of eth on hyperliquid next week', 'short $50 of btc on hl in 2 hours', 'long $25 of eth on hl on friday'].every((a) => rescueIntent(a, () => true) === null && parseHlIntent(a) === null) &&
      parseHlIntent('long $25 of eth on hl') !== null && rescueIntent('go 2x long on $12 of HYPE', () => true) !== null,
    JSON.stringify(['long $25 of eth on hl tomorrow at noon', 'long $25 of eth on hl on friday'].map((a) => [rescueIntent(a, () => true), parseHlIntent(a)])),
  )
  const waits = (a: string) => rescueIntent(a, reads)?.chips.map((c) => c.resume) ?? null
  check(
    'intent net: an open that waits for a price is offered as an auto trade rule in that grammar\'s own sentence (it arms nothing), with both directions when the words do not say which, and never from a percent, a size over the limit or an unsized ask',
    same(waits('long $25 of eth when it drops to 1300'), [hlAutoAsk({ kind: 'price', coin: 'ETH', side: 'long', usd: 25, leverage: null, direction: 'falls', triggerPx: 1300, period: null, times: 1, stopPct: null })]) &&
      same(waits('3x short $50 of btc once it breaks above 120000'), ['Auto 3x short $50 of BTC on Hyperliquid when it rises to 120000']) &&
      same(waits('long $25 of eth when it hits 1300 on hl'), ['Auto long $25 of ETH on Hyperliquid when it falls to 1300', 'Auto long $25 of ETH on Hyperliquid when it rises to 1300']) &&
      (waits('long $25 of eth when it hits 1300 on hl') ?? []).every((a) => parseHlAutoAsk(a)?.ok === true && parseHlIntent(a) === null) &&
      waits('long $25 of eth when it drops 5%') === null && waits('long $5000 of eth below 1300 on hyperliquid') === null && waits('long eth when it drops to 1300') === null &&
      waits('long $25 of eth if it drops to 1300 with a stop loss at 1200') === null,
    JSON.stringify([waits('long $25 of eth when it drops to 1300'), waits('long $25 of eth when it hits 1300 on hl'), waits('long $25 of eth when it drops 5%')]),
  )
  const cancelAsks: [string, HlCancelIntent][] = [
    [hlCancelOrderAsk({ coin: 'ETH', oid: 123456 }), { kind: 'cancel', coin: 'ETH', oid: 123456 }],
    [hlCancelOrderAsk({ coin: 'xyz:TSLA', oid: 634596549666 }), { kind: 'cancel', coin: 'xyz:TSLA', oid: 634596549666 }],
    [hlCancelAllAsk({ coin: 'ETH' }), { kind: 'cancel', coin: 'ETH' }],
    [hlCancelAllAsk({}), { kind: 'cancel' }],
    [hlCancelAllAsk(), { kind: 'cancel' }],
  ]
  check(
    'asks (cancel): every hlCancelOrderAsk / hlCancelAllAsk sentence reads back as that cancel (one order by the venue\'s id, every order on a coin, every order), and the canonical ask is the sentence itself',
    cancelAsks[0][0] === 'Cancel my ETH order 123456 on Hyperliquid' && cancelAsks[2][0] === 'Cancel all my ETH orders on Hyperliquid' && cancelAsks[3][0] === 'Cancel all my orders on Hyperliquid' &&
      cancelAsks.every(([ask, want]) => same(parseHlIntent(ask), want) && hlCanonicalAsk(want) === ask),
    JSON.stringify(cancelAsks.map(([ask]) => [ask, parseHlIntent(ask)])),
  )

  // ── 2. What a person types ───────────────────────────────────────────────
  const eth25: HlLimitIntent = { kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1400, notionalUsd: 25 }
  check(
    'grammar (limit): the natural variants are the same order: "limit long ...", "buy ... perp at 1400 limit on hl", "place a limit order to long ...", "long ... limit 1400", a price with a dollar sign and a comma, a size in coins',
    ['limit long $25 of ETH at 1400 on hyperliquid', 'buy $25 of eth perp at 1400 limit on hl', 'place a limit order to long $25 of eth at 1400 on hl', 'long $25 of eth limit 1400 on hyperliquid', 'Long $25 of ETH at $1,400 on Hyperliquid', 'long $25 of eth @ 1400 on hyperliquid gtc'].every((a) => same(parseHlIntent(a), eth25)) &&
      same(parseHlIntent('long 0.01 eth at 1400.5 on hyperliquid'), { kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1400.5, sizeUnits: 0.01 }) &&
      same(parseHlIntent('sell $50 of btc at 99000 on hl'), { kind: 'limit', coin: 'BTC', isBuy: false, limitPx: 99000, notionalUsd: 50 }) &&
      same(parseHlIntent('2x long $12 of HYPE at 30'), { kind: 'limit', coin: 'HYPE', isBuy: true, limitPx: 30, notionalUsd: 12, leverage: 2 }),
  )
  check(
    'grammar (limit): "at 5x" is leverage and never a price, so the old market-order sentences parse exactly as before',
    same(parseHlIntent('long $25 of eth at 5x on hyperliquid'), { kind: 'open', coin: 'ETH', isBuy: true, notionalUsd: 25, leverage: 5 }) &&
      same(parseHlIntent('short $50 of btc on hl at 5x'), { kind: 'open', coin: 'BTC', isBuy: false, notionalUsd: 50, leverage: 5 }) &&
      same(parseHlIntent('3x long $25 of eth at 1400 on hl'), { ...eth25, leverage: 3 }),
  )
  check(
    'grammar (limit): a clock time is not a price ("at 10:30", "at 10am", "at 10 pm" are never a limit at 1 or at 10) and, since the 2026-12-14 review, not a market order either: a time is a number the order would drop, so the sentence is not read and is answered by name; a percent is not a price, and a range ("at 1400-1500", "at 1400 or 1450") is not ONE price, so it is nothing',
    ['long $25 of sp500 at 10:30 on hyperliquid', 'long $25 of eth at 10am on hyperliquid', 'long $25 of eth at 10 pm on hyperliquid', 'long $25 of eth at 9:05 on hl', 'long $25 of eth at 10:30 on hyperliquid'].every((a) => parseHlIntent(a) === null && hlRestingNearMiss(a)?.reason === 'price-unread' && hlRestingNearMiss(a)?.options.length === 0) &&
      ['long $25 of eth at 1400-1500 on hyperliquid', 'long $25 of eth at 1400 or 1450 on hyperliquid', 'long $25 of eth at 1400 to 1500 on hl', 'long $25 of eth at 1400 and 1450 on hl'].every((a) => parseHlIntent(a) === null) &&
      same(parseHlIntent('long $25 of eth at 1400. on hyperliquid'), eth25) && same(parseHlIntent('long $25 of eth at 1,400.50 on hyperliquid'), { ...eth25, limitPx: 1400.5 }) && same(parseHlIntent('short $25 of hype at .5 on hyperliquid'), { kind: 'limit', coin: 'HYPE', isBuy: false, limitPx: 0.5, notionalUsd: 25 }),
  )
  check(
    'grammar (limit): a sentence that names a price is NEVER built as a market order. Before this layer "Long $25 of ETH at 1400 on Hyperliquid" parsed as a market open and the price was dropped; now a priced sentence is a limit or nothing (two prices, an order type we do not build, no venue and no leverage)',
    parseHlIntent('long $25 of eth at 1400 post only on hl') === null && parseHlIntent('long $25 of eth at 1400 and short $25 of btc at 90000 on hl') === null && parseHlIntent('buy $25 of eth at 1400') === null &&
      parseHlIntent('long $25 of eth perp at 1400 reduce only') === null && parseHlIntent('long $25 of eth at 1400 ioc on hyperliquid') === null && parseHlIntent('long eth at 1400 on hyperliquid') === null,
  )
  check(
    'grammar (stop, target): the natural variants: "set a stop order at $1,300 on my eth position on hl", "eth stop order at 1300 on hyperliquid", "add a target order for my eth long at 1600 on hl"; a sentence with no side named carries none (the build reads the position)',
    same(parseHlIntent('set a stop order at $1,300 on my eth position on hl'), { kind: 'stop', coin: 'ETH', triggerPx: 1300 }) &&
      same(parseHlIntent('eth stop order at 1300 on hyperliquid'), { kind: 'stop', coin: 'ETH', triggerPx: 1300 }) &&
      same(parseHlIntent('add a target order for my eth long at 1600 on hl'), { kind: 'target', coin: 'ETH', triggerPx: 1600, side: 'long' }) &&
      same(parseHlIntent('please place a stop order at 1300 on my ETH long on Hyperliquid'), { kind: 'stop', coin: 'ETH', triggerPx: 1300, side: 'long' }) &&
      hlCanonicalAsk({ kind: 'stop', coin: 'ETH', triggerPx: 1300 }) === 'Place a stop order at 1300 on my ETH position on Hyperliquid' &&
      same(parseHlIntent('Place a stop order at 1300 on my ETH position on Hyperliquid'), { kind: 'stop', coin: 'ETH', triggerPx: 1300 }),
  )
  check(
    'grammar (cancel): the natural variants: "cancel my eth orders on hyperliquid", "cancel order 987 on hl", "cancel my eth stop orders ...", "cancel everything on hyperliquid"; "my eth order" with no id is ONE order (the build asks which when there are several)',
    same(parseHlIntent('cancel my eth orders on hyperliquid'), { kind: 'cancel', coin: 'ETH' }) && same(parseHlIntent('cancel order 987 on hl'), { kind: 'cancel', oid: 987 }) &&
      same(parseHlIntent('cancel my eth stop orders on hyperliquid'), { kind: 'cancel', coin: 'ETH', only: 'stop' }) && same(parseHlIntent('cancel everything on hyperliquid'), { kind: 'cancel' }) &&
      same(parseHlIntent('please cancel all of my open orders on hyperliquid'), { kind: 'cancel' }) && same(parseHlIntent('cancel my eth order on hl'), { kind: 'cancel', coin: 'ETH', one: true }) &&
      same(parseHlIntent('Cancel my ETH order #123456 on Hyperliquid'), { kind: 'cancel', coin: 'ETH', oid: 123456 }) &&
      ['cancel my eth orders on hyperliquid', 'cancel my eth stop orders on hyperliquid', 'cancel my eth order on hl', 'cancel order 987 on hl'].every((a) => same(parseHlIntent(hlCanonicalAsk(parseHlIntent(a) as HlCancelIntent)), parseHlIntent(a))),
  )

  // ── 3. The fences that stay ──────────────────────────────────────────────
  check(
    'fence: the Guardian\'s words stay the Guardian\'s. A sentence with "protect", "stop loss" or "take profit" is never a venue-side order here, cancel included',
    ['place a stop loss at 1300 on my eth long on hyperliquid', 'protect my eth long with a stop at 1300 on hyperliquid', 'take profit at 1600 on my eth long on hyperliquid', 'cancel my eth stop loss on hyperliquid', 'long $25 of eth at 1400 on hyperliquid with a stop loss at 1300'].every((a) => parseHlIntent(a) === null),
  )
  check(
    'fence: a sentence that is more than one of these is claimed by none of them: a stop AND a target in one line, an open with a stop order attached (the bracket, not built), a cancel with a second action, a condition, a cancel with a word that is not an order, an order id beside "all"',
    ['place a stop order at 1300 and a target order at 1600 on my eth long on hyperliquid', 'Long $25 of ETH on Hyperliquid with a stop order at 1300 and a target order at 1600', 'long $25 of eth on hyperliquid with a stop order at 1300',
      'cancel my order and long $25 of eth on hyperliquid', 'cancel my dca on hyperliquid', 'cancel my eth position on hyperliquid', 'cancel all my eth orders 123 on hyperliquid', 'place a stop order at 1300 on my eth long on hyperliquid if btc falls',
      'place a stop order on my eth long on hyperliquid', 'place a stop order at 1300 on hyperliquid', 'cancel my eth orders', 'place a stop order at 1300 on my eth long'].every((a) => parseHlIntent(a) === null),
  )
  // The fence, said out loud (the chat answers with these before any later layer can
  // re-read the sentence without its price).
  const near = (a: string) => hlRestingNearMiss(a)
  const resumes = (a: string) => (near(a)?.options ?? []).map((o) => o.resume)
  const bracket = near('Long $25 of ETH on Hyperliquid with a stop order at 1300 and a target order at 1600')
  check(
    'not built as written (bracket): "Long $25 of ETH on Hyperliquid with a stop order at 1300 and a target order at 1600" is named as not built, with the three sentences that are: the open (labelled "at the market"), then the stop order and the target order on that long. Every chip reads back',
    bracket?.reason === 'bracket' && /attached to a new order is not built yet, so nothing was built/.test(bracket.reply) &&
      same(bracket.options.map((o) => o.label), ['Long $25 of ETH at the market', 'Place a stop order at 1300 on my ETH long', 'Place a target order at 1600 on my ETH long']) &&
      same(bracket.options.map((o) => parseHlIntent(o.resume)), [{ kind: 'open', coin: 'ETH', isBuy: true, notionalUsd: 25 }, { kind: 'stop', coin: 'ETH', triggerPx: 1300, side: 'long' }, { kind: 'target', coin: 'ETH', triggerPx: 1600, side: 'long' }]) &&
      same(resumes('3x short $50 of btc on hl with a target order at 40000').map((r) => parseHlIntent(r)), [{ kind: 'open', coin: 'BTC', isBuy: false, notionalUsd: 50, leverage: 3 }, { kind: 'target', coin: 'BTC', triggerPx: 40000, side: 'short' }]),
    JSON.stringify(bracket),
  )
  check(
    'not built as written: two orders in one sentence offers each on its own; post-only or IOC offers the plain limit; a price range offers a limit at each price; a priced long with no venue word offers the Hyperliquid limit. None is ever offered, or built, as a market order',
    near('place a stop order at 1300 and a target order at 1600 on my eth long on hyperliquid')?.reason === 'two-orders' &&
      same(resumes('place a stop order at 1300 and a target order at 1600 on my eth long on hyperliquid'), ['Place a stop order at 1300 on my ETH long on Hyperliquid', 'Place a target order at 1600 on my ETH long on Hyperliquid']) &&
      near('long $25 of eth at 1400 post only on hyperliquid')?.reason === 'order-type' && same(resumes('long $25 of eth at 1400 post only on hyperliquid'), ['Long $25 of ETH at 1400 on Hyperliquid']) && same(resumes('long $25 of eth at 1400 ioc on hl'), ['Long $25 of ETH at 1400 on Hyperliquid']) &&
      near('long $25 of eth at 1400-1500 on hyperliquid')?.reason === 'range' && same(resumes('long $25 of eth at 1400-1500 on hyperliquid'), ['Long $25 of ETH at 1400 on Hyperliquid', 'Long $25 of ETH at 1500 on Hyperliquid']) &&
      near('long $25 of eth at 1400 twap on hyperliquid')?.reason === 'order-type' && same(resumes('long $25 of eth at 1400 twap on hyperliquid'), ['Long $25 of ETH at 1400 on Hyperliquid']) &&
      ['long $25 of eth at 1400 gtd on hyperliquid', 'long $25 of eth at 1400 good for a day on hyperliquid', 'long $25 of eth at 1400 on hyperliquid, expires in 2 hours', 'long $25 of eth at 1400 reduce only on hl'].every((a) => parseHlIntent(a) === null && near(a)?.reason === 'order-type' && same(resumes(a), ['Long $25 of ETH at 1400 on Hyperliquid'])) &&
      same(parseHlIntent('long $25 of eth at 1400 on hyperliquid, good until cancelled'), eth25) && same(parseHlIntent('long $25 of eth at 1400 good til canceled on hl'), eth25) &&
      near('long $25 of eth at 1400')?.reason === 'no-venue' && same(resumes('long $25 of eth at 1400'), ['Long $25 of ETH at 1400 on Hyperliquid']) &&
      ['place a stop order at 1300 and a target order at 1600 on my eth long on hyperliquid', 'long $25 of eth at 1400 post only on hyperliquid', 'long $25 of eth at 1400-1500 on hyperliquid', 'long $25 of eth at 1400'].every((a) => resumes(a).every((r) => parseHlIntent(r)?.kind !== 'open') && ASCII.test(near(a)!.reply.replace(/^\S+ /, ''))),
  )
  check(
    'not built as written: it answers only a Hyperliquid order sentence with a buildable sentence beside it. A sentence that parses, a spot ask with a price ("buy $25 of eth at 1400" is a spot limit, another layer\'s), a question, the Guardian\'s words and an unrelated ask all return nothing',
    ['Long $25 of ETH at 1400 on Hyperliquid', 'buy $25 of eth at 1400', 'sell $50 of ETH at 2000', 'what happens if I long eth at 1400 on hyperliquid?', 'is hyperliquid safe',
      'long $25 of eth at 1400 on hyperliquid with a stop loss at 1300', 'protect my eth long with a stop at 1300 on hyperliquid', 'cancel my dca on hyperliquid', 'swap 1 usdc for eth', 'place a stop order at 1300 on my eth long on hyperliquid if btc falls'].every((a) => near(a) === null),
  )
  check(
    'not built as written (a price that cannot be read as one limit): a sized Hyperliquid order with a price and a condition, or two priced orders in one line, is answered "nothing was built" with no market order offered in its place when none reads cleanly; where the sentence without its price IS a market order, that order is offered only under its own name ("at the market")',
    near('short $40 of sol at 80 if it gets there on hl')?.reason === 'price-unread' && near('short $40 of sol at 80 if it gets there on hl')?.options.length === 0 && /nothing was built/.test(near('short $40 of sol at 80 if it gets there on hl')!.reply) && !/["“]/.test(near('short $40 of sol at 80 if it gets there on hl')!.reply) &&
      near('long $25 of eth at 1400 and short $25 of btc at 90000 on hl')?.reason === 'price-unread' && near('long $25 of eth at 1400 and short $25 of btc at 90000 on hl')?.options.every((o) => / at the market$/.test(o.label)) === true &&
      near('what is a good price to long eth at on hyperliquid') === null && near('long eth at 1400 on hyperliquid') === null &&
      near('why did my long $500 of eth at 2000 get liquidated on hl') === null && near('i went long on hl, deposit, long, stop at $2k, i had $22') === null,
    JSON.stringify([near('short $40 of sol at 80 if it gets there on hl'), near('long $25 of eth at 1400 and short $25 of btc at 90000 on hl'), near('long eth at 1400 on hyperliquid')]),
  )
  const oldGrammar = {
    long: parseHlIntent('long 0.01 eth on hyperliquid') as HlOrderIntent | null,
    short: parseHlIntent('short $50 of btc on hl') as HlOrderIntent | null,
    dep: parseHlIntent('deposit 20 usdc to hyperliquid'),
    close: parseHlIntent('close my syrup long on hyperliquid') as HlOrderIntent | null,
    lev: parseHlIntent('I want a 2X Long $12 of HYPE on Hyperliquid') as HlOrderIntent | null,
    trail: parseHlIntent('long $12 of hype on hyperliquid with 3x leverage') as HlOrderIntent | null,
    unsized: parseHlIntent('I want to buy some HYPE and 2x long'),
    dex: parseHlIntent('2x long $25 of xyz:SP500 on hyperliquid') as HlOrderIntent | null,
  }
  check(
    'fence: the old grammar parses what it parsed (the sentences scripts/test-api.ts pins under "hl exec" and "hl unsized"): open by units, open by dollars, deposit, close, leading and trailing leverage, the unsized open, a builder-dex coin; and still claims none of the venue-less or spot asks',
    oldGrammar.long?.kind === 'open' && oldGrammar.long.sizeUnits === 0.01 && oldGrammar.long.isBuy === true && oldGrammar.short?.notionalUsd === 50 && oldGrammar.short.isBuy === false &&
      oldGrammar.dep?.kind === 'deposit' && oldGrammar.dep.amountUsdc === 20 && oldGrammar.close?.kind === 'close' && oldGrammar.close.coin === 'SYRUP' &&
      oldGrammar.lev?.leverage === 2 && oldGrammar.lev.notionalUsd === 12 && oldGrammar.trail?.leverage === 3 && oldGrammar.unsized?.kind === 'open-unsized' && oldGrammar.dex?.coin === 'xyz:SP500' &&
      ['long eth', 'swap 1 usdc for eth', 'what is hyperliquid?', 'buy some eth', 'sell $50 of ETH', 'buy $12 of AAPL', 'long on hyperliquid', '2x long on base', 'buy the dip 2x long'].every((a) => parseHlIntent(a) === null),
    JSON.stringify(oldGrammar),
  )
  const jobLimit = compileJobAsk('long $25 of eth at 1400 on hyperliquid, then deposit 12 usdc to hyperliquid')
  const jobStop = compileJobAsk('deposit 12 usdc to hyperliquid, then place a stop order at 1300 on my eth long on hyperliquid')
  const jobCancel = compileJobAsk('cancel all my orders on hyperliquid, then long $12 of hype on hyperliquid')
  check(
    'fence (jobs): inside a compound ask the jobs compiler refuses each new kind BY NAME with the sentence to send on its own. It is never dropped and never compiled as a market order',
    !!jobLimit && 'problem' in jobLimit && /Step 1/.test(jobLimit.problem) && /limit order that rests on Hyperliquid/.test(jobLimit.problem) && /"Long \$25 of ETH at 1400 on Hyperliquid"/.test(jobLimit.problem) &&
      !!jobStop && 'problem' in jobStop && /Step 2/.test(jobStop.problem) && /stop order that rests on Hyperliquid/.test(jobStop.problem) &&
      !!jobCancel && 'problem' in jobCancel && /cancel of resting Hyperliquid orders/.test(jobCancel.problem),
    JSON.stringify({ jobLimit, jobStop, jobCancel }).slice(0, 400),
  )

  // ── 4. The shapes, exactly ───────────────────────────────────────────────
  const limit = buildHlLimitAction(eth25, ETH)
  const longSnap: HlMarketSnapshot = { ...ETH, positionSzi: 0.5 }
  const shortSnap: HlMarketSnapshot = { ...ETH, positionSzi: -0.57 }
  const stop = buildHlTriggerAction({ kind: 'stop', coin: 'ETH', triggerPx: 1300, side: 'long' }, longSnap)
  const target = buildHlTriggerAction({ kind: 'target', coin: 'ETH', triggerPx: 1600, side: 'long' }, longSnap)
  const shortStop = buildHlTriggerAction({ kind: 'stop', coin: 'ETH', triggerPx: 1650 }, shortSnap)
  const shortTarget = buildHlTriggerAction({ kind: 'target', coin: 'ETH', triggerPx: 1350 }, shortSnap)
  const cancelAll = buildHlCancelAction(ROWS.filter((r) => r.assetIndex !== null))
  const ioc = buildHlOrderAction({ kind: 'open', coin: 'ETH', isBuy: true, notionalUsd: 50 }, ETH)
  const fee = HL_BUILDER_FEE_TENTH_BPS > 0 ? { builder: { b: TREASURY_ADDRESS.toLowerCase(), f: HL_BUILDER_FEE_TENTH_BPS } } : {}
  check(
    'build (limit): "Long $25 of ETH at 1400" is ONE order: asset 1, buy, price 1400, size 25 / 1400 rounded DOWN to the size step (0.0178, not dollars over the mark), not reduce-only, good until cancelled, grouping na, the builder fee as a market open carries it',
    same(limit, { type: 'order', orders: [{ a: 1, b: true, p: '1400', s: '0.0178', r: false, t: { limit: { tif: 'Gtc' } } }], grouping: 'na', ...fee }) &&
      buildHlLimitAction({ ...eth25, limitPx: 1400.123 }, ETH).orders[0].p === '1400.1' && buildHlLimitAction({ kind: 'limit', coin: 'ETH', isBuy: false, limitPx: 1600, sizeUnits: 0.0123456 }, ETH).orders[0].s === '0.0123' &&
      (() => { try { buildHlLimitAction({ ...eth25, notionalUsd: 0.01 }, ETH); return false } catch (e) { return /rounds down to zero/.test((e as Error).message) } })(),
    JSON.stringify(limit),
  )
  check(
    'build (stop, target): a reduce-only MARKET trigger for the whole live position, opposite side, no builder fee; the worst price is the trigger shaded 10% against the order (the rule measured on the venue\'s own resting orders: sell trigger 1434.9 carries 1291.4); keys inside trigger are isMarket, triggerPx, tpsl',
    same(stop, { type: 'order', orders: [{ a: 1, b: false, p: '1170', s: '0.5', r: true, t: { trigger: { isMarket: true, triggerPx: '1300', tpsl: 'sl' } } }], grouping: 'na' }) &&
      same(target.orders[0], { a: 1, b: false, p: '1440', s: '0.5', r: true, t: { trigger: { isMarket: true, triggerPx: '1600', tpsl: 'tp' } } }) &&
      same(shortStop.orders[0], { a: 1, b: true, p: '1815', s: '0.57', r: true, t: { trigger: { isMarket: true, triggerPx: '1650', tpsl: 'sl' } } }) &&
      same(shortTarget.orders[0], { a: 1, b: true, p: '1485', s: '0.57', r: true, t: { trigger: { isMarket: true, triggerPx: '1350', tpsl: 'tp' } } }) &&
      Object.keys(stop.orders[0].t.trigger).join() === 'isMarket,triggerPx,tpsl' && !('builder' in stop),
    JSON.stringify({ stop, shortStop }),
  )
  check(
    'shape: hlActionShape names exactly the shapes this layer builds (ioc, gtc, trigger, cancel, leverage), and hlShapeForKind says which one each kind of ask must arrive as',
    hlActionShape(ioc) === 'ioc' && hlActionShape(limit) === 'gtc' && hlActionShape(stop) === 'trigger' && hlActionShape(cancelAll) === 'cancel' && hlActionShape({ type: 'updateLeverage', asset: 1, isCross: true, leverage: 3 }) === 'leverage' &&
      hlShapeForKind('open') === 'ioc' && hlShapeForKind('close') === 'ioc' && hlShapeForKind('limit') === 'gtc' && hlShapeForKind('stop') === 'trigger' && hlShapeForKind('target') === 'trigger' && hlShapeForKind('cancel') === 'cancel' && hlShapeForKind('withdraw') === null && hlShapeForKind(undefined) === null &&
      isHlRestingAction(limit) && isHlRestingAction(stop) && isHlRestingAction(cancelAll) && !isHlRestingAction(ioc),
  )
  const o0 = limit.orders[0]
  const t0 = stop.orders[0]
  const unknownShapes: unknown[] = [
    { ...limit, orders: [{ ...o0, t: { limit: { tif: 'Alo' } } }] },
    { ...limit, orders: [{ ...o0, t: { limit: { tif: 'FrontendMarket' } } }] },
    { ...limit, orders: [{ ...o0, c: '0x00000000000000000000000000000001' }] },
    { ...limit, orders: [o0, o0] },
    { ...limit, orders: [] },
    { ...limit, grouping: 'normalTpsl' },
    { ...limit, grouping: 'positionTpsl' },
    { ...limit, grouping: { p: 100 } },
    { ...limit, vaultAddress: '0x0000000000000000000000000000000000000001' },
    { ...limit, orders: [{ ...o0, p: '0' }] },
    { ...limit, orders: [{ ...o0, s: '-1' }] },
    { ...limit, orders: [{ ...o0, t: { limit: { tif: 'Gtc' }, trigger: t0.t.trigger } }] },
    { ...stop, orders: [{ ...t0, t: { trigger: { ...t0.t.trigger, isMarket: false } } }] },
    { ...stop, orders: [{ ...t0, t: { trigger: { ...t0.t.trigger, tpsl: 'oco' } } }] },
    { ...stop, orders: [{ ...t0, t: { trigger: { isMarket: true, triggerPx: '1300' } } }] },
    { type: 'cancel', cancels: [] },
    { type: 'cancel', cancels: [{ a: 1, o: 5001 }], f: true },
    { type: 'cancel', cancels: [{ a: 1, o: 5001, extra: 1 }] },
    { type: 'cancel', cancels: [{ a: 1, o: '5001' }] },
    { type: 'cancelByCloid', cancels: [{ asset: 1, cloid: '0x01' }] },
    { type: 'modify', oid: 5001, order: o0 },
    { type: 'usdSend', destination: '0x0000000000000000000000000000000000000001', amount: '1' },
    { type: 'withdraw3', amount: '1' },
    { type: 'twapOrder', twap: {} },
    null,
    'order',
  ]
  check(
    'shape: anything else is UNKNOWN and is refused: post-only, a client order id, two orders, a TP/SL grouping, a limit trigger, an unknown tpsl, a fast cancel, a cancel by client id, a modify, a transfer, a withdrawal, a TWAP, a zero price',
    unknownShapes.every((a) => hlActionShape(a) === null),
    JSON.stringify(unknownShapes.map((a) => hlActionShape(a))),
  )

  // ── 5. The limit guard fails closed ──────────────────────────────────────
  const limitAsk = { coin: 'ETH', isBuy: true, limitPx: 1400 }
  const limitOk = guardHlLimitBuild(limitAsk, limit, ethCtx())
  check(
    'guard (limit): the built order passes: asset pinned, Gtc, opens, side and price as asked, rests below the mark, inside the band, above the venue minimum, collateral present; its value is the notional at the LIMIT price',
    limitOk.ok && limitOk.valueUsd === 24.92 && ['shape', 'asset-pinned', 'asset-market', 'gtc-only', 'opens', 'builder-fee', 'side-as-asked', 'price-as-asked', 'rests', 'price-band', 'min-notional', 'has-collateral'].every((id) => limitOk.checks.some((c) => c.id === id && c.ok)),
    JSON.stringify(limitOk.checks.filter((c) => !c.ok)),
  )
  const lt = (over: Record<string, unknown>, top: Record<string, unknown> = {}): HlWireLimitOrderAction => ({ ...limit, ...top, orders: [{ ...o0, ...over }] }) as HlWireLimitOrderAction
  const limitTampers: [string, string[]][] = [
    ['asset', failedIds(guardHlLimitBuild(limitAsk, lt({ a: 0 }), ethCtx()))],
    ['builder-dex asset on a main-book market', failedIds(guardHlLimitBuild(limitAsk, lt({ a: 110001 }), ethCtx()))],
    ['reduce-only', failedIds(guardHlLimitBuild(limitAsk, lt({ r: true }), ethCtx()))],
    ['side', failedIds(guardHlLimitBuild(limitAsk, lt({ b: false }), ethCtx()))],
    ['price moved', failedIds(guardHlLimitBuild(limitAsk, lt({ p: '1450' }), ethCtx()))],
    ['crosses', failedIds(guardHlLimitBuild({ coin: 'ETH', isBuy: true }, lt({ p: '1500' }), ethCtx()))],
    ['crosses (above)', failedIds(guardHlLimitBuild({ coin: 'ETH', isBuy: true }, lt({ p: '1600' }), ethCtx()))],
    ['band', failedIds(guardHlLimitBuild({ coin: 'ETH', isBuy: true }, lt({ p: '140', s: '0.1' }), ethCtx()))],
    ['minimum', failedIds(guardHlLimitBuild(limitAsk, lt({ s: '0.005' }), ethCtx()))],
    ['collateral', failedIds(guardHlLimitBuild(limitAsk, limit, ethCtx({ withdrawableUsd: 0 })))],
    ['foreign fee', failedIds(guardHlLimitBuild(limitAsk, lt({}, { builder: { b: '0x00000000000000000000000000000000000000aa', f: 10 } }), ethCtx()))],
    ['fee rate', failedIds(guardHlLimitBuild(limitAsk, lt({}, { builder: { b: TREASURY_ADDRESS.toLowerCase(), f: HL_BUILDER_FEE_TENTH_BPS + 1 } }), ethCtx()))],
    ['ioc', failedIds(guardHlLimitBuild(limitAsk, lt({ t: { limit: { tif: 'Ioc' } } }), ethCtx()))],
    ['post-only', failedIds(guardHlLimitBuild(limitAsk, lt({ t: { limit: { tif: 'Alo' } } }), ethCtx()))],
    ['trigger sent as a limit', failedIds(guardHlLimitBuild(limitAsk, stop as unknown as HlWireLimitOrderAction, ethCtx()))],
    ['two orders', failedIds(guardHlLimitBuild(limitAsk, { ...limit, orders: [o0, o0] }, ethCtx()))],
    ['no side from the caller', failedIds(guardHlLimitBuild({ coin: 'ETH' }, limit, ethCtx()))],
  ]
  const wantLimit: Record<string, string> = {
    asset: 'asset-pinned', 'builder-dex asset on a main-book market': 'asset-market', 'reduce-only': 'opens', side: 'side-as-asked', 'price moved': 'price-as-asked', crosses: 'rests', 'crosses (above)': 'rests', band: 'price-band',
    minimum: 'min-notional', collateral: 'has-collateral', 'foreign fee': 'builder-fee', 'fee rate': 'builder-fee', ioc: 'shape', 'post-only': 'shape', 'trigger sent as a limit': 'shape', 'two orders': 'shape', 'no side from the caller': 'side-as-asked',
  }
  check(
    'guard (limit): each tamper is refused by its own check: a wrong asset, a builder-dex id on a main-book market, reduce-only, a flipped side, a moved price, a price at or through the mark (it would fill at once), a price more than 50% away, a size under $10, no collateral, a foreign or re-rated builder fee, IOC, post-only, a trigger, two orders, a caller that names no side',
    limitTampers.every(([name, ids]) => ids.includes(wantLimit[name])),
    JSON.stringify(limitTampers.filter(([name, ids]) => !ids.includes(wantLimit[name]))),
  )
  const shortLimit = buildHlLimitAction({ kind: 'limit', coin: 'ETH', isBuy: false, limitPx: 1600, notionalUsd: 40 }, ETH)
  check(
    'guard (limit): a short rests ABOVE the mark; the same short at or under the mark is refused as a market order in disguise',
    guardHlLimitBuild({ coin: 'ETH', isBuy: false, limitPx: 1600 }, shortLimit, ethCtx()).ok && failedIds(guardHlLimitBuild({ coin: 'ETH', isBuy: false }, { ...shortLimit, orders: [{ ...shortLimit.orders[0], p: '1499' }] }, ethCtx())).includes('rests'),
  )

  // ── 6. The stop / target guard fails closed ──────────────────────────────
  const trigCtx = (over: Record<string, unknown> = {}) => ({ markPx: 1500, assetIndex: 1, positionSzi: 0.5, szDecimals: 4, ...over })
  const stopAsk = { coin: 'ETH', kind: 'stop' as const, side: 'long' as const, triggerPx: 1300 }
  const stopOk = guardHlTriggerBuild(stopAsk, stop, trigCtx())
  check(
    'guard (stop, target): the built orders pass for a long and for a short: reduce-only, opposing the live position, no larger than it, the trigger on the right side of the mark, the worst price pinned to 10% from the trigger, no builder fee',
    stopOk.ok && stopOk.valueUsd === 750 && guardHlTriggerBuild({ coin: 'ETH', kind: 'target', side: 'long', triggerPx: 1600 }, target, trigCtx()).ok &&
      guardHlTriggerBuild({ coin: 'ETH', kind: 'stop', triggerPx: 1650 }, shortStop, trigCtx({ positionSzi: -0.57 })).ok && guardHlTriggerBuild({ coin: 'ETH', kind: 'target', triggerPx: 1350 }, shortTarget, trigCtx({ positionSzi: -0.57 })).ok &&
      ['shape', 'asset-pinned', 'asset-market', 'trigger-kind', 'reduce-only', 'no-builder-fee', 'has-position', 'side-held', 'side-opposes', 'size-bounded', 'trigger-side', 'trigger-band', 'trigger-as-asked', 'worst-price'].every((id) => stopOk.checks.some((c) => c.id === id && c.ok)),
    JSON.stringify(stopOk.checks.filter((c) => !c.ok)),
  )
  const refusal = (ask: Parameters<typeof guardHlTriggerBuild>[0], action: HlWireTriggerOrderAction, ctx: Record<string, unknown>) => guardHlTriggerBuild(ask, action, trigCtx(ctx))
  const flat = refusal(stopAsk, stop, { positionSzi: 0 })
  const wrongSide = refusal({ ...stopAsk, side: 'short' }, stop, {})
  const stopAbove = refusal({ coin: 'ETH', kind: 'stop', side: 'long', triggerPx: 1600 }, buildHlTriggerAction({ kind: 'stop', coin: 'ETH', triggerPx: 1600 }, longSnap), {})
  const targetBelow = refusal({ coin: 'ETH', kind: 'target', side: 'long', triggerPx: 1300 }, buildHlTriggerAction({ kind: 'target', coin: 'ETH', triggerPx: 1300 }, longSnap), {})
  const shortStopBelow = refusal({ coin: 'ETH', kind: 'stop', triggerPx: 1350 }, buildHlTriggerAction({ kind: 'stop', coin: 'ETH', triggerPx: 1350 }, shortSnap), { positionSzi: -0.57 })
  const stopTypo = refusal({ coin: 'ETH', kind: 'stop', side: 'long', triggerPx: 130 }, buildHlTriggerAction({ kind: 'stop', coin: 'ETH', triggerPx: 130 }, longSnap), {})
  check(
    'refusals (stop, target), each by name: no position on that coin; the side named is not the side held; a stop on the wrong side of the mark (it would fire at once), for a long and for a short; a target on the wrong side; a stop more than 50% away (a dropped digit)',
    !flat.ok && failedIds(flat).join() === 'has-position' && /No open ETH position on Hyperliquid/.test(flat.checks.find((c) => c.id === 'has-position')!.note) &&
      failedIds(wrongSide).join() === 'side-held' && /is a long, not a short/.test(wrongSide.checks.find((c) => c.id === 'side-held')!.note) &&
      failedIds(stopAbove).join() === 'trigger-side' && /would fire at once/.test(stopAbove.checks.find((c) => c.id === 'trigger-side')!.note) && /sits below the mark/.test(stopAbove.checks.find((c) => c.id === 'trigger-side')!.note) &&
      failedIds(targetBelow).join() === 'trigger-side' && failedIds(shortStopBelow).join() === 'trigger-side' && failedIds(stopTypo).join() === 'trigger-band',
    JSON.stringify({ flat: failedIds(flat), wrongSide: failedIds(wrongSide), stopAbove: failedIds(stopAbove), targetBelow: failedIds(targetBelow), shortStopBelow: failedIds(shortStopBelow), stopTypo: failedIds(stopTypo) }),
  )
  const tt = (over: Record<string, unknown>, trig: Record<string, unknown> = {}, top: Record<string, unknown> = {}): HlWireTriggerOrderAction =>
    ({ ...stop, ...top, orders: [{ ...t0, ...over, t: { trigger: { ...t0.t.trigger, ...trig } } }] }) as HlWireTriggerOrderAction
  const relayAsk = { coin: 'ETH', kind: 'stop' as const }
  const trigTampers: [string, string, string[]][] = [
    ['not reduce-only', 'reduce-only', failedIds(refusal(relayAsk, tt({ r: false }), {}))],
    ['oversized', 'size-bounded', failedIds(refusal(relayAsk, tt({ s: '0.6' }), {}))],
    ['same side as the position', 'side-opposes', failedIds(refusal(relayAsk, tt({ b: true }), {}))],
    ['wrong asset', 'asset-pinned', failedIds(refusal(relayAsk, tt({ a: 0 }), {}))],
    ['a target sent as a stop', 'trigger-kind', failedIds(refusal(relayAsk, tt({}, { tpsl: 'tp' }), {}))],
    ['a limit trigger', 'shape', failedIds(refusal(relayAsk, tt({}, { isMarket: false }), {}))],
    ['any price once triggered', 'worst-price', failedIds(refusal(relayAsk, tt({ p: '1' }), {}))],
    ['worst price on the wrong side', 'worst-price', failedIds(refusal(relayAsk, tt({ p: '1430' }), {}))],
    ['a builder fee', 'no-builder-fee', failedIds(refusal(relayAsk, tt({}, {}, { builder: { b: TREASURY_ADDRESS.toLowerCase(), f: HL_BUILDER_FEE_TENTH_BPS || 10 } }), {}))],
    ['trigger moved through the mark', 'trigger-side', failedIds(refusal(relayAsk, tt({ p: '1440' }, { triggerPx: '1600' }), {}))],
    ['position closed since the build', 'has-position', failedIds(refusal(relayAsk, stop, { positionSzi: 0 }))],
    ['position flipped since the build', 'side-opposes', failedIds(refusal(relayAsk, stop, { positionSzi: -0.5 }))],
    ['position shrank since the build', 'size-bounded', failedIds(refusal(relayAsk, stop, { positionSzi: 0.3 }))],
    ['a resting limit sent as a stop', 'shape', failedIds(refusal(relayAsk, limit as unknown as HlWireTriggerOrderAction, {}))],
    ['a positionTpsl grouping', 'shape', failedIds(refusal(relayAsk, tt({}, {}, { grouping: 'positionTpsl' }), {}))],
  ]
  check(
    'guard (stop, target): each tamper is refused by its own check, as the relay sees it (no intent, only the action and the live position): not reduce-only, larger than the position, the position\'s own side, a wrong asset, the other kind, a limit trigger, a worst price of "anything", a builder fee, a trigger through the mark, a position closed, flipped or shrunk since the build, another shape, another grouping',
    trigTampers.every(([, want, ids]) => ids.includes(want)),
    JSON.stringify(trigTampers.filter(([, want, ids]) => !ids.includes(want))),
  )

  // ── 6b. Builder dexes: the same builders, the dex's own asset id ───────────
  const TSLA: HlMarketSnapshot = { ...ETH, assetIndex: 110001, coin: 'xyz:TSLA', szDecimals: 3, markPx: 300, positionSzi: 0, dex: 'xyz', dexIndex: 1, localIndex: 1 }
  const tslaMarket = { dex: 'xyz', dexIndex: 1, localIndex: 1, isTestnet: false }
  const tslaLimit = buildHlLimitAction({ kind: 'limit', coin: 'xyz:TSLA', isBuy: true, limitPx: 280, notionalUsd: 28 }, TSLA)
  const tslaStop = buildHlTriggerAction({ kind: 'stop', coin: 'xyz:TSLA', triggerPx: 270 }, { ...TSLA, positionSzi: 0.2 })
  const tslaCtx = { markPx: 300, assetIndex: 110001, withdrawableUsd: 100, positionSzi: 0, szDecimals: 3, ...tslaMarket }
  check(
    'builder dex (xyz): a limit and a stop order on xyz:TSLA carry the dex\'s own asset id (110001 = 100000 + slot 1 x 10000 + row 1), and each guard holds that id to the market\'s dex and row: a main-book id, another dex\'s slot or another row is refused',
    tslaLimit.orders[0].a === 110001 && tslaLimit.orders[0].p === '280' && tslaLimit.orders[0].s === '0.1' && guardHlLimitBuild({ coin: 'xyz:TSLA', isBuy: true, limitPx: 280 }, tslaLimit, tslaCtx).ok &&
      tslaStop.orders[0].a === 110001 && tslaStop.orders[0].s === '0.2' && tslaStop.orders[0].p === '243' && guardHlTriggerBuild({ coin: 'xyz:TSLA', kind: 'stop', triggerPx: 270 }, tslaStop, { ...tslaCtx, positionSzi: 0.2 }).ok &&
      !guardHlLimitBuild({ coin: 'xyz:TSLA', isBuy: true }, { ...tslaLimit, orders: [{ ...tslaLimit.orders[0], a: 1 }] }, tslaCtx).ok &&
      failedIds(guardHlLimitBuild({ coin: 'xyz:TSLA', isBuy: true }, tslaLimit, { ...tslaCtx, dexIndex: 2 })).includes('asset-market') &&
      failedIds(guardHlTriggerBuild({ coin: 'xyz:TSLA', kind: 'stop' }, tslaStop, { ...tslaCtx, positionSzi: 0.2, localIndex: 0 })).includes('asset-market') &&
      hlActionSummary(tslaStop, { coin: 'xyz:TSLA', kind: 'stop' }) === 'stop order resting on Hyperliquid: sell 0.2 xyz:TSLA at market when the mark falls to 270, reduce-only, no worse than 243',
    JSON.stringify({ tslaLimit, tslaStop, s: hlActionSummary(tslaStop, { coin: 'xyz:TSLA', kind: 'stop' }) }),
  )

  // ── 7. Cancel: built from the live read, held to it ──────────────────────
  check(
    'open orders: the venue\'s rows become rows a cancel can name: each perp order with its asset id (ETH 1, BTC 0, xyz:TSLA 110001: the dex slot is read, never assumed), its kind from the venue\'s own label (Limit, Stop Market, Take Profit Market), and a spot order kept with NO asset id, so it is named and never cancelled by guess',
    ROWS.length === 6 && same(ROWS.map((r) => [r.coin, r.oid, r.assetIndex, r.kind]), [['ETH', 5001, 1, 'limit'], ['ETH', 5002, 1, 'stop'], ['ETH', 5003, 1, 'target'], ['BTC', 5004, 0, 'limit'], ['@107', 5005, null, 'limit'], ['xyz:TSLA', 6001, 110001, 'limit']]) &&
      ROWS[4].skip === 'a spot order' && hlOpenOrderLine(ROWS[0]) === 'buy 0.0178 ETH at 1400 (limit, order 5001)' && hlOpenOrderLine(ROWS[1]) === 'sell 0.5 ETH if the mark reaches 1300 (stop order, order 5002)' &&
      hlOpenOrderLine(ROWS[2]) === 'sell your whole ETH position if the mark reaches 1600 (target order, order 5003)' &&
      hlOpenOrderRows({ main: RAW_MAIN, dexes: { xyz: null } }, { ...READS, dexes: { xyz: null } }).filter((r) => r.coin === 'xyz:TSLA').length === 0 &&
      hlOpenOrderRows({ main: [...RAW_MAIN, RAW_MAIN[0]], dexes: {} }, READS).filter((r) => r.oid === 5001).length === 1,
    JSON.stringify(ROWS),
  )
  const one = selectHlCancels({ kind: 'cancel', coin: 'ETH', oid: 5001 }, ROWS)
  const eth = selectHlCancels({ kind: 'cancel', coin: 'ETH' }, ROWS)
  const all = selectHlCancels({ kind: 'cancel' }, ROWS)
  const stops = selectHlCancels({ kind: 'cancel', coin: 'ETH', only: 'stop' }, ROWS)
  const tsla = selectHlCancels({ kind: 'cancel', coin: 'TSLA' }, ROWS)
  check(
    'cancel (select): one order by its id; every order on a coin; every order (the spot order is left alone and said so); only the stop orders; a bare ticker finds its builder-dex market; the action carries (asset, order id) pairs and nothing else',
    same(one.picked.map((r) => r.oid), [5001]) && same(eth.picked.map((r) => r.oid), [5001, 5002, 5003]) && same(all.picked.map((r) => r.oid), [5001, 5002, 5003, 5004, 6001]) && all.left.length === 1 && all.left[0].why === 'a spot order' &&
      same(stops.picked.map((r) => r.oid), [5002]) && same(tsla.picked.map((r) => r.oid), [6001]) &&
      same(buildHlCancelAction(eth.picked), { type: 'cancel', cancels: [{ a: 1, o: 5001 }, { a: 1, o: 5002 }, { a: 1, o: 5003 }] }) && same(buildHlCancelAction(tsla.picked), { type: 'cancel', cancels: [{ a: 110001, o: 6001 }] }) &&
      hlCancelScope(eth.picked) === 'ETH' && hlCancelScope(all.picked) === HL_ALL_COINS && hlCancelScope(tsla.picked) === 'xyz:TSLA',
  )
  // The account page's row buttons name a builder-dex order by its BARE ticker.
  const bare = parseHlIntent('Cancel my TSLA order 6001 on Hyperliquid') as HlCancelIntent
  check(
    'cancel (builder dex): "Cancel my TSLA order 6001 on Hyperliquid" (the bare ticker, as the account page writes it) finds the order on xyz:TSLA and cancels it under the dex\'s asset id; the same id named on ETH is refused with the right sentence',
    same(bare, { kind: 'cancel', coin: 'TSLA', oid: 6001 }) && same(buildHlCancelAction(selectHlCancels(bare, ROWS).picked), { type: 'cancel', cancels: [{ a: 110001, o: 6001 }] }) &&
      guardHlCancelBuild(buildHlCancelAction(selectHlCancels(bare, ROWS).picked), { open: ROWS, coin: hlCancelScope(selectHlCancels(bare, ROWS).picked) }).ok &&
      same(parseHlIntent(selectHlCancels({ kind: 'cancel', coin: 'ETH', oid: 6001 }, ROWS).options?.[0].resume ?? ''), { kind: 'cancel', coin: 'xyz:TSLA', oid: 6001 }),
    JSON.stringify(selectHlCancels({ kind: 'cancel', coin: 'ETH', oid: 6001 }, ROWS)),
  )
  const stranger = selectHlCancels({ kind: 'cancel', coin: 'ETH', oid: 999 }, ROWS)
  const wrongCoin = selectHlCancels({ kind: 'cancel', coin: 'BTC', oid: 5001 }, ROWS)
  const noneOnCoin = selectHlCancels({ kind: 'cancel', coin: 'HYPE' }, ROWS)
  const noneAtAll = selectHlCancels({ kind: 'cancel' }, [])
  const which = selectHlCancels({ kind: 'cancel', coin: 'ETH', one: true }, ROWS)
  const spot = selectHlCancels({ kind: 'cancel', oid: 5005 }, ROWS)
  check(
    'refusals (cancel), each by name: an order id that is not this wallet\'s open order; an id that is on another coin (with the right sentence as a chip); a coin with nothing resting (with what IS resting as chips); an account with nothing resting; "my ETH order" when there are three (it asks which, one chip each plus cancel all); a spot order',
    !stranger.picked.length && /Order 999 is not one of your open orders on Hyperliquid/.test(stranger.refusal ?? '') && (stranger.options ?? []).every((o) => parseHlIntent(o.resume)?.kind === 'cancel') &&
      !wrongCoin.picked.length && /Order 5001 is an order on ETH, not on BTC/.test(wrongCoin.refusal ?? '') && wrongCoin.options?.[0].resume === 'Cancel my ETH order 5001 on Hyperliquid' &&
      /You have no orders resting on HYPE on Hyperliquid/.test(noneOnCoin.refusal ?? '') && (noneOnCoin.options ?? []).length > 0 && (noneOnCoin.options ?? []).every((o) => parseHlIntent(o.resume)?.kind === 'cancel') &&
      /You have no orders resting on Hyperliquid, so there is nothing to cancel/.test(noneAtAll.refusal ?? '') && !noneAtAll.options &&
      !which.picked.length && /You have 3 orders resting on ETH\. Which one\?/.test(which.refusal ?? '') && which.question === 'Which order?' && which.options?.length === 4 && !stranger.question && !noneOnCoin.question && same(parseHlIntent(which.options[3].resume), { kind: 'cancel', coin: 'ETH' }) && same(parseHlIntent(which.options[0].resume), { kind: 'cancel', coin: 'ETH', oid: 5001 }) &&
      !spot.picked.length && /a spot order/.test(spot.refusal ?? ''),
    JSON.stringify({ stranger, wrongCoin, noneOnCoin, noneAtAll, which: which.refusal, spot }).slice(0, 600),
  )
  const many = Array.from({ length: HL_CANCEL_MAX + 5 }, (_, i) => ({ ...ROWS[0], oid: 7000 + i }))
  const capped = selectHlCancels({ kind: 'cancel', coin: 'ETH' }, many)
  const ethCancel = buildHlCancelAction(eth.picked)
  const ct = (cancels: unknown[], top: Record<string, unknown> = {}) => ({ type: 'cancel', cancels, ...top }) as unknown as HlWireCancelAction
  check(
    'guard (cancel): passes for the wallet\'s own live orders and fails closed on each tamper: an order id that is not open, a real id under the wrong asset, the same order twice, an order on another market than the one named, a fast-cancel flag, more than one signature carries, an order that filled since the build',
    guardHlCancelBuild(ethCancel, { open: ROWS, coin: 'ETH' }).ok && guardHlCancelBuild(buildHlCancelAction(all.picked), { open: ROWS, coin: HL_ALL_COINS }).ok && guardHlCancelBuild(buildHlCancelAction(tsla.picked), { open: ROWS, coin: 'xyz:TSLA' }).ok &&
      capped.picked.length === HL_CANCEL_MAX && capped.left.length === 5 &&
      failedIds(guardHlCancelBuild(ct([{ a: 1, o: 999 }]), { open: ROWS, coin: 'ETH' })).includes('own-open-orders') &&
      failedIds(guardHlCancelBuild(ct([{ a: 0, o: 5001 }]), { open: ROWS, coin: 'ETH' })).includes('own-open-orders') &&
      failedIds(guardHlCancelBuild(ct([{ a: 1, o: 5001 }, { a: 1, o: 5001 }]), { open: ROWS, coin: 'ETH' })).includes('no-repeat') &&
      failedIds(guardHlCancelBuild(ct([{ a: 1, o: 5001 }, { a: 0, o: 5004 }]), { open: ROWS, coin: 'ETH' })).join() === 'market-as-named' &&
      failedIds(guardHlCancelBuild(ct([{ a: 1, o: 5001 }], { f: true }), { open: ROWS, coin: 'ETH' })).join() === 'shape' &&
      failedIds(guardHlCancelBuild(buildHlCancelAction(many), { open: many, coin: 'ETH' })).includes('count') &&
      failedIds(guardHlCancelBuild(ethCancel, { open: ROWS.filter((r) => r.oid !== 5002), coin: 'ETH' })).join() === 'own-open-orders' &&
      failedIds(guardHlCancelBuild(ethCancel, { open: [], coin: 'ETH' })).join() === 'own-open-orders' &&
      guardHlCancelBuild(ethCancel, { open: ROWS, coin: 'ETH' }).valueUsd === 0,
  )

  // ── 8. The hash boundary and what the wallet reads ───────────────────────
  const nonce = 1797272155038
  const hashOf = (a: unknown) => createL1ActionHash({ action: a as Record<string, unknown>, nonce })
  // The SDK's own key order for each action, from its request schemas.
  const sdkOrder = (a: unknown) => canonicalize(OrderRequest.entries.action, a as never) as unknown
  const sdkCancel = (a: unknown) => canonicalize(CancelRequest.entries.action, a as never) as unknown
  const scrambledStop = jsonb(stop)
  check(
    'key order: a jsonb round trip really does scramble the new shapes (a trigger comes back tpsl, isMarket, triggerPx; an order r before s), and canonicalizeHlAction puts every one back, so the hash is the SDK\'s own hash of its own canonical form (limit, stop, target, cancel)',
    Object.keys((scrambledStop.orders[0].t as { trigger: object }).trigger).join() === 'tpsl,isMarket,triggerPx' && hashOf(scrambledStop) !== hashOf(stop) &&
      [limit, stop, target, shortStop, shortTarget].every((a) => hashOf(canonicalizeHlAction(jsonb(a))) === hashOf(sdkOrder(a)) && hashOf(canonicalizeHlAction(a)) === hashOf(sdkOrder(a)) && JSON.stringify(canonicalizeHlAction(jsonb(a))) === JSON.stringify(sdkOrder(a))) &&
      [ethCancel, cancelAll].every((a) => hashOf(canonicalizeHlAction(jsonb(a))) === hashOf(sdkCancel(a)) && JSON.stringify(canonicalizeHlAction(jsonb({ cancels: a.cancels.map((c) => ({ o: c.o, a: c.a })), type: 'cancel' } as unknown as HlWireCancelAction))) === JSON.stringify(sdkCancel(a))) &&
      // The SDK's canonical form is a real reordering, not an echo: it also undoes the scramble.
      JSON.stringify(sdkOrder(scrambledStop)) === JSON.stringify(sdkOrder(stop)) && JSON.stringify(sdkOrder(scrambledStop)) !== JSON.stringify(scrambledStop) && JSON.stringify(sdkOrder(stop)) === JSON.stringify(stop) && JSON.stringify(sdkCancel(ethCancel)) === JSON.stringify(ethCancel) &&
      // The old shape is untouched by the new canonical rules.
      hashOf(canonicalizeHlAction(jsonb(ioc))) === hashOf(sdkOrder(ioc)),
  )
  const from = '0x00000000000000000000000000000000000000a1'
  const consent = (action: HlWireAction, expected: { coin: string; kind?: string; isBuy?: boolean }, n = nonce) => hlConsentMessage({ from, action, nonce: n, isTestnet: false, expected })
  const lines = {
    limit: hlActionSummary(limit, { coin: 'ETH', kind: 'limit', isBuy: true }),
    stop: hlActionSummary(stop, { coin: 'ETH', kind: 'stop' }),
    target: hlActionSummary(target, { coin: 'ETH', kind: 'target' }),
    shortStop: hlActionSummary(shortStop, { coin: 'ETH', kind: 'stop' }),
    shortTarget: hlActionSummary(shortTarget, { coin: 'ETH', kind: 'target' }),
    cancel: hlActionSummary(ethCancel, { coin: 'ETH', kind: 'cancel' }),
    cancelOne: hlActionSummary(buildHlCancelAction(one.picked), { coin: 'ETH', kind: 'cancel' }),
    cancelAll: hlActionSummary(cancelAll, { coin: HL_ALL_COINS, kind: 'cancel' }),
    dex: hlActionSummary(buildHlCancelAction(tsla.picked), { coin: 'xyz:tsla', kind: 'cancel' }),
  }
  check(
    'consent (what the wallet reads): one line per action, from the action\'s own numbers: the limit\'s side, size and price; the stop\'s and the target\'s size, the direction the mark must travel, the trigger and the worst price; every order id a cancel removes',
    lines.limit === `limit order resting on Hyperliquid: buy (long) 0.0178 ETH at 1400, good until cancelled${limit.builder ? `, ${limit.builder.f / 1000}% builder fee to Pantessa on what fills` : ''}` &&
      lines.stop === 'stop order resting on Hyperliquid: sell 0.5 ETH at market when the mark falls to 1300, reduce-only, no worse than 1170' &&
      lines.target === 'target order resting on Hyperliquid: sell 0.5 ETH at market when the mark rises to 1600, reduce-only, no worse than 1440' &&
      lines.shortStop === 'stop order resting on Hyperliquid: buy 0.57 ETH at market when the mark rises to 1650, reduce-only, no worse than 1815' &&
      lines.shortTarget === 'target order resting on Hyperliquid: buy 0.57 ETH at market when the mark falls to 1350, reduce-only, no worse than 1485' &&
      lines.cancel === 'cancel 3 resting orders on ETH: oid 5001, oid 5002, oid 5003' && lines.cancelOne === 'cancel 1 resting order on ETH: oid 5001' &&
      lines.cancelAll === 'cancel 5 resting orders on your Hyperliquid account: oid 5001, oid 5002, oid 5003, oid 5004, oid 6001' && lines.dex === 'cancel 1 resting order on xyz:TSLA: oid 6001',
    JSON.stringify(lines, null, 1),
  )
  const texts = [consent(limit, { coin: 'ETH', kind: 'limit', isBuy: true }), consent(stop, { coin: 'ETH', kind: 'stop' }), consent(target, { coin: 'ETH', kind: 'target' }), consent(ethCancel, { coin: 'ETH', kind: 'cancel' }), consent(cancelAll, { coin: HL_ALL_COINS, kind: 'cancel' })]
  const oldText = consent(ioc, { coin: 'ETH', kind: 'open', isBuy: true })
  check(
    'consent: the whole text a wallet signs for a limit, a stop, a target and a cancel is pure ASCII (header, action line, footer); it carries the wallet, the network, the nonce and the action hash; the older actions keep their text byte for byte (a tab opened before a deploy still verifies)',
    texts.every((t) => ASCII.test(t) && t.startsWith(`${HL_CONSENT_HEADER_ASCII}\nAction: `) && t.includes(`\nWallet: ${from}\n`) && t.includes('\nNetwork: Mainnet\n') && t.includes(`\nNonce: ${nonce}\n`) && /\nHash: 0x[0-9a-f]{64}\n/.test(t) && t.endsWith('Nothing else, and it can never withdraw.')) &&
      texts[0].includes(`Hash: ${hashOf(sdkOrder(limit))}`) && texts[3].includes(`Hash: ${hashOf(sdkCancel(ethCancel))}`) &&
      oldText.startsWith(`${HL_CONSENT_HEADER}\nAction: buy (long) `) && oldText.includes(' IOC') && oldText.endsWith('— nothing else, and it can never withdraw.'),
    texts.find((t) => !ASCII.test(t)) ?? texts[0],
  )
  const changed = [
    consent(limit, { coin: 'ETH', kind: 'limit' }, nonce + 1),
    consent({ ...limit, orders: [{ ...o0, p: '1401' }] }, { coin: 'ETH', kind: 'limit' }),
    consent({ ...limit, orders: [{ ...o0, s: '0.0179' }] }, { coin: 'ETH', kind: 'limit' }),
    consent({ ...limit, orders: [{ ...o0, b: false }] }, { coin: 'ETH', kind: 'limit' }),
    consent({ ...limit, orders: [{ ...o0, a: 0 }] }, { coin: 'ETH', kind: 'limit' }),
    consent(tt({}, { triggerPx: '1301' }), { coin: 'ETH', kind: 'stop' }),
    consent(tt({ p: '1' }), { coin: 'ETH', kind: 'stop' }),
    consent(tt({}, { tpsl: 'tp' }), { coin: 'ETH', kind: 'stop' }),
    consent(ct([{ a: 1, o: 5001 }, { a: 1, o: 5002 }]), { coin: 'ETH', kind: 'cancel' }),
    consent(ct([{ a: 1, o: 5001 }, { a: 1, o: 5002 }, { a: 1, o: 5004 }]), { coin: 'ETH', kind: 'cancel' }),
    consent(ethCancel, { coin: 'BTC', kind: 'cancel' }),
  ]
  check(
    'consent: the text changes when ANY term changes: the nonce, the price, the size, the side, the asset, the trigger, the worst price, stop to target, one order fewer, one order swapped, the coin named. No two of them read the same',
    new Set([...texts, ...changed]).size === texts.length + changed.length,
  )
  check(
    'venue: a read the venue refused or dropped (it meters reads: "429 Too Many Requests") is told apart from a refusal with a reason, so the chat says "did not answer, nothing was built" for the first and keeps the reason for the second',
    [new Error('429 Too Many Requests - null'), new Error('fetch failed'), new Error('502 Bad Gateway'), new Error('The operation timed out'), 'socket hang up'].every((e) => hlVenueUnreadable(e)) &&
      [new Error("FOO isn't a Hyperliquid perp"), new Error('Order size rounds down to zero'), new Error('ETH has no mark price')].every((e) => !hlVenueUnreadable(e)),
  )
  // An open guard must not wave a resting order through.
  const openGuard = guardHlExecBuild({ kind: 'open', coin: 'ETH', isBuy: true }, limit as unknown as HlWireOrderAction, { markPx: 1500, assetIndex: 1, withdrawableUsd: 200, positionSzi: 0 })
  check(
    'guard (old): the market-order guard still refuses a resting order sent to it (ioc-only), so a relay that picked the wrong guard would fail closed too',
    !openGuard.ok && failedIds(openGuard).includes('ioc-only'),
  )
}

/** Signs with a key made here and thrown away, and asks the SDK to sign the
 *  same action: no network, nothing leaves the process. */
export async function hlOrdersSignPins(check: Check): Promise<void> {
  // With no wallet the build never starts: the door carries the sentence back.
  const doors = await Promise.all(
    ['Long $25 of ETH at 1400 on Hyperliquid', 'Place a stop order at 1300 on my ETH long on Hyperliquid', 'Place a target order at 1600 on my ETH long on Hyperliquid', 'Cancel all my orders on Hyperliquid'].map(async (a) => ({ a, t: await buildHlExecTurn(parseHlIntent(a)!, undefined, () => {}, a) })),
  )
  check(
    'door: with no wallet, each new sentence answers the connect door with that exact sentence to re-run, reads no venue, offers nothing to sign, and its words carry no dash (cancel says "Connect wallet to find your orders")',
    doors.every(({ a, t }) => t.connectWallet === true && t.connectAsk === a && !t.orderRequest && t.buildPath === 'native-hl-exec' && ASCII.test(t.reply.replace(/^\S+ /, ''))) && doors[3].t.connectLabel === 'Connect wallet to find your orders' && doors[0].t.connectLabel === 'Connect wallet to build the order',
    JSON.stringify(doors.map((d) => d.t.reply)),
  )
  const account = privateKeyToAccount(generatePrivateKey())
  const nonce = Date.now()
  const longSnap: HlMarketSnapshot = { ...ETH, positionSzi: 0.5 }
  const actions: HlWireAction[] = [
    buildHlLimitAction({ kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1400, notionalUsd: 25 }, ETH),
    buildHlTriggerAction({ kind: 'stop', coin: 'ETH', triggerPx: 1300 }, longSnap),
    buildHlTriggerAction({ kind: 'target', coin: 'ETH', triggerPx: 1600 }, longSnap),
    buildHlCancelAction(ROWS.filter((r) => r.assetIndex !== null)),
  ]
  let agree = true
  let detail = ''
  for (const action of actions) {
    // The SDK's own signature over ITS canonical form of the action ...
    const sdkAction = (action.type === 'cancel' ? canonicalize(CancelRequest.entries.action, action as never) : canonicalize(OrderRequest.entries.action, action as never)) as Record<string, unknown>
    const sig = await signL1Action({ wallet: account, action: sdkAction, nonce })
    const signature = `0x${sig.r.slice(2)}${sig.s.slice(2)}${sig.v.toString(16)}` as `0x${string}`
    // ... recovers the signer under OUR typed data for the action after a
    // jsonb round trip (what a job step or a stored card hands the relay).
    const td = hlActionTypedData(jsonb(action), nonce, false)
    const recovered = await recoverTypedDataAddress({ domain: td.domain as Parameters<typeof recoverTypedDataAddress>[0]['domain'], types: td.types, primaryType: td.primaryType, message: td.message, signature })
    // And our own signature over our typed data is byte-for-byte the SDK's.
    const ours = await account.signTypedData(td as Parameters<typeof account.signTypedData>[0])
    if (recovered.toLowerCase() !== account.address.toLowerCase() || ours.toLowerCase() !== signature.toLowerCase()) {
      agree = false
      detail += `${action.type} recovered ${recovered} `
    }
    // The delegated path: the consent text recovers the signer, and a consent
    // for one action never verifies for another.
    const expected = { coin: 'ETH', kind: action.type === 'cancel' ? 'cancel' : 'limit' }
    const text = hlConsentMessage({ from: account.address, action, nonce, isTestnet: false, expected })
    const consentSig = await account.signMessage({ message: text })
    const other = hlConsentMessage({ from: account.address, action: actions[(actions.indexOf(action) + 1) % actions.length], nonce, isTestnet: false, expected })
    if ((await recoverMessageAddress({ message: text, signature: consentSig })).toLowerCase() !== account.address.toLowerCase() || (await recoverMessageAddress({ message: other, signature: consentSig })).toLowerCase() === account.address.toLowerCase()) {
      agree = false
      detail += `${action.type} consent `
    }
  }
  check(
    'sign (offline, throwaway key): for a limit, a stop, a target and a cancel, the SDK\'s own signL1Action signature recovers the signer under OUR typed data (after a jsonb round trip), our signature is byte for byte the SDK\'s, and a consent signature verifies for its own action and for no other',
    agree,
    detail,
  )
}

/** One read of the venue's public info API. The venue meters reads per
 *  address (HTTP 429 with an empty body): a refused read is an error that says
 *  so, never a null that reads like an empty account. */
async function venueInfo(body: unknown): Promise<unknown> {
  const res = await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const json = res.ok ? await res.json().catch(() => null) : null
  if (json === null) throw new Error(`the venue's info API did not answer ${(body as { type?: string }).type} (HTTP ${res.status}${res.status === 429 ? ', rate limited: wait a minute and run again' : ''})`)
  return json
}

/** READ-ONLY against the venue's public info API. Stops at the guard report:
 *  the built action is never signed and never sent. */
export async function hlOrdersLivePins(check: Check): Promise<void> {
  const post = venueInfo
  const mids = (await post({ type: 'allMids' })) as Record<string, string>
  const mark = Number(mids.ETH)
  // An address nobody holds: no collateral, no position, no orders.
  const nobody = privateKeyToAccount(generatePrivateKey()).address
  const px = Math.round(mark * 0.97)
  const ask = hlLimitAsk({ coin: 'ETH', side: 'long', usd: 25, price: px })
  const turn = await buildHlExecTurn(parseHlIntent(ask)!, nobody, () => {}, ask)
  const ids = turn.guardrails ? failedIds(turn.guardrails) : ['no report']
  console.log(`   live: "${ask}" (mark ${mark}) for an empty account →\n     ${turn.reply.replace(/\n/g, ' ')}\n     checks: ${(turn.guardrails?.checks ?? []).map((c) => `${c.ok ? '+' : '-'}${c.id}`).join(' ')}`)
  check(
    'live (read-only): a limit on ETH 3% under the live mark, for an account with nothing in it, builds and stops at the guard report: every check passes but has-collateral, nothing signable is offered, and the refusal carries the deposit chip',
    !turn.orderRequest && ids.join() === 'has-collateral' && ['shape', 'asset-pinned', 'asset-market', 'gtc-only', 'opens', 'side-as-asked', 'price-as-asked', 'rests', 'price-band', 'min-notional'].every((id) => turn.guardrails!.checks.some((c) => c.id === id && c.ok)) &&
      parseHlIntent(turn.clarify?.options[0].resume ?? '')?.kind === 'deposit',
    JSON.stringify({ reply: turn.reply, ids }),
  )
  const crossPx = Math.round(mark * 1.02)
  const crossAsk = hlLimitAsk({ coin: 'ETH', side: 'long', usd: 25, price: crossPx })
  const cross = await buildHlExecTurn(parseHlIntent(crossAsk)!, nobody, () => {}, crossAsk)
  const crossChips = cross.clarify?.options ?? []
  console.log(`   live: "${crossAsk}" →\n     ${cross.reply.replace(/\n/g, ' ')}\n     chips: ${crossChips.map((c) => c.resume).join(' | ')}`)
  check(
    'live (read-only): a buy limit ABOVE the live mark is refused by name (it would fill at once), with two chips that read back: the same size at the market, and the same limit one percent under the mark',
    !cross.orderRequest && /would fill at once instead of resting/.test(cross.reply) && failedIds(cross.guardrails!).includes('rests') && cross.reply.includes(String(Number(mids.ETH)).slice(0, 2)) &&
      crossChips.length === 2 && parseHlIntent(crossChips[0].resume)?.kind === 'open' && parseHlIntent(crossChips[1].resume)?.kind === 'limit' && (parseHlIntent(crossChips[1].resume) as HlLimitIntent).limitPx < mark,
    cross.reply,
  )
  const noPos = await buildHlExecTurn(parseHlIntent('Place a stop order at 1 on my ETH long on Hyperliquid')!, nobody, () => {})
  const noOrders = await buildHlExecTurn(parseHlIntent('Cancel all my orders on Hyperliquid')!, nobody, () => {})
  const noOrder = await buildHlExecTurn(parseHlIntent('Cancel my ETH order 123456 on Hyperliquid')!, nobody, () => {})
  console.log(`   live: stop with no position → ${noPos.reply}\n   live: cancel all with nothing open → ${noOrders.reply}\n   live: cancel a stranger's id → ${noOrder.reply}`)
  check(
    'live (read-only): for an account with nothing in it, a stop order says there is no position, cancel-all says nothing is resting, and a cancel by id says the id is not one of its open orders. None offers anything to sign',
    !noPos.orderRequest && /No open ETH position on Hyperliquid/.test(noPos.reply) && !noOrders.orderRequest && /no orders resting on Hyperliquid, so there is nothing to cancel/.test(noOrders.reply) && !noOrder.orderRequest && /Order 123456 is not one of your open orders/.test(noOrder.reply),
    JSON.stringify([noPos.reply, noOrders.reply, noOrder.reply]),
  )
  check('live (read-only): the wallet-less ask answers the connect door with the sentence to re-run', (await buildHlExecTurn(parseHlIntent(ask)!, undefined, () => {}, ask)).connectAsk === ask && (await buildHlExecTurn(parseHlIntent('Cancel all my orders on Hyperliquid')!, undefined, () => {})).connectAsk === 'Cancel all my orders on Hyperliquid')

  // A PUBLIC account, found at run time on the venue's own tape (never
  // written down here): a build for it can be read and can never be signed.
  const ethAsset = ((await post({ type: 'meta' })) as { universe: { name: string }[] }).universe.findIndex((u) => u.name === 'ETH')
  const tape = (await post({ type: 'recentTrades', coin: 'ETH' })) as { users: string[] }[]
  const users = [...new Set(tape.flatMap((t) => t.users))].slice(0, 8)
  let stopBuilt = false
  let cancelBuilt = false
  let limitBuilt = false
  for (const user of users) {
    if (stopBuilt && cancelBuilt && limitBuilt) break
    if (!stopBuilt || !limitBuilt) {
      const state = (await post({ type: 'clearinghouseState', user })) as { withdrawable: string; assetPositions: { position: { coin: string; szi: string } }[] }
      if (!limitBuilt && Number(state.withdrawable) >= 50) {
        const built = await buildHlExecTurn(parseHlIntent(ask)!, user, () => {}, ask)
        const action = (built.orderRequest as { hl?: { action?: HlWireLimitOrderAction; feeApproval?: unknown; pre?: unknown } } | undefined)?.hl
        if (action?.action) {
          limitBuilt = true
          console.log(`   live: "${ask}" for a public account with free collateral →\n     ${built.reply}\n     action: ${JSON.stringify(action.action)}${action.pre ? ' (+ a leverage step)' : ''}${action.feeApproval ? ' (+ a fee-cap approval)' : ''}`)
          check(
            'live (read-only): the same limit for a public account that HAS free collateral builds whole: one Gtc order on ETH\'s live id, a buy at the asked price under the live mark, not reduce-only, and the guard passes. It is never signed',
            built.guardrails?.ok === true && hlActionShape(action.action) === 'gtc' && action.action.orders[0].a === ethAsset && action.action.orders[0].b === true && Number(action.action.orders[0].p) === px && action.action.orders[0].r === false && /rests on Hyperliquid's book/.test(built.reply),
            built.reply,
          )
        }
      }
    }
    if (!stopBuilt) {
      const state = (await post({ type: 'clearinghouseState', user })) as { assetPositions: { position: { coin: string; szi: string } }[] }
      const pos = state.assetPositions.find((p) => p.position.coin === 'ETH' && Number(p.position.szi) !== 0)
      if (pos) {
        const long = Number(pos.position.szi) > 0
        const stopPx = Math.round(mark * (long ? 0.9 : 1.1))
        const sentence = hlStopOrderAsk({ coin: 'ETH', side: long ? 'long' : 'short', price: stopPx })
        const built = await buildHlExecTurn(parseHlIntent(sentence)!, user, () => {}, sentence)
        const order = (built.orderRequest as { hl?: { action?: HlWireTriggerOrderAction } } | undefined)?.hl?.action?.orders[0]
        console.log(`   live: "${sentence}" for a public account holding ${pos.position.szi} ETH →\n     ${built.reply}\n     action: ${JSON.stringify((built.orderRequest as { hl?: { action?: unknown } } | undefined)?.hl?.action)}`)
        stopBuilt = true
        check(
          'live (read-only): a stop order for a public account\'s real ETH position builds: reduce-only, the position\'s whole size, the opposite side, a market trigger 10% from the mark, and the guard passes. It is never signed',
          !!order && built.guardrails?.ok === true && order.r === true && order.b === !long && Number(order.s) === Math.abs(Number(pos.position.szi)) && order.t.trigger.isMarket === true && order.t.trigger.tpsl === 'sl' && Number(order.t.trigger.triggerPx) === stopPx,
          built.reply,
        )
      }
    }
    if (!cancelBuilt) {
      const open = (await post({ type: 'frontendOpenOrders', user })) as { coin: string; oid: number }[]
      const ethOrders = open.filter((o) => o.coin === 'ETH')
      if (ethOrders.length >= 1 && ethOrders.length <= 30) {
        const built = await buildHlExecTurn(parseHlIntent('Cancel all my ETH orders on Hyperliquid')!, user, () => {})
        const action = (built.orderRequest as { hl?: { action?: HlWireCancelAction } } | undefined)?.hl?.action
        console.log(`   live: "Cancel all my ETH orders on Hyperliquid" for a public account with ${ethOrders.length} resting →\n     ${built.reply.replace(/\n/g, '\n     ')}`)
        if (action) {
          cancelBuilt = true
          check(
            'live (read-only): cancel-all on ETH for a public account with resting orders builds one cancel naming orders that account really has open, on ETH\'s live asset id, and the guard passes. It is never signed',
            // (A market maker replaces its orders several times a second, so the ids are not
            // compared with the read above: the build made its own read, and its guard held
            // every pair to it.)
            built.guardrails?.ok === true && action.cancels.length > 0 && action.cancels.every((c) => c.a === ethAsset && Number.isSafeInteger(c.o)) && built.guardrails.checks.some((c) => c.id === 'own-open-orders' && c.ok),
            built.reply,
          )
        }
      }
    }
  }
  if (!limitBuilt) console.log('   live: no public account on the ETH tape showed $50 of free collateral just now, so the whole limit build was not shown (not a failure)')
  if (!stopBuilt) console.log('   live: no public account on the ETH tape held an ETH position just now, so the stop build was not shown (not a failure)')
  if (!cancelBuilt) console.log('   live: no public account on the ETH tape had 1 to 30 resting ETH orders just now, so the cancel build was not shown (not a failure)')
}

/** Over HTTP against a running server (BASE): the chat turn, and the relay's
 *  refusals. Every action sent to the relay is one it must refuse BEFORE the
 *  venue: the signer is a key made here, with no collateral, position or order. */
export async function hlOrdersServedPins(check: Check, base: string): Promise<void> {
  const account = privateKeyToAccount(generatePrivateKey())
  const servers = await fetch(`${base}/api/servers?free=1`).then((r) => r.json() as Promise<{ slug: string; endpoint: string | null }[]>).catch(() => [])
  const hlRow = servers.find((s) => s.slug === 'hyperliquid-free')
  const chat = (message: string, wallet?: string) =>
    fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-yf-no-ask-log': '1', 'x-yf-internal-run': '1' },
      body: JSON.stringify({ message, activeServers: hlRow ? [hlRow] : [], history: [], ...(wallet ? { walletAddress: wallet } : {}) }),
    }).then((r) => r.json() as Promise<Record<string, unknown>>)
  const sentences = [
    hlLimitAsk({ coin: 'ETH', side: 'long', usd: 25, price: 1 }),
    hlLimitAsk({ coin: 'BTC', side: 'short', usd: 50, price: 9_000_000, leverage: 3 }),
    hlStopOrderAsk({ coin: 'ETH', side: 'long', price: 1 }),
    hlTargetOrderAsk({ coin: 'ETH', side: 'long', price: 9_000_000 }),
    hlCancelOrderAsk({ coin: 'ETH', oid: 123456 }),
    hlCancelAllAsk({ coin: 'ETH' }),
    hlCancelAllAsk(),
  ]
  const doors = await Promise.all(sentences.map((s) => chat(s)))
  check(
    'served (chat): every sentence lib/hl-asks composes is claimed by the Hyperliquid order layer on the real route (no earlier layer takes it: not the Guardian, not DCA, not the jobs compiler, not the planner), and with no wallet it answers the connect door carrying that exact sentence',
    !!hlRow && doors.every((d, i) => d.buildPath === 'native-hl-exec' && d.connectWallet === true && d.connectAsk === sentences[i]),
    JSON.stringify(doors.map((d) => [d.buildPath, d.connectAsk, String(d.reply).slice(0, 60)])),
  )
  const built = await Promise.all([chat(sentences[2], account.address), chat(sentences[6], account.address), chat(sentences[4], account.address), chat(sentences[0], account.address)])
  check(
    'served (chat): with a wallet that holds nothing, the same route refuses by name and offers nothing to sign: no ETH position for the stop order, nothing resting for cancel-all, the order id is not open, and a limit 99% under the mark is "usually a typo"',
    built.every((b) => b.buildPath === 'native-hl-exec' && !b.orderRequest) && /No open ETH position/.test(String(built[0].reply)) && /nothing to cancel/.test(String(built[1].reply)) && /Order 123456 is not one of your open orders/.test(String(built[2].reply)) && /usually a typo/.test(String(built[3].reply)),
    JSON.stringify(built.map((b) => String(b.reply).slice(0, 140))),
  )

  // The relay. Direct mode: the throwaway key signs our typed data itself.
  const submit = async (action: unknown, expected: Record<string, unknown>, opts: { nonce?: number; signer?: typeof account; mode?: 'delegated' } = {}) => {
    const nonce = opts.nonce ?? Date.now()
    const signer = opts.signer ?? account
    const td = hlActionTypedData(action as HlWireAction, nonce, false)
    const body: Record<string, unknown> = { action, nonce, from: account.address, expected }
    if (opts.mode === 'delegated') {
      body.mode = 'delegated'
      body.consentSignature = await signer.signMessage({ message: hlConsentMessage({ from: account.address, action: action as HlWireAction, nonce, isTestnet: false, expected: expected as { coin: string } }) })
    } else body.signature = await signer.signTypedData(td as Parameters<typeof signer.signTypedData>[0])
    const res = await fetch(`${base}/api/hl/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: res.status, body: (await res.json().catch(() => ({}))) as { error?: string; code?: string } }
  }
  const mids = (await venueInfo({ type: 'allMids' })) as Record<string, string>
  const mark = Number(mids.ETH)
  const snap: HlMarketSnapshot = { ...ETH, markPx: mark }
  const limit = buildHlLimitAction({ kind: 'limit', coin: 'ETH', isBuy: true, limitPx: Math.round(mark * 0.97), notionalUsd: 25 }, snap)
  const stop = buildHlTriggerAction({ kind: 'stop', coin: 'ETH', triggerPx: Math.round(mark * 0.9) }, { ...snap, positionSzi: 0.5 })
  const cancel: HlWireCancelAction = { type: 'cancel', cancels: [{ a: 1, o: 123456 }] }
  const stranger = privateKeyToAccount(generatePrivateKey())
  const r = {
    limitNoCollateral: await submit(limit, { coin: 'ETH', kind: 'limit', isBuy: true }),
    limitAsOpen: await submit(limit, { coin: 'ETH', kind: 'open', isBuy: true }),
    limitCrossing: await submit({ ...limit, orders: [{ ...limit.orders[0], p: String(Math.round(mark * 1.02)) }] }, { coin: 'ETH', kind: 'limit', isBuy: true }),
    limitPostOnly: await submit({ ...limit, orders: [{ ...limit.orders[0], t: { limit: { tif: 'Alo' } } }] }, { coin: 'ETH', kind: 'limit', isBuy: true }),
    limitCloid: await submit({ ...limit, orders: [{ ...limit.orders[0], c: '0x00000000000000000000000000000001' }] }, { coin: 'ETH', kind: 'limit', isBuy: true }),
    limitWrongCoin: await submit(limit, { coin: 'BTC', kind: 'limit', isBuy: true }),
    stopNoPosition: await submit(stop, { coin: 'ETH', kind: 'stop' }),
    stopAsClose: await submit(stop, { coin: 'ETH', kind: 'close' }),
    stopAsTarget: await submit(stop, { coin: 'ETH', kind: 'target' }),
    cancelStranger: await submit(cancel, { coin: 'ETH', kind: 'cancel' }),
    cancelAllStranger: await submit(cancel, { coin: HL_ALL_COINS, kind: 'cancel' }),
    cancelFast: await submit({ ...cancel, f: true }, { coin: 'ETH', kind: 'cancel' }),
    cancelAsOpen: await submit(cancel, { coin: 'ETH', kind: 'open' }),
    unknownKind: await submit(limit, { coin: 'ETH', kind: 'withdraw' }),
    unknownType: await submit({ type: 'usdSend', destination: stranger.address, amount: '1' }, { coin: 'ETH', kind: 'open' }),
    modify: await submit({ type: 'modify', oid: 123456, order: limit.orders[0] }, { coin: 'ETH', kind: 'limit' }),
    wrongSigner: await submit(limit, { coin: 'ETH', kind: 'limit', isBuy: true }, { signer: stranger }),
    stale: await submit(limit, { coin: 'ETH', kind: 'limit', isBuy: true }, { nonce: Date.now() - 10 * 60_000 }),
    delegatedNoAgent: await submit(cancel, { coin: 'ETH', kind: 'cancel' }, { mode: 'delegated' }),
    delegatedStranger: await submit(cancel, { coin: 'ETH', kind: 'cancel' }, { mode: 'delegated', signer: stranger }),
  }
  const is = (x: { status: number; body: { error?: string } }, status: number, re: RegExp) => x.status === status && re.test(x.body.error ?? '')
  check(
    'served (relay): each new action is re-guarded against the LIVE venue before anything is relayed. For a key made in this test: a limit with no collateral → 403; a limit priced through the mark → 403 (it would fill at once); a stop with no position → 403; a cancel of an order that is not the signer\'s → 403, for one coin and for every coin',
    is(r.limitNoCollateral, 403, /No free collateral/) && is(r.limitCrossing, 403, /would fill at once/) && is(r.stopNoPosition, 403, /No open ETH position/) && is(r.cancelStranger, 403, /not one of your open orders/) && is(r.cancelAllStranger, 403, /not one of your open orders/) && is(r.limitWrongCoin, 403, /Order asset 1 is not BTC's live id/),
    JSON.stringify({ a: r.limitNoCollateral, b: r.limitCrossing, c: r.stopNoPosition, d: r.cancelStranger, e: r.cancelAllStranger, f: r.limitWrongCoin }),
  )
  check(
    'served (relay): an action must be the shape its caller says it is, and one this layer builds: a limit sent as an "open", a stop sent as a "close" or as a "target", a cancel sent as an "open" → 403; post-only, a client order id, a fast cancel, a transfer, a modify → 403 "not an action Pantessa builds"; an unknown kind → 400',
    is(r.limitAsOpen, 403, /not the open it was sent as/) && is(r.stopAsClose, 403, /not the close it was sent as/) && is(r.stopAsTarget, 403, /not the target order asked for/) && is(r.cancelAsOpen, 403, /not the open it was sent as/) &&
      is(r.limitPostOnly, 403, /not an action Pantessa builds/) && is(r.limitCloid, 403, /not an action Pantessa builds/) && is(r.cancelFast, 403, /not an action Pantessa builds/) && is(r.unknownType, 403, /not an action Pantessa builds/) && is(r.modify, 403, /not an action Pantessa builds/) &&
      is(r.unknownKind, 400, /expected\.kind must be/),
    JSON.stringify({ a: r.limitAsOpen, b: r.stopAsClose, c: r.stopAsTarget, d: r.cancelAsOpen, e: r.limitPostOnly, f: r.limitCloid, g: r.cancelFast, h: r.unknownType, i: r.modify, j: r.unknownKind }),
  )
  check(
    'served (relay): the signature still gates everything: a stranger\'s signature → 403; a stale nonce → 400; a delegated consent from a stranger → 403; a valid consent with no approved agent → 409 delegation-required (the cancel never reaches the guard, let alone the venue)',
    is(r.wrongSigner, 403, /recovers to a different wallet/) && is(r.stale, 400, /stale/) && is(r.delegatedStranger, 403, /Consent recovers to a different wallet/) && r.delegatedNoAgent.status === 409 && r.delegatedNoAgent.body.code === 'delegation-required',
    JSON.stringify({ a: r.wrongSigner, b: r.stale, c: r.delegatedStranger, d: r.delegatedNoAgent }),
  )
}

// ── Round 2: the security review's findings, each pinned ───────────────────
export function hlOrdersReviewPins(check: Check): void {
  const near = hlRestingNearMiss
  const unread = (a: string, reason: string): boolean => parseHlIntent(a) === null && near(a)?.reason === reason && near(a)?.options.length === 0 && /nothing was built/.test(near(a)?.reply ?? '') && !/["\u201c]/.test(near(a)?.reply ?? '')
  const M1 = [
    'long $25 of eth below 1300 on hl', 'long $25 of eth under 1300 on hyperliquid', 'long $25 of eth at around 1300 on hl', 'long $25 of eth at ~1300 on hl', 'long $25 of eth @ ~1300 on hl',
    'long $25 of eth once it reaches 1300 on hyperliquid', 'long $25 of eth 1300 on hl', 'long $25 of eth for 1300 on hl', 'long $25 of eth price 1300 on hl', 'long $500 of eth below 1300 on hyperliquid',
    'long $25 of eth near 1300 on hl', 'long $25 of eth about 1300 on hl', 'long $25 of eth above 1300 on hl', 'long $25 of eth over 1300 on hl', 'long $25 of eth until 1300 on hl', 'long eth 1300 on hl', '3x long $25 of eth 1300',
  ]
  check(
    'M1: a number the grammar did not read is never dropped. Every sentence the review listed ("below 1300", "under 1300", "at around 1300", "at ~1300", "@ ~1300", "once it reaches 1300", a bare "1300", "for 1300", "price 1300") is NOT read, and is answered "I did not read the price in that" with no chip at all',
    M1.every((a) => unread(a, 'price-unread') && /I did not read the price in that/.test(near(a)!.reply)),
    M1.filter((a) => !unread(a, 'price-unread')).join(' | '),
  )
  check(
    'M1: a condition with no number in it ("near the low", "once it dips", "if it drops", "when it hits 1300") is not read either and is named; an auto trade sentence is left to its own layer',
    ['long $25 of eth near the low on hl', 'long $25 of eth once it dips on hyperliquid', 'long $25 of eth when it hits 1300 on hl', 'long $25 of eth if it drops to 1300 on hyperliquid'].every((a) => unread(a, 'condition-unread')) &&
      parseHlIntent('auto long $25 of eth when it hits 1300 on hl') === null && near('auto long $25 of eth when it hits 1300 on hl') === null,
  )
  check(
    'M1: the limit reads the WHOLE sentence or none of it. A second condition after the price ("... at 1400 on hyperliquid once it reaches 1500", "... at 1400 on hl below 1300"), or a word it does not know ("tomorrow"), is nothing, never a plain limit at 1400',
    ['long $25 of eth at 1400 on hyperliquid once it reaches 1500', 'long $25 of eth at 1400 on hl below 1300'].every((a) => unread(a, 'price-unread')) &&
      parseHlIntent('long $25 of eth at 1400 on hl tomorrow') === null && parseHlIntent('long $25 of eth at 1400 on hl 1300') === null,
  )
  const plain: [string, unknown][] = [
    ['long $25 of eth on hl', { kind: 'open', coin: 'ETH', isBuy: true, notionalUsd: 25 }],
    ['3x long $25 of eth', { kind: 'open', coin: 'ETH', isBuy: true, notionalUsd: 25, leverage: 3 }],
    ['long 0.01 eth on hyperliquid', { kind: 'open', coin: 'ETH', isBuy: true, sizeUnits: 0.01 }],
    ['long $25 of near on hyperliquid', { kind: 'open', coin: 'NEAR', isBuy: true, notionalUsd: 25 }],
    ['3x long near on hyperliquid', { kind: 'open-unsized', coin: 'NEAR', isBuy: true, leverage: 3 }],
    ['long about $20 of hype on hl', { kind: 'open', coin: 'HYPE', isBuy: true, notionalUsd: 20 }],
    ['long $25 of eth at 5x on hyperliquid', { kind: 'open', coin: 'ETH', isBuy: true, notionalUsd: 25, leverage: 5 }],
    ['long hype x2 with $20', { kind: 'open', coin: 'HYPE', isBuy: true, notionalUsd: 20, leverage: 2 }],
    ['Buy $20 worth of HYPE and open a 2x long position on Hyperliquid perpetuals', { kind: 'open', coin: 'HYPE', isBuy: true, notionalUsd: 20, leverage: 2 }],
    ['long $25 of xyz:SP500 on hyperliquid', { kind: 'open', coin: 'xyz:SP500', isBuy: true, notionalUsd: 25 }],
    ['long eth on hl', { kind: 'open-unsized', coin: 'ETH', isBuy: true }],
    ['long $1,250 of eth on hl', { kind: 'open', coin: 'ETH', isBuy: true, notionalUsd: 1250 }],
    ['long 1,000 doge on hl', { kind: 'open', coin: 'DOGE', isBuy: true, sizeUnits: 1000 }],
    ['Long $25 of ETH at 1400 on Hyperliquid', { kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1400, notionalUsd: 25 }],
    ['can you please long $25 of eth at 1400 on hl', { kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1400, notionalUsd: 25 }],
    ['long $1,250.50 of eth at 1,400 on hl', { kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1400, notionalUsd: 1250.5 }],
  ]
  check(
    'M1: the plain shapes still read exactly as before: a dollar size, a unit size, leading and trailing leverage, the planner\'s own chip, a builder-dex coin, the unsized open, NEAR as a coin, "about $20" as a size, a thousands comma, and the limit',
    plain.every(([a, want]) => same(parseHlIntent(a), want)),
    plain.filter(([a, want]) => !same(parseHlIntent(a), want)).map(([a]) => `${a} -> ${JSON.stringify(parseHlIntent(a))}`).join(' | '),
  )
  const M3 = ['long $12,50 of eth on hl', 'long $12,5 of eth on hyperliquid', 'long $12,50 of eth at 1400 on hl', 'short $7,5 of btc at 120000 on hl', 'long $25k of eth on hl', 'long $2.5k of eth on hl', 'long $1m of eth on hl', 'long $25 of eth at 13,00 on hl']
  check(
    'M3: a comma is a thousands separator only. "$12,50", "$12,5" and "$7,5" are unreadable (never 1250, 125 or 75), a k or m suffix on a size is never guessed, a price written "13,00" is unreadable; each is refused BY NAME (the figure as typed is in the answer) with no chip. A price with a k suffix ("at 100k") is not read',
    M3.every((a) => unread(a, 'amount-unread')) &&
      /\$12,50/.test(near('long $12,50 of eth on hl')!.reply) && /\$25k/.test(near('long $25k of eth on hl')!.reply) && /13,00/.test(near('long $25 of eth at 13,00 on hl')!.reply) &&
      unread('long $25 of eth at 100k on hl', 'price-unread') && /100k/.test(near('long $25 of eth at 100k on hl')!.reply),
    M3.filter((a) => !unread(a, 'amount-unread')).map((a) => `${a} -> ${JSON.stringify(parseHlIntent(a))} ${near(a)?.reason}`).join(' | '),
  )
  check(
    'N6: a "don\'t" builds nothing and is answered as one; a question builds nothing and is left to the layers that answer questions',
    ["don't long $25 of eth at 1300 on hl", "don't long $25 of eth on hl", 'do not short $50 of btc on hyperliquid', 'never long $25 of eth on hl'].every((a) => unread(a, 'negated')) &&
      ['should i long $25 of eth at 1300 on hl?', 'should i long $25 of eth on hl?', 'what is a 2x long?'].every((a) => parseHlIntent(a) === null && near(a) === null),
  )
  const partial = near('place a stop order at 1300 on my eth long on hl for 0.5 eth')
  const bracket = near('long $25 of eth on hyperliquid with a stop order at 1300 and a target order at 1600')
  check(
    'L8: a stop on PART of a position held ("place a stop order at 1300 on my eth long on hl for 0.5 eth") is never answered with a new position: it says a partial stop is not built and offers only the whole-position stop. The bracket answer (open first, then each order) is kept for a sentence that opens one',
    partial?.reason === 'partial-trigger' && /part of a position is not built yet/.test(partial.reply) && partial.options.length === 1 && same(parseHlIntent(partial.options[0].resume), { kind: 'stop', coin: 'ETH', triggerPx: 1300, side: 'long' }) &&
      partial.options.every((o) => parseHlIntent(o.resume)?.kind !== 'open') && near('set a target order at 1600 on my eth position on hl for half')?.reason === 'partial-trigger' &&
      bracket?.reason === 'bracket' && bracket.options.length === 3,
    JSON.stringify(partial),
  )

  // ── The relay's gate ──
  const relaySrc = readFileSync(new URL('../app/api/hl/submit/route.ts', import.meta.url), 'utf8')
  const at = (needle: string): number => relaySrc.indexOf(needle)
  const protoTypes = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']
  const noThrow = (fn: () => unknown): boolean => {
    try {
      fn()
      return true
    } catch {
      return false
    }
  }
  check(
    'L5: an action type named like an object method (constructor, __proto__, toString, hasOwnProperty, valueOf) is an unknown shape and never an exception in canonicalizeHlAction; a transfer, a withdrawal and a modify are unknown shapes; and the relay asks hlActionShape BEFORE it derives typed data or consent text, so an unknown action is a clean refusal, never a 500',
    protoTypes.every((t) => noThrow(() => canonicalizeHlAction({ type: t } as unknown as HlWireAction)) && hlActionShape(JSON.parse(`{"type":"${t}"}`)) === null) &&
      noThrow(() => canonicalizeHlAction('order' as unknown as HlWireAction)) && noThrow(() => canonicalizeHlAction([1] as unknown as HlWireAction)) &&
      ['usdSend', 'withdraw3', 'modify', 'batchModify', 'twapOrder'].every((t) => hlActionShape({ type: t, orders: [] }) === null) &&
      at('const shape = hlActionShape(action)') > 0 && at('const shape = hlActionShape(action)') < at('const typedData = hlActionTypedData(action as HlWireAction') && at('const shape = hlActionShape(action)') < at('const consent = hlConsentMessage({'),
  )
  check(
    'L2: expected.coin is a ticker, an optional builder-dex prefix, or the all-coins mark. A coin padded with newlines (the review\'s case), a space, a tab, U+FEFF, U+2028 or a zero-width space is refused by the relay before any text is built from it; every real name passes',
    ['ETH\n\n\n\n\n\n\n\n\n\n\n\n', 'ETH ', ' ETH', 'ET H', 'ETH\t', 'ETH\ufeff', 'ETH\u2028', 'E\u200bTH', 'ETH\r', '', 'xyz: TSLA', 'xyz:TSLA:1', 'ETH, reduce-only', 'A'.repeat(13), 42, null, undefined].every((c) => !hlExpectedCoinOk(c)) &&
      ['ETH', 'kPEPE', 'S', 'W', 'ME', 'xyz:SP500', 'xyz:TSLA', 'eth', HL_ALL_COINS].every((c) => hlExpectedCoinOk(c)) &&
      at('if (!hlExpectedCoinOk(expected.coin))') > 0 && at('if (!hlExpectedCoinOk(expected.coin))') < at('const consent = hlConsentMessage({'),
  )
  const wire = (p: string, sz: string) => ({ type: 'order', orders: [{ a: 1, b: true, p, s: sz, r: false, t: { limit: { tif: 'Gtc' } } }], grouping: 'na' })
  check(
    'L6: a price or a size on the wire is in the one spelling the SDK emits. "1400.0", "01400", "0.010", "1400.", ".5", "1e3" and "0" are not a shape this layer builds; "1400", "0.01", "1400.5" and "0.000012" are',
    [['1400.0', '0.01'], ['01400', '0.01'], ['1400', '0.010'], ['1400.', '0.01'], ['1400', '.5'], ['1e3', '0.01'], ['1400', '0'], ['0.0', '0.01'], ['1400', '00.5']].every(([px, sz]) => hlActionShape(wire(px, sz)) === null) &&
      [['1400', '0.01'], ['1400.5', '10'], ['0.000012', '1000'], ['100000', '0.00001']].every(([px, sz]) => hlActionShape(wire(px, sz)) === 'gtc'),
  )

  // ── Triggers: the venue's mark, a minimum gap, the worst price ──
  const held: HlMarketSnapshot = { ...ETH, positionSzi: 0.5 }
  const tctx = (over: Record<string, unknown> = {}) => ({ markPx: 1450, assetIndex: 1, positionSzi: 0.5, szDecimals: 4, ...over })
  const stopAt = (px: number) => buildHlTriggerAction({ kind: 'stop', coin: 'ETH', triggerPx: px }, held)
  const hair = guardHlTriggerBuild({ coin: 'ETH', kind: 'stop' }, stopAt(1449.9), tctx())
  check(
    `L1: a stop or a target must sit at least ${HL_TRIGGER_MIN_AWAY * 100}% from the mark, and the refusal says the figure. The review's case (a stop at 1449.9 with the mark at 1450, 0.007% away) is refused; 0.14% away passes; the same for a target above the mark`,
    HL_TRIGGER_MIN_AWAY === 0.001 && !hair.ok && same(failedIds(hair), ['trigger-gap']) && /0\.1% of the mark 1450/.test(hair.checks.find((c) => c.id === 'trigger-gap')!.note) &&
      guardHlTriggerBuild({ coin: 'ETH', kind: 'stop' }, stopAt(1448), tctx()).ok &&
      same(failedIds(guardHlTriggerBuild({ coin: 'ETH', kind: 'target' }, buildHlTriggerAction({ kind: 'target', coin: 'ETH', triggerPx: 1450.5 }, held), tctx())), ['trigger-gap']) &&
      guardHlTriggerBuild({ coin: 'ETH', kind: 'target' }, buildHlTriggerAction({ kind: 'target', coin: 'ETH', triggerPx: 1460 }, held), tctx()).ok,
    JSON.stringify(failedIds(hair)),
  )
  const answer = [{ universe: [{ name: 'BTC' }, { name: 'ETH' }] }, [{ markPx: '98000.5', midPx: '98001' }, { markPx: '1290.4', midPx: '1500.2' }]]
  check(
    'L1: the trigger check reads the venue\'s MARK price, not the book\'s mid. With the mid at 1500 and the mark at 1290.4, a stop at 1300 on a long is refused (it would fire at once) though it sits under the mid; a mark that was not read refuses; the mark is taken by the market\'s own name from metaAndAssetCtxs; build and relay both ask the snapshot for it',
    hlVenueMarkOf(answer, 'ETH') === 1290.4 && hlVenueMarkOf(answer, 'BTC') === 98000.5 && Number.isNaN(hlVenueMarkOf(answer, 'SOL')) && Number.isNaN(hlVenueMarkOf(null, 'ETH')) && Number.isNaN(hlVenueMarkOf([{ universe: [{ name: 'ETH' }] }, [{}]], 'ETH')) &&
      failedIds(guardHlTriggerBuild({ coin: 'ETH', kind: 'stop' }, stopAt(1300), tctx({ markPx: hlVenueMarkOf(answer, 'ETH') }))).includes('trigger-side') &&
      guardHlTriggerBuild({ coin: 'ETH', kind: 'stop' }, stopAt(1300), tctx({ markPx: 1500 })).ok &&
      failedIds(guardHlTriggerBuild({ coin: 'ETH', kind: 'stop' }, stopAt(1300), tctx({ markPx: NaN }))).includes('mark-read') &&
      /venueMark: kind === 'stop' \|\| kind === 'target'/.test(relaySrc) && /markPx: snap\.venueMarkPx \?\? NaN/.test(relaySrc) &&
      /fetchHlSnapshot\(intent\.coin, wallet, isTestnet, undefined, \{ venueMark: true \}\)/.test(readFileSync(new URL('../lib/hl-orders.ts', import.meta.url), 'utf8')),
  )
  const tiny: HlMarketSnapshot = { ...ETH, szDecimals: 0, positionSzi: 100000 }
  const tinyCtx = { markPx: 0.0000135, assetIndex: 1, positionSzi: 100000, szDecimals: 0 }
  const tinyStop = buildHlTriggerAction({ kind: 'stop', coin: 'ETH', triggerPx: 0.000012 }, tiny)
  const nudged = JSON.parse(JSON.stringify(stopAt(1300))) as HlWireTriggerOrderAction
  nudged.orders[0].p = '1171'
  check(
    'L9: the worst price is pinned to the venue\'s own spelling of "the trigger shaded 10%", exactly. A stop at 0.000012 on a market with whole-unit sizes (worst price 0.000011) passes its own guard; a worst price one unit off on ETH (1171 for 1170), or "anything", is still refused',
    tinyStop.orders[0].p === '0.000011' && guardHlTriggerBuild({ coin: 'ETH', kind: 'stop' }, tinyStop, tinyCtx).ok &&
      stopAt(1300).orders[0].p === '1170' && guardHlTriggerBuild({ coin: 'ETH', kind: 'stop' }, stopAt(1300), tctx()).ok && same(failedIds(guardHlTriggerBuild({ coin: 'ETH', kind: 'stop' }, nudged, tctx())), ['worst-price']),
    JSON.stringify([tinyStop.orders[0], failedIds(guardHlTriggerBuild({ coin: 'ETH', kind: 'stop' }, tinyStop, tinyCtx))]),
  )

  // ── What a person reads ──
  const withFee = buildHlLimitAction({ kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1400, notionalUsd: 25 }, ETH, { builderFee: true })
  const noFee = buildHlLimitAction({ kind: 'limit', coin: 'ETH', isBuy: true, limitPx: 1400, notionalUsd: 25 }, ETH, { builderFee: false })
  const feeLine = hlActionSummary(withFee, { coin: 'ETH', kind: 'limit', isBuy: true })
  const plainLine = hlActionSummary(noFee, { coin: 'ETH', kind: 'limit', isBuy: true })
  const foreign = { ...withFee, builder: { b: `0x${'ab'.repeat(20)}`, f: 50 } } as HlWireLimitOrderAction
  check(
    'L3: the limit\'s signed line names the builder fee when, and only when, the action carries one, from the action\'s own numbers (100 tenths of a basis point reads 0.1%), in ASCII; with no fee on the action the line says nothing about a fee; another recipient or rate is printed as it is, never as ours; the older market lines are untouched',
    (HL_BUILDER_FEE_TENTH_BPS > 0
      ? withFee.builder?.f === HL_BUILDER_FEE_TENTH_BPS && feeLine === `limit order resting on Hyperliquid: buy (long) 0.0178 ETH at 1400, good until cancelled, ${HL_BUILDER_FEE_TENTH_BPS / 1000}% builder fee to Pantessa on what fills`
      : withFee.builder === undefined) &&
      plainLine === 'limit order resting on Hyperliquid: buy (long) 0.0178 ETH at 1400, good until cancelled' && noFee.builder === undefined &&
      /, 0\.05% builder fee to 0x(?:ab){20} on what fills$/.test(hlActionSummary(foreign, { coin: 'ETH', kind: 'limit', isBuy: true })) &&
      ASCII.test(feeLine) && ASCII.test(hlConsentMessage({ from: `0x${'11'.repeat(20)}`, action: withFee, nonce: 1, isTestnet: false, expected: { coin: 'ETH', kind: 'limit', isBuy: true } })),
    JSON.stringify([feeLine, plainLine]),
  )
  const hlOrders = readFileSync(new URL('../lib/hl-orders.ts', import.meta.url), 'utf8')
  check(
    'L4: the cancel card lists EVERY order it cancels, each with what it is (side, size, price or trigger, id): no "and N more"',
    /const lines = pick\.picked\.map\(\(r\) => `- \$\{hlOpenOrderLine\(r\)\}`\)/.test(hlOrders) && !/and \$\{n - 8\} more/.test(hlOrders) && !/picked\.slice\(0, 8\)/.test(hlOrders),
  )
  check(
    'M4: a frozen account (kill switch on) that sends a cancel is told the truth: the switch is on, the cancel was NOT sent, orders already resting on Hyperliquid stay live and can still fill, and the two ways out (Hyperliquid\'s own site, or lift the switch). The freeze itself is unchanged: the relay still refuses',
    ASCII.test(HL_FROZEN_CANCEL_ERROR) && /kill switch is ON/.test(HL_FROZEN_CANCEL_ERROR) && /did not send this cancel/.test(HL_FROZEN_CANCEL_ERROR) && /resting on Hyperliquid stay live/.test(HL_FROZEN_CANCEL_ERROR) && /Hyperliquid's own site/.test(HL_FROZEN_CANCEL_ERROR) && /lift the kill switch/.test(HL_FROZEN_CANCEL_ERROR) &&
      /kind === 'cancel' \? HL_FROZEN_CANCEL_ERROR :/.test(relaySrc) && /if \(grant\?\.paused\) \{[\s\S]{0,700}status: 403/.test(relaySrc),
  )
  check(
    'L7: the relay wears the same hourly per-IP fence as the delegation route (bumpAndCheckBrokerCall), placed after the signer is recovered and before any venue read',
    at('await bumpAndCheckBrokerCall(clientIpFrom(req.headers))') > at('Signature recovers to a different wallet than `from`.') && at('await bumpAndCheckBrokerCall(clientIpFrom(req.headers))') > at('Consent recovers to a different wallet') &&
      at('await bumpAndCheckBrokerCall(clientIpFrom(req.headers))') < at('readHlOpenOrders(from, isTestnet)') && at('await bumpAndCheckBrokerCall(clientIpFrom(req.headers))') < at('snap = await fetchHlSnapshot('),
  )
  const odd = ['S', 'W', 'ME', 'COIN', 'NOW', 'BE']
  const roundTrips = (coin: string): boolean =>
    same(parseHlIntent(hlLimitAsk({ coin, side: 'long', usd: 25, price: 0.5 })), { kind: 'limit', coin, isBuy: true, limitPx: 0.5, notionalUsd: 25 }) &&
    same(parseHlIntent(hlLimitAsk({ coin, side: 'short', usd: 25, price: 0.5, leverage: 3 })), { kind: 'limit', coin, isBuy: false, limitPx: 0.5, notionalUsd: 25, leverage: 3 }) &&
    same(parseHlIntent(hlStopOrderAsk({ coin, side: 'long', price: 0.4 })), { kind: 'stop', coin, triggerPx: 0.4, side: 'long' }) &&
    same(parseHlIntent(hlTargetOrderAsk({ coin, side: 'short', price: 0.4 })), { kind: 'target', coin, triggerPx: 0.4, side: 'short' }) &&
    same(parseHlIntent(hlCancelOrderAsk({ coin, oid: 123456 })), { kind: 'cancel', coin, oid: 123456 }) &&
    same(parseHlIntent(hlCancelAllAsk({ coin })), { kind: 'cancel', coin })
  check(
    'L10: every composer round-trips for the listed tickers that are one letter long or a word of the grammar (S, W, ME on the main book; COIN, NOW, BE on xyz; read from the venue 2026-12-14), and for an ordinary one; a one-letter coin is read ONLY in a composer\'s fixed slot, so "long $25 of a ..." and "cancel my open orders" are not coins',
    [...odd, 'ETH', 'kPEPE'.toUpperCase()].every(roundTrips) &&
      same(parseHlIntent('Long $25 of S on Hyperliquid'), { kind: 'open', coin: 'S', isBuy: true, notionalUsd: 25 }) &&
      (parseHlIntent('long $25 of a on hyperliquid') as { coin?: string } | null)?.coin !== 'A' && same(parseHlIntent('cancel all my open orders on hyperliquid'), { kind: 'cancel' }) &&
      same(parseHlIntent('Place a stop order at 1300 on my ETH long on Hyperliquid'), { kind: 'stop', coin: 'ETH', triggerPx: 1300, side: 'long' }),
    odd.filter((c) => !roundTrips(c)).join(', '),
  )
}

// Runnable alone (a harness may import this file: guard on argv).
if (process.argv[1]?.endsWith('hl-orders-pins.ts')) {
  let pass = 0
  let fail = 0
  const check: Check = (name, ok, extra) => {
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? `\n     ${extra}` : ''}`)
    if (ok) pass++
    else fail++
  }
  hlOrdersPins(check)
  hlOrdersReviewPins(check)
  void (async () => {
    await hlOrdersSignPins(check)
    if (process.argv.includes('--live')) {
      // A live read that fails is a red that says why, never a crash and never a pass.
      try {
        await hlOrdersLivePins(check)
      } catch (err) {
        check('live (read-only): the venue answered every read these checks make', false, err instanceof Error ? err.message.split('\n')[0] : String(err))
      }
      if (process.env.BASE) {
        try {
          await hlOrdersServedPins(check, process.env.BASE)
        } catch (err) {
          check('served: the server and the venue answered every request these checks make', false, err instanceof Error ? err.message.split('\n')[0] : String(err))
        }
      }
    }
    console.log(`\n${pass} passed, ${fail} failed`)
    process.exit(fail ? 1 : 0)
  })()
}
