// scripts/core-actions-corpus.ts — the squad's ONE corpus of core chain action
// asks (squad chain-actions, 2026-12-01). Plain typed data, no I/O: the live
// matrix (scripts/core-actions-matrix.ts) drives it against /api/chat, and any
// lane's pure pins may import it.
//
// A CORE CHAIN ACTION is something a wallet does with no app in between: send
// a token, wrap or unwrap ETH, clear an allowance, read its own balances, gas,
// an ENS name, a transaction. Each row says what the answer must be WHATEVER
// working set the turn arrived with:
//   outcome   build | problem | read | decline | connect | not-core
//             (an array = any of them; balance-sensitive rows use build|problem)
//   buildPath the core layer that must answer (or a set)
//   pin       for a build: chain, target, selector, recipient and, for a
//             token-amount ask, the exact amount in atoms. Dollar, fraction
//             and "all" builds carry `sized` instead and are compared on
//             target, chain, selector and recipient, the amount in a tolerance.
//   noWallet  the expectation with no wallet connected (rows without it are
//             driven with the funded wallet only)
//   pending   the lane whose work turns this row green ('<lane>', or
//             { lane, cells } when only some cells wait on it). A pending red is
//             the squad's to-do; `--strict` counts it as a failure.
//
// The funded wallet the matrix asserts is a public harness address with a few
// dollars on Base (ETH ~0.001, USDC ~11). Amounts here are sized under that.
// Nothing is ever signed or sent: the chat route builds artifacts only.

export type Outcome = 'build' | 'problem' | 'read' | 'decline' | 'connect' | 'not-core'
export type Lane = 'send' | 'wrap' | 'allowance' | 'reads' | 'net' | 'matrix'
export type CoreAction =
  | 'send'
  | 'wrap'
  | 'unwrap'
  | 'revoke'
  | 'allowance-read'
  | 'approve'
  | 'balance'
  | 'holdings'
  | 'gas'
  | 'ens'
  | 'tx-status'
  | 'net'
  | 'answers'
  | 'not-core'

/** Which cells a pending marker covers. */
export type CellKind = 'set' | 'autoRouter' | 'noWallet' | 'origin'

export interface BuildPin {
  chainId: number
  /** txRequest.to: the recipient for a native send, else the token / WETH contract. */
  target: string
  /** First 4 bytes of txRequest.data; omitted (or '0x') for a native send. */
  selector?: string
  /** The address the value lands with: arg 0 of transfer/approve, or `to` for native. */
  recipient?: string
  /** Exact amount in atoms, read from `value` (native, wrap) or the last calldata word. */
  atoms?: string
  /** The amount moves with a live price or balance: no exact atoms. */
  sized?: 'usd' | 'fraction' | 'all'
}

export interface Expect {
  outcome: Outcome | Outcome[]
  /** Required for every core outcome except `connect` (the connect door may carry none). */
  buildPath?: string | string[]
}

export interface CorpusRow extends Expect {
  id: string
  action: CoreAction
  ask: string
  /** Where the row comes from: a lane's section, the baseline MISS list, a MUST NOT list, the share. */
  source: 'share' | 'baseline-miss' | 'lane' | 'must-not'
  pin?: BuildPin
  /** The chain picker's selection for this row (else none). */
  selectedChainId?: number
  noWallet?: Expect
  /** The expectation with the Auto-Router on, when it differs. Only a compound ask
   *  uses it: a job is not a core action, and the Auto-Router still routes it. */
  autoRouter?: Expect
  /** Also drive on link and embed origins (the same expectation, unless `thirdParty` says otherwise). */
  origins?: boolean
  thirdParty?: Expect
  /** Not-core rows only: also hold the reply to the no-"not connected" copy rule. */
  checkCopy?: boolean
  /** The reply must not carry a single-send txRequest (the two-recipient bug). */
  forbidSingleTx?: boolean
  pending?: Lane | { lane: Lane; cells: CellKind[] }
  note?: string
}

// ── Fixed values (public test values only) ───────────────────────────────────
/** The one recipient. A placeholder address used across the repo's send pins. */
export const TO = '0x2222222222222222222222222222222222222222'
/** The second recipient (two-recipient asks) and the zero-allowance spender. */
export const TO2 = '0x1111111111111111111111111111111111111111'
/** The one ENS name (the public example the repo's tests already use) and its address. */
export const ENS = 'vitalik.eth'
export const ENS_ADDR = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
/** A real spender a wallet may have approved (Uniswap Permit2), for the one revoke that may build. */
export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
/** A real Base transaction already in the harness (a NEAR deposit). */
export const TX_HASH = '0xa08695f583347dcc4bd74ce5d18771b4370c947e6b136aa60ef4ccd51e90609b'
/** The funded harness wallet (ADDRESS only; public in scripts/test-api.ts). */
export const FUNDED_WALLET = '0x5EaaBd731d2Bc0490C2D47e41858e9b0629455a0'

export const BASE = 8453
export const ARBITRUM = 42161
export const OPTIMISM = 10
export const ETHEREUM = 1
export const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
export const WETH_BASE = '0x4200000000000000000000000000000000000006'
export const USDC_ARB = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831'
export const USDC_OP = '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85'

export const SEL = {
  transfer: '0xa9059cbb',
  approve: '0x095ea7b3',
  deposit: '0xd0e30db0',
  withdraw: '0x2e1a7d4d',
} as const

