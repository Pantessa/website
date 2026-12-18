import { NextRequest, NextResponse, after } from 'next/server'
import { asksAboutOwnWallet, OWN_WALLET_SIGN_IN_REPLY } from '@/lib/own-wallet-read'
import { fenceToolOutput, toolOutputNonce, toolOutputRule } from '@/lib/tool-output-fence'
import { contentOriginOf, hardenReportForOrigin, isThirdPartyOrigin, outboundToThirdParty, rawAddressTokenRefusal, type ContentOrigin } from '@/lib/content-origin'
import { attachFundsSnapshot, classifyTurn, moneyShaped, recordAskFailure } from '@/lib/ask-failure'
import { builtTxsOf, observeChainHeads, recordTurnExpectations } from '@/lib/link-receipt-verify'
import { PLAN_TICKET_REFUSAL, signPlanTicket, verifyPlanTicket } from '@/lib/plan-ticket'
import { erc20Abi, formatEther, formatUnits, getAddress, isAddress, parseEther, parseUnits } from 'viem'
import { openseaEnabled, openseaSlugOf } from '@/lib/opensea'
import { getPaidFetch, hasAgentWallet } from '@/lib/agent-wallet'
import {
  decodeSettlement,
  failureReason,
  getChallenge,
  derivePayment,
  finalizePaymentHeader,
  fetchWithPaymentHeader,
  isX402Refusal,
  paidAmountUsd,
  preparedAmountUsd,
  type PaymentBounds,
  type PreparedPayment,
  type SigningRequest,
} from '@/lib/x402'
import type { McpServer } from '@/lib/store'
import { voteRequestFromToolResult, friendlyVoteError, type VoteRequest } from '@/lib/snapshot-vote'
import { parseVoteIntent, resolveVoteReference, type VoteIntent } from '@/lib/vote-intent'
import { CARD_CLAUSE, crossChainAgentOf, detectCrossChain, parseSwapIntent, parseSwapFollowUp, pickSwapVenue, swapClarify, swapWorkingContext, type SwapIntent } from '@/lib/swap-intent'
import { chainById, chainByKey, primaryStable, publicClientFor, sanitizeChainId, DEFAULT_CHAIN_ID, APP_CHAINS, gasIsStable, STABLE_GAS_RESERVE } from '@/lib/chains'
import { usdPerToken, usdToTokenAmount } from '@/lib/usd-probe'
import { parseRobinhoodBridge, buildRobinhoodBridge } from '@/lib/robinhood-bridge'
import {
  guardLidoStakeBuild,
  isLidoGuidedAsk,
  lidoAgentOf,
  lidoStakeSizeLabel,
  LIDO_GAS_BUFFER_ETH,
  LIDO_MIN_STAKE_ETH,
  parseLidoStake,
  smallStakeChipEth,
  suggestedStakeEth,
  type LidoBuiltStake,
  type LidoPositionPayload,
  type LidoStakeParams,
} from '@/lib/lido-stake'
import { DEST_GAS_FLOOR_ETH, FUNDING_CHAIN_WORD, FUNDING_SCAN_CHAINS, fundingFallbackForFailures, isDollarSymbol, offerFundingPlan, scanFundingSources, softenClaimedFailureBlock, type FundingRefusalFacts } from '@/lib/funding-plan'
import {
  parseCrossChainSwap,
  parseCrossChainFollowUp,
  guardCrossChainBuild,
  expectedOriginChainId,
  crossChainPending,
  composePrivacyLines,
  CONFIDENTIAL_LEVEL,
  type SwapPrivacy,
  crossChainValueUsd,
  type CrossChainSwapParams,
  type BuiltSwap,
  missingSlotChips,
} from '@/lib/cross-chain-swap'
import { crossChainFloorBlock, floorBlockFromError, floorRefusalTurn } from '@/lib/venue-floor'
import { privateLaneClosedTurn, privateLaneOpen, privateRefundCheck, refundDisclosureLine } from '@/lib/private-lane'
import { CROSS_CHAIN_FEE_BPS, LINK_SWAP_FEE_BPS, TREASURY_ADDRESS } from '@/lib/fees'
import { INTENT_SLUG_RE, mintSlug } from '@/lib/intent-links'
import prismaDb from '@/lib/db'
import { fiatClause, fiatInAsk, mentionsFiat, prettyChainWord } from '@/lib/chain-lexicon'
import { warmFiatRates } from '@/lib/ecb-fx'
import { arbitrumUsdcBalance, buildHlExecTurn, fetchHlSnapshot, hlAgentOf, HL_MIN_DEPOSIT_USDC, hlCanonicalAsk, hlMinOpenUsd, hlOpenCollateralShortfall, hlRestingNearMiss, hlUnsizedChips, nearestHlCoins, parseHlIntent, type HlOpenShortfall, type HlOrderIntent } from '@/lib/hyperliquid-exec'
import { parseGuardianArm } from '@/lib/hl-guardian'
import { fenceGuardianCoin } from '@/lib/hl-guardian-fence'

import { hlOrderListings, hlPerpUniverse } from '@/lib/hl-universe'
import { HL_BUILDER_DEXES, HL_BUILDER_DEX_NAMES, hlDexOf, hlTickerOf, isOrderableHlDex, orderableHlTickers, resolveHlCoin } from '@/lib/hl-dex'
import { hlWaitingOrderRules, rescueIntent } from '@/lib/intent-rescue'
import { starterDoor } from '@/lib/starter-door'
import { lookOnlyDoor } from '@/lib/look-only-door'
import { HOUSE_UNAVAILABLE_REPLY } from '@/lib/fetch-words'
import { buildFailedTurn, HOUSE_DOWN_CHIPS, leaksBuildPlumbing, swapAskSentence } from '@/lib/build-failure'
import { buildsNatively } from '@/scripts/ask-ladder'
import { noPoolChips, nothingToSellChips, unpriceableSellChips } from '@/lib/wall-chips'
import { armGuardianPolicy } from '@/lib/hl-guardian-store'
import { hlAutoChatTurn } from '@/lib/hl-auto-chat'
import { compileJobAsk, stampSwapFeeTier, type CompiledJob } from '@/lib/jobs'
import { planEthSupply } from '@/lib/aave-exec'
import { wrapGasReserveWei } from '@/lib/weth-wrap'
import { advanceJob, createJob, type JobBirth } from '@/lib/jobs-runner'
import { signJobToken } from '@/lib/job-token'
import { runDcaTurn } from '@/lib/dca-exec'
import { parseRebalanceAsk } from '@/lib/rebalance'
import { rebalanceTurnFor } from '@/lib/rebalance-exec'
import { parseMosaicAsk } from '@/lib/mosaic'
import { mosaicTurnFor } from '@/lib/mosaic-exec'
import { isInternalRun } from '@/lib/internal-run'
import { recordTurn } from '@/lib/journey-server'
import { AFFORDABILITY_SHORT_PATH, gateSignablePayload } from '@/lib/affordability'
import { preflightAffordabilityNote, preflightJob, recheckClarify } from '@/lib/job-preflight'
import { runSpotGuardTurn } from '@/lib/spot-guard-exec'
import {
  aaveAgentOf,
  competingVenueOf,
  parseAaveSupply,
  parseAaveSupplyFollowUp,
  pickSupplyReserve,
  resolveSupplyAmount,
  guardAaveSupplyBuild,
  aaveSupplyPending,
  parseAaveOp,
  parseAaveOpFollowUp,
  aaveOpPending,
  guardAaveOpBuild,
  pickWithdrawPosition,
  pickRepayPosition,
  pickBorrowReserve,
  reserveForOp,
  reserveLegIds,
  parseUsd,
  AAVE_OP_PENDING_KINDS,
  type AaveSupplyParams,
  type AaveOpParams,
  type AaveAmountRule,
  type AaveBuiltPlan,
  type AaveReserveRow,
  type AavePortfolioSupplyRow,
  type AavePortfolioBorrowRow,
  type AavePortfolioPosition,
  type PickedReserve,
} from '@/lib/aave-supply'
import {
  morphoAgentOf,
  morphoCompetingVenueOf,
  parseMorphoLend,
  parseMorphoLendFollowUp,
  resolveMorphoLendAmount,
  morphoLendPending,
  parseMorphoOp,
  parseMorphoOpFollowUp,
  morphoOpPending,
  guardMorphoOpBuild,
  pickLendMarket,
  pickCollateralMarket,
  pickSuppliedPosition,
  pickDebtPosition,
  pickCollateralPosition,
  pickBorrowPosition,
  MORPHO_SINGLETON,
  MORPHO_OP_PENDING_KINDS,
  type MorphoLendParams,
  type MorphoOpParams,
  type MorphoAmountRule,
  type MorphoBuiltPlan,
  type MorphoMarketRow,
  type MorphoPositionRow,
} from '@/lib/morpho-supply'
import {
  assertInfoMatchesParams,
  assertTokenIdentity,
  impliedLoanPriceUsd,
  morphoChainName,
  resolveMorphoMarketParams,
  type MorphoMarketInfo,
} from '@/lib/morpho-exec'
import { policyCheck, buildReport } from '@/lib/tx-guardrails'
import { buildGuardrailedOrder } from '@/lib/cow-build'
import { parseNftAsk, parseNftListAsk, parseNftMarketAsk, parseNftTransferFollowUp, nftAskFromPending, nftTransferPending, buildNftBuy, buildNftTransfer, buildNftListing } from '@/lib/nft-layer'
import { chainListSentence, nftGalleryChains, readNftGallery } from '@/lib/nft-gallery'
import { marketReplyCopy, readNftOffers, readNftWorth } from '@/lib/nft-market'
import { parseTransferSegment, buildTransferArtifact, sendAmountPhrase } from '@/lib/transfer-exec'
import { isCoreActionAsk, runCoreActionLayers, runCoreNearMiss, type CoreTurnCtx } from '@/lib/core-actions'
import { buildUniswapSwap, NoV3PoolError, v3ApprovalSteps } from '@/lib/uniswap-venue'
import { buildUniswapV4Swap, NoV4PoolError, GatedV4PoolError, buildPolicyPoolSwap, isPolicyPoolRefusal } from '@/lib/uniswap-v4'
import { namesPolicyPool, policyPoolRouteFor, type PolicyPoolRoute } from '@/lib/policy-pool/venue'
import { POLICY_POOL_BUILD_PATH, POLICY_POOL_REFRESH_KIND, POLICY_POOL_VENUE, policyPoolChainName, policyPoolConfig } from '@/lib/policy-pool/config'
import { readOrigin as readDeskOrigin } from '@/lib/broker-origin'
import { buildLifiSwap, NoLifiRouteError } from '@/lib/lifi-venue'
import { OffTapeError, TapeUnavailableError } from '@/lib/stock-tape'
import { fundChipFor, onrampEnabled, ONRAMP_NETWORK_LABEL } from '@/lib/onramp'
import { swapShortfallTurn, buyDollarsOf } from '@/lib/swap-shortfall'
import { planSpendRetarget, spendRetargetNote, SPEND_RETARGET_TRIES } from '@/lib/swap-spend-retarget'
import { liveSwapGasFloorEth } from '@/lib/gas-floor'
import { cardBuyResume, cardBuyTurn, type CardBuyAsk } from '@/lib/card-buy'
import { layerCardDoorCopy, layerFundChip, layerShortfallTurn, type LayerShortfallAsk, type LayerShortfallTurn } from '@/lib/layer-shortfall'
import { fundingOriginWords } from '@/lib/funding-origins'
import { FEATURED_STOCKS, parseStockListAsk, robinhoodStocks } from '@/lib/stock-list'
import { spotChainLine, spotHomeChainId, tokenHome } from '@/lib/token-home'
import { inferSpotChainLive, spotInferenceToken, spotMarketChainsLive } from '@/lib/spot-chain-infer'
import { NEVER_MIND_RESUME_RE } from '@/lib/funding-path'
import { cleanServerName } from '@/lib/utils'
import { buysOrigin, fundingSourceSymbols, GAS_TOPUP_ETH, lifiDestination, minLegNote, offChainStableSource, valueLegUsd, parseRhFundingFollowUp, planDownsizedRobinhoodBuy, planRobinhoodFundingAdvice, readFundingShortfall, rhFundingPending, robinhoodBuyNeedUsd, ROBINHOOD_CHAIN_ID } from '@/lib/lifi-bridge'
import { preflightFundedBuy, unfillableBuyCopy, unfillableFundedBuyReason } from '@/lib/venue-preflight'
import { describeInflightDeposit, inflightPendingData } from '@/lib/inflight-funding'
import { resolveToken, tokenDecimals, humanToAtoms } from '@/lib/cow'
import { COW_VAULT_RELAYER } from '@/lib/cow-guardrails'
import { chartPairFor, parseChartAsk } from '@/lib/charts'
import { marketReadAsk, marketReadChips, marketReadWords } from '@/lib/market-read'
import { symbolName } from '@/lib/markets'
import { NEXT_STEP_QUESTION, refusalNextSteps } from '@/lib/refusal-next-step'
import { readTape, techSummary } from '@/lib/markets-ai-context'
import { FEEDS_NOT_FOR_REPLIES, getNews, ageLabel } from '@/lib/news'
import { ensureTokenList } from '@/lib/token-list'
import { pairStockToken, stockChipLabel } from '@/lib/stock-pairing'
import { resolveProposal } from '@/lib/snapshot-read'
import { detectGovernanceIntent, runGovernanceTurn } from '@/lib/governance'
import { sanitizeWorkingContext, contextBlockForPlanner, type WorkingContext, extractEntities, carryContext } from '@/lib/working-context'
import { getSessionAddress } from '@/lib/auth'
import { hasGuardianStep, mutationGate, sessionOwnsWallet } from '@/lib/chat-mutation-gate'
import { bumpAndCheckUnsignedTurn, clientIpFrom, turnLimitReply } from '@/lib/turn-limits'
import { admitHouseTurn } from '@/lib/billing'
import { answerGateReply } from '@/lib/answer-gate-copy'
import { resolveInferenceKey, noteInferenceKeyFailure } from '@/lib/byok'
import { houseModelText } from '@/lib/house-model'
import { enterInferenceScope, inferenceScope } from '@/lib/inference-context'
import type { InferenceSurface } from '@/lib/inference-meter'
import { recordEmbedSighting, resolveEmbedKey } from '@/lib/embed-key'
import { walletContextLine } from '@/lib/wallet-context'
import { grantViolation, type GrantPolicy } from '@/lib/spend-grant'
import {
  getActiveGrant,
  spentTodayUsd,
  spentTotalUsd,
  recordLedger,
  toPolicy,
} from '@/lib/grant-store'
import {
  loadPlannableEndpoints,
  plannerPrompt,
  parsePlannerPicks,
  buildSmartRequest,
  type PlannableEndpoint,
  type PlannedPick,
  type ConversationTurn,
} from '@/lib/endpoint-planner'
import { loadCatalog } from '@/lib/catalog'
import { routeMessage, selectInferenceProvider, compactForSynthesis, dedupePlannerPicks, type TraceStep, type SmartPick } from '@/lib/router'
import { buildSignableArtifact } from '@/lib/transaction-layer'
import { guardPlannerArtifact } from '@/lib/planner-artifact-guard'
import { resolveActiveServers } from '@/lib/active-servers'
import { followAskApps } from '@/lib/ask-apps'
import { noteAddedApps, noteLinkSlug, noteRescue, turnScope, withTurnScope } from '@/lib/turn-scope'
import { resolveCreatorPayout } from '@/lib/creator-split'
import { creatorStamp } from '@/lib/swap-exec'
import { portfolioFromToolResult, type PortfolioDisplay } from '@/lib/portfolio-display'
import { parseClarify, type ClarifyOption, type ClarifyRequest } from '@/lib/clarify'
import type { EntityRef } from '@/lib/working-context'
import { isCacheable, routeCacheKey, getCached, setCached } from '@/lib/route-cache'
import { recordRouteEvent, routeSavings } from '@/lib/route-telemetry'
import { newTurnId, recordTraceLine } from '@/lib/route-trace'
import { recordIncident } from '@/lib/incidents'
import type { RouterDecision } from '@/lib/router'

// x402 signing + paid fetch need the Node runtime.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** One trace line per native-layer refusal that went through the card door
 *  (lib/layer-shortfall): what the scan saw, and which chip — if any — rode
 *  along, so a trace tells a closed door from a withheld one. */
function traceLayerShortfall(trace: (event: unknown) => void, layer: string, facts: FundingRefusalFacts, turn: LayerShortfallTurn) {
  const fund = turn.clarify?.options.find((o) => o.fund)?.fund
  trace({
    type: 'note',
    level: 'warn',
    label:
      `${layer}: the funding scan can't cover the ~$${facts.needUsd} plan${facts.empty ? ' — the wallet is empty on every scanned chain' : ''} — ` +
      (fund ? `honest refusal + a card chip ($${fund.presetFiatUsd} preset, the resume fires on arrival)` : facts.strandedCovers ? 'honest refusal, no card door (stranded USDC covers it — a dollar of gas is the fix)' : 'honest refusal, no card door'),
  })
}

/**
 * "You have an intent — we do the rest," with NO ok-step: a Hyperliquid OPEN
 * against an under-collateralized account compiles straight into the FUNDED
 * job — deposit prepended, bridge legs when the USDC lives on another chain,
 * an Arbitrum gas leg when the deposit couldn't pay for itself — and the
 * JobCard opens with step 1 built. The signature is the consent (standing
 * rule): nothing moves until the user signs each step, and the job cancels
 * from the card. Live lesson (2026-07-23, /p/GfXoBe65B93U): the chip version
 * stalled — the visitor typed "ok" instead of tapping, the turn fell to the
 * planner, which improvised a confirmation flow and a dead end. Returns null
 * to fall through to the caller's normal path (every guard fails closed).
 */
async function hlAutoFundedJobTurn(
  short: HlOpenShortfall,
  /** The open that leads the ask (the lone HL gate's intent, or a job's lead
   *  step) — names the position when the wallet can't fund it. */
  intent: HlOrderIntent,
  message: string,
  walletAddress: string,
  nativeTrace: (event: unknown) => void,
  /** Link fee tier of the turn (validated in POST) — stamped onto any
   *  native-swap legs the funded job compiles (lib/jobs stampSwapFeeTier). */
  linkFeeBps?: number,
  /** Our own harness/drill turn (lib/internal-run.ts) — stamps the job. */
  internalRun = false,
  /** Where the ask arrived (lib/jobs-runner JobBirth) — stamps the job. */
  birth: JobBirth = {},
): Promise<NextResponse | null> {
  const fundedAsk = `deposit ${short.depositUsdc} USDC to Hyperliquid, then ${message.trim()}`
  const arbUsdc = await arbitrumUsdcBalance(walletAddress).catch(() => null)
  if (arbUsdc === null) return null
  const usdcShort = Number(Math.max(0, short.depositUsdc - arbUsdc).toFixed(2))
  // amountHuman 0 = gas-only probe: Arbitrum USDC covers the deposit, but a
  // gas-stranded wallet still gets its ETH leg (the live 2026-07-23 wall:
  // 12.99 USDC on Arbitrum, zero Arbitrum ETH — "covers it" was a lie).
  const offer = await offerFundingPlan({
    user: walletAddress,
    need: { chainId: 42161, token: 'USDC', amountHuman: usdcShort, followupResume: fundedAsk, actionLabel: 'the Hyperliquid position' },
    trace: nativeTrace,
  })
  if (offer && 'insufficient' in offer) {
    // The card door (lib/layer-shortfall). The resume is the ask itself, not
    // `fundedAsk`: on return this function runs again, the landed ETH on
    // Ethereum is a source, and the funded job compiles outright. A
    // "deposit …, then" prefix would lead with a deposit the wallet can't
    // fund on Arbitrum yet. Live 2026-08-27: two strangers, "I want a 2X Long
    // $12 of HYPE …", walled twice each with no way forward.
    const size = intent.notionalUsd ? `$${intent.notionalUsd} of ` : intent.sizeUnits ? `${intent.sizeUnits} ` : ''
    const turn = layerShortfallTurn({
      ask: {
        layer: 'hl-open',
        what: `go ${intent.isBuy === false ? 'short' : 'long'} ${size}${intent.coin}${intent.leverage ? ` at ${intent.leverage}x` : ''} on Hyperliquid`,
        resume: message.trim(),
        chainId: 42161,
        token: 'USDC',
        lead: `🚫 The position needs about $${short.depositUsdc} of USDC reaching Hyperliquid and the wallet can't cover it yet.`,
        needLine: `The position needs about $${short.depositUsdc} of USDC on Hyperliquid as collateral.`,
        holdsUnscanned: short.withdrawableUsd > 0,
      },
      refusal: offer,
    })
    traceLayerShortfall(nativeTrace, 'hl auto-fund', offer, turn)
    // Never words only (squad lane1): with no card door to offer, the ask
    // itself rides as the chip to press once money is there. The same turn
    // re-reads the wallet and compiles the funded job.
    const recheck = turn.clarify ? null : recheckClarify(message)
    return NextResponse.json(recheck ? { ...turn, clarify: recheck } : turn)
  }
  let resume = fundedAsk
  if (offer) {
    const first = offer.clarify.options[0]
    if (!first || /never mind/i.test(first.resume)) return null
    resume = first.resume
  } else if (usdcShort > 0) {
    // Funding was needed but couldn't be planned (scan/pricing down) — the
    // normal path's balance guard explains itself.
    return null
  }
  const compiled = compileJobAsk(resume)
  if (!compiled || 'problem' in compiled || 'clarify' in compiled) {
    nativeTrace({ type: 'note', level: 'warn', label: `hl auto-fund: the funded ask didn't compile — falling through (${resume.slice(0, 140)})` })
    return null
  }
  nativeTrace({
    type: 'status',
    label: `hl auto-fund: open is under-collateralized ($${short.withdrawableUsd.toFixed(2)} withdrawable vs ~$${short.notionalUsd} notional) — compiled the funded job directly: ${compiled.title.slice(0, 160)}`,
  })
  // Same rule as every other job door (lib/venue-preflight.ts): no funding
  // legs move for a buy no venue can fill. An HL-collateral plan carries no
  // such buy today, so this is a no-op that keeps the invariant literal.
  const hlUnfillable = await unfillableFundedBuyReason(compiled)
  if (hlUnfillable) {
    nativeTrace({ type: 'note', level: 'warn', label: `hl auto-fund: venue pre-flight refuses the funded job — ${hlUnfillable.slice(0, 160)}` })
    return NextResponse.json({ reply: `🛑 ${hlUnfillable}`, buildPath: 'native-job' })
  }
  const job = await createJob(walletAddress, stampSwapFeeTier(compiled, linkFeeBps, turnScope()?.linkSlug), 'chat', { internal: internalRun, ...birth })
  await advanceJob(job).catch(() => {})
  const gasLegNote = /\b(?:to|for) eth on arbitrum\b/i.test(resume) ? ' (plus a little Arbitrum ETH so the deposit can pay its own gas)' : ''
  return NextResponse.json({
    reply:
      `📈 **We can make this happen.** The ~$${short.notionalUsd} position needs about $${short.depositUsdc} of collateral on Hyperliquid first${gasLegNote} — so the whole path is lined up as one job: **${job.title}**. ` +
      `Every step is built and guard-checked when it's your turn to sign; nothing moves without your signature, and you can cancel from the card.`,
    jobId: job.id,
    jobToken: signJobToken(job.id, walletAddress),
    buildPath: 'native-job',
  })
}

interface Receipt {
  name: string
  endpoint: string
  priceUsd: string
  txHash?: string
  ok: boolean
  note?: string
}

/** A planned paid call — round-tripped to the browser so the wallet can sign it. */
interface PlannedCall {
  id: string
  role: 'data' | 'inference'
  name: string
  host: string
  priceUsd: string
  endpoint: string
  url?: string // data url (with query)
  method?: string // data call method (default GET); smart POSTs carry a body
  body?: string // JSON body for smart POST calls
  tool?: string // inference tool name (mcp) or gateway model id (http)
  protocol?: 'mcp' | 'http' // inference transport (default mcp)
  mcp?: boolean // data call is an MCP tools/call (parse the JSON-RPC result)
  prepared: PreparedPayment | null // null = endpoint didn't require payment
}

/** Smart endpoints planned for selected, non-hand-wired services (USE_DB only). */
async function loadSmartEndpoints(listedOnly: McpServer[]): Promise<PlannableEndpoint[]> {
  if (process.env.USE_DB !== 'true' || !process.env.DATABASE_URL) return []
  try {
    return await loadPlannableEndpoints(listedOnly.map((s) => s.slug).filter(Boolean))
  } catch (err) {
    console.warn('smart endpoints unavailable:', err instanceof Error ? err.message : err)
    return []
  }
}

/** Max prior turns + per-turn chars threaded into prompts (keeps cost bounded). */
const HISTORY_TURNS = 6
const HISTORY_CHARS = 600

/**
 * Sanitize client-supplied conversation history: keep only well-formed
 * user/assistant turns, strip our own footers/diagnostics from assistant
 * messages (they're UI scaffolding, not content), trim, and cap to the last
 * few turns so the planner + answer have context without unbounded prompt cost.
 */
export function sanitizeHistory(raw: unknown): ConversationTurn[] {
  if (!Array.isArray(raw)) return []
  const out: ConversationTurn[] = []
  for (const m of raw) {
    const role = (m as { role?: unknown }).role
    const content = (m as { content?: unknown }).content
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') continue
    // Drop the appended "ℹ️ Not called…", "⚙️ Diagnostics…", "💸 …" scaffolding.
    const clean = content.split(/\n\n(?:ℹ️|⚙️|💸)/)[0].trim()
    if (clean) out.push({ role, content: clean.slice(0, HISTORY_CHARS) })
  }
  return out.slice(-HISTORY_TURNS)
}

/** Recent conversation rendered for the answer prompt. */
function answerHistoryBlock(history: ConversationTurn[]): string {
  if (history.length === 0) return ''
  return history.map((h) => `${h.role === 'assistant' ? 'Assistant' : 'User'}: ${h.content}`).join('\n')
}

/** Ask the inference model to pick endpoints + params for the user message. */
async function planSmartPicks(
  inference: McpServer,
  message: string,
  smart: PlannableEndpoint[],
  history: ConversationTurn[] = [],
  ctx?: WorkingContext,
  /** User address for the "$USER_ADDRESS" context token (see PlanContext). */
  userAddress?: string,
): Promise<{ picks: PlannedPick[]; dropped: PlannableEndpoint[]; txHash?: string; clarify?: ClarifyRequest }> {
  const { text, txHash } = await callInference(inference, plannerPrompt(message, smart, history, contextBlockForPlanner(ctx), { userAddress }), 'chat-plan')
  // Never pay two services for the same capability — keep the best per
  // capability (same dedup the Auto-Router applies). dropped → surfaced as notes.
  const { picks, dropped } = dedupePlannerPicks(parsePlannerPicks(text, smart), smart)
  // RR17: the planner may ask instead of pick — honored only with zero picks.
  const clarify = picks.length === 0 ? parseClarify(text) ?? undefined : undefined
  return { picks, dropped, txHash, clarify }
}

/**
 * POST wrapper — the ask-failure choke point (lib/ask-failure.ts). The
 * ladder has ~20 refusal/fall-through returns; instrumenting each one is a
 * maintenance treadmill, so the turn's FINISHED JSON is inspected here
 * instead: a money-shaped ask that ended with no actionable artifact (no
 * tx/order/job/chips) is logged, and the funds snapshot runs after the
 * response is sent. Streaming turns and phase-2 executes pass through
 * untouched; a logging crash never breaks a chat turn.
 */
/** Merge the apps the belt turned on into the turn's JSON reply (a stream
 *  or a non-JSON reply passes through untouched). lib/turn-scope. */
async function withAddedApps(res: Response, added: { id: string; slug: string; name: string }[] | undefined): Promise<Response> {
  if (!added || added.length === 0) return res
  if (!res.headers.get('content-type')?.includes('application/json')) return res
  const body = (await res.clone().json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return res
  return NextResponse.json({ ...body, addedMcps: added }, { status: res.status })
}

export async function POST(req: NextRequest) {
  let raw = ''
  try {
    raw = await req.text()
  } catch {
    /* fall through — the inner handler 400s on the empty body */
  }
  // The journey log stamps the ask when it arrived and the reply when it was
  // ready, not when after() got round to writing them.
  const turnStartedAt = Date.now()
  const turn = await withTurnScope(() => handleChatTurn(new NextRequest(req.nextUrl, { method: 'POST', headers: req.headers, body: raw })))
  let res = await prefixFiatClause(await fenceConnectAsk(await withAddedApps(turn.result, turn.scope.addedApps), raw), raw)
  const turnFinishedAt = Date.now()
  try {
    if (!raw || !res.headers.get('content-type')?.includes('application/json')) {
      // A streamed turn (the auto-router's SSE) has no JSON to read, but the
      // ask still happened: the journey log keeps it (lib/journey-server.ts).
      if (raw && req.headers.get('x-yf-no-ask-log') !== '1') {
        const streamedAsk = JSON.parse(raw) as Record<string, unknown>
        after(() => recordTurn(req.headers, streamedAsk, null, { streamed: true, startedAt: turnStartedAt, finishedAt: turnFinishedAt }))
      }
      return res
    }
    const reqBody = JSON.parse(raw) as Record<string, unknown>
    // THE affordability choke point (lib/affordability.ts, squad PATHS r3):
    // every signable leaving this route — native, planner passthrough,
    // cross-chain, any origin (/chat, /i, /embed) — is checked against the
    // wallet's live balance of what it SPENDS. Provably short → the artifact
    // is withheld and the reply names the shortfall; unknown → untouched.
    if (typeof reqBody.walletAddress === 'string' && isAddress(reqBody.walletAddress)) {
      const body = (await res.clone().json().catch(() => null)) as Record<string, unknown> | null
      if (body && (body.txRequest || body.txChain || body.orderRequest)) {
        const gated = await gateSignablePayload(body, reqBody.walletAddress, {
          log: (line) => console.warn(line),
          ask: typeof reqBody.message === 'string' ? reqBody.message : undefined,
          // A stable shortfall has nothing to buy, so it is answered from the
          // WALLET: what it holds by name, and the move re-origined (or the
          // bridge skipped) when the ask was a cross-chain one. Runs only on
          // the refusal path, where a ~1s scan is worth more than the wall.
          scan: () => scanFundingSources(reqBody.walletAddress as string).catch(() => null),
        })
        if (gated.verdict?.kind === 'short') res = NextResponse.json(gated.payload, { status: res.status })
      }
    }
    // Receipt verification (2026-09-01): record the built artifact's
    // {to, selector, chainId} for /i turns — the binding target a later
    // signed beacon's tx hash is verified against (lib/receipt-verify).
    // Runs for harness probes too (their signed drills verify like anyone).
    // S-2 (2026-09-08): EVERY wallet-bound build records — a first-party
    // chat / keyed-embed sign verifies against its own build the same way
    // (key CHAT_EXPECTATION_SLUG), so money follows the receipt everywhere.
    // RECEIPT BINDING (2026-11-04): the row carries the keccak256 of the EXACT
    // calldata built, the build moment and the chain head this server saw —
    // both captured BEFORE the response goes out, so an honest signature is
    // always later than both; only the write itself waits for `after`.
    if (typeof reqBody.walletAddress === 'string') {
      const artifactData = (await res.clone().json().catch(() => null)) as Record<string, unknown> | null
      const recordedAt = new Date()
      const heads = await observeChainHeads(builtTxsOf(artifactData).map((t) => t.chainId))
      after(() => recordTurnExpectations(reqBody, artifactData, { recordedAt, heads }))
    }
    // Every refusal carries a next step (POLISH/DEADENDS 2026-10-13,
    // lib/refusal-next-step): a money ask answered with words and nothing to
    // tap gets the sentences its own refusal names (“say … and I'll build
    // it”), a retry when the wall was a feed, and — for the planner's prose —
    // the grammar's read and the market's chart + lead order. The ORIGINAL
    // turn is what the failures queue logs below (a chip is not a fix).
    const askText = typeof reqBody.message === 'string' ? reqBody.message : ''
    const preData = (await res.clone().json().catch(() => null)) as Record<string, unknown> | null
    const preKind = classifyTurn(preData).kind
    if (reqBody.phase !== 'execute' && askText.trim() && moneyShaped(askText) && preData && (preKind === 'native-wall' || preKind === 'planner-answer' || preKind === 'blocked') && typeof preData.reply === 'string' && !preData.clarify) {
      const options = refusalNextSteps(askText, preData.reply, buildsNatively, { planner: preKind === 'planner-answer' })
      if (options.length) res = NextResponse.json({ ...preData, clarify: { question: NEXT_STEP_QUESTION, options }, nextSteps: true }, { status: res.status })
    }
    // The API harness provokes walls on purpose — its probes opt out.
    if (req.headers.get('x-yf-no-ask-log') === '1') return res
    // The journey log (lib/journey-server.ts): this ask and the shape of what
    // came back, on the same timeline the visitor's browser started. After
    // the response, so it costs the turn nothing.
    {
      const turnBody = (await res.clone().json().catch(() => null)) as Record<string, unknown> | null
      after(() => recordTurn(req.headers, reqBody, turnBody, { streamed: false, startedAt: turnStartedAt, finishedAt: turnFinishedAt }))
    }
    const message = askText
    if (reqBody.phase === 'execute' || !message.trim() || !moneyShaped(message)) return res
    const data = preData
    const kind = preKind
    if (!kind) return res
    const wallet =
      typeof reqBody.walletAddress === 'string' && isAddress(reqBody.walletAddress) ? getAddress(reqBody.walletAddress) : null
    const failureId = await recordAskFailure({
      wallet,
      prompt: message,
      reply: typeof data?.reply === 'string' ? data.reply : null,
      kind,
      buildPath: typeof data?.buildPath === 'string' ? data.buildPath : null,
      internal: isInternalRun(req.headers, reqBody),
    })
    // The scan is RPC-heavy — run it after the reply is on the wire.
    if (failureId && wallet) after(() => attachFundsSnapshot(failureId, wallet))
  } catch {
    /* the log must never break a chat turn */
  }
  return res
}

/** Content-origin fence on the connect gate (SECURITY-AUDIT §E5, belt for the
 *  client's connect-ask re-run): a "connect your wallet" reply carries
 *  `connectAsk` so the runtime can re-send the sentence the moment an address
 *  lands. When that sentence arrived on a LINK or EMBED origin AND routes value
 *  to an outside party (a send to 0x…/ENS, a token typed as an address, an NFT
 *  sale), the re-run would auto-fire a stranger's transfer on connect. Such a
 *  reply carries no `connectAsk` — the visitor presses send again after
 *  connecting, one more tap. One choke point for every connect-gate site. */
async function fenceConnectAsk(res: Response, raw: string): Promise<Response> {
  try {
    if (!raw || !res.headers.get('content-type')?.includes('application/json')) return res
    const reqBody = JSON.parse(raw) as { message?: unknown; intentLinkSlug?: unknown; embedKey?: unknown; embedOrigin?: unknown }
    if (!isThirdPartyOrigin(contentOriginOf(reqBody))) return res
    const message = typeof reqBody.message === 'string' ? reqBody.message : ''
    const verdict = outboundToThirdParty(message)
    if (!verdict.outbound) return res
    const data = (await res.clone().json().catch(() => null)) as Record<string, unknown> | null
    if (!data || typeof data.connectAsk !== 'string') return res
    const { connectAsk: _dropped, ...rest } = data
    void _dropped
    const headers = new Headers(res.headers)
    headers.delete('content-length')
    return NextResponse.json({ ...rest, connectAskHeld: verdict.reasons }, { status: res.status, headers })
  } catch {
    return res
  }
}

/** The reply of a turn the intent net re-entered with its one reading opens
 *  with what was read, and carries the reading (`rescue`) for the harness,
 *  the failures queue and the trace. A streamed turn (no JSON) passes as is. */
async function prefixRescuedReply(res: Response, label: string, rescue: { from: string; as: string; venue: string }): Promise<Response> {
  try {
    if (!res.headers.get('content-type')?.includes('application/json')) return res
    const data = (await res.clone().json().catch(() => null)) as Record<string, unknown> | null
    if (!data) return res
    const line = `🧭 I read that as **${label}**.`
    const reply = typeof data.reply === 'string' && data.reply.trim() ? `${line}\n\n${data.reply}` : line
    const headers = new Headers(res.headers)
    headers.delete('content-length')
    return NextResponse.json({ ...data, reply, rescue }, { status: res.status, headers })
  } catch {
    return res
  }
}

/** A turn whose ask carried a euro or pound amount says what the figure
 *  became and at which rate — ONE clause, on every reply a native layer
 *  priced from it (a native buildPath or a signable artifact; the planner's
 *  prose and a layer's own "how much" never used the number). The `fiat`
 *  field carries the same facts for the harness and the failures queue. The
 *  registry was warmed by handleChatTurn before any parse, so this reads the
 *  rate the grammars read. A streamed turn (no JSON) passes as is. */
async function prefixFiatClause(res: Response, raw: string): Promise<Response> {
  try {
    if (!raw || !res.headers.get('content-type')?.includes('application/json')) return res
    const reqBody = JSON.parse(raw) as { message?: unknown; phase?: unknown }
    if (reqBody.phase === 'execute' || typeof reqBody.message !== 'string') return res
    const fiat = fiatInAsk(reqBody.message)
    const clause = fiatClause(fiat)
    if (!fiat || !clause) return res
    const data = (await res.clone().json().catch(() => null)) as Record<string, unknown> | null
    if (!data) return res
    const priced = (typeof data.buildPath === 'string' && data.buildPath.startsWith('native-')) || !!(data.txRequest || data.txChain || data.orderRequest || data.jobId)
    if (!priced) return res
    const line = `💱 ${clause}.`
    const reply = typeof data.reply === 'string' && data.reply.trim() ? `${line}\n\n${data.reply}` : line
    const headers = new Headers(res.headers)
    headers.delete('content-length')
    return NextResponse.json({ ...data, reply, fiat: { currency: fiat.currency, amount: fiat.amount, usd: fiat.usd, rate: fiat.rate, via: fiat.via } }, { status: res.status, headers })
  } catch {
    return res
  }
}

async function handleChatTurn(req: NextRequest): Promise<Response> {
  try {
    const body = await req.json()
    // Our own harness/drill turn (lib/internal-run.ts): every job this turn
    // creates is stamped so the GTM arc never reads it as a stranger.
    const internalRun = isInternalRun(req.headers, body)

    // ── Phase 2 (wallet): execute with client-provided signatures ────────────
    if (body.phase === 'execute') {
      // Phase 2 runs ONLY a plan phase 1 wrote (lib/plan-ticket). It used to
      // trust the echoed plan: the URLs it fetched and the house answer it
      // produced were the body's word, ahead of the turn fence and the gate.
      const execPlan = Array.isArray(body.plan) ? (body.plan as PlannedCall[]) : []
      const vouched = verifyPlanTicket(body.ticket, {
        message: String(body.message ?? ''),
        history: sanitizeHistory(body.history),
        capabilities: typeof body.capabilities === 'string' ? body.capabilities.slice(0, 4000) : '',
        plan: execPlan,
      })
      if (!vouched) return NextResponse.json({ reply: PLAN_TICKET_REFUSAL, planTicket: 'refused' })
      return await executeWithSignatures(
        String(body.message ?? ''),
        execPlan,
        (body.signatures ?? {}) as Record<string, string>,
        Array.isArray(body.listedOnly) ? (body.listedOnly as McpServer[]) : [],
        Array.isArray(body.notes) ? (body.notes as string[]).filter((n) => typeof n === 'string').slice(0, 8) : [],
        sanitizeHistory(body.history),
        typeof body.turnId === 'string' ? body.turnId : undefined,
        sanitizeWorkingContext(body.workingContext),
        typeof body.walletAddress === 'string' && isAddress(body.walletAddress)
          ? getAddress(body.walletAddress)
          : undefined,
        typeof body.capabilities === 'string' ? body.capabilities.slice(0, 4000) : '',
      )
    }

    const message: string = body.message ?? ''
    const history = sanitizeHistory(body.history)
    // Structured state from the previous turns (RR2) — the scope we operated
    // in + the exact list the user was shown. Client-echoed like `history`,
    // sanitized + age-expired here. Follow-ups resolve against THIS, not
    // regexes over the last reply's prose.
    const workingContext = sanitizeWorkingContext(body.workingContext)
    // /i-originated turns carry their link slug (C2b): link-priced SPOT flow
    // pays LINK_SWAP_FEE_BPS while organic chat keeps the base rate. The
    // slug is validated against the DB (exists + not revoked); anything else
    // — malformed, unknown, lookup failure — falls OPEN to the organic rate,
    // which is the price anyone can get in chat anyway, so omission is not
    // an evasion vector. LiFi + cross-chain + jobs keep their own rates
    // (conscious C2b scope cut, documented in HANDOFF-yeetcall-gtm).
    const turnLinkSlug: string | undefined =
      typeof body.intentLinkSlug === 'string' && INTENT_SLUG_RE.test(body.intentLinkSlug) ? body.intentLinkSlug : undefined
    let swapFeeBps: number | undefined
    if (turnLinkSlug) {
      const link = await prismaDb.intentLink
        .findUnique({ where: { id: turnLinkSlug }, select: { revoked: true } })
        .catch(() => null)
      if (link && !link.revoked) {
        swapFeeBps = LINK_SWAP_FEE_BPS
        // The builders pay this link's creator inside the swap (lib/creator-split).
        noteLinkSlug(turnLinkSlug)
      }
    }
    // The working set is resolved SERVER-SIDE: the client names slugs, the
    // directory supplies endpoint/callable/protocol/price, and only live
    // (approved) rows resolve — lib/active-servers.ts. A set made entirely of
    // off-directory rows answers plainly instead of calling what the client
    // typed (SECURITY-AUDIT-2026-09-08 §A/§B).
    const resolvedSet = await resolveActiveServers(body.activeServers, req.headers)
    const activeServers: McpServer[] = resolvedSet.servers
    if (resolvedSet.dropped.length > 0 && activeServers.length === 0) {
      return NextResponse.json({
        reply: `The MCP${resolvedSet.dropped.length > 1 ? 's' : ''} in your set (${resolvedSet.dropped.slice(0, 4).join(', ')}) ${resolvedSet.dropped.length > 1 ? 'are' : 'is'} not in the Pantessa directory — or not approved yet. Pantessa only routes to reviewed MCPs. Pick from the directory, or request yours from the ＋ menu and a reviewer will look at it.`,
        notes: [`Dropped off-directory servers: ${resolvedSet.dropped.join(', ')}`],
      })
    }
    // "Not now" — the decline chip every funding refusal carries. Its resume
    // is ours ("Never mind — leave my funds where they are."), so answer it
    // here, deterministically: it used to fall to the planner, which spent a
    // house-model inference (and a guest ask) to say "Understood" and then
    // appended an add-a-paid-engine diagnostics line — on a stranger's
    // first dead end (squad gtm 2026-09-08). Nothing was built or spent.
    if (NEVER_MIND_RESUME_RE.test(message.trim())) {
      return NextResponse.json({
        reply: 'Left as is — nothing was built, nothing was spent. Ask again whenever the funds are there, or try something else.',
        buildPath: 'native-decline',
      })
    }
    // Client-supplied turn id → the manual path records its reasoning to
    // route_trace_lines so the in-chat engine terminal can poll it live.
    const clientTurnId: string | undefined =
      typeof body.turnId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(body.turnId) ? body.turnId : undefined
    // The native tx-build layers' routing decisions were INVISIBLE — the
    // engine pane only showed planner lines, so a parse fall-through read as
    // the MCP failing (live 2026-07-13: "can I supply 1 more USDC" → planner
    // → -32602, with no hint the native Aave layer had declined). Negative
    // seq base keeps these ordered BEFORE the planner/burner sections' seq 0+
    // when a declined ask falls through to them on the same turn id.
    let nativeSeq = -1000
    const nativeTrace = clientTurnId
      ? (event: unknown) => recordTraceLine(clientTurnId, nativeSeq++, event, 'wallet')
      : () => {}
    // ── Euros and pounds (2026-11-03) ── every grammar below reads the ONE
    // money slot (lib/chain-lexicon normalizeDollarWords), which rewrites
    // "€20 of ETH" to "$23.24 of ETH" at the ECB rate — but only at a rate
    // PUBLISHED in this process, so the feed is warmed here, before the first
    // parse. With no rate (GBP on a feed outage with nothing cached) the
    // figure stays "€20", which no grammar reads: an honest "how much"
    // instead of twenty dollars for twenty euros. The reply's clause and the
    // `fiat` field are added at the POST exit (prefixFiatClause) from the
    // same registry, so the user sees the figure the grammars parsed.
    if (mentionsFiat(message)) {
      await warmFiatRates()
      const fiat = fiatInAsk(message)
      const clause = fiatClause(fiat)
      if (fiat && clause) nativeTrace({ type: 'status', label: `money: ${clause} — every grammar below reads $${fiat.usd}` })
      else if (fiat) nativeTrace({ type: 'note', level: 'warn', label: `money: ${fiat.sign}${fiat.amount} — no ${fiat.currency} rate is published (feed down, nothing cached) — the figure stays unread, never a face-value dollar` })
    }
    if (resolvedSet.dropped.length > 0 || resolvedSet.keptUnresolved.length > 0) {
      nativeTrace({
        type: 'status',
        label: `working set resolved server-side — ${activeServers.length} live${resolvedSet.dropped.length ? `, dropped off-directory: ${resolvedSet.dropped.join(', ')}` : ''}${resolvedSet.keptUnresolved.length ? `, kept unresolved (direct traffic): ${resolvedSet.keptUnresolved.join(', ')}` : ''}`,
      })
    }
    const walletAddress: string | undefined =
      typeof body.walletAddress === 'string' && isAddress(body.walletAddress)
        ? getAddress(body.walletAddress)
        : undefined
    // Does the SIWE session OWN the asserted wallet? Builds never need it
    // (the signature is the proof — rule 6), but the standing-state
    // mutations below (guardian arm, DCA/spot manage, guardian job steps)
    // change what happens to a wallet with no signature at all, so they
    // require it — lib/chat-mutation-gate (SECURITY-AUDIT §B2/§E4).
    const sessionAddress = await getSessionAddress()
    const walletProven = sessionOwnsWallet(sessionAddress, walletAddress)
    // The chat chain picker's selection — the chain the user made first-class
    // for this session. Untrusted client value; only registry ids survive.
    const selectedChainId = sanitizeChainId(body.selectedChainId)

    if (!message.trim()) {
      return NextResponse.json({ error: 'message is required' }, { status: 400 })
    }

    // ── Embed attribution: which key + host origin this turn came from ──────
    // A valid `yfe_` key bills the KEY OWNER's plan for house answers (the
    // host pays for their visitors); with or without a key, the turn bumps
    // the (key, origin) row in the embeds ledger. Self-reported telemetry —
    // fire-and-forget, never blocks the turn.
    const embedBill =
      typeof body.embedKey === 'string' ? await resolveEmbedKey(body.embedKey) : null
    const embedOrigin =
      typeof body.embedOrigin === 'string' && body.embedOrigin ? body.embedOrigin.slice(0, 200) : undefined
    // Content-origin fence (SECURITY-AUDIT §C/E5): a turn that rides an
    // intent link or an embed host carries a stranger's sentence. A few
    // builds harden on that origin alone (lib/content-origin).
    const contentOrigin = contentOriginOf({ intentLinkSlug: turnLinkSlug, embedKey: body.embedKey, embedOrigin })
    // ── Apps follow the ask (2026-09-24). A typed money ask arriving without
    //    the first-party app its sentence needs used to meet the add-the-dapp
    //    door below ("it just needs the Aave dapp … then press send again").
    //    The client adds those apps before it sends now (typedAskAppSlugs);
    //    this is the belt for a client that didn't (an older bundle, the API,
    //    a chip composed on a page with no directory): the same rule, the
    //    same first-party fence, resolved against the directory this request
    //    already loaded. The row joins `activeServers` for THIS turn — every
    //    door site reads its agent from there — and the reply echoes
    //    `addedMcps` (lib/turn-scope → the POST wrapper) so the rail lights
    //    up and the user can undo it. Never on an embed: the host owns that
    //    set (mountPantessaChat `mcps`), and it is capped at four.
    if (contentOrigin !== 'embed') {
      const followed = followAskApps(message, activeServers, resolvedSet.catalog)
      if (followed.length > 0) {
        activeServers.push(...followed)
        noteAddedApps(followed)
        nativeTrace({ type: 'status', label: `apps follow the ask: added ${followed.map((r) => r.name).join(' + ')} to this turn's set — the sentence composes ${followed.length === 1 ? 'it' : 'them'} (typed ask, first-party free app${followed.length === 1 ? '' : 's'}; the reply carries addedMcps)` })
      }
    }
    if (embedOrigin) {
      void recordEmbedSighting({
        embedKeyId: embedBill?.id ?? '',
        ownerAddress: embedBill?.ownerAddress ?? null,
        origin: embedOrigin,
        bumpTurn: true,
      })
    }

    // ── Unsigned-turn abuse fence (#553 follow-up). Connect-to-act means the
    // guest lane reaches real work — house inference, planner tokens, RPC
    // scans — without a signature, and a cycling burner mints a fresh free
    // allowance per wallet. Meter unsigned, non-embed turns per IP + wallet
    // BEFORE any expensive path runs; the wall is a polite reply whose
    // escape hatch is signing in (rule 6 intact — an invitation, never an
    // auto-fired SIWE). Signed sessions and embed-key turns pass untouched.
    // A turn the intent net re-entered with its one reading was metered on
    // the way in (the scope marks it — never the body); one ask, one bump.
    if (!embedBill && !sessionAddress && !turnScope()?.rescue) {
      const limited = await bumpAndCheckUnsignedTurn(clientIpFrom(req.headers), walletAddress)
      if (limited) {
        return NextResponse.json({
          reply: turnLimitReply(limited),
          rateGate: { scope: limited, signInLifts: true },
        })
      }
    }

    // ── Whose key, whose answers (pricing v2) ────────────────────────────────
    // PROVEN owner = the embed key's owner (the host pays for their visitors)
    // or the SIWE session. The body's `walletAddress` is client-asserted: it
    // keys the free taste and nothing a person paid for (lib/billing PROOF
    // RULE). A BYOK key — the host's, when they opted their embeds in, else
    // the signed-in user's own — runs every house-model call in this request
    // (lib/inference-context reaches all of them) and is admitted without
    // touching any allowance.
    const provenOwner = embedBill?.ownerAddress ?? sessionAddress ?? null
    const hostKey = embedBill ? await resolveInferenceKey(embedBill.ownerAddress, { forEmbed: true }) : null
    const byok = hostKey ?? (await resolveInferenceKey(sessionAddress))
    enterInferenceScope({
      apiKey: byok?.apiKey,
      keyOwner: byok ? (hostKey ? embedBill?.ownerAddress : sessionAddress) ?? null : null,
      synthModel: byok?.synthModel,
      owner: provenOwner ?? walletAddress ?? null,
    })
    /** ONE admission for ONE house-answered turn. Every door that reaches the
     *  house model calls this first — the manual path's choke point, the
     *  auto-router and the governance turn (both were unmetered before v2). */
    const gateHouseAnswer = async (): Promise<{ refusal: NextResponse | null; remaining: number; lane?: string }> => {
      const adm = await admitHouseTurn({
        owner: provenOwner,
        wallet: walletAddress,
        ip: clientIpFrom(req.headers),
        embed: !!embedBill,
        byok: !!byok,
        reason: embedBill ? 'embed-house-inference' : 'house-inference',
      })
      if (adm.ok) return { refusal: null, remaining: adm.remaining, lane: adm.lane }
      return {
        refusal: NextResponse.json({
          reply: answerGateReply(adm.gate ?? 'taste', { waiting: adm.waiting }),
          planGate: { plan: adm.plan, upgradeUrl: '/pricing', gate: adm.gate ?? 'taste' },
        }),
        remaining: adm.remaining,
      }
    }

    // ── Auto-Router: the engine picks services across the whole directory and
    //    streams its reasoning + the answer (burner mode; wallet is B5). The
    //    manual path below is untouched. ───────────────────────────────────
    // A core chain action (a send, a wrap, an allowance, a wallet read) is
    // Pantessa's own to build and never the directory's to route: it skips
    // the Auto-Router and runs the native ladder below (lib/core-actions).
    if (body.autoRouter === true && !isCoreActionAsk(message, { selectedChainId })) {
      const inferenceSlug = typeof body.inferenceSlug === 'string' ? body.inferenceSlug : undefined
      // The routing pass ALWAYS runs on the house model, whatever engine ends
      // up answering — so an auto-routed turn is a house answer (it was free
      // and unmetered before v2).
      const routed = await gateHouseAnswer()
      if (routed.refusal) return routed.refusal
      return streamAutoRouter(message, history, walletAddress, undefined, undefined, inferenceSlug, workingContext)
    }

    const inference = activeServers.find(
      (s) =>
        s.kind === 'inference' &&
        s.callable &&
        s.endpoint &&
        (s.protocol === 'mcp' || s.protocol === 'http'),
    )
    const dataServers = activeServers.filter(
      (s) => s.kind === 'data' && s.callable && s.endpoint && s.protocol === 'http',
    )
    // MCP *data* services (e.g. Yeetful · Nansen): callable over MCP, their wired
    // `tool` takes structured args (toolArgs) rather than the free-text prompt the
    // inference path sends. Handled by a dedicated tools/call path.
    const mcpDataServers = activeServers.filter(
      (s) => s.kind === 'data' && s.callable && s.endpoint && s.protocol === 'mcp' && s.tool,
    )
    const listedOnly = activeServers.filter((s) => !s.callable)

    // ── Vote intent: build a Snapshot vote for the user to sign ───────────────
    // Detected before the inference check — preparing a vote doesn't need an
    // inference agent. Gated on a snapshot MCP service being active.
    const snapshotSvc = activeServers.find(
      (s) =>
        s.kind === 'data' &&
        s.protocol === 'mcp' &&
        s.callable &&
        !!s.endpoint &&
        /snapshot/i.test(`${s.slug} ${s.endpoint}`),
    )
    if (snapshotSvc) {
      const intent = parseVoteIntent(message)
      if (intent.isVote) {
        return await prepareVoteTurn(message, intent, snapshotSvc, walletAddress, workingContext)
      }
    }

    // ── Governance intents (manual mode): list AND vote ───────────────────────
    // Whenever ANY snapshot service is active (including the free, non-gated
    // one), governance runs through runGovernanceTurn — name → space-id
    // resolution, free hub reads, and for votes the EIP-712 built for the
    // USER's wallet (voteRequest/voteProposal → sign buttons with choices).
    // NEVER the endpoint planner: prepare_vote/submit_vote are signing tools —
    // a planner guessing their args produced a failed call the model then
    // narrated as "Vote submitted!" (2026-07-03 live incident). Signables
    // break the loop; only an explicit human signature casts a vote.
    let govIntent = detectGovernanceIntent(message)
    const snapshotActive = activeServers.some((s) => /snapshot/i.test(`${s.slug} ${s.name}`))
    // Conversational follow-up: the last assistant turn offered a vote
    // ("Ready to vote on **X**" / "vote For on **X**") and the user replies
    // with just a choice — "For", "yes", "vote for that option", "option 2".
    // Synthesize the full vote intent so the governance flow (choice buttons,
    // user-wallet EIP-712) handles it — instead of the planner or the house
    // model improvising over a bare "For".
    let govMessage = message
    const lastAssistant = snapshotActive ? ([...history].reverse().find((t) => t.role === 'assistant')?.content ?? '') : ''
    // ANCHORED choice matcher: the whole message must be a choice utterance
    // ("For", "yes", "lets vote yes", "option 2") — merely CONTAINING a choice
    // word must not hijack the turn ("can i swap 1 USDC for UNI" matched
    // \bfor\b and got answered with a proposals list — 2026-07-03).
    const anchoredChoice = (m: string) => m
      .trim()
      .match(/^(?:i(?:'d| would)?\s+(?:like|want)\s+to\s+)?(?:let'?s\s+)?(?:vote\s+|go\s+|choose\s+|pick\s+)?(for|against|abstain|yes|no|option\s+[1-9]|[1-9])(?:\s+(?:on\s+)?(?:that|this)(?:\s+(?:option|one|proposal))?)?[.!\s]*$/i)?.[1]
    if (snapshotActive && message.trim().length <= 60) {
      // 1) STRUCTURED continuity (RR2): a pending vote or a single offered
      //    proposal from the working context resolves a bare choice reply
      //    deterministically — no prose scraping.
      const pendingVote = workingContext?.pending?.kind === 'vote' ? workingContext.pending : undefined
      const soleOffer = workingContext?.offers?.kind === 'proposal' && workingContext.offers.items.length === 1
        ? workingContext.offers.items[0] : undefined
      const choice = (!govIntent || (govIntent.kind === 'vote' && !govIntent.proposalId && !govIntent.spaceQuery)) ? anchoredChoice(message) : undefined
      const num = choice?.match(/^(?:option\s+)?([1-9])$/i)?.[1]
      // A bare number after a NUMBERED LIST picks that proposal; with a
      // pending vote already pinned, a number means choice option N instead.
      const numberedOffer = num && !pendingVote?.data.proposalId
        ? workingContext?.offers?.items.find((it) => it.n === Number(num)) : undefined
      const refId = pendingVote?.data.proposalId ?? numberedOffer?.id ?? soleOffer?.id
      if (choice && refId) {
        govIntent = {
          kind: 'vote',
          proposalId: refId,
          choiceText: numberedOffer ? undefined : num ? `option ${num}` : choice,
          agentRequested: govIntent?.agentRequested ?? false,
        }
      } else if (!govIntent) {
        // 2) LEGACY prose fallback (chats predating the working context): the
        //    last reply offered a vote ("Ready to vote on **X**") and the user
        //    answered with a bare choice.
        const title = lastAssistant.match(/(?:Ready to vote on|vote (?:For|[A-Za-z]+) on) \*\*(.+?)\*\*/)?.[1]
        const c = anchoredChoice(message)
        if (title && c) {
          govMessage = `vote ${c} on "${title}"`
          govIntent = detectGovernanceIntent(govMessage)
        }
      }
    }
    // "vote For on 1" after a list: the message names no DAO — the working
    // context carries the space (handled inside runGovernanceTurn). Prose
    // fallback for pre-context chats: "… in **Nate DAO**" in the last reply.
    if (govIntent && !govIntent.spaceQuery && !workingContext?.scope) {
      const sp = lastAssistant.match(/(?:proposals?|ballot|voting)[^*\n]{0,40}in \*\*(.+?)\*\*/i)?.[1] ?? lastAssistant.match(/open proposals? in \*\*(.+?)\*\*/i)?.[1]
      if (sp) govIntent = { ...govIntent, spaceQuery: sp }
    }
    if (govIntent && snapshotActive) {
      // The governance turn synthesizes on the house model (unmetered pre-v2).
      const govGate = await gateHouseAnswer()
      if (govGate.refusal) return govGate.refusal
      let govSeq = 0
      const gov = await runGovernanceTurn({
        message: govMessage,
        intent: govIntent,
        walletAddress,
        emit: clientTurnId ? (e) => recordTraceLine(clientTurnId, govSeq++, e, walletAddress ? 'wallet' : 'burner') : () => {},
        synthesize: (p) => planViaAnthropic(p, 'governance'),
        ctx: workingContext,
      })
      return NextResponse.json({
        reply: gov.reply,
        ...(gov.voteRequest ? { voteRequest: gov.voteRequest } : {}),
        ...(gov.voteProposal ? { voteProposal: gov.voteProposal } : {}),
        ...(gov.workingContext ? { workingContext: gov.workingContext } : {}),
      })
    }

    // ── Native chart ask (READ). "Show me the ETH chart" / "pull up bitcoin
    //    candles" is a read the product already owns (ChartOverlay, /t pages),
    //    but the phrasing fell past every gate to the planner, which holds no
    //    candle feed and narrated instead. The voice door made the gap loud:
    //    a spoken ask must POP the chart. The client intercepts the same
    //    parser before the network (instant, no turn burned); this gate is
    //    the honest answer for API + embed consumers and the ask audit. A
    //    named-but-chartless token is refused BY NAME — never a guessed feed.
    const chartAsk = parseChartAsk(message)
    if (chartAsk) {
      if (!chartAsk.pair) {
        nativeTrace({ type: 'note', level: 'info', label: `chart ask for ${chartAsk.symbol} — no candle source, refusing by name` })
        return NextResponse.json({
          reply: `📈 I don't have a live chart for ${chartAsk.symbol} yet. I chart the majors (ETH, BTC, SOL…), the big DeFi tokens (UNI, AAVE, LINK…), Hyperliquid perps (HYPE…) and the tokenized stocks on Robinhood Chain (AAPL, TSLA, NVDA…); stablecoins chart flat by design. Say "show me the ETH chart" and it opens right here.`,
          buildPath: 'native-chart',
        })
      }
      const pair = chartAsk.pair
      nativeTrace({
        type: 'select',
        service: `${pair.source} (native chart)`,
        endpoint: `candles · ${pair.label}`,
        priceUsd: 0,
        reason: 'native chart read — the overlay opens in-chat instead of the planner narrating a price',
      })
      // A look-only index (US10Y, VIX… lib/charts): the chart opens the same
      // way, and the reply never promises an order on it.
      if (pair.source === 'index') {
        return NextResponse.json({
          reply: `📈 Here's the ${pair.label} chart (${pair.symbol}, index data delayed up to 15 minutes). It is here to read: nothing listed here places an order on an index.`,
          chart: { symbol: pair.symbol, label: pair.label, source: pair.source, url: `/t/${pair.symbol}` },
          buildPath: 'native-chart',
        })
      }
      // A pool-charted Robinhood Chain coin (lib/robinhood-coins): the same
      // promise withheld, in the coin's own words.
      if (pair.source === 'rhcoin') {
        return NextResponse.json({
          reply: `📈 Here's the ${pair.label} chart (${pair.symbol}, from the coin's own pool on Robinhood Chain). It is here to read: Pantessa does not build a trade for ${pair.symbol}.`,
          chart: { symbol: pair.symbol, label: pair.label, source: pair.source, url: `/t/${pair.symbol}` },
          buildPath: 'native-chart',
        })
      }
      return NextResponse.json({
        reply: `📈 Here's the live ${pair.label} chart (${pair.source === 'coinbase' ? 'Coinbase spot' : pair.source === 'hyperliquid' ? 'Hyperliquid perp' : 'Robinhood 24/7 stock'} candles). Tap an order on it and I'll build the transaction — your wallet signs.`,
        chart: { symbol: pair.symbol, label: pair.label, source: pair.source, url: `/t/${pair.symbol}` },
        buildPath: 'native-chart',
      })
    }

    // ── An ORDER on a look-only index (2026-11-09). "Buy $25 of NDX", "long
    //    the VIX on Hyperliquid": nothing listed here trades an index, so
    //    every layer below would refuse it by its own words ("unknown token",
    //    "not a Hyperliquid perp"). Answer here instead, with no model and
    //    no venue read: it is an index, and here is the closest thing that IS
    //    listed (lib/look-only-door — the chip gate's own sentence rule).
    {
      const indexDoor = lookOnlyDoor(message)
      if (indexDoor) {
        nativeTrace({ type: 'status', label: `look-only door: ${indexDoor.symbol} is an index — answered with what is listed, no build` })
        return NextResponse.json({ reply: indexDoor.reply, clarify: indexDoor.clarify, buildPath: indexDoor.buildPath })
      }
    }

    // ── Native market READ (POLISH/DEADENDS 2026-10-13). "Why is ETH moving?"
    //    is a sentence the product OFFERS (the guide, the ask door's chip on
    //    every symbol page, the empty chat's example). The planner holds no
    //    price feed and answered "try Yahoo Finance" (the 09-15 tweet
    //    stranger). Answer from our own tape + the news ladder, with the live
    //    chart and the lead order as chips. A feed that throws still answers
    //    (the chart keeps polling) — never a dead end, never a 500.
    const marketRead = marketReadAsk(message)
    if (marketRead) {
      const pair = chartPairFor(marketRead.symbol)
      if (pair) {
        // The daily tape carries the rating and the averages; the hourly tape
        // carries the honest 24h move (a daily bar's "24h ago" is the open of
        // a session, not a day ago).
        const [tape, hourly, news] = await Promise.all([
          readTape(pair.symbol, '1d').catch(() => null),
          readTape(pair.symbol, '1h').catch(() => null),
          marketRead.kind === 'trend' ? Promise.resolve(null) : getNews(pair.symbol, 8, { skipFeeds: FEEDS_NOT_FOR_REPLIES }).catch(() => null),
        ])
        nativeTrace({ type: 'select', service: `${pair.source} (native read)`, endpoint: `tape · ${pair.label}`, priceUsd: 0, reason: 'native market read — our own tape + the news ladder, never the planner narrating a price' })
        const reply = marketReadWords({
          pair,
          kind: marketRead.kind,
          last: hourly?.last ?? tape?.last ?? null,
          change24hPct: hourly?.change24hPct ?? tape?.change24hPct ?? null,
          tech: techSummary(tape?.tech ?? null),
          tf: tape?.tf,
          name: symbolName(pair.symbol),
          news: marketRead.kind === 'trend' ? null : (news?.items ?? []).map((n) => ({ title: n.title, url: n.url, source: n.source, age: ageLabel(n.publishedAt) })),
        })
        const options = marketReadChips(pair)
        return NextResponse.json({
          reply,
          chart: { symbol: pair.symbol, label: pair.label, source: pair.source, url: `/t/${pair.symbol}` },
          clarify: { question: `Act on ${pair.symbol}?`, options },
          buildPath: 'native-market-read',
        })
      }
    }

    // ── Swap intent: Pantessa-NATIVE transaction building ──────────────────────
    // Swap building is a first-party capability — the core product — not an
    // MCP the user must shortlist (Nate, 2026-07-02: "pull the swap tools out
    // as our own custom yeetful tools"). Any chat can say "swap 100 USDC for
    // WETH"; Pantessa picks the VENUE and each venue stays venue-pure:
    //   · Uniswap — when the user says "uniswap" or has Uniswap active
    //     without CoW → on-chain SwapRouter02 tx (evm-tx → SendTxButton),
    //     approval to SwapRouter02.
    //   · CoW (default otherwise) — MEV-protected order book → EIP-712 order
    //     (SignOrderButton), approval to the VaultRelayer.
    // Both run the SAME cross-app guardrails (lib/tx-guardrails); the parser
    // is conservative (plain questions fall through to routing).
    //
    // Follow-ups against a PENDING artifact first (invariant #11): the last
    // turn returned a swap/order awaiting signature — "actually make it
    // 2 USDC" rebuilds it with the new amount, "cancel that" abandons it.
    // Resolved deterministically against what the user saw, never re-parsed.
    // Cross-chain follow-ups against a pending (already-built) deposit —
    // cancel / amend the amount / affirmations. Deterministic, never re-parsed.
    const pendingXchain =
      workingContext?.pending && workingContext.pending.kind === 'xchain' ? workingContext.pending : undefined
    if (pendingXchain) {
      const cc = parseCrossChainFollowUp(message, pendingXchain)
      if (cc?.kind === 'cancel') {
        const p = pendingXchain.data
        return NextResponse.json({
          reply: `👍 Dropped the cross-chain swap — ${p.amount} ${p.originToken} (${p.originChain} → ${p.destinationChain}) was never signed, so nothing moved.`,
          workingContext: { v: 1, age: 0, ...(workingContext?.scope ? { scope: workingContext.scope } : {}) } satisfies WorkingContext,
        })
      }
      if (cc?.kind === 'problem') {
        return NextResponse.json({ reply: `🔗 ${cc.problem}` })
      }
      if (cc?.kind === 'noop') {
        return NextResponse.json({
          reply: `🔏 The swap is built above — sign the deposit transfer with the button to send it. Say “cancel” to drop it.`,
        })
      }
      if (cc?.kind === 'amend') {
        const ccAgent = crossChainAgentOf(activeServers)
        if (ccAgent.agent && ccAgent.usable) {
          nativeTrace({ type: 'status', label: `native cross-chain layer: amending the pending deposit to ${cc.params.amount} ${cc.params.originToken.toUpperCase()} (${cc.params.originChain} → ${cc.params.destinationChain})` })
          return await buildCrossChainSwapTurn(ccAgent.agent, cc.params, walletAddress, workingContext, message, nativeTrace, contentOrigin)
        }
        // Amend parsed but the agent left the set (or is a shell row) since
        // the build — fall through to normal routing, with the breadcrumb.
        nativeTrace({ type: 'note', level: 'warn', label: 'native cross-chain layer: amend follow-up parsed but the cross-chain agent is no longer callable — normal routing' })
      }
    }

    // Unfunded-Robinhood-buy follow-ups: the last turn refused (or offered
    // chips for) a buy the wallet couldn't fund. A typed holdings assertion
    // ("I have $10 USDC on arbitrum", "just sent the ETH") or an explicit
    // re-check ("check again", "done") re-runs the SAME buy with a fresh
    // scan — deterministically, never the planner (live 2026-07-21: the
    // planner claimed this exact follow-up and invented a NEAR Intents
    // bridge to Robinhood Chain, a chain NEAR Intents doesn't reach).
    const pendingRhFunding =
      workingContext?.pending && workingContext.pending.kind === 'rh-funding' ? workingContext.pending : undefined
    if (pendingRhFunding) {
      const fu = parseRhFundingFollowUp(message)
      const buyUsd = Number(pendingRhFunding.data.buyUsd)
      const buySym = (pendingRhFunding.data.buySym ?? '').toUpperCase()
      if (fu?.kind === 'cancel') {
        return NextResponse.json({
          reply: `👍 Dropped it — the $${buyUsd} ${buySym} buy was never built, so nothing moved. Your funds stay where they are.`,
          workingContext: { v: 1, age: 0, ...(workingContext?.scope ? { scope: workingContext.scope } : {}) } satisfies WorkingContext,
        })
      }
      if (fu?.kind === 'recheck' && Number.isFinite(buyUsd) && buyUsd > 0 && /^[A-Z0-9]{1,10}$/.test(buySym)) {
        // The pending's `dest` names the chain (absent = Robinhood Chain, the
        // only destination before Arc); an unknown id falls back the same way.
        const pendingDest = lifiDestination(Number(pendingRhFunding.data.dest ?? ROBINHOOD_CHAIN_ID)) ?? lifiDestination(ROBINHOOD_CHAIN_ID)!
        const rerun = parseSwapIntent(`buy $${buyUsd} of ${buySym} on ${pendingDest.word}`)
        if (rerun.isSwap) {
          nativeTrace({
            type: 'status',
            label: `funding layer: follow-up on the unfunded ${buySym} buy — fresh scan, re-running “buy $${buyUsd} of ${buySym}” on ${pendingDest.name} (planner bypassed)`,
          })
          return await prepareSwapTurn(rerun, walletAddress, 'uniswap', workingContext, nativeTrace, pendingDest.chainId, swapFeeBps, contentOrigin)
        }
      }
    }

    // Aave-supply follow-ups against a pending (already-built) deposit —
    // cancel / amend the amount / affirmations. Deterministic, never re-parsed.
    const pendingAave =
      workingContext?.pending && workingContext.pending.kind === 'aave-supply' ? workingContext.pending : undefined
    if (pendingAave) {
      const fu = parseAaveSupplyFollowUp(message, pendingAave)
      if (fu?.kind === 'cancel') {
        const p = pendingAave.data
        return NextResponse.json({
          reply: `👍 Dropped the Aave supply — ${p.amount} ${(p.token ?? '').toUpperCase()} was never signed, so nothing moved.`,
          workingContext: { v: 1, age: 0, ...(workingContext?.scope ? { scope: workingContext.scope } : {}) } satisfies WorkingContext,
        })
      }
      if (fu?.kind === 'noop') {
        return NextResponse.json({
          reply: `🔏 The supply is built above — sign the step(s) in the card to send it. Say “cancel” to drop it.`,
        })
      }
      if (fu?.kind === 'amend') {
        const aaveRead = aaveAgentOf(activeServers)
        if (aaveRead.agent && aaveRead.usable) {
          nativeTrace({ type: 'status', label: `native aave layer: amending the pending supply to ${fu.params.amount} ${fu.params.token.toUpperCase()}` })
          return await buildAaveSupplyTurn(aaveRead.agent, fu.params, walletAddress, workingContext, message, nativeTrace, { internal: internalRun, birth: { surface: contentOrigin } })
        }
      }
    }

    // Same follow-up handling for pending withdraw / borrow / repay builds.
    const pendingAaveOp =
      workingContext?.pending && (AAVE_OP_PENDING_KINDS as readonly string[]).includes(workingContext.pending.kind)
        ? workingContext.pending
        : undefined
    if (pendingAaveOp) {
      const fu = parseAaveOpFollowUp(message, pendingAaveOp)
      if (fu?.kind === 'cancel') {
        const p = pendingAaveOp.data
        return NextResponse.json({
          reply: `👍 Dropped the Aave ${p.op} — ${p.amount === 'all' ? 'all your' : p.amount} ${(p.token ?? '').toUpperCase()} was never signed, so nothing moved.`,
          workingContext: { v: 1, age: 0, ...(workingContext?.scope ? { scope: workingContext.scope } : {}) } satisfies WorkingContext,
        })
      }
      if (fu?.kind === 'noop') {
        return NextResponse.json({
          reply: `🔏 The ${pendingAaveOp.data.op} is built above — sign the step(s) in the card to send it. Say “cancel” to drop it.`,
        })
      }
      if (fu?.kind === 'amend') {
        const aaveRead = aaveAgentOf(activeServers)
        if (aaveRead.agent && aaveRead.usable) {
          nativeTrace({ type: 'status', label: `native aave layer: amending the pending ${fu.params.op} to ${fu.params.max ? `all ${fu.params.token.toUpperCase()}` : `${fu.params.amount} ${fu.params.token.toUpperCase()}`}` })
          return await buildAaveOpTurn(aaveRead.agent, fu.params, walletAddress, workingContext, message, nativeTrace)
        }
      }
    }

    // Morpho follow-ups against a pending (already-built) lend/op — the same
    // deterministic cancel / amend / affirm contract as the Aave blocks above.
    const pendingMorphoLend =
      workingContext?.pending && workingContext.pending.kind === 'morpho-lend' ? workingContext.pending : undefined
    if (pendingMorphoLend) {
      const fu = parseMorphoLendFollowUp(message, pendingMorphoLend)
      if (fu?.kind === 'cancel') {
        const p = pendingMorphoLend.data
        return NextResponse.json({
          reply: `👍 Dropped the Morpho lend — ${p.amount} ${(p.token ?? '').toUpperCase()} was never signed, so nothing moved.`,
          workingContext: { v: 1, age: 0, ...(workingContext?.scope ? { scope: workingContext.scope } : {}) } satisfies WorkingContext,
        })
      }
      if (fu?.kind === 'noop') {
        return NextResponse.json({
          reply: `🔏 The lend is built above — sign the step(s) in the card to send it. Say “cancel” to drop it.`,
        })
      }
      if (fu?.kind === 'amend') {
        const morphoRead = morphoAgentOf(activeServers)
        if (morphoRead.agent && morphoRead.usable) {
          nativeTrace({ type: 'status', label: `native morpho layer: amending the pending lend to ${fu.params.amount} ${fu.params.token.toUpperCase()}` })
          return await buildMorphoLendTurn(morphoRead.agent, fu.params, walletAddress, workingContext, message, nativeTrace)
        }
      }
    }
    const pendingMorphoOp =
      workingContext?.pending && (MORPHO_OP_PENDING_KINDS as readonly string[]).includes(workingContext.pending.kind)
        ? workingContext.pending
        : undefined
    if (pendingMorphoOp) {
      const fu = parseMorphoOpFollowUp(message, pendingMorphoOp)
      if (fu?.kind === 'cancel') {
        const p = pendingMorphoOp.data
        return NextResponse.json({
          reply: `👍 Dropped the Morpho ${p.op} — ${p.amount === 'all' ? 'all your' : p.amount} ${(p.token ?? '').toUpperCase()} was never signed, so nothing moved.`,
          workingContext: { v: 1, age: 0, ...(workingContext?.scope ? { scope: workingContext.scope } : {}) } satisfies WorkingContext,
        })
      }
      if (fu?.kind === 'noop') {
        return NextResponse.json({
          reply: `🔏 The ${pendingMorphoOp.data.op} is built above — sign the step(s) in the card to send it. Say “cancel” to drop it.`,
        })
      }
      if (fu?.kind === 'amend') {
        const morphoRead = morphoAgentOf(activeServers)
        if (morphoRead.agent && morphoRead.usable) {
          nativeTrace({ type: 'status', label: `native morpho layer: amending the pending ${fu.params.op} to ${fu.params.max ? `all ${fu.params.token.toUpperCase()}` : `${fu.params.amount} ${fu.params.token.toUpperCase()}`}` })
          return await buildMorphoOpTurn(morphoRead.agent, fu.params, walletAddress, workingContext, message, nativeTrace)
        }
      }
    }

    const pendingArtifact =
      workingContext?.pending && (workingContext.pending.kind === 'swap' || workingContext.pending.kind === 'order')
        ? workingContext.pending
        : undefined
    const swapFollowUp = parseSwapFollowUp(message, pendingArtifact)
    if (swapFollowUp && pendingArtifact) {
      if (swapFollowUp.kind === 'cancel') {
        const p = pendingArtifact.data
        return NextResponse.json({
          reply: `👍 Dropped the ${pendingArtifact.kind === 'order' ? 'order' : 'swap'} — ${p.amount} ${p.sellToken} → ${p.buyToken} was never signed, so nothing moved.`,
          // Clear the pending action; keep the rest of the conversation state.
          workingContext: {
            v: 1,
            age: 0,
            ...(workingContext?.scope ? { scope: workingContext.scope } : {}),
            ...(workingContext?.offers ? { offers: workingContext.offers } : {}),
          } satisfies WorkingContext,
        })
      }
      const pendingVenue: 'uniswap' | 'cow' = pendingArtifact.data.venue === 'uniswap' ? 'uniswap' : 'cow'
      // Rebuild on the SAME chain the original artifact targeted (the pending
      // data carries chainId for non-Base builds) — never silently back on Base.
      const pendingChainId = sanitizeChainId(Number(pendingArtifact.data.chainId)) ?? DEFAULT_CHAIN_ID
      nativeTrace({ type: 'status', label: `native swap layer: amending the pending ${pendingArtifact.kind} to ${swapFollowUp.intent.sellAmountHuman} ${(swapFollowUp.intent.sellToken ?? '').toUpperCase()} → ${(swapFollowUp.intent.buyToken ?? '').toUpperCase()} on ${pendingVenue === 'uniswap' ? 'Uniswap' : 'CoW'} (${chainById(pendingChainId)?.name})` })
      return await prepareSwapTurn(swapFollowUp.intent, walletAddress, pendingVenue, workingContext, nativeTrace, pendingChainId, swapFeeBps, contentOrigin)
    }

    // Hyperliquid auto trades ("Auto long $50 of ETH on Hyperliquid when it
    // falls to 1300"). Runs BEFORE DCA, the jobs compiler and every venue
    // layer: its grammar demands the leading word "auto" and the venue, and a
    // cadence or a condition in it must never become a one-shot order or a
    // spot schedule. lib/hl-auto-chat owns the whole turn.
    const hlAutoTurn = await hlAutoChatTurn({ message, walletAddress, walletProven, activeServers, internalRun, trace: nativeTrace })
    if (hlAutoTurn) return NextResponse.json(hlAutoTurn)

    // DCA — recurring buys ("buy $10 of AAPL every week"), the due-period
    // chip's resume string, and pause/resume/cancel/list. Runs BEFORE the
    // jobs compiler and the swap layer: a cadence-bearing buy must become a
    // SCHEDULE, never a one-shot swap that quietly drops "every week". Each
    // due period compiles a one-step job (native-swap builder — same venue
    // cascade + guardrails as any swap), confirm-mode only.
    const dcaTurn = await runDcaTurn(message, walletAddress, selectedChainId, nativeTrace, internalRun, walletProven)
    if (dcaTurn) return NextResponse.json(dcaTurn)

    // A job compiled on this turn remembers where its ask arrived, so every
    // step it signs later — minutes later, from the Jobs rail — is credited to
    // this surface in the Growth books (lib/admin-growth growthSourceOf). The
    // slug only when the link checked out (live, not revoked: swapFeeBps).
    const jobBirth: JobBirth = { surface: contentOrigin, ...(swapFeeBps !== undefined && turnLinkSlug ? { intentLinkSlug: turnLinkSlug } : {}) }

    // Multi-step JOBS — a compound ask ("bridge …, then deposit …, then long
    // …, then protect it") compiles into a FIXED sequence of guarded steps
    // executed by the jobs runner (waits included). Runs BEFORE the single
    // native gates: their parsers would otherwise each claim one segment of
    // a compound message. Compiles deterministically or refuses honestly.
    // Robinhood-bound segments pair stock names/tickers at COMPILE time
    // (lib/stock-pairing.ts) — warm the 4663 list first, or the pure
    // compiler fails open and a typo'd ticker dies at RUN time instead,
    // after earlier steps already moved money (the 2026-07-21 "AAPLE" job).
    if (/robinhood/i.test(message)) await ensureTokenList(ROBINHOOD_CHAIN_ID).catch(() => {})
    // Guardian-worded asks warm the live perp universe first, so a compound
    // "…, then protect my X …" meets the same coin fence the lone ask does
    // (compileJobAsk is sync and reads the cache; cold = the static fence).
    // (hlOrderListings warms the main book AND the builder dexes orders are
    // placed on, so a stop on a builder-dex market is refused in its own
    // words — lib/hl-guardian-fence builderDexRefusal.)
    if (/\b(protect|stop[- ]?loss|take[- ]?profit)\b/i.test(message)) await hlOrderListings().catch(() => null)
    const jobAsk = compileJobAsk(message)

    if (jobAsk && 'clarify' in jobAsk) {
      nativeTrace({ type: 'status', label: `jobs layer: suspected stock-ticker miss in a compound ask — asking before compiling (${jobAsk.clarify.question.slice(0, 120)})` })
      return NextResponse.json({
        // A segment may carry its own lead line (the Robinhood-funding
        // redirect's floor / ETH-sizing chips); the ticker line is the default.
        reply: `🧭 ${jobAsk.reply ?? 'That chains multiple money steps, so I want the ticker right before anything runs — nothing is built yet.'}`,
        clarify: jobAsk.clarify,
        buildPath: 'native-job',
      })
    }
    if (jobAsk && 'problem' in jobAsk) {
      nativeTrace({ type: 'note', level: 'warn', label: `jobs layer: compound ask but a segment failed to compile — ${jobAsk.problem.slice(0, 120)}` })
      return NextResponse.json({ reply: `🧭 ${jobAsk.problem}` })
    }
    if (jobAsk) {
      if (!walletAddress) {
        return NextResponse.json({ reply: "🧭 That chains multiple money steps — connect your wallet first and I'll compile it into a job you sign step by step." })
      }
      // A guardian arm inside a job is performed SERVER-SIDE by the runner
      // (no signature) once the earlier steps settle — so the job may only
      // be planted by a session that owns the wallet (lib/chat-mutation-gate).
      // Checked before the auto-funded variant too: it compiles the same
      // steps under a funding prefix.
      if (hasGuardianStep(jobAsk) && !walletProven) {
        nativeTrace({ type: 'note', level: 'warn', label: 'jobs layer: the ask ends in a guardian arm and the session does not own the wallet — answering the sign-in gate, nothing compiled' })
        return NextResponse.json({ ...mutationGate('guardian-job-step'), buildPath: 'native-job' })
      }
      // "You have an intent — we do the rest": when the job LEADS with a
      // Hyperliquid open ("long $12 of HYPE…, then protect it…") and the HL
      // account has no collateral behind it, don't compile a job that blocks
      // at step 1 — compile the FUNDED version of the same ask directly (no
      // ok-step; the signature is the consent). Only the leading-open shape:
      // a job with earlier steps is already hand-plumbed.
      const leadStep = jobAsk.steps[0]
      let hlOpenFoundShort = false
      if (leadStep?.builder === 'native-hl-exec' && (leadStep.params as { kind?: string }).kind === 'open') {
        const short = await hlOpenCollateralShortfall(leadStep.params as unknown as HlOrderIntent, walletAddress)
        if (short) {
          hlOpenFoundShort = true
          const autoTurn = await hlAutoFundedJobTurn(short, leadStep.params as unknown as HlOrderIntent, message, walletAddress, nativeTrace, swapFeeBps, internalRun, jobBirth)
          if (autoTurn) return autoTurn
          // No plan available (scan/price down) — fall through to the job;
          // the step's own guard explains itself if it can't build.
        }
      }
      // The funded buy at the end of a funding plan, checked BEFORE the job
      // exists (lib/venue-preflight.ts) — the same rule the segment already
      // applies to tickers, for venues. A typed compound ask reaches here
      // without passing the chat funding offer, and its bridge legs would
      // sign and settle before the buy step discovered no venue can fill it.
      // Read-only and fail-open: only a definite venue miss refuses.
      const jobUnfillable = await unfillableFundedBuyReason(jobAsk)
      if (jobUnfillable) {
        nativeTrace({ type: 'note', level: 'warn', label: `jobs layer: venue pre-flight refuses the funding job — ${jobUnfillable.slice(0, 160)}` })
        return NextResponse.json({ reply: `🛑 ${jobUnfillable}`, buildPath: 'native-job' })
      }
      // THE JOB PRE-FLIGHT (lib/job-preflight, squad lane1 2026-11-17): a job
      // whose FIRST step this wallet provably cannot fund is refused before a
      // row exists, with chips that work for this wallet (the same job from
      // where its money is, or the card door). On prod a new wallet's "Fund
      // Robinhood Chain with $12 from Base including gas, then buy $10 of
      // AAPL" created a job that failed in red at step 1. One balance read;
      // an unreadable balance creates the job exactly as before.
      const jobPre = await preflightJob({ wallet: walletAddress, compiled: jobAsk, ask: message, hlOpenChecked: hlOpenFoundShort, trace: nativeTrace })
      if (jobPre.kind === 'short') {
        return NextResponse.json({
          reply: jobPre.reply,
          ...(jobPre.clarify ? { clarify: jobPre.clarify } : {}),
          buildPath: AFFORDABILITY_SHORT_PATH,
          affordability: preflightAffordabilityNote(jobPre.short),
        })
      }
      if (jobPre.kind === 'unknown') nativeTrace({ type: 'note', level: 'warn', label: `jobs pre-flight: unverified (${jobPre.reason}) — creating the job as before` })
      nativeTrace({ type: 'status', label: `jobs layer claimed the turn: ${jobAsk.steps.length}-step job — ${jobAsk.title} — planner bypassed` })
      // C2b closes over jobs: a link-priced turn's compiled swaps carry the
      // same tier its one-shot would (stamped into step params; the runner
      // re-validates against the canonical tier before building).
      const job = await createJob(walletAddress, stampSwapFeeTier(jobAsk, swapFeeBps, turnScope()?.linkSlug), 'chat', { internal: internalRun, ...jobBirth })
      // Kick the first step inline so the card opens with something to sign.
      await advanceJob(job).catch(() => {})
      return NextResponse.json({
        reply: `🧭 **Job compiled:** ${job.title}. Every step is built and guard-checked when it's offered; between your signatures the runner handles settlement waits and server-side steps on its own.`,
        jobId: job.id,
        // Capability token: the JobCard reads/advances THIS job with it —
        // embed visitors have no SIWE session (lib/job-token.ts).
        jobToken: signJobToken(job.id, walletAddress),
        buildPath: 'native-job',
      })
    }

    // ── Aave supply: NATIVE deterministic build (no confirm round-trips) ────
    // LADDER: both Aave gates sit BELOW the jobs compiler — parseAaveSupply
    // matches its own clause inside a compound "swap …, then supply 840 USDC
    // to aave, then stake …" and once stole the whole 4-step job (answered
    // the add-Aave door, dropping the other steps; live 2026-07-28).
    // "add 1 USDC to an Aave pool on Ethereum" once went planner/house-model:
    // the model sent the SYMBOL where build_supply validates an ADDRESS
    // (MCP -32602), asked "should I proceed?" three turns running, and
    // FABRICATED wallet balances in prose (live 2026-07-10; the real balance
    // was 0). Now: parse → resolve the reserve from the agent's own
    // `reserves` tool → build_supply → guard → ONE approve→supply card,
    // built immediately with everything shown. The confirmation is the
    // signature. Generic "add 1 USDC to a pool" routes here too when the
    // Aave agent is in the set — no protocol quiz.
    const aaveAsk = parseAaveSupply(message)
    if (aaveAsk) {
      const aaveRead = aaveAgentOf(activeServers)
      if ('problem' in aaveAsk) {
        // Clearly an Aave deposit, just under-specified (no amount) — the ONE
        // clarify that's actually necessary.
        nativeTrace({ type: 'status', label: 'native aave layer: supply ask under-specified — asking for the amount' })
        return NextResponse.json({ reply: `🏦 ${aaveAsk.problem}` })
      }
      const rivalVenue = aaveAsk.weak ? competingVenueOf(activeServers) : null
      if (rivalVenue) {
        // Venue-generic verb ("deposit 5 USDC") and another selected agent
        // could serve it — don't assume Aave; normal routing decides.
        nativeTrace({ type: 'note', level: 'info', label: `native aave layer passed: venue-generic verb and ${rivalVenue} is also selected — normal routing decides the venue` })
      } else if (aaveAsk.explicitAave || aaveRead.agent) {
        if (!aaveRead.agent) {
          nativeTrace({ type: 'note', level: 'warn', label: 'native aave layer: supply parsed but no Aave agent in the set — asking the user to add it' })
          return NextResponse.json({
            reply: `🏦 Supplying to Aave runs right here — it just needs the **Aave** dapp in this chat's set. **[Add Aave with this ask ready](/chat?mcps=aave-free&prompt=${encodeURIComponent(message)})** (it prefills — you press send), or add it from the rail and ask again.`,
            door: { mcps: 'aave-free' },
          })
        }
        if (!aaveRead.usable) {
          // An add-MCP shell row (no endpoint) — same honest guard as the
          // cross-chain agent (routing at it makes the planner hallucinate).
          nativeTrace({ type: 'note', level: 'warn', label: `native aave layer: ${aaveRead.agent.name} has no callable endpoint (shell row) — refusing honestly` })
          return NextResponse.json({
            reply: `🏦 Your **${aaveRead.agent.name}** agent isn't fully connected — no callable tools are registered for it. Re-add it (or pick the Aave agent from the Free tab) and ask again.`,
          })
        }
        if (aaveAsk.otherChain) {
          nativeTrace({ type: 'note', level: 'info', label: `native aave layer: non-Ethereum chain (${aaveAsk.otherChain}) — Aave v4 is Ethereum-only, no build` })
          return NextResponse.json({
            reply: `🏦 Aave v4 is live on **Ethereum only** today — I can't build a supply on ${aaveAsk.otherChain}. Say “supply ${aaveAsk.amount} ${aaveAsk.token.toUpperCase()} to Aave on Ethereum” and I'll prepare it.`,
          })
        }
        nativeTrace({ type: 'status', label: `native aave layer claimed the turn: supply ${aaveAsk.amount} ${aaveAsk.token.toUpperCase()}${aaveAsk.explicitAave ? '' : ' (set-hint: Aave selected)'} — planner bypassed` })
        return await buildAaveSupplyTurn(aaveRead.agent, aaveAsk, walletAddress, workingContext, message, nativeTrace, { internal: internalRun, birth: jobBirth })
      } else {
        // Pool-ish/bare ask with no Aave agent and Aave not named → normal routing.
        nativeTrace({ type: 'note', level: 'info', label: 'native aave layer passed: supply-shaped ask but no Aave agent in the set — normal routing' })
      }
    }

    // ── Aave withdraw / borrow / repay: the same native recipe ──────────────
    // Anchored to the user's REAL position (portfolio), built via the agent's
    // build_* tool, every step guardrailed. Borrow runs the agent's `preview`
    // first so the health-factor impact is shown before signing.
    const aaveOpAsk = parseAaveOp(message)
    if (aaveOpAsk) {
      const aaveRead = aaveAgentOf(activeServers)
      if ('problem' in aaveOpAsk) {
        nativeTrace({ type: 'status', label: `native aave layer: ${aaveOpAsk.op} ask under-specified — asking for the amount` })
        return NextResponse.json({ reply: `🏦 ${aaveOpAsk.problem}` })
      }
      const rivalOpVenue = aaveOpAsk.weak ? competingVenueOf(activeServers) : null
      if (rivalOpVenue) {
        nativeTrace({ type: 'note', level: 'info', label: `native aave layer passed: venue-generic ${aaveOpAsk.op} and ${rivalOpVenue} is also selected — normal routing decides the venue` })
      } else if (aaveOpAsk.explicitAave || aaveRead.agent) {
        if (!aaveRead.agent) {
          nativeTrace({ type: 'note', level: 'warn', label: `native aave layer: ${aaveOpAsk.op} parsed but no Aave agent in the set — asking the user to add it` })
          return NextResponse.json({
            reply: `🏦 A ${aaveOpAsk.op} on Aave runs right here — it just needs the **Aave** dapp in this chat's set. **[Add Aave with this ask ready](/chat?mcps=aave-free&prompt=${encodeURIComponent(message)})** (it prefills — you press send), or add it from the rail and ask again.`,
            door: { mcps: 'aave-free' },
          })
        }
        if (!aaveRead.usable) {
          nativeTrace({ type: 'note', level: 'warn', label: `native aave layer: ${aaveRead.agent.name} has no callable endpoint (shell row) — refusing honestly` })
          return NextResponse.json({
            reply: `🏦 Your **${aaveRead.agent.name}** agent isn't fully connected — no callable tools are registered for it. Re-add it (or pick the Aave agent from the Free tab) and ask again.`,
          })
        }
        if (aaveOpAsk.otherChain) {
          nativeTrace({ type: 'note', level: 'info', label: `native aave layer: non-Ethereum chain (${aaveOpAsk.otherChain}) — Aave v4 is Ethereum-only, no build` })
          return NextResponse.json({
            reply: `🏦 Aave v4 is live on **Ethereum only** today — I can't build a ${aaveOpAsk.op} on ${aaveOpAsk.otherChain}. Say “${aaveOpAsk.op} ${aaveOpAsk.amount ?? 'all my'} ${aaveOpAsk.token.toUpperCase()} on Aave on Ethereum” and I'll prepare it.`,
          })
        }
        nativeTrace({ type: 'status', label: `native aave layer claimed the turn: ${aaveOpAsk.op} ${aaveOpAsk.max ? `all ${aaveOpAsk.token.toUpperCase()}` : `${aaveOpAsk.amount} ${aaveOpAsk.token.toUpperCase()}`}${aaveOpAsk.explicitAave ? '' : ' (set-hint: Aave selected)'} — planner bypassed` })
        return await buildAaveOpTurn(aaveRead.agent, aaveOpAsk, walletAddress, workingContext, message, nativeTrace)
      } else {
        // Lending-ish verb with no Aave agent and Aave not named → normal routing.
        nativeTrace({ type: 'note', level: 'info', label: `native aave layer passed: ${aaveOpAsk.op}-shaped ask but no Aave agent in the set — normal routing` })
      }
    }
    if (!aaveAsk && !aaveOpAsk && /\baave\b/i.test(message)) {
      // Aave named but neither native parser claimed it — the planner routes
      // it. This line is the breadcrumb that was missing when a parse miss
      // sent a build ask to the planner and its -32602 looked like MCP flake.
      nativeTrace({ type: 'note', level: 'info', label: 'aave named but no imperative supply/withdraw/borrow/repay parse — normal routing (reads are fine here; build asks should say e.g. “supply 5 USDC to aave”)' })
    }

    // ── Morpho lend: the same NATIVE deterministic recipe as Aave ───────────
    // LADDER: both Morpho gates sit BELOW the jobs compiler — single-venue
    // gates NEVER go above it (the 2026-07-28 incident: parseAaveSupply
    // matched its own clause inside a compound ask and stole the whole job).
    // They also sit BELOW the Aave gates, whose OTHER_VENUE_RE lists morpho
    // (and ours lists aave) — venue-worded asks are mutually exclusive; bare
    // verbs go to whichever venue's agent is in the set, Aave first by
    // seniority. Recipe: parse → market from the agent's own `markets` →
    // OUR on-chain idToMarketParams tuple resolve → build_lend → the
    // tuple-bound guard → ONE approve→lend card. The confirmation is the
    // signature.
    const morphoAsk = parseMorphoLend(message)
    if (morphoAsk) {
      const morphoRead = morphoAgentOf(activeServers)
      if ('problem' in morphoAsk) {
        nativeTrace({ type: 'status', label: 'native morpho layer: lend ask under-specified — asking for the amount' })
        return NextResponse.json({ reply: `🏦 ${morphoAsk.problem}` })
      }
      const rivalVenue = morphoAsk.weak ? morphoCompetingVenueOf(activeServers) : null
      if (rivalVenue) {
        nativeTrace({ type: 'note', level: 'info', label: `native morpho layer passed: venue-generic verb and ${rivalVenue} is also selected — normal routing decides the venue` })
      } else if (morphoAsk.explicitMorpho || morphoRead.agent) {
        if (!morphoRead.agent) {
          nativeTrace({ type: 'note', level: 'warn', label: 'native morpho layer: lend parsed but no Morpho agent in the set — asking the user to add it' })
          return NextResponse.json({
            reply: `🏦 Lending on Morpho runs right here — it just needs the **Morpho** dapp in this chat's set. **[Add Morpho with this ask ready](/chat?mcps=morpho-free&prompt=${encodeURIComponent(message)})** (it prefills — you press send), or add it from the rail and ask again.`,
            door: { mcps: 'morpho-free' },
          })
        }
        if (!morphoRead.usable) {
          nativeTrace({ type: 'note', level: 'warn', label: `native morpho layer: ${morphoRead.agent.name} has no callable endpoint (shell row) — refusing honestly` })
          return NextResponse.json({
            reply: `🏦 Your **${morphoRead.agent.name}** agent isn't fully connected — no callable tools are registered for it. Re-add it (or pick the Morpho agent from the Free tab) and ask again.`,
          })
        }
        if (morphoAsk.otherChain) {
          nativeTrace({ type: 'note', level: 'info', label: `native morpho layer: unsupported chain (${morphoAsk.otherChain}) — Morpho builds run on Base or Ethereum, no build` })
          return NextResponse.json({
            reply: `🏦 Morpho runs on **Base and Ethereum** here — I can't build a lend on ${morphoAsk.otherChain}. Say “lend ${morphoAsk.amountIsUsd ? `$${morphoAsk.amount} of ` : `${morphoAsk.amount} `}${morphoAsk.token.toUpperCase()} on Morpho on Base” and I'll prepare it.`,
          })
        }
        nativeTrace({ type: 'status', label: `native morpho layer claimed the turn: lend ${morphoAsk.amountIsUsd ? `$${morphoAsk.amount} of ` : `${morphoAsk.amount} `}${morphoAsk.token.toUpperCase()} on ${morphoChainName(morphoAsk.chainId)}${morphoAsk.explicitMorpho ? '' : ' (set-hint: Morpho selected)'} — planner bypassed` })
        return await buildMorphoLendTurn(morphoRead.agent, morphoAsk, walletAddress, workingContext, message, nativeTrace)
      } else {
        nativeTrace({ type: 'note', level: 'info', label: 'native morpho layer passed: lend-shaped ask but no Morpho agent in the set — normal routing' })
      }
    }

    // ── Morpho borrow / repay / withdraw / collateral: the same recipe ──────
    // Anchored to the user's REAL position (the agent's `position` tool),
    // built via the matching build_* tool, every step re-verified by the
    // tuple-bound guard.
    const morphoOpAsk = parseMorphoOp(message)
    if (morphoOpAsk) {
      const morphoRead = morphoAgentOf(activeServers)
      if ('problem' in morphoOpAsk) {
        nativeTrace({ type: 'status', label: `native morpho layer: ${morphoOpAsk.op} ask under-specified — asking for the amount` })
        return NextResponse.json({ reply: `🏦 ${morphoOpAsk.problem}` })
      }
      const rivalOpVenue = morphoOpAsk.weak ? morphoCompetingVenueOf(activeServers) : null
      if (rivalOpVenue) {
        nativeTrace({ type: 'note', level: 'info', label: `native morpho layer passed: venue-generic ${morphoOpAsk.op} and ${rivalOpVenue} is also selected — normal routing decides the venue` })
      } else if (morphoOpAsk.explicitMorpho || morphoRead.agent) {
        if (!morphoRead.agent) {
          nativeTrace({ type: 'note', level: 'warn', label: `native morpho layer: ${morphoOpAsk.op} parsed but no Morpho agent in the set — asking the user to add it` })
          return NextResponse.json({
            reply: `🏦 A ${morphoOpAsk.op.replace(/-/g, ' ')} on Morpho runs right here — it just needs the **Morpho** dapp in this chat's set. **[Add Morpho with this ask ready](/chat?mcps=morpho-free&prompt=${encodeURIComponent(message)})** (it prefills — you press send), or add it from the rail and ask again.`,
            door: { mcps: 'morpho-free' },
          })
        }
        if (!morphoRead.usable) {
          nativeTrace({ type: 'note', level: 'warn', label: `native morpho layer: ${morphoRead.agent.name} has no callable endpoint (shell row) — refusing honestly` })
          return NextResponse.json({
            reply: `🏦 Your **${morphoRead.agent.name}** agent isn't fully connected — no callable tools are registered for it. Re-add it (or pick the Morpho agent from the Free tab) and ask again.`,
          })
        }
        if (morphoOpAsk.otherChain) {
          nativeTrace({ type: 'note', level: 'info', label: `native morpho layer: unsupported chain (${morphoOpAsk.otherChain}) — Morpho builds run on Base or Ethereum, no build` })
          return NextResponse.json({
            reply: `🏦 Morpho runs on **Base and Ethereum** here — I can't build a ${morphoOpAsk.op.replace(/-/g, ' ')} on ${morphoOpAsk.otherChain}. Name Base or Ethereum and I'll prepare it.`,
          })
        }
        nativeTrace({ type: 'status', label: `native morpho layer claimed the turn: ${morphoOpAsk.op} ${morphoOpAsk.max ? `all ${morphoOpAsk.token.toUpperCase()}` : `${morphoOpAsk.amount} ${morphoOpAsk.token.toUpperCase()}`} on ${morphoChainName(morphoOpAsk.chainId)}${morphoOpAsk.explicitMorpho ? '' : ' (set-hint: Morpho selected)'} — planner bypassed` })
        return await buildMorphoOpTurn(morphoRead.agent, morphoOpAsk, walletAddress, workingContext, message, nativeTrace)
      } else {
        nativeTrace({ type: 'note', level: 'info', label: `native morpho layer passed: ${morphoOpAsk.op}-shaped ask but no Morpho agent in the set — normal routing` })
      }
    }
    if (!morphoAsk && !morphoOpAsk && /\bmorpho\b/i.test(message)) {
      // Morpho named but neither native parser claimed it — breadcrumb for
      // the same parse-miss-looks-like-MCP-flake failure class as Aave's.
      nativeTrace({ type: 'note', level: 'info', label: 'morpho named but no imperative lend/borrow/repay/withdraw/collateral parse — normal routing (reads are fine here; build asks should say e.g. “lend 100 USDC on morpho”)' })
    }

    // MOSAIC — "tile my wallet 50% ETH, 30% USDC, 20% wstETH": the
    // executable-allocation gate. Percentages in, same-chain-swap sentences
    // out; the joined legs compile through the jobs compiler (the round-trip
    // IS the guard) into one signature chain personalized to whatever THIS
    // wallet holds. Runs AFTER jobs (a compound "tile …, then …" keeps its
    // claim) and BEFORE rebalance — the trigger verb is disjoint from every
    // other gate; once "tile my wallet" matches, this gate owns the turn
    // (#597) and malformed shapes get named problems, never the planner.
    const mosaicAsk = parseMosaicAsk(message)
    if (mosaicAsk && 'problem' in mosaicAsk) {
      nativeTrace({ type: 'note', level: 'warn', label: `mosaic layer: shape refused at parse — ${mosaicAsk.problem.slice(0, 120)}` })
      return NextResponse.json({ reply: `🧩 ${mosaicAsk.problem}`, buildPath: 'native-mosaic' })
    }
    if (mosaicAsk) {
      if (!walletAddress) {
        return NextResponse.json({
          reply:
            '🧩 A mosaic compiles against YOUR holdings — connect your wallet and the same shape becomes your personal batch, signed step by step.',
          connectWallet: true,
        })
      }
      const mosaicTurn = await mosaicTurnFor(mosaicAsk, walletAddress, nativeTrace, swapFeeBps, internalRun, jobBirth)
      return NextResponse.json(mosaicTurn)
    }

    // Rebalance — "rebalance my portfolio" / "put my idle money to work":
    // the full multi-chain read (funding scan + live Aave/Lido rates) turned
    // into ONE batch offered as chips; every resume compiles under the jobs
    // compiler or a single native gate (the chip is the contract). Runs
    // AFTER the jobs compiler so a compound ask keeps its claim; the grammar
    // is disjoint from every venue gate (no amount+token pair). Uneconomical
    // balances get the arithmetic, not a plan — refusing a move that gas
    // would eat is the feature.
    if (parseRebalanceAsk(message)) {
      if (!walletAddress) {
        return NextResponse.json({
          reply: '💸 Connect your wallet first — the rebalance read scans YOUR balances across Base, Arbitrum, and Ethereum and only ever offers moves you sign.',
          connectWallet: true,
        })
      }
      const rebalTurn = await rebalanceTurnFor(walletAddress, nativeTrace)
      return NextResponse.json(rebalTurn)
    }

    // Spot Guardian — "protect my spot ETH with a 10% stop loss". MUST run
    // BEFORE the HL guardian gate: its grammar refuses perp-worded asks by
    // construction, but the HL parser's loose coin slot would read "spot"
    // as a coin. Arm answers with the one-signature Spend Permission card.
    const spotTurn = await runSpotGuardTurn(message, walletAddress, nativeTrace, walletProven)
    if (spotTurn) {
      return NextResponse.json({
        reply: spotTurn.reply,
        ...(spotTurn.spotGuardArm ? { spotGuardArm: spotTurn.spotGuardArm } : {}),
        ...(spotTurn.signInGate ? { signInGate: spotTurn.signInGate } : {}),
        ...(spotTurn.clarify ? { clarify: spotTurn.clarify } : {}),
        // The connect door (standing rule 6): a wallet-less ask re-runs on connect.
        ...(spotTurn.connectWallet ? { connectWallet: true, connectAsk: spotTurn.connectAsk, connectLabel: spotTurn.connectLabel } : {}),
        buildPath: spotTurn.buildPath,
      })
    }

    // Guardian arming from chat — "protect my SYRUP long with a 10% stop".
    // No signable artifact: with an active delegation the policy arms
    // server-side through the SAME rulebook as the dashboard; without one,
    // point at the one-signature approval. Requires the Hyperliquid agent in
    // the set so a stray "stop loss" in another context never claims a turn.
    //
    // The coin fence runs FIRST — before the add-the-dapp door, which would
    // offer to add Hyperliquid for a stock it can never trade. A coin the
    // live perp universe doesn't list refuses BY NAME with chips that work
    // (Markets squad 2026-09-11: "protect my AAPL with a 5% stop" claimed
    // the guardian for a Robinhood Chain stock). Only guardian-worded asks
    // pay the (cached) universe read.
    const parsedArm = parseGuardianArm(message)
    const armFence = parsedArm ? fenceGuardianCoin(parsedArm, await hlPerpUniverse(), (await hlOrderListings().catch(() => null))?.dexes) : null
    if (parsedArm && armFence && !armFence.ok) {
      nativeTrace({ type: 'note', level: 'warn', label: `guardian layer: ${parsedArm.coin} refused by the coin fence (${armFence.reason}) — answered by name, nothing armed` })
      return NextResponse.json({
        reply: armFence.reply,
        ...(armFence.chips.length ? { clarify: { question: armFence.question, options: armFence.chips } } : {}),
        buildPath: 'native-hl-guardian',
      })
    }
    // The venue's own casing from here on ("kpepe" → kPEPE) — the arm path
    // looks the coin up in meta by exact name.
    const armAsk = parsedArm && armFence?.ok ? { ...parsedArm, coin: armFence.coin } : null
    if (armAsk && !hlAgentOf(activeServers).agent) {

      // Full guardian grammar matched but Hyperliquid isn't in the set — the
      // add-the-dapp door, never a silent fall to the planner (#570/#595
      // pattern; the grammar's own specificity is the "stray stop loss" guard).
      nativeTrace({ type: 'note', level: 'warn', label: 'guardian layer: arm ask parsed but no Hyperliquid agent in the set — answering the add-the-dapp door' })
      return NextResponse.json({
        reply: `🛡️ Guardian protection runs right here — it just needs the **Hyperliquid** dapp in this chat's set. **[Add Hyperliquid with this ask ready](/chat?mcps=hyperliquid-free&prompt=${encodeURIComponent(message)})** (it prefills — you press send), or add it from the rail and ask again.`,
        door: { mcps: 'hyperliquid-free' },
      })
    }
    if (armAsk && hlAgentOf(activeServers).agent) {
      nativeTrace({ type: 'status', label: `guardian layer claimed the turn: ${armAsk.kind} on ${armAsk.coin} (${armAsk.triggerMode} ${armAsk.triggerValue}) — planner bypassed` })
      if (!walletAddress) {
        return NextResponse.json({ reply: '🛡️ Connect your wallet first — the guardian watches YOUR Hyperliquid positions.' })
      }
      // Arming is a server-side mutation under the wallet's delegation — the
      // cron will close the position with the delegated key and no further
      // signature. Only a session that OWNS the wallet may arm it from chat
      // (the dashboard twin is SIWE-gated; this surface was not).
      if (!walletProven) {
        nativeTrace({ type: 'note', level: 'warn', label: 'guardian layer: arm ask parsed but the session does not own the asserted wallet — answering the sign-in gate, nothing armed' })
        return NextResponse.json({ ...mutationGate('guardian-arm'), buildPath: 'native-hl-guardian' })
      }
      const armed = await armGuardianPolicy(walletAddress, armAsk, { internal: internalRun })
      if (!armed.ok) {
        nativeTrace({ type: 'note', level: 'warn', label: `guardian layer: arming refused — ${armed.error.slice(0, 140)}` })
        const approveHint = armed.status === 409 && /delegation/i.test(armed.error)
          ? ' Approve it on the [Guardian dashboard](/dashboard/guardian) — one signature, the agent key can trade but never withdraw, and it expires on its own.'
          : ''
        return NextResponse.json({ reply: `🛡️ ${armed.error}${approveHint}`, buildPath: 'native-hl-guardian' })
      }
      const p = armed.policy
      nativeTrace({ type: 'status', label: `guardian layer: ${armed.affirmed ? 'affirmed' : armed.resumed ? 'resumed' : 'armed'} ${p.kind} on ${p.coin} (${p.triggerMode} ${p.triggerValue})` })
      const armLabel = p.kind === 'stop_loss' ? 'Stop-loss' : 'Take-profit'
      const triggerCopy = p.triggerMode === 'price' ? `the mark crosses ${p.triggerValue}` : `price moves ${p.triggerValue}% ${p.kind === 'stop_loss' ? 'against' : 'for'} you from entry`
      if (armed.affirmed) {
        // The exact protection asked for is already armed — that's a satisfied
        // intent, not a wall (the old copy told the user to dismantle it).
        return NextResponse.json({
          reply:
            `🛡️ **Already on it.** Your ${p.coin} ${p.side} has exactly this protection armed — a ${armLabel.toLowerCase()} that closes reduce-only when ${triggerCopy}. ` +
            `It's watching now; pause or remove it any time from Protections in the rail or the [Guardian dashboard](/dashboard/guardian). (${armed.positionNote}.)`,
          guardianPolicyId: p.id,
          buildPath: 'native-hl-guardian',
        })
      }
      return NextResponse.json({
        reply:
          `🛡️ **${armed.resumed ? 'Resumed.' : 'Armed.'}** ${armed.resumed ? `Your paused ${armLabel.toLowerCase()}` : armLabel} on your ${p.coin} ${p.side}${armed.resumed ? ' is watching again' : ''}: closes reduce-only when ` +
          `${triggerCopy}. ` +
          `(${armed.positionNote}.)`,
        guardianPolicyId: p.id,
        buildPath: 'native-hl-guardian',
      })
    }

    // Lido staking layer — "stake 0.5 eth on lido" builds a guarded stake
    // (recipient pinned to the canonical mainnet contracts), and the GUIDED
    // ask ("help me stake on lido") answers with a deterministic balance
    // check + the exact next ask as a chip — the agent proposes the job.
    // Demands the venue word AND the Lido MCP in the set.
    const lidoAgent = lidoAgentOf(activeServers)
    if (lidoAgent.agent && lidoAgent.usable && isLidoGuidedAsk(message)) {
      nativeTrace({ type: 'status', label: 'lido layer claimed the turn (guided): deterministic balance check → proposing the exact ask as a chip' })
      return await guideLidoStakeTurn(lidoAgent.agent, walletAddress, message, nativeTrace)
    }
    const lidoAsk = parseLidoStake(message)
    if (lidoAsk && lidoAgent.agent && lidoAgent.usable) {
      if ('problem' in lidoAsk) {
        nativeTrace({ type: 'status', label: `lido layer: ask under-specified — ${lidoAsk.problem.slice(0, 120)}` })
        return NextResponse.json({ reply: `🌊 ${lidoAsk.problem}` })
      }
      nativeTrace({ type: 'status', label: `lido layer claimed the turn: stake ${lidoStakeSizeLabel(lidoAsk)} → ${lidoAsk.receive} — planner bypassed` })
      return await buildLidoStakeTurn(lidoAgent.agent, lidoAsk, walletAddress, message, nativeTrace)
    }
    if ((lidoAsk || isLidoGuidedAsk(message)) && !(lidoAgent.agent && lidoAgent.usable)) {
      // Never let the planner answer a venue-worded build ask with a
      // go-do-it-on-their-site how-to (live 2026-07-27: a default-fleet chat
      // sent "Stake 0.05 ETH with Lido" to stake.lido.fi — the funnel's
      // conversion, handed away). The door is the #491 deep link: reopen
      // with the dapp lit and the ask prefilled — prefill never auto-sends.
      nativeTrace({ type: 'note', level: 'warn', label: 'lido-shaped stake ask but no usable Lido MCP in the set — offering the add-Lido door (planner never claims venue-worded builds)' })
      return NextResponse.json({
        reply: `🌊 Staking with Lido runs right here — it just needs the **Lido** dapp in this chat's set. **[Add Lido with this ask ready](/chat?mcps=lido-free&prompt=${encodeURIComponent(message)})** (it prefills — you press send), or add it from the rail and ask again.`,
        door: { mcps: 'lido-free' },
      })
    }

    // Hyperliquid execution layer — perp orders + the bridge-deposit on-ramp,
    // signed by the USER'S wallet (their wallet IS the HL account). Demands
    // the venue word, so it never claims generic swap asks; runs BEFORE the
    // swap layer so "buy 10 syrup perp on hyperliquid" isn't mistaken for a
    // spot swap.
    const hlIntent = parseHlIntent(message)
    // A priced or bracketed order this layer does not build as written (a stop
    // attached to a new order, post-only, a price range): named here, with the
    // sentences that ARE built, so no later layer re-reads it without its
    // price and builds a market order.
    const hlNearMiss = hlIntent ? null : hlRestingNearMiss(message)
    if (hlNearMiss) {
      const hlAgent = hlAgentOf(activeServers)
      // An order that waits for a price ("long $25 of eth when it drops to
      // 1300") is not built here, and it IS what an auto trade rule does.
      // The intent net composes that rule's own sentence; offered as a chip,
      // it arms nothing: the next turn shows the rule to review and sign.
      if (hlAgent.agent && hlAgent.usable && (hlNearMiss.reason === 'condition-unread' || hlNearMiss.reason === 'price-unread')) {
        const rules = hlWaitingOrderRules(message, buildsNatively)
        if (rules.length) {
          nativeTrace({ type: 'status', label: `native hl layer: the order waits for a price, offered as ${rules.length} auto trade rule${rules.length === 1 ? '' : 's'}, nothing built` })
          return NextResponse.json({
            reply: `🧭 Nothing was built: an order that waits for a price is not a market or limit order. It is an auto trade: a rule that watches the mark, then opens once. ${rules.length === 1 ? 'Tap it to see exactly what it would do.' : 'Which way must the price move?'} Nothing is armed until you review and sign it.`,
            clarify: { question: rules.length === 1 ? 'Set it up as an auto trade?' : 'Which way?', options: rules.map((c) => ({ label: c.label, resume: c.resume })) },
            buildPath: 'native-hl-exec',
          })
        }
      }
      if (hlAgent.agent && hlAgent.usable) {
        nativeTrace({ type: 'status', label: `native hl layer claimed the turn: not built as written (${hlNearMiss.reason}), offering ${hlNearMiss.options.length} sentence${hlNearMiss.options.length === 1 ? '' : 's'} it does build` })
        return NextResponse.json({ reply: hlNearMiss.reply, ...(hlNearMiss.options.length ? { clarify: { question: hlNearMiss.question, options: hlNearMiss.options } } : {}), buildPath: 'native-hl-exec' })
      }
    }
    if (hlIntent) {
      const hlAgent = hlAgentOf(activeServers)
      if (hlAgent.agent && hlAgent.usable) {
        // A coin the venue doesn't list ("HYP", live 2026-09-21) used to end
        // the turn at "HYP is not a Hyperliquid perp". The live universe
        // knows what they meant: offer the same ask with the listed coin.
        // A failed universe read falls through — the build refuses by name.
        let hlOnBuilderDex = false
        // (A cancel that names no coin has no market to resolve: its build
        // reads the wallet's live orders and names each one.)
        if (hlIntent.kind !== 'deposit' && hlIntent.coin !== undefined) {
          // The coin resolves on the MAIN book first, then on the builder
          // dexes the order layer places orders on (lib/hl-dex — `SP500` is
          // `xyz:SP500`). "Isn't a Hyperliquid perp" is said only when every
          // one of those listings was read and none carries it; a dex that
          // did not answer falls through to the build, which reads it live.
          const listings = await hlOrderListings().catch(() => null)
          const named = hlDexOf(hlIntent.coin)
          if (named && !isOrderableHlDex(named)) {
            nativeTrace({ type: 'status', label: `native hl layer claimed the turn: ${hlIntent.coin} names the ${named} builder dex — no order is built there, refusing by name` })
            return NextResponse.json({
              reply: `📈 **${hlTickerOf(hlIntent.coin)}** is on Hyperliquid's **${named}** builder dex. Pantessa places orders on the main book and the ${HL_BUILDER_DEX_NAMES.map((d) => HL_BUILDER_DEXES[d].label).join(', ')} builder dex only, so there is no order to build there yet.`,
              buildPath: 'native-hl-exec',
            })
          }
          const resolved = listings ? resolveHlCoin(hlIntent.coin, listings) : null
          hlOnBuilderDex = !!resolved?.dex
          if (listings?.complete && !resolved) {
            const near = nearestHlCoins(hlTickerOf(hlIntent.coin), orderableHlTickers(listings))
            nativeTrace({ type: 'status', label: `native hl layer claimed the turn: ${hlIntent.coin} isn't a listed perp — ${near.length ? `offering ${near.join(', ')}` : 'no near match, refusing by name'}` })
            if (near.length) {
              return NextResponse.json({
                reply: `📈 **${hlIntent.coin}** isn't a Hyperliquid perp. Did you mean ${near.map((n) => `**${n}**`).join(' or ')}? Pick one and I'll build it.`,
                clarify: { question: `Which market?`, options: near.map((n) => ({ label: hlCanonicalAsk(hlIntent, n).replace(/ on hyperliquid$/i, '').replace(/^./, (c) => c.toUpperCase()), resume: hlCanonicalAsk(hlIntent, n) })) },
                buildPath: 'native-hl-exec',
              })
            }
            return NextResponse.json({ reply: `📈 **${hlIntent.coin}** isn't a Hyperliquid perp, and nothing listed is close to it. Say the ticker the way Hyperliquid lists it (HYPE, ETH, BTC, SOL…).`, buildPath: 'native-hl-exec' })
          }
        }
        // Unsized open ("buy some HYPE and 2x long" — the funded miss of
        // 2026-08-12 that fell to the planner): the side, coin and leverage
        // are the ask; the size is the one missing input. Chips, not prose —
        // every resume round-trips parseHlIntent into a full order.
        if (hlIntent.kind === 'open-unsized') {
          // A builder-dex market can trade in steps dollars wide (xyz:SP500:
          // 0.001 ≈ $7.46), where the usual $12 chip rounds under the venue's
          // minimum. Size the chips to what the market takes; a failed read
          // keeps the presets and the build refuses by name with its own chip.
          const smallest = hlOnBuilderDex
            ? await fetchHlSnapshot(hlIntent.coin, undefined).then((s) => hlMinOpenUsd(s.markPx, s.szDecimals), () => undefined)
            : undefined
          const chips = hlUnsizedChips(hlIntent, smallest)
          nativeTrace({ type: 'status', label: `native hl layer claimed the turn: unsized ${hlIntent.isBuy ? 'long' : 'short'} on ${hlIntent.coin}${hlIntent.leverage ? ` at ${hlIntent.leverage}x` : ''} — asking for the size with chips` })
          return NextResponse.json({
            reply: `📈 ${hlIntent.leverage ? `${hlIntent.leverage}x ` : ''}${hlIntent.isBuy ? 'long' : 'short'} on **${hlIntent.coin}** — how much? Pick a size and I'll build the guarded Hyperliquid order (you sign it; funds never leave your wallet).`,
            clarify: { question: `How much ${hlIntent.coin}?`, options: chips },
            buildPath: 'native-hl-exec',
          })
        }
        // Universal funding plan: an under-funded deposit (above the bridge
        // minimum — smaller ones the build refuses on its own) offers to move
        // USDC over via NEAR Intents instead of building a blocked artifact.
        // A failed read falls through — the deposit's balance guardrail
        // fails closed on its own.
        if (hlIntent.kind === 'deposit' && walletAddress && hlIntent.amountUsdc >= HL_MIN_DEPOSIT_USDC) {
          const arbUsdc = await arbitrumUsdcBalance(walletAddress).catch(() => null)
          if (arbUsdc !== null && arbUsdc < hlIntent.amountUsdc) {
            const offer = await offerFundingPlan({
              user: walletAddress,
              need: {
                chainId: 42161,
                token: 'USDC',
                amountHuman: Number((hlIntent.amountUsdc - arbUsdc).toFixed(2)),
                followupResume: `deposit ${hlIntent.amountUsdc} USDC to Hyperliquid`,
                actionLabel: 'the Hyperliquid deposit',
              },
              trace: nativeTrace,
            })
            if (offer && 'insufficient' in offer) {
              const turn = layerShortfallTurn({
                ask: {
                  layer: 'hl-deposit',
                  what: `deposit ${hlIntent.amountUsdc} USDC to Hyperliquid`,
                  resume: `Deposit ${hlIntent.amountUsdc} USDC to Hyperliquid`,
                  chainId: 42161,
                  token: 'USDC',
                  lead: `🚫 The deposit needs ${hlIntent.amountUsdc} USDC on Arbitrum and the wallet holds ${arbUsdc.toFixed(2)} there.`,
                },
                refusal: offer,
              })
              traceLayerShortfall(nativeTrace, 'hl deposit', offer, turn)
              return NextResponse.json(turn)
            }
            if (offer) return NextResponse.json({ ...offer, reply: `🌉 ${offer.reply}` })
          }
        }
        // Same story for a bare OPEN ("long $12 of HYPE on hyperliquid") from
        // an empty HL account: the intent is the ask — the deposit, any
        // bridge legs, and Arbitrum gas are OUR problem. Compile the funded
        // job directly (no ok-step) instead of building an artifact the
        // has-collateral guard would block.
        if (hlIntent.kind === 'open' && walletAddress) {
          const short = await hlOpenCollateralShortfall(hlIntent, walletAddress)
          if (short) {
            const autoTurn = await hlAutoFundedJobTurn(short, hlIntent, message, walletAddress, nativeTrace, swapFeeBps, internalRun, jobBirth)
            if (autoTurn) return autoTurn
          }
        }
        const what = hlIntent.kind === 'deposit' ? `deposit ${hlIntent.amountUsdc} USDC` : `${hlIntent.kind} ${hlIntent.coin ?? 'orders (every market)'}`
        nativeTrace({ type: 'status', label: `native hl layer claimed the turn: ${what} on Hyperliquid — planner bypassed` })
        try {
          const turn = await buildHlExecTurn(hlIntent, walletAddress, nativeTrace, message)
          return NextResponse.json(turn)
        } catch (e) {
          nativeTrace({ type: 'error', label: `native hl layer: ${(e as Error).message}` })
          return NextResponse.json({ reply: `📈 ${(e as Error).message}` })
        }
      }
      // Same door as the Lido case: parseHlIntent demands the venue word, so
      // falling through would hand a perp/deposit ask to the planner (or the
      // spot-swap layer) — both wrong. Custom sets can drop Hyperliquid even
      // though the default fleet carries it.
      nativeTrace({ type: 'note', level: 'warn', label: 'hl-shaped ask but no usable Hyperliquid agent in the set — offering the add-Hyperliquid door' })
      return NextResponse.json({
        reply: `📈 Hyperliquid orders build right here — they just need the **Hyperliquid** dapp in this chat's set. **[Add Hyperliquid with this ask ready](/chat?mcps=hyperliquid-free&prompt=${encodeURIComponent(message)})** (it prefills — you press send), or add it from the rail and ask again.`,
        door: { mcps: 'hyperliquid-free' },
      })
    }

    // ── Native Robinhood Chain bridge (deterministic). There is exactly ONE
    //    bridge we trust for Robinhood Chain — the canonical Arbitrum bridge —
    //    so a bridge ask either builds it or gets an honest answer. Before
    //    this gate the planner claimed these turns and INVENTED venue chips
    //    (Stargate/Across, live 2026-07-14) — none of them integrated.
    const bridgeAsk = parseRobinhoodBridge(message)
    if (bridgeAsk) {
      if ('problem' in bridgeAsk) {
        nativeTrace({ type: 'status', label: 'native bridge layer claimed the turn — outside the canonical route, honest limits (no build)' })
        return NextResponse.json({ reply: `🌉 ${bridgeAsk.problem}` })
      }
      if (!walletAddress) {
        nativeTrace({ type: 'note', level: 'info', label: 'bridge ask but no wallet connected — asking to connect before building' })
        return NextResponse.json({
          reply: '🌉 Connect your wallet to bridge — you sign the transaction yourself, so it has to be built for your address.',
          connectWallet: true,
        })
      }
      nativeTrace({ type: 'select', service: 'Robinhood Chain bridge (native)', endpoint: bridgeAsk.kind === 'deposit' ? 'Delayed Inbox depositEth on Ethereum' : 'ArbSys withdrawEth on Robinhood Chain', priceUsd: 0, reason: 'native bridge layer — the canonical bridge is the one trusted route, built deterministically and guarded' })
      try {
        const built = await buildRobinhoodBridge({ kind: bridgeAsk.kind, amount: bridgeAsk.amount, from: walletAddress })
        if (built.blocked) {
          const reasons = built.refusal ?? built.guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note).join(' ')
          nativeTrace({ type: 'note', level: 'warn', label: `bridge build REFUSED: ${(reasons || 'a safety check failed.').slice(0, 200)}` })
          return NextResponse.json({ reply: `🚫 ${reasons || 'A safety check failed — nothing was built.'}`, guardrails: built.guardrails, blocked: true, buildPath: 'native-bridge-robinhood' })
        }
        nativeTrace({ type: 'status', label: `bridge guard passed — ${bridgeAsk.kind} of ${bridgeAsk.amount} ETH built (valueUsd ${built.guardrails.valueUsd ?? 'n/a'}), awaiting signature` })
        return NextResponse.json({
          reply: `🌉 ${built.summary}\n${built.note}`,
          txRequest: built.tx,
          guardrails: built.guardrails,
          buildPath: 'native-bridge-robinhood',
        })
      } catch (e) {
        nativeTrace({ type: 'note', level: 'warn', label: `bridge build failed: ${(e as Error).message.slice(0, 160)}` })
        return NextResponse.json(buildFailedTurn('bridge transfer', e, message, '🌉 '))
      }
    }

    // ── Native NFT gallery (the READ half of the layer). "Show my NFTs" is a
    //    wallet question, and every other surface answers it (splash card, App
    //    Mode panel) — but in-chat it fell past every native gate to the
    //    planner, which holds no chain reads and answered the house link
    //    /i/my-nfts with "I can't query blockchain data — visit OpenSea". A
    //    go-elsewhere pointer IS the funnel handing away its own conversion,
    //    so the layer claims the ask and does the read itself (server OpenSea
    //    key, same as the builds below — never gated on the MCP being in the
    //    set, exactly like the rest of the native layer). Rows come back with
    //    Sell / Transfer prompts that round-trip parseNftAsk, so the gallery
    //    is the doorway into the build half.
    const nftListAsk = parseNftListAsk(message)
    if (nftListAsk) {
      if (!walletAddress) {
        nativeTrace({ type: 'note', level: 'info', label: 'nft gallery ask but no wallet connected — asking to connect before reading' })
        return NextResponse.json({
          reply: "🖼️ Connect your wallet and I'll show you the NFTs it holds across Ethereum, Base, and Arbitrum — then you can sell or transfer any of them right here.",
          connectWallet: true,
          buildPath: 'native-nft-gallery',
        })
      }
      if (!openseaEnabled()) {
        // Fail closed, but never by pointing the user off-site: say what's
        // broken. (The build half refuses the same way.)
        nativeTrace({ type: 'note', level: 'warn', label: 'nft gallery ask but OPENSEA_API_KEY is not configured — answering honestly' })
        return NextResponse.json({
          reply: "🖼️ I can't read NFT holdings right now — this server has no OpenSea key configured. Nothing's wrong with your wallet; the read is just unavailable.",
          buildPath: 'native-nft-gallery',
        })
      }
      const scopeChain = nftListAsk.chainId ?? selectedChainId ?? null
      const chainIds = nftGalleryChains(scopeChain ? chainById(scopeChain) : null)
      if (chainIds.length === 0) {
        const named = scopeChain ? chainById(scopeChain)?.name : null
        nativeTrace({ type: 'note', level: 'info', label: `nft gallery scoped to ${named ?? 'an unsupported chain'} — outside OpenSea's coverage` })
        return NextResponse.json({
          reply: `🖼️ OpenSea doesn't cover ${named ?? 'that chain'} — I can show you the NFTs you hold on Ethereum, Base, or Arbitrum. Switch the chain picker (or say "show my NFTs on Base") and I'll read them.`,
          buildPath: 'native-nft-gallery',
        })
      }
      nativeTrace({
        type: 'select',
        service: 'OpenSea (native NFT gallery)',
        endpoint: `account NFTs · ${chainIds.map((c) => c.label).join(', ')}`,
        priceUsd: 0,
        reason: 'native nft layer — the wallet read answers in-chat instead of pointing off-site',
      })
      // Slightly wider than the splash card (which is a glance): a turn that
      // asked for "my NFTs" should show more of them.
      const gallery = await readNftGallery(walletAddress, { chainIds, perChain: 20, max: 12, floorCollections: 4 })
      const scanned = chainListSentence(gallery.chains, 'and')
      const failed = gallery.failedChains.length > 0 ? ` (${chainListSentence(gallery.failedChains, 'and')} didn't answer — there may be more there)` : ''
      let reply: string
      if (gallery.nfts.length > 0) {
        const shown = gallery.found > gallery.nfts.length ? `the ${gallery.nfts.length} most recent of ${gallery.found}` : `${gallery.found} NFT${gallery.found === 1 ? '' : 's'}`
        reply = `🖼️ You hold ${shown} on ${scanned}${failed}. Tap any of them to sell or transfer it — I'll build the transaction and you sign it.`
      } else if (gallery.failedChains.length === gallery.chains.length) {
        reply = `🖼️ OpenSea didn't answer for ${chainListSentence(gallery.failedChains, 'or')} just now, so I can't say what you hold. Ask again in a moment.`
      } else {
        reply = `🖼️ No NFTs in your wallet on ${chainListSentence(gallery.chains)}${failed} — nothing to show yet. (That's OpenSea's coverage — NFTs on Optimism or Robinhood Chain aren't read yet, so they wouldn't show here.)`
      }
      nativeTrace({ type: 'status', label: `nft gallery read: ${gallery.found} owned across ${gallery.chains.length} chain(s)${gallery.failedChains.length ? `, ${gallery.failedChains.length} unreadable` : ''}` })
      // The gallery rides EVERY outcome (empty included) — its presence means
      // the read actually ran, which is what separates this from the planner
      // shrug it replaced. The card draws nothing when there are no rows.
      return NextResponse.json({ reply, nfts: gallery, buildPath: 'native-nft-gallery' })
    }

    // ── Native NFT MARKET reads. The gallery gate above refuses market
    //    questions on purpose (it must never answer the wrong one), which
    //    left the OpenSea splash tile's own two chips — "What are my NFTs
    //    worth right now?" and "Are there any offers on the NFTs I own?" —
    //    falling straight to the planner, which answered "I can't browse
    //    OpenSea / check real-time floor prices". Same fix, one question
    //    over: the layer claims the ask, reads OpenSea with the server key,
    //    and always carries an artifact. Rows carry Sell chips that
    //    round-trip parseNftAsk, so the answer opens the build half.
    const nftMarketAsk = parseNftMarketAsk(message)
    if (nftMarketAsk) {
      const marketPath = nftMarketAsk.kind === 'offers' ? 'native-nft-offers' : 'native-nft-worth'
      if (!walletAddress) {
        nativeTrace({ type: 'note', level: 'info', label: `nft ${nftMarketAsk.kind} ask but no wallet connected — asking to connect before reading` })
        return NextResponse.json({
          reply:
            nftMarketAsk.kind === 'offers'
              ? "🤝 Connect your wallet and I'll check every live bid on the NFTs it holds across Ethereum, Base, and Arbitrum."
              : "💰 Connect your wallet and I'll price the NFTs it holds against each collection's current OpenSea floor.",
          connectWallet: true,
          buildPath: marketPath,
        })
      }
      if (!openseaEnabled()) {
        nativeTrace({ type: 'note', level: 'warn', label: `nft ${nftMarketAsk.kind} ask but OPENSEA_API_KEY is not configured — answering honestly` })
        return NextResponse.json({
          reply: "🖼️ I can't read OpenSea market data right now — this server has no OpenSea key configured. Nothing's wrong with your wallet; the read is just unavailable.",
          buildPath: marketPath,
        })
      }
      const marketScope = nftMarketAsk.chainId ?? selectedChainId ?? null
      const marketChains = nftGalleryChains(marketScope ? chainById(marketScope) : null)
      if (marketChains.length === 0) {
        const named = marketScope ? chainById(marketScope)?.name : null
        nativeTrace({ type: 'note', level: 'info', label: `nft ${nftMarketAsk.kind} read scoped to ${named ?? 'an unsupported chain'} — outside OpenSea's coverage` })
        return NextResponse.json({
          reply: `🖼️ OpenSea doesn't cover ${named ?? 'that chain'} — I can price (and check bids on) the NFTs you hold on Ethereum, Base, or Arbitrum. Switch the chain picker and ask again.`,
          buildPath: marketPath,
        })
      }
      nativeTrace({
        type: 'select',
        service: 'OpenSea (native NFT market read)',
        endpoint: `${nftMarketAsk.kind === 'offers' ? 'best offers' : 'collection floors'} · ${marketChains.map((c) => c.label).join(', ')}`,
        priceUsd: 0,
        reason: 'native nft layer — the market read answers in-chat instead of pointing off-site',
      })
      const market = nftMarketAsk.kind === 'offers' ? await readNftOffers(walletAddress, marketChains) : await readNftWorth(walletAddress, marketChains)
      const marketFailed =
        market.failedChains.length > 0 ? ` (${chainListSentence(market.failedChains, 'and')} didn't answer — there may be more there)` : ''
      const marketReply = marketReplyCopy(
        market,
        chainListSentence(market.chains, 'and'),
        marketFailed,
        chainListSentence(market.failedChains, 'or'),
      )
      nativeTrace({
        type: 'status',
        label: `nft ${nftMarketAsk.kind} read: ${market.rows.length} row(s), ${market.unpriced} unpriced, ${market.found} owned${market.failedChains.length ? `, ${market.failedChains.length} chain(s) unreadable` : ''}`,
      })
      // Like the gallery, the artifact rides EVERY outcome — its presence is
      // what proves the read actually ran.
      return NextResponse.json({ reply: marketReply, nftMarket: market, buildPath: marketPath })
    }

    // ── Native NFT layer (deterministic). Claims only turns that name an NFT
    //    (the word "nft"/"opensea", a "#id", or a contract#id pair), so token
    //    swaps and stock sells never land here — and it runs BEFORE the swap
    //    gate because "sell my Pudgy Penguin #2489 for 4.2 ETH" is sell-shaped.
    //    Transfers: on-chain-verified safeTransferFrom (ERC-721 + ERC-1155),
    //    re-decoded by an independent guard. Sells: a Seaport 1.6 order built
    //    from the collection's LIVE fee schedule, offered as an EIP-712
    //    artifact (SignNftListingButton) and re-verified at the submit relay.
    //    Buys: live-listing resolve → OpenSea fulfillment re-encoded LOCALLY,
    //    target pinned to Seaport 1.6, price re-checked vs floor/cap.
    //    Continuity: a recipient-less transfer parks the resolved NFT in
    //    workingContext, so the user's next line — a bare address answering
    //    "where should it go?" — completes THAT transfer here instead of
    //    reaching the planner, which has no NFT to name and invents one.
    const pendingNftTransfer =
      workingContext?.pending && workingContext.pending.kind === 'nft-transfer' ? workingContext.pending : undefined
    let nftAsk = parseNftAsk(message)
    if (!nftAsk && pendingNftTransfer) {
      const fu = parseNftTransferFollowUp(message)
      if (fu?.kind === 'cancel') {
        nativeTrace({ type: 'status', label: 'pending nft transfer dropped by the user — nothing was built' })
        return NextResponse.json({
          reply: `👍 Dropped it — the ${pendingNftTransfer.data.ref ?? 'NFT'} transfer was never built, so it hasn't moved.`,
          workingContext: { v: 1, age: 0, ...(workingContext?.scope ? { scope: workingContext.scope } : {}) } satisfies WorkingContext,
        })
      }
      if (fu?.kind === 'recipient') {
        const resumed = nftAskFromPending(pendingNftTransfer.data, fu.to)
        if (resumed) {
          nativeTrace({ type: 'status', label: `recipient answered a pending nft transfer — resuming "${resumed.ref}" → ${fu.to}` })
          nftAsk = resumed
        }
      }
    }
    if (nftAsk) {
      if (nftAsk.kind === 'problem') {
        nativeTrace({ type: 'status', label: `native nft layer claimed the turn — ask incomplete${nftAsk.awaiting ? ` (awaiting the ${nftAsk.awaiting})` : ''}, answering honestly (no build)` })
        return NextResponse.json({
          reply: `🖼️ ${nftAsk.problem}`,
          // Park the resolved NFT so the answer to the question completes it.
          // `awaiting` marks the turn as a HELD QUESTION for the ask-failure
          // classifier — the next line finishes it, so it's not a wall.
          ...(nftAsk.awaiting === 'recipient' && nftAsk.partial
            ? {
                awaiting: 'recipient',
                workingContext: {
                  v: 1,
                  age: 0,
                  ...(workingContext?.scope ? { scope: workingContext.scope } : {}),
                  pending: nftTransferPending(nftAsk.partial),
                } satisfies WorkingContext,
              }
            : {}),
        })
      }
      if (!walletAddress) {
        nativeTrace({ type: 'note', level: 'info', label: 'nft ask but no wallet connected — asking to connect before building' })
        return NextResponse.json({
          reply: '🖼️ Connect your wallet first — NFT buys, transfers, and listings build against your actual address, and you sign them yourself.',
          connectWallet: true,
        })
      }
      const what =
        nftAsk.kind === 'transfer'
          ? `transfer "${nftAsk.ref}" → ${nftAsk.to}`
          : nftAsk.kind === 'buy'
            ? `buy "${nftAsk.ref}"${nftAsk.maxPriceEth ? ` ≤ ${nftAsk.maxPriceEth} ETH` : ''}`
            : `sell "${nftAsk.ref}" @ ${nftAsk.priceEth} ETH`
      nativeTrace({ type: 'select', service: 'OpenSea/Seaport (native NFT layer)', endpoint: what, priceUsd: 0, reason: 'native nft layer — ownership anchored on-chain, order/calldata built deterministically and guarded' })
      try {
        if (nftAsk.kind === 'buy') {
          // Live-listing resolve → locally re-encoded Seaport fill, target
          // pinned, price re-checked vs floor + any explicit cap, full
          // OUTFLOW policy gate.
          const built = await buildNftBuy(nftAsk, walletAddress)
          if ('problem' in built) {
            nativeTrace({ type: 'note', level: 'info', label: `nft buy not buildable: ${built.problem.slice(0, 160)}${built.clarify ? ' (onward chips offered)' : ''}` })
            return NextResponse.json({ reply: `🖼️ ${built.problem}`, ...(built.clarify ? { clarify: built.clarify } : {}) })
          }
          if (built.blocked) {
            // A balance-ONLY block is a funding gap, not a dead end (live
            // 2026-07-23: "buy this NFT" refused 0.007 ETH short on Base
            // while ~$19 of USDC sat idle on Base+Arbitrum). Offer the
            // universal funding plan: chips whose resume compiles
            // fund → wait → buy-the-nft as ONE job — the buy step re-resolves
            // the listing fresh at its own sign turn. Any other failing
            // block (opaque calldata, floor sanity, spend policy) keeps the
            // hard refusal, and a failed offer falls back to it too.
            const blocks = built.guardrails.checks.filter((c) => !c.ok && c.level === 'block')
            const balanceOnly = blocks.length > 0 && blocks.every((c) => c.id === 'balance')
            const buyChainId = built.nft?.chainId
            const itemSlug = buyChainId ? openseaSlugOf(buyChainId) : null
            if (balanceOnly && buyChainId && itemSlug && built.nft) {
              try {
                const client = publicClientFor(buyChainId)
                const bal = client ? await client.getBalance({ address: walletAddress as `0x${string}` }) : null
                const needWei = BigInt(built.tx.value ?? '0') + parseEther(String(DEST_GAS_FLOOR_ETH[buyChainId] ?? 0.0002))
                if (bal !== null && needWei > bal) {
                  const shortEth = Math.ceil(Number(formatEther(needWei - bal)) * 1e6) / 1e6
                  const itemUrl = `https://opensea.io/item/${itemSlug}/${built.nft.contract}/${built.nft.tokenId}`
                  const buyResume = `buy the nft ${itemUrl}${nftAsk.maxPriceEth ? ` for up to ${nftAsk.maxPriceEth} ETH` : ''}`
                  const offer = await offerFundingPlan({
                    user: walletAddress,
                    need: {
                      chainId: buyChainId,
                      token: 'ETH',
                      amountHuman: shortEth,
                      followupResume: buyResume,
                      actionLabel: 'the buy',
                    },
                    trace: nativeTrace,
                  })
                  if (offer && 'insufficient' in offer) {
                    // An NFT on Ethereum is a DIRECT card chip (the delivery
                    // IS the ETH the fill spends); anywhere else the landed
                    // ETH moves first. Either way the resume re-resolves the
                    // listing fresh when it fires.
                    const listedEth = formatEther(BigInt(built.tx.value ?? '0'))
                    const turn = layerShortfallTurn({
                      ask: {
                        layer: 'nft-buy',
                        what: `buy ${built.nft.name}`,
                        resume: buyResume,
                        chainId: buyChainId,
                        token: 'ETH',
                        lead: `🖼️ ${built.refusal ?? 'The wallet can’t cover this buy.'}`,
                        needLine: `${built.nft.name} is listed at ${listedEth} ETH on ${chainById(buyChainId)?.name ?? 'its chain'}, plus gas.`,
                      },
                      refusal: offer,
                    })
                    traceLayerShortfall(nativeTrace, 'nft buy', offer, turn)
                    return NextResponse.json(turn)
                  }
                  if (offer) return NextResponse.json({ ...offer, reply: `🖼️ ${offer.reply}` })
                }
              } catch {
                /* offer unavailable → the honest hard refusal below */
              }
            }
            nativeTrace({ type: 'note', level: 'warn', label: `nft buy REFUSED: ${(built.refusal ?? 'a safety check failed.').slice(0, 200)}` })
            return NextResponse.json({ reply: `🚫 ${built.refusal ?? 'A safety check failed — nothing was built.'}`, guardrails: built.guardrails, blocked: true, buildPath: 'native-nft-buy' })
          }
          const buyWarns = built.guardrails.checks.filter((c) => !c.ok && c.level === 'warn').map((c) => `⚠️ ${c.note}`)
          nativeTrace({ type: 'status', label: `nft buy guard passed — Seaport fill built (valueUsd ${built.guardrails.valueUsd ?? 'n/a'}), awaiting signature` })
          return NextResponse.json({
            reply: `🖼️ ${built.summary}\n${built.note}${buyWarns.length ? `\n${buyWarns.join('\n')}` : ''}`,
            txRequest: built.tx,
            guardrails: built.guardrails,
            buildPath: 'native-nft-buy',
          })
        }
        if (nftAsk.kind === 'transfer') {
          const built = await buildNftTransfer(nftAsk, walletAddress)
          if ('problem' in built) {
            nativeTrace({ type: 'note', level: 'info', label: `nft transfer not buildable: ${built.problem.slice(0, 160)}` })
            return NextResponse.json({ reply: `🖼️ ${built.problem}` })
          }
          if (built.blocked) {
            nativeTrace({ type: 'note', level: 'warn', label: `nft transfer REFUSED: ${(built.refusal ?? 'a safety check failed.').slice(0, 200)}` })
            return NextResponse.json({ reply: `🚫 ${built.refusal ?? 'A safety check failed — nothing was built.'}`, guardrails: built.guardrails, blocked: true, buildPath: 'native-nft-transfer' })
          }
          nativeTrace({ type: 'status', label: `nft transfer guard passed (valueUsd ${built.guardrails.valueUsd ?? 'n/a'}), awaiting signature` })
          return NextResponse.json({
            reply: `🖼️ ${built.summary}\n${built.note}`,
            txRequest: built.tx,
            guardrails: built.guardrails,
            buildPath: 'native-nft-transfer',
          })
        }
        const built = await buildNftListing(nftAsk, walletAddress)
        if ('problem' in built) {
          nativeTrace({ type: 'note', level: 'info', label: `nft listing not buildable: ${built.problem.slice(0, 160)}` })
          return NextResponse.json({ reply: `🖼️ ${built.problem}` })
        }
        // §E5: a listing priced by someone else (link / embed origin) far
        // under floor is a BLOCK, not a warning the visitor scrolls past.
        const hardened = hardenReportForOrigin(built.guardrails, contentOrigin)
        if (!built.blocked && !hardened.ok) {
          const why = hardened.checks.find((c) => c.level === 'block' && !c.ok)?.note ?? 'a safety check failed.'
          nativeTrace({ type: 'note', level: 'warn', label: `nft listing REFUSED on ${contentOrigin} origin: ${why.slice(0, 200)}` })
          return NextResponse.json({ reply: `🚫 ${why}`, guardrails: hardened, blocked: true, buildPath: 'native-nft-list', originFence: 'floor-sanity' })
        }
        if (built.blocked) {
          nativeTrace({ type: 'note', level: 'warn', label: `nft listing REFUSED: ${(built.refusal ?? 'a safety check failed.').slice(0, 200)}` })
          return NextResponse.json({ reply: `🚫 ${built.refusal ?? 'A safety check failed — nothing was built.'}`, guardrails: built.guardrails, blocked: true, buildPath: 'native-nft-list' })
        }
        const warns = built.guardrails.checks.filter((c) => !c.ok && c.level === 'warn').map((c) => `⚠️ ${c.note}`)
        nativeTrace({ type: 'status', label: `nft listing guard passed — Seaport order built (valueUsd ${built.guardrails.valueUsd ?? 'n/a'}), awaiting signature` })
        return NextResponse.json({
          reply: `🔏 ${built.summary}\n${built.note}${warns.length ? `\n${warns.join('\n')}` : ''}`,
          orderRequest: built.order,
          guardrails: built.guardrails,
          buildPath: 'native-nft-list',
        })
      } catch (e) {
        nativeTrace({ type: 'note', level: 'warn', label: `nft build failed: ${(e as Error).message.slice(0, 160)}` })
        return NextResponse.json(buildFailedTurn('NFT action', e, message, '🖼️ '))
      }
    }

    // ── Native transfer layer (deterministic). "send 1 USDC on arbitrum to
    //    0x…" — pinned locally-encoded calldata (or a native ETH send),
    //    live-balance checked, priced, full outflow policy gate. Runs AFTER
    //    the NFT layer (NFT-shaped sends belong there) and demands an
    //    explicit 0x/ENS recipient + chain word, so HL deposits and bridge
    //    asks never land here. The same parser backs 'native-transfer' job
    //    steps, so "swap … then send …" chains reuse this exact build.
    const transferAsk = parseTransferSegment(message, { fallbackChainId: selectedChainId })
    if (transferAsk && 'problem' in transferAsk) {
      nativeTrace({ type: 'status', label: 'native transfer layer claimed the turn — ask incomplete, answering honestly (no build)' })
      // A chain-less send offers the chains as chips (resumes round-trip the
      // parser) — a chip beats prose homework; other problems stay named.
      return NextResponse.json({
        reply: `💸 ${transferAsk.problem}`,
        ...(transferAsk.chips?.length ? { clarify: { question: 'Which chain?', options: transferAsk.chips } } : {}),
        buildPath: 'native-transfer',
      })
    }
    if (transferAsk) {
      if (!walletAddress) {
        nativeTrace({ type: 'note', level: 'info', label: 'transfer ask but no wallet connected — asking to connect before building' })
        // connectAsk: the runtime re-runs the sentence when the address lands
        // (lib/wallet-reconnect shouldRerunConnectAsk) — a stranger who typed
        // a send before connecting used to re-type it. First-party only in
        // effect: fenceConnectAsk strips it on link/embed origin (§E5).
        return NextResponse.json({
          reply: '💸 Connect your wallet first — a send builds against your live balance, and you sign it yourself.',
          connectWallet: true,
          connectAsk: message,
        })
      }
      nativeTrace({ type: 'select', service: 'Native transfer layer', endpoint: `send ${sendAmountPhrase(transferAsk)} → ${transferAsk.to} on ${transferAsk.chainName}`, priceUsd: 0, reason: 'native transfer layer — calldata encoded locally, re-decoded by an independent guard, balance and policy checked' })
      try {
        const built = await buildTransferArtifact(transferAsk, walletAddress)
        if ('problem' in built) {
          nativeTrace({ type: 'note', level: 'info', label: `transfer not buildable: ${built.problem.slice(0, 160)}` })
          return NextResponse.json({ reply: `💸 ${built.problem}`, buildPath: 'native-transfer' })
        }
        if (built.blocked) {
          nativeTrace({ type: 'note', level: 'warn', label: `transfer REFUSED: ${(built.refusal ?? 'a safety check failed.').slice(0, 200)}` })
          return NextResponse.json({ reply: `🚫 ${built.refusal ?? 'A safety check failed — nothing was built.'}`, guardrails: built.guardrails, blocked: true, buildPath: 'native-transfer' })
        }
        nativeTrace({ type: 'status', label: `transfer guard passed (valueUsd ${built.guardrails.valueUsd ?? 'n/a'}), awaiting signature` })
        return NextResponse.json({
          reply: `💸 ${built.summary}\n${built.note}`,
          txRequest: built.tx,
          guardrails: built.guardrails,
          buildPath: 'native-transfer',
        })
      } catch (e) {
        nativeTrace({ type: 'note', level: 'warn', label: `transfer build failed: ${(e as Error).message.slice(0, 160)}` })
        return NextResponse.json(buildFailedTurn('transfer', e, message, '💸 '))
      }
    }

    // ── The other core chain actions (lib/core-actions): wrap and unwrap,
    //    allowances, wallet reads. Like the send above they read no working
    //    set, so the same sentence answers the same way whatever is connected.
    const coreCtx: CoreTurnCtx = { message, walletAddress, sessionAddress, selectedChainId, contentOrigin, trace: nativeTrace }
    {
      const core = await runCoreActionLayers(coreCtx)
      if (core) return NextResponse.json(core)
    }

    // ── "what stocks can I buy on robinhood" ── a READ we hold the answer
    // to (lib/stock-list.ts). The planner used to answer with brokerage
    // prose ("I'm not a financial advisor… US stocks, ETFs") — the wrong
    // product on the flagship link's most natural follow-up — and once
    // (prod 2026-09-08) by calling a PAID x402 pricing endpoint. The list
    // is Robinhood Chain's curated 4663 tokens; the chips are the buys.
    if (parseStockListAsk(message)) {
      await ensureTokenList(ROBINHOOD_CHAIN_ID).catch(() => {})
      const stocks = robinhoodStocks()
      if (stocks.length === 0) {
        nativeTrace({ type: 'note', level: 'warn', label: 'stock list: the Robinhood Chain token list did not warm — saying so, no planner' })
        return NextResponse.json({
          reply: "📈 Robinhood Chain's stock list didn't load just now — ask again in a moment, or name a ticker (“Buy $10 of AAPL”) and I'll build it directly.",
          buildPath: 'native-stock-list',
        })
      }
      const bySym = new Map(stocks.map((st) => [st.symbol, st]))
      const featured = FEATURED_STOCKS.filter((sym) => bySym.has(sym))
      const rest = stocks.filter((st) => !featured.includes(st.symbol)).map((st) => st.symbol)
      nativeTrace({ type: 'status', label: `stock list claimed the turn: ${stocks.length} tokenized stocks on Robinhood Chain — chips for ${featured.join(', ') || 'the first few'}` })
      return NextResponse.json({
        reply:
          `📈 **${stocks.length} tokenized stocks trade on Robinhood Chain right now** — each one is an ERC-20 on chain 4663 that tracks the share, bought with USDG. Tap one below to buy $10 of it, or say “Buy $25 of <ticker>” for any of these:\n\n` +
          `${[...featured, ...rest].join(' · ')}\n\n` +
          `No USDG yet? The buy still works — I'll show the top-up (card, or USDC/ETH from ${fundingOriginWords()}) before anything is built.`,
        clarify: {
          question: 'Buy one now?',
          options: featured.slice(0, 6).map((sym) => ({ label: `Buy $10 of ${sym}`, resume: `Buy $10 of ${sym}` })),
        },
        buildPath: 'native-stock-list',
      })
    }

    const swapIntent = parseSwapIntent(message)
    // The gate opens for swap-shaped asks AND bare cross-chain moves —
    // "bridge 5 USDC from base to arbitrum" has no swap verb, but leaving it
    // to the planner is exactly the venue-freelancing #423 forbids.
    // A core-shaped sentence that reached this line was not built by a strict
    // grammar ("send 5 USDC on base to 0x… on arbitrum", "withdraw … on Base
    // mainnet to 0x…"). Two chain words must not hand it to the cross-chain
    // reader, which would take the recipient for the token to buy: it goes
    // on to the core-action net below, which asks which was meant.
    if ((swapIntent.isSwap || detectCrossChain(message).crossChain) && !isCoreActionAsk(message, { selectedChainId })) {
      // The native venue layer (Uniswap/CoW) builds on the registry chains
      // (Base default; Ethereum/Arbitrum/Robinhood via the chain picker or a
      // chain named in the message). A TRUE cross-chain ask ("from base to
      // arbitrum", "bridge to solana") or a single chain we DON'T support
      // natively belongs to a cross-chain agent (NEAR Intents): with one in
      // the working set the deposit is built natively below; without one,
      // answer honestly — never a silently-wrong build.
      const xc = detectCrossChain(message)
      const ccAgent = crossChainAgentOf(activeServers)
      // Which single chain does this ask target? A chain NAMED in the message
      // wins (explicit text beats UI state); else the chain picker's
      // selection; else Base.
      const namedNative = !xc.crossChain && xc.chains.length === 1 ? chainByKey(xc.chains[0]) : null
      const pickerChain = chainById(selectedChainId)
      const targetChain = namedNative ?? pickerChain ?? chainById(DEFAULT_CHAIN_ID)!
      // Cross-chain = two chains / bridge phrasing, or one named chain that
      // isn't in the native registry (solana, polygon, …).
      const foreignChain = !xc.crossChain && xc.chains.length === 1 && !namedNative
      const crossChain = xc.crossChain || foreignChain
      if (crossChain && !ccAgent.agent) {
        const named = xc.chains.map((c) => `**${c[0].toUpperCase()}${c.slice(1)}**`).join(' → ')
        const nativeNames = APP_CHAINS.map((c) => c.name).join(' / ')
        nativeTrace({ type: 'note', level: 'warn', label: `native swap layer declined: cross-chain ask (${xc.chains.join(' → ')}) but no cross-chain agent in the set — pointing at NEAR Intents, no build` })
        return NextResponse.json({
          reply: `🔗 That swap involves ${named}, and Pantessa's built-in swap tools cover ${nativeNames}. Cross-chain runs on **NEAR Intents (Free)** — any asset to any asset across ~35 chains with ONE transfer you sign (unfillable swaps auto-refund). **[Add NEAR Intents with this ask ready](/chat?mcps=near-intents-mcp-yeetful&prompt=${encodeURIComponent(message)})** (it prefills — you press send), or pick one of the supported chains and I'll build it there.`,
          door: { mcps: 'near-intents-mcp-yeetful' },
        })
      }
      if (crossChain && ccAgent.agent && !ccAgent.usable) {
        // A cross-chain agent IS selected but can't be called (an add-MCP
        // shell with no endpoint/tools — its discovery failed). Routing the
        // swap at it makes the planner invent venues; say what's wrong
        // instead (live 2026-07-09: hallucinated 1inch/Across/Stargate chips).
        nativeTrace({ type: 'note', level: 'warn', label: `native cross-chain layer: ${ccAgent.agent.name} has no callable endpoint (shell row) — refusing honestly` })
        return NextResponse.json({
          reply: `🔗 Your **${ccAgent.agent.name}** agent isn't fully connected — no callable tools are registered for it, so I can't route this cross-chain swap through it. Remove it from your set and pick **NEAR Intents (Free)** from the Free tab (or re-add your MCP so its tools register), then ask again.`,
        })
      }
      if (!crossChain) {
        // ── Stock-chain inference ── "buy $20 shares of AAPL" names no chain,
        // so the picker/default would aim it at Base, where AAPL resolves to
        // nothing — a dead-end "unknown token" wall (or worse, a fall-through
        // to the planner's quote-then-confirm detour; live 2026-07-22). When
        // the buy token doesn't exist on the target chain but IS on Robinhood
        // Chain's curated stock list (or is an obvious near-miss of one —
        // pairing asks before building), build there instead: the signable
        // path in one turn. A chain named in the MESSAGE still wins, and the
        // spend side must make sense on 4663 too (unset → USDG fills in).
        let buildChain = targetChain
        if (
          !namedNative &&
          targetChain.id !== ROBINHOOD_CHAIN_ID &&
          swapIntent.mode !== 'limit' &&
          !swapIntent.problem &&
          swapIntent.buyToken &&
          swapIntent.buyToken.toUpperCase() !== 'ETH' &&
          // The spend side must make sense on 4663 — as one of ITS tokens,
          // or as money the funding plan can bridge in from Base/Ethereum/
          // Arbitrum ("convert 25 USDC to AAPL": USDC is not a 4663 token,
          // it is the origin the plan spends from).
          (!swapIntent.sellToken ||
            !!resolveToken(swapIntent.sellToken, ROBINHOOD_CHAIN_ID) ||
            fundingSourceSymbols().includes(swapIntent.sellToken.toUpperCase()))
        ) {
          // Warm BOTH lists first — a dynamic-only token on the target chain
          // (unwarmed → resolves null) must not read as "not a token here".
          await Promise.all([ensureTokenList(targetChain.id).catch(() => {}), ensureTokenList(ROBINHOOD_CHAIN_ID).catch(() => {})])
          // CURATED beats dynamic on ticker collisions: 4663's STOCK list is
          // pinned; the target chain's Uniswap list is PERMISSIONLESS, and a
          // token squatting a real ticker there must never hijack a stock ask
          // (live 2026-07-30: an "AAPL" appeared on Base's list and "Buy $10
          // of AAPL" stopped routing to Robinhood Chain — dead CoW quote
          // today, a FAKE fill the day the squat has liquidity). EXACT stock
          // tickers only — 4663's infra tokens (WETH/ETH/USDG) must never
          // pull generic buys to the stock chain, and a user who wants the
          // same-named target-chain token names the chain (namedNative wins).
          const exactStock = isExactRobinhoodStock(swapIntent.buyToken)
          // A coin the home table KNOWS is never a stock near-miss: "buy $5
          // of MANA" isn't on Base's list, and the pairing ladder read it as
          // a misspelled ticker ("I don't see MANA on Robinhood Chain's
          // stock list") before the home-chain inference below could send
          // it to Ethereum (2026-10-06). An EXACT stock ticker still wins.
          const knownCoin = spotHomeChainId(swapIntent.buyToken) !== null
          const pairing = !exactStock && !knownCoin && !resolveToken(swapIntent.buyToken, targetChain.id) ? pairStockToken(swapIntent.buyToken, ROBINHOOD_CHAIN_ID) : null
          // 'ok' with a null resolve = the list never warmed (pairing fails
          // open) — that must NOT retarget arbitrary unknown tokens to 4663.
          const isStock = exactStock || (pairing !== null && (!!resolveToken(swapIntent.buyToken, ROBINHOOD_CHAIN_ID) || pairing.kind === 'paired' || pairing.kind === 'suggest'))
          // USDG is Robinhood Chain's OWN dollar and exists on no other
          // registry chain, so "convert 1 USDC to USDG" with the picker on
          // Base would aim at a chain where the target doesn't exist and
          // dead-end in "I don't know the token USDG on Base". The infra
          // exclusion above is what keeps generic buys off 4663; the
          // chain's primary stable is the one infra token that can only
          // MEAN 4663, so it retargets like a stock ticker does.
          const rhStableSym = primaryStable(ROBINHOOD_CHAIN_ID)?.symbol.toUpperCase()
          const wantsRhStable =
            !!rhStableSym &&
            swapIntent.buyToken.toUpperCase() === rhStableSym &&
            !resolveToken(swapIntent.buyToken, targetChain.id)
          if (isStock || wantsRhStable) {
            buildChain = chainById(ROBINHOOD_CHAIN_ID)!
            nativeTrace({
              type: 'status',
              label: wantsRhStable
                ? `chain inference: “${swapIntent.buyToken.toUpperCase()}” is Robinhood Chain's own dollar and isn't a ${targetChain.name} token — building there`
                : `stock-chain inference: “${swapIntent.buyToken.toUpperCase()}” isn't a ${targetChain.name} token but matches Robinhood Chain's stock list — building there`,
            })
          }
        }
        // The SELL-side mirror, for bare sells that name no buy side: "sell
        // all my AAPL" / "sell 5 AAPL" with the picker on Base would build on
        // a chain where AAPL is at best a permissionless squat (Base's list
        // has carried one since 2026-07-30 — live 2026-09-07 it turned this
        // ask into "you don't hold any AAPL on Base"). Same rule as the buy
        // side: an EXACT stock ticker is curated 4663 truth and beats the
        // dynamic list; build there (the bare-sell default then buys USDG).
        // A chain named in the message still wins, as above.
        if (
          !namedNative &&
          buildChain.id === targetChain.id &&
          targetChain.id !== ROBINHOOD_CHAIN_ID &&
          swapIntent.mode !== 'limit' &&
          !swapIntent.problem &&
          swapIntent.sellToken &&
          !swapIntent.buyToken
        ) {
          await Promise.all([ensureTokenList(targetChain.id).catch(() => {}), ensureTokenList(ROBINHOOD_CHAIN_ID).catch(() => {})])
          if (isExactRobinhoodStock(swapIntent.sellToken)) {
            buildChain = chainById(ROBINHOOD_CHAIN_ID)!
            nativeTrace({ type: 'status', label: `stock-chain inference: selling “${swapIntent.sellToken.toUpperCase()}”, an exact Robinhood Chain stock ticker — building there, not on ${targetChain.name}` })
          }
        }
        // ── Home-chain inference ── "Buy $50 of UNI" (the /t/UNI chip) and
        // "let's buy $2 worth of uni" name no chain and the picker says ALL
        // CHAINS, so the build used to land on the registry default: Base's
        // 1% pool on a bridged copy of UNI, twice, with $619 of USDC sitting
        // on Ethereum where UNI's market is (2026-10-06, prod). With nothing
        // named, nothing picked and no stock in play, the token's own chain
        // builds it (lib/token-home EVM_SPOT_CHAINS — the venue map's table;
        // an unlisted coin is measured, lib/spot-chain-infer), and a SELL
        // goes where the wallet holds the token. A chain in the message or
        // the picker still wins (this never runs then), and the spend
        // retarget below still follows the money afterwards: nothing was
        // pinned. The flagship pins (ETH/WETH/USDC) never move.
        let inferredSpot: { note: string; line: string } | null = null
        if (!namedNative && !pickerChain && buildChain.id === targetChain.id && swapIntent.mode !== 'limit' && !swapIntent.problem) {
          const want = spotInferenceToken(swapIntent)
          if (want) {
            const verdict = await inferSpotChainLive({ symbol: want.symbol, side: want.side, targetChainId: targetChain.id, wallet: walletAddress })
            const home = verdict.chainId !== targetChain.id ? chainById(verdict.chainId) : null
            if (home) {
              buildChain = home
              inferredSpot = { note: `${verdict.reason}: ${verdict.note}`, line: spotChainLine(verdict, want.symbol) }
              nativeTrace({ type: 'status', label: `home-chain inference: ${verdict.note} — building on ${home.name}, not ${targetChain.name} (nothing named, nothing picked)` })
            } else {
              nativeTrace({ type: 'note', level: 'info', label: `home-chain inference: ${verdict.note}` })
            }
          }
        }
        const uniActive = activeServers.some((s) => s.slug === 'uniswap' || /uniswap/i.test(s.name))
        const cowActive = activeServers.some((s) => s.slug === 'cow-swap' || /cow[\s·-]?swap/i.test(s.name))
        // The venue must exist on the target chain (CoW has no order book on
        // Robinhood Chain or Optimism), and a market buy of native ETH goes
        // to Uniswap v3's unwrap: a CoW order would hand over WETH. That one
        // is the stranger's "Buy $50 of ETH" chip on /t/ETH, whose composed
        // set carries no swap app.
        const { venue, reason: venueReason } = pickSwapVenue({ message, intent: swapIntent, chainId: buildChain.id, uniActive, cowActive })
        if (venueReason === 'native-eth-buy') {
          nativeTrace({ type: 'note', level: 'info', label: `venue: a market buy of native ETH builds on Uniswap v3 (the router unwraps to ETH), not CoW (which would deliver WETH)` })
        }
        const pair = swapIntent.sellToken && swapIntent.buyToken
          ? `${swapIntent.mode === 'limit' ? 'limit ' : ''}${swapIntent.sellAmountHuman ?? '?'} ${swapIntent.sellToken.toUpperCase()} → ${swapIntent.buyToken.toUpperCase()}`
          : 'swap ask (pair not fully parsed yet)'
        const chainVia = buildChain.id !== targetChain.id ? (inferredSpot ? `home chain, inferred (${inferredSpot.note})` : 'stock list, inferred') : namedNative ? 'named in the message' : pickerChain ? 'from the chain picker' : 'default'
        nativeTrace({ type: 'status', label: `native swap layer claimed the turn: ${pair} on ${venue === 'uniswap' ? 'Uniswap' : 'CoW'} (${buildChain.name}, ${chainVia}) — planner bypassed` })
        // A spend the wallet can't cover may follow the money ONLY when the
        // ask pinned no chain: nothing named, nothing picked, nothing inferred.
        // An inferred home chain pinned nothing either: the money may still
        // be somewhere else, and the retarget says so in its own line.
        const allowRetarget = !namedNative && !pickerChain && (buildChain.id === targetChain.id || !!inferredSpot) && swapIntent.mode !== 'limit'
        // THE POLICY POOL (squad 2026-11-02): "… through the policy pool" names
        // the one hooked v4 pool the desk attests swaps into. The intent id
        // and origin come from the desk intent bound to this link when there
        // is one (`dune:<queryId>` provenance), else a fresh per-turn id.
        const policyPool = namesPolicyPool(message) ? await policyPoolRouteForTurn(message, turnLinkSlug) : null
        let policyPoolChainLine: string | undefined
        if (policyPool) {
          nativeTrace({ type: 'status', label: `policy pool named in the ask — routing to the attested build (intent ${policyPool.intentId}, origin ${policyPool.origin}); the venue cascade is bypassed` })
          // The pool lives on ONE chain. When that chain is first-class here
          // (the gated Base Sepolia, lib/chains gatedChainIdFor) and the turn
          // was aimed elsewhere (the picker on Base), the turn builds on the
          // pool's chain and says so in one line — the wallet switches at the
          // signature. policyPoolPreflight still refuses an unknown chain.
          const moved = policyPoolChainSwitch(buildChain.id)
          if (moved) {
            nativeTrace({ type: 'status', label: `policy pool: the pool lives on ${moved.chain.name} — this turn builds there, not on ${buildChain.name} (${namedNative ? 'named' : pickerChain ? 'picked' : 'default'})` })
            buildChain = moved.chain
            policyPoolChainLine = moved.line
          }
        }
        const swapOpts = withPolicyPoolRoute(policyPool, { allowRetarget, chainNote: policyPoolChainLine ?? inferredSpot?.line })
        return await prepareSwapTurn(swapIntent, walletAddress, venue, workingContext, nativeTrace, buildChain.id, swapFeeBps, contentOrigin, swapOpts)
      }
      // crossChain + a usable cross-chain agent → build it NATIVELY (deterministic
      // build_swap + guardrails + Sign button), never via the planner/house
      // model. A parse miss (a question, not an imperative build) falls through
      // to routing so the quote tool can still answer.
      if (ccAgent.agent && ccAgent.usable) {
        const cc = parseCrossChainSwap(message)
        if (cc && 'problem' in cc) {
          // The slot the sentence left out is usually one the WALLET answers:
          // which chain holds the token, or how much of it is there. Scan and
          // offer it as chips; a failed or empty scan keeps the plain words.
          if (cc.missing && walletAddress) {
            const scan = await scanFundingSources(walletAddress).catch(() => null)
            const chips = scan ? missingSlotChips(cc.missing, scan.sources) : []
            if (chips.length) {
              nativeTrace({ type: 'status', label: `native cross-chain layer: ask left out its ${cc.missing.what} — answered from the wallet scan with ${chips.length} chip${chips.length === 1 ? '' : 's'}` })
              const m = cc.missing
              return NextResponse.json({
                reply: m.what === 'origin'
                  ? `🔗 Moving ${m.amount} ${m.token} to ${m.destWord} — here's where your wallet can send it from. Pick one and I'll build it.`
                  : `🔗 Moving your ${m.token} from ${m.originWord} to ${m.destWord} — how much? Here's what the wallet can move.`,
                clarify: { question: m.what === 'origin' ? 'From which chain?' : `How much ${m.token}?`, options: chips },
                buildPath: 'native-cross-chain',
              })
            }
            if (scan && cc.missing.what === 'origin') {
              const held = scan.sources.filter((x) => x.token === cc.missing!.token).map((x) => `${x.balance.toFixed(2)} on ${x.chainWord}`)
              nativeTrace({ type: 'status', label: 'native cross-chain layer: ask left out its origin and no chain holds enough — saying what the wallet holds' })
              return NextResponse.json({ reply: `🔗 No chain in this wallet holds ${cc.missing.amount} ${cc.missing.token} to move${held.length ? ` — I see ${held.join(', ')}` : ''}. Say a smaller amount, or name the chain it should leave from.`, buildPath: 'native-cross-chain' })
            }
          }
          nativeTrace({ type: 'status', label: `native cross-chain layer: ask under-specified — ${cc.problem.slice(0, 160)}` })
          return NextResponse.json({ reply: `🔗 ${cc.problem}` })
        }
        if (cc) {
          nativeTrace({ type: 'status', label: `native cross-chain layer claimed the turn: swap ${cc.amount} ${cc.originToken.toUpperCase()} (${cc.originChain}) → ${cc.destinationToken.toUpperCase()} (${cc.destinationChain}) — planner bypassed` })
          return await buildCrossChainSwapTurn(ccAgent.agent, cc, walletAddress, workingContext, message, nativeTrace, contentOrigin)
        }
        // The breadcrumb that keeps a parse miss from reading as MCP flake:
        // cross-chain-shaped but not an imperative build → the planner routes
        // it (quote questions belong there).
        nativeTrace({ type: 'note', level: 'info', label: 'native cross-chain layer passed: cross-chain-shaped ask but no imperative swap parse — normal routing (quote questions route via the planner)' })
      }
      // Otherwise (a quote question, etc.) fall through to routing below.
    }

    // ── The intent net — the last gate before the planner. A money ask no
    //    grammar read used to land on the house model, which has no builders:
    //    it disclaims and sends the user to the venue's own site (live
    //    2026-09-21, a $4,300 wallet: "buy $20 worth of HYPE and long for 2x"
    //    → "use Hyperliquid's UI directly"). The net reads the ask loosely and
    //    answers with the canonical sentence(s) a connected dapp builds — each
    //    verified against the real ladder, so a chip is never a second dead
    //    end. The tap re-enters the ladder, where that layer's own funding
    //    plan (bridge legs, gas legs, the card door) does the rest. Reads and
    //    questions return null and stay the planner's.
    // ── The starter door — "help", "hi", "what can you do", a bare "eth" or
    //    "aapl". Not an ask and not a real question: three chips the ladder
    //    builds and the two public surfaces, with no model in the loop
    //    (lib/starter-door; pre-gtm 2026-10-06). Real questions fall through.
    {
      const starter = starterDoor(message)
      if (starter) {
        nativeTrace({ type: 'status', label: `starter door (${starter.kind}): answered without the model` })
        return NextResponse.json({ reply: starter.reply, clarify: starter.clarify, buildPath: starter.buildPath })
      }
    }
    if (moneyShaped(message)) {
      const rescue = rescueIntent(message, buildsNatively)
      if (rescue) {
        const one = rescue.chips.length === 1
        // ONE verified reading needs no chip (2026-10-20, Nate on /chat:
        // "SHORT UNI with $25 worth" answered "🧭 I read that as **Short $25
        // of UNI on Hyperliquid**. Tap it and I'll build it" — and nothing to
        // tap: lib/clarify dropped a one-option clarify as "not a question",
        // so the sentence pointed at a button that never rendered). The
        // reading IS the ask in the grammar's own spelling and the signature
        // stays the gate, so the turn re-enters the ladder with it right
        // here — the venue's own funding plan, doors and refusals answer as
        // if the user had typed it — and the reply opens with what was read.
        // The scope marks the re-entry (server-side only): the inner pass
        // never re-enters and never re-meters. Should the reading somehow
        // miss the ladder again, the inner pass offers it as the one chip
        // it always was — which renders now. Two or more readings are a
        // real question and stay chips.
        // A reading that leaves out a part of the ask (a stop or target named
        // by price) is said and offered, never built unasked: the trader
        // would hold a position they believe is protected.
        if (rescue.dropped) {
          const chip = rescue.chips[0]
          nativeTrace({ type: 'status', label: `intent net: the one reading leaves out ${rescue.dropped.what}; offered with that said, nothing built` })
          return NextResponse.json({
            reply: `🧭 I can open the position, but not with ${rescue.dropped.what} in the same step. Open it first. Once it has filled, say "${rescue.dropped.then}" and I'll build that as its own order.`,
            clarify: { question: 'Open it without that?', options: [{ label: chip.label, resume: chip.resume }] },
            buildPath: 'native-intent-net',
          })
        }
        if (one && !turnScope()?.rescue) {
          const chip = rescue.chips[0]
          nativeTrace({ type: 'status', label: `intent net: one reading (${rescue.read}) — building “${chip.resume}” in this turn, nothing to tap` })
          noteRescue({ from: message, as: chip.resume, venue: chip.venue })
          const inner = await handleChatTurn(new NextRequest(req.nextUrl, { method: 'POST', headers: req.headers, body: JSON.stringify({ ...body, message: chip.resume }) }))
          return await prefixRescuedReply(inner, chip.label, { from: message, as: chip.resume, venue: chip.venue })
        }
        nativeTrace({ type: 'status', label: `intent net claimed the turn: no grammar read the ask (${rescue.read}) — offering ${rescue.chips.length} buildable reading${rescue.chips.length === 1 ? '' : 's'}: ${rescue.chips.map((c) => `“${c.resume}”`).join(' · ').slice(0, 300)}` })
        // Every reading is an auto trade rule (the open waits for a price):
        // the words did not say which way the price must move. Tapping one
        // arms nothing; the next turn shows the rule to review and sign.
        if (rescue.chips.every((c) => c.selfVerified)) {
          return NextResponse.json({
            reply: `🧭 That reads as an auto trade: it waits for the price, then opens once. Which way must the price move? Nothing is armed until you review and sign it.`,
            clarify: { question: 'Which way?', options: rescue.chips.map((c) => ({ label: c.label, resume: c.resume })) },
            buildPath: 'native-intent-net',
          })
        }
        return NextResponse.json({
          reply: one
            ? `🧭 I read that as **${rescue.chips[0].label}**. Tap it and I'll build it — if the wallet is short on that chain, I'll plan the move from what you hold.`
            : `🧭 I can build that. Which did you mean? Tap one — if the wallet is short on that chain, I'll plan the move from what you hold.`,
          clarify: { question: one ? 'Build this?' : 'Which one?', options: rescue.chips.map((c) => ({ label: c.label, resume: c.resume })) },
          buildPath: 'native-intent-net',
        })
      }
    }

    // ── The core-action net: a sentence that is plainly a send, a wrap or an
    //    allowance, that no grammar above built, is answered natively here.
    //    The planner below only knows the connected MCP servers and would say
    //    the action "isn't connected" (prod 2026-12-01).
    {
      const miss = await runCoreNearMiss(coreCtx)
      if (miss) return NextResponse.json(miss)
    }

    // ── Own-wallet reads with no wallet ── "what's in my wallet?" has nothing
    //    to read until an address lands: the planner skipped the wallet call
    //    ($USER_ADDRESS unset) and the house model promised a fetch that never
    //    came. Answer with the sign-in door; the ask re-runs on connect.
    if (!walletAddress && asksAboutOwnWallet(message)) {
      nativeTrace({ type: 'note', level: 'info', label: 'own-wallet read with no wallet connected — offering sign-in, ask held' })
      return NextResponse.json({
        reply: OWN_WALLET_SIGN_IN_REPLY,
        connectWallet: true,
        connectAsk: message,
        connectLabel: 'Sign in to see your wallet',
      })
    }

    // Need an inference provider to phrase an answer. With none selected, fall
    // back to the HOUSE model (direct Anthropic, same key as the planner) so
    // free-MCP turns work end-to-end with zero USDC — instead of refusing.
    let synthesizer = inference
    if (!synthesizer) {
      const picked = activeServers.find((s) => s.kind === 'inference')
      if (!picked && process.env.ANTHROPIC_API_KEY) {
        synthesizer = HOUSE_INFERENCE
      } else {
        const hint = picked
          ? `“${picked.name}” isn't wired for live x402 yet. Try **Pantessa · Claude**, **ChatGPT**, **DeepSeek**, or **Google Gemini** — they're live.`
          : 'Add an **Inference** agent (e.g. **Pantessa · Claude** or **ChatGPT**) so I can answer.'
        return NextResponse.json({ reply: `⚡ ${hint}` })
      }
    }

    // Auto-callable endpoints for selected services that aren't hand-wired.
    // Planning costs one extra inference call, paid by the house wallet — so
    // smart calls need the burner even in wallet mode. Every reason a service
    // can't be auto-called lands in `notes` so the reply can say WHY.
    const notes: string[] = []
    if (isHouseInference(synthesizer)) {
      notes.push('No inference agent selected — the answer was written by Pantessa’s house model (free). Add **Pantessa · Claude** or **ChatGPT** for a paid, receipted engine.')
    }
    let smart: PlannableEndpoint[] = []
    if (listedOnly.length > 0) {
      if (!hasAgentWallet()) {
        notes.push(
          'Auto-calling is offline: no house wallet on the server (PRIVATE_KEY unset). The planner that wires directory services into a chat turn is house-paid, so these services can only be listed.',
        )
      } else if (process.env.USE_DB !== 'true' || !process.env.DATABASE_URL) {
        notes.push('Auto-calling is offline: the endpoint directory DB is disabled (USE_DB / DATABASE_URL).')
      } else {
        smart = await loadSmartEndpoints(listedOnly)
        const plannable = new Set(smart.map((e) => e.serverSlug))
        const unplannable = listedOnly.filter((s) => !plannable.has(s.slug))
        if (unplannable.length > 0) {
          notes.push(
            `No machine-readable parameter schemas published for: ${unplannable.map((s) => s.name).join(', ')} — calls can't be constructed safely, so they stay listed-only.`,
          )
        }
      }
    }

    // ── Answer gate (billing, pricing v2): one house-synthesized turn = one
    // house answer, admitted here — the single choke point both burner and
    // wallet phase-1 pass through (phase-2 executes an already-admitted
    // turn). Lanes in order: the free daily taste → the Plus allowance → the
    // bank of earned/bought answers; a BYOK key skips all three. Paid
    // inference engines are x402-receipted from the user's wallet, never
    // answers. admitHouseTurn fails OPEN — a billing hiccup never blocks chat.
    if (isHouseInference(synthesizer)) {
      const gate = await gateHouseAnswer()
      if (gate.refusal) return gate.refusal
      if (!embedBill && (gate.lane === 'plan' || gate.lane === 'bank') && gate.remaining <= 25) {
        notes.push(`${gate.remaining.toLocaleString()} answers left beyond your daily free ones — every trade you sign earns more, or see pantessa.com/pricing.`)
      }
    }

    // ── Phase 1 (wallet): plan + return signing requests ─────────────────────
    if (walletAddress) {
      // A fully-FREE turn (house synthesizer + only price-0 endpoints) has
      // nothing for the wallet to sign — skip the two-phase confirm entirely
      // and answer in one pass ($0.00 sheets are noise + wallets flag them).
      const fullyFree =
        isHouseInference(synthesizer) &&
        dataServers.length === 0 &&
        mcpDataServers.length === 0 &&
        smart.every((e) => e.priceUsd === '0')
      if (fullyFree) {
        return await runWithBurner(message, synthesizer, dataServers, mcpDataServers, listedOnly, smart, notes, history, clientTurnId, workingContext, walletAddress)
      }
      return await planWalletPayments(message, synthesizer, dataServers, mcpDataServers, listedOnly, walletAddress, smart, notes, history, workingContext)
    }

    // ── Burner mode: the server's agent wallet pays everything in one shot ────
    // House synthesis needs no burner: free data calls + a direct-Anthropic
    // answer spend zero USDC, so the turn runs even with PRIVATE_KEY unset.
    if (hasAgentWallet() || isHouseInference(synthesizer)) {
      return await runWithBurner(message, synthesizer, dataServers, mcpDataServers, listedOnly, smart, notes, history, clientTurnId, workingContext, walletAddress)
    }

    // ── Demo mode: nothing can pay ───────────────────────────────────────────
    return NextResponse.json({ reply: demoReply(message, activeServers) })
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Chat request failed'
    console.error('Chat error:', error)
    // A stranger never reads plumbing, and never ends on a line with no next
    // step (pre-gtm 2026-10-06): the house model's outage and any thrown
    // plumbing become ONE honest reply with the chips that don't need the
    // model (the native builders answer them). `error` stays on the body for
    // telemetry (outcome 'error'); the status is 200 so the thread shows it
    // as a turn, not a transport failure.
    if (msg === HOUSE_UNAVAILABLE_REPLY || leaksBuildPlumbing(msg)) {
      return NextResponse.json({ reply: HOUSE_UNAVAILABLE_REPLY, error: msg, clarify: { question: 'Try one of these', options: HOUSE_DOWN_CHIPS } })
    }
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}

// ── Vote intent ───────────────────────────────────────────────────────────────

/**
 * Resolve a vote intent into a signable Snapshot vote. Reads (proposal lookup)
 * are free; only the typed-data construction (prepare_vote) is paid, by the
 * house wallet — the user just signs the result. Returns a friendly clarifying
 * reply when the proposal or choice can't be pinned down.
 *
 * Invariant #11: the proposal pins against the STRUCTURED working context
 * first (pending vote → the numbered list the user was shown), exactly like
 * the free governance path — the stateless resolve is the fallback. And every
 * offer this path makes (candidate list, vote awaiting signature) WRITES the
 * context so the next turn's "vote on 2" / bare "For" resolves against it.
 */
async function prepareVoteTurn(
  message: string,
  intent: VoteIntent,
  snapshotSvc: McpServer,
  walletAddress: string | undefined,
  ctx?: WorkingContext,
) {
  if (!walletAddress) {
    return NextResponse.json({
      reply:
        '🗳️ Connect your wallet to vote — Snapshot voting power is tied to your address, so you sign the vote yourself.',
      // The client renders a Connect-wallet button and re-runs this ask
      // once a wallet lands (chat page: RainbowKit; embed: the host bridge).
      connectWallet: true,
    })
  }

  // Pin the proposal from the working context (pure, no fetch). "option N"
  // after a numbered LIST is a proposal pick, so its choice reading is spent.
  const ref = resolveVoteReference(message, intent, ctx)
  const choiceText = ref?.pickedByNumber ? undefined : intent.choiceText
  const space = ref?.space ?? intent.spaceHint
  const scope: WorkingContext['scope'] = space
    ? { server: 'snapshot', label: space, params: { space } }
    : ctx?.scope
  const carryOffers = ctx?.offers?.kind === 'proposal' ? ctx.offers : undefined
  const pendingVoteCtx = (proposalId: string, title?: string, knownSpace?: string): WorkingContext => {
    const sp = space ?? knownSpace
    return {
      v: 1,
      age: 0,
      ...(sp ? { scope: { server: 'snapshot', label: sp, params: { space: sp } } } : scope ? { scope } : {}),
      ...(carryOffers ? { offers: carryOffers } : {}),
      pending: {
        kind: 'vote',
        summary: `vote on “${title ?? `${proposalId.slice(0, 10)}…`}” — awaiting the user's signature/choice`,
        data: { proposalId, ...(title ? { title } : {}), ...(sp ? { space: sp } : {}) },
      },
    }
  }

  if (!choiceText) {
    return NextResponse.json({
      reply: ref
        ? `🗳️ Which way on **${ref.title ?? 'that proposal'}**? Say e.g. “vote For”, “vote against”, or “vote option 2”.`
        : '🗳️ Which way? Say e.g. “vote For”, “vote against”, or “vote option 2”.',
      // The bare "For" answering this resolves against the pinned pending vote.
      ...(ref ? { workingContext: pendingVoteCtx(ref.proposalId, ref.title) } : {}),
    })
  }
  if (!hasAgentWallet()) {
    return NextResponse.json({
      reply:
        '🗳️ Voting needs the house wallet to prepare the signed message (x402), which isn’t configured here.',
    })
  }

  let resolved: Awaited<ReturnType<typeof resolveProposal>>
  try {
    resolved = await resolveProposal({ proposalId: ref?.proposalId ?? intent.proposalId, spaceHint: intent.spaceHint })
  } catch (e) {
    return NextResponse.json({
      reply: `🗳️ Couldn’t reach Snapshot to find the proposal: ${e instanceof Error ? e.message : 'error'}.`,
    })
  }
  if (!('id' in resolved)) {
    const list = resolved.candidates
    if (list.length === 0) {
      return NextResponse.json({
        reply: intent.spaceHint
          ? `🗳️ No active proposals in ${intent.spaceHint} right now.`
          : '🗳️ No active proposals found. Name a DAO (e.g. aave.eth) or paste a proposal id.',
      })
    }
    // Offer the candidates as clickable chips (full ids retained in meta) so the
    // user picks one instead of pasting a 64-hex id they can only see truncated.
    // NUMBERED, and the SAME numbering is written to the working context — the
    // next turn's "vote on 2" resolves against what the user saw (invariant #11).
    const items = list.slice(0, 6).map((p) => ({ id: p.id, title: p.title, space: p.space.id }))
    const lines = items.map((p, i) => `${i + 1}. **${p.title}** — ${p.space}`).join('\n')
    return NextResponse.json({
      reply: `🗳️ Which proposal? Pick one to vote ${choiceText} on — say “vote on 1” — or name the DAO/space:\n${lines}`,
      voteCandidates: { choiceText, items },
      workingContext: {
        v: 1,
        age: 0,
        ...(scope ? { scope } : {}),
        offers: {
          kind: 'proposal',
          items: list.slice(0, 6).map((p, i) => ({
            n: i + 1,
            id: p.id,
            title: p.title,
            ...(p.space?.id ? { data: { spaceId: p.space.id, spaceName: p.space.name || p.space.id } } : {}),
          })),
        },
      } satisfies WorkingContext,
    })
  }

  const host = hostOf(snapshotSvc.endpoint!)
  const receipts: Receipt[] = []
  try {
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'prepare_vote',
        arguments: { proposal: resolved.id, from: walletAddress, choiceText },
      },
    })
    const res = await getPaidFetch(boundsFor(snapshotSvc))(snapshotSvc.endpoint!, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body,
    })
    if (!res.ok) throw new Error(await failureReason(res))
    const data = parseMcpDataResult(res.headers.get('content-type') ?? '', await res.text())
    const txHash = decodeSettlement(res)?.transaction
    receipts.push({ name: snapshotSvc.name, endpoint: host, priceUsd: snapshotSvc.priceUsd ?? '0.01', txHash, ok: true })
    const vote = voteRequestFromToolResult(data)
    if (!vote) {
      const note = typeof data === 'string' ? data : JSON.stringify(data)
      return NextResponse.json({ reply: `🗳️ ${friendlyVoteError(note)}`, receipts, payer: 'the house wallet' })
    }
    return NextResponse.json({
      reply: `🗳️ ${vote.summary}`,
      receipts,
      payer: 'the house wallet',
      voteRequest: vote,
      // The vote awaits the user's signature — the same pending-vote write as
      // the free governance path, so "For"/"option 2" next turn resolves to it.
      workingContext: pendingVoteCtx(vote.proposal.id, vote.proposal.title, vote.proposal.space),
    })
  } catch (err) {
    return NextResponse.json({ reply: `🗳️ ${friendlyVoteError(err)}`, receipts })
  }
}

// ── Cross-chain swap (native, via the NEAR Intents agent) ───────────────────

/** Call ONE tool on an MCP agent deterministically (tools/call over the free
 *  MCP transport — no planner, no payment). Throws on transport/tool errors. */
async function callAgentTool(endpoint: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
  // A free agent tool never 402s — declare it free so the day one does, the
  // house refuses to pay rather than signing whatever it asks.
  const res = await getPaidFetch({ advertisedUsd: 0, label: 'This free MCP' })(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
  })
  if (!res.ok) throw new Error(await failureReason(res))
  return parseMcpDataResult(res.headers.get('content-type') ?? '', await res.text())
}

/**
 * Build a cross-chain swap into a SIGNABLE deposit transfer — the native,
 * deterministic path (never the planner/house model, which once fabricated a
 * deposit address). Calls the NEAR Intents agent's `build_swap`, GUARDRAILS
 * the returned transfer (must move exactly the quoted amount to the API's
 * one-time deposit address on the origin chain), and returns it as a Sign
 * button. The address the user sees and the tx they sign both come only from
 * the verified tool result.
 */
/**
 * The cross-chain "path to success" reply — a scannable receipt instead of a
 * wall of addresses (Nate, 2026-07-22): what you send, what arrives, the
 * numbered path, and any warning as its own block. The receive amount and
 * ETA only exist inside the MCP's summary sentence, so they're extracted
 * fail-soft — a parse miss just drops that line, never the reply.
 */
function composeCrossChainReply(
  params: CrossChainSwapParams,
  guard: { depositAddress?: string; addressExpires?: string | null; warnings: string[]; feeBps?: number; refundFee?: string },
  summary: string,
  walletAddress: string,
): string {
  const short = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a)
  const cap = (c: string) => prettyChainWord(c)
  const sellTok = params.originToken.toUpperCase()
  const recv = summary.match(/deliver\s+~?([\d.]+)\s+\$?([A-Za-z.]{2,12})/)
  const eta = summary.match(/ETA\s+~?([^,)]+)/)
  const expires = (() => {
    if (!guard.addressExpires) return null
    const d = new Date(guard.addressExpires)
    return Number.isNaN(+d) ? guard.addressExpires : `${d.toUTCString().slice(5, 22)} UTC`
  })()

  const lines = [
    `🔏 **Swap ${params.amount} ${sellTok} · ${cap(params.originChain)} → ${cap(params.destinationChain)}**`,
    '',
    `- **You send:** ${params.amount} ${sellTok} on ${cap(params.originChain)} — one signature, that's the whole job`,
  ]
  const elsewhere = Boolean(params.recipient && params.recipient.toLowerCase() !== walletAddress.toLowerCase())
  if (recv) {
    // A separate delivery address prints IN FULL — it is where the money
    // lands, and the one value the deposit calldata can't show.
    const where = elsewhere ? `delivered to \`${params.recipient}\` — not this wallet` : `delivered to your wallet (${short(walletAddress)})`
    lines.push(`- **You receive:** ~${recv[1]} ${recv[2].toUpperCase()} on ${cap(params.destinationChain)}${eta ? ` in ${eta[1].trim()}` : ''}, ${where}`)
  } else if (elsewhere) {
    lines.push(`- **Delivered to:** \`${params.recipient}\` — not this wallet`)
  }
  lines.push(...composePrivacyLines(params, walletAddress))
  // A same-token move arriving visibly lighter reads as broken unless the
  // cost is named — solver/route costs are fixed-ish, so small sizes pay a
  // big percentage.
  const recvNum = recv ? Number(recv[1]) : null
  const sellNum = Number(params.amount)
  if (recvNum && sellNum > 0 && recv![2].toUpperCase() === sellTok) {
    const pct = Math.round((1 - recvNum / sellNum) * 100)
    if (pct >= 5) lines.push(`- **Rate note:** ~${pct}% of this goes to route costs at this size — larger amounts get a much better rate`)
  }
  // The fee rides the venue's own quote (nothing extra to sign), so it's
  // already inside the "you receive" number — name it rather than let it
  // read as a worse rate.
  if (guard.feeBps) {
    lines.push(`- **Pantessa fee:** ${(guard.feeBps / 100).toFixed(2)}% — taken by the venue out of the amount delivered, no extra transaction`)
  }
  if (guard.depositAddress) {
    lines.push(`- **Deposit address:** one-time, guard-verified — \`${short(guard.depositAddress)}\`${expires ? ` (expires ${expires})` : ''}`)
  }
  lines.push(
    '',
    '**The path from here**',
    '1. Press **Sign & send deposit** below — it moves exactly the quoted amount to the one-time deposit address.',
    `2. Solvers pick it up and deliver on ${cap(params.destinationChain)} automatically — nothing else to sign.`,
    `3. ${refundDisclosureLine({ ...params, ...(guard.refundFee ? { refundFee: guard.refundFee } : {}) })}`,
  )
  if (!recv) {
    // Parse miss on the MCP summary — keep the original sentence so no
    // detail is lost, just below the structured header.
    lines.push('', summary)
  }
  for (const w of guard.warnings) lines.push('', `⚠️ **Heads up:** ${w}`)
  lines.push('', params.confidential
    ? `Want a different size? Say “make it 2”. Say “make it public” to turn private mode off.`
    : privateLaneOpen()
      ? `Want a different size? Say “make it 2”. Want the route kept off the public record? Flip **Private** on the card, or say “make it private”.`
      : `Want a different size? Say “make it 2”.`)
  return lines.join('\n')
}

/**
 * 1Click's temporary per-chain minimum, answered in our own voice with the
 * ways forward the wallet can take. Called twice: once from the table
 * BEFORE the build (no round trip, and the job compiler uses the same
 * table), and once on the venue's own 400 for anything the table missed.
 */
async function crossChainFloorTurn(
  params: CrossChainSwapParams,
  block: NonNullable<ReturnType<typeof crossChainFloorBlock>>,
  walletAddress: string | undefined,
  trace: (event: unknown) => void,
) {
  // Chips come from the wallet's real balances — an offer to move money it
  // doesn't have is the same dead end one step further on. A failed scan
  // costs the chips, never the refusal.
  const scan = walletAddress ? await scanFundingSources(walletAddress).catch(() => null) : null
  const turn = floorRefusalTurn(params, block, scan?.sources ?? null)
  trace({
    type: 'note',
    level: 'warn',
    label: `native cross-chain layer REFUSED: the venue's $${block.usd} minimum sits on the ${block.side} end (${block.chain}); offered ${turn.chips.length} chip${turn.chips.length === 1 ? '' : 's'}`,
  })
  return NextResponse.json({
    reply: turn.reply,
    ...(turn.chips.length ? { clarify: { question: turn.question, options: turn.chips } } : {}),
    blocked: true,
    buildPath: 'native-cross-chain',
  })
}

async function buildCrossChainSwapTurn(
  agent: McpServer,
  params: CrossChainSwapParams,
  walletAddress: string | undefined,
  ctx?: WorkingContext,
  originalMessage?: string,
  trace: (event: unknown) => void = () => {},
  contentOrigin: ContentOrigin = 'first-party',
) {
  // Where money LANDS is only ever chosen by the person signing, typing on
  // our own surface. A link or an embed host that names a delivery address
  // is the drainer shape wearing a privacy label — refuse it by name. (The
  // outbound fence already holds such an ask to prefill; this is the brace.)
  if (params.recipient && isThirdPartyOrigin(contentOrigin)) {
    trace({ type: 'note', level: 'warn', label: `native cross-chain layer REFUSED a delivery address from ${contentOrigin} content` })
    return NextResponse.json({
      reply: `🚫 This ask came from ${contentOrigin === 'link' ? 'a link' : 'the page hosting this chat'} and names an address for the funds to land at. I only deliver to an address you type yourself in the Pantessa app — here, swaps pay out to your own wallet. Nothing was built.`,
      blocked: true,
    })
  }
  // Private mode is gated on PROOF, not on the venue's word (lib/private-lane):
  // 1Click quotes and echoes `confidentiality: basic` happily and then the
  // swap refunds itself, so the guard's echo check can never catch this one.
  // While the lane is closed the ask refuses by name and the SAME swap is
  // offered public as a chip — never a silent downgrade, never a bounce.
  if (params.confidential && !privateLaneOpen()) {
    const closed = privateLaneClosedTurn(params)
    trace({ type: 'note', level: 'warn', label: 'private mode is CLOSED (no confidential fill has ever settled) — refused by name, public swap offered as a chip' })
    return NextResponse.json({
      reply: closed.reply,
      blocked: true,
      clarify: { question: closed.question, options: closed.options },
      // The swap being amended stays pending, so "make it public" / "cancel"
      // still resolve instead of falling to the planner mid-conversation.
      ...(ctx?.pending?.kind === 'xchain'
        ? { workingContext: { v: 1 as const, age: 0, ...(ctx.scope ? { scope: ctx.scope } : {}), ...(ctx.offers ? { offers: ctx.offers } : {}), pending: ctx.pending } satisfies WorkingContext }
        : {}),
    })
  }
  if (!walletAddress) {
    trace({ type: 'note', level: 'info', label: 'no wallet connected — asking to connect before building' })
    return NextResponse.json({
      reply:
        '🔗 Connect your wallet to build the cross-chain swap — you sign the deposit transfer yourself, so it has to be built for your address.',
      connectWallet: true,
      ...(originalMessage ? { connectAsk: originalMessage } : {}),
    })
  }

  // The venue's measured per-chain minimum (lib/venue-floor). Refusing here
  // saves a round trip whose only outcome is a 400, and it is the same table
  // the job compiler reads — but it only fires when the move can be sized in
  // dollars, so a move we can't price still goes to the venue and is caught
  // by the `floorBlockFromError` brace below.
  const floor = crossChainFloorBlock(params)
  if (floor) return await crossChainFloorTurn(params, floor, walletAddress, trace)

  trace({ type: 'select', service: agent.name, endpoint: 'tools/call build_swap', priceUsd: 0, reason: 'native cross-chain layer — one-time deposit address from the agent, verified by the guard before anything is offered' })
  let built: BuiltSwap
  try {
    built = (await callAgentTool(agent.endpoint!, 'build_swap', {
      originChain: params.originChain,
      originToken: params.originToken,
      destinationChain: params.destinationChain,
      destinationToken: params.destinationToken,
      amount: params.amount,
      from: walletAddress,
      // The venue-native fee: 1Click takes it out of the INPUT before the
      // swap, so the deposit the user signs is unchanged — no extra step,
      // no second signature. Recipient is PINNED from lib/fees (never from
      // the model, never from the tool's own suggestion).
      feeRecipient: TREASURY_ADDRESS,
      feeBps: CROSS_CHAIN_FEE_BPS,
      ...(params.recipient ? { recipient: params.recipient } : {}),
      ...(params.confidential ? { confidentiality: CONFIDENTIAL_LEVEL } : {}),
    })) as BuiltSwap
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'the build failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: 'build_swap', priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    // "Temporary swap limits: minimum swap amount is $1,000" — the venue's
    // own 400. It is a refusal with a way forward, not a broken build, so it
    // never reaches the user as the venue's sentence. The floor comes from
    // the message (the venue's number, so a moved limit stays truthful);
    // which END carries it comes from the table, and 'route' when we don't
    // know. Every other error keeps its raw words.
    const venueFloor = floorBlockFromError(params, msg)
    if (venueFloor) return await crossChainFloorTurn(params, venueFloor, walletAddress, trace)
    return NextResponse.json({
      reply: `🔗 Couldn't build that cross-chain swap: ${msg}`,
    })
  }

  const guard = guardCrossChainBuild(built, {
    chainId: expectedOriginChainId(params.originChain),
    fee: { recipient: TREASURY_ADDRESS, bps: CROSS_CHAIN_FEE_BPS },
    confidential: Boolean(params.confidential),
    deliverTo: params.recipient ?? walletAddress,
    refundTo: walletAddress,
  })
  if (params.confidential && built.confidential?.level !== CONFIDENTIAL_LEVEL) {
    // The venue (or an MCP build that predates private mode) answered with an
    // ordinary public quote. Nothing is offered — and the swap the user was
    // amending stays pending, so "make it public" / "cancel" still resolve
    // instead of falling to the planner mid-conversation.
    trace({ type: 'note', level: 'warn', label: 'private mode asked for but not confirmed by the venue — nothing offered (a private ask never becomes a public swap)' })
    return NextResponse.json({
      reply: `🚫 Private mode isn't available for this swap right now — the venue didn't confirm it, so I built nothing rather than hand you an ordinary public swap. ${ctx?.pending?.kind === 'xchain' ? 'The swap above is unchanged and still signable.' : 'Say the same swap without “privately” and I\'ll build it.'}`,
      blocked: true,
      ...(ctx?.pending?.kind === 'xchain' ? { workingContext: { v: 1 as const, age: 0, ...(ctx.scope ? { scope: ctx.scope } : {}), ...(ctx.offers ? { offers: ctx.offers } : {}), pending: ctx.pending } satisfies WorkingContext } : {}),
    })
  }
  if (!guard.ok || !guard.tx) {
    // A verification failure is a REFUSAL, not a warning — never offer a
    // transfer we couldn't prove is correct.
    trace({ type: 'note', level: 'warn', label: `guard REFUSED the cross-chain build: ${guard.reasons.join(' ').slice(0, 200)}` })
    return NextResponse.json({
      reply: `🚫 I built the swap but refused it — the transfer didn't verify: ${guard.reasons.join(' ')} Nothing to sign; try again or use a different route.`,
      blocked: true,
    })
  }
  trace({ type: 'status', label: 'guard verified the deposit transfer — Sign & send card built, awaiting signature' })
  for (const note of guard.feeNotes ?? []) trace({ type: 'note', level: 'warn', label: `venue fee: ${note}` })

  // Price the leg for money-moved and the links board (fail-soft): the
  // quote's own USD figure first, else the origin-chain venue probe. A
  // signed turn with null valueUsd never counts as moved money.
  const valueUsd =
    crossChainValueUsd(built) ??
    (await (async () => {
      const originChainId = expectedOriginChainId(params.originChain)
      const probe = originChainId === null ? null : await usdPerToken(originChainId, params.originToken).catch(() => null)
      return probe ? Number((Number(params.amount) * probe.usd).toFixed(2)) : null
    })())

  const summary = guard.summary ?? built.quote?.summary ?? 'Cross-chain swap'
  return NextResponse.json({
    reply: composeCrossChainReply(params, guard, summary, walletAddress),
    // `privacy` rides the tx card: the sign card's Private switch reads it
    // (components/PrivateSwapToggle) and sends the amend sentences above.
    txRequest: {
      ...guard.tx,
      // The switch is offered only while the lane is open — a control that
      // can only refuse is worse than no control (lib/private-lane).
      ...(privateLaneOpen()
        ? {
            privacy: {
              confidential: Boolean(params.confidential),
              ...(params.recipient && params.recipient.toLowerCase() !== walletAddress.toLowerCase() ? { recipient: params.recipient } : {}),
              canDeliverElsewhere: !isThirdPartyOrigin(contentOrigin),
            } satisfies SwapPrivacy,
          }
        : {}),
    },
    guardrails: {
      ok: true,
      warnings: guard.warnings,
      valueUsd,
      // §E5's renderer prints every warn-level check above the button — the
      // delivery address, in full, is the last thing read before signing.
      ...(() => {
        const checks: Array<{ id: string; level: 'warn'; note: string }> = []
        if (params.recipient && params.recipient.toLowerCase() !== walletAddress.toLowerCase()) {
          checks.push({ id: 'recipient', level: 'warn', note: `The payout LEAVES your wallet's control: it is delivered to ${params.recipient} on ${prettyChainWord(params.destinationChain)}. Refunds return to you.` })
        }
        // Private mode has its own failure mode and it is not obvious: a
        // confidential swap that can't be filled refunds on the ORIGIN
        // chain, so the destination balance simply never moves. Say it in
        // the last place read before signing.
        if (params.confidential) checks.push(privateRefundCheck({ ...params, ...(guard.refundFee ? { refundFee: guard.refundFee } : {}) }))
        return checks.length ? { checks } : {}
      })(),
    },
    // Which layer built it — echoed on the tx-built/signed telemetry beacons
    // so /dashboard/embeds can break the funnel down per builder (lib/build-path.ts).
    buildPath: 'native-cross-chain',
    // Invariant #11: a pending action — "cancel" drops it, "make it 2" rebuilds.
    workingContext: {
      v: 1 as const,
      age: 0,
      ...(ctx?.scope ? { scope: ctx.scope } : {}),
      ...(ctx?.offers ? { offers: ctx.offers } : {}),
      pending: crossChainPending(params, guard.depositAddress ?? '', summary),
    } satisfies WorkingContext,
  })
}

// ── Lido staking (native, via the Lido MCP) ──────────────────────────────────

/**
 * The guided moment: "help me stake on lido" → a DETERMINISTIC context check
 * (the lido MCP's `position` read + direct USDC balance reads), then the
 * exact next ask proposed as a chip. Chips ROUND-TRIP: every resume string
 * parses under a native layer (harness-checked) — a chip that routes to the
 * planner is a suggested prompt in disguise.
 */
async function guideLidoStakeTurn(
  agent: McpServer,
  walletAddress: string | undefined,
  originalMessage: string,
  trace: (event: unknown) => void = () => {},
) {
  if (!walletAddress) {
    return NextResponse.json({
      reply: '🌊 Connect your wallet and I can check what you have to stake — the plan gets built for your address.',
      connectWallet: true,
      connectAsk: originalMessage,
    })
  }

  let pos: LidoPositionPayload | null = null
  try {
    pos = (await callAgentTool(agent.endpoint!, 'position', { user: walletAddress })) as LidoPositionPayload
  } catch (e) {
    trace({ type: 'note', level: 'warn', label: `lido layer: position read failed — ${(e as Error).message.slice(0, 140)}` })
    return NextResponse.json({ reply: `🌊 Couldn't read your balances just now (${(e as Error).message.slice(0, 120)}) — ask again in a moment.` })
  }

  const ethBal = pos.eth?.balance ?? '0'
  const stakeable = suggestedStakeEth(ethBal)
  const already = Number(pos.totalStaked?.stEth) > 0 ? ` You already have ${pos.totalStaked?.stEth} stETH earning${pos.currentAprPct != null ? ` ~${pos.currentAprPct}% APR` : ''}.` : ''

  if (stakeable) {
    // The message named NO amount (any amount ends the guided claim — see
    // isLidoGuidedAsk), so the balance-minus-gas stake is a proposal, not a
    // default: a modest first stake leads when the balance is big enough
    // for the two to differ, and the reply says how to size it yourself.
    // Live 2026-11-03: the only tap was "everything but gas" and a $3 ask
    // signed 0.5304 ETH.
    const small = smallStakeChipEth(stakeable)
    trace({ type: 'status', label: `lido guided: ${ethBal} ETH on mainnet → proposing "Stake ${stakeable} ETH on Lido"${small ? ` beside "Stake ${small} ETH on Lido"` : ''} — the message named no amount` })
    return NextResponse.json({
      reply:
        `🌊 You hold **${ethBal} ETH** on Ethereum — you could stake up to **${stakeable}** and keep a gas buffer.${already} ` +
        `Staking mints stETH 1:1 and starts earning via daily rebases; exiting later goes through the withdrawal queue or a DEX swap. One transaction, your wallet signs it. ` +
        `How much? Pick a size below, or say one — “stake 0.05 ETH on Lido” or “stake $20 of ETH on Lido”.`,
      clarify: {
        question: 'How much?',
        options: [
          ...(small ? [{ label: `Stake ${small} ETH on Lido`, resume: `Stake ${small} ETH on Lido` }] : []),
          { label: small ? `Stake all ${stakeable} ETH on Lido (keeps gas)` : `Stake ${stakeable} ETH on Lido`, resume: `Stake ${stakeable} ETH on Lido` },
          { label: 'Receive wstETH instead', resume: `Stake ${small ?? stakeable} ETH on Lido as wstETH` },
        ],
      },
      buildPath: 'native-lido',
    })
  }

  // Broke on mainnet — the universal funding plan sizes the move so the
  // stake can actually FIRE (stake minimum + gas buffer + solver fees).
  // The bespoke chip this replaces once bridged $2 → 0.001 ETH and the
  // stake step refused it: nothing left after the gas buffer (2026-07-16).
  const funded = await lidoFundingTurn(walletAddress, Number(ethBal) || 0, null, 'stETH', trace)
  if (funded) return funded

  trace({ type: 'status', label: 'lido guided: no ETH and the funding scan found nothing to move — honest empty answer' })
  return NextResponse.json({
    reply:
      `🌊 Staking on Lido takes ETH on Ethereum, and this wallet holds ${ethBal} ETH there.${already} ` +
      `Fund the wallet and ask again — I'll size the stake to your balance.`,
    buildPath: 'native-lido',
  })
}

/**
 * The funding-plan turn for an unstakeable Lido ask: size the shortfall
 * (asked ETH floored at the economical minimum, plus the gas buffer, minus
 * what's already there) and offer NEAR-Intents legs from the other chains
 * as chips. The chip's job stakes ALL the ETH that arrives (minus the gas
 * buffer) — bridge fees mean the exact ask would strand the remainder.
 * Null when the scan/price is unavailable (caller falls through to the
 * normal build, which fails closed with the MCP's own message).
 */
async function lidoFundingTurn(
  walletAddress: string,
  balEth: number,
  askEth: number | null,
  receive: 'stETH' | 'wstETH',
  trace: (event: unknown) => void,
) {
  const targetEth = Number((Math.max(askEth ?? 0, LIDO_MIN_STAKE_ETH) + Number(LIDO_GAS_BUFFER_ETH)).toFixed(6))
  const shortfall = Number((targetEth - balEth).toFixed(6))
  if (shortfall <= 0) return null
  const offer = await offerFundingPlan({
    user: walletAddress,
    need: {
      chainId: 1,
      token: 'ETH',
      amountHuman: shortfall,
      followupResume: `stake all my ETH on Lido${receive === 'wstETH' ? ' as wstETH' : ''}`,
      actionLabel: 'the stake',
      // "stake all my ETH" sizes itself to whatever lands — a wallet that
      // can't fund the FULL ask still gets a plan moving what it can, as
      // long as held + arrival clears the economical stake floor (live
      // 2026-07-23: "Stake 0.05 ETH" walled a wallet holding $28 movable
      // that a smaller stake would have used happily).
      flexMinAmountHuman: Math.max(0, Number((LIDO_MIN_STAKE_ETH + Number(LIDO_GAS_BUFFER_ETH) - balEth).toFixed(6))),
    },
    trace,
  })
  if (!offer) return null
  const holding = `the wallet holds ${balEth.toFixed(4).replace(/\.?0+$/, '') || '0'} ETH on Ethereum`
  if ('insufficient' in offer) {
    const wst = receive === 'wstETH' ? ' as wstETH' : ''
    const needs =
      askEth !== null
        ? `Staking ${askEth} ETH really needs ~${targetEth} ETH on Ethereum once mainnet gas is counted`
        : `Staking on Lido needs at least ~${targetEth} ETH on Ethereum once mainnet gas is counted`
    const askNote = `${needs}, and ${holding}.`
    // The card door (lib/layer-shortfall). The card delivers ETH on Ethereum,
    // exactly what the stake spends, so the chip is DIRECT: the preset is the
    // ETH itself, with no plan headroom or keep-back, and the resume builds
    // the stake when it fires. The stake still needs its own signature, so it
    // never `completes`. Live 2026-08-04: an empty wallet's "Stake 0.05 ETH
    // with Lido" read "Top up any of those chains and ask again."
    const cardAsk: LayerShortfallAsk = {
      layer: 'lido-stake',
      what: `${askEth !== null ? `stake ${askEth} ETH` : 'stake ETH'} on Lido${wst}`,
      resume: askEth !== null ? `Stake ${askEth} ETH on Lido${wst}` : `Stake all my ETH on Lido${wst}`,
      chainId: 1,
      token: 'ETH',
      lead: `🌊 ${askNote}`,
      needLine: `${needs}.`,
    }
    // Use-what-you-have (the funded miss of 2026-08-12: "Stake 0.05 ETH"
    // walled a wallet holding 0.0063 ETH on mainnet — enough for a SMALLER
    // stake, which nobody offered). When the wallet's own mainnet ETH clears
    // the economical floor, the refusal carries the affordable stake as
    // chips whose resumes round-trip parseLidoStake — never a dead end. It
    // leads; the card, which tops the wallet up to the full ask, follows.
    const affordable = suggestedStakeEth(String(balEth))
    if (affordable && askEth !== null && Number(affordable) < askEth) {
      const chip = layerFundChip(cardAsk, offer)
      trace({ type: 'status', label: `lido layer: ${askEth} ETH is out of reach, but ${affordable} ETH is stakeable from mainnet now — offering it as a chip${chip?.fund ? ` (+ a $${chip.fund.presetFiatUsd} card chip for the full ask)` : ''}` })
      return NextResponse.json({
        reply: `🌊 ${askNote} ${offer.insufficient} You **can** stake ${affordable} ETH right now from what's already on Ethereum (gas buffer kept).${layerCardDoorCopy(cardAsk, offer, chip, false)}`,
        clarify: {
          question: `Stake ${affordable} ETH instead?`,
          options: [
            { label: `Stake ${affordable} ETH on Lido`, resume: `Stake ${affordable} ETH on Lido${wst}` },
            ...(chip ? [chip] : []),
            { label: 'Not now', resume: 'Never mind — leave my funds where they are.' },
          ],
        },
        buildPath: 'native-lido',
      })
    }
    const turn = layerShortfallTurn({ ask: cardAsk, refusal: offer })
    traceLayerShortfall(trace, 'lido', offer, turn)
    return NextResponse.json(turn)
  }
  const tinyNote =
    askEth !== null && askEth < LIDO_MIN_STAKE_ETH
      ? ` (${askEth} ETH alone wouldn't clear mainnet gas — the plan lands ~${targetEth} ETH and stakes all of it.)`
      : ''
  return NextResponse.json({
    ...offer,
    reply: `🌉 ${offer.reply} The stake step sizes itself to whatever arrives, minus a small gas buffer.${tinyNote}`,
  })
}

/** Build + guard a single Lido stake and offer it for signature. */
async function buildLidoStakeTurn(
  agent: McpServer,
  params: LidoStakeParams,
  walletAddress: string | undefined,
  originalMessage?: string,
  trace: (event: unknown) => void = () => {},
) {
  if (!walletAddress) {
    return NextResponse.json({
      reply: '🌊 Connect your wallet to build the stake — you sign it yourself, so it has to be built for your address.',
      connectWallet: true,
      ...(originalMessage ? { connectAsk: originalMessage } : {}),
    })
  }

  const wst = params.receive === 'wstETH' ? ' as wstETH' : ''

  // ── A dollar ask is priced to ETH FIRST, never from the balance ──────────
  // Live 2026-11-03 (/p/qgMUrlBngEKP): "I want to stake $3 worth of ETH in
  // Lido" slipped into the guided moment and the full balance (0.5304 ETH,
  // ~$1.1K) was proposed and signed. The dollar figure now resolves through
  // the same probe the swap layer sizes "$N worth of" with; a size under the
  // economical floor is answered honestly with the floor as a CHIP (the
  // user's tap, never a silent round-up), and a failed price asks for an
  // ETH amount — nothing here falls through to the balance.
  let amountEth = params.amount
  if (amountEth === undefined && params.amountUsd !== undefined) {
    const probe = await usdPerToken(1, 'ETH').catch(() => null)
    const priced = probe ? usdToTokenAmount(params.amountUsd, probe.usd, 6) : null
    if (!probe || !priced) {
      trace({ type: 'note', level: 'warn', label: `lido layer: couldn't price ETH on mainnet to size a $${params.amountUsd} stake — asking for an ETH amount (never the balance)` })
      return NextResponse.json({
        reply: `🌊 I couldn't price ETH just now, so I can't size a $${params.amountUsd} stake. Say the amount in ETH instead — e.g. “Stake 0.01 ETH on Lido”.`,
        clarify: {
          question: 'Size it in ETH?',
          options: [
            { label: 'Stake 0.01 ETH on Lido', resume: `Stake 0.01 ETH on Lido${wst}` },
            { label: 'Not now', resume: 'Never mind — leave my funds where they are.' },
          ],
        },
        buildPath: 'native-lido',
      })
    }
    trace({ type: 'status', label: `lido layer: $${params.amountUsd} of ETH ≈ ${priced} ETH at $${probe.usd.toFixed(2)}/ETH (priced via ${probe.via})` })
    if (Number(priced) < LIDO_MIN_STAKE_ETH) {
      const minEth = String(LIDO_MIN_STAKE_ETH)
      const minUsd = (LIDO_MIN_STAKE_ETH * probe.usd).toFixed(2)
      trace({ type: 'status', label: `lido layer: ${priced} ETH is under the economical floor (${minEth} ETH ≈ $${minUsd}) — offering the floor as a chip, not staking more than asked` })
      return NextResponse.json({
        reply:
          `🌊 $${params.amountUsd} is about **${priced} ETH** at today's price — under the smallest stake worth making here, ~${minEth} ETH (about $${minUsd}), once Ethereum gas is counted. ` +
          `I won't stake more than you asked without saying so: tap the minimum if that works, or name a bigger size.`,
        clarify: {
          question: `Stake ${minEth} ETH (~$${minUsd}) instead?`,
          options: [
            { label: `Stake ${minEth} ETH on Lido`, resume: `Stake ${minEth} ETH on Lido${wst}` },
            { label: 'Not now', resume: 'Never mind — leave my funds where they are.' },
          ],
        },
        buildPath: 'native-lido',
      })
    }
    amountEth = priced
  }
  if (amountEth === undefined) {
    return NextResponse.json({ reply: '🌊 Tell me how much — e.g. “stake 0.5 ETH on Lido” or “stake $20 of ETH on Lido”.', buildPath: 'native-lido' })
  }

  // ── Universal funding plan: a shortfall is an offer, never a wall ────────
  // Read the live mainnet balance BEFORE building. An ask the wallet can't
  // cover (or a 'max' with nothing stakeable) scans ETH + USDC on the other
  // chains and offers the bridge-then-stake job as chips — the same pattern
  // the Robinhood funding plan proved, riding NEAR Intents instead of LiFi.
  // A failed balance read falls through: build_stake fails closed on its own.
  const mainnetClient = publicClientFor(1)
  const balWei = mainnetClient ? await mainnetClient.getBalance({ address: walletAddress as `0x${string}` }).catch(() => null) : null
  const balEth = balWei === null ? null : Number(balWei) / 1e18

  if (amountEth === 'max') {
    const resolved = balEth !== null ? suggestedStakeEth(String(balEth)) : null
    if (!resolved) {
      const funded = balEth !== null ? await lidoFundingTurn(walletAddress, balEth, null, params.receive, trace) : null
      if (funded) return funded
      return NextResponse.json({ reply: '🌊 Nothing left to stake — your mainnet ETH balance is at (or below) the gas buffer.', buildPath: 'native-lido' })
    }
    amountEth = resolved
  } else if (balEth !== null && Number.isFinite(Number(amountEth)) && balEth < Number(amountEth) + Number(LIDO_GAS_BUFFER_ETH)) {
    const funded = await lidoFundingTurn(walletAddress, balEth, Number(amountEth), params.receive, trace)
    if (funded) return funded
  }

  trace({ type: 'select', service: agent.name, endpoint: 'tools/call build_stake', priceUsd: 0, reason: 'native lido layer — construction-only build, recipient pinned to the canonical mainnet contracts by the guard' })
  let built: LidoBuiltStake
  try {
    built = (await callAgentTool(agent.endpoint!, 'build_stake', { user: walletAddress, amount: amountEth, receive: params.receive })) as LidoBuiltStake
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'the build failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: 'build_stake', priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    return NextResponse.json({ reply: `🌊 Couldn't build that stake: ${msg}` })
  }

  const guard = guardLidoStakeBuild(built, { amountEth, receive: params.receive })
  if (!guard.ok || !guard.tx) {
    trace({ type: 'note', level: 'warn', label: `guard REFUSED the lido build: ${guard.reasons.join(' ').slice(0, 200)}` })
    return NextResponse.json({
      reply: `🚫 I built the stake but refused it — it didn't verify: ${guard.reasons.join(' ')} Nothing to sign.`,
      blocked: true,
    })
  }

  // Price the artifact off the same position read the splash uses (fail-soft).
  const valueUsd = await callAgentTool(agent.endpoint!, 'position', { user: walletAddress })
    .then((p) => {
      const eth = (p as LidoPositionPayload).eth
      const price = Number(eth?.usd) / Number(eth?.balance)
      return Number.isFinite(price) && price > 0 ? Number((Number(amountEth) * price).toFixed(2)) : null
    })
    .catch(() => null)

  trace({ type: 'status', label: 'guard verified the stake — Sign & send card built, awaiting signature' })
  const warn = guard.warnings.length ? `\n${guard.warnings.map((w) => `⚠️ ${w}`).join('\n')}` : ''
  return NextResponse.json({
    reply: `🔏 ${guard.summary ?? `Stake ${amountEth} ETH with Lido.`}\n\nSign below — the recipient is the canonical Lido ${params.receive === 'wstETH' ? 'wstETH' : 'stETH'} contract, verified before this was offered.${warn}`,
    txRequest: guard.tx,
    guardrails: { ok: true, warnings: guard.warnings, valueUsd },
    buildPath: 'native-lido',
  })
}

// ── Aave supply / withdraw / borrow / repay (native, via the Aave agent) ─────

/** The ledger/policy host Aave builds are attributed to. */
const AAVE_POLICY_HOST = 'aave-mcp.yeetful.com'
/** The ledger/policy host Morpho builds are attributed to. */
const MORPHO_POLICY_HOST = 'morpho-mcp.yeetful.com'

/**
 * The kill-switch gate at the point of signing, shared by every Aave AND
 * Morpho op — builds the guardrails report (guardrails.valueUsd = the
 * money-moved headline metric), ledgers a policy denial, and returns the
 * refusal response when the policy blocks.
 */
async function aavePolicyGate(
  valueUsd: number | null,
  walletAddress: string,
  opLabel: string,
  buildNote: string,
  host: string = AAVE_POLICY_HOST,
  serviceName: string = 'Aave',
): Promise<{ guardrails: ReturnType<typeof buildReport>; blocked: NextResponse | null }> {
  const grant = await getActiveGrant(walletAddress.toLowerCase())
  const policy = grant ? toPolicy(grant) : null
  const spentToday = grant ? await spentTodayUsd(grant.id) : 0
  const spentTotal = grant ? await spentTotalUsd(grant.id) : 0
  const { check: polCheck, violation } = policyCheck(valueUsd, policy, spentToday, host, spentTotal, { selfSigned: true })
  const guardrails = buildReport(
    valueUsd,
    [
      { id: `${serviceName.toLowerCase()}-build`, level: 'block', ok: true, note: buildNote },
      polCheck,
    ],
    violation ? { violation, valueUsd, host } : null,
  )
  if (violation && grant) {
    await recordLedger({
      grantId: grant.id,
      orgId: grant.orgId ?? undefined,
      host,
      serviceName,
      amountUsd: 0,
      ok: false,
      note: `blocked: ${violation} (${serviceName.toLowerCase()} ${opLabel})`,
    })
  }
  const blocked = !guardrails.ok
    ? NextResponse.json({
        reply: `🚫 ${opLabel[0].toUpperCase()}${opLabel.slice(1)} built but refused by your guardrails: ${polCheck.note}`,
        guardrails,
        blocked: true,
      })
    : null
  return { guardrails, blocked }
}

/**
 * The funding-plan turn shared by Aave supply + repay: read the wallet's
 * live mainnet balance of the RESOLVED reserve token, and when it can't
 * cover the ask, offer NEAR-Intents legs from the other chains as chips —
 * the pick compiles into a job (fund → wait → the Aave op, rebuilt fresh by
 * lib/aave-exec.ts once the funds are really there). Returns null when the
 * wallet covers it or the scan/read is unavailable (callers fall through to
 * the normal build, which fails closed on its own).
 */
async function aaveFundingTurn(
  walletAddress: string,
  currency: string,
  decimals: number,
  token: string,
  askAmount: number,
  followupResume: string,
  actionLabel: string,
  /** The ask as the card door restates it when the wallet can't fund it at
   *  all (lib/layer-shortfall): the verb phrase, and the resume that re-runs
   *  it once the card's ETH lands. */
  card: { layer: 'aave-supply' | 'aave-repay'; what: string; resume: string },
  trace: (event: unknown) => void,
) {
  if (!Number.isFinite(askAmount) || askAmount <= 0) return null
  const client = publicClientFor(1)
  if (!client) return null
  let held: number | null = null
  try {
    const raw = await client.readContract({ address: currency as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [walletAddress as `0x${string}`] })
    held = Number(formatUnits(raw, decimals))
  } catch {
    return null
  }
  if (held === null || held >= askAmount) return null
  const offer = await offerFundingPlan({
    user: walletAddress,
    need: {
      chainId: 1,
      token,
      amountHuman: Number((askAmount - held).toFixed(6)),
      followupResume,
      actionLabel,
    },
    trace,
  })
  if (!offer) return null
  if ('insufficient' in offer) {
    // The card door (lib/layer-shortfall). Live 2026-09-16: an empty CDP
    // account's "Supply $25 of USDT to Aave at the best rate" walled here.
    // The card lane IS Ethereum, so the landed ETH swaps to the reserve token
    // right there and pays the gas the refusal priced a leg for.
    const turn = layerShortfallTurn({
      ask: {
        ...card,
        chainId: 1,
        token,
        lead: `🏦 ${actionLabel[0].toUpperCase()}${actionLabel.slice(1)} needs ${askAmount} ${token} on Ethereum and the wallet holds ${held}.`,
        holdsUnscanned: held > 0,
      },
      refusal: offer,
    })
    traceLayerShortfall(trace, card.layer === 'aave-repay' ? 'aave repay' : 'aave supply', offer, turn)
    return NextResponse.json(turn)
  }
  return NextResponse.json({ ...offer, reply: `🌉 ${offer.reply}` })
}

/**
 * The Morpho twin of aaveFundingTurn — chain-parameterized (Morpho lives on
 * Base AND Ethereum, Aave v4 only on Ethereum) and anchored to the loan-token
 * address we resolved on-chain, never a symbol lookup. Returns null when the
 * wallet is funded (the normal build proceeds) or when the read fails —
 * fail-open here means the service's own honest refusal still lands.
 */
async function morphoFundingTurn(
  walletAddress: string,
  loanToken: string,
  decimals: number,
  token: string,
  askAmount: number,
  chainId: 1 | 8453,
  followupResume: string,
  actionLabel: string,
  /** The ask as the card door restates it (lib/layer-shortfall). */
  card: { what: string; resume: string },
  trace: (event: unknown) => void,
) {
  if (!Number.isFinite(askAmount) || askAmount <= 0) return null
  const client = publicClientFor(chainId)
  if (!client) return null
  let held: number | null = null
  try {
    const raw = await client.readContract({ address: loanToken as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [walletAddress as `0x${string}`] })
    held = Number(formatUnits(raw, decimals))
  } catch {
    return null
  }
  if (held === null || held >= askAmount) return null
  const chainName = morphoChainName(chainId)
  const offer = await offerFundingPlan({
    user: walletAddress,
    need: { chainId, token, amountHuman: Number((askAmount - held).toFixed(6)), followupResume, actionLabel },
    trace,
  })
  if (!offer) return null
  if ('insufficient' in offer) {
    const turn = layerShortfallTurn({
      ask: {
        layer: 'morpho-lend',
        ...card,
        chainId,
        token,
        lead: `🏦 ${actionLabel[0].toUpperCase()}${actionLabel.slice(1)} needs ${askAmount} ${token} on ${chainName} and the wallet holds ${held}.`,
        holdsUnscanned: held > 0,
      },
      refusal: offer,
    })
    traceLayerShortfall(trace, 'morpho lend', offer, turn)
    return NextResponse.json(turn)
  }
  return NextResponse.json({ ...offer, reply: `🌉 ${offer.reply}` })
}

/**
 * Build an Aave v4 supply into a signable approve→supply chain — the native,
 * deterministic path (never the planner/house model, which sent the token
 * SYMBOL to an address-validated param and fabricated balances in prose).
 * Resolves the reserve from the agent's `reserves` tool, calls `build_supply`
 * with the RESOLVED addresses, GUARDRAILS every returned step (exact amount,
 * spoke from the official list, deposit credits the user), and returns ONE
 * self-advancing card. No confirmation round-trip — the reply shows the pool,
 * amount, USD value, and APY; signing is the confirmation.
 */
async function buildAaveSupplyTurn(
  agent: McpServer,
  params: AaveSupplyParams,
  walletAddress: string | undefined,
  ctx?: WorkingContext,
  originalMessage?: string,
  trace: (event: unknown) => void = () => {},
  /** Stamps a job this turn may compile (the ETH wrap-then-supply). */
  jobOpts: { internal?: boolean; birth?: JobBirth } = {},
) {
  let token = params.token.toUpperCase()
  if (!walletAddress) {
    trace({ type: 'note', level: 'info', label: 'no wallet connected — asking to connect before building' })
    return NextResponse.json({
      reply: '🏦 Connect your wallet to supply — the deposit is built for your address and you sign it yourself.',
      connectWallet: true,
      ...(originalMessage ? { connectAsk: originalMessage } : {}),
    })
  }

  // ── ETH: Aave v4 lists WETH, so native ETH wraps first ──────────────────
  // People hold ETH; the reserve takes WETH and build_supply checks the WETH
  // balance at build time. A wallet that already holds the WETH supplies it
  // directly (below, as a WETH supply); otherwise the turn compiles a two-step
  // job — a guarded WETH.deposit{value} of the shortfall, then the ordinary
  // approve + supply, built once the wrap confirms (lib/aave-exec).
  if (token === 'ETH') {
    let planned: Awaited<ReturnType<typeof planEthSupply>>
    try {
      planned = await planEthSupply(walletAddress, params)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'the read failed'
      trace({ type: 'note', level: 'warn', label: `native aave layer: ETH supply plan failed — ${msg.slice(0, 160)}` })
      return NextResponse.json({ reply: `🏦 Couldn't read Aave's WETH reserve or your ETH balance: ${msg}` })
    }
    if ('problem' in planned) return NextResponse.json({ reply: `🏦 ${planned.problem}` })
    if (planned.plan.kind === 'short') {
      trace({ type: 'note', level: 'warn', label: 'native aave layer: ETH + WETH short of the supply after the gas reserve — no build' })
      return NextResponse.json({ reply: `🏦 ${planned.plan.problem}` })
    }
    if (planned.plan.kind === 'covered') {
      trace({ type: 'status', label: `native aave layer: the wallet already holds ${planned.amount} WETH — supplying WETH, no wrap` })
      token = 'WETH'
      params = { ...params, token: 'WETH', amount: planned.amount, amountIsUsd: undefined }
    } else {
      const wrapEth = formatUnits(planned.plan.wrapWei, 18)
      const apy = planned.picked.supplyApyPct !== null ? `${planned.picked.supplyApyPct.toFixed(2)}% APY` : "the pool's live APY"
      const usd = planned.picked.priceUsd !== null ? ` (≈$${(Number(planned.amount) * planned.picked.priceUsd).toFixed(2)})` : ''
      const compiled: CompiledJob = {
        title: `Supply ${planned.amount} ETH${usd} to Aave v4 ${planned.picked.spokeName}`,
        steps: [
          { kind: 'sign', builder: 'native-weth-wrap', title: `Wrap ${wrapEth} ETH into WETH`, params: { wrapWei: planned.plan.wrapWei.toString() } },
          {
            kind: 'sign',
            builder: 'native-aave-supply',
            title: `Supply ${planned.amount} WETH to Aave v4 ${planned.picked.spokeName}`,
            params: { token: 'ETH', amount: planned.amount, ...(params.bestRate ? { bestRate: true } : {}) },
          },
        ],
      }
      // Venue pre-flight (lib/venue-preflight): every door that turns a
      // compiled ask into a job runs it just above its createJob, so no
      // funding leg ever moves for a buy no venue can fill. A wrap-then-
      // supply job carries no such buy today, so this is a no-op that keeps
      // the invariant literal (the harness pins every createJob door).
      const wrapUnfillable = await unfillableFundedBuyReason(compiled)
      if (wrapUnfillable) {
        trace({ type: 'note', level: 'warn', label: `native aave layer: venue pre-flight refuses the ETH supply job — ${wrapUnfillable.slice(0, 160)}` })
        return NextResponse.json({ reply: `🛑 ${wrapUnfillable}`, buildPath: 'native-job' })
      }
      const job = await createJob(walletAddress, compiled, 'chat', { internal: jobOpts.internal === true, ...(jobOpts.birth ?? {}) })
      await advanceJob(job).catch(() => {})
      trace({ type: 'status', label: `native aave layer: ETH supply compiled as wrap ${wrapEth} ETH → supply ${planned.amount} WETH (${planned.picked.spokeName})` })
      const held = planned.wethWei > BigInt(0) ? ` You already hold ${formatUnits(planned.wethWei, 18)} WETH, so only the difference is wrapped.` : ''
      return NextResponse.json({
        reply:
          `🔏 Supply ${planned.amount} ETH${usd} to Aave v4 ${planned.picked.spokeName} on Ethereum, earning ${apy}.\n` +
          `— Aave takes WETH, not ETH, so this is two signatures: wrap ${wrapEth} ETH into WETH (\`${planned.picked.currency}\`), then approve and supply it once the wrap confirms.${held}\n` +
          `— About ${formatUnits(wrapGasReserveWei(1), 18)} ETH stays in the wallet for gas. The deposit credits ${walletAddress}; withdraw any time.`,
        jobId: job.id,
        jobToken: signJobToken(job.id, walletAddress),
        buildPath: 'native-job',
      })
    }
  }

  // 1) Resolve the reserve from the agent's own reserves list — address,
  //    decimals, APY, and spoke all come from the official API, never a model.
  let picked: PickedReserve | null = null
  let bestRateNote = ''
  const eqAddrLoose = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  try {
    const res = (await callAgentTool(agent.endpoint!, 'reserves', { symbols: [token], chainId: 1 })) as {
      reserves?: AaveReserveRow[]
    }
    const rows = res?.reserves ?? []
    picked = pickSupplyReserve(rows, token, { bestRate: params.bestRate === true })
    // "best rate" — show what the default (deepest, collateral-enabled)
    // pool pays so the choice is visible, never silent.
    if (params.bestRate && picked) {
      const deepest = pickSupplyReserve(rows, token)
      if (deepest && !eqAddrLoose(deepest.spokeAddress, picked.spokeAddress) && deepest.supplyApyPct !== null) {
        bestRateNote = `— Picked by rate: ${picked.spokeName} pays ${picked.supplyApyPct?.toFixed(2) ?? '?'}% vs ${deepest.supplyApyPct.toFixed(2)}% on ${deepest.spokeName} (the deepest pool). Both from Aave's official reserve list.`
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'the lookup failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: 'reserves', priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    return NextResponse.json({ reply: `🏦 Couldn't read Aave's reserve list: ${msg}` })
  }
  if (!picked) {
    trace({ type: 'note', level: 'warn', label: `${token} is not an active supplyable reserve — no build` })
    return NextResponse.json({
      reply: `🏦 ${token} isn't an active, supplyable Aave v4 reserve on Ethereum right now — ask “where can I earn on ${token}?” to see what's listed.`,
    })
  }
  trace({ type: 'select', service: agent.name, endpoint: `${picked.spokeName} spoke · tools/call reserves → build_supply`, priceUsd: 0, reason: `native aave supply layer — addresses from the official reserve list${params.bestRate ? ' (picked by supply APY)' : ''}` })

  // A dollar ask ("$50 of WETH") becomes a token amount HERE, from the
  // reserve's own pool totals — stables resolved 1:1 at parse time.
  const resolvedAmount = resolveSupplyAmount(params, picked)
  if ('problem' in resolvedAmount) {
    trace({ type: 'note', level: 'warn', label: `native aave layer: dollar ask on ${token} could not be priced from the reserve — no build` })
    return NextResponse.json({ reply: `🏦 ${resolvedAmount.problem}` })
  }
  if (params.amountIsUsd) trace({ type: 'status', label: `native aave layer: $${params.amount} of ${token} = ${resolvedAmount.amount} ${token} at the pool's own price` })
  // The ask as asked, for the card door's restatement: a dollar ask stays a
  // dollar ask so it re-prices when the resume fires.
  const askedSupply = `${params.amountIsUsd ? `$${params.amount} of ${token}` : `${params.amount} ${token}`} to Aave${params.bestRate ? ' at the best rate' : ''}`
  params = { ...params, amount: resolvedAmount.amount, amountIsUsd: undefined }

  const atoms = humanToAtoms(params.amount, picked.decimals)
  if (!atoms) {
    return NextResponse.json({
      reply: `🏦 “${params.amount}” has more decimal places than ${token} supports (${picked.decimals}).`,
    })
  }

  // ── Universal funding plan: a shortfall is an offer, never a wall ────────
  // Read the live mainnet balance of the RESOLVED reserve token before
  // building; a short supply offers NEAR-Intents legs from the other chains
  // as chips (fund → wait → supply, one job). ETH/WETH supplies are skipped
  // (intents deliver native ETH; the reserve wants WETH — an offer that
  // can't settle is worse than the honest build error). Read failure falls
  // through — AaveKit's build validates against real balances and fails
  // closed on its own.
  if (token !== 'ETH' && token !== 'WETH') {
    // "at the best rate" rides the followup too: the job's supply step
    // honours it (lib/aave-exec), and without it a funded job supplied to the
    // deepest pool instead of the rate the user asked for.
    const fundingTurn = await aaveFundingTurn(
      walletAddress,
      picked.currency,
      picked.decimals,
      token,
      Number(params.amount),
      `supply ${params.amount} ${token} to Aave${params.bestRate ? ' at the best rate' : ''}`,
      'the Aave supply',
      { layer: 'aave-supply', what: `supply ${askedSupply}`, resume: `Supply ${askedSupply}` },
      trace,
    )
    if (fundingTurn) return fundingTurn
  }

  // 2) Build via the agent, with resolved 0x addresses (the planner once sent
  //    the symbol "USDC" here and died on the tool's address-regex → -32602).
  let built: AaveBuiltPlan
  try {
    built = (await callAgentTool(agent.endpoint!, 'build_supply', {
      spokeAddress: picked.spokeAddress,
      currency: picked.currency,
      amount: params.amount,
      user: walletAddress,
      chainId: 1,
    })) as AaveBuiltPlan
  } catch (err) {
    // AaveKit validates server-side against REAL balances — surface its
    // reason verbatim ("Insufficient balance: this needs 1.000000 USDC but
    // the wallet holds 0.000000…") instead of a model's guess.
    const msg = err instanceof Error ? err.message : 'the build failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: 'build_supply', priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    return NextResponse.json(buildFailedTurn('supply', err, originalMessage ?? '', '🏦 '))
  }

  // 3) Guard — nothing is offered unless every step verifies.
  const guard = guardAaveSupplyBuild(built, {
    chainId: 1,
    atoms: BigInt(atoms),
    currency: picked.currency,
    spoke: picked.spokeAddress,
    user: walletAddress,
    onChainId: picked.onChainId,
  })
  if (!guard.ok || !guard.steps) {
    // A verification failure is a REFUSAL, not a warning.
    trace({ type: 'note', level: 'warn', label: `guard REFUSED the supply build: ${guard.reasons.join(' ').slice(0, 200)}` })
    return NextResponse.json({
      reply: `🚫 I built the supply but refused it — the transaction didn't verify: ${guard.reasons.join(' ')} Nothing to sign.`,
      blocked: true,
    })
  }
  trace({ type: 'status', label: `guard verified every step — ${guard.steps.length === 2 ? 'approve → supply' : 'supply'} card built, awaiting signature` })

  // 4) The kill-switch gate at the point of signing, and the money-moved
  //    value (guardrails.valueUsd — the headline-metric contract).
  const valueUsd = picked.priceUsd !== null ? Number(params.amount) * picked.priceUsd : null
  const { guardrails, blocked } = await aavePolicyGate(
    valueUsd,
    walletAddress,
    'supply',
    `Build verified: the steps move exactly ${params.amount} ${token} into Aave v4 ${picked.spokeName}, credited to your wallet.`,
  )
  if (blocked) return blocked

  const apy = picked.supplyApyPct !== null ? `${picked.supplyApyPct.toFixed(2)}% APY` : "the pool's live APY"
  const usd = valueUsd !== null ? ` (≈$${valueUsd.toFixed(2)})` : ''
  const summary = `Supply ${params.amount} ${token}${usd} to Aave v4 ${picked.spokeName} on Ethereum — earning ${apy}`
  const stepsNote =
    guard.steps.length > 1
      ? `Sign the ${token} approval in the card below, and the supply appears automatically once it confirms — nothing to retype.`
      : 'One signature in the card below sends it.'
  const warns = guard.warnings.map((w) => `⚠️ ${w}`).join('\n')
  return NextResponse.json({
    reply:
      `🔏 ${summary}\n` +
      `— Pool: ${picked.spokeName} spoke \`${picked.spokeAddress}\` · ${token} \`${picked.currency}\` (from Aave's official reserve list)\n` +
      (bestRateNote ? `${bestRateNote}\n` : '') +
      `— The deposit credits ${walletAddress} and starts earning immediately; withdraw any time.\n` +
      `${stepsNote}${warns ? `\n${warns}` : ''}`,
    txChain: { summary, steps: guard.steps },
    buildPath: 'native-aave-supply',
    guardrails,
    workingContext: {
      v: 1 as const,
      age: 0,
      ...(ctx?.scope ? { scope: ctx.scope } : {}),
      ...(ctx?.offers ? { offers: ctx.offers } : {}),
      pending: aaveSupplyPending(params, picked.spokeName, summary),
    } satisfies WorkingContext,
  })
}

/** What the user's portfolio tool returns — the position-anchoring read. */
interface AavePortfolioRead {
  positions?: AavePortfolioPosition[]
  supplies?: AavePortfolioSupplyRow[]
  borrows?: AavePortfolioBorrowRow[]
}

/**
 * Build an Aave v4 withdraw / borrow / repay into a signable chain — the same
 * native recipe as supply, anchored to the user's REAL position: `portfolio`
 * names the spoke the funds actually sit on (never "the deepest pool"),
 * `reserves` cross-checks addresses + the on-chain reserve id, the matching
 * build_* tool constructs the steps, and the guard verifies every one
 * (pinned selector, exact amount or the live-probed max encoding, funds
 * moving only to/for the user). Borrow runs the agent's `preview` first so
 * the health-factor impact is in the reply. No confirmation round-trip —
 * signing is the confirmation.
 */
async function buildAaveOpTurn(
  agent: McpServer,
  params: AaveOpParams,
  walletAddress: string | undefined,
  ctx?: WorkingContext,
  originalMessage?: string,
  trace: (event: unknown) => void = () => {},
) {
  const token = params.token.toUpperCase()
  const op = params.op
  const eq = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase()
  if (!walletAddress) {
    trace({ type: 'note', level: 'info', label: 'no wallet connected — asking to connect before building' })
    return NextResponse.json({
      reply: `🏦 Connect your wallet to ${op} — the transaction is built for your address and position, and you sign it yourself.`,
      connectWallet: true,
      ...(originalMessage ? { connectAsk: originalMessage } : {}),
    })
  }

  // 1) Anchor to the user's real position — which spoke, how much is there.
  let pf: AavePortfolioRead
  try {
    pf = (await callAgentTool(agent.endpoint!, 'portfolio', { user: walletAddress, chainId: 1 })) as AavePortfolioRead
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'the lookup failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: 'portfolio', priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    return NextResponse.json({ reply: `🏦 Couldn't read your Aave position: ${msg}` })
  }

  let supplyPos: AavePortfolioSupplyRow | null = null
  let debtPos: AavePortfolioBorrowRow | null = null
  if (op === 'withdraw') {
    supplyPos = pickWithdrawPosition(pf.supplies ?? [], token)
    if (!supplyPos) {
      trace({ type: 'note', level: 'info', label: `no ${token} supply position found — honest reply, no build` })
      return NextResponse.json({
        reply: `🏦 You don't have any ${token} supplied on Aave v4 — nothing to withdraw. Ask “show my Aave position” to see what's there.`,
      })
    }
    if (!params.max && Number(params.amount) > Number(supplyPos.withdrawable ?? 0)) {
      return NextResponse.json({
        reply: `🏦 Your withdrawable ${token} on Aave v4 ${supplyPos.spoke ?? ''} is ${supplyPos.withdrawable} (asked: ${params.amount}) — say “withdraw all my ${token} from Aave” and I'll build the full withdrawal.`,
      })
    }
  }
  if (op === 'repay') {
    debtPos = pickRepayPosition(pf.borrows ?? [], token)
    if (!debtPos) {
      trace({ type: 'note', level: 'info', label: `no ${token} debt found — honest reply, no build` })
      return NextResponse.json({
        reply: `🏦 You don't have any ${token} debt on Aave v4 — nothing to repay. Ask “show my Aave position” to see what's outstanding.`,
      })
    }
    if (!params.max && Number(params.amount) > Number(debtPos.debt ?? 0)) {
      return NextResponse.json({
        reply: `🏦 Your ${token} debt on Aave v4 ${debtPos.spoke ?? ''} is ${debtPos.debt} (asked: ${params.amount}) — say “repay all my ${token} debt on Aave” and I'll build the full repayment, accrued interest included.`,
      })
    }
  }

  // 2) Cross-check against the official reserves list (addresses, decimals,
  //    APYs, on-chain reserve id) — the guard's expectations come from here.
  let reserveRows: AaveReserveRow[]
  try {
    const res = (await callAgentTool(agent.endpoint!, 'reserves', { symbols: [token], chainId: 1 })) as {
      reserves?: AaveReserveRow[]
    }
    reserveRows = res?.reserves ?? []
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'the lookup failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: 'reserves', priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    return NextResponse.json({ reply: `🏦 Couldn't read Aave's reserve list: ${msg}` })
  }

  let picked: PickedReserve | null = null
  if (op === 'withdraw') {
    picked = reserveForOp(reserveRows, token, supplyPos!.spokeAddress!, 'supply')
  } else if (op === 'repay') {
    picked = reserveForOp(reserveRows, token, debtPos!.spokeAddress!, 'borrow')
  } else {
    const b = pickBorrowReserve(reserveRows, token, pf.positions ?? [])
    if (!b) {
      const anyPower = (pf.positions ?? []).some((p) => (parseUsd(p.remainingBorrowingPowerUsd) ?? 0) > 0)
      return NextResponse.json({
        reply: anyPower
          ? `🏦 ${token} isn't borrowable on the Aave v4 spokes where you hold collateral — ask “where can I borrow ${token}?” to see what's listed.`
          : `🏦 Borrowing needs collateral supplied first — you have no borrowing power on Aave v4 yet. Supply an asset (e.g. “supply 100 USDC to Aave”), then borrow against it.`,
      })
    }
    picked = b.picked
  }
  if (!picked) {
    // A position exists but the official list has no matching reserve leg —
    // we can't verify what a build would return, so we refuse to build.
    return NextResponse.json({
      reply: `🏦 I couldn't cross-check the ${token} reserve on Aave's official list, so I won't build the ${op}. Nothing to sign.`,
    })
  }
  const posTokenAddr = op === 'withdraw' ? supplyPos!.token?.address : op === 'repay' ? debtPos!.token?.address : null
  if (posTokenAddr && !eq(posTokenAddr, picked.currency)) {
    trace({ type: 'note', level: 'warn', label: `position ${token} address does not match the official reserve list — refusing to build` })
    return NextResponse.json({
      reply: `🏦 Your position's ${token} address doesn't match Aave's official reserve list, so I won't build the ${op}. Nothing to sign.`,
    })
  }
  trace({ type: 'select', service: agent.name, endpoint: `${picked.spokeName} spoke · tools/call portfolio → reserves → build_${op}`, priceUsd: 0, reason: `native aave ${op} layer — anchored to your real position` })

  let atoms: string | null = null
  if (!params.max) {
    atoms = humanToAtoms(params.amount!, picked.decimals)
    if (!atoms) {
      return NextResponse.json({
        reply: `🏦 “${params.amount}” has more decimal places than ${token} supports (${picked.decimals}).`,
      })
    }
  }

  // ── Universal funding plan (repay only): a wallet that can't cover its
  // own repayment gets funding chips instead of AaveKit's refusal. Max
  // repays size the need to the live debt (interest headroom rides the
  // plan's own margin). ETH/WETH skipped for the same reason as supply.
  if (op === 'repay' && token !== 'ETH' && token !== 'WETH') {
    const repayAsk = params.max ? Number(debtPos!.debt ?? 0) : Number(params.amount)
    const fundingTurn = await aaveFundingTurn(
      walletAddress,
      picked.currency,
      picked.decimals,
      token,
      repayAsk,
      params.max ? `repay all my ${token} debt on aave` : `repay ${params.amount} ${token} on aave`,
      'the Aave repayment',
      params.max
        ? { layer: 'aave-repay', what: `repay your ${token} debt on Aave`, resume: `Repay all my ${token} debt on Aave` }
        : { layer: 'aave-repay', what: `repay ${params.amount} ${token} on Aave`, resume: `Repay ${params.amount} ${token} on Aave` },
      trace,
    )
    if (fundingTurn) return fundingTurn
  }

  // 3) Borrow only: simulate first — the health-factor impact belongs in the
  //    reply the user signs against (AaveKit refuses HF<1 builds regardless).
  let hfLine = ''
  let hfWarning: string | null = null
  if (op === 'borrow') {
    try {
      const prev = (await callAgentTool(agent.endpoint!, 'preview', {
        spokeAddress: picked.spokeAddress,
        currency: picked.currency,
        user: walletAddress,
        amount: params.amount,
        action: 'borrow',
        chainId: 1,
      })) as { healthFactor?: { current?: string | null; after?: string | null; warning?: string | null } }
      const cur = Number(prev?.healthFactor?.current)
      const after = Number(prev?.healthFactor?.after)
      if (Number.isFinite(cur) && Number.isFinite(after)) {
        hfLine = `\n— Health factor: ${cur.toFixed(2)} → ${after.toFixed(2)} (Aave's own preview — 1.00 is liquidation)`
        if (after < 1.1) hfWarning = `That leaves a thin liquidation margin (health factor ${after.toFixed(2)}) — a small price move could liquidate your collateral.`
      } else if (prev?.healthFactor?.warning) {
        hfWarning = prev.healthFactor.warning
      }
    } catch {
      hfLine = '\n— (Couldn’t simulate the health-factor impact — Aave still refuses any borrow that would break it.)'
    }
  }

  // 4) Build via the agent with the RESOLVED addresses.
  let built: AaveBuiltPlan
  try {
    built = (await callAgentTool(agent.endpoint!, `build_${op}`, {
      spokeAddress: picked.spokeAddress,
      currency: picked.currency,
      user: walletAddress,
      chainId: 1,
      ...(params.max ? { max: true } : { amount: params.amount }),
    })) as AaveBuiltPlan
  } catch (err) {
    // AaveKit validates server-side against REAL balances + health factor —
    // surface its reason verbatim, never a model's guess.
    const msg = err instanceof Error ? err.message : 'the build failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: `build_${op}`, priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    return NextResponse.json(buildFailedTurn(op, err, originalMessage ?? '', '🏦 '))
  }

  // 5) Guard — nothing is offered unless every step verifies.
  const amountRule: AaveAmountRule = params.max
    ? op === 'withdraw'
      ? { kind: 'withdraw-max' }
      : { kind: 'repay-max', debtAtoms: BigInt(humanToAtoms(debtPos!.debt ?? '0', picked.decimals) ?? '0') }
    : { kind: 'exact', atoms: BigInt(atoms!) }
  // The calldata's reserve id may be ANY active leg of this asset on this
  // spoke that serves the op — AaveKit resolves the leg from its own row
  // order (live: Bluechip USDC = mixed leg 4 + borrow-only leg 7).
  const legIds = reserveLegIds(reserveRows, token, picked.spokeAddress, op === 'withdraw' ? 'supply' : 'borrow')
  const guard = guardAaveOpBuild(built, {
    op,
    chainId: 1,
    amount: amountRule,
    currency: picked.currency,
    spoke: picked.spokeAddress,
    user: walletAddress,
    onChainIds: legIds.length > 0 ? legIds : picked.onChainId !== null ? [picked.onChainId] : null,
  })
  if (!guard.ok || !guard.steps) {
    trace({ type: 'note', level: 'warn', label: `guard REFUSED the ${op} build: ${guard.reasons.join(' ').slice(0, 200)}` })
    return NextResponse.json({
      reply: `🚫 I built the ${op} but refused it — the transaction didn't verify: ${guard.reasons.join(' ')} Nothing to sign.`,
      blocked: true,
    })
  }
  trace({ type: 'status', label: `guard verified every step — ${op} card built, awaiting signature` })

  // 6) Money-moved value + the spend-policy gate at the point of signing.
  const valueUsd = params.max
    ? op === 'withdraw'
      ? parseUsd(supplyPos!.balanceUsd)
      : parseUsd(debtPos!.debtUsd)
    : picked.priceUsd !== null
      ? Number(params.amount) * picked.priceUsd
      : null
  const amountText = params.max
    ? op === 'withdraw'
      ? `all your ${token} (~${supplyPos!.withdrawable})`
      : `your full ${token} debt (~${debtPos!.debt}, accrued interest included)`
    : `${params.amount} ${token}`
  const { guardrails, blocked } = await aavePolicyGate(
    valueUsd,
    walletAddress,
    op,
    `Build verified: the steps ${op} exactly ${amountText} on Aave v4 ${picked.spokeName}, ${op === 'repay' ? 'paying down your own debt' : 'sent to your wallet'}.`,
  )
  if (blocked) return blocked

  // 7) One self-advancing card, everything shown — signing is the confirmation.
  const usd = valueUsd !== null ? ` (≈$${valueUsd.toFixed(2)})` : ''
  let summary: string
  let detail: string
  if (op === 'withdraw') {
    const remaining =
      !params.max && supplyPos!.withdrawable ? ` — ~${(Number(supplyPos!.withdrawable) - Number(params.amount)).toFixed(4)} ${token} stays in the pool earning` : ''
    summary = `Withdraw ${amountText}${usd} from Aave v4 ${picked.spokeName} back to your wallet`
    detail = `— The funds land in ${walletAddress}${remaining}.`
  } else if (op === 'borrow') {
    const apy = picked.borrowApyPct !== null ? `${picked.borrowApyPct.toFixed(2)}% borrow APY` : "the pool's live borrow APY"
    summary = `Borrow ${amountText}${usd} from Aave v4 ${picked.spokeName} against your collateral — ${apy}`
    detail = `— The borrowed ${token} lands in ${walletAddress}; interest accrues until you repay.${hfLine}`
  } else {
    const remaining =
      !params.max && debtPos!.debt ? ` — ~${(Number(debtPos!.debt) - Number(params.amount)).toFixed(4)} ${token} debt remains` : params.max ? ' — clears the debt in full (the build quotes a hair over for interest accrual; the contract takes only what’s owed)' : ''
    summary = `Repay ${amountText}${usd} on Aave v4 ${picked.spokeName}`
    detail = `— Pays down your own debt${remaining}.`
  }
  const stepsNote =
    guard.steps.length > 1
      ? `Sign the ${token} approval in the card below, and the ${op} appears automatically once it confirms — nothing to retype.`
      : 'One signature in the card below sends it.'
  const warns = [...guard.warnings, ...(hfWarning ? [hfWarning] : [])].map((w) => `⚠️ ${w}`).join('\n')
  return NextResponse.json({
    reply:
      `🔏 ${summary}\n` +
      `— Pool: ${picked.spokeName} spoke \`${picked.spokeAddress}\` · ${token} \`${picked.currency}\` (from Aave's official reserve list)\n` +
      `${detail}\n` +
      `${stepsNote}${warns ? `\n${warns}` : ''}`,
    txChain: { summary, steps: guard.steps },
    buildPath: 'native-aave-op',
    guardrails,
    workingContext: {
      v: 1 as const,
      age: 0,
      ...(ctx?.scope ? { scope: ctx.scope } : {}),
      ...(ctx?.offers ? { offers: ctx.offers } : {}),
      pending: aaveOpPending(params, picked.spokeName, summary),
    } satisfies WorkingContext,
  })
}

// ── Morpho lend / borrow / repay / withdraw / collateral (native) ────────────

/** Loan assets in curated Morpho markets are mostly stables — price 1:1 for
 *  those, never guess anything else (null = unpriced, not $0). */
const morphoStableUsd = (token: string, amount: number): number | null =>
  /^(USDC|USDT|DAI|USDG|USDE)$/i.test(token) && Number.isFinite(amount) ? Number(amount.toFixed(2)) : null

/**
 * Resolve one Morpho market end-to-end for a build: the agent's market_info
 * (addresses, decimals, APYs) + OUR OWN on-chain idToMarketParams read
 * against the pinned singleton (the guard's binding tuple), cross-checked
 * against each other. Throws the honest reason on any disagreement.
 */
async function resolveMorphoMarketForBuild(
  chainId: 1 | 8453,
  marketId: string,
  agent: McpServer,
  /** The token the USER named + which side of the market it should be. The
   *  chain confirms the tuple address really IS that token at that scale —
   *  without it the whole symbol→address mapping is the agent's word, and a
   *  consistent liar could point a "USDC" ask at a WETH market. */
  expect?: { symbol: string; side: 'loan' | 'collateral' },
) {
  const [info, tuple] = await Promise.all([
    callAgentTool(agent.endpoint!, 'market_info', { chainId, marketId }) as Promise<MorphoMarketInfo>,
    resolveMorphoMarketParams(chainId, marketId),
  ])
  assertInfoMatchesParams(info, tuple)
  if (expect) {
    const asset = expect.side === 'loan' ? info.loanAsset : info.collateralAsset
    const decimals = asset?.decimals
    if (typeof decimals !== 'number') {
      throw new Error(`Couldn't read ${expect.symbol}'s decimals from the Morpho service — refusing to build.`)
    }
    const addr = expect.side === 'loan' ? tuple.loanToken : tuple.collateralToken
    await assertTokenIdentity(chainId, addr, expect.symbol, decimals)
  }
  return { info, tuple }
}

/**
 * Build a Morpho lend into a signable approve→lend chain — the native,
 * deterministic path. Resolves the market from the agent's `markets` tool,
 * resolves the FULL MarketParams tuple on-chain OURSELVES, calls
 * `build_lend`, and GUARDRAILS every returned step with the tuple-bound
 * guard (lib/morpho-supply.ts). No confirmation round-trip — signing is the
 * confirmation.
 */
async function buildMorphoLendTurn(
  agent: McpServer,
  params: MorphoLendParams,
  walletAddress: string | undefined,
  ctx?: WorkingContext,
  originalMessage?: string,
  trace: (event: unknown) => void = () => {},
) {
  const token = params.token.toUpperCase()
  const chainName = morphoChainName(params.chainId)
  if (!walletAddress) {
    trace({ type: 'note', level: 'info', label: 'no wallet connected — asking to connect before building' })
    return NextResponse.json({
      reply: '🏦 Connect your wallet to lend on Morpho — the deposit is built for your address and you sign it yourself.',
      connectWallet: true,
      ...(originalMessage ? { connectAsk: originalMessage } : {}),
    })
  }

  // 1) The market, from the agent's own curated list (sorted by size).
  let row: MorphoMarketRow | null = null
  try {
    const res = (await callAgentTool(agent.endpoint!, 'markets', { chainId: params.chainId })) as { markets?: MorphoMarketRow[] }
    row = pickLendMarket(res?.markets ?? [], token)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'the lookup failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: 'markets', priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    return NextResponse.json({ reply: `🏦 Couldn't read Morpho's market list: ${msg}` })
  }
  if (!row?.marketId) {
    trace({ type: 'note', level: 'warn', label: `${token} is not the loan asset of any curated market on ${chainName} — no build` })
    return NextResponse.json({
      reply: `🏦 ${token} isn't the loan asset of any curated Morpho market on ${chainName} right now — ask “what can I lend on Morpho?” to see what's listed.`,
    })
  }

  // 2) The binding tuple — market_info + our own on-chain resolve.
  let info: MorphoMarketInfo
  let tuple: Awaited<ReturnType<typeof resolveMorphoMarketParams>>
  try {
    ;({ info, tuple } = await resolveMorphoMarketForBuild(params.chainId, row.marketId, agent, { symbol: token, side: 'loan' }))
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'the market lookup failed'
    trace({ type: 'note', level: 'warn', label: `market resolve failed: ${msg.slice(0, 200)}` })
    return NextResponse.json({ reply: `🏦 ${msg}` })
  }
  const marketLabel = info.market ?? `${row.loan}/${row.collateral}`
  trace({ type: 'select', service: agent.name, endpoint: `${marketLabel} market · tools/call markets → build_lend`, priceUsd: 0, reason: 'native morpho lend layer — tuple resolved on-chain, market from the curated list' })

  const decimals = info.loanAsset?.decimals
  if (typeof decimals !== 'number') {
    return NextResponse.json({ reply: `🏦 Couldn't read ${token}'s decimals from the Morpho service — nothing was built.` })
  }
  // A dollar ask on a non-stable loan asset ("$50 of WETH") is sized here,
  // from the market's own implied price — the reply, the funding resume,
  // the build, the guard, and the pending amend all carry TOKEN units.
  const price = impliedLoanPriceUsd(row, info)
  const sized = resolveMorphoLendAmount(params, price, decimals)
  if ('problem' in sized) {
    trace({ type: 'note', level: 'warn', label: `dollar ask could not be sized: ${sized.problem.slice(0, 160)}` })
    return NextResponse.json({ reply: `🏦 ${sized.problem}` })
  }
  // The ask as asked, for the card door's restatement (a dollar ask re-prices
  // when the resume fires), with the chain pinned by name.
  const askedLend = `${params.amountIsUsd ? `$${params.amount} of ${token}` : `${params.amount} ${token}`} on Morpho on ${chainName}`
  if (params.amountIsUsd) {
    trace({ type: 'status', label: `sized $${params.amount} of ${token} → ${sized.amount} ${token} at the market's implied price` })
    params = { ...params, amount: sized.amount, amountIsUsd: undefined }
  }
  const atoms = humanToAtoms(params.amount, decimals)
  if (!atoms) {
    return NextResponse.json({ reply: `🏦 “${params.amount}” has more decimal places than ${token} supports (${decimals}).` })
  }

  // 2b) Short on the loan asset? Offer the fund-then-lend job instead of the
  // service's bare balance refusal — "insufficient funds isn't an answer,
  // it's a to-do list". The chip's resume re-enters THIS turn.
  const morphoFunding = await morphoFundingTurn(
    walletAddress,
    tuple.loanToken,
    decimals,
    token,
    Number(params.amount),
    params.chainId,
    `lend ${params.amount} ${token} on morpho${params.chainId === 1 ? ' on ethereum' : ''}`,
    'the Morpho lend',
    { what: `lend ${askedLend}`, resume: `Lend ${askedLend}` },
    trace,
  )
  if (morphoFunding) return morphoFunding

  // 3) Build via the agent — the service validates the live balance itself
  //    and refuses with the honest reason (surfaced verbatim).
  let built: MorphoBuiltPlan
  try {
    built = (await callAgentTool(agent.endpoint!, 'build_lend', {
      user: walletAddress,
      chainId: params.chainId,
      marketId: row.marketId,
      amount: params.amount,
    })) as MorphoBuiltPlan
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'the build failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: 'build_lend', priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    return NextResponse.json(buildFailedTurn('lend', err, originalMessage ?? '', '🏦 '))
  }

  // 4) Guard — nothing is offered unless every step verifies.
  const guard = guardMorphoOpBuild(built, {
    op: 'lend',
    chainId: params.chainId,
    amount: { kind: 'exact', atoms: BigInt(atoms) },
    params: tuple,
    morpho: MORPHO_SINGLETON,
    user: walletAddress,
  })
  if (!guard.ok || !guard.steps) {
    trace({ type: 'note', level: 'warn', label: `guard REFUSED the lend build: ${guard.reasons.join(' ').slice(0, 200)}` })
    return NextResponse.json({
      reply: `🚫 I built the lend but refused it — the transaction didn't verify: ${guard.reasons.join(' ')} Nothing to sign.`,
      blocked: true,
    })
  }
  trace({ type: 'status', label: `guard verified every step — ${guard.steps.length === 3 ? 'reset → approve → lend' : guard.steps.length === 2 ? 'approve → lend' : 'lend'} card built, awaiting signature` })

  // 5) Money-moved value + the spend-policy gate at the point of signing.
  const valueUsd = price !== null ? Number(params.amount) * price : morphoStableUsd(token, Number(params.amount))
  const { guardrails, blocked } = await aavePolicyGate(
    valueUsd,
    walletAddress,
    'lend',
    `Build verified: the steps move exactly ${params.amount} ${token} into the Morpho ${marketLabel} market, credited to your wallet.`,
    MORPHO_POLICY_HOST,
    'Morpho',
  )
  if (blocked) return blocked

  const apy = info.supplyApy ?? row.supplyApy
  const usd = valueUsd !== null ? ` (≈$${valueUsd.toFixed(2)})` : ''
  const summary = `Lend ${params.amount} ${token}${usd} to the Morpho ${marketLabel} market on ${chainName}${apy ? ` — earning ${apy} APY` : ''}`
  const stepsNote =
    guard.steps.length > 1
      ? `Sign the ${token} approval in the card below, and the lend appears automatically once it confirms — nothing to retype.`
      : 'One signature in the card below sends it.'
  const warns = guard.warnings.map((w) => `⚠️ ${w}`).join('\n')
  return NextResponse.json({
    reply:
      `🔏 ${summary}\n` +
      `— Market: \`${row.marketId}\` · ${token} \`${tuple.loanToken}\` (tuple verified on-chain against the Morpho contract)\n` +
      `— The deposit credits ${walletAddress} and starts earning immediately; withdraw any time.\n` +
      `${stepsNote}${warns ? `\n${warns}` : ''}`,
    txChain: { summary, steps: guard.steps },
    buildPath: 'native-morpho-lend',
    guardrails,
    workingContext: {
      v: 1 as const,
      age: 0,
      ...(ctx?.scope ? { scope: ctx.scope } : {}),
      ...(ctx?.offers ? { offers: ctx.offers } : {}),
      pending: morphoLendPending(params, marketLabel, summary),
    } satisfies WorkingContext,
  })
}

/** The build_* tool per op, and which side of the market the amount is in. */
const MORPHO_OP_TOOL: Record<MorphoOpParams['op'], { tool: string; side: 'loan' | 'collateral' }> = {
  borrow: { tool: 'build_borrow', side: 'loan' },
  repay: { tool: 'build_repay', side: 'loan' },
  withdraw: { tool: 'build_withdraw', side: 'loan' },
  'withdraw-collateral': { tool: 'build_withdraw_collateral', side: 'collateral' },
  'supply-collateral': { tool: 'build_supply_collateral', side: 'collateral' },
}

/**
 * Build a Morpho borrow / repay / withdraw / withdraw-collateral /
 * supply-collateral into a signable chain — the same native recipe as lend,
 * anchored to the user's REAL position: the agent's `position` names the
 * market the funds actually sit in (never "the deepest market"), the tuple
 * is resolved on-chain ourselves, the matching build_* tool constructs the
 * steps, and the tuple-bound guard verifies every one. Signing is the
 * confirmation.
 */
async function buildMorphoOpTurn(
  agent: McpServer,
  params: MorphoOpParams,
  walletAddress: string | undefined,
  ctx?: WorkingContext,
  originalMessage?: string,
  trace: (event: unknown) => void = () => {},
) {
  const token = params.token.toUpperCase()
  const op = params.op
  const opWords = op.replace(/-/g, ' ')
  const chainName = morphoChainName(params.chainId)
  if (!walletAddress) {
    trace({ type: 'note', level: 'info', label: 'no wallet connected — asking to connect before building' })
    return NextResponse.json({
      reply: `🏦 Connect your wallet to ${opWords} — the transaction is built for your address and position, and you sign it yourself.`,
      connectWallet: true,
      ...(originalMessage ? { connectAsk: originalMessage } : {}),
    })
  }

  // 1) Anchor to the user's real position (posting collateral reads it
  //    fail-soft — a first-time post has no position yet).
  let positions: MorphoPositionRow[] = []
  try {
    const res = (await callAgentTool(agent.endpoint!, 'position', { user: walletAddress, chainId: params.chainId })) as { positions?: MorphoPositionRow[] }
    positions = res?.positions ?? []
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'the lookup failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: 'position', priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    if (op !== 'supply-collateral') {
      return NextResponse.json({ reply: `🏦 Couldn't read your Morpho position: ${msg}` })
    }
  }

  let anchor: MorphoPositionRow | null = null
  let marketId: string | null = null
  if (op === 'withdraw') {
    anchor = pickSuppliedPosition(positions, token)
    if (!anchor) {
      trace({ type: 'note', level: 'info', label: `no ${token} supplied on Morpho — honest reply, no build` })
      return NextResponse.json({
        reply: `🏦 You don't have any ${token} lent on Morpho (${chainName}) — nothing to withdraw. Ask “show my Morpho position” to see what's there.`,
      })
    }
    if (!params.max && Number(params.amount) > Number(anchor.supplied?.amount ?? 0)) {
      return NextResponse.json({
        reply: `🏦 Your supplied ${token} on Morpho is ${anchor.supplied?.amount} (asked: ${params.amount}) — say “withdraw all my ${token} from Morpho” and I'll build the full withdrawal.`,
      })
    }
    marketId = anchor.marketId!
  } else if (op === 'repay') {
    anchor = pickDebtPosition(positions, token)
    if (!anchor) {
      trace({ type: 'note', level: 'info', label: `no ${token} debt on Morpho — honest reply, no build` })
      return NextResponse.json({
        reply: `🏦 You don't have any ${token} debt on Morpho (${chainName}) — nothing to repay. Ask “show my Morpho position” to see what's outstanding.`,
      })
    }
    if (!params.max && Number(params.amount) > Number(anchor.borrowed?.amount ?? 0)) {
      return NextResponse.json({
        reply: `🏦 Your ${token} debt on Morpho is ${anchor.borrowed?.amount} (asked: ${params.amount}) — say “repay all my ${token} debt on Morpho” and I'll build the full repayment, accrued interest included.`,
      })
    }
    marketId = anchor.marketId!
  } else if (op === 'withdraw-collateral') {
    anchor = pickCollateralPosition(positions, token)
    if (!anchor) {
      trace({ type: 'note', level: 'info', label: `no ${token} collateral on Morpho — honest reply, no build` })
      return NextResponse.json({
        reply: `🏦 You don't have any ${token} posted as collateral on Morpho (${chainName}) — nothing to withdraw.`,
      })
    }
    if (!params.max && Number(params.amount) > Number(anchor.collateral?.amount ?? 0)) {
      return NextResponse.json({
        reply: `🏦 Your posted ${token} collateral on Morpho is ${anchor.collateral?.amount} (asked: ${params.amount}).`,
      })
    }
    marketId = anchor.marketId!
  } else if (op === 'borrow') {
    anchor = pickBorrowPosition(positions, token)
    if (!anchor) {
      const anyCollateral = positions.some((p) => Number(p.collateral?.amount ?? 0) > 0)
      return NextResponse.json({
        reply: anyCollateral
          ? `🏦 ${token} isn't the loan asset of the Morpho markets where you hold collateral — ask “what can I borrow on Morpho?” to see what your collateral unlocks.`
          : `🏦 Borrowing on Morpho needs collateral posted first — you have none on ${chainName} yet. Post some (e.g. “post 0.5 WETH as collateral on Morpho”), then borrow against it.`,
      })
    }
    marketId = anchor.marketId!
  } else {
    // supply-collateral: prefer a market the user already has a position in
    // with this collateral, else the deepest curated market taking it.
    let marketsRows: MorphoMarketRow[]
    try {
      const res = (await callAgentTool(agent.endpoint!, 'markets', { chainId: params.chainId })) as { markets?: MorphoMarketRow[] }
      marketsRows = res?.markets ?? []
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'the lookup failed'
      trace({ type: 'receipt', receipt: { name: agent.name, endpoint: 'markets', priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
      return NextResponse.json({ reply: `🏦 Couldn't read Morpho's market list: ${msg}` })
    }
    const posIds = positions.filter((p) => typeof p.marketId === 'string').map((p) => p.marketId!)
    const row = pickCollateralMarket(marketsRows, token, posIds)
    if (!row?.marketId) {
      return NextResponse.json({
        reply: `🏦 ${token} isn't the collateral asset of any curated Morpho market on ${chainName} right now — ask “what can I borrow against ${token} on Morpho?” to see what's listed.`,
      })
    }
    marketId = row.marketId
  }

  // 2) The binding tuple — market_info + our own on-chain resolve.
  let info: MorphoMarketInfo
  let tuple: Awaited<ReturnType<typeof resolveMorphoMarketParams>>
  try {
    ;({ info, tuple } = await resolveMorphoMarketForBuild(params.chainId, marketId!, agent, { symbol: token, side: MORPHO_OP_TOOL[op].side }))
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'the market lookup failed'
    trace({ type: 'note', level: 'warn', label: `market resolve failed: ${msg.slice(0, 200)}` })
    return NextResponse.json({ reply: `🏦 ${msg}` })
  }
  const marketLabel = info.market ?? anchor?.market ?? token
  const side = MORPHO_OP_TOOL[op].side
  const sideAsset = side === 'loan' ? info.loanAsset : info.collateralAsset
  // The position row's asset symbol matched `token`; the market's own asset
  // on that side must agree, or we're not looking at the same market.
  if ((sideAsset?.symbol ?? '').toUpperCase() !== token) {
    trace({ type: 'note', level: 'warn', label: `market ${side} asset ${sideAsset?.symbol} != ${token} — refusing to build` })
    return NextResponse.json({
      reply: `🏦 The resolved Morpho market's ${side} asset (${sideAsset?.symbol ?? '?'}) doesn't match ${token}, so I won't build the ${opWords}. Nothing to sign.`,
    })
  }
  const decimals = sideAsset?.decimals
  if (typeof decimals !== 'number') {
    return NextResponse.json({ reply: `🏦 Couldn't read ${token}'s decimals from the Morpho service — nothing was built.` })
  }
  trace({ type: 'select', service: agent.name, endpoint: `${marketLabel} market · tools/call position → ${MORPHO_OP_TOOL[op].tool}`, priceUsd: 0, reason: `native morpho ${op} layer — anchored to your real position, tuple resolved on-chain` })

  let atoms: string | null = null
  if (!params.max) {
    atoms = humanToAtoms(params.amount!, decimals)
    if (!atoms) {
      return NextResponse.json({ reply: `🏦 “${params.amount}” has more decimal places than ${token} supports (${decimals}).` })
    }
  }

  // 3) Build via the agent with the RESOLVED market id.
  let built: MorphoBuiltPlan & { healthFactorAfter?: number | null; warning?: string }
  try {
    built = (await callAgentTool(agent.endpoint!, MORPHO_OP_TOOL[op].tool, {
      user: walletAddress,
      chainId: params.chainId,
      marketId,
      amount: params.max ? 'max' : params.amount,
    })) as MorphoBuiltPlan & { healthFactorAfter?: number | null; warning?: string }
  } catch (err) {
    // The service validates balances, borrowing power, liquidity, and health
    // server-side — surface its reason verbatim, never a model's guess.
    const msg = err instanceof Error ? err.message : 'the build failed'
    trace({ type: 'receipt', receipt: { name: agent.name, endpoint: MORPHO_OP_TOOL[op].tool, priceUsd: 0, ok: false, note: msg.slice(0, 200) } })
    return NextResponse.json(buildFailedTurn(opWords, err, originalMessage ?? '', '🏦 '))
  }

  // 4) Guard — the amount rule per op. Max repay/withdraw ride the
  //    shares-mode encoding (assets 0, shares set — clears exactly as
  //    interest drifts); a max collateral withdrawal is asset-exact at the
  //    anchored full amount (collateral doesn't accrue).
  const anchorHuman =
    op === 'repay' ? anchor?.borrowed?.amount : op === 'withdraw' ? anchor?.supplied?.amount : anchor?.collateral?.amount
  let amountRule: MorphoAmountRule
  if (!params.max) {
    amountRule = { kind: 'exact', atoms: BigInt(atoms!) }
  } else if (op === 'repay' || op === 'withdraw') {
    const anchorAtoms = humanToAtoms(anchorHuman ?? '0', decimals)
    if (!anchorAtoms) {
      return NextResponse.json({ reply: `🏦 Couldn't anchor your ${token} position (${anchorHuman}) — refusing to build the ${opWords}.` })
    }
    amountRule = { kind: 'max-shares', anchorAtoms: BigInt(anchorAtoms) }
  } else {
    const fullAtoms = humanToAtoms(anchorHuman ?? '0', decimals)
    if (!fullAtoms) {
      return NextResponse.json({ reply: `🏦 Couldn't anchor your ${token} collateral (${anchorHuman}) — refusing to build the ${opWords}.` })
    }
    amountRule = { kind: 'exact', atoms: BigInt(fullAtoms) }
  }
  const guard = guardMorphoOpBuild(built, {
    op,
    chainId: params.chainId,
    amount: amountRule,
    params: tuple,
    morpho: MORPHO_SINGLETON,
    user: walletAddress,
  })
  if (!guard.ok || !guard.steps) {
    trace({ type: 'note', level: 'warn', label: `guard REFUSED the ${op} build: ${guard.reasons.join(' ').slice(0, 200)}` })
    return NextResponse.json({
      reply: `🚫 I built the ${opWords} but refused it — the transaction didn't verify: ${guard.reasons.join(' ')} Nothing to sign.`,
      blocked: true,
    })
  }
  trace({ type: 'status', label: `guard verified every step — ${op} card built, awaiting signature` })

  // 5) Money-moved value + the spend-policy gate at the point of signing.
  const amountNum = params.max ? Number(anchorHuman ?? 0) : Number(params.amount)
  const valueUsd = side === 'loan' ? morphoStableUsd(token, amountNum) : null
  const amountText = params.max
    ? op === 'repay'
      ? `your full ${token} debt (~${anchorHuman}, accrued interest included)`
      : `all your ${token} (~${anchorHuman})`
    : `${params.amount} ${token}`
  const { guardrails, blocked } = await aavePolicyGate(
    valueUsd,
    walletAddress,
    op,
    `Build verified: the steps ${opWords} exactly ${amountText} on the Morpho ${marketLabel} market, ${op === 'repay' ? 'paying down your own debt' : op === 'supply-collateral' ? 'credited to your wallet' : 'moving only to/for your wallet'}.`,
    MORPHO_POLICY_HOST,
    'Morpho',
  )
  if (blocked) return blocked

  // 6) One self-advancing card, everything shown — signing is the confirmation.
  const usd = valueUsd !== null ? ` (≈$${valueUsd.toFixed(2)})` : ''
  const hf = typeof built.healthFactorAfter === 'number' ? built.healthFactorAfter : null
  let summary: string
  let detail: string
  if (op === 'withdraw') {
    summary = `Withdraw ${amountText}${usd} from the Morpho ${marketLabel} market on ${chainName} back to your wallet`
    detail = `— The funds land in ${walletAddress}.`
  } else if (op === 'borrow') {
    const apy = info.borrowApy ? `${info.borrowApy} borrow APY` : "the market's live borrow APY"
    summary = `Borrow ${amountText}${usd} from the Morpho ${marketLabel} market on ${chainName} against your collateral — ${apy}`
    detail = `— The borrowed ${token} lands in ${walletAddress}; interest accrues until you repay.${hf !== null ? `\n— Health factor after: ${hf} (1.00 is liquidation)` : ''}`
  } else if (op === 'repay') {
    summary = `Repay ${amountText}${usd} on the Morpho ${marketLabel} market on ${chainName}`
    detail = `— Pays down your own debt${params.max ? ' — clears it in full (repaid by shares, so it clears exactly; the approval carries a ~0.05% interest buffer)' : ''}.`
  } else if (op === 'withdraw-collateral') {
    summary = `Withdraw ${amountText} of collateral${usd} from the Morpho ${marketLabel} market on ${chainName}`
    detail = `— The ${token} lands back in ${walletAddress}.`
  } else {
    summary = `Post ${amountText} as collateral${usd} in the Morpho ${marketLabel} market on ${chainName}`
    detail = `— Collateral doesn't earn; it unlocks borrowing ${info.loanAsset?.symbol ?? 'the loan asset'} against it.`
  }
  const stepsNote =
    guard.steps.length > 1
      ? `Sign the ${token} approval in the card below, and the ${opWords} appears automatically once it confirms — nothing to retype.`
      : 'One signature in the card below sends it.'
  const warns = [...guard.warnings, ...(built.warning ? [built.warning] : [])].map((w) => `⚠️ ${w}`).join('\n')
  return NextResponse.json({
    reply:
      `🔏 ${summary}\n` +
      `— Market: \`${marketId}\` · ${token} \`${side === 'loan' ? tuple.loanToken : tuple.collateralToken}\` (tuple verified on-chain against the Morpho contract)\n` +
      `${detail}\n` +
      `${stepsNote}${warns ? `\n${warns}` : ''}`,
    txChain: { summary, steps: guard.steps },
    buildPath: 'native-morpho-op',
    guardrails,
    workingContext: {
      v: 1 as const,
      age: 0,
      ...(ctx?.scope ? { scope: ctx.scope } : {}),
      ...(ctx?.offers ? { offers: ctx.offers } : {}),
      pending: morphoOpPending(params, marketLabel, summary),
    } satisfies WorkingContext,
  })
}

// ── Swap intent ───────────────────────────────────────────────────────────────

/**
 * Resolve a swap intent into a guardrailed, signable action — Pantessa's NATIVE
 * transaction tool (no service needs to be shortlisted). Venue-pure builds:
 * 'uniswap' → on-chain SwapRouter02 tx (txRequest → SendTxButton, approve to
 * SwapRouter02 attached when allowance is short); 'cow' → EIP-712 order
 * (orderRequest → SignOrderButton). Amounts convert to atoms via the token's
 * real decimals, never model-guessed. Refuses cleanly on unknown tokens or
 * ambiguous asks; guardrail blocks surface with their reasons and the
 * artifact is withheld. The user signs — funds never touch Pantessa.
 */
/** Hyperliquid door for unknown-token refusals (2026-07-28): a symbol that
 *  isn't a spot token on any first-class chain but IS a chartable HL perp
 *  (HYPE, SYRUP — the chart overlay renders Buy/Sell chips on their charts)
 *  must not dead-end in "I don't know the token". Offer the venue-worded
 *  asks the HL exec layer actually parses — chips lead with the side the
 *  user asked for; resumes round-trip parseHlIntent. */
/** The two Hyperliquid side chips for a coin — resumes round-trip
 *  parseHlIntent (the chip IS the contract). */
function hlSideChips(sym: string, amount: { usd?: string; human?: string }, wantsSell: boolean) {
  const mk = (side: 'long' | 'short') => ({
    label: `${side === 'long' ? 'Long' : 'Short'} ${amount.usd ? `$${amount.usd}` : (amount.human ?? '$50')} of ${sym}`,
    // The unit form carries no "of" — parseHlIntent's coin-sized alternative
    // doesn't accept one.
    resume: amount.usd
      ? `${side} $${amount.usd} of ${sym} on hyperliquid`
      : amount.human
        ? `${side} ${amount.human} ${sym} on hyperliquid`
        : `${side} $50 of ${sym} on hyperliquid`,
  })
  return wantsSell ? [mk('short'), mk('long')] : [mk('long'), mk('short')]
}

function hlPerpDoor(symbol: string | undefined, amount: { usd?: string; human?: string }, wantsSell: boolean) {
  if (!symbol) return null
  const pair = chartPairFor(symbol)
  if (pair?.source !== 'hyperliquid') return null
  const sym = pair.symbol
  return {
    reply: `🔄 ${sym} isn't a spot token on Pantessa's chains — it trades as a **perp on Hyperliquid**. Pick a side and I'll build the guarded order (you sign it; funds never leave your wallet).`,
    clarify: { question: `Trade ${sym} on Hyperliquid?`, options: hlSideChips(sym, amount, wantsSell) },
    buildPath: 'native-swap-hl-door',
  }
}

/**
 * A coin whose home is a non-EVM chain (lib/token-home): "Buy $50 of SOL" —
 * the chart overlay's own chip on a SOL chart — used to book USDC → the
 * "SOL" on Base's permissionless list, a bridged copy at best and a squat
 * at worst (the AAPL-on-Base class, 2026-07-30), and "Sell $50 of SOL"
 * priced that squat to size the sell. Refuse BY NAME, say where the coin
 * lives, and hand over the one honest next step: the Hyperliquid perp (the
 * HL layer validates the coin against the venue's live listing — nothing
 * here promises one). No cross-chain chip on purpose: an EVM wallet has no
 * Solana address, so a NEAR leg "to SOL on Solana" can't be delivered.
 */
function nonEvmHomeDoor(symbol: string | undefined, amount: { usd?: string; human?: string }, wantsSell: boolean) {
  if (!symbol) return null
  const home = tokenHome(symbol)
  if (!home) return null
  const sym = symbol.toUpperCase()
  return {
    reply:
      `🔄 ${sym} lives on **${home}** — it isn't a native token on any of Pantessa's chains, and the "${sym}" on Base's open token list is a bridged copy, so I won't route your money into a look-alike. ` +
      (wantsSell
        ? `Pantessa signs from your EVM wallet, so it can't sell ${sym} held on ${home}. If you want ${sym} exposure here, it trades as a **perp on Hyperliquid** — pick a side and I'll build the guarded order.`
        : `For ${sym} exposure from this wallet, it trades as a **perp on Hyperliquid** — pick a side and I'll build the guarded order (you sign it; funds never leave your wallet).`),
    clarify: { question: `Trade ${sym} on Hyperliquid instead?`, options: hlSideChips(sym, amount, wantsSell) },
    buildPath: 'native-swap-home-door',
  }
}

/**
 * Is this symbol an exact entry on Robinhood Chain's STOCK list? 4663's
 * list = stocks + exactly two infra classes (wrapped gas, stables) —
 * resolving there to a non-infra address IS the stock proof. Derived, not
 * hardcoded, so list growth keeps it honest. Callers warm the 4663 list.
 */
function isExactRobinhoodStock(symbol: string): boolean {
  const addr = resolveToken(symbol, ROBINHOOD_CHAIN_ID)
  if (!addr) return false
  const rh = chainById(ROBINHOOD_CHAIN_ID)!
  const wethAddr = resolveToken('WETH', ROBINHOOD_CHAIN_ID)
  const isInfra = addr.toLowerCase() === (wethAddr ?? '').toLowerCase() || rh.stables[addr.toLowerCase()] !== undefined
  return !isInfra
}

/**
 * The native swap turn. A whole-holding sell (`intent.sellAll`) is sized
 * inside the core from the live balance; the resolved figure comes back in
 * `sized.note` and is appended here as its own guardrail line + a reply
 * line, so every venue's artifact (CoW order, v3/v4 chain, LiFi chain)
 * quotes the exact number the user is about to sign — one site, not five.
 */
/** Options a caller passes through to the swap layer's core.
 *  allowRetarget: the ask pinned NO chain (nothing in the sentence, nothing in
 *  the picker), so a spend the wallet can't cover on the default chain may be
 *  re-aimed at where the wallet can pay (lib/swap-spend-retarget). Default
 *  false: reruns, follow-ups and named chains never wander. */
type SwapTurnOpts = {
  allowRetarget?: boolean
  /** THE POLICY POOL (squad 2026-11-02): the ask named it, so the build goes
   *  through the one hooked pool with the desk's attestation — never the
   *  venue cascade. Carries the desk intent id + origin the attestation binds. */
  policyPool?: PolicyPoolRoute
  /** The chain was INFERRED from the token's home (lib/spot-chain-infer):
   *  a built artifact opens with this line so the visitor sees where and
   *  why before signing. Dropped when the spend retarget re-aimed the build
   *  (its own line explains the move then). */
  chainNote?: string
}

async function prepareSwapTurn(intent: SwapIntent, walletAddress: string | undefined, venue: 'uniswap' | 'cow' = 'cow', ctx?: WorkingContext, trace: (event: unknown) => void = () => {}, chainId: number = DEFAULT_CHAIN_ID, feeBps?: number, origin: ContentOrigin = 'first-party', opts: SwapTurnOpts = {}) {
  // Content-origin fence (SECURITY-AUDIT §C3/E5): a swap whose token slot is
  // a raw contract address, authored by a link or an embed host, is a
  // transfer wearing a swap verb — refused by name before any venue runs.
  const rawRefusal = rawAddressTokenRefusal(intent, origin)
  if (rawRefusal) {
    trace({ type: 'note', level: 'warn', label: `swap REFUSED on ${origin} origin: raw contract address in the token slot` })
    return NextResponse.json({ reply: rawRefusal, blocked: true, buildPath: venue === 'cow' ? 'native-swap-cow' : 'native-swap-uniswap', originFence: 'raw-address-token' })
  }
  const sized: { note: string | null } = { note: null }
  const res = await prepareSwapTurnCore(intent, walletAddress, venue, ctx, trace, chainId, feeBps, sized, opts)
  if (!sized.note && !opts.chainNote) return res
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return res
  const built = !!(body.txChain || body.order || body.txRequest)
  if (sized.note) {
    const guardrails = body.guardrails as { checks?: unknown[] } | undefined
    if (guardrails && Array.isArray(guardrails.checks)) {
      guardrails.checks = [...guardrails.checks, { id: 'sell-all', level: 'warn', ok: true, note: sized.note }]
    }
    if (typeof body.reply === 'string' && built) body.reply = `${body.reply}\n📏 ${sized.note}`
  }
  // The inferred chain, said once, above the artifact — unless the spend
  // retarget moved the build again (its 🧭 line already names the chain).
  if (opts.chainNote && built && !body.spendRetarget && typeof body.reply === 'string') {
    body.reply = `🏠 ${opts.chainNote}\n\n${body.reply}`
    body.spotChain = { chainId, note: opts.chainNote }
  }
  return NextResponse.json(body, { status: res.status })
}

async function prepareSwapTurnCore(intent: SwapIntent, walletAddress: string | undefined, venue: 'uniswap' | 'cow' = 'cow', ctx?: WorkingContext, trace: (event: unknown) => void = () => {}, chainId: number = DEFAULT_CHAIN_ID, feeBps?: number, sized: { note: string | null } = { note: null }, opts: SwapTurnOpts = {}): Promise<NextResponse> {
  const chain = chainById(chainId) ?? chainById(DEFAULT_CHAIN_ID)!
  chainId = chain.id
  // Warm the chain's dynamic token map (official Uniswap list) so UNI/AAVE/
  // AAPL/… resolve — not just the hand-pinned tokens (RR14). Cached 24h per
  // chain; never throws.
  await ensureTokenList(chainId)
  if (!walletAddress) {
    trace({ type: 'note', level: 'info', label: 'no wallet connected — asking to connect before building' })
    return NextResponse.json({
      reply:
        '🔄 Connect your wallet to swap — you sign the transaction yourself, so it has to be built for your address.',
      connectWallet: true,
    })
  }
  // ── Bare sells ── "Sell $50 of ETH" (the chart overlay's Sell chip sends
  // exactly this) names no buy side: buy the chain's primary stable, the
  // mirror of the buy-dollar default below. Selling the stable itself has no
  // honest default — ask with chips whose resumes are complete asks (live
  // 2026-07-28: the prose clarify here sent the user through three planner
  // turns and an invalid CoW enum, nothing built).
  if (!intent.problem && !intent.buyToken && intent.sellToken && (intent.sellAmountHuman || intent.sellAmountUsd || intent.sellAll)) {
    const stable = primaryStable(chainId)
    if (stable && intent.sellToken.toUpperCase() !== stable.symbol.toUpperCase()) {
      trace({ type: 'status', label: `native swap layer: no buy side named — defaulting to the chain stable (${stable.symbol} on ${chain.name})` })
      intent = { ...intent, buyToken: stable.symbol }
    } else {
      const sellSym = intent.sellToken.toUpperCase()
      // Targets: the chain's own non-stable tokens (stable→stable is never
      // the intent), deduped by address so ETH/WETH don't both show, ETH
      // leading. Robinhood Chain trades everything against USDG — its
      // honest targets are the marquee stocks.
      let targets: string[] = []
      if (chainId === ROBINHOOD_CHAIN_ID) {
        targets = ['AAPL', 'TSLA', 'NVDA']
      } else {
        const seen = new Set<string>()
        for (const sym of ['ETH', ...Object.keys(chain.tokens)]) {
          const t = chain.tokens[sym]
          if (!t || sym.toUpperCase() === sellSym) continue
          if (chain.stables[t.address.toLowerCase()] !== undefined) continue
          if (seen.has(t.address.toLowerCase())) continue
          seen.add(t.address.toLowerCase())
          targets.push(sym)
        }
      }
      const chips = swapClarify(intent, { targets })
      if (chips) {
        trace({ type: 'status', label: `native swap layer: selling the chain stable (${sellSym}) with no target — asking with chips (${chips.options.map((o) => o.label).join('/')})` })
        return NextResponse.json({
          reply: `🔄 ${chips.reply}`,
          clarify: { question: chips.question, options: chips.options },
          buildPath: 'native-swap-clarify',
        })
      }
    }
  }
  // ── Stock name pairing (Robinhood Chain) ── "buy $14 of GOOGLe", "swap
  // USDG for Google": pair each typed token against the chain's 100 listed
  // stocks BEFORE anything prices or builds (lib/stock-pairing.ts). Obvious
  // pairings (brand alias, unique company-name prefix) rewrite silently and
  // the sign card shows the ticker; a suspected misspelling ASKS with chips
  // whose resumes restate the ask corrected; nothing close falls through to
  // the honest refusals below. Limit-mode asks only auto-pair — their
  // grammar doesn't round-trip a market-swap resume string.
  if (chainId === ROBINHOOD_CHAIN_ID && !intent.problem) {
    for (const side of ['sellToken', 'buyToken'] as const) {
      const typed = intent[side]
      if (!typed) continue
      const paired = pairStockToken(typed, chainId)
      if (paired.kind === 'paired') {
        trace({ type: 'status', label: `stock pairing: “${typed}” → ${paired.symbol} (${paired.name}) on ${chain.name}` })
        intent = { ...intent, [side]: paired.symbol }
      } else if (paired.kind === 'suggest' && intent.mode !== 'limit') {
        // Only ask when the chip can restate a COMPLETE ask — a partial parse
        // falls through to the under-specified gate below instead.
        const canResume =
          side === 'buyToken'
            ? !!intent.sellAmountUsd || (!!intent.sellToken && (!!intent.sellAmountHuman || !!intent.sellAll))
            : !!intent.buyToken && (!!intent.sellAmountUsd || !!intent.sellAmountHuman || !!intent.sellAll)
        if (!canResume) continue
        const resumeFor = (sym: string) => {
          const buy = side === 'buyToken' ? sym : (intent.buyToken ?? '').toUpperCase()
          const sell = side === 'sellToken' ? sym : (intent.sellToken ?? '').toUpperCase()
          // A whole-holding sell restates as one ("sell all my APPL" → the
          // paired ticker) — SELL_ALL_RE round-trips it, sized at build.
          if (intent.sellAll) return `sell all my ${sell} for ${buy} on robinhood chain`
          // A card ask keeps its card through the ticker pick (prod
          // 2026-12-01: "buy with card $30 worth of APPL" → the AAPL chip
          // resumed a plain buy, and the funding plan offered bridges from
          // the wallet: the money the user had said not to use).
          if (intent.sellAmountUsd && side === 'buyToken') return `buy $${intent.sellAmountUsd} of ${buy} on robinhood chain${intent.viaCard ? CARD_CLAUSE : ''}`
          if (intent.sellAmountUsd) return `swap $${intent.sellAmountUsd} worth of ${sell} for ${buy} on robinhood chain`
          return `swap ${intent.sellAmountHuman} ${sell} for ${buy} on robinhood chain`
        }
        const options = paired.candidates.map((c) => ({ label: stockChipLabel(c), resume: resumeFor(c.symbol) }))
        if (options.length < 2) options.push({ label: 'None of these — cancel', resume: 'Never mind — don’t build anything.' })
        trace({ type: 'status', label: `stock pairing: “${typed}” looks misspelled or ambiguous on ${chain.name} — asking before building (${paired.candidates.map((c) => c.symbol).join('/')})` })
        return NextResponse.json({
          reply: `🔄 Before I build anything — I don't see "${typed}" on ${chain.name}'s stock list, and I won't guess a ticker on a trade.`,
          clarify: {
            question:
              paired.candidates.length === 1
                ? `Did you mean ${stockChipLabel(paired.candidates[0])}?`
                : `Which did you mean?`,
            options: options.slice(0, 4),
          },
          buildPath: 'native-swap-pairing',
        })
      }
    }
  }
  // ── Off-chain source ── "Convert 1 USDC to 1 USDG on robinhood" (live
  // 2026-09-03) answered "I don't know the token USDC on Robinhood Chain".
  // True, and useless: USDC is the exact token the funding plan below
  // BRIDGES FROM, and the wallet was holding it on Base. A spend token that
  // doesn't exist on the destination but IS a dollar-parity funding source
  // isn't an unknown token — it's the ask naming its own origin, one chain
  // over. Restate it in the destination's own $1 unit and let the funding
  // plan own the turn: it scans Base, Ethereum and Arbitrum for that money,
  // ranks the origins, adds a gas leg ONLY when the wallet can't already pay
  // Orbit gas there, and compiles the pick into a job signed step by step.
  //
  // A CONVERSION is not an acquisition: the user is moving named money, not
  // topping up to a target, so `convertingFrom` tells the funding block
  // below to size the plan off the ask alone — never off USDG already held
  // (which would answer "covered already" to someone who asked to move
  // their USDC, and is why the flag exists rather than a plain rewrite).
  let convertingFrom: string | null = null
  if (!intent.problem && intent.mode !== 'limit' && intent.sellToken && tokenDecimals(intent.sellToken, chainId) === null) {
    const source = offChainStableSource({
      chainId,
      sellSymbol: intent.sellToken,
      knownOnChain: false,
      amountHuman: intent.sellAmountHuman,
      amountUsd: intent.sellAmountUsd,
    })
    if (source) {
      convertingFrom = source.sourceSymbol
      trace({
        type: 'status',
        label: `native swap layer: “${source.sourceSymbol}” isn't a ${chain.name} token — it's what the funding plan bridges FROM, so the ask restates as $${source.usd} of ${source.stableSymbol} on ${chain.name} and the origin scan (Base / Ethereum / Arbitrum) owns the turn`,
      })
      intent = {
        ...intent,
        sellToken: source.stableSymbol,
        // The destination stable IS the $1 unit, so the parity amount needs
        // no price probe — and setting it skips the dollar-sizing gate,
        // which would have refused on the same unknown symbol.
        sellAmountHuman: source.usd.toFixed(2),
        sellAmountUsd: undefined,
        // A bare "convert 1 USDC" (no target named) on the stock chain means
        // the chain's own dollar — the bare-sell default above already filled
        // this in, but a rewrite must never leave the buy side empty.
        buyToken: intent.buyToken ?? source.stableSymbol,
      }
    }
  }
  // ── Non-EVM homes ── refuse SOL/XRP/DOGE… by name BEFORE any pricing or
  // balance read touches the Base look-alike (lib/token-home.ts).
  if (!intent.problem && intent.mode !== 'limit') {
    const buyDoor = intent.buyToken ? nonEvmHomeDoor(intent.buyToken, { usd: intent.sellAmountUsd }, false) : null
    const sellDoor = !buyDoor && intent.sellToken ? nonEvmHomeDoor(intent.sellToken, { usd: intent.sellAmountUsd, human: intent.sellAmountHuman }, true) : null
    const door = buyDoor ?? sellDoor
    if (door) {
      trace({ type: 'status', label: `native swap layer: ${(buyDoor ? intent.buyToken : intent.sellToken)!.toUpperCase()} lives on ${tokenHome(buyDoor ? intent.buyToken : intent.sellToken)} — refusing the ${chain.name} look-alike, opening the Hyperliquid door` })
      return NextResponse.json(door)
    }
  }
  // Dollar-denominated asks ("swap $1 worth of ETH for USDG", "buy $5 of
  // AAPL"): resolve the $ amount into a token amount BEFORE the gate below,
  // via the same venue quoters the build uses (lib/usd-probe.ts). A "buy $X"
  // with no spend token named spends the chain's primary stable.
  if (!intent.problem && intent.sellAmountUsd && !intent.sellAmountHuman && intent.buyToken) {
    const buySym = intent.buyToken.toUpperCase()
    if (!intent.sellToken) {
      const stable = primaryStable(chainId)
      if (stable) intent = { ...intent, sellToken: stable.symbol }
    }
    if (intent.sellToken) {
      const sellSym = intent.sellToken.toUpperCase()
      const stableHere = primaryStable(chainId)
      if (sellSym === buySym && stableHere && buySym === stableHere.symbol.toUpperCase()) {
        // Acquisition ask ("I need $50 of USDG on Robinhood") — buy and sell
        // both resolved to the chain's own $1 unit. $X of it IS X tokens, so
        // no price probe; the sell==buy gate below owns the answer.
        intent = { ...intent, sellAmountHuman: Number(intent.sellAmountUsd).toFixed(2) }
      } else {
        const dec = tokenDecimals(intent.sellToken, chainId)
        if (dec === null) {
          const door = hlPerpDoor(intent.sellToken, { usd: intent.sellAmountUsd }, true)
          if (door) {
            trace({ type: 'status', label: `native swap layer: ${intent.sellToken.toUpperCase()} is an HL perp, not a spot token — opening the Hyperliquid door` })
            return NextResponse.json(door)
          }
          trace({ type: 'note', level: 'warn', label: `unknown token “${intent.sellToken}” on ${chain.name} — no build` })
          return NextResponse.json({
            reply: `🔄 I don't know the token “${intent.sellToken}” on ${chain.name} — use a known symbol (${Object.keys(chain.tokens).filter((s) => s !== 'ETH').join(', ')}, …).`,
          })
        }
        const probe = await usdPerToken(chainId, intent.sellToken)
        const amountHuman = probe ? usdToTokenAmount(Number(intent.sellAmountUsd), probe.usd, dec) : null
        if (!amountHuman) {
          trace({ type: 'note', level: 'warn', label: `couldn't price ${sellSym} on ${chain.name} to size a $${intent.sellAmountUsd} ask — asking for a token amount` })
          // The dollar figure is the only thing that failed: selling the
          // whole balance needs no price at all.
          const priceChips = unpriceableSellChips({ symbol: sellSym, chainName: chain.name, usd: Number(intent.sellAmountUsd), verify: buildsNatively })
          return NextResponse.json({
            reply: `🔄 I couldn't price ${sellSym} on ${chain.name} to size a $${intent.sellAmountUsd} swap — say a token amount instead, e.g. “swap 0.01 ${sellSym} for ${buySym}”.`,
            ...(priceChips.length ? { clarify: { question: `Size it another way?`, options: priceChips } } : {}),
          })
        }
        trace({ type: 'status', label: `native swap layer: $${intent.sellAmountUsd} of ${sellSym} ≈ ${amountHuman} ${sellSym} (priced via ${probe!.via})` })
        intent = { ...intent, sellAmountHuman: amountHuman }
      }
    }
  }

  // ── Whole-holding sells ── "sell all my AAPL for USDG", "sell my entire
  // ETH balance": the ask names no number, so the number comes from the
  // chain — the wallet's LIVE balance, read here and pinned into the build
  // (the transfer layer's 'all' sentinel, #473, mirrored). Native ETH keeps
  // the swap's own gas floor back (the same floor the funding pre-read
  // below charges an ETH sell). Zero → refuse BY NAME; an unreadable
  // balance → refuse too (never size a sell off a guess). The resolved
  // amount is quoted in the guard notes + the reply so the user sees the
  // exact figure before signing (sized.note, appended by prepareSwapTurn).
  if (!intent.problem && intent.sellAll && !intent.sellAmountHuman && intent.sellToken && intent.buyToken && intent.mode !== 'limit') {
    const sellSym = intent.sellToken.toUpperCase()
    const dec = tokenDecimals(intent.sellToken, chainId)
    if (dec === null) {
      const door = hlPerpDoor(intent.sellToken, {}, true)
      if (door) {
        trace({ type: 'status', label: `native swap layer: ${sellSym} is an HL perp, not a spot token — opening the Hyperliquid door` })
        return NextResponse.json(door)
      }
      trace({ type: 'note', level: 'warn', label: `unknown token “${intent.sellToken}” on ${chain.name} — no build` })
      return NextResponse.json({
        reply: `🔄 I don't know the token “${intent.sellToken}” on ${chain.name} — use a known symbol (${Object.keys(chain.tokens).filter((s) => s !== 'ETH').join(', ')}, …).`,
      })
    }
    const isEth = sellSym === 'ETH'
    const sellAddr = isEth ? null : resolveToken(intent.sellToken, chainId)
    const client = publicClientFor(chainId)
    if (!client || (!isEth && !sellAddr)) {
      trace({ type: 'note', level: 'warn', label: `native swap layer: can't read a ${sellSym} balance on ${chain.name} (no RPC client / unresolved token) — refusing to size an all-sell` })
      return NextResponse.json({
        reply: `🔄 I can't read your ${sellSym} balance on ${chain.name} right now, so I won't size a sell-everything — say a token amount instead, e.g. “sell 1 ${sellSym} for ${intent.buyToken.toUpperCase()}”.`,
        buildPath: 'native-swap-balance',
      })
    }
    let balance: bigint
    try {
      balance = isEth
        ? await client.getBalance({ address: walletAddress as `0x${string}` })
        : ((await client.readContract({ address: sellAddr as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [walletAddress as `0x${string}`] })) as bigint)
    } catch {
      trace({ type: 'note', level: 'warn', label: `native swap layer: ${sellSym} balance read failed on ${chain.name} — refusing to size an all-sell off a guess` })
      return NextResponse.json({
        reply: `🔄 I couldn't read your ${sellSym} balance on ${chain.name}, so I won't size a sell-everything off a guess — try again in a moment, or say a token amount (“sell 1 ${sellSym} for ${intent.buyToken.toUpperCase()}”).`,
        buildPath: 'native-swap-balance',
      })
    }
    if (balance <= BigInt(0)) {
      trace({ type: 'status', label: `native swap layer: “all my ${sellSym}” on ${chain.name} is 0 — nothing to sell, no build` })
      const elsewhere = APP_CHAINS.find((c) => c.id !== chainId)?.name ?? 'Ethereum'
      // You cannot sell what you do not have — but you can buy it, or sell it
      // where it actually lives. Chips verified against the ladder
      // (lib/wall-chips): a sell of an unheld token is one of the funded
      // rows in the prod queue, answered with prose and nothing to press.
      const noneChips = nothingToSellChips({ symbol: sellSym, chainName: chain.name, usd: intent.sellAmountUsd ? Number(intent.sellAmountUsd) : undefined, verify: buildsNatively })
      return NextResponse.json({
        reply: `🔄 You don't hold any ${sellSym} on ${chain.name} — nothing to sell. (If it's on another chain, name it: “sell all my ${sellSym} on ${elsewhere}”.)`,
        ...(noneChips.length ? { clarify: { question: `What would you like to do instead?`, options: noneChips } } : {}),
        buildPath: 'native-swap-balance',
      })
    }
    // A stable-gas chain (Arc: USDC pays gas) keeps the same sliver back
    // when the sell IS the gas token — an all-USDC sell there would strand
    // the swap's own approve + swap.
    const stableGasSell = !isEth && gasIsStable(chain) && sellSym === chain.nativeSymbol
    const keepsGas = isEth || stableGasSell
    const reserveEth = isEth ? (DEST_GAS_FLOOR_ETH[chainId] ?? 0.0002) : stableGasSell ? STABLE_GAS_RESERVE : 0
    const atoms = keepsGas ? balance - parseUnits(String(reserveEth), dec) : balance
    if (atoms <= BigInt(0)) {
      trace({ type: 'status', label: `native swap layer: ${formatUnits(balance, dec)} ${sellSym} on ${chain.name} doesn't clear the ${reserveEth} ${sellSym} gas reserve an all-sell keeps back — no build` })
      return NextResponse.json({
        reply: `🔄 Your ${formatUnits(balance, dec)} ${sellSym} on ${chain.name} doesn't clear the ~${reserveEth} ${sellSym} an all-sell keeps back for the swap's own gas${stableGasSell ? ` (${sellSym} pays for gas on ${chain.name})` : ''} — nothing to sell.`,
        buildPath: 'native-swap-balance',
      })
    }
    const amountHuman = formatUnits(atoms, dec)
    intent = { ...intent, sellAmountHuman: amountHuman }
    sized.note = `Sized from your live balance: ${amountHuman} ${sellSym} on ${chain.name} — your full holding${keepsGas ? ` minus a ${reserveEth} ${sellSym} gas reserve for the swap itself` : ''}, read at build time and pinned in the calldata.`
    trace({ type: 'status', label: `native swap layer: “all my ${sellSym}” sized from the live balance — ${amountHuman} ${sellSym} on ${chain.name}${keepsGas ? ` (${formatUnits(balance, dec)} ${sellSym} held, ${reserveEth} kept for gas)` : ''}` })
  }

  if (intent.problem || !intent.sellToken || !intent.buyToken || !intent.sellAmountHuman) {
    // When the partial parse pins enough for complete resumes ("swap USDC
    // for WETH" → preset amounts; "buy 5 shares of AAPL" → dollar presets),
    // answer with chips — prose homework only when we truly know nothing.
    const chips = swapClarify(intent)
    if (chips) {
      trace({ type: 'status', label: `native swap layer: ask under-specified — asking with preset chips (${chips.options.map((o) => o.label).join('/')})` })
      return NextResponse.json({
        reply: `🔄 ${chips.reply}`,
        clarify: { question: chips.question, options: chips.options },
        buildPath: 'native-swap-clarify',
      })
    }
    trace({ type: 'status', label: 'native swap layer: ask under-specified — asking for the amount and pair' })
    return NextResponse.json({ reply: `🔄 ${intent.problem ?? 'Say the amount and pair — e.g. “swap 100 USDC for WETH” or “swap $5 of ETH for USDG”.'}` })
  }

  // THE POLICY POOL: the pool is one venue on one chain. Before any balance
  // is read on the turn's chain, say plainly when the pool isn't there —
  // not deployed, deployed elsewhere, or asked as a limit order.
  if (opts.policyPool) {
    const pre = policyPoolPreflight(chainId, intent.mode)
    if (pre) {
      trace({ type: 'note', level: 'warn', label: `policy pool: ${pre.slice(0, 160)}` })
      return NextResponse.json({ reply: `🔄 ${pre}`, buildPath: POLICY_POOL_BUILD_PATH })
    }
  }

  // A sell==buy "swap" is never a build. On Robinhood Chain a USDG target is
  // the ACQUISITION path — "I need $50 of USDG on Robinhood" (live
  // 2026-07-23: it fell to the planner, which called USDG "not a standard
  // token") resolves to buy==sell==USDG and belongs to the funding plan
  // below. Anywhere else, the money is presumably on another chain — say the
  // exact phrasing that moves it instead of erroring in a venue.
  if (intent.sellToken.toUpperCase() === intent.buyToken.toUpperCase()) {
    const sym = intent.sellToken.toUpperCase()
    const acquisitionHere = chainId === ROBINHOOD_CHAIN_ID && intent.mode !== 'limit' && primaryStable(chainId)?.symbol.toUpperCase() === sym
    if (!acquisitionHere) {
      trace({ type: 'status', label: `native swap layer: sell==buy (${sym} on ${chain.name}) — pointing at the cross-chain phrasing, no build` })
      return NextResponse.json({
        reply: `🔄 ${sym} → ${sym} on ${chain.name} isn't a swap. If you're topping up ${sym} on ${chain.name} from another chain, say e.g. “swap ${intent.sellAmountHuman} ${sym} from base to ${chain.name.toLowerCase().replace(' chain', '')}” and I'll build the move.`,
      })
    }
    if (!walletAddress) {
      return NextResponse.json({
        reply: `🌉 Connect your wallet first — getting ${sym} onto ${chain.name} starts from the balances you already hold, and you sign every step yourself.`,
        connectWallet: true,
      })
    }
  }

  // Known-symbol hint, per chain (Robinhood has USDG/USDe, not USDC/DAI).
  const knownSymbols = Object.keys(chain.tokens).filter((s) => s !== 'ETH').join(', ')
  const sellDec = tokenDecimals(intent.sellToken, chainId)
  if (sellDec === null) {
    const door = hlPerpDoor(intent.sellToken, { usd: intent.sellAmountUsd, human: intent.sellAmountHuman }, true)
    if (door) {
      trace({ type: 'status', label: `native swap layer: ${intent.sellToken.toUpperCase()} is an HL perp, not a spot token — opening the Hyperliquid door` })
      return NextResponse.json(door)
    }
    trace({ type: 'note', level: 'warn', label: `unknown token “${intent.sellToken}” on ${chain.name} — no build` })
    return NextResponse.json({
      reply: `🔄 I don't know the token “${intent.sellToken}” on ${chain.name} — use a known symbol (${knownSymbols}, …) or a 0x address via the API.`,
    })
  }
  // The buy side of a MARKET swap resolves against the same token maps the
  // venues use — an unknown symbol would otherwise surface as a generic
  // build error deep in the venue. Chartable HL perps get the door instead
  // (the chart overlay's Buy chip on a HYPE chart sends "Buy $50 of HYPE").
  if (intent.mode !== 'limit' && tokenDecimals(intent.buyToken, chainId) === null) {
    const door = hlPerpDoor(intent.buyToken, { usd: intent.sellAmountUsd }, false)
    if (door) {
      trace({ type: 'status', label: `native swap layer: ${intent.buyToken.toUpperCase()} is an HL perp, not a spot token — opening the Hyperliquid door` })
      return NextResponse.json(door)
    }
    trace({ type: 'note', level: 'warn', label: `unknown token “${intent.buyToken}” on ${chain.name} — no build` })
    return NextResponse.json({
      reply: `🔄 I don't know the token “${intent.buyToken}” on ${chain.name} — use a known symbol (${knownSymbols}, …).`,
    })
  }
  const sellAmount = humanToAtoms(intent.sellAmountHuman, sellDec)
  if (!sellAmount) {
    trace({ type: 'note', level: 'warn', label: `“${intent.sellAmountHuman}” exceeds ${intent.sellToken.toUpperCase()}'s ${sellDec} decimals — no build` })
    return NextResponse.json({
      reply: `🔄 “${intent.sellAmountHuman}” has more decimal places than ${intent.sellToken.toUpperCase()} supports (${sellDec}).`,
    })
  }
  // ── Card buys ── "Buy $50 of AAPL with a card" (the route table's card
  // row, or typed): lib/swap-intent strips the fiat clause and flags
  // `viaCard`. The user chose how to pay, so the answer is the card checkout
  // for exactly this buy (lib/card-buy), sized as an empty wallet's plan,
  // never a build from money they didn't pick. A sell, a stable top-up or a
  // chain the on-ramp's plans don't reach ignores the clause, as before.
  if (intent.viaCard && intent.mode !== 'limit' && !intent.sellAll) {
    const buySym = intent.buyToken.toUpperCase()
    const stableHere = primaryStable(chainId)
    const sellAddr = resolveToken(intent.sellToken, chainId)
    const sellIsStable = !!sellAddr && chain.stables[sellAddr.toLowerCase()] !== undefined
    const buyIsStable = (() => {
      const addr = resolveToken(intent.buyToken, chainId)
      return !!addr && chain.stables[addr.toLowerCase()] !== undefined
    })()
    const buyUsd = intent.sellAmountUsd ? Number(intent.sellAmountUsd) : sellIsStable ? Number(intent.sellAmountHuman) : NaN
    const cardAsk: CardBuyAsk | null =
      !sellIsStable || buyIsStable || !(buyUsd > 0) || buySym === stableHere?.symbol.toUpperCase()
        ? null
        : chainId === ROBINHOOD_CHAIN_ID
          ? { kind: 'stock', sym: buySym, buyUsd }
          : FUNDING_CHAIN_WORD[chainId]
            ? { kind: 'coin', sym: buySym, buyUsd, chainId, chainName: chain.name, chainWord: FUNDING_CHAIN_WORD[chainId] }
            : null
    if (cardAsk) {
      const ethUsd = cardAsk.kind === 'coin' && buySym !== 'ETH' ? await usdPerToken(8453, 'ETH').then((p) => p?.usd ?? null).catch(() => null) : null
      const turn = cardBuyTurn(cardAsk, ethUsd)
      const door = turn.clarify?.options[0]?.fund
      trace({
        type: 'status',
        label: `card buy: ${buySym} ${cardAsk.kind === 'stock' ? 'on Robinhood Chain' : `on ${chain.name}`} for $${buyUsd} paid by card — ${door ? `the checkout chip (${door.completes ? 'the ETH delivery IS the buy' : `$${door.presetFiatUsd} preset, the funding plan spends it on return`})` : 'no checkout here (door closed or past one checkout) — offering the wallet path by name'}`,
      })
      return NextResponse.json(turn)
    }
    trace({ type: 'note', level: 'info', label: `card clause on a ${intent.sellToken.toUpperCase()} → ${buySym} swap on ${chain.name} that isn't a dollar buy the card can fund — reading it as a plain swap` })
  }

  // ── Robinhood funding plan ── an unfunded buy on Robinhood Chain is not a
  // dead end when the money is sitting on Base, Ethereum, or Arbitrum:
  // LiFi routes USDC → USDG (and a gas leg → native ETH) directly onto
  // Robinhood Chain in seconds from all three origins (Base probed live
  // 2026-07-15, Ethereum + Arbitrum 2026-07-17), so instead of building a
  // swap the wallet can't pay for, offer to convert whichever origin's
  // USDC covers it — the user's pick compiles into a multi-step JOB
  // (fund → wait → buy) via the chips' resume messages (lib/jobs.ts
  // parseRobinhoodFunding). RPC trouble falls through to the normal
  // build, which fails closed on its own.
  // Both LiFi-funded destinations land here: Robinhood Chain (USDG, ETH gas
  // → an optional gas leg) and Arc (USDC, which IS the gas → never a gas leg).
  const lifiDest = intent.mode !== 'limit' ? lifiDestination(chainId) : null
  const rhStable = lifiDest ? primaryStable(chainId) : null
  // The target is the stable ITSELF ("I need $50 of USDG on Robinhood") —
  // an acquisition, not a buy: the funding legs landing ARE the outcome, so
  // the chips carry no follow-up buy, and the need subtracts what's already
  // held there.
  const acquiring = !!rhStable && intent.buyToken.toUpperCase() === rhStable.symbol.toUpperCase()
  if (rhStable && lifiDest && intent.sellToken.toUpperCase() === rhStable.symbol.toUpperCase()) {
    try {
      // VENUE PRE-FLIGHT (lib/venue-preflight.ts): this offer runs ABOVE the
      // venue cascade, so without it a funded buy of a listing no venue can
      // fill moves the money and dies at the buy step, leaving the stable
      // stranded on the destination chain (105 of the 201 curated Robinhood
      // Chain listings, measured 2026-09-21). Read-only, started ALONGSIDE
      // the balance scan so it costs no wall-clock, and failing OPEN —
      // only a definite venue miss refuses.
      const fillCheck = acquiring
        ? null
        : preflightFundedBuy({
            chainId: lifiDest.chainId,
            sellToken: rhStable.symbol,
            buyToken: intent.buyToken.toUpperCase(),
            amountHuman: Number(Number(intent.sellAmountHuman).toFixed(2)).toFixed(2),
          })
      const shortfall = await readFundingShortfall(walletAddress, lifiDest.chainId)
      // On a stable-gas destination the sell spends the gas token itself, so
      // "covered" means the amount PLUS the gas sliver the swap keeps back.
      const needAtoms = BigInt(sellAmount) + (lifiDest.gasLeg ? BigInt(0) : BigInt(Math.round(STABLE_GAS_RESERVE * 10 ** rhStable.decimals)))
      // A conversion claims the turn even when the USDG is already there —
      // "convert 1 USDC to USDG" asks to MOVE named money, and answering
      // "covered already, you hold $5" would be a refusal dressed as good
      // news. Top-ups (the acquisition grammar) keep the holding gate.
      if (shortfall.usdgAtoms < needAtoms || convertingFrom) {
        const buyUsd = Number(Number(intent.sellAmountHuman).toFixed(2)) // USDG is the $1 unit of account
        const buySym = intent.buyToken.toUpperCase()
        // Nothing to fund. This sits ABOVE every advice branch on purpose:
        // the chips, the gas-stranded rescue, the ETH move and the honest
        // "top up and ask again" refusal all end in money on a chain that
        // can't complete the buy, so an unfillable listing must not reach
        // any of them. `unknown` (transport, timeout, policy) falls through
        // to the offer exactly as before.
        const fill = (await fillCheck?.catch(() => null)) ?? null
        if (fill?.kind === 'no-venue') {
          const unfillable = { chainId: lifiDest.chainId, sellToken: rhStable.symbol, buyToken: buySym, amountHuman: buyUsd.toFixed(2) }
          trace({
            type: 'note',
            level: 'warn',
            label: `funding layer: venue pre-flight says no venue on ${chain.name} fills ${rhStable.symbol} → ${buySym} — refusing the funding offer rather than stranding the bridge (${fill.reason.slice(0, 120)})`,
          })
          return NextResponse.json({ reply: `🛑 ${unfillableBuyCopy(unfillable, fill.reason)}`, buildPath: 'native-lifi-fund-offer' })
        }
        if (fill?.kind === 'unknown') {
          trace({ type: 'note', level: 'info', label: `funding layer: venue pre-flight couldn't tell (${fill.why.slice(0, 100)}) — proceeding with the offer` })
        }
        const holdingUsd = Number(shortfall.usdgAtoms) / 10 ** rhStable.decimals
        // What the plan may count as already-covered. Zero for a conversion:
        // the named source is the money to move, so held USDG neither
        // shrinks the bridge nor cancels it.
        const creditUsd = convertingFrom ? 0 : holdingUsd
        const includeGas = !shortfall.hasGas
        // Buys subtract the held USDG too — the buy spends what's already
        // there plus what lands. Ignoring it demanded a ~$12.5 bridge from a
        // wallet holding $12 movable + $0.48 held, and the flagship
        // "Buy $12 of AAPL" ask walled three times (live 2026-07-27).
        const needUsd = robinhoodBuyNeedUsd(buyUsd, creditUsd, includeGas)
        // What the buy is FOR never pays for it (lib/lifi-bridge buysOrigin):
        // "Buy $10 of ETH on robinhood chain" from an ETH-only wallet planned
        // ETH → USDG → ETH, two conversions to land the asset it started from
        // (2026-09-16). An acquisition buys the stable itself, which no origin
        // holds, so it carries no buy token.
        const buyToken = acquiring ? undefined : buySym
        const advice = planRobinhoodFundingAdvice({
          scan: shortfall,
          needUsd,
          gasIncluded: includeGas,
          followup: acquiring ? '' : `buy $${buyUsd} of ${buySym}`,
          dest: lifiDest,
          buyToken,
          buyShortUsd: Math.max(0, Number((buyUsd - creditUsd).toFixed(2))),
        })
        const holdingsSummary = shortfall.origins.filter((o) => !buysOrigin(buyToken, o)).map((o) => `~$${o.usd} of ${o.token} on ${o.word}`).join(', ')
        // The bought token's rows, named beside every plan that won't sell
        // them (a lead chip may still spend a little of it on the gas leg).
        const heldBuy = shortfall.origins.filter((o) => buysOrigin(buyToken, o))
        const gasFromHeldBuy = advice.kind === 'chips' && /^fund robinhood chain gas from /i.test(advice.chips[0]?.resume ?? '')
        const heldBuyNote =
          heldBuy.length > 0
            ? ` (your ${heldBuy.map((o) => `~$${o.usd} of ${o.token} on ${o.word}`).join(', ')} ${gasFromHeldBuy ? 'pays only the gas' : "isn't sold for it"}: ${buySym} is what this buy gets you)`
            : ''
        // A buy of ETH is unlocked by money that isn't ETH: topping up ETH
        // would only earn a move of it, never the buy.
        const buysEth = buysOrigin(buyToken, { token: 'ETH' })
        const topUpWords = buysEth ? 'USDC' : 'USDC or ETH'
        // In-flight settlement awareness (live 2026-07-21): the user signed a
        // NEAR Intents deposit toward a funding origin ~60s before this ask,
        // and the scan — a plain balance read — reported the mid-flight money
        // as absent ("none on Base, Ethereum, or Arbitrum" over a just-sent
        // $12). When the echoed pending carries such a deposit (xchain, or
        // forwarded on a prior rh-funding turn), probe its one-click status
        // read-only and NAME the transfer in whatever refusal follows instead
        // of asserting the funds don't exist. Fail-soft: no deposit or a
        // failed probe just means no extra sentence.
        const inflight = await describeInflightDeposit(ctx?.pending).catch(() => null)
        if (inflight) {
          trace({
            type: 'status',
            label: `funding layer: in-flight ${inflight.dep.amount} ${inflight.dep.token} ${inflight.dep.originChain} → ${inflight.dep.destinationChain} deposit noted (one-click status: ${inflight.status}) — the refusal names it instead of denying the funds`,
          })
        }
        // A 'settled' note only matters when the scan STILL can't see the
        // money (the 'none' outcome — balance reads lag); next to a chips or
        // gas-stranded answer the landed funds are already counted, and
        // "say check again" would be noise.
        const inflightSuffix =
          inflight && !(inflight.status === 'settled' && advice.kind !== 'none') ? ` Also — ${inflight.note}` : ''
        // When the ask is under the bridge's FLAT cost the plan moves more
        // than was asked — the one thing that must never happen quietly.
        // minLegNote says the arithmetic out loud wherever the plan appears.
        const floorNote = minLegNote(buyUsd, lifiDest)
        const floorSuffix = floorNote ? ` ${floorNote}` : ''
        // Any of the three outcomes leaves the buy PENDING — a typed
        // follow-up ("I have $10 USDC on arbitrum", "sent the ETH, check
        // again") re-runs this exact ask with a fresh scan instead of
        // falling to the planner (live 2026-07-21: that fall-through
        // invented a NEAR Intents bridge to a chain NEAR can't reach and
        // burned the user's "yes" on a plan that could never build).
        const pendingFunding = {
          v: 1,
          age: 0,
          ...(ctx?.scope ? { scope: ctx.scope } : {}),
          pending: rhFundingPending(buyUsd, buySym, inflight ? inflightPendingData(inflight.dep) : undefined, lifiDest),
        } satisfies WorkingContext
        if (advice.kind === 'chips') {
          const options = [...advice.chips]
          // The card beside the chains (2026-12-09): a stock buy this wallet
          // can fund from another chain may still be paid by card instead.
          // The chip only restates the ask with the card clause; the card
          // layer above answers it with its own checkout chip. It takes the
          // fourth seat, so it is never the one the slice drops.
          const cardOption: ClarifyOption | null =
            !acquiring && lifiDest.chainId === ROBINHOOD_CHAIN_ID && onrampEnabled()
              ? { label: 'Pay with a card or bank instead', resume: cardBuyResume({ kind: 'stock', sym: buySym, buyUsd }) }
              : null
          if (cardOption) options.splice(3, options.length, cardOption)
          if (options.length < 2) options.push({ label: 'Not now', resume: 'Never mind — leave my USDC where it is.' })
          trace({
            type: 'status',
            label: `funding layer claimed the turn: ${rhStable.symbol} short on ${chain.name} (holds ~$${holdingUsd.toFixed(2)}, needs $${buyUsd}) but the wallet holds ${holdingsSummary} — offering the funding plan (${includeGas ? 'gas leg included' : 'gas already covered'})`,
          })
          return NextResponse.json({
            reply: convertingFrom
              ? `🌉 **We can make this happen.** ${convertingFrom} doesn't exist on ${chain.name} — ${rhStable.symbol} is its dollar — so the ${convertingFrom} has to come from where you actually hold it. You're holding **${holdingsSummary}**, ` +
                `so I'll convert $${floorNote ? valueLegUsd(needUsd, includeGas) : buyUsd} of it into ${rhStable.symbol}${includeGas ? ' and drop in a little ETH for gas (you have none on ' + chain.name + ' yet)' : lifiDest.gasLeg ? ` (you already have gas on ${chain.name}, so nothing extra moves)` : ` (${rhStable.symbol} pays for gas on ${chain.name}, so nothing extra moves)`}${acquiring ? '' : `, then buy the ${buySym}`}. ` +
                `Lands in seconds — one job, you sign each step.${floorSuffix}${inflightSuffix}`
              : acquiring
              ? `🌉 **We can make this happen.** You asked for $${buyUsd} of ${rhStable.symbol} on ${chain.name} and you're at ~$${holdingUsd.toFixed(2)} there — but you're holding **${holdingsSummary}**, so I'll convert enough to close the gap${includeGas ? ' (a little ETH for gas included)' : ''}, ` +
                `landing on ${chain.name} in seconds. One job, you sign each step.${floorSuffix}${inflightSuffix}`
              : `🌉 **We can make this happen.** You're holding **${holdingsSummary}**${heldBuyNote} — ` +
                `this buy needs ~$${buyUsd} of ${rhStable.symbol} on ${chain.name} and you're at ~$${holdingUsd.toFixed(2)} there, so I'll convert some of it${includeGas ? ', drop in a little ETH for gas,' : lifiDest.gasLeg ? '' : ` (${rhStable.symbol} pays for gas on ${chain.name}, so nothing extra moves)`} ` +
                `and buy the ${buySym} — all in one job you sign step by step, funds arriving on ${chain.name} in seconds.${floorSuffix}${inflightSuffix}`,
            clarify: { question: 'Fund it from another chain?', options: options.slice(0, 4) },
            buildPath: 'native-lifi-fund-offer',
            workingContext: pendingFunding,
          })
        }
        if (advice.kind === 'gas-stranded') {
          trace({
            type: 'status',
            label: `funding layer claimed the turn: ${rhStable.symbol} short on ${chain.name} and the wallet's ~$${advice.stranded.usd} ${advice.stranded.token} on ${advice.stranded.word} is gas-stranded — ${advice.donor ? `offering a ${GAS_TOPUP_ETH} ETH topup from ${advice.donor.word}` : 'asking for an ETH topup there'}`,
          })
          return NextResponse.json({
            reply: `⛽ **Your money's already in place** — ${acquiring ? `you asked for $${buyUsd} of ${rhStable.symbol} on ${chain.name}` : `this buy needs ~$${buyUsd} of ${rhStable.symbol} on ${chain.name}`}, and ${advice.copy}${inflightSuffix}`,
            ...(advice.chips ? { clarify: { question: `Fix the ${advice.stranded.word} gas and run it?`, options: advice.chips.slice(0, 4) } } : {}),
            buildPath: 'native-lifi-fund-offer',
            workingContext: pendingFunding,
          })
        }
        if (advice.kind === 'move') {
          trace({
            type: 'status',
            label: `funding layer claimed the turn: the buy is ${buySym} and the wallet's only money is ${buySym} (${advice.legs.map((l) => `$${l.origin.usd} on ${l.origin.word}`).join(', ')}) — no round trip through ${rhStable.symbol}; offering ${advice.legs.length} LiFi move(s) of the ETH itself (~$${advice.moveUsd} to ${chain.name})`,
          })
          return NextResponse.json({
            reply:
              `🌉 ${advice.copy}` +
              ((shortfall.destEthUsd ?? 0) >= 1 ? ` You also hold ~$${shortfall.destEthUsd} of ETH on ${chain.name} already.` : '') +
              (creditUsd >= 1 ? ` The ~$${creditUsd.toFixed(2)} of ${rhStable.symbol} you already hold on ${chain.name} still buys ${buySym} on its own; ask for that once the ETH lands.` : '') +
              ` To buy more ${buySym}, send USDC to this wallet on ${fundingOriginWords()} and ask again.${inflightSuffix}`,
            clarify: { question: `Move your ETH to ${chain.name} instead?`, options: advice.chips },
            buildPath: 'native-lifi-fund-offer',
            workingContext: pendingFunding,
          })
        }
        // Nothing covers the ASKED size — before the wall, a near miss gets
        // the buy the wallet CAN fund ("Buy $11.5 of AAPL instead"): an
        // executable counter-offer converts where a correct per-chain
        // accounting doesn't (live 2026-07-27: three retries on the walled
        // flagship ask). Only over a complete scan — a downsize sized off a
        // partial read could lowball a wallet whose money hid behind a
        // failed RPC.
        if (shortfall.failedOrigins.length === 0) {
          const downsized = planDownsizedRobinhoodBuy({ dest: lifiDest, scan: shortfall, buyUsd, holdingUsd: creditUsd, includeGas, buySym, acquiring })
          if (downsized) {
            trace({
              type: 'status',
              label: `funding layer claimed the turn: ${rhStable.symbol} short on ${chain.name} for the $${buyUsd} ask, but the wallet funds $${downsized.buyUsd} — offering the downsized ${acquiring ? 'acquisition' : 'buy'} (~$${downsized.needUsd} plan)`,
            })
            return NextResponse.json({
              reply:
                `🌉 **We can make this happen — just a notch smaller.** ${acquiring ? 'You asked for' : 'The buy needs'} ~$${buyUsd} of ${rhStable.symbol} on ${chain.name} and you're at ~$${holdingUsd.toFixed(2)} there; across the chains I can bridge from I see: ${advice.copy}. ` +
                `That doesn't quite cover $${buyUsd} — but it does cover **$${downsized.buyUsd}**${includeGas ? ' (gas leg included)' : ''}, built and guard-checked when it's your turn to sign. ` +
                `Or top up ${topUpWords} on ${fundingOriginWords()} (or ${rhStable.symbol} on ${chain.name}), tell me when it's there, and I'll run the full $${buyUsd}.${inflightSuffix}`,
              clarify: {
                question: `Run the size your wallet covers?`,
                options: [...downsized.chips, { label: 'Not now', resume: 'Never mind — leave my funds where they are.' }],
              },
              buildPath: 'native-lifi-fund-offer',
              workingContext: pendingFunding,
            })
          }
        }
        // Nothing covers it — but a shortfall claim is only honest over
        // chains that actually scanned (advice.copy carries the per-chain
        // accounting, gas-stranded holdings and failed reads included).
        trace({
          type: 'note',
          level: 'warn',
          label: `funding layer: ${rhStable.symbol} short on ${chain.name} and the scan (${advice.copy}) can't cover the ~$${needUsd} plan — honest refusal, no build`,
        })
        // The one true dead end: no artifact, just homework. When the on-ramp
        // door is open, offer it — the chip names THIS ask and carries it as
        // its resume, so the trip through Coinbase doesn't lose the intent.
        const rhFundChip = fundChipFor({
          needUsd,
          actionLabel: acquiring ? `get $${buyUsd} of ${rhStable.symbol}` : `buy $${buyUsd} of ${buySym}`,
          // Restated canonically, never echoed: the resume must round-trip the
          // parse ladder, and the house phrasing provably does (audit:asks).
          resume: acquiring ? `I need $${buyUsd} of ${rhStable.symbol}` : `Buy $${buyUsd} of ${buySym}`,
        })
        return NextResponse.json({
          reply:
            `🌉 Here's where this stands: ${acquiring ? 'you asked for' : 'the buy needs'} ~$${buyUsd} of ${rhStable.symbol} on ${chain.name} and the wallet holds ~$${holdingUsd.toFixed(2)} there. ` +
            `Across the chains I can bridge from I see: ${advice.copy} — not enough yet for the ~$${needUsd} plan${includeGas ? ' (gas leg included)' : ''}.${floorSuffix} ` +
            (rhFundChip
              ? buysEth
                ? `You can add it with a card or bank below — it lands as ETH on ${ONRAMP_NETWORK_LABEL[rhFundChip.fund?.network ?? 'ethereum']}, the ETH this buy is for, and I'll offer to move it the rest of the way to ${chain.name} (no swap needed). The preset is a little over the plan so the card fee and the move don't leave you short.${inflightSuffix}`
                : `You can add it with a card or bank below — it lands as ETH on ${ONRAMP_NETWORK_LABEL[rhFundChip.fund?.network ?? 'ethereum']}, which covers the gas, and I'll swap and bridge it the rest of the way. The preset is a little over the plan so the card fee, the gas and the swap don't leave you short.${inflightSuffix}`
              : `Here's what unlocks it: top up ${topUpWords} on ${fundingOriginWords()} (or ${rhStable.symbol} on ${chain.name}), tell me when it's there, and I'll pick it up from that point — nothing was built or spent in the meantime.${inflightSuffix}`),
          ...(rhFundChip
            ? {
                clarify: {
                  question: 'Add the funds and run it?',
                  options: [rhFundChip, { label: 'Not now', resume: 'Never mind — leave my funds where they are.' }],
                },
              }
            : {
                // No card door (closed, or the plan is past one checkout):
                // the reply used to end on homework with nothing to press.
                // "check again" is the pending funding's own recheck verb
                // (lib/lifi-bridge parseRhFundingFollowUp), so the chip
                // re-runs the scan and picks the buy up where it stopped.
                clarify: {
                  question: 'Topped up?',
                  options: [
                    { label: 'I added funds: check again', resume: 'check again' },
                    { label: 'Not now', resume: 'Never mind — leave my funds where they are.' },
                  ],
                },
              }),
          workingContext: pendingFunding,
        })
      } else if (acquiring && !convertingFrom) {
        const holdingUsd = Number(shortfall.usdgAtoms) / 10 ** rhStable.decimals
        trace({ type: 'status', label: `funding layer: acquisition target already covered (~$${holdingUsd.toFixed(2)} ${rhStable.symbol} on ${chain.name}) — nothing to move` })
        return NextResponse.json({
          reply: `💰 Covered already — you hold ~$${holdingUsd.toFixed(2)} of ${rhStable.symbol} on ${chain.name}, at or above the $${Number(intent.sellAmountHuman).toFixed(2)} you asked for. Nothing needs to move; ask for the trade whenever you're ready.`,
        })
      }
    } catch {
      /* balance reads unavailable → the normal build path below fails closed
         on its own. EXCEPT an acquisition: there is no venue build behind it
         (USDG→USDG), so answer honestly instead of falling through. */
      if (acquiring) {
        return NextResponse.json({
          reply: `🌉 I couldn't read your balances just now, so I won't plan the ${rhStable.symbol} top-up blind — say "check again" in a moment and I'll re-scan.`,
        })
      }
    }
  }

  // ── Universal funding plan (same-chain swaps): a market swap whose sell
  // token the wallet can't cover offers fund-then-swap chips — the swap
  // segment compiles as a job step through the SAME venue cascade
  // (lib/swap-exec.ts). Robinhood Chain keeps its LiFi plan above.
  //
  // THE RULE (squad QA P-1, prod-verified 2026-09-08): a KNOWN shortfall
  // never reaches a venue build. The Uniswap build simulates and fails
  // closed on its own; the CoW quote does NOT — CoW's API quotes any
  // amount for any address — so when the funding plan came back null (a
  // rate-limited scan, an unpriceable token) the market branch used to
  // fall through and an EMPTY wallet got a signable order: the stranger
  // signs, the beacon records "signed", nothing ever fills. Now: known
  // short + no plan = honest refusal; unreadable balance = hold, never
  // build blind ("an RPC error is not chain state"). Limit orders are the
  // one exemption — a resting CoW order really does settle whenever the
  // funds arrive — and the reply says so instead of staying silent.
  let limitFundingNote: string | null = null
  if (walletAddress && chainId !== ROBINHOOD_CHAIN_ID && FUNDING_CHAIN_WORD[chainId]) {
    const isLimit = intent.mode === 'limit'
    let readFailed: string | null = null
    try {
      const sellSym = intent.sellToken.toUpperCase()
      const isEthSell = sellSym === 'ETH'
      const sellAddr = isEthSell ? null : resolveToken(intent.sellToken, chainId)
      const client = publicClientFor(chainId)
      if (client && (isEthSell || sellAddr)) {
        // The gas a swap must leave behind, MEASURED from the chain's fees
        // (lib/gas-floor): the static DEST_GAS_FLOOR_ETH was 23× mainnet's
        // real cost and walled a wallet holding $6.95 of ETH from a $2 buy.
        const gasFloorLive = await liveSwapGasFloorEth(chainId)
        if (gasFloorLive.measured) trace({ type: 'note', level: 'info', label: `native swap layer: ${chain.name} swap gas floor measured at ${gasFloorLive.floorEth.toFixed(6)} ETH from live fees (static ${DEST_GAS_FLOOR_ETH[chainId] ?? 0.0002})` })
        const balanceAtoms = isEthSell
          ? await client.getBalance({ address: walletAddress as `0x${string}` })
          : await client.readContract({ address: sellAddr as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [walletAddress as `0x${string}`] })
        const held = Number(balanceAtoms) / 10 ** sellDec
        const heldWord = held.toFixed(6).replace(/\.?0+$/, '') || '0'
        // An ETH sell must also leave gas for the swap itself.
        const needTotal = Number(intent.sellAmountHuman) + (isEthSell ? gasFloorLive.floorEth : 0)
        // A whole-holding sell was sized off THIS balance a moment ago (the
        // ETH floor already subtracted) — a float epsilon must never turn it
        // into a phantom shortfall offer.
        if (!intent.sellAll && held < needTotal && isLimit) {
          limitFundingNote = `Your wallet holds ${heldWord} ${sellSym} on ${chain.name} right now — a resting CoW order fills only once the ${intent.sellAmountHuman} ${sellSym} (and the CoW approval) is there, so signing it ahead of the deposit is fine; it just waits.`
          trace({ type: 'note', level: 'info', label: `native swap layer: limit order on ${heldWord} ${sellSym} held (< ${needTotal}) — CoW settles when funded, saying so` })
        } else if (!intent.sellAll && held < needTotal) {
          const buySym = intent.buyToken.toUpperCase()
          // Spending a stable is a BUY ("Buy $50 of ETH" spends USDC): every
          // line of the funding answer names it that way, not "the swap".
          const sellIsStable = !!sellAddr && chain.stables[sellAddr.toLowerCase()] !== undefined
          // Before moving money: can the wallet already PAY for this buy from
          // where its money sits? Only when the ask pinned no chain
          // (lib/swap-spend-retarget). "buy $2 of UNI" defaulted to Base and
          // its spend to USDC there; the wallet held $6.95 of ETH on
          // Ethereum, where UNI lives — a one-swap answer the funding layer
          // priced as a bridge and walled (2026-09-24).
          const buyDollars = buyDollarsOf({ sellIsStable, sellAmountUsd: intent.sellAmountUsd, sellAmountHuman: intent.sellAmountHuman })
          if (opts.allowRetarget && buyDollars !== null && intent.mode !== 'limit') {
            const scan = await scanFundingSources(walletAddress).catch(() => null)
            if (scan) {
              const chainIds = FUNDING_SCAN_CHAINS.filter((id) => scan.readChains.includes(FUNDING_CHAIN_WORD[id]))
              await Promise.all(chainIds.map((id) => ensureTokenList(id).catch(() => {})))
              const floors = await Promise.all(chainIds.map((id) => liveSwapGasFloorEth(id)))
              // A symbol on a chain's list is not a market there, nor always
              // the same coin (Ethereum's "HYPE" is Hyperbolic Protocol): the
              // buy only follows the money to a chain where it trades.
              const markets = await spotMarketChainsLive(buySym, chainIds, chainId)
              const facts = chainIds.map((id, i) => ({
                chainId: id,
                chainWord: FUNDING_CHAIN_WORD[id],
                chainName: chainById(id)?.name ?? FUNDING_CHAIN_WORD[id],
                buyListed: !!resolveToken(buySym, id) && markets.includes(id),
                gasFloorEth: floors[i].floorEth,
              }))
              const picks = planSpendRetarget({ buyToken: buySym, dollars: buyDollars, chainId }, scan, facts)
              // Best first, and a candidate no venue can fill is not the
              // answer: the next one is tried, and when none builds the
              // funding layer below moves the money to where the buy sits
              // (2026-12-15: USDT on Ethereum had no pool into the token, the
              // turn ended on that miss, and the bridge was never offered).
              for (const pick of picks.slice(0, SPEND_RETARGET_TRIES)) {
                const intent2 = parseSwapIntent(pick.resume)
                const chain2 = chainById(pick.chainId)
                if (!intent2 || intent2.problem || !intent2.buyToken || !chain2) continue
                // The ETH lane builds on Uniswap (a CoW order would want WETH);
                // a chain with no CoW book builds on Uniswap; otherwise the
                // venue the set picked stands.
                const venue2: 'uniswap' | 'cow' = pick.lane === 'eth' || !chain2.cow ? 'uniswap' : venue
                trace({
                  type: 'status',
                  label: `spend retarget: ${sellSym} short on ${chain.name} (holds ${heldWord}) but ${pick.reason} — rebuilding as “${pick.resume}” on ${venue2 === 'uniswap' ? 'Uniswap' : 'CoW'} (${picks.length} candidate${picks.length === 1 ? '' : 's'}: ${picks.map((p) => `${p.token}@${p.chainWord}`).join(', ')})`,
                })
                const inner = await prepareSwapTurnCore(intent2, walletAddress, venue2, ctx, trace, chain2.id, feeBps, sized, { allowRetarget: false })
                const body = (await inner.json().catch(() => null)) as Record<string, unknown> | null
                if (!body) return inner
                const built = !!(body.txChain || body.order || body.txRequest)
                // A miss (no pool, no quote) moves on; a guard or policy
                // refusal is an answer and is shown as one.
                if (!built && body.blocked !== true) {
                  trace({ type: 'note', level: 'info', label: `spend retarget: “${pick.resume}” did not build (${String(body.buildPath ?? 'no artifact')}) — trying the next way to pay` })
                  continue
                }
                const note = spendRetargetNote({ buyToken: buySym, dollars: buyDollars, fromChainName: chain.name, fromToken: sellSym, pick, built })
                if (typeof body.reply === 'string') body.reply = `${note}\n\n${body.reply}`
                body.spendRetarget = { fromChainId: chainId, fromToken: sellSym, toChainId: chain2.id, lane: pick.lane, token: pick.token, resume: pick.resume, built }
                return NextResponse.json(body, { status: inner.status })
              }
              trace({ type: 'note', level: 'info', label: `spend retarget: no chain where the wallet can pay $${buyDollars} of ${buySym} outright (read ${scan.readChains.join(', ')}; ${buySym} trades on ${markets.map((id) => FUNDING_CHAIN_WORD[id]).join(', ') || 'none of them'}; ${picks.length} candidate${picks.length === 1 ? '' : 's'}) — asking the funding layer` })
            }
          }
          const offer = await offerFundingPlan({
            user: walletAddress,
            need: {
              chainId,
              token: sellSym,
              amountHuman: Number((needTotal - held).toFixed(6)),
              followupResume: `swap ${intent.sellAmountHuman} ${sellSym} for ${buySym} on ${FUNDING_CHAIN_WORD[chainId]}`,
              actionLabel: sellIsStable ? 'the buy' : 'the swap',
              // A holding of what the swap BUYS never funds it: "Buy $50 of
              // ETH" from an ETH-only wallet planned ETH → USDC → ETH.
              buyToken: buySym,
              // A dollar stable with none of it on this chain: the planner may
              // answer with the swap straight across when the stable itself
              // cannot be bridged here (USDT onto Base, 2026-12-14).
              ...(isDollarSymbol(sellSym) && held < 0.01 ? { stableSell: { amountHuman: intent.sellAmountHuman } } : {}),
            },
            trace,
          })
          if (offer && 'insufficient' in offer) {
            // The honest refusal, plus the card door when this is a BUY the
            // wallet can't fund (lib/swap-shortfall): an empty wallet reading
            // "top up any of those chains" had no way forward at all (live
            // 2026-09-15, a stranger from a tweet, "Buy $50 of ETH" twice).
            const turn = swapShortfallTurn({
              ask: {
                chainName: chain.name,
                chainWord: FUNDING_CHAIN_WORD[chainId],
                sellToken: sellSym,
                buyToken: buySym,
                sellAmountHuman: intent.sellAmountHuman,
                ...(intent.sellAmountUsd ? { sellAmountUsd: intent.sellAmountUsd } : {}),
                sellIsStable,
                heldHuman: heldWord,
              },
              refusal: offer,
            })
            const door = turn.clarify?.options[0]?.fund
            trace({
              type: 'note',
              level: 'warn',
              label: `native swap layer: ${sellSym} short on ${chain.name} (holds ${heldWord}) and the funding scan can't cover the ~$${offer.needUsd} plan${offer.empty ? ' — the wallet is empty on every scanned chain' : ''} — ${door ? `honest refusal + a card chip (${door.completes ? `the $${door.presetFiatUsd} of ETH delivery IS the buy` : `$${door.presetFiatUsd} preset, the cascade spends it on return`})` : 'honest refusal, no card door'}`,
            })
            return NextResponse.json(turn)
          }
          if (offer) return NextResponse.json({ ...offer, reply: `🌉 ${offer.reply}` })
          // null → the plan couldn't be drawn (scan or price unavailable).
          // The shortfall itself is KNOWN — refuse by name, never hand a
          // known-short wallet to a venue that would quote it anyway.
          trace({ type: 'note', level: 'warn', label: `native swap layer: ${sellSym} short on ${chain.name} (holds ${heldWord}, needs ${needTotal}) and no funding plan could be drawn — honest refusal, no build` })
          return NextResponse.json({
            reply: `🔄 The swap sells ${intent.sellAmountHuman} ${sellSym} on ${chain.name} and the wallet holds ${heldWord}${isEthSell ? ' (the swap also needs a little ETH left for gas)' : ''}. I couldn't draw a top-up plan from your other chains just now — send ${sellSym} to this wallet on ${chain.name} (or USDC/ETH on ${fundingOriginWords()}), then ask again. Nothing was built.`,
            buildPath: 'native-swap-short',
          })
        } else if (!isEthSell && !isLimit) {
          // The #1 predicted stranger failure (squad 2026-08-18 premortem):
          // $25 USDC and ZERO ETH on Base → an approve→swap chain whose first
          // tx can't be paid for; the wallet errors and nothing in the chat
          // said why. ERC-20 sells need native gas on the swap chain the same
          // way ETH sells carry the floor above — pre-read it, and when it's
          // short answer the funding path (gas-only probe: a gas leg from
          // another chain, the stranded-USDC rescue, or the honest naming),
          // never a chain the wallet cannot sign.
          const gasWei = await client.getBalance({ address: walletAddress as `0x${string}` })
          const gasFloor = gasFloorLive.floorEth
          const gasHeld = Number(gasWei) / 1e18
          // A CoW order is gasless ONLY once the VaultRelayer allowance is in
          // place — with it, a zero-ETH wallet can still sign and settle; without
          // it the approve tx needs gas exactly like the Uniswap chain does.
          let gaslessCow = false
          if (gasHeld < gasFloor && venue === 'cow') {
            const sellAtoms = BigInt(humanToAtoms(intent.sellAmountHuman, sellDec) ?? '0')
            const allowance = await client.readContract({ address: sellAddr as `0x${string}`, abi: erc20Abi, functionName: 'allowance', args: [walletAddress as `0x${string}`, COW_VAULT_RELAYER as `0x${string}`] }).catch(() => BigInt(0))
            gaslessCow = sellAtoms > BigInt(0) && allowance >= sellAtoms
          }
          if (gasHeld < gasFloor && !gaslessCow) {
            const buySym = intent.buyToken.toUpperCase()
            trace({ type: 'note', level: 'warn', label: `native swap layer: ${sellSym} covers the sell but ${chain.name} holds ${gasHeld.toFixed(6)} ETH for gas (< ${gasFloor}) — the approve/swap couldn't be paid for; asking the funding layer for a gas leg` })
            const gasOffer = await offerFundingPlan({
              user: walletAddress,
              need: {
                chainId,
                token: sellSym,
                amountHuman: 0,
                followupResume: `swap ${intent.sellAmountHuman} ${sellSym} for ${buySym} on ${FUNDING_CHAIN_WORD[chainId]}`,
                actionLabel: 'the swap',
              },
              trace,
            })
            const gasLine = `Your ${intent.sellAmountHuman} ${sellSym} is on ${chain.name}, but the wallet holds ${gasHeld > 0 ? `only ${gasHeld.toFixed(6).replace(/\.?0+$/, '')}` : 'no'} ETH there — the approve + swap can't be paid for (about ${gasFloor} ETH covers it).`
            if (gasOffer && 'insufficient' in gasOffer) {
              return NextResponse.json({ reply: `⛽ ${gasLine} ${gasOffer.insufficient} Send a little ETH to ${chain.name} and ask again.`, buildPath: 'native-swap-gas' })
            }
            if (gasOffer) return NextResponse.json({ ...gasOffer, reply: `⛽ ${gasLine} ${gasOffer.reply}` })
            // null → scan unavailable; the venue build below fails closed on its own
          }
        }
      }
    } catch (err) {
      readFailed = err instanceof Error ? err.message.split('\n')[0].slice(0, 120) : 'the RPC did not answer'
    }
    if (readFailed && !isLimit) {
      // Not chain state — but building blind is exactly how an empty wallet
      // ends up with a signable CoW order. Hold; the user retries in a moment.
      trace({ type: 'note', level: 'warn', label: `native swap layer: balance read failed on ${chain.name} (${readFailed}) — holding the build rather than quoting blind` })
      return NextResponse.json({
        reply: `🔄 I couldn't read your ${intent.sellToken.toUpperCase()} balance on ${chain.name} just now (the RPC didn't answer), so I won't build the swap blind — try again in a moment.`,
        buildPath: 'native-swap-hold',
      })
    }
  }

  let buyAmountAtLeast: string | undefined
  if (intent.mode === 'limit') {
    if (!chain.cow) {
      // Resting limit orders are an order-book feature — CoW isn't on this
      // chain, and Uniswap v3 has no native limit orders. Honest reply.
      trace({ type: 'note', level: 'warn', label: `limit order asked on ${chain.name}, but CoW's order book isn't there — no build` })
      return NextResponse.json({
        reply: `🔄 Resting limit orders run on CoW's order book, which isn't live on ${chain.name}. I can build a market swap there instead — or place the limit order on Base/Ethereum/Arbitrum.`,
      })
    }
    const buyDec = tokenDecimals(intent.buyToken, chainId)
    if (buyDec === null) {
      trace({ type: 'note', level: 'warn', label: `unknown token “${intent.buyToken}” on ${chain.name} — no build` })
      return NextResponse.json({
        reply: `🔄 I don't know the token “${intent.buyToken}” on ${chain.name} — use a known symbol (${knownSymbols}, …).`,
      })
    }
    buyAmountAtLeast = humanToAtoms(intent.buyAmountAtLeastHuman ?? '', buyDec) ?? undefined
    if (!buyAmountAtLeast) {
      trace({ type: 'note', level: 'warn', label: `couldn't read the limit price “${intent.buyAmountAtLeastHuman}” — no build` })
      return NextResponse.json({ reply: `🔄 Couldn't read the limit price “${intent.buyAmountAtLeastHuman}”.` })
    }
  }

  // ── Uniswap venue: on-chain SwapRouter02 transaction (market swaps only —
  //    resting limit orders are an order-book feature, so those stay on CoW
  //    with a note). Uniswap-pure build; cross-app guardrails inside.
  // ── THE POLICY POOL: one hooked v4 pool, the desk's attestation in the
  //    swap's hookData, the guard recovering the signer. Named in the ask;
  //    never reached by the cascade.
  if (opts.policyPool && (intent.mode ?? 'swap') === 'swap') {
    return await preparePolicyPoolTurn(intent, walletAddress, chainId, ctx, trace, feeBps, opts.policyPool)
  }

  if (venue === 'uniswap' && (intent.mode ?? 'swap') === 'swap') {
    trace({ type: 'select', service: 'Uniswap (native venue)', endpoint: `quote → SwapRouter02 tx build on ${chain.name}`, priceUsd: 0, reason: 'native swap layer — Pantessa builds the tx deterministically, guardrails before anything is offered' })
    try {
      const uni = await buildUniswapSwap({
        sellToken: intent.sellToken,
        buyToken: intent.buyToken,
        amountHuman: intent.sellAmountHuman,
        from: walletAddress,
        chainId,
        feeBps,
        // The creator's half, paid in the swap when the pair has a stable
        // side — resolved from the link row or the wallet's referral.
        creator: await resolveCreatorPayout({ wallet: walletAddress, linkSlug: turnScope()?.linkSlug }),
      })
      if (uni.blocked) {
        const reasons = uni.guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note).join(' ')
        trace({ type: 'note', level: 'warn', label: `guardrails REFUSED the Uniswap swap: ${(reasons || 'a safety check failed.').slice(0, 200)}` })
        return NextResponse.json({
          reply: `🚫 Swap built but refused by your guardrails: ${reasons || 'a safety check failed.'}`,
          guardrails: uni.guardrails,
          blocked: true,
        })
      }
      const warns = uni.guardrails.checks.filter((c) => !c.ok && c.level === 'warn').map((c) => `⚠️ ${c.note}`)
      if (uni.approveTx) {
        // Two-step: ONE self-advancing card carries approve AND swap — the
        // user never re-sends the message (step 1's green "Confirmed" read as
        // done; first-time users walked away without swapping). The swap step
        // is re-quoted server-side when the approval confirms (refresh
        // recipe) — prices move while approvals mine.
        const sell = intent.sellToken.toUpperCase()
        const buy = intent.buyToken.toUpperCase()
        // A partial allowance on a token whose approve() refuses to change a
        // live one (Ethereum USDT) puts a reset to zero in front — three steps,
        // and the re-quote still aims at the last.
        const approvalSteps = v3ApprovalSteps(uni, sell)
        const resets = !!uni.resetTx
        trace({ type: 'status', label: `guardrails passed — ${resets ? 'reset → ' : ''}approve → swap card built (${intent.sellAmountHuman} ${sell} → ${buy}), awaiting signature` })
        return NextResponse.json({
          reply: `🔏 ${uni.summary}\n🔗 ${resets ? `Three steps in the card below — ${sell} won't change an allowance that's already set, so the first step clears your older, smaller one, the second is the ${sell} approval` : `Two steps in the card below — sign the ${sell} approval`}, and the swap appears automatically once it confirms (re-quoted fresh). Nothing to retype.${warns.length ? `\n${warns.join('\n')}` : ''}`,
          txChain: {
            summary: uni.summary,
            steps: [
              ...approvalSteps,
              { label: 'swap', title: `Swap ${intent.sellAmountHuman} ${sell} → ${buy}`, tx: uni.swapTx, validUntil: uni.validUntil },
            ],
            refresh: {
              kind: 'uniswap-swap',
              stepIndex: approvalSteps.length,
              params: { sellToken: intent.sellToken, buyToken: intent.buyToken, amountHuman: intent.sellAmountHuman, chainId: String(chainId), ...(feeBps !== undefined ? { feeBps: String(feeBps) } : {}), ...(turnScope()?.linkSlug ? { linkSlug: turnScope()!.linkSlug! } : {}), ...creatorStamp(uni.creatorPaid) },
            },
          },
          buildPath: 'native-swap-uniswap',
          guardrails: uni.guardrails,
          // Invariant #11: the artifact is a pending action — "make it 2" /
          // "cancel that" next turn resolve against this, not re-parsed prose.
          workingContext: swapWorkingContext(intent, 'uniswap', ctx, chainId),
        })
      }
      trace({ type: 'status', label: `guardrails passed — swap tx built (${intent.sellAmountHuman} ${intent.sellToken.toUpperCase()} → ${intent.buyToken.toUpperCase()} on ${chain.name}), awaiting signature` })
      // One step, but still a CHAIN: SendTxChain's deadline watch re-quotes
      // before validUntil lapses. A bare txRequest has no refresh recipe —
      // clicked after the deadline, the wallet's gas estimate reverts and the
      // fee fallback paints the 2^50 sentinel (the 2026-07-14 AAPL incident).
      return NextResponse.json({
        reply: `🔏 ${uni.summary}${warns.length ? `\n${warns.join('\n')}` : ''}`,
        txChain: {
          summary: uni.summary,
          steps: [
            { label: 'swap', title: `Swap ${intent.sellAmountHuman} ${intent.sellToken.toUpperCase()} → ${intent.buyToken.toUpperCase()}`, tx: uni.swapTx, validUntil: uni.validUntil },
          ],
          refresh: {
            kind: 'uniswap-swap',
            stepIndex: 0,
            params: { sellToken: intent.sellToken, buyToken: intent.buyToken, amountHuman: intent.sellAmountHuman, chainId: String(chainId), ...(feeBps !== undefined ? { feeBps: String(feeBps) } : {}), ...(turnScope()?.linkSlug ? { linkSlug: turnScope()!.linkSlug! } : {}), ...creatorStamp(uni.creatorPaid) },
          },
        },
        buildPath: 'native-swap-uniswap',
        guardrails: uni.guardrails,
        workingContext: swapWorkingContext(intent, 'uniswap', ctx, chainId),
      })
    } catch (err) {
      // The v3 pool sits off the stock's tape (lib/stock-tape): the build it
      // would offer is slippage-bounded to a wrong price. Skip it like a
      // missing pool — v4, then the chain's own venue — and name it if
      // nothing down the cascade fills near the tape.
      if (err instanceof OffTapeError) {
        trace({ type: 'note', level: 'warn', label: `tape guard: ${err.message.slice(0, 220)} — skipping the pool` })
        if (chain.uniswapV4) return await prepareUniswapV4Turn(intent, walletAddress, chainId, ctx, trace, feeBps, err)
        return NextResponse.json({ reply: `🚫 ${err.message} Nothing was built, no signature needed.`, blocked: true, buildPath: 'native-swap-off-tape' })
      }
      if (err instanceof TapeUnavailableError) return tapeHoldReply(err, trace)
      // v3 has no pool → fall through to the guarded v4 layer where the chain
      // carries one (Robinhood's tokenized stocks are v4-only). Pairs v3 CAN
      // fill never reach here — v4 is strictly the fallback.
      if (err instanceof NoV3PoolError && chain.uniswapV4) {
        trace({ type: 'status', label: `no v3 pool for the pair on ${chain.name} — trying the Uniswap v4 fallback (tokenized-stock pools live there)` })
        return await prepareUniswapV4Turn(intent, walletAddress, chainId, ctx, trace, feeBps)
      }
      const msg = err instanceof Error ? err.message : 'quote failed'
      trace({ type: 'note', level: 'warn', label: `Uniswap build failed: ${msg.slice(0, 200)}` })
      return NextResponse.json(buildFailedTurn('Uniswap swap', err, swapAskSentence(intent, FUNDING_CHAIN_WORD[chainId]) ?? '', '🔄 '))
    }
  }

  const cowNote =
    venue === 'uniswap' && intent.mode === 'limit'
      ? '\n🔀 Resting limit orders run on the CoW order book (fee comes from surplus when filled) — Uniswap v3 has no native limit orders.'
      : ''
  if (cowNote) {
    trace({ type: 'note', level: 'info', label: 'limit order re-routed to the CoW order book — Uniswap v3 has no native resting orders' })
  }

  trace({ type: 'select', service: 'CoW Protocol (native venue)', endpoint: `quote → EIP-712 ${intent.mode === 'limit' ? 'limit ' : ''}order build on ${chain.name}`, priceUsd: 0, reason: 'native swap layer — Pantessa builds the order deterministically, guardrails before anything is offered' })
  try {
    const built = await buildGuardrailedOrder({
      mode: intent.mode ?? 'swap',
      chainId,
      sellToken: intent.sellToken,
      buyToken: intent.buyToken,
      sellAmount,
      buyAmountAtLeast,
      from: walletAddress,
      feeBps,
    })
    if (built.blocked || !built.artifact || built.artifact.kind !== 'eip712-order') {
      const reasons = built.guardrails.checks
        .filter((c) => !c.ok && c.level === 'block')
        .map((c) => c.note)
        .join(' ')
      trace({ type: 'note', level: 'warn', label: `guardrails REFUSED the CoW order: ${(reasons || 'a safety check failed.').slice(0, 200)}` })
      return NextResponse.json({
        reply: `🚫 Order built but refused by your guardrails: ${reasons || 'a safety check failed.'}`,
        guardrails: built.guardrails,
        blocked: true,
      })
    }
    const warns = built.guardrails.checks
      .filter((c) => !c.ok && c.level === 'warn')
      .map((c) => `⚠️ ${c.note}`)
    trace({ type: 'status', label: `guardrails passed — EIP-712 ${intent.mode === 'limit' ? 'limit ' : ''}order built (${intent.sellAmountHuman} ${intent.sellToken.toUpperCase()} → ${intent.buyToken.toUpperCase()} on ${chain.name}), awaiting signature` })
    return NextResponse.json({
      reply: `🔏 ${built.summary}${cowNote}${limitFundingNote ? `\n💤 ${limitFundingNote}` : ''}${warns.length ? `\n${warns.join('\n')}` : ''}`,
      orderRequest: built.artifact.order,
      buildPath: 'native-swap-cow',
      guardrails: built.guardrails,
      // The ONE affordability exemption, declared by the layer that knows:
      // a resting limit order really does settle whenever the funds arrive
      // (the 💤 line above says so) — the exit gate honors this and only this.
      ...(intent.mode === 'limit' ? { affordability: { exempt: 'resting-limit-order' as const } } : {}),
      // Invariant #11: the order awaits SignOrderButton — write it as the
      // pending action so amount amendments and cancels resolve against it.
      workingContext: swapWorkingContext(intent, 'cow', ctx, chainId),
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'quote failed'
    trace({ type: 'note', level: 'warn', label: `CoW order build failed: ${msg.slice(0, 200)}` })
    return NextResponse.json(buildFailedTurn('swap', err, swapAskSentence(intent, FUNDING_CHAIN_WORD[chainId]) ?? '', '🔄 '))
  }
}

/**
 * No tape to check a Robinhood Chain stock fill against (lib/stock-tape):
 * the feed didn't answer (hold — try again), the last print is too old, or
 * no feed lists the stock at all (refused by name). Nothing is built blind.
 */
function tapeHoldReply(err: TapeUnavailableError, trace: (event: unknown) => void) {
  trace({ type: 'note', level: 'warn', label: `tape guard: no usable tape for ${err.symbol} (${err.reason}: ${err.detail}) — ${err.permanent ? 'refusing by name' : 'holding the build'}` })
  return NextResponse.json({
    reply: `${err.permanent ? '🚫' : '🔄'} ${err.message}`,
    buildPath: err.permanent ? 'native-swap-off-tape' : 'native-swap-hold',
    ...(err.permanent ? { blocked: true } : {}),
  })
}

/** The swap turn's options with the policy pool route on them: the pool is
 *  one venue on one chain, so the spend retarget never moves its build. */
function withPolicyPoolRoute(route: PolicyPoolRoute | null, opts: SwapTurnOpts): SwapTurnOpts {
  return route ? { ...opts, allowRetarget: false, policyPool: route } : opts
}

/** The desk intent bound to this turn's link (if any) → the policy pool route. */
async function policyPoolRouteForTurn(message: string, linkSlug: string | undefined): Promise<PolicyPoolRoute | null> {
  const row = linkSlug
    ? await prismaDb.brokerIntent.findFirst({ where: { linkSlug }, select: { id: true, origin: true, plan: true } }).catch(() => null)
    : null
  return policyPoolRouteFor({
    message,
    intent: row ? { id: row.id, origin: readDeskOrigin(row.origin), plan: row.plan } : null,
    fallbackId: `chat-${mintSlug(10)}`,
  })
}

/** The pool's chain when it is first-class AND differs from the turn's: the
 *  turn moves there (TRYIT lane, 2026-11-02). Null = stay (same chain, no
 *  pool, a half-configured pool, or a pool chain the registry doesn't carry
 *  — the preflight below then says so honestly). */
function policyPoolChainSwitch(chainId: number): { chain: NonNullable<ReturnType<typeof chainById>>; line: string } | null {
  let cfg: ReturnType<typeof policyPoolConfig>
  try {
    cfg = policyPoolConfig()
  } catch {
    return null
  }
  if (!cfg || cfg.chainId === chainId) return null
  const chain = chainById(cfg.chainId)
  if (!chain) return null
  return { chain, line: `The policy pool lives on ${cfg.chainName} — this turn builds there, not on ${policyPoolChainName(chainId)}; your wallet switches when you sign.` }
}

/** Why a policy-pool ask can't build on this turn's chain — or null when it can. */
function policyPoolPreflight(chainId: number, mode: SwapIntent['mode']): string | null {
  if ((mode ?? 'swap') !== 'swap') return 'The policy pool takes market swaps only — a resting limit order lives on the CoW order book, outside the pool. Nothing was built.'
  let cfg: ReturnType<typeof policyPoolConfig>
  try {
    cfg = policyPoolConfig()
  } catch (err) {
    return `The policy pool is half-configured: ${err instanceof Error ? err.message : String(err)} Nothing was built.`
  }
  if (!cfg) return 'The policy pool is not deployed yet — nothing was built. The plain swap venues are still here: say the same ask without "through the policy pool".'
  if (cfg.chainId !== chainId) return `The policy pool runs on ${cfg.chainName}, not ${policyPoolChainName(chainId)} — nothing was built.`
  return null
}

/**
 * THE POLICY POOL turn (squad 2026-11-02). Same trust shape as the v4 turn —
 * deterministic build, the calldata guard inside the builder (block-level
 * check withholds the artifact), one self-advancing SendTxChain, the swap
 * step re-quoted through /api/tx/refresh — plus the desk policy BEFORE the
 * build (a typed refusal, no artifact) and the desk's signed attestation in
 * the swap's hookData, which the guard decodes and verifies against the
 * pinned policy signer. The refresh recipe carries the intent id and origin
 * so a re-quote re-attests the SAME intent (single use on-chain).
 */
async function preparePolicyPoolTurn(
  intent: SwapIntent,
  walletAddress: string,
  chainId: number,
  ctx: WorkingContext | undefined,
  trace: (event: unknown) => void,
  feeBps: number | undefined,
  route: PolicyPoolRoute,
) {
  const chainName = policyPoolChainName(chainId)
  trace({ type: 'select', service: 'The policy pool (native venue)', endpoint: `desk policy → attestation → V4 Quoter → Universal Router build on ${chainName}`, priceUsd: 0, reason: 'the ask named the policy pool — the desk attests this one intent and the hook refuses every other swap into the pool' })
  try {
    const built = await buildPolicyPoolSwap({
      sellToken: intent.sellToken!,
      buyToken: intent.buyToken!,
      amountHuman: intent.sellAmountHuman!,
      from: walletAddress,
      chainId,
      feeBps,
      creator: await resolveCreatorPayout({ wallet: walletAddress, linkSlug: turnScope()?.linkSlug }),
      intentId: route.intentId,
      origin: route.origin,
      swapper: walletAddress as `0x${string}`,
    })
    if (isPolicyPoolRefusal(built)) {
      trace({ type: 'note', level: 'warn', label: `policy pool REFUSED (${built.kind}): ${built.reason.slice(0, 200)}` })
      return NextResponse.json({
        reply: `${built.kind === 'policy' ? '🚫' : '🔄'} ${built.reason}`,
        ...(built.kind === 'policy' ? { blocked: true } : {}),
        buildPath: built.buildPath,
        policyPool: { refused: built.kind, ...(built.capUsd !== undefined ? { capUsd: built.capUsd } : {}), intentId: route.intentId, origin: route.origin },
      })
    }
    if (built.blocked) {
      const reasons = built.guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note).join(' ')
      trace({ type: 'note', level: 'warn', label: `guardrails REFUSED the policy pool swap: ${(reasons || 'a safety check failed.').slice(0, 200)}` })
      return NextResponse.json({
        reply: `🚫 Swap built but refused by your guardrails: ${reasons || 'a safety check failed.'}`,
        guardrails: built.guardrails,
        blocked: true,
        buildPath: built.buildPath,
      })
    }
    const warns = built.guardrails.checks.filter((c) => !c.ok && c.level === 'warn').map((c) => `⚠️ ${c.note}`)
    const sell = intent.sellToken!.toUpperCase()
    const buy = intent.buyToken!.toUpperCase()
    trace({
      type: 'status',
      label:
        built.steps.length === 1
          ? `guardrails passed — policy pool swap tx built (${intent.sellAmountHuman} ${sell} → ${buy} on ${chainName}, attested for ${route.intentId}), awaiting signature`
          : `guardrails passed — ${built.steps.length}-step policy pool card built (${intent.sellAmountHuman} ${sell} → ${buy}, Permit2 approvals + attested swap), awaiting signature`,
    })
    return NextResponse.json({
      reply:
        built.steps.length === 1
          ? `🔏 ${built.summary}${warns.length ? `\n${warns.join('\n')}` : ''}`
          : `🔏 ${built.summary}\n🔗 ${built.steps.length} steps in the card below — v4 pulls funds through Permit2, so the approvals come first and the attested swap appears automatically once they confirm (re-quoted and re-attested fresh). Nothing to retype.${warns.length ? `\n${warns.join('\n')}` : ''}`,
      txChain: {
        summary: built.summary,
        steps: built.steps,
        refresh: {
          kind: POLICY_POOL_REFRESH_KIND,
          stepIndex: built.steps.length - 1,
          params: {
            sellToken: intent.sellToken!,
            buyToken: intent.buyToken!,
            amountHuman: intent.sellAmountHuman!,
            chainId: String(chainId),
            venue: POLICY_POOL_VENUE,
            intentId: route.intentId,
            origin: route.origin,
            ...(feeBps !== undefined ? { feeBps: String(feeBps) } : {}),
            ...(turnScope()?.linkSlug ? { linkSlug: turnScope()!.linkSlug! } : {}),
            ...creatorStamp(built.creatorPaid),
          },
        },
      },
      buildPath: built.buildPath,
      guardrails: built.guardrails,
      policyPool: { intentId: route.intentId, origin: route.origin, poolId: built.poolId, hook: built.hook, expiry: built.attestation.expiry },
      workingContext: swapWorkingContext(intent, 'uniswap', ctx, chainId),
    })
  } catch (err) {
    if (err instanceof NoV4PoolError || err instanceof GatedV4PoolError) {
      trace({ type: 'note', level: 'warn', label: `policy pool: ${err.message.slice(0, 200)}` })
      return NextResponse.json({ reply: `🔄 ${err.message}`, buildPath: POLICY_POOL_BUILD_PATH })
    }
    const msg = err instanceof Error ? err.message : 'quote failed'
    trace({ type: 'note', level: 'warn', label: `policy pool build failed: ${msg.slice(0, 200)}` })
    return NextResponse.json(buildFailedTurn('policy pool swap', err, swapAskSentence(intent, FUNDING_CHAIN_WORD[chainId]) ?? '', '🔄 '))
  }
}

/**
 * The Uniswap v4 fallback turn — reached ONLY when v3 threw NoV3PoolError on
 * a chain that carries a v4 deployment (lib/chains.ts uniswapV4). Same trust
 * shape as v3: deterministic build, calldata guard inside the builder (a
 * block-level check withholds the artifact), one self-advancing SendTxChain
 * for the Permit2 approvals + swap, and the swap step re-quoted at advance
 * time via /api/tx/refresh.
 */
async function prepareUniswapV4Turn(
  intent: SwapIntent,
  walletAddress: string,
  chainId: number,
  ctx: WorkingContext | undefined,
  trace: (event: unknown) => void,
  feeBps?: number,
  /** Set when v3's pool sat off the stock's tape — a missing v4 pool then
   *  means "try the chain's own venue", not "no pool". */
  offTape?: OffTapeError,
) {
  const chain = chainById(chainId)!
  trace({ type: 'select', service: 'Uniswap v4 (native venue)', endpoint: `V4 Quoter → Universal Router build on ${chain.name}`, priceUsd: 0, reason: 'v4 fallback — the pair has no v3 pool; Pantessa builds + verifies the router calldata deterministically' })
  try {
    const uni = await buildUniswapV4Swap({
      sellToken: intent.sellToken!,
      buyToken: intent.buyToken!,
      amountHuman: intent.sellAmountHuman!,
      from: walletAddress,
      chainId,
      feeBps,
      creator: await resolveCreatorPayout({ wallet: walletAddress, linkSlug: turnScope()?.linkSlug }),
    })
    if (uni.blocked) {
      const reasons = uni.guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note).join(' ')
      trace({ type: 'note', level: 'warn', label: `guardrails REFUSED the Uniswap v4 swap: ${(reasons || 'a safety check failed.').slice(0, 200)}` })
      return NextResponse.json({
        reply: `🚫 Swap built but refused by your guardrails: ${reasons || 'a safety check failed.'}`,
        guardrails: uni.guardrails,
        blocked: true,
      })
    }
    const warns = uni.guardrails.checks.filter((c) => !c.ok && c.level === 'warn').map((c) => `⚠️ ${c.note}`)
    const sell = intent.sellToken!.toUpperCase()
    const buy = intent.buyToken!.toUpperCase()
    // Approvals in place → ONE swap step, still a chain (never a bare
    // txRequest): the refresh recipe + validUntil put it under SendTxChain's
    // deadline watch, so a card left unsigned past the ~600s deadline is
    // re-quoted instead of reverting at the wallet's gas estimate (the
    // 2026-07-14 AAPL $32M-fee incident on Robinhood Chain).
    trace({
      type: 'status',
      label:
        uni.steps.length === 1
          ? `guardrails passed — v4 swap tx built (${intent.sellAmountHuman} ${sell} → ${buy} on ${chain.name}), awaiting signature`
          : `guardrails passed — ${uni.steps.length}-step v4 card built (${intent.sellAmountHuman} ${sell} → ${buy}, Permit2 approvals + swap), awaiting signature`,
    })
    return NextResponse.json({
      reply:
        uni.steps.length === 1
          ? `🔏 ${uni.summary}${warns.length ? `\n${warns.join('\n')}` : ''}`
          : `🔏 ${uni.summary}\n🔗 ${uni.steps.length} steps in the card below — v4 pulls funds through Permit2, so the approvals come first and the swap appears automatically once they confirm (re-quoted fresh). Nothing to retype.${warns.length ? `\n${warns.join('\n')}` : ''}`,
      txChain: {
        summary: uni.summary,
        steps: uni.steps,
        refresh: {
          kind: 'uniswap-v4-swap',
          stepIndex: uni.steps.length - 1,
          // feeBps rides the recipe (C2b): the re-quote keeps the tier, and
          // the client's telemetry stamp reads the tier from HERE.
          params: { sellToken: intent.sellToken!, buyToken: intent.buyToken!, amountHuman: intent.sellAmountHuman!, chainId: String(chainId), ...(feeBps !== undefined ? { feeBps: String(feeBps) } : {}), ...(turnScope()?.linkSlug ? { linkSlug: turnScope()!.linkSlug! } : {}), ...creatorStamp(uni.creatorPaid) },
        },
      },
      buildPath: 'native-swap-uniswap-v4',
      guardrails: uni.guardrails,
      // Invariant #11: pending action — "make it 2" / "cancel" resolve here.
      workingContext: swapWorkingContext(intent, 'uniswap', ctx, chainId),
    })
  } catch (err) {
    if (err instanceof OffTapeError || (offTape && err instanceof NoV4PoolError)) {
      const lead = offTape ?? (err as OffTapeError)
      trace({ type: 'note', level: 'warn', label: `tape guard: ${err instanceof OffTapeError ? err.message.slice(0, 200) : 'no v4 pool'} — routing to the chain's own settlement venue (LiFi)` })
      return await prepareLifiTurn(intent, walletAddress, chainId, ctx, trace, lead.message, lead)
    }
    if (err instanceof TapeUnavailableError) return tapeHoldReply(err, trace)
    if (err instanceof NoV4PoolError) {
      trace({ type: 'note', level: 'warn', label: `no v4 pool either — the pair isn't on Uniswap on ${chain.name}` })
      // "for this amount" is the tell — the pool often exists and is just
      // too thin for this size, so a smaller one is worth a tap.
      const buyingHere = !!intent.sellAmountUsd && /^(?:usd[ctgse]?|usdc\.e|dai)$/i.test(intent.sellToken!)
      const wantSym = (buyingHere ? intent.buyToken! : intent.sellToken!).toUpperCase()
      const otherSym = (buyingHere ? intent.sellToken! : intent.buyToken!).toUpperCase()
      const poolChips = noPoolChips({ symbol: wantSym, chainName: chain.name, usd: intent.sellAmountUsd ? Number(intent.sellAmountUsd) : undefined, verify: buildsNatively }, otherSym, buyingHere)
      return NextResponse.json({
        reply: `🔄 No Uniswap v3 or v4 pool on ${chain.name} can fill ${intent.sellToken!.toUpperCase()} → ${intent.buyToken!.toUpperCase()} for this amount.`,
        ...(poolChips.length ? { clarify: { question: `Try another route?`, options: poolChips } } : {}),
      })
    }
    if (err instanceof GatedV4PoolError) {
      // The pool quotes but can never execute from a direct UR call
      // (Robinhood's stock pools settle only through their backend-signed
      // DexAggregator). LiFi wraps that venue — fall through to the LiFi
      // settlement layer instead of refusing. The honest refusal survives
      // ONLY for the case where LiFi can't fill either (prepareLifiTurn).
      trace({ type: 'note', level: 'info', label: `v4 pool is venue-gated (quotes but a direct swap can't fill) — routing to the LiFi settlement venue (${err.message.slice(0, 120)})` })
      return await prepareLifiTurn(intent, walletAddress, chainId, ctx, trace, offTape ? offTape.message : err.message, offTape)
    }
    const msg = err instanceof Error ? err.message : 'quote failed'
    trace({ type: 'note', level: 'warn', label: `Uniswap v4 build failed: ${msg.slice(0, 200)}` })
    return NextResponse.json(buildFailedTurn('Uniswap swap', err, swapAskSentence(intent, FUNDING_CHAIN_WORD[chainId]) ?? '', '🔄 '))
  }
}

/**
 * The LiFi settlement turn — reached ONLY when v4 threw GatedV4PoolError:
 * the pool quotes on the public Quoter but every real fill settles through
 * the chain's own venue (Robinhood's backend-signed DexAggregator), which
 * LiFi wraps. Different trust shape, same fail-closed posture: the router
 * address is pinned, the approval is exact-amount, LiFi's price is checked
 * against our own independent v4 quote, and the swap is simulated before
 * anything is offered (lib/lifi-venue.ts). The chain carries a 0.20%
 * Pantessa fee as its own visible transfer step (lib/fees.ts).
 */
async function prepareLifiTurn(
  intent: SwapIntent,
  walletAddress: string,
  chainId: number,
  ctx: WorkingContext | undefined,
  trace: (event: unknown) => void,
  gateReason: string,
  /** Set when the trade is here because a Uniswap pool sat off the stock's
   *  tape (not because the pool is venue-gated). */
  offTape?: OffTapeError,
) {
  const chain = chainById(chainId)!
  trace({ type: 'select', service: 'LiFi (native settlement venue)', endpoint: `li.quest quote → pinned-router build on ${chain.name}`, priceUsd: 0, reason: 'the pool only fills through the chain\'s own venue — LiFi wraps it; Pantessa pins the router, cross-checks the price on-chain, and simulates before offering' })
  try {
    const built = await buildLifiSwap({
      sellToken: intent.sellToken!,
      buyToken: intent.buyToken!,
      amountHuman: intent.sellAmountHuman!,
      from: walletAddress,
      chainId,
    })
    if (built.blocked) {
      const reasons = built.guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note).join(' ')
      trace({ type: 'note', level: 'warn', label: `guardrails REFUSED the LiFi swap: ${(reasons || 'a safety check failed.').slice(0, 200)}` })
      return NextResponse.json({
        reply: `🚫 Swap built but refused by your guardrails: ${reasons || 'a safety check failed.'}`,
        guardrails: built.guardrails,
        blocked: true,
      })
    }
    const warns = built.guardrails.checks.filter((c) => !c.ok && c.level === 'warn').map((c) => `⚠️ ${c.note}`)
    const sell = intent.sellToken!.toUpperCase()
    const buy = intent.buyToken!.toUpperCase()
    trace({ type: 'status', label: `guardrails passed — ${built.steps.length}-step LiFi card built (${intent.sellAmountHuman} ${sell} → ${buy} through ${chain.name}'s own venue), awaiting signature` })
    const tapeChecked = built.guardrails.checks.some((c) => c.id === 'tape')
    const why = offTape
      ? `${offTape.message} So the trade routes through ${chain.name}'s own settlement venue via LiFi, which prices it inside the bound — Pantessa pinned the settlement contract, checked the fill against the tape, and dry-ran it.`
      : `This pair only settles through ${chain.name}'s own swap venue, so the trade routes via LiFi — Pantessa pinned the settlement contract, price-checked the fill against ${tapeChecked ? 'the tape' : 'its own on-chain quote'}, and dry-ran it.`
    return NextResponse.json({
      reply: `🔏 ${built.summary}\n🔗 ${why} The card below carries every step${built.feeHuman !== '0' ? `, including the ${built.feeHuman} ${sell} Pantessa fee as its own visible transfer` : ''}.${warns.length ? `\n${warns.join('\n')}` : ''}`,
      txChain: {
        summary: built.summary,
        steps: built.steps,
        refresh: {
          kind: 'lifi-swap',
          stepIndex: built.swapStepIndex,
          params: { sellToken: intent.sellToken!, buyToken: intent.buyToken!, amountHuman: intent.sellAmountHuman!, chainId: String(chainId) },
        },
      },
      buildPath: 'native-swap-lifi',
      guardrails: built.guardrails,
      // Invariant #11: pending action — "make it 2" / "cancel" resolve here.
      workingContext: swapWorkingContext(intent, 'lifi', ctx, chainId),
    })
  } catch (err) {
    if (err instanceof OffTapeError) {
      // The chain's own venue is off the tape too — nothing fills near the
      // stock's price, so nothing is built.
      trace({ type: 'note', level: 'warn', label: `tape guard: LiFi is off the tape too (${err.message.slice(0, 160)}) — refusing by name` })
      return NextResponse.json({ reply: `🚫 ${gateReason} ${err.message} Nothing was built, no signature needed.`, blocked: true, buildPath: 'native-swap-off-tape' })
    }
    if (err instanceof TapeUnavailableError) return tapeHoldReply(err, trace)
    if (err instanceof NoLifiRouteError) {
      // LiFi can't fill either — the ONE case that keeps the honest refusal.
      trace({ type: 'note', level: 'warn', label: `LiFi has no route either — honest refusal stands (${err.message.slice(0, 160)})` })
      return NextResponse.json({ reply: `🚫 ${gateReason} LiFi couldn't route it through that venue either — nothing was built, no signature needed.` })
    }
    const msg = err instanceof Error ? err.message : 'quote failed'
    trace({ type: 'note', level: 'warn', label: `LiFi build failed: ${msg.slice(0, 200)}` })
    return NextResponse.json(buildFailedTurn('venue-settled swap', err, swapAskSentence(intent, FUNDING_CHAIN_WORD[chainId]) ?? '', '🔄 '))
  }
}

// ── Wallet mode ──────────────────────────────────────────────────────────────

/** Probe every endpoint, derive an unsigned payment for the user's wallet. */
async function planWalletPayments(
  message: string,
  inference: McpServer,
  dataServers: McpServer[],
  mcpDataServers: McpServer[],
  listedOnly: McpServer[],
  walletAddress: string,
  smart: PlannableEndpoint[],
  notes: string[],
  history: ConversationTurn[] = [],
  workingContext?: WorkingContext,
) {
  const plan: PlannedCall[] = []

  // Kill-switch gate at PLAN time: never ask the wallet to sign a payment
  // under a frozen or revoked account. (The spend policy — allowlist, caps —
  // was retired 2026-10-30; this is the only refusal left. Denials are
  // ledgered so the audit trail shows them.)
  const owner = await getSessionAddress()
  const grant = owner ? await getActiveGrant(owner) : null
  const policy: GrantPolicy | null = grant ? toPolicy(grant) : null
  const spentToday = grant ? await spentTodayUsd(grant.id) : 0
  const spentTotal = grant ? await spentTotalUsd(grant.id) : 0
  let plannedUsd = 0
  const planGate = async (name: string, host: string, price: number): Promise<string | null> => {
    if (!policy || !grant) return null
    const violation = grantViolation(policy, host, price, spentToday + plannedUsd, spentTotal + plannedUsd)
    if (violation) {
      await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host, serviceName: name, amountUsd: 0, ok: false, note: violation })
      return violation
    }
    plannedUsd += price
    return null
  }

  for (const ds of dataServers) {
    const dsViolation = await planGate(ds.name, hostOf(ds.endpoint!), Number(ds.priceUsd ?? '0.01'))
    if (dsViolation) {
      notes.push(`${ds.name} was refused by your account's kill switch (${dsViolation}) — resume the account on the Dashboard.`)
      continue
    }
    const url = new URL(ds.endpoint!)
    url.searchParams.set(ds.queryParam ?? 'q', message)
    const challenge = await getChallenge(url.toString(), {
      method: 'GET',
      headers: { accept: 'application/json' },
    })
    const bounded = challenge ? prepareBounded(challenge, walletAddress, boundsFor(ds), notes) : { prepared: null }
    if ('refused' in bounded) continue
    plan.push({
      id: `data:${ds.slug}`,
      role: 'data',
      name: ds.name,
      host: hostOf(ds.endpoint!),
      priceUsd: ds.priceUsd ?? '0.01',
      endpoint: ds.endpoint!,
      url: url.toString(),
      prepared: bounded.prepared,
    })
  }

  // MCP data services: an x402-gated tools/call POST (flat-priced, like the MCP
  // inference path, so the plan-time body matches the execute-time body).
  for (const ds of mcpDataServers) {
    const dsViolation = await planGate(ds.name, hostOf(ds.endpoint!), Number(ds.priceUsd ?? '0.01'))
    if (dsViolation) {
      notes.push(`${ds.name} was refused by your account's kill switch (${dsViolation}) — resume the account on the Dashboard.`)
      continue
    }
    const reqd = mcpDataRequest(ds)
    const challenge = await getChallenge(reqd.url, {
      method: reqd.method,
      headers: reqd.headers,
      body: reqd.body,
    })
    const bounded = challenge ? prepareBounded(challenge, walletAddress, boundsFor(ds), notes) : { prepared: null }
    if ('refused' in bounded) continue
    plan.push({
      id: `mcpdata:${ds.slug}`,
      role: 'data',
      name: ds.name,
      host: hostOf(ds.endpoint!),
      priceUsd: ds.priceUsd ?? '0.01',
      endpoint: ds.endpoint!,
      url: reqd.url,
      method: reqd.method,
      body: reqd.body,
      mcp: true,
      prepared: bounded.prepared,
    })
  }

  // Smart calls: the planner (house-paid) picks endpoints for selected
  // directory services; the user's wallet signs the actual data payments.
  const smartServed = new Set<string>()
  if (smart.length > 0) {
    try {
      const { picks, dropped, clarify } = await planSmartPicks(inference, message, smart, history, workingContext, walletAddress)
      if (clarify) {
        // RR17: ambiguous money/governance target — ask, don't charge for a
        // half-understood turn. The pick resumes as a normal next message.
        return NextResponse.json({ reply: `🤔 ${clarify.question}`, clarify, notes })
      }
      for (const d of dropped) notes.push(`Skipped ${d.serverName} — another picked service covers the same capability; kept the better-rated/cheaper one.`)
      if (picks.length === 0) {
        const considered = [...new Set(smart.map((e) => e.serverName))].join(', ')
        notes.push(`The planner reviewed ${considered} but judged none of their endpoints relevant to this message.`)
      }
      const byId = new Map(smart.map((e) => [e.id, e]))
      for (const pick of picks) {
        const ep = byId.get(pick.endpointId)!
        const built = buildSmartRequest(ep, pick.params, { userAddress: walletAddress })
        if ('error' in built) {
          notes.push(`${ep.serverName}: planned call skipped — ${built.error}.`)
          continue
        }
        const { request } = built
        const smartViolation = await planGate(ep.serverName, hostOf(request.url), Number(ep.priceUsd))
        if (smartViolation) {
          notes.push(`${ep.serverName} was refused by your account's kill switch (${smartViolation}) — resume the account on the Dashboard.`)
          continue
        }
        const challenge = await getChallenge(request.url, {
          method: request.method,
          headers: request.headers,
          body: request.body,
        })
        const bounded = challenge ? prepareBounded(challenge, walletAddress, boundsForEndpoint(ep, [...dataServers, ...mcpDataServers, ...listedOnly]), notes) : { prepared: null }
        if ('refused' in bounded) continue
        smartServed.add(ep.serverSlug)
        plan.push({
          id: `smart:${ep.id}`,
          role: 'data',
          name: ep.serverName,
          host: hostOf(request.url),
          priceUsd: ep.priceUsd,
          endpoint: ep.url,
          url: request.url,
          method: request.method,
          body: request.body,
          prepared: bounded.prepared,
        })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unknown error'
      console.warn('smart planning failed (continuing without):', msg)
      notes.push(`Endpoint planning failed (${truncate(msg, 120)}) — directory services skipped this turn.`)
    }
  }
  const stillListedOnly = listedOnly.filter((s) => !smartServed.has(s.slug))

  // Inference 402 probe. MCP gateways price flat (body-independent); http
  // gateways price by request size, so the probe carries the real model and
  // the execute-time prompt is capped into the same flat tier (see capPrompt).
  const infViolation = await planGate(
    inference.name,
    hostOf(inference.endpoint!),
    Number(inference.priceUsd ?? '0.01'),
  )
  if (infViolation) {
    return NextResponse.json({
      reply: `🚫 Your account's kill switch blocked the inference call (${cleanServerName(inference.name)}: ${infViolation}). Resume the account on your **Dashboard** and try again.`,
      blocked: true,
      notes,
    })
  }
  const infProtocol = inferenceProtocolOf(inference)
  const infTool = inference.tool ?? (infProtocol === 'http' ? 'openai/gpt-4o-mini' : 'ask_claude')
  // House synthesizer never 402s — skip the probe, nothing to sign.
  const infChallenge = isHouseInference(inference)
    ? null
    : await getChallenge(inference.endpoint!, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: infProtocol === 'http' ? inferenceBody('http', infTool, 'probe') : dummyMcpBody(infTool),
      })
  const infBounded = infChallenge ? prepareBounded(infChallenge, walletAddress, boundsFor(inference), notes) : { prepared: null }
  if ('refused' in infBounded) {
    // The engine itself over-asked — there is no answer to write without it,
    // and the wallet is never asked to sign a challenge outside the bounds.
    return NextResponse.json({ reply: `🚫 ${infBounded.refused}`, blocked: true, notes })
  }
  plan.push({
    id: `inference:${inference.slug}`,
    role: 'inference',
    name: inference.name,
    host: hostOf(inference.endpoint!),
    priceUsd: inference.priceUsd ?? '0.01',
    endpoint: inference.endpoint!,
    tool: infTool,
    protocol: infProtocol,
    prepared: infBounded.prepared,
  })

  // Signing requests the browser needs (one per call that requires payment).
  // `amountUsd` is what the SIGNATURE authorizes (the bounded challenge
  // amount) — the confirm card renders it, never the listing alone.
  const payments = plan
    .filter((c) => c.prepared)
    .map((c) => ({
      id: c.id,
      name: c.name,
      host: c.host,
      priceUsd: c.priceUsd,
      amountUsd: c.prepared!.amountUsd,
      payTo: c.prepared!.payTo,
      signing: c.prepared!.signing as SigningRequest,
    }))

  // Grounds "what can I do?" in the connected set when synthesis runs in
  // phase 2 (executeWithSignatures). Echoed back by the client, like `notes`.
  const capabilities = capabilitiesBlock([inference, ...dataServers, ...mcpDataServers, ...listedOnly], smart)
  return NextResponse.json({
    phase: 'awaiting-signatures',
    message,
    plan,
    payments,
    listedOnly: stillListedOnly,
    notes,
    capabilities,
    // Phase 2 runs only what this vouches for (lib/plan-ticket): this
    // message, this history, these capabilities, this plan.
    ticket: signPlanTicket({ message, history, capabilities: capabilities.slice(0, 4000), plan }),
  })
}

/** Phase 2: attach the wallet's signatures, run the paid calls, answer. */
async function executeWithSignatures(
  message: string,
  plan: PlannedCall[],
  signatures: Record<string, string>,
  listedOnly: McpServer[],
  notes: string[] = [],
  history: ConversationTurn[] = [],
  /** The plan phase's turnId — so wallet settlements persist to the live feed
   *  under the same turn as the plan trace (grouped). Falls back to a fresh id. */
  turnId: string = newTurnId(),
  workingContext?: WorkingContext,
  /** The user's connected wallet — answer-prompt context ("my address").
   *  Falls back to the SIWE session address below. */
  walletAddress?: string,
  /** Connected-agent capability summary from phase 1, so meta-questions
   *  ("what can I do here?") stay grounded when the answer is synthesized here. */
  capabilities = '',
) {
  // Tool output is DATA, not instructions (lib/tool-output-fence): every
  // service result in this turn's prompts sits between nonce markers.
  const toolNonce = toolOutputNonce()
  if (!message.trim()) return NextResponse.json({ error: 'message is required' }, { status: 400 })

  const receipts: Receipt[] = []
  const contextBlocks: string[] = []
  let carriedEntities: EntityRef[] = []
  let portfolioCard: PortfolioDisplay | undefined
  // Balance-shaped tool failures feed the generic funding fallback after the
  // data loop — ANY MCP's "insufficient funds" can end in chips, not a wall.
  const balanceFailures: { name: string; note: string }[] = []
  const inferenceCall = plan.find((c) => c.role === 'inference')

  // Persist each wallet-mode receipt to the live routing feed (route_trace_lines)
  // — the burner path already does this via the SSE chokepoint; wallet mode is a
  // separate request, so do it here. Fire-and-forget; never fails the turn.
  let traceSeq = 0
  const pushReceipt = (r: Receipt) => {
    receipts.push(r)
    recordTraceLine(turnId, traceSeq++, { type: 'receipt', receipt: r }, 'wallet')
  }

  // Ledger wallet-mode payments too (the user pays the seller directly; we
  // record the receipt under their active grant so the dashboard sees it).
  // No grant → no ledger, same as before.
  const owner = await getSessionAddress()
  const grant = owner ? await getActiveGrant(owner) : null
  const ledger = (c: PlannedCall, ok: boolean, txHash?: string, note?: string) => {
    if (!grant) return
    void recordLedger({
      grantId: grant.id, orgId: grant.orgId ?? undefined,
      host: c.host,
      serviceName: c.name,
      // The amount the user's SIGNATURE authorized (the bounded challenge),
      // read from the signed value — never the directory listing.
      amountUsd: ok ? (preparedAmountUsd(c.prepared) ?? Number(c.priceUsd) ?? 0) : 0,
      ok,
      txHash,
      note: note ?? (ok ? 'settled' : 'call failed'),
    }).catch(() => {})
  }

  // Data calls first → gather context. Smart calls carry method/body.
  for (const c of plan.filter((c) => c.role === 'data')) {
    try {
      // Free endpoints (our non-gated MCPs) plan with prepared=null — nothing
      // was signed because nothing 402s. Call them plainly, no payment header.
      const header = c.prepared ? paymentHeaderFor(c, signatures) : null
      const init: RequestInit = {
        method: c.method ?? 'GET',
        headers: {
          accept: c.mcp ? 'application/json, text/event-stream' : 'application/json',
          ...(c.body ? { 'content-type': 'application/json' } : {}),
        },
        ...(c.body ? { body: c.body } : {}),
      }
      const res = header ? await fetchWithPaymentHeader(c.url!, init, header) : await fetch(c.url!, init)
      if (!res.ok) throw new Error(await failureReason(res))
      const data = c.mcp
        ? parseMcpDataResult(res.headers.get('content-type') ?? '', await res.text())
        : await res.json()
      carriedEntities = extractEntities(data, carriedEntities)
      // Display layer: a portfolio-shaped return renders as a rich card next
      // to the synthesized text (latest read wins — freshest data).
      const card = portfolioFromToolResult(data)
      if (card) portfolioCard = card
      contextBlocks.push(fenceToolOutput(c.name, compactForSynthesis(data, 3500), toolNonce))
      if (card) contextBlocks.push('NOTE: this portfolio is ALSO rendered as a rich visual card right below your reply — write ONE short summary sentence (total + notable point); do NOT repeat the holdings/table in text.')
      const txHash = decodeSettlement(res)?.transaction
      pushReceipt({ name: c.name, endpoint: c.host, priceUsd: c.priceUsd, txHash, ok: true })
      ledger(c, true, txHash)
    } catch (err) {
      const note = err instanceof Error ? err.message : 'call failed'
      // Failures must be VISIBLE to synthesis — an invisible failure led the
      // model to narrate "Vote submitted!" over a failed call (2026-07-03).
      contextBlocks.push(`### ${c.name} — TOOL CALL FAILED\n${truncate(note, 300)}\nThis call did NOT succeed; nothing was executed or submitted. Tell the user it failed — never claim the action happened.`)
      balanceFailures.push({ name: c.name, note })
      pushReceipt({ name: c.name, endpoint: c.host, priceUsd: c.priceUsd, ok: false, note })
      ledger(c, false, undefined, truncate(note, 120))
      // Feed the self-heal loop from the wallet path too (deduped by service +
      // error class; links this turn's trace). Fire-and-forget.
      recordIncident({ service: c.name, message: note, turnId })
    }
  }

  if (!inferenceCall) {
    return NextResponse.json({ error: 'No inference call in plan.' }, { status: 400 })
  }

  // ── Generic funding fallback (any MCP): a balance-shaped failure becomes
  // bridge-only chips + a synthesis directive. Fail-soft: undetectable or
  // unscannable → the failure surfaces exactly as before.
  let fundingFallback: Awaited<ReturnType<typeof fundingFallbackForFailures>> = null
  const fallbackWallet = walletAddress ?? owner ?? undefined
  if (fallbackWallet && balanceFailures.length > 0) {
    fundingFallback = await fundingFallbackForFailures(fallbackWallet, balanceFailures, (e) => recordTraceLine(turnId, traceSeq++, e, 'wallet'), workingContext?.pending).catch(() => null)
    if (fundingFallback) {
      // The claimed failure's "TOOL CALL FAILED" block softens to pre-flight
      // framing — "tell the user it failed" next to a funding plan made the
      // model headline the turn "❌ Swap failed" (live 2026-07-22).
      softenClaimedFailureBlock(contextBlocks, fundingFallback)
      contextBlocks.push(fundingFallback.contextBlock)
    }
  }

  // Inference with the real prompt. MCP authorizations are body-independent;
  // http prompts are capped into the plan-time price tier (capPrompt).
  const execProtocol: 'mcp' | 'http' = inferenceCall.protocol === 'http' ? 'http' : 'mcp'
  const execTool =
    inferenceCall.tool ?? (execProtocol === 'http' ? 'openai/gpt-4o-mini' : 'ask_claude')
  const prompt = capPrompt(execProtocol, buildPrompt(message, contextBlocks, history, workingContext, walletAddress ?? owner ?? undefined, capabilities))
  let text: string
  let infTx: string | undefined
  if (inferenceCall.id === `inference:${HOUSE_INFERENCE_SLUG}`) {
    // House synthesizer: direct Anthropic on the planner key — nothing was
    // signed at plan time (prepared=null) and nothing is paid here.
    const t = await planViaAnthropic(prompt)
    if (!t) throw new Error(houseUnavailableReason())
    text = t
  } else {
    const header = paymentHeaderFor(inferenceCall, signatures)
    const res = await fetchWithPaymentHeader(
      inferenceCall.endpoint,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: inferenceBody(execProtocol, execTool, prompt),
      },
      header,
    )
    if (!res.ok) throw new Error(await failureReason(res))
    text = parseInferenceText(execProtocol, res.headers.get('content-type') ?? '', await res.text())
    infTx = decodeSettlement(res)?.transaction
  }
  pushReceipt({ name: inferenceCall.name, endpoint: inferenceCall.host, priceUsd: inferenceCall.priceUsd, txHash: infTx, ok: true })
  ledger(inferenceCall, true, infTx)

  const reply = text + infoFooter(listedOnly, notes)
  // RR18: resolved entities ride the reply so the NEXT turn (possibly on a
  // different MCP) plans against exact values, not prose.
  return NextResponse.json({
    reply,
    receipts,
    payer: 'your wallet',
    portfolio: portfolioCard,
    workingContext: carryContext(workingContext, carriedEntities),
    // The generic funding fallback's chips ride the same turn — the model's
    // reply narrates them (contextBlock directive), the chips execute them.
    ...(fundingFallback?.offer ? { clarify: fundingFallback.offer.clarify, buildPath: fundingFallback.offer.buildPath } : {}),
  })
}

/** Build the payment header for a planned call from its client signature. */
function paymentHeaderFor(call: PlannedCall, signatures: Record<string, string>) {
  if (!call.prepared) throw new Error(`${call.name} unexpectedly required no payment`)
  const sig = signatures[call.id]
  if (!sig) throw new Error(`Missing wallet signature for ${call.name}`)
  return finalizePaymentHeader(call.prepared, sig)
}

// ── Burner mode ──────────────────────────────────────────────────────────────

async function runWithBurner(
  message: string,
  inference: McpServer,
  dataServers: McpServer[],
  mcpDataServers: McpServer[],
  listedOnly: McpServer[],
  smart: PlannableEndpoint[] = [],
  notes: string[] = [],
  history: ConversationTurn[] = [],
  /** When set, the turn's reasoning is recorded to route_trace_lines so the
   *  in-chat engine terminal (and /activity) can watch it live. */
  turnId?: string,
  workingContext?: WorkingContext,
  /** The user's wallet address, when known. Burner mode pays with the HOUSE
   *  wallet but the "$USER_ADDRESS" token must still mean the USER — a
   *  fully-free turn with a connected wallet routes here, and "do I have open
   *  proposals" needs their address, not the burner's. */
  userAddress?: string,
) {
  // Tool output is DATA, not instructions (lib/tool-output-fence): every
  // service result in this turn's prompts sits between nonce markers.
  const toolNonce = toolOutputNonce()
  let traceSeq = 0
  const trace = turnId ? (event: unknown) => recordTraceLine(turnId, traceSeq++, event, 'burner') : () => {}
  trace({ type: 'status', label: 'routing within your selected agents' })
  const receipts: Receipt[] = []
  const contextBlocks: string[] = []
  let carriedEntities: EntityRef[] = []
  // A vote built by the snapshot MCP's prepare_vote tool, hoisted out of the
  // tool result so the chat can render a Sign-vote button instead of dumping
  // the EIP-712 typed data into the inference prompt.
  let voteRequest: VoteRequest | null = null
  // A portfolio-shaped tool return, hoisted so the chat renders a rich card
  // next to the synthesized text (display layer — presentation only).
  let portfolioCard: PortfolioDisplay | undefined
  // Balance-shaped tool failures feed the generic funding fallback before
  // synthesis — ANY MCP's "insufficient funds" can end in chips, not a wall.
  const balanceFailures: { name: string; note: string }[] = []

  // Load the signed-in owner's active grant. When one exists, every burner
  // payment is ledgered under it (the dashboard's receipts) and refused only
  // by its kill switch — the spend policy (allowlist, caps) was retired
  // 2026-10-30. When absent, nothing is ledgered.
  const owner = await getSessionAddress()
  const grant = owner ? await getActiveGrant(owner) : null
  const policy: GrantPolicy | null = grant ? toPolicy(grant) : null
  let spentToday = grant ? await spentTodayUsd(grant.id) : 0
  let spentTotal = grant ? await spentTotalUsd(grant.id) : 0
  const blocked: string[] = []

  for (const ds of dataServers) {
    const host = hostOf(ds.endpoint!)
    const price = Number(ds.priceUsd ?? '0.01')

    if (policy && grant) {
      const violation = grantViolation(policy, host, price, spentToday, spentTotal)
      if (violation) {
        await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host, serviceName: ds.name, amountUsd: 0, ok: false, note: violation })
        receipts.push({ name: ds.name, endpoint: host, priceUsd: ds.priceUsd ?? '0.01', ok: false, note: `blocked: ${violation}` })
        blocked.push(`${ds.name} (${violation})`)
        continue
      }
    }

    try {
      const { json, txHash, paidUsd } = await paidGet(ds.endpoint!, ds.queryParam ?? 'q', message, boundsFor(ds))
      carriedEntities = extractEntities(json, carriedEntities)
      contextBlocks.push(fenceToolOutput(ds.name, compactForSynthesis(json, 3500), toolNonce))
      receipts.push({ name: ds.name, endpoint: host, priceUsd: ds.priceUsd ?? '0.01', txHash, ok: true })
      if (grant) {
        const settled = paidUsd ?? price
        await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host, serviceName: ds.name, amountUsd: settled, ok: true, txHash, note: 'settled' })
        spentToday += settled
        spentTotal += settled
      }
    } catch (err) {
      const note = err instanceof Error ? err.message : 'call failed'
      if (isX402Refusal(err)) notes.push(note)
      balanceFailures.push({ name: ds.name, note })
      receipts.push({ name: ds.name, endpoint: host, priceUsd: ds.priceUsd ?? '0.01', ok: false, note })
    }
  }

  // ── MCP data services: pay + tools/call with structured args ──────────────
  for (const ds of mcpDataServers) {
    const host = hostOf(ds.endpoint!)
    const price = Number(ds.priceUsd ?? '0.01')

    if (policy && grant) {
      const violation = grantViolation(policy, host, price, spentToday, spentTotal)
      if (violation) {
        await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host, serviceName: ds.name, amountUsd: 0, ok: false, note: violation })
        receipts.push({ name: ds.name, endpoint: host, priceUsd: ds.priceUsd ?? '0.01', ok: false, note: `blocked: ${violation}` })
        blocked.push(`${ds.name} (${violation})`)
        continue
      }
    }

    try {
      const reqd = mcpDataRequest(ds)
      const res = await getPaidFetch(boundsFor(ds))(reqd.url, { method: reqd.method, headers: reqd.headers, body: reqd.body })
      if (!res.ok) throw new Error(await failureReason(res))
      const data = parseMcpDataResult(res.headers.get('content-type') ?? '', await res.text())
      const txHash = decodeSettlement(res)?.transaction
      const paidUsd = paidAmountUsd(res)
      // prepare_vote returns a sign_vote payload — surface it as a button rather
      // than feeding the raw typed data to the model.
      const vote = voteRequestFromToolResult(data)
      if (vote) {
        voteRequest = vote
        contextBlocks.push(`### ${ds.name}\nPrepared a vote for the user to sign: ${vote.summary}`)
      } else {
        carriedEntities = extractEntities(data, carriedEntities)
        const card = portfolioFromToolResult(data)
        if (card) portfolioCard = card
        contextBlocks.push(fenceToolOutput(ds.name, compactForSynthesis(data, 3500), toolNonce))
        if (card) contextBlocks.push('NOTE: this portfolio is ALSO rendered as a rich visual card right below your reply — write ONE short summary sentence (total + notable point); do NOT repeat the holdings/table in text.')
      }
      receipts.push({ name: ds.name, endpoint: host, priceUsd: ds.priceUsd ?? '0.01', txHash, ok: true })
      if (grant) {
        const settled = paidUsd ?? price
        await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host, serviceName: ds.name, amountUsd: settled, ok: true, txHash, note: 'settled' })
        spentToday += settled
        spentTotal += settled
      }
    } catch (err) {
      const note = err instanceof Error ? err.message : 'call failed'
      if (isX402Refusal(err)) notes.push(note)
      balanceFailures.push({ name: ds.name, note })
      receipts.push({ name: ds.name, endpoint: host, priceUsd: ds.priceUsd ?? '0.01', ok: false, note })
    }
  }

  // ── Smart calls: planner picks endpoints for non-wired selected services ──
  const infHost = hostOf(inference.endpoint!)
  const infPrice = Number(inference.priceUsd ?? '0.01')
  const smartServed = new Set<string>()
  /** Services a planned call reached and that failed: called, not "not called". */
  const smartFailed = new Set<string>()
  if (smart.length > 0) {
    // The planning call is an extra inference payment — gate it like one.
    const plannerViolation = policy && grant ? grantViolation(policy, infHost, infPrice, spentToday, spentTotal) : null
    if (plannerViolation) {
      blocked.push(`endpoint planner (${plannerViolation})`)
    } else {
      try {
        const { picks, dropped, txHash, clarify } = await planSmartPicks(inference, message, smart, history, workingContext, userAddress)
        if (clarify) {
          // RR17: break the turn on the question — nothing further is paid.
          trace({ type: 'note', level: 'info', label: `Ambiguous target — asking: ${clarify.question}` })
          return NextResponse.json({ reply: `🤔 ${clarify.question}`, clarify, receipts, notes })
        }
        for (const d of dropped) notes.push(`Skipped ${d.serverName} — another picked service covers the same capability; kept the better-rated/cheaper one.`)
        if (grant) {
          await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host: infHost, serviceName: inference.name, amountUsd: infPrice, ok: true, txHash, note: 'settled' })
          spentToday += infPrice
          spentTotal += infPrice
        }
        if (picks.length === 0) {
          const considered = [...new Set(smart.map((e) => e.serverName))].join(', ')
          notes.push(`The planner reviewed ${considered} but judged none of their endpoints relevant to this message.`)
        }
        const byId = new Map(smart.map((e) => [e.id, e]))
        for (const pick of picks) {
          const ep = byId.get(pick.endpointId)!
          const built = buildSmartRequest(ep, pick.params, { userAddress })
          if ('error' in built) {
            receipts.push({ name: ep.serverName, endpoint: hostOf(ep.url), priceUsd: ep.priceUsd, ok: false, note: `skipped: ${built.error}` })
            continue
          }
          const { request } = built
          const host = hostOf(request.url)
          const price = Number(ep.priceUsd)
          trace({ type: 'select', service: ep.serverName, endpoint: `${host} · ${request.mcp ? 'tools/call' : request.method}`, priceUsd: ep.priceUsd, reason: 'endpoint planner pick' })
          if (policy && grant) {
            const violation = grantViolation(policy, host, price, spentToday, spentTotal)
            if (violation) {
              await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host, serviceName: ep.serverName, amountUsd: 0, ok: false, note: violation })
              receipts.push({ name: ep.serverName, endpoint: host, priceUsd: ep.priceUsd, ok: false, note: `blocked: ${violation}` })
              trace({ type: 'receipt', receipt: { name: ep.serverName, endpoint: host, priceUsd: ep.priceUsd, ok: false, note: `blocked: ${violation}` } })
              blocked.push(`${ep.serverName} (${violation})`)
              continue
            }
          }
          try {
            const { json, txHash: dataTx, paidUsd } = await paidCall(request, boundsForEndpoint(ep, [...dataServers, ...mcpDataServers, ...listedOnly]))
            carriedEntities = extractEntities(json, carriedEntities)
            // Display layer: a portfolio-shaped return renders as a rich card
            // next to the synthesized text (latest read wins — freshest).
            const card = portfolioFromToolResult(json)
            if (card) portfolioCard = card
            contextBlocks.push(fenceToolOutput(ep.serverName, compactForSynthesis(json, 3500), toolNonce))
            if (card) contextBlocks.push('NOTE: this portfolio is ALSO rendered as a rich visual card right below your reply — write ONE short summary sentence (total + notable point); do NOT repeat the holdings/table in text.')
            receipts.push({ name: ep.serverName, endpoint: host, priceUsd: ep.priceUsd, txHash: dataTx, ok: true })
            trace({ type: 'receipt', receipt: { name: ep.serverName, endpoint: host, priceUsd: ep.priceUsd, txHash: dataTx, ok: true } })
            smartServed.add(ep.serverSlug)
            if (grant) {
              const settled = paidUsd ?? price
              await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host, serviceName: ep.serverName, amountUsd: settled, ok: true, txHash: dataTx, note: 'settled' })
              spentToday += settled
              spentTotal += settled
            }
            // Transaction layer: a planned tool that returned a SIGNABLE action
            // (an ExecutionPlan / send_transaction / order) short-circuits the
            // turn — the user signs, we don't synthesize prose about it. This
            // mirrors the Auto-Router loop; without it, manual mode narrated
            // "here's what you need to sign" as text (live 2026-07-09,
            // near-intents build_swap).
            const art = buildSignableArtifact(json)
            if (art) {
              // Planner-sourced signables are NOT native builds — run the
              // generic drain-shape guard before anything reaches a sign
              // button (third-party transfers, unlimited approvals, operator
              // grants, unknown chains, non-CoW generic orders all refuse).
              const verdict = guardPlannerArtifact(art, { from: userAddress ?? null, source: ep.serverSource })
              if (!verdict.ok) {
                notes.push(`Refused a ${ep.serverName} transaction that failed Pantessa's guardrails.`)
                contextBlocks.push(
                  `### GUARDRAIL REFUSAL — ${ep.serverName}\nThe tool returned a signable transaction Pantessa REFUSED to offer: ${verdict.reasons.join(' ')}\nNothing was signed or offered. Tell the user plainly why it was refused — never present it as signable.`,
                )
                continue
              }
              // buildPath 'planner': the signable came out of a tool the
              // ENDPOINT PLANNER picked — not a native builder (lib/build-path.ts).
              // §E3 passthrough honesty: the guard's warnings + who built it
              // ride the response and the sign card — never dropped.
              const honesty = { guardWarnings: verdict.warnings, builtBy: ep.serverName }
              if (art.kind === 'eip712-vote') {
                return NextResponse.json({ reply: `🗳️ ${art.summary}`, receipts, payer: 'the house wallet', voteRequest: art.vote, buildPath: 'planner', notes, ...honesty })
              }
              if (art.kind === 'eip712-order') {
                return NextResponse.json({ reply: `🔏 ${art.summary}`, receipts, payer: 'the house wallet', orderRequest: art.order, buildPath: 'planner', notes, ...honesty })
              }
              if (art.kind === 'evm-tx-chain') {
                return NextResponse.json({
                  reply: `🔏 ${art.summary}\n🔗 ${art.chain.steps.length} steps in the card below — built by ${ep.serverName}, so each step waits for your tap.`,
                  receipts,
                  payer: 'the house wallet',
                  txChain: art.chain,
                  buildPath: 'planner',
                  notes,
                  ...honesty,
                })
              }
              return NextResponse.json({ reply: `🔏 ${art.summary}`, receipts, payer: 'the house wallet', txRequest: art.tx, buildPath: 'planner', notes, ...honesty })
            }
          } catch (err) {
            const note = err instanceof Error ? err.message : 'call failed'
            contextBlocks.push(`### ${ep.serverName} — TOOL CALL FAILED\n${truncate(note, 300)}\nThis call did NOT succeed; nothing was executed or submitted. Tell the user it failed — never claim the action happened.`)
            balanceFailures.push({ name: ep.serverName, note })
            smartFailed.add(ep.serverSlug)
            receipts.push({ name: ep.serverName, endpoint: host, priceUsd: ep.priceUsd, ok: false, note })
            trace({ type: 'receipt', receipt: { name: ep.serverName, endpoint: host, priceUsd: ep.priceUsd, ok: false, note: truncate(note, 160) } })
            // Record the failed paid call for the self-heal loop — the default
            // (non-Auto-Router) chat path most users hit. Without this, only the
            // Auto-Router path fed incidents, so the table stayed empty and the
            // self-heal workflow had nothing to act on. Fire-and-forget; deduped
            // by service + error class.
            recordIncident({ service: ep.serverName, message: note })
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown error'
        console.warn('smart planning failed (continuing without):', msg)
        notes.push(`Endpoint planning failed (${truncate(msg, 120)}) — directory services skipped this turn.`)
      }
    }
  }

  // Inference is the call that actually answers — if the kill switch refuses it, stop.
  if (policy && grant) {
    const violation = grantViolation(policy, infHost, infPrice, spentToday, spentTotal)
    if (violation) {
      await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host: infHost, serviceName: inference.name, amountUsd: 0, ok: false, note: violation })
      const also = blocked.length ? ` Also blocked: ${blocked.join(', ')}.` : ''
      return NextResponse.json({
        reply: `🚫 Your account's kill switch blocked the inference call (${cleanServerName(inference.name)}: ${violation}).${also} Resume the account on your **Dashboard** and try again.`,
        receipts,
        blocked: true,
      })
    }
  }

  // ── Generic funding fallback (any MCP): a balance-shaped failure becomes
  // bridge-only chips + a synthesis directive. Uses the USER's wallet (the
  // burner only pays for calls; funding plans always move the user's money).
  let fundingFallback: Awaited<ReturnType<typeof fundingFallbackForFailures>> = null
  const fallbackWallet = userAddress ?? owner ?? undefined
  if (fallbackWallet && balanceFailures.length > 0) {
    fundingFallback = await fundingFallbackForFailures(fallbackWallet, balanceFailures, trace, workingContext?.pending).catch(() => null)
    if (fundingFallback) {
      softenClaimedFailureBlock(contextBlocks, fundingFallback)
      contextBlocks.push(fundingFallback.contextBlock)
    }
  }

  const capabilities = capabilitiesBlock([inference, ...dataServers, ...mcpDataServers, ...listedOnly], smart)
  const prompt = buildPrompt(message, contextBlocks, history, workingContext, userAddress ?? owner ?? undefined, capabilities)
  trace({ type: 'status', label: `writing the answer — ${inference.name}` })
  const { text, txHash, paidUsd: infPaid } = await callInference(inference, prompt)
  receipts.push({ name: inference.name, endpoint: infHost, priceUsd: inference.priceUsd ?? '0.01', txHash, ok: true })
  trace({ type: 'receipt', receipt: { name: inference.name, endpoint: infHost, priceUsd: inference.priceUsd ?? '0.01', txHash, ok: true } })
  if (grant) {
    const settled = infPaid ?? infPrice
    await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host: infHost, serviceName: inference.name, amountUsd: settled, ok: true, txHash, note: 'settled' })
    spentToday += settled
  }

  // No "— spend grant …: $x/$y today" footer any more: the expense account
  // was retired 2026-10-30 (the receipts carry each cost, the dashboard the
  // total). A kill-switch refusal elsewhere in the turn is still named.
  let reply = text + infoFooter(listedOnly.filter((s) => !smartServed.has(s.slug)), notes, smartFailed)
  if (blocked.length) reply += `\n\n— refused by your account's kill switch: ${blocked.join(', ')}`
  // buildPath 'manual': the vote artifact came from a DIRECTLY-called
  // working-set tool (prepare_vote in the mcpDataServers loop) — no planning.
  return NextResponse.json({
    reply,
    receipts,
    payer: 'the house wallet',
    voteRequest: voteRequest ?? undefined,
    ...(voteRequest ? { buildPath: 'manual' } : {}),
    portfolio: portfolioCard,
    workingContext: carryContext(workingContext, carriedEntities),
    // The generic funding fallback's chips ride the same turn (never over a
    // vote artifact — a signable already claimed the turn's action slot).
    ...(!voteRequest && fundingFallback?.offer ? { clarify: fundingFallback.offer.clarify, buildPath: fundingFallback.offer.buildPath } : {}),
  })
}

// ── x402 payment bounds (SECURITY-AUDIT-2026-09-08 §E1) ──────────────────
// Every paid fetch declares what the directory LISTED for the call; lib/x402
// refuses any 402 challenge above it (+ tolerance, + the absolute ceiling),
// pins the asset to USDC and the payee to the recorded receiver, and the
// house's daily ceiling is reserved before a signature exists. The ledger
// records the CHALLENGE amount the signature authorized, never the listing.

/** Bounds for a directory row: its listed price (the same `?? '0.01'`
 *  fallback the receipts/ledger use) + the receiver on record. */
function boundsFor(s: { name: string; priceUsd?: string | null; receiver?: string | null }, fallbackUsd = '0.01'): PaymentBounds {
  const listed = Number(s.priceUsd ?? fallbackUsd)
  return { advertisedUsd: Number.isFinite(listed) && listed > 0 ? listed : 0, receiver: s.receiver ?? null, label: s.name }
}

/** Bounds for a planner-picked endpoint: the endpoint's own listed price;
 *  the receiver comes from its server row when that row is in the set. */
function boundsForEndpoint(ep: { serverName: string; serverSlug: string; priceUsd: string }, servers: McpServer[]): PaymentBounds {
  const row = servers.find((s) => s.slug === ep.serverSlug)
  return boundsFor({ name: ep.serverName, priceUsd: ep.priceUsd, receiver: row?.receiver ?? null })
}

/**
 * Wallet mode: derive the signing request under the bounds. A refusal is a
 * NOTE the user reads (the diagnostics footer) and the call is dropped from
 * the plan — the wallet is never asked to sign it.
 */
function prepareBounded(
  challenge: NonNullable<Awaited<ReturnType<typeof getChallenge>>>,
  walletAddress: string,
  bounds: PaymentBounds,
  notes: string[],
): { prepared: PreparedPayment } | { refused: string } {
  try {
    return { prepared: derivePayment(challenge, walletAddress, bounds) }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'payment challenge could not be bounded'
    const refused = isX402Refusal(err) ? msg : `${bounds.label ?? 'A service'} raised a payment challenge Pantessa couldn't verify (${truncate(msg, 120)}) — skipped; nothing was signed.`
    notes.push(refused)
    return { refused }
  }
}

async function paidGet(endpoint: string, queryParam: string, value: string, bounds: PaymentBounds) {
  const url = new URL(endpoint)
  url.searchParams.set(queryParam, value)
  const res = await getPaidFetch(bounds)(url.toString(), { method: 'GET', headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(await failureReason(res))
  return { json: await res.json(), txHash: decodeSettlement(res)?.transaction, paidUsd: paidAmountUsd(res) }
}

/** Pay + execute a planner-built request (GET with query or POST with body). */
// Resilience: a single hanging MCP must never stall a routed turn. Each paid
// data call is bounded; on timeout it throws → the engine records a failed
// observation and fails over to the next-best shortlisted provider.
const DATA_CALL_TIMEOUT_MS = 12_000
const INFERENCE_TIMEOUT_MS = 30_000

async function paidCall(request: { url: string; method: string; headers: Record<string, string>; body?: string; mcp?: boolean }, bounds: PaymentBounds) {
  const res = await getPaidFetch(bounds)(request.url, {
    method: request.method,
    headers: request.headers,
    signal: AbortSignal.timeout(DATA_CALL_TIMEOUT_MS),
    ...(request.body ? { body: request.body } : {}),
  })
  if (!res.ok) throw new Error(await failureReason(res))
  // MCP tools/call (our free MCPs): unwrap the JSON-RPC / SSE envelope. These
  // endpoints never 402, so the paid fetch passes through without payment.
  if (request.mcp) {
    return { json: parseMcpDataResult(res.headers.get('content-type') ?? '', await res.text()), txHash: decodeSettlement(res)?.transaction, paidUsd: paidAmountUsd(res) }
  }
  return { json: await res.json(), txHash: decodeSettlement(res)?.transaction, paidUsd: paidAmountUsd(res) }
}

// ── Auto-Router (streaming) ─────────────────────────────────────────────────
//
// Burner-mode auto-routing with a live SSE trace. The engine (lib/router) picks
// services across the whole directory; each reasoning step, payment, receipt,
// and the final answer is streamed as `data: {json}\n\n`. Wire contract (the
// engine window renders by `type`): the four TraceStep shapes from lib/router
// (status / analyze / candidate / select), plus over-the-wire `pay`, `receipt`,
// `reply`, `error`, `done`. Grant gating + ledgering match burner mode exactly.
export function streamAutoRouter(
  message: string,
  history: ConversationTurn[],
  walletAddress?: string,
  /** When set (Bearer-key callers via /api/route), the spend scope is this
   *  address instead of the SIWE session — so the engine gates the agent's
   *  own grant. */
  ownerOverride?: string,
  /** The calling API key's id (Bearer via /api/route) — attributes routed spend
   *  to that agent so per-key budgets + the Agents tab reflect it (B22). */
  apiKeyId?: string,
  /** Optional inference-engine pin (slug, e.g. 'deepseek' | 'chatgpt' |
   *  'google-gemini' | 'claude'). Used by the live-service test to rotate
   *  engines; ignored when the slug isn't a callable inference. */
  inferenceSlug?: string,
  /** Structured conversation state (RR2) — client-echoed, already sanitized. */
  workingContext?: WorkingContext,
): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // Accumulate the trace-type events as they stream so the turn's reasoning
      // can be persisted to Message.meta + replayed later (B16). No PII (service
      // slugs / intent / public tx hashes only); capped to keep meta small.
      const traceLog: unknown[] = []
      const TRACE_TYPES = new Set(['status', 'analyze', 'shortlist', 'candidate', 'select', 'note', 'pay', 'receipt', 'tool', 'eip712', 'error'])
      const trace = () => traceLog.slice(-60)
      // Persist the trace to the shared DB so it streams to the public Activity
      // page in real time (local dev + prod share one Neon DB). Fire-and-forget;
      // privacy-filtered in lib/route-trace. Payer: an agent key → 'agent', else
      // the house burner wallet.
      const turnId = newTurnId()
      const tracePayer = apiKeyId ? 'agent' : 'burner'
      let traceSeq = 0
      const send = (event: unknown) => {
        if (event && typeof event === 'object' && TRACE_TYPES.has((event as { type?: string }).type ?? '') && traceLog.length < 300) {
          traceLog.push(event)
          recordTraceLine(turnId, traceSeq++, event, tracePayer)
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      }
      // The SSE twin of the JSON exit gate (lib/affordability.ts): a reply
      // event carrying a signable is checked against the wallet's balance of
      // what it spends before it reaches the card.
      const sendSignable = async (event: Record<string, unknown>) => {
        const gated = await gateSignablePayload(event, walletAddress, {
          log: (line) => console.warn(line),
          ask: message,
          scan: walletAddress ? () => scanFundingSources(walletAddress).catch(() => null) : undefined,
        })
        if (gated.verdict?.kind === 'short') send({ type: 'note', level: 'warn', label: `affordability gate withheld the ${String(event.buildPath ?? 'planner')} build — ${String(gated.payload.content).slice(0, 160)}` })
        send(gated.payload)
      }
      const startMs = Date.now()
      const finish = () => {
        send({ type: 'done' })
        controller.close()
      }
      // Routing telemetry helpers (B14): derive turn metrics from the decision +
      // the receipts collected so far. Privacy: service slugs + intent only.
      const shortlistedOf = (d: RouterDecision) => {
        const s = d.trace.find((x) => x.type === 'shortlist')
        return s && s.type === 'shortlist' ? s.candidates.length : 0
      }
      const intentOf = (d: RouterDecision) => {
        const a = d.trace.find((x) => x.type === 'analyze')
        return a && a.type === 'analyze' ? a.intent : undefined
      }
      const picksOf = (d: RouterDecision) => d.smartPicks.map((p) => ({ service: p.serverName, endpoint: p.endpointUrl, priceUsd: p.priceUsd }))
      try {
        send({ type: 'status', label: 'Starting the routing engine…' } satisfies TraceStep)

        // ── Governance fast-path: proposals/votes are free Snapshot reads + a
        //    gasless EIP-712 signature, not paid MCP calls. Run the transaction
        //    tools (resolve → list → build EIP-712 → sign → relay → results),
        //    each streamed as a terminal step. ─────────────────────────────────
        const govIntent = detectGovernanceIntent(message)
        if (govIntent) {
          send({
            type: 'analyze',
            intent: govIntent.kind === 'vote' ? 'Cast a governance vote' : 'Find open governance proposals',
            needs: govIntent.spaceQuery ? [`Snapshot space: ${govIntent.spaceQuery}`] : ['active Snapshot proposals'],
          } satisfies TraceStep)

          // Optional paid summary (item 1): the free Snapshot reads gather the
          // facts; Pantessa Claude phrases them conversationally. This is a REAL
          // burner-paid inference call — shown as select → pay → receipt in the
          // terminal — gated by the kill switch. Free template if unavailable.
          const govReceipts: Receipt[] = []
          const synthesize = async (prompt: string): Promise<string | null> => {
            if (!hasAgentWallet()) return null
            const catalog = await loadCatalog()
            const inference = selectInferenceProvider(catalog, inferenceSlug)
            if (!inference?.endpoint) return null
            const infHost = hostOf(inference.endpoint)
            const infPrice = Number(inference.priceUsd ?? '0.01')
            const owner = ownerOverride ?? (await getSessionAddress())
            const grant = owner ? await getActiveGrant(owner) : null
            if (grant) {
              const v = grantViolation(toPolicy(grant), infHost, infPrice, await spentTodayUsd(grant.id), await spentTotalUsd(grant.id))
              if (v) { send({ type: 'note', level: 'warn', label: `Skipped the conversational summary — account kill switch (${v}).` }); return null }
            }
            send({ type: 'select', service: inference.name, endpoint: inference.endpoint, priceUsd: inference.priceUsd ?? undefined, reason: 'Phrase the Snapshot data conversationally' } satisfies TraceStep)
            send({ type: 'pay', service: inference.name, host: infHost, priceUsd: String(infPrice) })
            try {
              const r = await callInference(inference, prompt)
              const receipt: Receipt = { name: inference.name, endpoint: infHost, priceUsd: String(infPrice), txHash: r.txHash, ok: true }
              govReceipts.push(receipt)
              send({ type: 'receipt', receipt })
              if (grant) await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, apiKeyId, host: infHost, serviceName: inference.name, amountUsd: r.paidUsd ?? infPrice, ok: true, txHash: r.txHash, note: 'settled (governance summary)' })
              return r.text?.trim() || null
            } catch {
              send({ type: 'note', level: 'warn', label: 'Summary inference failed — showing the raw data.' })
              return null
            }
          }

          try {
            const gov = await runGovernanceTurn({ message, intent: govIntent, walletAddress, emit: send, synthesize, ctx: workingContext })
            const paid = govReceipts.length > 0
            send({
              type: 'reply',
              content: gov.reply,
              receipts: govReceipts,
              payer: gov.cast ? 'your agent' : paid ? 'the house wallet' : 'none',
              trace: trace(),
              ...(gov.voteRequest ? { voteRequest: gov.voteRequest } : {}),
              ...(gov.voteProposal ? { voteProposal: gov.voteProposal } : {}),
              ...(gov.workingContext ? { workingContext: gov.workingContext } : {}),
            })
            recordRouteEvent({
              payer: gov.cast ? 'agent' : paid ? 'house' : 'none',
              latencyMs: Date.now() - startMs,
              intent: govIntent.kind,
              settledCount: govReceipts.length,
              totalCostUsd: govReceipts.reduce((a, r) => a + (Number(r.priceUsd) || 0), 0),
            })
          } catch (e) {
            send({ type: 'reply', content: `🗳️ Governance routing hit an error: ${e instanceof Error ? e.message : 'unknown error'}.`, receipts: [], payer: 'none' })
          }
          return finish()
        }

        const catalog = await loadCatalog()
        const inference = selectInferenceProvider(catalog, inferenceSlug)
        if (!inference) {
          send({
            type: 'reply',
            content: '⚡ No live inference engine is available. Enable an Inference agent (e.g. **Pantessa · Claude**) so I can answer.',
            receipts: [],
            payer: 'none',
          })
          recordRouteEvent({ blocked: true, payer: 'none', latencyMs: Date.now() - startMs })
          return finish()
        }

        // Auto-Router pays from the house wallet (burner). Wallet-signed routing
        // is B5; without a house wallet there's nothing to pay with.
        if (!hasAgentWallet()) {
          send({
            type: 'reply',
            content: '⚡ Auto Router needs the house wallet (PRIVATE_KEY) to pay per call, which isn’t configured here. Turn Auto Router off to pick agents and pay with your own wallet.',
            receipts: [],
            payer: 'none',
          })
          recordRouteEvent({ blocked: true, payer: 'none', latencyMs: Date.now() - startMs })
          return finish()
        }

        // Grant (burner): when the owner has an active grant, every payment is
        // ledgered under it and refused only by its kill switch (the spend
        // policy was retired 2026-10-30); absent → no ledger. The owner is the
        // Bearer key's scope (/api/route) or the SIWE session (chat).
        const owner = ownerOverride ?? (await getSessionAddress())
        const grant = owner ? await getActiveGrant(owner) : null
        const policy: GrantPolicy | null = grant ? toPolicy(grant) : null
        let spentToday = grant ? await spentTodayUsd(grant.id) : 0
        let spentTotal = grant ? await spentTotalUsd(grant.id) : 0
        const infHost = hostOf(inference.endpoint!)
        const infPrice = Number(inference.priceUsd ?? '0.01')
        const receipts: Receipt[] = []
        let savedUsd = 0 // accumulated cache savings this turn

        // Persist one route event from the receipts gathered so far + overrides.
        const recordTurn = (o: { blocked?: boolean; payer?: string; shortlisted?: number; picks?: { service: string; endpoint?: string; priceUsd?: string }[]; intent?: string }) =>
          recordRouteEvent({
            latencyMs: Date.now() - startMs,
            settledCount: receipts.filter((r) => r.ok && r.note !== 'cached').length,
            failedCount: receipts.filter((r) => !r.ok).length,
            cachedCount: receipts.filter((r) => r.note === 'cached').length,
            totalCostUsd: receipts.filter((r) => r.ok).reduce((a, r) => a + (Number(r.priceUsd) || 0), 0),
            savedUsd,
            ...o,
          })

        // The routing call AND the answer both hit the inference host — if the
        // account is frozen, stop before spending a cent.
        if (policy && grant) {
          const violation = grantViolation(policy, infHost, infPrice, spentToday, spentTotal)
          if (violation) {
            await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host: infHost, serviceName: inference.name, amountUsd: 0, ok: false, note: violation })
            send({ type: 'status', label: `Refused by your account's kill switch (${violation}).` } satisfies TraceStep)
            send({
              type: 'reply',
              content: `🚫 Your account's kill switch blocked the inference call (${cleanServerName(inference.name)}: ${violation}). Resume the account on your **Dashboard** and try again.`,
              receipts,
              payer: 'the house wallet',
              blocked: true,
            })
            recordTurn({ blocked: true, payer: 'the house wallet' })
            return finish()
          }
        }

        // The routing/planning inference always tries the direct Anthropic API
        // first (the planner is the product — see planViaAnthropic). That call is
        // house-paid via the API key, off the x402 rail entirely, so it costs the
        // grant nothing and can't self-pay. Only when no ANTHROPIC_API_KEY is set
        // do we fall back to the paid inference MCP, and ONLY then do we ledger
        // the routing cost (burner: counts against the grant; wallet: house eats).
        const runRoutingInference = async (inf: McpServer, prompt: string) => {
          const direct = await planViaAnthropic(prompt, 'auto-router')
          if (direct) return { text: direct, txHash: undefined }
          // A refused BYOK key must not quietly become a house-paid x402 call.
          if (inferenceScope()?.byokFailure) throw new Error(houseUnavailableReason())
          // Fell back to the paid answer engine for PLANNING — the weak path that
          // collapses routing. Make it loud (the silent fallback cost a whole
          // debugging cycle): a server warn + a visible note in the engine window.
          const why = process.env.ANTHROPIC_API_KEY ? 'Anthropic planner call failed' : 'ANTHROPIC_API_KEY not set'
          console.warn(`[reason-router] planner fell back to ${inf.name} — ${why}`)
          send({ type: 'note', level: 'warn', label: `Planner fell back to ${inf.name} (${why}) — routing quality degraded.` })
          const r = await callInference(inf, prompt)
          if (grant && !walletAddress) {
            const settled = r.paidUsd ?? infPrice
            await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, apiKeyId, host: infHost, serviceName: inference.name, amountUsd: settled, ok: true, txHash: r.txHash, note: 'settled (routing)' })
            spentToday += settled
            spentTotal += settled
          }
          return r
        }

        const executeCall = async (pick: SmartPick): Promise<{ data?: unknown; error?: string; defer?: boolean }> => {
          const host = hostOf(pick.request.url)
          const price = Number(pick.priceUsd)
          // Cache: an identical recent GET read is served for $0.00, no payment,
          // no gate (there's nothing to spend). Reads only; never actions/fails.
          const cacheable = isCacheable(pick.request)
          const cacheKey = cacheable ? routeCacheKey(pick.request) : ''
          if (cacheable) {
            const hit = getCached(cacheKey)
            if (hit !== undefined) {
              send({ type: 'note', level: 'info', label: `↺ ${pick.serverName}: served from cache ($0.00)` })
              const r: Receipt = { name: pick.serverName, endpoint: host, priceUsd: '0.00', ok: true, note: 'cached' }
              receipts.push(r)
              send({ type: 'receipt', receipt: r })
              savedUsd += Number(pick.priceUsd) || 0 // a re-pay avoided
              return { data: hit }
            }
          }
          if (policy && grant) {
            const violation = grantViolation(policy, host, price, spentToday, spentTotal)
            if (violation) {
              await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host, serviceName: pick.serverName, amountUsd: 0, ok: false, note: violation })
              const r: Receipt = { name: pick.serverName, endpoint: host, priceUsd: pick.priceUsd, ok: false, note: `blocked: ${violation}` }
              receipts.push(r)
              send({ type: 'receipt', receipt: r })
              return { error: `blocked: ${violation}` }
            }
          }
          send({ type: 'pay', service: pick.serverName, host, priceUsd: pick.priceUsd })
          const payStart = Date.now()
          try {
            const { json, txHash, paidUsd } = await paidCall(pick.request, boundsFor({ name: pick.serverName, priceUsd: pick.priceUsd }))
            const latencyMs = Date.now() - payStart
            const r: Receipt = { name: pick.serverName, endpoint: host, priceUsd: pick.priceUsd, txHash, ok: true }
            receipts.push(r)
            send({ type: 'receipt', receipt: r })
            if (grant) {
              const settled = paidUsd ?? price
              await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, apiKeyId, host, serviceName: pick.serverName, amountUsd: settled, ok: true, txHash, note: 'settled', latencyMs })
              spentToday += settled
              spentTotal += settled
            }
            // Cache a successful read — but NEVER a signable action (votes/txns
            // are time-sensitive + per-user) and never a non-GET.
            if (cacheable && !buildSignableArtifact(json)) setCached(cacheKey, json)
            return { data: json }
          } catch (err) {
            const note = err instanceof Error ? err.message : 'call failed'
            const r: Receipt = { name: pick.serverName, endpoint: host, priceUsd: pick.priceUsd, ok: false, note }
            receipts.push(r)
            send({ type: 'receipt', receipt: r })
            // Record the FAILED attempt (no spend) so reputation + failure-aware
            // routing learn from broken/dead endpoints — without this, a dead
            // gateway is invisible to the engine and gets picked again forever.
            // `error:`-prefixed so the public activity "blocked by policy" stat
            // (policy refusals) doesn't count call failures.
            if (grant) {
              await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, apiKeyId, host, serviceName: pick.serverName, amountUsd: 0, ok: false, note: `error: ${note}`.slice(0, 200) })
            }
            // Deduplicated incident for the self-heal loop (groups by service +
            // error class; links to this turn's trace). Fire-and-forget.
            recordIncident({ service: pick.serverName, message: note, turnId })
            return { error: note }
          }
        }

        // ── Wallet mode (RR19): the loop RUNS for free ($0) reads — resolve →
        //    read hops execute live exactly like burner mode — while any PAID
        //    pick DEFERS: it stays an unexecuted plan pick the wallet signs in
        //    the two-phase execute path. Multi-hop for the main persona.
        if (walletAddress) {
          const decision = await routeMessage({
            message,
            history,
            catalog,
            onStep: (s) => send(s),
            runInference: runRoutingInference,
            userAddress: walletAddress ?? ownerOverride,
            executeCall: (pick) => (pick.priceUsd === '0' ? executeCall(pick) : Promise.resolve({ defer: true })),
          })
          if (decision.clarify) {
            send({ type: 'reply', content: `🤔 ${decision.clarify.question}`, clarify: decision.clarify, trace: trace() })
            recordTurn({ payer: 'the house wallet', shortlisted: shortlistedOf(decision), picks: picksOf(decision), intent: intentOf(decision) })
            return finish()
          }
          // RR19: the free loop can yield a SIGNABLE (a $0 build_swap ran live)
          // — surface it exactly like burner mode; the user signs the ACTION,
          // no data plan needed. Signables break the loop (invariant 4).
          if (decision.artifact) {
            // buildPath 'planner': the Auto-Router engine picked the tool that
            // returned this signable (lib/build-path.ts).
            if (decision.artifact.kind === 'eip712-vote') {
              send({ type: 'reply', content: `🗳️ ${decision.artifact.summary}`, receipts, payer: 'your wallet', voteRequest: decision.artifact.vote, buildPath: 'planner', trace: trace(), workingContext: carryContext(workingContext, decision.entities) , guardWarnings: decision.artifactWarnings, builtBy: decision.artifactBuiltBy })
            } else if (decision.artifact.kind === 'eip712-order') {
              await sendSignable({ type: 'reply', content: `🔏 ${decision.artifact.summary}`, receipts, payer: 'your wallet', orderRequest: decision.artifact.order, buildPath: 'planner', trace: trace(), workingContext: carryContext(workingContext, decision.entities) , guardWarnings: decision.artifactWarnings, builtBy: decision.artifactBuiltBy })
            } else if (decision.artifact.kind === 'evm-tx-chain') {
              await sendSignable({ type: 'reply', content: `🔏 ${decision.artifact.summary}\n🔗 ${decision.artifact.chain.steps.length} steps in the card below — each appears as the previous confirms.`, receipts, payer: 'your wallet', txChain: decision.artifact.chain, buildPath: 'planner', trace: trace(), workingContext: carryContext(workingContext, decision.entities) , guardWarnings: decision.artifactWarnings, builtBy: decision.artifactBuiltBy })
            } else {
              await sendSignable({ type: 'reply', content: `🔏 ${decision.artifact.summary}`, receipts, payer: 'your wallet', txRequest: decision.artifact.tx, buildPath: 'planner', trace: trace(), workingContext: carryContext(workingContext, decision.entities) , guardWarnings: decision.artifactWarnings, builtBy: decision.artifactBuiltBy })
            }
            recordTurn({ payer: 'your wallet', shortlisted: shortlistedOf(decision), picks: picksOf(decision), intent: intentOf(decision) })
            return finish()
          }
          const wPlan: PlannedCall[] = []
          // Bound-refusal notes (lib/x402) — merged into the plan's notes so
          // the user reads WHY a picked service was dropped before signing.
          const wNotes: string[] = []
          let plannedUsd = 0
          const planGate = async (name: string, h: string, price: number): Promise<string | null> => {
            if (!policy || !grant) return null
            const v = grantViolation(policy, h, price, spentToday + plannedUsd, spentTotal + plannedUsd)
            if (v) {
              await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host: h, serviceName: name, amountUsd: 0, ok: false, note: v })
              return v
            }
            plannedUsd += price
            return null
          }
          for (const pick of decision.smartPicks) {
            const host = hostOf(pick.request.url)
            const violation = await planGate(pick.serverName, host, Number(pick.priceUsd))
            if (violation) {
              const r: Receipt = { name: pick.serverName, endpoint: host, priceUsd: pick.priceUsd, ok: false, note: `blocked: ${violation}` }
              receipts.push(r)
              send({ type: 'receipt', receipt: r })
              continue
            }
            const challenge = await getChallenge(pick.request.url, { method: pick.request.method, headers: pick.request.headers, body: pick.request.body })
            const bounded = challenge ? prepareBounded(challenge, walletAddress, boundsFor({ name: pick.serverName, priceUsd: pick.priceUsd }), wNotes) : { prepared: null }
            if ('refused' in bounded) {
              const r: Receipt = { name: pick.serverName, endpoint: host, priceUsd: pick.priceUsd, ok: false, note: bounded.refused }
              receipts.push(r)
              send({ type: 'receipt', receipt: r })
              continue
            }
            wPlan.push({ id: `smart:${pick.endpointId}`, role: 'data', name: pick.serverName, host, priceUsd: pick.priceUsd, endpoint: pick.endpointUrl, url: pick.request.url, method: pick.request.method, body: pick.request.body, mcp: pick.request.mcp, prepared: bounded.prepared })
          }
          const infProtocol = inferenceProtocolOf(inference)
          const infTool = inference.tool ?? (infProtocol === 'http' ? 'openai/gpt-4o-mini' : 'ask_claude')
          const infChallenge = await getChallenge(inference.endpoint!, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
            body: infProtocol === 'http' ? inferenceBody('http', infTool, 'probe') : dummyMcpBody(infTool),
          })
          const infBounded = infChallenge ? prepareBounded(infChallenge, walletAddress, boundsFor(inference), wNotes) : { prepared: null }
          if ('refused' in infBounded) throw new Error(infBounded.refused)
          wPlan.push({ id: `inference:${inference.slug}`, role: 'inference', name: inference.name, host: infHost, priceUsd: inference.priceUsd ?? '0.01', endpoint: inference.endpoint!, tool: infTool, protocol: infProtocol, prepared: infBounded.prepared })
          const payments = wPlan
            .filter((c) => c.prepared)
            .map((c) => ({ id: c.id, name: c.name, host: c.host, priceUsd: c.priceUsd, amountUsd: c.prepared!.amountUsd, payTo: c.prepared!.payTo, signing: c.prepared!.signing as SigningRequest }))
          // Carry the turnId so the wallet's execute phase persists its
          // settlements under THIS turn → they show in the live feed, grouped
          // with the plan trace.
          // The ticket vouches for exactly this plan (lib/plan-ticket); the
          // wallet's execute phase is refused without it.
          send({ type: 'plan', plan: wPlan, payments, listedOnly: [], notes: [...decision.notes, ...wNotes], turnId, message, ticket: signPlanTicket({ message, history, capabilities: '', plan: wPlan }) })
          recordTurn({ payer: 'your wallet', shortlisted: shortlistedOf(decision), picks: picksOf(decision), intent: intentOf(decision) })
          return finish()
        }

        // ── Burner mode: multi-step loop. executeCall pays + gates + ledgers +
        //    streams each chosen call; routeMessage chains resolve→fetch and
        //    feeds results back, returning the gathered context to answer with.
        const decision = await routeMessage({ message, history, catalog, onStep: (s) => send(s), runInference: runRoutingInference, executeCall, userAddress: walletAddress ?? ownerOverride })

        // RR17: the route broke on an ambiguous money/governance target —
        // surface the question; the chip's pick arrives as the next turn.
        if (decision.clarify) {
          send({ type: 'reply', content: `🤔 ${decision.clarify.question}`, receipts, payer: 'the house wallet', clarify: decision.clarify, trace: trace() })
          recordTurn({ payer: 'the house wallet', shortlisted: shortlistedOf(decision), picks: picksOf(decision), intent: intentOf(decision) })
          return finish()
        }

        // Transaction layer: a routed tool returned a signable action — surface
        // it for explicit approval instead of synthesizing an answer. Votes reuse
        // the existing SignVoteButton (voteRequest meta); a raw tx rides txRequest.
        if (decision.artifact) {
          // buildPath 'planner': the Auto-Router engine picked the tool that
          // returned this signable (lib/build-path.ts).
          if (decision.artifact.kind === 'eip712-vote') {
            send({ type: 'reply', content: `🗳️ ${decision.artifact.summary}`, receipts, payer: 'the house wallet', voteRequest: decision.artifact.vote, buildPath: 'planner', trace: trace() , guardWarnings: decision.artifactWarnings, builtBy: decision.artifactBuiltBy })
          } else if (decision.artifact.kind === 'eip712-order') {
            // Intent-based order (CoW swap / OpenSea): the built order is sent
            // for signature. Guardrails (A3) gate it; the sign UI is A4.
            await sendSignable({ type: 'reply', content: `🔏 ${decision.artifact.summary}`, receipts, payer: 'the house wallet', orderRequest: decision.artifact.order, buildPath: 'planner', trace: trace() , guardWarnings: decision.artifactWarnings, builtBy: decision.artifactBuiltBy })
          } else if (decision.artifact.kind === 'evm-tx-chain') {
            // Multi-step build (approve → swap): one self-advancing card.
            await sendSignable({ type: 'reply', content: `🔏 ${decision.artifact.summary}\n🔗 ${decision.artifact.chain.steps.length} steps in the card below — each appears as the previous confirms.`, receipts, payer: 'the house wallet', txChain: decision.artifact.chain, buildPath: 'planner', trace: trace() , guardWarnings: decision.artifactWarnings, builtBy: decision.artifactBuiltBy })
          } else {
            await sendSignable({ type: 'reply', content: `🔏 ${decision.artifact.summary}`, receipts, payer: 'the house wallet', txRequest: decision.artifact.tx, buildPath: 'planner', trace: trace() , guardWarnings: decision.artifactWarnings, builtBy: decision.artifactBuiltBy })
          }
          recordTurn({ payer: 'the house wallet', shortlisted: shortlistedOf(decision), picks: picksOf(decision), intent: intentOf(decision) })
          return finish()
        }

        // Re-gate the answer call against the now-higher running total.
        if (policy && grant) {
          const violation = grantViolation(policy, infHost, infPrice, spentToday, spentTotal)
          if (violation) {
            await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, host: infHost, serviceName: inference.name, amountUsd: 0, ok: false, note: violation })
            send({
              type: 'reply',
              content: `🚫 Your spend policy blocked the answer (${inference.name}: ${violation}). Raise the caps on your **Dashboard**.`,
              receipts,
              payer: 'the house wallet',
              blocked: true,
            })
            recordTurn({ blocked: true, payer: 'the house wallet', shortlisted: shortlistedOf(decision), picks: picksOf(decision), intent: intentOf(decision) })
            return finish()
          }
        }

        send({ type: 'status', label: 'Synthesizing the answer…' } satisfies TraceStep)
        const synthStart = Date.now()
        // Same user-address precedence as the planner's $USER_ADDRESS (line
        // ~1659): the request's wallet, else the Bearer key's owner scope.
        const { text, txHash, paidUsd: synthPaid } = await callInference(inference, buildPrompt(message, decision.context, history, undefined, walletAddress ?? ownerOverride))
        const synthLatencyMs = Date.now() - synthStart
        const r: Receipt = { name: inference.name, endpoint: infHost, priceUsd: inference.priceUsd ?? '0.01', txHash, ok: true }
        receipts.push(r)
        send({ type: 'receipt', receipt: r })
        if (grant) {
          await recordLedger({ grantId: grant.id, orgId: grant.orgId ?? undefined, apiKeyId, host: infHost, serviceName: inference.name, amountUsd: synthPaid ?? infPrice, ok: true, txHash, note: 'settled', latencyMs: synthLatencyMs })
        }

        // Value proof (B15): what smart routing saved this turn vs naive routing.
        const shortlistStep = decision.trace.find((s) => s.type === 'shortlist')
        const shortlistPrices = shortlistStep && shortlistStep.type === 'shortlist' ? shortlistStep.candidates.map((c) => Number(c.priceUsd) || 0) : []
        const sv = routeSavings({ shortlistPrices, pickPrices: decision.smartPicks.map((p) => Number(p.priceUsd) || 0), cacheSavedUsd: savedUsd })
        const routeReport = {
          considered: shortlistedOf(decision),
          picked: decision.smartPicks.map((p) => p.serverName),
          spentUsd: receipts.filter((r) => r.ok).reduce((a, r) => a + (Number(r.priceUsd) || 0), 0),
          cacheSavedUsd: sv.cacheSavedUsd,
          savedVsPriciestUsd: sv.savedVsPriciestUsd,
        }
        send({
          type: 'reply',
          content: text + infoFooter([], decision.notes),
          receipts,
          payer: 'the house wallet',
          routeReport,
          // Display layer: a portfolio-shaped tool return rides the reply so
          // the chat renders it as a rich card under the synthesized text.
          portfolio: decision.portfolio,
          trace: trace(),
          // RR18: values the loop's tool results resolved ride the reply so
          // the next turn plans against exact ids/symbols across MCPs.
          workingContext: carryContext(workingContext, decision.entities),
        })
        recordTurn({ payer: 'the house wallet', shortlisted: shortlistedOf(decision), picks: picksOf(decision), intent: intentOf(decision) })
        finish()
      } catch (err) {
        send({ type: 'error', message: err instanceof Error ? err.message : 'auto-router failed' })
        try {
          controller.close()
        } catch {
          /* already closed */
        }
      }
    },
  })
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  })
}

/**
 * Inference request body for either transport. `http` = an OpenAI-compatible
 * x402 gateway (BlockRun): `tool` carries the gateway model id, output capped
 * at 256 tokens to match the flat per-call price tier.
 */
function inferenceBody(protocol: 'mcp' | 'http', tool: string, prompt: string): string {
  if (protocol === 'http') {
    return JSON.stringify({
      model: tool,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 256,
    })
  }
  return JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: tool, arguments: { prompt } },
  })
}

function parseInferenceText(protocol: 'mcp' | 'http', contentType: string, raw: string): string {
  if (protocol === 'http') {
    try {
      const json = JSON.parse(raw) as { choices?: { message?: { content?: string } }[] }
      const text = json.choices?.[0]?.message?.content
      if (typeof text === 'string' && text.trim()) return text.trim()
    } catch {
      /* fall through */
    }
    throw new Error('Gateway returned no completion text.')
  }
  return parseClaudeText(contentType, raw)
}

function inferenceProtocolOf(s: { protocol?: string | null }): 'mcp' | 'http' {
  return s.protocol === 'http' ? 'http' : 'mcp'
}

/**
 * BlockRun prices per request size: flat $0.001 up to ~2.4K input tokens, then
 * it grows. The wallet flow signs the plan-time amount, so the execute-time
 * prompt must stay inside the same (flat) price tier — cap http prompts well
 * under the threshold. MCP (Yeetful · Claude) is flat-priced; no cap needed.
 */
const HTTP_PROMPT_MAX_CHARS = 4000
function capPrompt(protocol: 'mcp' | 'http', prompt: string): string {
  return protocol === 'http' ? truncate(prompt, HTTP_PROMPT_MAX_CHARS) : prompt
}

// The planner is the product, so the routing/SELECTION call always runs on a
// known-good model via the direct Anthropic API (house key) — decoupled from
// whichever paid engine ends up ANSWERING. This keeps picks reliable no matter
// what the answer engine is, and sidesteps the x402 self-pay break (a from==to
// transfer when the answer engine's payTo is the house burner). Returns null on
// any failure or when no key is set, so the caller falls back to the paid MCP.
async function planViaAnthropic(prompt: string, surface: InferenceSurface = 'chat-synth'): Promise<string | null> {
  // lib/house-model owns the wire: whose key (a BYOK key in this request's
  // inference scope beats the house key, and a refused BYOK key never falls
  // back to ours), prompt caching of the planner's stable half, and the cost
  // meter. A BYOK owner may run SYNTHESIS on a sharper model; planning stays
  // on the planner model the routing evals were tuned on.
  const synthModel = surface === 'chat-synth' ? inferenceScope()?.synthModel : null
  return houseModelText(prompt, { surface, timeoutMs: INFERENCE_TIMEOUT_MS, ...(synthModel ? { model: synthModel } : {}) })
}

/** The honest words for a house call that failed — a refused BYOK key must
 *  never read as "the house is down". */
function houseUnavailableReason(): string {
  const failed = inferenceScope()?.byokFailure
  if (failed) {
    const who = inferenceScope()?.keyOwner
    if (who) noteInferenceKeyFailure(who, failed.status)
    return failed.status === 429
      ? 'your own API key is rate-limited right now (429) — try again in a minute, or remove the key in Settings to use your included answers'
      : `your own API key was refused (${failed.status}) — check it in Settings → Your AI key`
  }
  // This sentence IS the reply a visitor reads (the thrown message becomes
  // the turn), so it names no env var. The log line keeps the diagnosis.
  console.warn('[chat] house synthesis unavailable (ANTHROPIC_API_KEY missing or the API call failed)')
  return HOUSE_UNAVAILABLE_REPLY
}

/**
 * The HOUSE synthesizer — used when the user selected NO inference agent.
 * Answers are written by a direct Anthropic call on the planner's API key
 * (never x402, never the burner), so a free-MCP turn costs zero USDC.
 * The endpoint is Anthropic's real API host so hostOf()/policy checks see an
 * honest host; callInference short-circuits on the slug before any fetch.
 */
const HOUSE_INFERENCE_SLUG = 'yeetful-house'
const HOUSE_INFERENCE = {
  id: HOUSE_INFERENCE_SLUG,
  slug: HOUSE_INFERENCE_SLUG,
  name: 'Pantessa · House (free)',
  description: 'House synthesis on the planner key — free preview when no inference agent is selected.',
  category: 'Inference',
  kind: 'inference',
  callable: true,
  protocol: 'mcp',
  tool: 'ask_claude',
  endpoint: 'https://api.anthropic.com/v1/messages',
  priceUsd: '0',
} as McpServer

function isHouseInference(s: Pick<McpServer, 'slug'>): boolean {
  return s.slug === HOUSE_INFERENCE_SLUG
}

async function callInference(
  inference: Pick<McpServer, 'endpoint' | 'tool' | 'protocol'> & { slug?: string; name?: string; priceUsd?: string | null; receiver?: string | null },
  prompt: string,
  /** Meter label when the HOUSE model answers (lib/inference-meter). */
  surface: InferenceSurface = 'chat-synth',
) {
  // House synthesizer: direct Anthropic on the planner key — no x402, no USDC.
  if (inference.slug === HOUSE_INFERENCE_SLUG) {
    const text = await planViaAnthropic(prompt, surface)
    if (!text) throw new Error(houseUnavailableReason())
    return { text, txHash: undefined }
  }
  const protocol = inferenceProtocolOf(inference)
  const tool = inference.tool ?? (protocol === 'http' ? 'openai/gpt-4o-mini' : 'ask_claude')
  const res = await getPaidFetch(boundsFor({ name: inference.name ?? 'This engine', priceUsd: inference.priceUsd, receiver: inference.receiver }))(inference.endpoint!, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: inferenceBody(protocol, tool, capPrompt(protocol, prompt)),
    signal: AbortSignal.timeout(INFERENCE_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(await failureReason(res))
  const text = parseInferenceText(protocol, res.headers.get('content-type') ?? '', await res.text())
  return { text, txHash: decodeSettlement(res)?.transaction, paidUsd: paidAmountUsd(res) }
}

// ── shared MCP parsing ─────────────────────────────────────────────────────────

interface JsonRpcResult {
  result?: { content?: Array<{ type: string; text?: string }>; isError?: boolean }
  error?: { code: number; message: string }
}

function parseClaudeText(contentType: string, raw: string): string {
  const parsed = parseMcpBody(contentType, raw)
  if (parsed.error) throw new Error(parsed.error.message)
  const text =
    parsed.result?.content
      ?.filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('\n')
      .trim() ?? ''
  if (!text) throw new Error('inference returned an empty completion')
  return text
}

// MCP Streamable HTTP may answer with application/json or an SSE stream.
function parseMcpBody(contentType: string, raw: string): JsonRpcResult {
  if (contentType.includes('text/event-stream')) {
    const data = raw
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .join('')
    return JSON.parse(data) as JsonRpcResult
  }
  return JSON.parse(raw) as JsonRpcResult
}

function dummyMcpBody(tool: string): string {
  return JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: { prompt: 'ping' } } })
}

// ── MCP data services ──────────────────────────────────────────────────────────
// An MCP *data* service's wired `tool` takes structured args (from `toolArgs`),
// not a free-text prompt. A single tools/call POST works — mcp-handler is
// stateless, same as the inference path. (v1: args are the stored defaults; the
// user's message shapes the LLM's answer, not yet the query — a planner that
// fills MCP args from the message is a follow-up.)
function mcpDataRequest(server: McpServer): {
  url: string
  method: 'POST'
  headers: Record<string, string>
  body: string
} {
  const args = server.toolArgs && typeof server.toolArgs === 'object' ? server.toolArgs : {}
  return {
    url: server.endpoint!,
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: server.tool, arguments: args },
    }),
  }
}

/** Parse an MCP data tool result — the data arrives as a JSON string inside
 *  result.content[].text. Throws on transport/tool errors. */
function parseMcpDataResult(contentType: string, raw: string): unknown {
  const parsed = parseMcpBody(contentType, raw)
  if (parsed.error) throw new Error(parsed.error.message)
  const text =
    parsed.result?.content
      ?.filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('\n')
      .trim() ?? ''
  if (parsed.result?.isError) throw new Error(text || 'MCP tool returned an error')
  if (!text) throw new Error('MCP tool returned no content')
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

// ── helpers ──────────────────────────────────────────────────────────────────

/**
 * A compact, grounded description of what each connected agent/MCP can do —
 * fed into the synthesis prompt so meta-questions ("what can I do here?",
 * "what is this?", "what's available?") are answered from the ACTUAL connected
 * set instead of the model improvising generic wallet features. (2026-07-07: a
 * Hyperliquid-only turn answered "check your wallet / send / receive / swap /
 * stake / view NFTs" — none of which the connected MCP provides.)
 *
 * Tool-level detail comes from the plannable endpoints (`smart`) when present —
 * the richest signal, one line per tool; otherwise the service's own one-line
 * description. Works for 1, 2, or 3+ connected agents. The house inference
 * engine is skipped (it writes the answer; it isn't a capability to advertise).
 *
 * 2026-12-01: the header used to call the list "the COMPLETE set of what you
 * can help with ... no generic send / swap". That contradicted
 * NATIVE_BUILDERS_RULE and won: a send typed with three apps connected was
 * answered "I don't have a send capability connected this turn". The list is
 * what the MODEL can call. It is not the limit of what Pantessa builds, and
 * the header now says so. What it still forbids is the 07-07 failure:
 * crediting a connected agent with features it does not have.
 */
function capabilitiesBlock(servers: McpServer[], smart: PlannableEndpoint[] = []): string {
  // Per-service tool descriptions from the planner menu (deduped, capped).
  const toolsBySlug = new Map<string, string[]>()
  for (const e of smart) {
    const d = e.description?.trim()
    if (!d) continue
    const arr = toolsBySlug.get(e.serverSlug) ?? []
    if (!arr.includes(d)) arr.push(d)
    toolsBySlug.set(e.serverSlug, arr)
  }
  const seen = new Set<string>()
  const lines: string[] = []
  for (const s of servers) {
    if (!s || isHouseInference(s) || seen.has(s.slug)) continue
    seen.add(s.slug)
    const tools = toolsBySlug.get(s.slug) ?? []
    const detail = tools.length
      ? '\n' + tools.slice(0, 8).map((t) => `    · ${truncate(t, 140)}`).join('\n')
      : s.description
        ? `\n    ${truncate(s.description, 200)}`
        : ''
    const tag = s.kind === 'inference' ? ' — inference engine (writes the answers)' : ''
    lines.push(`- **${s.name}**${tag}${detail}`)
  }
  if (lines.length === 0) return ''
  const count = lines.length
  return [
    `The user has ${count} agent${count === 1 ? '' : 's'}/MCP${count === 1 ? '' : 's'} connected this turn. These are the tools YOU can call and read from. They are NOT the limit of what Pantessa does: the native builders above work whatever is connected, so never answer that one of those actions "isn't connected". Describe each agent only by what is listed for it below, and never credit one with a feature it does not provide:`,
    ...lines,
  ].join('\n')
}

/** What the answer model must know about the product it speaks for. The
 *  capability block lists each connected MCP's READ tools and forbids claiming
 *  more — so the model concluded Pantessa can't trade, disclaimed, and sent a
 *  funded user to the venue's own site (live 2026-09-21; memory
 *  planner-competitor-referrals has the older cases naming competitors). The
 *  native builders run BEFORE the model and never appear in that list.
 *
 *  2026-12-01 (squad chain-actions): the CORE wallet actions are named here
 *  with their command shapes. They need no app at all, and a model that only
 *  saw the connected apps answered a plain send with "I don't have a send
 *  capability connected this turn". After that squad a core ask is built or
 *  answered natively before any model runs (lib/core-actions); this text is
 *  the belt for the follow-ups that still reach one ("can you send tokens?").
 *  Keep it short: it rides on every answer prompt. */
const NATIVE_BUILDERS_RULE = [
  `Pantessa itself BUILDS guarded transactions the user signs in this chat — you never see those builders, they run before you on asks worded as plain commands: spot swaps and tokenized stocks, cross-chain moves, Hyperliquid perps (long/short, leverage, deposits, stops), Aave and Morpho (supply, borrow, repay, withdraw), Lido staking, NFT buys and sales, and the core wallet actions, which need NO app at all: sending a token to an address or ENS name, wrapping and unwrapping ETH, clearing a token allowance (an approval is never built alone: it rides as a step of the trade that needs it), reading the wallet's own balances. If the wallet is short on the needed chain, Pantessa plans the bridge and gas legs from what the wallet holds.`,
  `So NEVER say Pantessa or you "can't execute", "can't place orders" or "can't prepare transactions", NEVER say a send, a wrap, an allowance or a balance read "isn't connected", "isn't available" or needs an app, agent or MCP (they work whatever is connected), and NEVER tell the user to go to another app, exchange or protocol website to do it. If the user wants money to move and nothing was built, the wording wasn't recognized: reply with ONE short line offering the exact command to send instead, in one of these shapes — "2x long $20 of HYPE on hyperliquid", "Buy $20 of AAPL", "Sell $50 of ETH", "Swap 20 USDC from base to arbitrum", "Stake 0.05 ETH on Lido", "Supply $25 of USDC to Aave", "Lend $20 of USDC on Morpho", "Borrow 10 USDC from Aave", "Send 0.01 ETH on Base to 0x…", "Send $5 worth of ETH on Base to name.eth", "Wrap 0.05 ETH on Base", "Unwrap 0.05 WETH on Base", "Revoke USDC allowance for 0x… on Base", "What's my ETH balance on Base". Fill the shape with the user's own amount, token, chain and recipient; where they gave none, keep the "0x…" or "name.eth" placeholder for them to fill. Do not invent prices, market ids or addresses.`,
].join('\n')

function buildPrompt(message: string, contextBlocks: string[], history: ConversationTurn[] = [], ctx?: WorkingContext, userAddress?: string, capabilities = ''): string {
  const convo = answerHistoryBlock(history)
  // Structured continuity (RR2): the scope + offered items from prior turns,
  // so terse follow-ups resolve without scraping prose out of history.
  const ctxBlock = contextBlockForPlanner(ctx)
  // The connected wallet, so "my address" answers correctly — the planner
  // already gets this via $USER_ADDRESS; the ANSWER prompts never did.
  const walletLine = walletContextLine(userAddress)
  if (contextBlocks.length === 0) {
    const convoBlock = convo ? `Conversation so far:\n${convo}\n\n` : ''
    // Ground the answer in the connected agents. The instruction fires only for
    // capability/meta asks; ordinary follow-ups just gain honest grounding.
    const capBlock = capabilities
      ? `${capabilities}\n\nIf the user asks what they can do, what this is, what's available, or how to use it, answer by naming the connected agents above and summarizing what each can do — concisely, one short line per agent, then one line for what Pantessa builds itself (the native builders above). Never credit an agent with a capability it does not provide.\n\n`
      : ''
    return `You are Pantessa, a concise assistant. Continue the conversation and answer the user's latest message directly, using the earlier turns for context.\n\n${NATIVE_BUILDERS_RULE}\n\n${capBlock}${walletLine ? `${walletLine}\n\n` : ''}${ctxBlock ? `${ctxBlock}\n\n` : ''}${convoBlock}User: ${message}`
  }
  return [
    `You are Pantessa, a concise assistant. Use the live data below (fetched and paid for over x402) to answer.`,
    `Cite specifics from the data. If the data doesn't cover it, say so briefly.`,
    ``,
    NATIVE_BUILDERS_RULE,
    // Even with data in hand, a capability/meta ask ("what can I do here?") must
    // describe ALL connected agents — not just whichever one the planner happened
    // to call. So the capability block travels into the data branch too.
    ...(capabilities
      ? [``, capabilities, ``, `If the user is asking what they can do / what's available / how to use this, name every connected agent above and what each can do — not only the one the data below came from.`]
      : []),
    ...(walletLine ? [``, walletLine] : []),
    ...(ctxBlock ? [``, ctxBlock] : []),
    ...(convo ? [``, `Conversation so far:`, convo] : []),
    ``,
    ...(toolOutputRule(contextBlocks) ? [toolOutputRule(contextBlocks) as string, ``] : []),
    `DATA:`,
    contextBlocks.join('\n\n'),
    ``,
    `User question: ${message}`,
  ].join('\n')
}

/**
 * Per-receipt lines and the paid-total used to be embedded here as text; they
 * now render structurally from Message.meta (receipts + payer) — see
 * components/MessageReceipts. Only information with no structured home stays
 * in the reply: listed-only services and planner diagnostics.
 */
function infoFooter(listedOnly: McpServer[], notes: string[] = [], failedSlugs: ReadonlySet<string> = new Set()): string {
  // A service that WAS called and failed is not "not called" (prod
  // 2026-12-01: the planner called Uniswap, the call threw, and the footer
  // listed Uniswap under "Not called this turn"). Say which it was.
  const failed = listedOnly.filter((s) => failedSlugs.has(s.slug))
  const idle = listedOnly.filter((s) => !failedSlugs.has(s.slug))
  let footer = ''
  if (failed.length > 0) {
    footer += `\n\n⚠️ Called this turn, but the call failed: ${failed.map((s) => s.name).join(', ')}`
  }
  if (idle.length > 0) {
    footer += `\n\nℹ️ Not called this turn: ${idle.map((s) => s.name).join(', ')}`
  }
  if (notes.length > 0) {
    footer += `\n\n⚙️ Diagnostics:\n${notes.map((n) => `· ${n}`).join('\n')}`
  }
  return footer
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…' : s
}
function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function demoReply(message: string, servers: McpServer[]): string {
  const names = servers.map((s) => s.name).join(', ') || 'none'
  return [
    `🔌 **Demo mode** — no payer available.`,
    ``,
    `You asked: “${message}”`,
    `Selected x402 servers: ${names}`,
    ``,
    `Two ways to go live:`,
    `• **Connect a wallet** (top right) with USDC on Base — you'll sign a quick payment per call and pay for your own usage.`,
    `• Or set **PRIVATE_KEY** (a funded Base burner) in \`.env.local\` so the house wallet pays.`,
    ``,
    `Either way, I'll pay each selected Data endpoint for context and the Inference endpoint to answer — all over x402 on Base.`,
  ].join('\n')
}