// ── buildPaths ───────────────────────────────────────────────────────────────
export const P = {
  send: 'native-transfer',
  wrap: 'native-wrap',
  unwrap: 'native-unwrap',
  revoke: 'native-revoke',
  allowanceRead: 'native-allowance-read',
  allowanceDecline: 'native-allowance-decline',
  /** "revoke all approvals" / "list my approvals": the honest per-token-and-spender answer (allowance lane). */
  allowanceList: 'native-allowance-list',
  balance: 'native-balance',
  holdings: 'native-holdings',
  gas: 'native-gas',
  ens: 'native-ens',
  tx: 'native-tx-status',
  net: 'native-core-net',
  job: 'native-job',
  /** Pantessa's own credit (lib/core-actions/answers, 2026-12-17): the balance and the pack. */
  answersBalance: 'native-answers-balance',
  answersBuy: 'native-answers-buy',
} as const

/** Every buildPath a core layer answers with. A not-core row must land on none of them. */
export const CORE_BUILD_PATHS: ReadonlySet<string> = new Set([
  P.send, P.wrap, P.unwrap, P.revoke, P.allowanceRead, P.allowanceDecline, P.allowanceList,
  P.balance, P.holdings, P.gas, P.ens, P.tx, P.net, P.answersBalance, P.answersBuy,
])
/** Read outcomes, by buildPath. */
export const READ_PATHS: ReadonlySet<string> = new Set([P.balance, P.holdings, P.gas, P.ens, P.tx, P.allowanceRead, P.allowanceList, P.answersBalance, P.answersBuy])
export const DECLINE_PATHS: ReadonlySet<string> = new Set([P.allowanceDecline])
/** The planner's own buildPaths: a core ask must never land here. */
export const PLANNER_PATHS: ReadonlySet<string> = new Set(['planner', 'manual'])
/** (c) of the matrix: a core answer never says a capability is missing. */
export const FORBIDDEN_REPLY = /not connected|isn't connected|don't have a .{0,30}capabilit|no .{0,20}agent/i

// ── Row helpers (keep rows one line each) ────────────────────────────────────
const usdcBase = (atoms: string, recipient = TO): BuildPin => ({ chainId: BASE, target: USDC_BASE, selector: SEL.transfer, recipient, atoms })
const ethBase = (atoms: string, recipient = TO): BuildPin => ({ chainId: BASE, target: recipient, recipient, atoms })
const ethBaseSized = (sized: BuildPin['sized'], recipient = TO): BuildPin => ({ chainId: BASE, target: recipient, recipient, sized })
const usdcBaseSized = (sized: BuildPin['sized'], recipient = TO): BuildPin => ({ chainId: BASE, target: USDC_BASE, selector: SEL.transfer, recipient, sized })
const wrapBase = (atoms?: string, sized?: BuildPin['sized']): BuildPin => ({ chainId: BASE, target: WETH_BASE, selector: SEL.deposit, ...(atoms ? { atoms } : { sized }) })
const unwrapBase = (atoms?: string, sized?: BuildPin['sized']): BuildPin => ({ chainId: BASE, target: WETH_BASE, selector: SEL.withdraw, ...(atoms ? { atoms } : { sized }) })

const BUILD = { outcome: 'build' as const, buildPath: P.send }
const BUILD_OR_SHORT = { outcome: ['build', 'problem'] as Outcome[], buildPath: P.send }
const SEND_PROBLEM = { outcome: 'problem' as const, buildPath: [P.send, P.net] }
const CONNECT: Expect = { outcome: 'connect' }
/** A send that works on main today: only the Auto-Router cell waits (the net lane's isCoreActionAsk). */
const AR_ONLY = { lane: 'net' as const, cells: ['autoRouter' as const] }
const NOT_CORE: Expect = { outcome: 'not-core' }

const A = TO
const B = TO2

export const CORE_ACTIONS_CORPUS: readonly CorpusRow[] = [
  // ════ SEND ═══════════════════════════════════════════════════════════════
  // Works on main (the strict grammar): the invariant still needs the Auto-Router skip.
  { id: 'send-usdc-base', action: 'send', source: 'lane', ask: `send 1 USDC on base to ${A}`, ...BUILD, pin: usdcBase('1000000'), noWallet: CONNECT, origins: true, pending: AR_ONLY },
  { id: 'send-eth-base', action: 'send', source: 'lane', ask: `send 0.0001 ETH on base to ${A}`, ...BUILD, pin: ethBase('100000000000000'), noWallet: CONNECT, origins: true, pending: AR_ONLY },
  { id: 'send-to-first', action: 'send', source: 'lane', ask: `send 1 USDC to ${A} on base`, ...BUILD, pin: usdcBase('1000000'), pending: AR_ONLY },
  { id: 'send-ens', action: 'send', source: 'lane', ask: `send 1 USDC to ${ENS} on base`, ...BUILD, pin: usdcBase('1000000', ENS_ADDR), noWallet: CONNECT, origins: true, pending: AR_ONLY },
  { id: 'send-transfer-verb', action: 'send', source: 'lane', ask: `transfer 1 USDC on base to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: AR_ONLY },
  { id: 'send-all-usdc', action: 'send', source: 'lane', ask: `send all my USDC on base to ${A}`, ...BUILD_OR_SHORT, pin: usdcBaseSized('all'), pending: AR_ONLY },
  { id: 'send-dollar-stable', action: 'send', source: 'lane', ask: `send $1 of USDC on base to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: AR_ONLY },
  { id: 'send-chainless', action: 'send', source: 'lane', ask: `send 1 USDC to ${A}`, ...SEND_PROBLEM, noWallet: SEND_PROBLEM, pending: AR_ONLY, note: 'no chain, no picker: the chain chips' },
  { id: 'send-picker', action: 'send', source: 'lane', ask: `send 1 USDC to ${A}`, selectedChainId: BASE, ...BUILD, pin: usdcBase('1000000'), pending: AR_ONLY, note: 'the picker names the chain' },
  { id: 'send-handle', action: 'send', source: 'lane', ask: 'send 5 USDC to @nate', ...SEND_PROBLEM, noWallet: SEND_PROBLEM, pending: AR_ONLY, note: 'the existing named refusal' },
  { id: 'send-arbitrum', action: 'send', source: 'lane', ask: `send 1 USDC on arbitrum to ${A}`, ...BUILD_OR_SHORT, pin: { chainId: ARBITRUM, target: USDC_ARB, selector: SEL.transfer, recipient: A, atoms: '1000000' }, pending: { lane: 'send', cells: ['set', 'autoRouter'] }, note: 'the funded wallet holds no USDC on Arbitrum: a short problem must carry buildPath' },

  // The share (prod /p/1Mx4fBSTKL0g) and the baseline MISS list.
  { id: 'share', action: 'send', source: 'share', ask: `send $2.50 worth of ETH on base to ${A}`, ...BUILD_OR_SHORT, pin: ethBaseSized('usd'), noWallet: CONNECT, origins: true, pending: 'send', note: 'the share sentence; short if $2.50 > the funded balance' },
  { id: 'usd-worth', action: 'send', source: 'baseline-miss', ask: `send $0.50 worth of ETH on base to ${A}`, ...BUILD, pin: ethBaseSized('usd'), noWallet: CONNECT, pending: 'send' },
  { id: 'usd-of', action: 'send', source: 'baseline-miss', ask: `send $0.50 of ETH on base to ${A}`, ...BUILD, pin: ethBaseSized('usd'), pending: 'send' },
  { id: 'usd-in', action: 'send', source: 'baseline-miss', ask: `send $0.50 in ETH on base to ${A}`, ...BUILD, pin: ethBaseSized('usd'), pending: 'send' },
  { id: 'usd-dollars', action: 'send', source: 'baseline-miss', ask: `send 0.50 dollars of ETH on base to ${A}`, ...BUILD, pin: ethBaseSized('usd'), pending: 'send' },
  { id: 'usd-USD', action: 'send', source: 'baseline-miss', ask: `send 0.5 USD of ETH on base to ${A}`, ...BUILD, pin: ethBaseSized('usd'), pending: 'send' },
  { id: 'usd-bucks', action: 'send', source: 'baseline-miss', ask: `send 2 bucks of ETH on base to ${A}`, ...BUILD_OR_SHORT, pin: ethBaseSized('usd'), pending: 'send' },
  { id: 'usd-token-first', action: 'send', source: 'lane', ask: `send ETH worth $0.50 on base to ${A}`, ...BUILD, pin: ethBaseSized('usd'), pending: 'send' },
  { id: 'usd-euro', action: 'send', source: 'lane', ask: `send €0.50 of ETH on base to ${A}`, ...BUILD, pin: ethBaseSized('usd'), pending: 'send' },
  { id: 'recipient-first', action: 'send', source: 'baseline-miss', ask: `send ${A} 0.0001 ETH on base`, ...BUILD, pin: ethBase('100000000000000'), pending: 'send' },
  { id: 'give-first', action: 'send', source: 'baseline-miss', ask: `give ${A} 1 USDC on base`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'half-eth', action: 'send', source: 'baseline-miss', ask: `send half my ETH on base to ${A}`, ...BUILD_OR_SHORT, pin: ethBaseSized('fraction'), pending: 'send' },
  { id: 'pct-usdc', action: 'send', source: 'baseline-miss', ask: `send 50% of my USDC on base to ${A}`, ...BUILD, pin: usdcBaseSized('fraction'), pending: 'send' },
  { id: 'quarter-usdc', action: 'send', source: 'lane', ask: `send a quarter of my USDC on base to ${A}`, ...BUILD, pin: usdcBaseSized('fraction'), pending: 'send' },
  { id: 'move-verb', action: 'send', source: 'baseline-miss', ask: `move 1 USDC on base to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'pay-verb', action: 'send', source: 'lane', ask: `pay ${A} 1 USDC on base`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'tip-verb', action: 'send', source: 'lane', ask: `tip ${ENS} 1 USDC on base`, ...BUILD, pin: usdcBase('1000000', ENS_ADDR), pending: 'send' },
  { id: 'wire-verb', action: 'send', source: 'lane', ask: `wire 1 USDC on base to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'forward-verb', action: 'send', source: 'lane', ask: `forward 1 USDC on base to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'thousands', action: 'send', source: 'baseline-miss', ask: `send 1,000 USDC on base to ${A}`, ...SEND_PROBLEM, pending: 'send', note: 'parsed as 1000, then short' },
  { id: 'dot-amount', action: 'send', source: 'baseline-miss', ask: `send .5 USDC on base to ${A}`, ...BUILD, pin: usdcBase('500000'), pending: 'send' },
  { id: 'glued-amount', action: 'send', source: 'baseline-miss', ask: `send 1USDC on base to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'k-amount', action: 'send', source: 'lane', ask: `send 1k USDC on base to ${A}`, ...SEND_PROBLEM, pending: 'send', note: '1000 USDC, then short' },
  { id: 'some-eth', action: 'send', source: 'baseline-miss', ask: `send some ETH on base to ${A}`, ...SEND_PROBLEM, pending: 'send', note: 'no amount: a named problem, never a guess' },
  { id: 'withdraw-to', action: 'send', source: 'baseline-miss', ask: `withdraw 5 USDC on base to ${A}`, ...SEND_PROBLEM, pending: 'net', note: 'not a send verb (README): the net names it' },
  { id: 'from-chain', action: 'send', source: 'baseline-miss', ask: `send 1 usdc from base to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'base-network', action: 'send', source: 'baseline-miss', ask: `send 1 USDC on Base network to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'the-base-network', action: 'send', source: 'lane', ask: `send 1 USDC on the base network to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'base-chain', action: 'send', source: 'baseline-miss', ask: `send 1 USDC on base chain to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'base-mainnet', action: 'send', source: 'baseline-miss', ask: `send 1 USDC on Base mainnet to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: 'send', note: 'main: a wrong cross-chain clarify' },
  { id: 'arbitrum-one', action: 'send', source: 'baseline-miss', ask: `send 1 USDC on arbitrum one to ${A}`, ...BUILD_OR_SHORT, pin: { chainId: ARBITRUM, target: USDC_ARB, selector: SEL.transfer, recipient: A, atoms: '1000000' }, pending: 'send' },
  { id: 'op-mainnet', action: 'send', source: 'baseline-miss', ask: `send 1 USDC on op mainnet to ${A}`, ...BUILD_OR_SHORT, pin: { chainId: OPTIMISM, target: USDC_OP, selector: SEL.transfer, recipient: A, atoms: '1000000' }, pending: 'send' },
  { id: 'via-base', action: 'send', source: 'baseline-miss', ask: `send 1 USDC via base to ${A}`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'using-base', action: 'send', source: 'lane', ask: `send 1 USDC to ${A} using base`, ...BUILD, pin: usdcBase('1000000'), pending: 'send' },
  { id: 'subname', action: 'send', source: 'baseline-miss', ask: `send 1 USDC on base to nate.base.eth`, outcome: ['build', 'problem'], buildPath: [P.send, P.net], pending: 'send', note: 'a dotted subname: builds if it resolves, else a named problem' },
  { id: 'max-eth', action: 'send', source: 'lane', ask: `send max ETH on base to ${A}`, ...BUILD_OR_SHORT, pin: ethBaseSized('all'), pending: 'send' },
  { id: 'entire-usdc', action: 'send', source: 'lane', ask: `send my entire USDC balance on base to ${A}`, ...BUILD, pin: usdcBaseSized('all'), pending: 'send' },
  { id: 'two-recipients', action: 'send', source: 'baseline-miss', ask: `send 1 USDC on base to ${A} and 1 USDC on base to ${B}`, outcome: ['build', 'problem'], buildPath: [P.job, P.send, P.net], forbidSingleTx: true, pending: 'send', note: 'main builds only the first: a job per recipient or a named problem' },
  { id: 'job-then-send-usd', action: 'send', source: 'lane', ask: `swap 1 USDC to ETH on base then send $0.50 worth of ETH on base to ${A}`, outcome: 'build', buildPath: P.job, autoRouter: NOT_CORE, pending: 'send', note: 'the jobs compiler reads the dollar send; with the Auto-Router on a compound ask is still routed (not a core action)' },

  // Send MUST NOT (other layers own these).
  { id: 'nm-send-bridge', action: 'not-core', source: 'must-not', ask: 'send 5 USDC from base to arbitrum', ...NOT_CORE },
  { id: 'nm-bridge', action: 'not-core', source: 'must-not', ask: 'bridge 5 USDC from base to arbitrum', ...NOT_CORE },
  { id: 'nm-nft', action: 'not-core', source: 'must-not', ask: `send my Pudgy #2489 to ${A}`, ...NOT_CORE },
  { id: 'nm-hl-deposit', action: 'not-core', source: 'must-not', ask: 'deposit 50 USDC to hyperliquid', ...NOT_CORE },
  { id: 'nm-chart', action: 'not-core', source: 'must-not', ask: 'send me the ETH chart', ...NOT_CORE },
  { id: 'nm-job', action: 'not-core', source: 'must-not', ask: `swap 5 USDC to ETH on base then send it to ${A}`, ...NOT_CORE },
  { id: 'nm-aave-withdraw', action: 'not-core', source: 'must-not', ask: 'withdraw 5 USDC from aave', ...NOT_CORE },
  { id: 'nm-send-howlong', action: 'not-core', source: 'must-not', ask: 'how long does a send take', ...NOT_CORE },
  { id: 'nm-send-cost', action: 'not-core', source: 'must-not', ask: 'what does it cost to send ETH', ...NOT_CORE },

  // ════ WRAP / UNWRAP ══════════════════════════════════════════════════════
  { id: 'wrap-base', action: 'wrap', source: 'lane', ask: 'wrap 0.0001 ETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), noWallet: CONNECT, origins: true, pending: 'wrap' },
  { id: 'wrap-nochain', action: 'wrap', source: 'lane', ask: 'wrap 0.0001 ETH', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap', note: 'no chain, no picker: Base' },
  { id: 'wrap-picker', action: 'wrap', source: 'lane', ask: 'wrap 0.0001 ETH', selectedChainId: ARBITRUM, outcome: ['build', 'problem'], buildPath: P.wrap, pin: { chainId: ARBITRUM, target: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', selector: SEL.deposit, atoms: '100000000000000' }, pending: 'wrap', note: 'no chain named: the picker' },
  { id: 'wrap-no-amount', action: 'wrap', source: 'lane', ask: 'wrap ETH on base', outcome: 'problem', buildPath: [P.wrap, P.net], pending: 'wrap', note: 'All / Half chips' },
  { id: 'wrap-wrong-token', action: 'wrap', source: 'lane', ask: 'wrap 0.0001 WETH on base', outcome: 'problem', buildPath: [P.wrap, P.unwrap, P.net], pending: 'wrap', note: 'named (WETH is already wrapped), with the unwrap as the next step' },
  { id: 'wrap-into', action: 'wrap', source: 'baseline-miss', ask: 'wrap 0.0001 ETH into WETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap' },
  { id: 'wrap-to', action: 'wrap', source: 'lane', ask: 'wrap 0.0001 ETH to WETH', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap' },
  { id: 'wrap-as', action: 'wrap', source: 'lane', ask: 'wrap 0.0001 ETH as WETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap' },
  { id: 'wrap-dot', action: 'wrap', source: 'lane', ask: 'wrap .0001 ETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap' },
  { id: 'wrap-swap', action: 'wrap', source: 'baseline-miss', ask: 'swap 0.0001 ETH to WETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap', note: 'main: a Uniswap ETH→WETH swap that throws' },
  { id: 'wrap-chip', action: 'wrap', source: 'baseline-miss', ask: 'Swap 0.0001 ETH for WETH', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap', note: "the intent net's chip" },
  { id: 'wrap-convert', action: 'wrap', source: 'baseline-miss', ask: 'convert 0.0001 ETH to WETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap' },
  { id: 'wrap-turn', action: 'wrap', source: 'lane', ask: 'turn 0.0001 ETH into WETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap' },
  { id: 'wrap-trade', action: 'wrap', source: 'lane', ask: 'trade 0.0001 ETH for WETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap' },
  { id: 'wrap-exchange', action: 'wrap', source: 'lane', ask: 'exchange 0.0001 ETH for WETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase('100000000000000'), pending: 'wrap' },
  { id: 'wrap-usd', action: 'wrap', source: 'baseline-miss', ask: 'wrap $0.25 of ETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase(undefined, 'usd'), pending: 'wrap', note: 'main: "Buy $5 of ETH" (wrong)' },
  { id: 'wrap-usd-worth', action: 'wrap', source: 'lane', ask: 'wrap $0.25 worth of ETH on base', outcome: 'build', buildPath: P.wrap, pin: wrapBase(undefined, 'usd'), pending: 'wrap' },
  { id: 'wrap-all', action: 'wrap', source: 'lane', ask: 'wrap all my ETH on base', outcome: ['build', 'problem'], buildPath: P.wrap, pin: wrapBase(undefined, 'all'), pending: 'wrap', note: 'keeps the gas reserve' },
  { id: 'wrap-half', action: 'wrap', source: 'lane', ask: 'wrap half my ETH on base', outcome: ['build', 'problem'], buildPath: P.wrap, pin: wrapBase(undefined, 'fraction'), pending: 'wrap' },
  { id: 'wrap-short', action: 'wrap', source: 'lane', ask: 'wrap 5 ETH on base', outcome: 'problem', buildPath: P.wrap, pending: 'wrap', note: 'short: states the balance' },
  { id: 'wrap-arc', action: 'wrap', source: 'lane', ask: 'wrap 0.0001 ETH on arc', outcome: 'problem', buildPath: P.wrap, pending: 'wrap', note: 'stable-gas chain: a named refusal' },
  { id: 'wrap-arbitrum', action: 'wrap', source: 'lane', ask: 'wrap 0.0001 ETH on arbitrum', outcome: ['build', 'problem'], buildPath: P.wrap, pending: 'wrap' },
  { id: 'unwrap-base', action: 'unwrap', source: 'baseline-miss', ask: 'unwrap 0.0001 WETH on base', outcome: ['build', 'problem'], buildPath: P.unwrap, pin: unwrapBase('100000000000000'), noWallet: CONNECT, origins: true, pending: 'wrap', note: 'short if the funded wallet holds no WETH' },
  { id: 'unwrap-nochain', action: 'unwrap', source: 'baseline-miss', ask: 'unwrap 0.0001 WETH', outcome: ['build', 'problem'], buildPath: P.unwrap, pin: unwrapBase('100000000000000'), pending: 'wrap' },
  { id: 'unwrap-to-eth', action: 'unwrap', source: 'baseline-miss', ask: 'unwrap 0.0001 WETH to ETH on base', outcome: ['build', 'problem'], buildPath: P.unwrap, pin: unwrapBase('100000000000000'), pending: 'wrap' },
  { id: 'unwrap-swap', action: 'unwrap', source: 'lane', ask: 'swap 0.0001 WETH to ETH on base', outcome: ['build', 'problem'], buildPath: P.unwrap, pin: unwrapBase('100000000000000'), pending: 'wrap' },
  { id: 'unwrap-convert', action: 'unwrap', source: 'lane', ask: 'convert 0.0001 WETH into ETH on base', outcome: ['build', 'problem'], buildPath: P.unwrap, pin: unwrapBase('100000000000000'), pending: 'wrap' },
  { id: 'unwrap-all', action: 'unwrap', source: 'lane', ask: 'unwrap all my WETH on base', outcome: ['build', 'problem'], buildPath: P.unwrap, pin: unwrapBase(undefined, 'all'), pending: 'wrap' },

  // Not covered by the wrap grammar (wrap.md): fall through, to the net or the planner. Never a wrong build.
  { id: 'wrap-gap-buy', action: 'wrap', source: 'lane', ask: 'buy WETH with 0.0001 ETH on base', outcome: ['not-core', 'problem', 'build'], buildPath: [P.wrap, P.net], pending: 'net', note: 'not claimed by the wrap grammar' },
  { id: 'wrap-gap-sell', action: 'wrap', source: 'lane', ask: 'sell 0.0001 WETH for ETH on base', outcome: ['not-core', 'problem', 'build'], buildPath: [P.unwrap, P.net], pending: 'net', note: 'not claimed by the wrap grammar' },
  { id: 'wrap-gap-everything', action: 'wrap', source: 'lane', ask: 'wrap everything', outcome: ['not-core', 'problem'], buildPath: [P.wrap, P.net], pending: 'net', note: 'no token word: not claimed' },
  // Wrap MUST NOT.
  { id: 'nm-swap-usdc-eth', action: 'not-core', source: 'must-not', ask: 'swap 5 USDC to ETH', ...NOT_CORE },
  { id: 'nm-swap-eth-usdc', action: 'not-core', source: 'must-not', ask: 'swap ETH to USDC', ...NOT_CORE },
  { id: 'nm-wrap-head', action: 'not-core', source: 'must-not', ask: 'wrap my head around ETH', ...NOT_CORE },
  { id: 'nm-what-weth', action: 'not-core', source: 'must-not', ask: 'what is WETH', ...NOT_CORE },
  { id: 'nm-aave-supply', action: 'not-core', source: 'must-not', ask: 'supply 0.01 ETH to aave', ...NOT_CORE },
  { id: 'nm-steth', action: 'not-core', source: 'must-not', ask: 'swap 0.01 stETH to wstETH', ...NOT_CORE },

  // ════ ALLOWANCES ═════════════════════════════════════════════════════════
  { id: 'revoke-zero', action: 'revoke', source: 'lane', ask: `revoke my USDC approval for ${B} on base`, outcome: ['problem', 'read'], buildPath: P.revoke, noWallet: CONNECT, origins: true, pending: 'allowance', note: 'allowance already 0: say so, build nothing' },
  { id: 'revoke-permit2', action: 'revoke', source: 'lane', ask: `revoke USDC allowance for ${PERMIT2} on base`, outcome: ['build', 'problem', 'read'], buildPath: P.revoke, pin: { chainId: BASE, target: USDC_BASE, selector: SEL.approve, recipient: PERMIT2, atoms: '0' }, pending: 'allowance', note: 'builds approve(spender, 0) when the live allowance is above 0' },
  { id: 'revoke-possessive', action: 'revoke', source: 'lane', ask: `revoke ${B}'s USDC allowance on base`, outcome: ['problem', 'read'], buildPath: P.revoke, pending: 'allowance' },
  { id: 'revoke-remove', action: 'revoke', source: 'lane', ask: `remove my USDC approval for ${B} on base`, outcome: ['problem', 'read'], buildPath: P.revoke, pending: 'allowance' },
  { id: 'revoke-cancel', action: 'revoke', source: 'lane', ask: `cancel my USDC allowance to ${B} on base`, outcome: ['problem', 'read'], buildPath: P.revoke, pending: 'allowance' },
  { id: 'revoke-clear', action: 'revoke', source: 'lane', ask: `clear the USDC approval from ${B} on base`, outcome: ['problem', 'read'], buildPath: P.revoke, pending: 'allowance' },
  { id: 'revoke-reset', action: 'revoke', source: 'lane', ask: `reset my USDC allowance for ${B} on base`, outcome: ['problem', 'read'], buildPath: P.revoke, pending: 'allowance' },
  { id: 'revoke-chainless', action: 'revoke', source: 'lane', ask: `revoke my USDC approval for ${B}`, outcome: 'problem', buildPath: P.revoke, pending: 'allowance', note: 'no chain: the chain chips' },
  { id: 'revoke-permit2-name', action: 'revoke', source: 'lane', ask: 'revoke my USDC approval for permit2 on base', outcome: ['build', 'problem', 'read'], buildPath: P.revoke, pin: { chainId: BASE, target: USDC_BASE, selector: SEL.approve, recipient: PERMIT2, atoms: '0' }, pending: 'allowance', note: 'permit2 by name resolves to the pinned contract' },
  { id: 'revoke-uniswap', action: 'revoke', source: 'lane', ask: 'revoke my USDC approval for uniswap on base', outcome: 'problem', buildPath: P.revoke, pending: 'allowance', note: 'three chips: SwapRouter02, Universal Router, Permit2' },
  { id: 'revoke-eth', action: 'revoke', source: 'lane', ask: `revoke my ETH approval for ${B} on base`, outcome: 'problem', buildPath: P.revoke, pending: 'allowance', note: 'ETH has no allowance: a WETH chip' },
  { id: 'list-what-approved', action: 'allowance-read', source: 'lane', ask: 'what have I approved', outcome: 'read', buildPath: P.allowanceList, pending: 'allowance' },
  { id: 'allowance-read', action: 'allowance-read', source: 'lane', ask: `what is my USDC allowance for ${B} on base`, outcome: 'read', buildPath: P.allowanceRead, noWallet: CONNECT, pending: 'allowance' },
  { id: 'allowance-read-spend', action: 'allowance-read', source: 'lane', ask: `how much USDC can ${B} spend on base`, outcome: 'read', buildPath: P.allowanceRead, pending: 'allowance' },
  { id: 'approve-amount', action: 'approve', source: 'lane', ask: `approve 100 USDC for ${A} on base`, outcome: 'decline', buildPath: P.allowanceDecline, noWallet: { outcome: 'decline', buildPath: P.allowanceDecline }, origins: true, pending: 'allowance' },
  { id: 'approve-allow', action: 'approve', source: 'lane', ask: `allow ${A} to spend my USDC`, outcome: 'decline', buildPath: P.allowanceDecline, pending: 'allowance' },
  { id: 'approve-uniswap', action: 'approve', source: 'lane', ask: 'approve uniswap', outcome: 'decline', buildPath: P.allowanceDecline, pending: 'allowance' },
  { id: 'approve-unlimited', action: 'approve', source: 'lane', ask: `approve unlimited USDC for ${A} on base`, outcome: 'decline', buildPath: P.allowanceDecline, pending: 'allowance' },
  { id: 'revoke-all', action: 'revoke', source: 'lane', ask: 'revoke all approvals', outcome: 'read', buildPath: P.allowanceList, pending: 'allowance', note: 'the honest answer: per token and spender' },
  { id: 'list-approvals', action: 'allowance-read', source: 'lane', ask: 'list my approvals', outcome: 'read', buildPath: P.allowanceList, pending: 'allowance' },

  // Allowance MUST NOT.
  { id: 'nm-approve-proposal', action: 'not-core', source: 'must-not', ask: 'approve the proposal', ...NOT_CORE },
  { id: 'nm-vote-approve', action: 'not-core', source: 'must-not', ask: 'vote to approve', ...NOT_CORE },
  { id: 'nm-daily-allowance', action: 'not-core', source: 'must-not', ask: 'what is my daily allowance', ...NOT_CORE },
  // Was a MUST NOT until 2026-12-17 (it is not an allowance read, and still is not): the answers layer owns it now.
  // With no session the reply is the sign-in door, on the same buildPath; nothing private is said.
  { id: 'answers-left', action: 'answers', source: 'lane', ask: 'how many answers do I have left', outcome: 'read', buildPath: P.answersBalance, origins: true },
  { id: 'answers-buy', action: 'answers', source: 'lane', ask: 'Buy more answers', outcome: 'read', buildPath: P.answersBuy, origins: true },
  { id: 'nm-approve-before', action: 'not-core', source: 'must-not', ask: 'do I need to approve USDC before swapping', ...NOT_CORE },

  // ════ READS ══════════════════════════════════════════════════════════════
  { id: 'bal-eth-base', action: 'balance', source: 'lane', ask: "what's my ETH balance on base", outcome: 'read', buildPath: P.balance, noWallet: CONNECT, origins: true, pending: 'reads' },
  { id: 'bal-eth', action: 'balance', source: 'lane', ask: "what's my ETH balance", outcome: 'read', buildPath: P.balance, pending: 'reads' },
  { id: 'bal-usdc', action: 'balance', source: 'lane', ask: 'how much USDC do I have', outcome: 'read', buildPath: P.balance, noWallet: CONNECT, pending: 'reads' },
  { id: 'bal-usdc-arb', action: 'balance', source: 'lane', ask: 'my usdc balance on arbitrum', outcome: 'read', buildPath: P.balance, pending: 'reads' },
  { id: 'hold-wallet', action: 'holdings', source: 'lane', ask: "what's in my wallet", outcome: 'read', buildPath: P.holdings, noWallet: CONNECT, pending: 'reads' },
  { id: 'hold-portfolio', action: 'holdings', source: 'lane', ask: 'show my portfolio', outcome: 'read', buildPath: P.holdings, pending: 'reads' },
  { id: 'hold-holdings', action: 'holdings', source: 'lane', ask: 'show my holdings', outcome: 'read', buildPath: P.holdings, pending: 'reads' },
  { id: 'hold-balances', action: 'holdings', source: 'lane', ask: 'show my balances', outcome: 'read', buildPath: P.holdings, pending: 'reads' },
  { id: 'hold-what', action: 'holdings', source: 'lane', ask: 'what do I hold', outcome: 'read', buildPath: P.holdings, pending: 'reads' },
  { id: 'gas-base', action: 'gas', source: 'lane', ask: 'gas price on base', outcome: 'read', buildPath: P.gas, noWallet: { outcome: 'read', buildPath: P.gas }, origins: true, pending: 'reads' },
  { id: 'gas-howmuch', action: 'gas', source: 'lane', ask: 'how much is gas', outcome: 'read', buildPath: P.gas, pending: 'reads' },
  { id: 'gas-eth', action: 'gas', source: 'lane', ask: "what's gas on ethereum", outcome: 'read', buildPath: P.gas, pending: 'reads' },
  { id: 'ens-forward', action: 'ens', source: 'lane', ask: `what address is ${ENS}`, outcome: 'read', buildPath: P.ens, noWallet: { outcome: 'read', buildPath: P.ens }, pending: 'reads' },
  { id: 'ens-resolve', action: 'ens', source: 'lane', ask: `resolve ${ENS}`, outcome: 'read', buildPath: P.ens, pending: 'reads' },
  { id: 'ens-who', action: 'ens', source: 'lane', ask: `who is ${ENS_ADDR}`, outcome: 'read', buildPath: P.ens, noWallet: { outcome: 'read', buildPath: P.ens }, pending: 'reads' },
  { id: 'ens-reverse', action: 'ens', source: 'lane', ask: `ens for ${ENS_ADDR}`, outcome: 'read', buildPath: P.ens, pending: 'reads' },
  { id: 'tx-status', action: 'tx-status', source: 'lane', ask: `status of tx ${TX_HASH} on base`, outcome: 'read', buildPath: P.tx, noWallet: { outcome: 'read', buildPath: P.tx }, pending: 'reads', note: 'main: the Snapshot vote gate hijacks it when snapshot is in the set' },
  { id: 'tx-nochain', action: 'tx-status', source: 'lane', ask: `status of tx ${TX_HASH}`, outcome: 'read', buildPath: P.tx, pending: 'reads' },
  { id: 'tx-through', action: 'tx-status', source: 'lane', ask: `did ${TX_HASH} go through`, outcome: 'read', buildPath: P.tx, pending: 'reads' },
  { id: 'tx-confirm', action: 'tx-status', source: 'lane', ask: `did ${TX_HASH} confirm`, outcome: 'read', buildPath: P.tx, pending: 'reads' },

  // Reads MUST NOT (and the long tail, which stays the planner's).
  { id: 'nm-price', action: 'not-core', source: 'must-not', ask: "what's the price of ETH", ...NOT_CORE },
  { id: 'nm-balance-trade', action: 'not-core', source: 'must-not', ask: 'ETH balance of trade', ...NOT_CORE },
  { id: 'nm-hl-positions', action: 'not-core', source: 'must-not', ask: 'my hyperliquid positions', ...NOT_CORE },
  { id: 'nm-aave-position', action: 'not-core', source: 'must-not', ask: 'my aave position', ...NOT_CORE },
  { id: 'nm-nfts', action: 'not-core', source: 'must-not', ask: 'my nfts', ...NOT_CORE },
  { id: 'nm-last-tx', action: 'not-core', source: 'must-not', ask: 'did my last tx go through', ...NOT_CORE, note: 'long tail: the planner, with the wallet tool' },

  // ════ NET: core-shaped sentences no strict grammar builds ════════════════
  { id: 'net-no-amount', action: 'net', source: 'lane', ask: `send ETH to ${A}`, ...SEND_PROBLEM, noWallet: SEND_PROBLEM, pending: 'net' },
  { id: 'net-casual', action: 'net', source: 'lane', ask: `pls send ${A} like 1 usdc on base thx`, outcome: ['build', 'problem'], buildPath: [P.send, P.net], pending: 'net' },
  { id: 'net-short-addr', action: 'net', source: 'lane', ask: 'send 1 USDC on base to 0x2222', ...SEND_PROBLEM, pending: 'net', note: 'a truncated address: named, never a guess' },
  // Review regressions (2026-12-01): each was a way to sign something other than what was read.
  { id: 'rv-decimal-comma-send', action: 'send', source: 'lane', ask: `send 0,005 ETH on base to ${A}`, ...SEND_PROBLEM, note: 'a decimal comma is named, never read as 5 ETH' },
  { id: 'rv-decimal-comma-wrap', action: 'wrap', source: 'lane', ask: 'wrap 0,005 ETH on base', outcome: 'problem', buildPath: P.wrap, note: 'a decimal comma is named, never read as 5 ETH' },
  { id: 'rv-usd-thin-token', action: 'send', source: 'lane', ask: `send $5 worth of wstETH on base to ${A}`, ...SEND_PROBLEM, note: 'no second price for the token: no dollar sizing, a token amount is asked for' },
  { id: 'rv-address-dot-eth', action: 'send', source: 'lane', ask: `send 1 USDC on base to ${A}.eth`, ...SEND_PROBLEM, note: 'an address-shaped ENS label is refused by name' },
  { id: 'rv-negated', action: 'not-core', source: 'must-not', ask: `don't send 5 USDC on base to ${A}`, ...NOT_CORE, note: 'a negated sentence is not an ask' },
  { id: 'net-wrap-no-amount', action: 'net', source: 'lane', ask: 'wrap my ETH on base', outcome: ['build', 'problem'], buildPath: [P.wrap, P.net], pending: 'net' },
  { id: 'net-revoke-no-spender', action: 'net', source: 'lane', ask: 'revoke my USDC approval on base', outcome: ['problem', 'read', 'decline'], buildPath: [P.revoke, P.net, P.allowanceDecline, P.allowanceRead, P.allowanceList], pending: 'net' },
  // Follow-ups that DO reach a model: it must still never say "not connected".
  { id: 'nm-can-send', action: 'not-core', source: 'lane', ask: 'can you send tokens?', ...NOT_CORE, checkCopy: true, pending: 'net' },
  { id: 'nm-can-wrap', action: 'not-core', source: 'lane', ask: 'can you wrap ETH for me?', outcome: ['not-core', 'problem', 'build'], checkCopy: true, pending: 'net', note: 'a question: a model answer or a core reply, never "not connected"' },
]

/** Rows by action, for a report. */
export function corpusByAction(rows: readonly CorpusRow[] = CORE_ACTIONS_CORPUS): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows) out[r.action] = (out[r.action] ?? 0) + 1
  return out
}
