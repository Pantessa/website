// ─────────────────────────────────────────────────────────────────────────
//  Jobs runner — the I/O half of lib/jobs.ts. Advances each job ONE step at
//  a time with the guardian discipline: atomic step claims (overlapping
//  ticks can't double-run), artifacts built FRESH at offer time by the same
//  builders chat uses, per-step guard reports persisted verbatim, and an
//  origin-env fence so the prod cron never advances a dev-created job on
//  the shared Neon DB.
// ─────────────────────────────────────────────────────────────────────────

import { NEAR_INTENTS_MCP } from '@/lib/near-fund-leg'
import { rpcHostOf, transientRpcWords } from '@/lib/dry-run'
import { HttpTransport, InfoClient } from '@nktkas/hyperliquid'
import { affordabilityRefusal, checkAffordability, type BalanceReader } from '@/lib/affordability'

import { shortfallOfRefusal } from '@/lib/job-status'

/** How long a withheld (unaffordable) step waits before the runner re-quotes it. */
const WITHHELD_HOLD_MS = 90_000
/** A step withheld for funds this many times in a row slows down: the wallet
 *  has not changed in several minutes, and every re-check is a venue quote. */
const SHORT_FAST_TRIES = 5
const WITHHELD_SLOW_HOLD_MS = 15 * 60_000

/** The hold-down for a withheld step: 90 seconds while the shortfall is new
 *  (a top-up in flight is picked up quickly), 15 minutes once it has held for
 *  SHORT_FAST_TRIES checks. An RPC withhold keeps the short hold (it is
 *  capped by RPC_WITHHOLD_MAX instead). Pure. */
export function withheldHoldMs(result: unknown): number {
  const r = (result ?? {}) as { withheldKind?: unknown; shortTries?: unknown }
  if (r.withheldKind === 'rpc') return WITHHELD_HOLD_MS
  return typeof r.shortTries === 'number' && r.shortTries > SHORT_FAST_TRIES ? WITHHELD_SLOW_HOLD_MS : WITHHELD_HOLD_MS
}

/**
 * A builder's own "the wallet does not hold enough for this step". NOT a
 * refusal: the runner withholds the step exactly like an affordability short
 * (back to `pending`, the job stays live, re-checked after the hold-down)
 * instead of failing the job. Squad lane1, 2026-11-17: on prod a new wallet's
 * "Bridge ~$2 of gas ETH" step FAILED its job with "Insufficient USDC on
 * Base", because the funding builder's balance check threw before the
 * affordability gate one line later could withhold it.
 */
export class StepShortError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StepShortError'
  }
}

/** Throw a builder's words as a shortfall when they are one, else as given. */
function throwBuilderWords(message: string): never {
  if (shortfallOfRefusal(message)) throw new StepShortError(message)
  throw new Error(message)
}

const shortTriesOf = (result: unknown): number => {
  const n = (result as { shortTries?: unknown } | null)?.shortTries
  return typeof n === 'number' && n > 0 ? n : 0
}
/** Builds withheld on an RPC that didn't answer: this many tries (one per
 *  hold-down, so ~9 minutes) before the step fails by name. */
const RPC_WITHHOLD_MAX = 6
import prisma from '@/lib/db'
import { callMcpTool } from '@/lib/mcp-call'
import { CONFIDENTIAL_LEVEL, crossChainValueUsd, expectedOriginChainId, guardCrossChainBuild, type BuiltSwap, type CrossChainSwapParams } from '@/lib/cross-chain-swap'
import { floorBlockFromError, floorProblemLine } from '@/lib/venue-floor'
import { PRIVATE_LANE_CLOSED_NOTE, privateLaneOpen } from '@/lib/private-lane'
import { buildHlExecTurn, readHlCollateralUsd, type HlIntent } from '@/lib/hyperliquid-exec'
import { withHlBatch, batchCompletionVerdict, hlCreditArrival, hlCreditSettled, type HlCreditArrival } from '@/lib/hl-batch'
import { fenceLegResult, recordJobStepMoney } from '@/lib/job-step-money'
import { PACK_STEP_BUILDER, packStepArtifact } from '@/lib/crypto-pay/pack-step'
import { packPaymentsSince } from '@/lib/crypto-pay/store'
import { ORDER_STEP_BUILDER, STOCK_EXIT_BUILDER, ORDER_ID_RE, orderStepArtifact } from '@/lib/checkout/order-step'
import { statusOf as orderStatusOf, type OrderRow } from '@/lib/checkout/spec'
import { buildStockExit } from '@/lib/checkout/stock-exit'
import { payOptions } from '@/lib/crypto-pay/doors'
import { chainIdOf, type PaySymbol } from '@/lib/crypto-pay/spec'
import { armGuardianPolicy } from '@/lib/hl-guardian-store'
import type { GuardianArmAsk } from '@/lib/hl-guardian'
import { LINK_SWAP_FEE_BPS } from '@/lib/fees'
import type { CompiledJob } from '@/lib/jobs'
import type { ContentOrigin } from '@/lib/content-origin'
import {
  guardLidoStakeBuild,
  suggestedStakeEth,
  LIDO_MCP,
  LIDO_MIN_STAKE_ETH,
  type LidoBuiltStake,
  type LidoPositionPayload,
  type LidoStakeParams,
} from '@/lib/lido-stake'
import { publicClientFor, primaryStable } from '@/lib/chains'
import { usdPerToken, usdToTokenAmount } from '@/lib/usd-probe'
import { erc20Abi, formatEther } from 'viem'
import { buildAaveRepayArtifact, buildAaveSupplyArtifact, buildWethWrapArtifact } from '@/lib/aave-exec'
import { buildMorphoLendArtifact, buildMorphoRepayArtifact } from '@/lib/morpho-exec'
import type { MorphoChainId } from '@/lib/morpho-supply'
import { buildGuardedSwap } from '@/lib/swap-exec'
import { isBuildPath, type BuildPath } from '@/lib/build-path'
import { stampJobStepPath } from '@/lib/job-step-telemetry'
import { TapeUnavailableError } from '@/lib/stock-tape'
import type { PolicyBlock } from '@/lib/tx-guardrails'
import { buildLifiBridgeLeg, checkChainArrival, ROBINHOOD_CHAIN_ID, type ChainArrival, type FundingLeg } from '@/lib/lifi-bridge'
import { ensureTokenList } from '@/lib/token-list'
import { buildTransferArtifact, type TransferSegment } from '@/lib/transfer-exec'
import { buildNftBuy, buildNftTransfer, buildNftListing, ERC721_ABI as NFT_ERC721_ABI, ERC1155_ABI as NFT_ERC1155_ABI, type NftAsk } from '@/lib/nft-layer'

export function jobsEnv(): string {
  return process.env.VERCEL_ENV ?? 'dev'
}

/** A guard refusal whose cause is the account's kill switch (frozen /
 *  revoked — the spend policy itself was retired 2026-10-30) — carries the
 *  structured block so the failed step can name it instead of a dead-end
 *  string. */
export class PolicyRefusedError extends Error {
  constructor(message: string, public policyBlock: PolicyBlock) {
    super(message)
    this.name = 'PolicyRefusedError'
  }
}

const policyBlockOf = (guardrails: unknown): PolicyBlock | undefined =>
  (guardrails as { policyBlock?: PolicyBlock } | null | undefined)?.policyBlock

/** Throw the refusal, structured when the kill switch caused it. */
function throwRefusal(reasons: string, guardrails: unknown): never {
  const pb = policyBlockOf(guardrails)
  if (pb) throw new PolicyRefusedError(reasons, pb)
  throw new Error(reasons)
}

/** A builder's own report of what it built, allowlisted (lib/build-path). */
const asBuildPath = (v: unknown): BuildPath | undefined => (isBuildPath(v) ? v : undefined)

/** A sign artifact left unsigned this long is stale — rebuild on next offer. */
const OFFER_TTL_MS = 30 * 60_000
/** A wait that hasn't settled in this long fails the job (refunds surface). */
const WAIT_TIMEOUT_MS = 45 * 60_000

/** Where a person asked for a job: the chat turn's surface, and the live
 *  intent link it rode. Every step the job signs later is credited to that
 *  surface in the Growth books (lib/admin-growth growthSourceOf); the money
 *  row the runner writes per step (lib/job-step-money) carries neither. */
export interface JobBirth {
  surface?: ContentOrigin
  intentLinkSlug?: string
}

/** Create a job. `opts.internal` stamps `jobs.is_internal` (lib/internal-run.ts):
 *  our own harness/drill runs create REAL jobs rows for throwaway wallets,
 *  and the GTM arc must never read one as an arrival, a build, or a sign. */
export async function createJob(wallet: string, compiled: CompiledJob, source = 'chat', opts?: { internal?: boolean } & JobBirth) {
  const job = await prisma.job.create({
    data: {
      wallet: wallet.toLowerCase(),
      title: compiled.title,
      source,
      originEnv: jobsEnv(),
      isInternal: opts?.internal === true,
      surface: opts?.surface ?? null,
      intentLinkSlug: opts?.intentLinkSlug ?? null,
      steps: {
        create: compiled.steps.map((s, i) => ({
          seq: i,
          kind: s.kind,
          builder: s.builder,
          title: s.title,
          params: s.params as object,
          waitPredicate: (s.waitPredicate as object | undefined) ?? undefined,
        })),
      },
    },
    include: { steps: { orderBy: { seq: 'asc' } } },
  })
  return job
}

export async function getJobWithSteps(id: string) {
  return prisma.job.findUnique({ where: { id }, include: { steps: { orderBy: { seq: 'asc' } } } })
}

type JobWithSteps = NonNullable<Awaited<ReturnType<typeof getJobWithSteps>>>

/** One cron tick: advance every live job of THIS env. */
/** A live job this old is abandoned. Aged-out jobs must LEAVE the cron
 *  window: 32 zombies (oldest 2026-07-15) camped at the head of the
 *  oldest-first take-20 window on prod, so a job created today never got
 *  its settlement wait polled again after the one inline check at
 *  signature time — the flagship fund-then-buy sat at "Funds arrive on
 *  Robinhood Chain" with the money already there (live 2026-09-02; fast
 *  Base origins always miss the inline check, slow Ethereum origins
 *  usually don't — which is why only Base-origin jobs stuck). Nothing is
 *  signed or spent by aging out: unsigned steps are simply never offered
 *  again, and a re-ask rebuilds the whole path fresh. */
export const JOB_MAX_AGE_MS = 7 * 24 * 60 * 60_000

/**
 * Options threaded into an advance. `balanceReader` is the injection seam for
 * the offer gate's affordability read (lib/alerts-exec `SweepOptions.quotes`
 * is the idiom): the harness fabricates a wallet's balances with it, and a
 * THROWING reader is the only way to prove the fail-open posture below —
 * that an RPC outage offers as before instead of stranding every live job.
 * Production never passes one; the live RPC reader is the default.
 */
export interface AdvanceOptions {
  balanceReader?: BalanceReader
}

export async function advanceJobs(limit = 20, opts: AdvanceOptions = {}): Promise<{ touched: number; notes: string[] }> {
  const notes: string[] = []
  const aged = await prisma.job.updateMany({
    where: { status: { in: ['running', 'waiting_settlement', 'waiting_signature'] }, originEnv: jobsEnv(), createdAt: { lt: new Date(Date.now() - JOB_MAX_AGE_MS) } },
    data: { status: 'failed', failReason: 'expired — the job sat untouched for 7 days; nothing was signed or spent. Ask again to rebuild it fresh.' },
  })
  if (aged.count > 0) notes.push(`aged out ${aged.count} abandoned job(s)`)
  // Settlement checks lead the window — a waiting_settlement job is one a
  // user has already SIGNED and is watching; waiting_signature re-arms can
  // wait a tick. Without the split, twenty offer-refresh rebuilds could
  // starve the one arrival poll that matters.
  const settling = await prisma.job.findMany({
    where: { status: { in: ['running', 'waiting_settlement'] }, originEnv: jobsEnv() },
    include: { steps: { orderBy: { seq: 'asc' } } },
    orderBy: { createdAt: 'asc' },
    take: limit,
  })
  const signing =
    settling.length < limit
      ? await prisma.job.findMany({
          where: { status: 'waiting_signature', originEnv: jobsEnv() },
          include: { steps: { orderBy: { seq: 'asc' } } },
          orderBy: { createdAt: 'asc' },
          take: limit - settling.length,
        })
      : []
  const jobs = [...settling, ...signing]
  for (const job of jobs) {
    try {
      await advanceJob(job, opts)
    } catch (e) {
      notes.push(`${job.id.slice(0, 8)}: ${(e as Error).message}`)
    }
  }
  return { touched: jobs.length, notes }
}

async function failJob(jobId: string, reason: string): Promise<void> {
  await prisma.job.update({ where: { id: jobId }, data: { status: 'failed', failReason: reason.slice(0, 500) } })
}

/** Advance ONE job as far as it can go without user input this tick. */
export async function advanceJob(job: JobWithSteps, opts: AdvanceOptions = {}): Promise<void> {
  for (let hop = 0; hop <= job.steps.length; hop++) {
    const fresh = await getJobWithSteps(job.id)
    if (!fresh || !['running', 'waiting_settlement', 'waiting_signature'].includes(fresh.status)) return
    const step = fresh.steps.find((s) => s.seq === fresh.currentStep)

    // Past the last step → the job is done; roll up money moved.
    if (!step) {
      const valueUsd = fresh.steps.reduce((a, s) => a + (s.valueUsd ?? 0), 0)
      await prisma.job.update({ where: { id: fresh.id }, data: { status: 'done', valueUsd: valueUsd || null } })
      return
    }
    if (step.status === 'done') {
      await prisma.job.update({ where: { id: fresh.id }, data: { currentStep: step.seq + 1, status: 'running' } })
      continue
    }
    if (step.status === 'failed') {
      await failJob(fresh.id, `step ${step.seq + 1} failed`)
      return
    }

    if (step.kind === 'sign') {
      // The answer pack's step is finished by its payment's own row, whoever noticed first: this tick, the open
      // card's poll, or the card's nudge after the wallet signed. Read before anything is built or re-offered, so a
      // pack already paid for is never offered a second time. The job moves past the step in this same pass, the
      // way a signed step's callback moves it (completeSignStep).
      if ((await settlePackStep(fresh, step)) || (await settleOrderStep(fresh, step))) {
        await prisma.job.update({ where: { id: fresh.id }, data: { currentStep: step.seq + 1, status: 'running' } })
        continue
      }
      if (step.status === 'offered') {
        // Stale artifact? Re-arm it for a fresh build; else wait for the user.
        if (step.expiresAt && step.expiresAt < new Date()) {
          await prisma.jobStep.updateMany({ where: { id: step.id, status: 'offered' }, data: { status: 'pending', artifact: undefined } })
          continue
        }
        if (fresh.status !== 'waiting_signature') {
          await prisma.job.update({ where: { id: fresh.id }, data: { status: 'waiting_signature' } })
        }
        return
      }
      // A step the affordability gate just withheld waits out a short
      // hold-down before it is rebuilt (the open card polls every few seconds
      // and each poll advances a running job inline — without this, every
      // poll would re-quote the venue for a wallet that hasn't changed).
      const withheld = (step.result as { withheld?: unknown } | null)?.withheld === true
      if (withheld && Date.now() - new Date(step.updatedAt).getTime() < withheldHoldMs(step.result)) {
        if (fresh.status !== 'running') await prisma.job.update({ where: { id: fresh.id }, data: { status: 'running' } })
        return
      }
      // Atomic claim, then build fresh + guard.
      const claim = await prisma.jobStep.updateMany({ where: { id: step.id, status: 'pending' }, data: { status: 'running' } })
      if (claim.count !== 1) return
      try {
        const built = await buildSignArtifact(fresh.wallet, step.builder, step.params as Record<string, unknown>)
        // THE affordability choke point (lib/affordability.ts): a step is
        // offered only when the wallet can PROVABLY cover what it spends —
        // a typed "Fund robinhood chain with $20 from base" on a $0 wallet
        // compiled fine and offered its approve (squad PATHS r3). A short
        // verdict fails the step with the shortfall named (the card says
        // what to send; nothing was offered); an unreadable balance passes
        // (the builder's own guard stood behind the artifact).
        const verdict = await checkAffordability(fresh.wallet, built.artifact, opts.balanceReader)
        // FAIL OPEN, OUT LOUD. An unreadable balance is not chain state (the
        // #721 lesson), so the artifact is offered exactly as it was before
        // this gate existed — but silently disabling the one thing standing
        // between a $0 phone visitor and a Sign button is how an outage
        // becomes invisible. The node's own words go in the log.
        if (verdict.kind === 'unknown') {
          console.warn(`[jobs] affordability unverified for step ${step.seq + 1} of ${fresh.id} (${step.builder}): ${verdict.reason} — offering the artifact anyway`)
        }
        if (verdict.kind === 'short') {
          // WITHHELD, not failed: the step goes back to `pending` carrying the
          // reason (the card prints it under the step), the job stays live,
          // and the next advance — after the hold-down — rebuilds and
          // re-checks, so the step is offered the moment the funds land.
          console.warn(`[jobs] affordability withheld step ${step.seq + 1} of ${fresh.id} (${step.builder}): ${verdict.symbol} on ${verdict.chainName} holds ${verdict.held} needs ${verdict.needs}${verdict.gas ? ' (gas)' : ''}`)
          await prisma.jobStep.update({
            where: { id: step.id },
            data: { status: 'pending', artifact: undefined, result: { error: affordabilityRefusal(verdict).replace(/^[^\w]+/, ''), withheld: true, shortTries: shortTriesOf(step.result) + 1 } as object },
          })
          if (fresh.status !== 'running') await prisma.job.update({ where: { id: fresh.id }, data: { status: 'running' } })
          return
        }
        await prisma.jobStep.update({
          where: { id: step.id },
          data: {
            status: 'offered',
            // The step reports the path of what it ACTUALLY built (the venue
            // cascade names its own winner; everything else has one answer),
            // so the signed beacon carries a real build_path instead of a
            // raw builder id the telemetry allowlist drops —
            // lib/job-step-telemetry.
            artifact: stampJobStepPath(step.builder, built.artifact, built.buildPath) as object,
            guardReport: (built.guardReport as object | undefined) ?? undefined,
            valueUsd: built.valueUsd,
            expiresAt: new Date(Date.now() + OFFER_TTL_MS),
          },
        })
        await prisma.job.update({ where: { id: fresh.id }, data: { status: 'waiting_signature' } })
      } catch (e) {
        // An RPC that didn't answer mid-build (rate limit, timeout, 5xx) is
        // not a refusal: WITHHOLD the step like an affordability short —
        // back to `pending` with the node's words, the job stays live, and
        // the next advance after the hold-down rebuilds. Capped so a dead
        // RPC still fails by name instead of spinning. 2026-09-15: one
        // rate-limited balanceOf on Robinhood Chain failed a funded $34
        // funding job outright.
        // A stock tape that didn't answer is the same kind of miss: the build
        // is refused until the fill can be checked (lib/stock-tape), so hold
        // and retry. A stock no feed lists at all never gets here — the
        // cascade refuses that by name.
        const tapeDown = e instanceof TapeUnavailableError && !e.permanent ? e : null
        const transient = transientRpcWords(e) ?? tapeDown?.detail ?? null
        if (transient) {
          const prior = (step.result as { rpcTries?: unknown } | null)?.rpcTries
          const tries = (typeof prior === 'number' ? prior : 0) + 1
          const host = rpcHostOf(e)
          const who = tapeDown ? `The ${tapeDown.symbol} price feed didn't answer` : host ? `${host} didn't answer` : "An RPC didn't answer"
          console.warn(`[jobs] rpc withheld step ${step.seq + 1} of ${fresh.id} (${step.builder}) try ${tries}/${RPC_WITHHOLD_MAX}: ${transient}`)
          if (tries < RPC_WITHHOLD_MAX) {
            await prisma.jobStep.update({
              where: { id: step.id },
              data: {
                status: 'pending',
                artifact: undefined,
                result: { error: `${who} (${transient}) — retrying in about a minute; nothing was signed.`, withheld: true, withheldKind: 'rpc', rpcTries: tries } as object,
              },
            })
            if (fresh.status !== 'running') await prisma.job.update({ where: { id: fresh.id }, data: { status: 'running' } })
            return
          }
          const gaveUp = `${who} ${RPC_WITHHOLD_MAX} times in a row (${transient}). Nothing was signed — try again in a few minutes.`
          await prisma.jobStep.update({ where: { id: step.id }, data: { status: 'failed', result: { error: gaveUp, rpcTries: tries } as object } })
          await failJob(fresh.id, `"${step.title}" withheld: ${gaveUp}`)
          return
        }
        // A shortfall the BUILDER named (its own balance or collateral check)
        // is the affordability gate's verdict reached one step earlier: the
        // step is WITHHELD with the builder's words, the job stays live, and
        // it is offered once the funds are there. Never a failed job.
        if (e instanceof StepShortError) {
          const tries = shortTriesOf(step.result) + 1
          console.warn(`[jobs] builder shortfall withheld step ${step.seq + 1} of ${fresh.id} (${step.builder}) try ${tries}: ${e.message.slice(0, 200)}`)
          await prisma.jobStep.update({
            where: { id: step.id },
            data: { status: 'pending', artifact: undefined, result: { error: e.message.slice(0, 400), withheld: true, withheldKind: 'funds', shortTries: tries } as object },
          })
          if (fresh.status !== 'running') await prisma.job.update({ where: { id: fresh.id }, data: { status: 'running' } })
          return
        }
        // A spend-policy refusal persists its structured block so the JobCard
        // can offer the exact fix + retry instead of a dead-end message.
        const policyBlock = e instanceof PolicyRefusedError ? e.policyBlock : undefined
        await prisma.jobStep.update({
          where: { id: step.id },
          data: { status: 'failed', result: { error: (e as Error).message, ...(policyBlock ? { policyBlock } : {}) } as object },
        })
        await failJob(fresh.id, `"${step.title}" refused: ${(e as Error).message}`)
      }
      return
    }

    if (step.kind === 'wait') {
      if (step.status === 'pending') {
        const claim = await prisma.jobStep.updateMany({
          where: { id: step.id, status: 'pending' },
          data: { status: 'running', expiresAt: new Date(Date.now() + WAIT_TIMEOUT_MS) },
        })
        if (claim.count !== 1) return
      }
      // Evaluate BEFORE the timeout: funds that actually arrived must never
      // read "timed out" just because the poller was late getting to the
      // job (the 2026-09-02 starved-queue class — a wait can sit unpolled
      // past its whole window with the money already there).
      const settled = await evaluateWait(fresh, step.seq)
      if (settled.done) {
        await prisma.jobStep.update({ where: { id: step.id }, data: { status: 'done', result: settled.result as object } })
        await prisma.job.update({ where: { id: fresh.id }, data: { currentStep: step.seq + 1, status: 'running' } })
        continue
      }
      if (settled.failed) {
        await prisma.jobStep.update({ where: { id: step.id }, data: { status: 'failed', result: settled.result as object } })
        await failJob(fresh.id, `"${step.title}": ${settled.failed}`)
        return
      }
      if (step.expiresAt && step.expiresAt < new Date()) {
        await prisma.jobStep.update({ where: { id: step.id }, data: { status: 'failed', result: { error: 'settlement timeout' } } })
        await failJob(fresh.id, `"${step.title}" timed out — unfilled swaps auto-refund to your wallet.`)
        return
      }
      if (fresh.status !== 'waiting_settlement') {
        await prisma.job.update({ where: { id: fresh.id }, data: { status: 'waiting_settlement' } })
      }
      return
    }

    // auto — server-side under an existing consent.
    const claim = await prisma.jobStep.updateMany({ where: { id: step.id, status: 'pending' }, data: { status: 'running' } })
    if (claim.count !== 1) return
    if (step.builder === 'native-hl-guardian') {
      const armed = await armGuardianPolicy(fresh.wallet, step.params as unknown as GuardianArmAsk, { internal: fresh.isInternal === true })
      if (!armed.ok) {
        await prisma.jobStep.update({ where: { id: step.id }, data: { status: 'failed', result: { error: armed.error } } })
        await failJob(fresh.id, `"${step.title}": ${armed.error}`)
        return
      }
      await prisma.jobStep.update({ where: { id: step.id }, data: { status: 'done', result: { policy: armed.policy, positionNote: armed.positionNote } as object } })
      await prisma.job.update({ where: { id: fresh.id }, data: { currentStep: step.seq + 1, status: 'running' } })
      continue
    }
    await prisma.jobStep.update({ where: { id: step.id }, data: { status: 'failed', result: { error: `unknown auto builder ${step.builder}` } } })
    await failJob(fresh.id, `unknown auto builder ${step.builder}`)
    return
  }
}

/** Build a sign step's artifact with the SAME builders chat uses. Throws on
 *  guard refusal (the message is the honest reason). */
export async function buildSignArtifact(
  wallet: string,
  builder: string,
  params: Record<string, unknown>,
): Promise<{ artifact: Record<string, unknown>; guardReport?: unknown; valueUsd: number | null; buildPath?: BuildPath }> {
  if (builder === 'native-cross-chain') {
    const p = params as unknown as CrossChainSwapParams
    // A step compiled while the lane was open must not build after it closed.
    if (p.confidential && !privateLaneOpen()) throw new Error(PRIVATE_LANE_CLOSED_NOTE)
    // DELIBERATELY fee-free: the funding plan compiles its rescue legs as
    // cross-chain steps (lib/funding-plan.ts), and "insufficient funds" must
    // never cost the user extra to fix. A chat-asked bridge pays the venue
    // fee (app/api/chat/route.ts); a job leg does not. The guard below is
    // told to expect NO fee, so an unrequested one refuses the build.
    // The venue's temporary per-chain minimum. lib/jobs refuses to COMPILE a
    // leg the table knows is under it, so reaching here means either a job
    // compiled before the limit existed or a leg we can't price — either way
    // the card shows our sentence, not the venue's 400. (`floorProblemLine`
    // reads the floor out of the venue's own message.)
    const raw = (await callMcpTool(NEAR_INTENTS_MCP, 'build_swap', {
      originChain: p.originChain,
      originToken: p.originToken,
      destinationChain: p.destinationChain,
      destinationToken: p.destinationToken,
      amount: p.amount,
      from: wallet,
      ...(p.confidential ? { confidentiality: CONFIDENTIAL_LEVEL } : {}),
    }, { timeoutMs: 20_000 }).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      const block = floorBlockFromError(p, msg)
      throw block ? new Error(floorProblemLine(p, block)) : err
    })) as BuiltSwap
    // A job leg never carries a delivery address (lib/jobs refuses one), so
    // the payout is pinned to the wallet running the job.
    const guard = guardCrossChainBuild(raw, { chainId: expectedOriginChainId(p.originChain), confidential: Boolean(p.confidential), deliverTo: wallet, refundTo: wallet })
    if (!guard.ok || !guard.tx) throw new Error(guard.reasons.join(' '))
    const valueUsd = crossChainValueUsd(raw)
    return {
      artifact: { txRequest: guard.tx as unknown as Record<string, unknown>, depositAddress: guard.depositAddress, summary: guard.summary, addressExpires: guard.addressExpires },
      guardReport: { ok: true, warnings: guard.warnings, valueUsd },
      valueUsd,
    }
  }
  if (builder === PACK_STEP_BUILDER) {
    // What is paid, read off THIS server's own pay door at build time (lib/crypto-pay/doors payOptions): the token,
    // its chain and contract, the pack's price. Nothing is built to sign and no payee is named. The card draws the
    // pay button, which asks POST /api/x402/answers for the price like any other buyer. The affordability gate one
    // line after this build holds the step back until the wallet holds the price (lib/affordability).
    const token: PaySymbol = (params as { token?: unknown }).token === 'USDT' ? 'USDT' : 'USDC'
    const rail = payOptions().find((o) => o.token === token)
    const pack = rail ? packStepArtifact(token, rail.network) : null
    if (!rail || !pack || pack.chainId !== chainIdOf(rail.network)) throw new Error(`Paying for answers in ${token} is not switched on on this server. Nothing was charged. Answers can be bought by card on /pricing.`)
    return {
      artifact: { answersPack: pack, summary: `Pay $${pack.priceUsd} in ${pack.token} on ${pack.chainName} for ${pack.answers.toLocaleString('en-US')} answers. One signature, no gas.` },
      // Not a trade: the job's "moved" total is what its swaps moved.
      valueUsd: null,
    }
  }
  if (builder === ORDER_STEP_BUILDER) {
    // What is paid, read off the ORDER'S OWN ROW at build time: USDC, its chain and contract, the order's amount.
    // Nothing is built to sign and no payee is named. The card draws the pay page's own button, which asks
    // POST /api/checkout/orders/<id>/pay for the challenge; the server names where the money goes. The affordability
    // gate one line after this build holds the step back until the wallet holds the amount (lib/affordability).
    const orderId = String((params as { orderId?: unknown }).orderId ?? '')
    const row = ORDER_ID_RE.test(orderId) ? ((await prisma.checkoutOrder.findUnique({ where: { id: orderId } })) as OrderRow | null) : null
    if (!row) throw new Error('There is no such order. Nothing was charged.')
    const status = orderStatusOf(row)
    if (status === 'paid') throw new Error('This order is already paid. Nothing more was charged.')
    if (status === 'expired') throw new Error('This order ran out of time before it was paid. Nothing was charged: the USDC is still in your wallet. Go back to the store and start again.')
    // A payment for it is being confirmed (this wallet's own, pressed on the pay page, or another's): wait, do not fail.
    if (status === 'processing') throw new StepShortError('A payment for this order is being confirmed. Nothing more is asked of you yet.')
    if (status !== 'open') throw new Error('This order cannot be paid just now. Nothing was charged.')
    // The step exists only as the end of a plan THIS wallet started on the order's pay page (review 2026-12-18): a
    // sentence that merely names somebody's order, from a link or typed, builds no pay button here.
    if (!row.fundingAt || (row.fundingPayer ?? '').toLowerCase() !== wallet.toLowerCase()) throw new Error('This order was not started from its pay page by this wallet. Nothing was charged. Open the order\'s pay page to pay it.')
    const pay = orderStepArtifact(row)
    if (!pay) throw new Error('This order cannot be paid on this server. Nothing was charged.')
    return {
      artifact: { checkoutOrder: pay, summary: `Pay ${pay.amountUsd.toFixed(2)} USDC on ${pay.chainName} for order ${pay.orderId}. One signature, no gas.` },
      // Not a trade: the job's "moved" total is what its swaps moved.
      valueUsd: null,
    }
  }
  if (builder === STOCK_EXIT_BUILDER) {
    const p = params as { amount?: unknown; symbol?: unknown }
    const built = await buildStockExit({ amount: String(p.amount ?? ''), symbol: String(p.symbol ?? ''), from: wallet })
    return {
      artifact: { txChain: { summary: built.summary, steps: built.steps }, summary: built.summary, arrival: built.arrival as unknown as Record<string, unknown> },
      valueUsd: built.valueUsd,
    }
  }
  if (builder === 'native-hl-exec') {
    const turn = await buildHlExecTurn(params as unknown as HlIntent, wallet, () => {})
    // The layer names its own path per branch: a perp ORDER carries the
    // builder fee, the bridge DEPOSIT carries none — they must not share one
    // fee-bearing path (lib/build-path).
    // THE BATCH RULE (lib/hl-batch, agent-desk C2): the order request also carries
    // `batch` = [leverage?, order] so an agent signs everything inside the venue in
    // one pass; the browser JobCard keeps reading hl.pre + hl.action. A composed
    // batch that fails its own guard is a builder bug — refuse the offer.
    if (turn.orderRequest) return { artifact: { orderRequest: withHlBatch(turn.orderRequest) }, guardReport: turn.guardrails, valueUsd: turn.guardrails?.valueUsd ?? null, buildPath: asBuildPath(turn.buildPath) }
    if (turn.txRequest) {
      // The deposit's credit is a settlement boundary: record the collateral the account shows
      // NOW so the `hl-credit` wait settles on the DELTA (lib/hl-batch hlCreditSettled) — a level
      // alone passed for any account that already held collateral (DRIVE F5). Unreadable → no
      // baseline → the wait keeps the legacy level rule.
      const depositUsd = Number((params as { amountUsdc?: unknown }).amountUsdc)
      const baseline = Number.isFinite(depositUsd) && depositUsd > 0 ? await readHlCollateralUsd(wallet).catch(() => NaN) : NaN
      const arrival: HlCreditArrival | undefined = Number.isFinite(baseline) ? hlCreditArrival(baseline, depositUsd) : undefined
      return { artifact: { txRequest: turn.txRequest, ...(arrival ? { arrival } : {}) }, guardReport: turn.guardrails, valueUsd: turn.guardrails?.valueUsd ?? null, buildPath: asBuildPath(turn.buildPath) }
    }
    // The layer's own words. "No free collateral" and "holds only N USDC on
    // Arbitrum" are shortfalls (withheld); anything else is a refusal.
    // Only when EVERY blocking check is a shortfall: a deposit under the
    // bridge minimum that is also unfunded stays a refusal.
    const hlWords = turn.reply.replace(/^[^\w]+/, '')
    const hlBlocks = ((turn.guardrails as { checks?: { ok: boolean; level: string; note: string }[] } | undefined)?.checks ?? []).filter((c) => !c.ok && c.level === 'block')
    if (hlBlocks.length > 0 && !hlBlocks.every((c) => shortfallOfRefusal(c.note))) throw new Error(hlWords)
    throwBuilderWords(hlWords)
  }
  if (builder === 'native-lido') {
    const p = params as unknown as LidoStakeParams
    // 'max' resolves from the LIVE mainnet balance at build time — the
    // compound-job form ("…then stake the ETH on lido") where the amount
    // only exists after the bridge settles.
    let amountEth = p.amount
    if (amountEth === undefined && p.amountUsd !== undefined) {
      // A dollar-sized step ("stake $3 of ETH on lido") prices to ETH here,
      // never from the balance (the 2026-11-03 incident class). Under the
      // economical floor the step refuses by name — it never rounds up.
      const probe = await usdPerToken(1, 'ETH').catch(() => null)
      const priced = probe ? usdToTokenAmount(p.amountUsd, probe.usd, 6) : null
      if (!priced) throw new Error(`Couldn't price ETH to size a $${p.amountUsd} stake — give the amount in ETH.`)
      if (Number(priced) < LIDO_MIN_STAKE_ETH) {
        throw new Error(`$${p.amountUsd} is ~${priced} ETH, under Lido's economical minimum here of ${LIDO_MIN_STAKE_ETH} ETH (~$${(LIDO_MIN_STAKE_ETH * probe!.usd).toFixed(2)}) — not staking more than asked.`)
      }
      amountEth = priced
    }
    if (amountEth === undefined) throw new Error('The stake step carries no amount.')
    if (amountEth === 'max') {
      const client = publicClientFor(1)
      if (!client) throw new Error('No Ethereum mainnet RPC configured — cannot resolve the stake amount.')
      const balance = await client.getBalance({ address: wallet as `0x${string}` })
      const resolved = suggestedStakeEth(formatEther(balance))
      if (!resolved) throw new StepShortError(`Wallet holds only ${formatEther(balance)} ETH on mainnet — nothing left to stake after the gas buffer.`)
      amountEth = resolved
    }
    const raw = (await callMcpTool(LIDO_MCP, 'build_stake', { user: wallet, amount: amountEth, receive: p.receive }, { timeoutMs: 20_000 })) as LidoBuiltStake
    const guard = guardLidoStakeBuild(raw, { amountEth, receive: p.receive })
    if (!guard.ok || !guard.tx) throw new Error(guard.reasons.join(' '))
    // Price the stake off the same read the splash uses (fail-soft null).
    const valueUsd = await callMcpTool(LIDO_MCP, 'position', { user: wallet }, { timeoutMs: 12_000 })
      .then((pos) => {
        const eth = (pos as LidoPositionPayload).eth
        const price = Number(eth?.usd) / Number(eth?.balance)
        return Number.isFinite(price) && price > 0 ? Number((Number(amountEth) * price).toFixed(2)) : null
      })
      .catch(() => null)
    return {
      artifact: { txRequest: guard.tx as unknown as Record<string, unknown>, summary: guard.summary },
      guardReport: { ok: true, warnings: guard.warnings, valueUsd },
      valueUsd,
    }
  }
  if (builder === 'native-swap') {
    // Same-chain swap through the SHARED venue cascade (lib/swap-exec.ts —
    // the exact builders + guardrails chat and the swap panel use). Built
    // fresh at offer time: after a funding leg settles, the balance the
    // venue simulation checks is the real, funded one.
    const p = params as { sellToken: string; buyToken: string; amountHuman: string; chainId: number; feeBps?: number; linkSlug?: string }
    // Only the canonical link tier rides through (stamped server-side at
    // compile when the turn carried a live link slug — lib/jobs
    // stampSwapFeeTier); anything else falls OPEN to the base rate, the same
    // posture as the slug validation in chat POST.
    const feeBps = Number(p.feeBps) === LINK_SWAP_FEE_BPS ? LINK_SWAP_FEE_BPS : undefined
    const built = await buildGuardedSwap({ sellToken: p.sellToken, buyToken: p.buyToken, amountHuman: p.amountHuman, from: wallet, chainId: Number(p.chainId), feeBps, linkSlug: typeof p.linkSlug === 'string' ? p.linkSlug : undefined })
    if (!built.ok) throwRefusal(built.reasons, built.guardrails)
    return {
      artifact: { txChain: built.txChain, summary: built.summary },
      guardReport: built.guardrails,
      valueUsd: built.guardrails.valueUsd ?? null,
      // The venue the cascade actually settled on (v3 | v4 | LiFi) — only the
      // build knows, and the signed beacon has to report it: this is the step
      // that carries the 20/50 bps fee (lib/job-step-telemetry).
      buildPath: asBuildPath(built.buildPath),
    }
  }
  if (builder === 'native-weth-wrap') {
    // The ETH → WETH wrap ahead of an Aave supply of ETH (lib/aave-exec):
    // registry-addressed, deposit() only, the exact planned value, the gas
    // reserve kept back. Completes on its receipt, so the supply step after
    // it builds against the wrapped balance.
    const p = params as { wrapWei?: string; amount?: string; amountIsUsd?: boolean; bestRate?: boolean }
    const built = await buildWethWrapArtifact(wallet, p)
    return { artifact: built.artifact, guardReport: built.guardReport, valueUsd: null }
  }
  if (builder === 'native-aave-supply' || builder === 'native-aave-repay') {
    // Aave steps ride the same fail-closed recipe chat uses (lib/aave-exec):
    // reserves resolved from the agent's own list, build_* with resolved
    // addresses, every step re-verified. Built fresh at offer time — after a
    // funding leg settles, the wallet really holds what the build checks.
    const p = params as { token: string; amount: string | null; max?: boolean; amountIsUsd?: boolean; bestRate?: boolean }
    const built =
      builder === 'native-aave-supply'
        ? await buildAaveSupplyArtifact(wallet, {
            token: p.token,
            amount: p.amount ?? '',
            ...(p.amountIsUsd ? { amountIsUsd: true } : {}),
            ...(p.bestRate ? { bestRate: true } : {}),
          })
        : await buildAaveRepayArtifact(wallet, p)
    return {
      artifact: { txChain: built.txChain, summary: built.summary },
      guardReport: built.guardReport,
      valueUsd: built.valueUsd,
    }
  }
  if (builder === 'native-morpho-lend' || builder === 'native-morpho-repay') {
    // Morpho steps ride the same fail-closed recipe chat uses
    // (lib/morpho-exec): market from the agent's own tools, the FULL
    // MarketParams tuple resolved on-chain by us, every step re-verified by
    // the tuple-bound guard. Built fresh at offer time.
    const p = params as { token: string; amount: string | null; max?: boolean; chainId?: number; amountIsUsd?: boolean }
    const chainId: MorphoChainId = Number(p.chainId) === 1 ? 1 : 8453
    const built =
      builder === 'native-morpho-lend'
        ? await buildMorphoLendArtifact(wallet, { token: p.token, amount: p.amount ?? '', chainId, amountIsUsd: p.amountIsUsd === true })
        : await buildMorphoRepayArtifact(wallet, { token: p.token, amount: p.amount, max: p.max, chainId })
    return {
      artifact: { txChain: built.txChain, summary: built.summary },
      guardReport: built.guardReport,
      valueUsd: built.valueUsd,
    }
  }
  if (builder === 'native-lifi-fund') {
    // One funding leg of the Robinhood plan: Base USDC → gas ETH or USDG on
    // Robinhood Chain, built fresh (quote + guardrails + destination
    // baseline) at offer time. The builder id is historical: a USDG leg now
    // tries NEAR Intents first and falls back to LiFi (lib/near-fund-leg);
    // the recipe carries the venue so a re-quote stays on it. The artifact carries a txChain so the JobCard
    // embeds the same self-advancing SendTxChain chat uses, refresh recipe
    // included (LiFi quotes go stale in ~90s — the deadline watch re-quotes).
    const p = params as { leg: FundingLeg; usd: number; origin?: number; token?: string; dest?: number }
    const origin = Number(p.origin ?? 8453)
    // Destination: pre-Arc recipes omit it (Robinhood Chain).
    const dest = p.dest !== undefined ? Number(p.dest) : undefined
    const built = await buildLifiBridgeLeg({ leg: p.leg, usd: Number(p.usd), from: wallet, origin, token: p.token, dest })
    if (built.blocked) {
      const failed = built.guardrails.checks.filter((c) => !c.ok && c.level === 'block')
      const reasons = failed.map((c) => c.note).join(' ')
      // The leg's own balance check, and nothing else, said no: the wallet is
      // short on the origin. That is a withheld step, not a refused job.
      if (failed.length > 0 && failed.every((c) => c.id === 'balance') && !policyBlockOf(built.guardrails)) throw new StepShortError(reasons)
      throwRefusal(reasons || 'a safety check refused the funding leg', built.guardrails)
    }
    return {
      artifact: {
        txChain: {
          summary: built.summary,
          steps: built.steps,
          refresh: { kind: 'lifi-bridge', stepIndex: built.bridgeStepIndex, params: { leg: p.leg, usd: String(p.usd), origin: String(origin), ...(p.token ? { token: p.token } : {}), ...(dest !== undefined ? { dest: String(dest) } : {}), venue: built.venue } },
        },
        summary: built.summary,
        arrival: built.arrival as unknown as Record<string, unknown>,
      },
      guardReport: built.guardrails,
      valueUsd: built.valueUsd,
    }
  }
  if (builder === 'native-lifi-swap') {
    // The buy that the funding legs exist for. The USDG amount resolves from
    // the LIVE Robinhood Chain balance at offer time — bridge fees mean the
    // arrived amount is slightly under the asked dollars, and a job step
    // must never offer a swap the wallet can't fund. The builder id is
    // historical (existing job rows carry it): the build itself runs the
    // SHARED venue cascade (v3 → v4 → LiFi), not LiFi directly — the stocks
    // trade on seeded v3 pools now, and a pinned LiFi fill reverted live
    // under its own quote (InsufficientAmountOut) where v3 filled fine.
    const p = params as { buyUsd: number; buyToken: string; chainId?: number; feeBps?: number; linkSlug?: string }
    const chainId = Number(p.chainId ?? ROBINHOOD_CHAIN_ID)
    const client = publicClientFor(chainId)
    const stable = primaryStable(chainId)
    if (!client || !stable) throw new Error(`No RPC client / stable token configured for chain ${chainId}.`)
    const balance = await client.readContract({ address: stable.address, abi: erc20Abi, functionName: 'balanceOf', args: [wallet as `0x${string}`] })
    const balanceUsd = Number(balance) / 10 ** stable.decimals
    const buyUsd = Number(p.buyUsd)
    if (balanceUsd < buyUsd * 0.5) {
      throw new StepShortError(`The wallet holds only ${balanceUsd.toFixed(2)} ${stable.symbol} on the chain — not enough to buy $${buyUsd} of ${p.buyToken}.`)
    }
    const amountHuman = Math.min(buyUsd, Math.floor(balanceUsd * 100) / 100).toFixed(2)
    await ensureTokenList(chainId) // AAPL/TSLA/… resolve from the official list
    const feeBps = Number(p.feeBps) === LINK_SWAP_FEE_BPS ? LINK_SWAP_FEE_BPS : undefined
    const built = await buildGuardedSwap({ sellToken: stable.symbol, buyToken: p.buyToken, amountHuman, from: wallet, chainId, feeBps, linkSlug: typeof p.linkSlug === 'string' ? p.linkSlug : undefined })
    if (!built.ok) throwRefusal(built.reasons, built.guardrails)
    return {
      artifact: { txChain: built.txChain, summary: built.summary },
      guardReport: built.guardrails,
      valueUsd: built.guardrails.valueUsd ?? Number(amountHuman),
      // The builder id is historical; the VENUE is whatever the cascade
      // answered with (stocks trade on seeded v3 pools now), so the fee-
      // bearing path the beacon reports comes from the build, not the id.
      buildPath: asBuildPath(built.buildPath),
    }
  }
  if (builder === 'native-transfer') {
    // Fungible send through the native transfer layer (lib/transfer-exec):
    // pinned calldata, live-balance check, priced valueUsd, full outflow
    // policy gate. Built fresh at offer time — after a bridge leg settles,
    // the balance the check reads is the real, funded one.
    const built = await buildTransferArtifact(params as unknown as TransferSegment, wallet)
    if ('problem' in built) throw new Error(built.problem)
    if (built.blocked) {
      throwRefusal(built.refusal ?? 'a safety check refused the transfer', built.guardrails)
    }
    return {
      artifact: { txRequest: built.tx as unknown as Record<string, unknown>, summary: built.summary },
      guardReport: built.guardrails,
      valueUsd: built.guardrails.valueUsd ?? null,
    }
  }
  if (builder === 'native-nft-transfer' || builder === 'native-nft-list' || builder === 'native-nft-buy') {
    // NFT steps ride the SAME native NFT layer chat uses (lib/nft-layer):
    // ownership re-anchored on-chain at offer time, transfer calldata
    // re-decoded by the independent guard, listings assembled from the
    // collection's LIVE fee schedule and re-verified at the submit relay,
    // buys resolved against LIVE listings with locally re-encoded fulfillment.
    const ask = params as unknown as NftAsk
    if (builder === 'native-nft-buy') {
      if (ask.kind !== 'buy') throw new Error('step params are not an NFT buy ask')
      const built = await buildNftBuy(ask, wallet)
      if ('problem' in built) throw new Error(built.problem)
      if (built.blocked) throwRefusal(built.refusal ?? 'a safety check refused the buy', built.guardrails)
      // artifact.nft is what the nft-owned wait predicate polls against.
      return {
        artifact: { txRequest: built.tx as unknown as Record<string, unknown>, summary: built.summary, nft: built.nft as unknown as Record<string, unknown> },
        guardReport: built.guardrails,
        valueUsd: built.guardrails.valueUsd ?? null,
      }
    }
    if (builder === 'native-nft-transfer') {
      if (ask.kind !== 'transfer') throw new Error('step params are not an NFT transfer ask')
      const built = await buildNftTransfer(ask, wallet)
      if ('problem' in built) throw new Error(built.problem)
      if (built.blocked) throwRefusal(built.refusal ?? 'a safety check refused the NFT transfer', built.guardrails)
      return {
        artifact: { txRequest: built.tx as unknown as Record<string, unknown>, summary: built.summary },
        guardReport: built.guardrails,
        valueUsd: built.guardrails.valueUsd ?? null,
      }
    }
    if (ask.kind !== 'sell') throw new Error('step params are not an NFT listing ask')
    const built = await buildNftListing(ask, wallet)
    if ('problem' in built) throw new Error(built.problem)
    if (built.blocked) throwRefusal(built.refusal ?? 'a safety check refused the listing', built.guardrails)
    return {
      artifact: { orderRequest: built.order as unknown as Record<string, unknown>, summary: built.summary },
      guardReport: built.guardrails,
      valueUsd: built.guardrails.valueUsd ?? null,
    }
  }
  throw new Error(`unknown sign builder ${builder}`)
}

/** Evaluate a wait step's predicate. */
async function evaluateWait(
  job: JobWithSteps,
  seq: number,
): Promise<{ done?: boolean; failed?: string; result?: unknown }> {
  const step = job.steps.find((s) => s.seq === seq)!
  const pred = (step.waitPredicate ?? {}) as { kind?: string; fromStep?: number; fromSteps?: number[]; minUsd?: number }

  if (pred.kind === 'chain-arrival') {
    // Every funding leg recorded a destination baseline + expected delta at
    // build time (artifact.arrival) — settled when ALL of them are visible.
    const arrivals = (pred.fromSteps ?? [])
      .map((s) => (job.steps.find((x) => x.seq === s)?.artifact as { arrival?: ChainArrival } | null)?.arrival)
      .filter((a): a is ChainArrival => !!a?.baselineAtoms)
    if (arrivals.length === 0) return { failed: 'no arrival expectations on the prior funding steps' }
    try {
      const check = await checkChainArrival(job.wallet, arrivals)
      if (check.done) return { done: true, result: { status: check.note } }
      return {}
    } catch {
      return {} // RPC trouble is "not yet", never arrival — the timeout still bounds the wait
    }
  }

  if (pred.kind === 'oneclick') {
    const from = job.steps.find((s) => s.seq === pred.fromStep)
    const depositAddress = (from?.artifact as { depositAddress?: string } | null)?.depositAddress
    if (!depositAddress) return { failed: 'no deposit address on the prior step' }
    const status = await callMcpTool(NEAR_INTENTS_MCP, 'check_status', { depositAddress }, { timeoutMs: 15_000 }).catch((e) => `error: ${(e as Error).message}`)
    const text = typeof status === 'string' ? status : JSON.stringify(status)
    if (/SUCCESS/.test(text)) return { done: true, result: { status: 'SUCCESS' } }
    if (/REFUNDED|FAILED/.test(text)) return { failed: 'the swap was refunded/failed — funds return to your wallet', result: { status: text.slice(0, 200) } }
    return {}
  }

  if (pred.kind === 'nft-owned') {
    // The prior buy step recorded exactly which NFT the fill targets
    // (artifact.nft) — settled once the chain shows the job's wallet owning
    // it. Probes ERC-721 ownerOf first, ERC-1155 balanceOf as the fallback.
    const from = job.steps.find((s) => s.seq === pred.fromStep)
    const nft = (from?.artifact as { nft?: { chainId: number; contract: string; tokenId: string } } | null)?.nft
    if (!nft?.contract || !nft.tokenId) return { failed: 'no NFT target on the prior buy step' }
    const client = publicClientFor(nft.chainId)
    if (!client) return { failed: `no RPC client configured for chain ${nft.chainId}` }
    try {
      const owner = (await client.readContract({ address: nft.contract as `0x${string}`, abi: NFT_ERC721_ABI, functionName: 'ownerOf', args: [BigInt(nft.tokenId)] })) as string
      if (owner.toLowerCase() === job.wallet) return { done: true, result: { owner } }
      return {}
    } catch {
      /* not a 721 (or RPC trouble) — try 1155 before calling it "not yet" */
    }
    try {
      const bal = (await client.readContract({ address: nft.contract as `0x${string}`, abi: NFT_ERC1155_ABI, functionName: 'balanceOf', args: [job.wallet as `0x${string}`, BigInt(nft.tokenId)] })) as bigint
      if (bal >= BigInt(1)) return { done: true, result: { balance: bal.toString() } }
    } catch {
      /* RPC trouble is "not yet", never arrival — the timeout bounds the wait */
    }
    return {}
  }

  if (pred.kind === 'hl-credit') {
    // Unified accounts sweep a landed deposit into spot USDC, so the perp
    // `withdrawable` alone would never see it (hlCollateralUsd). Settles on the
    // DELTA from the baseline the deposit step recorded at build (artifact.arrival,
    // lib/hl-batch); a job compiled before baselines existed keeps the level rule.
    const depositStep = [...job.steps].reverse().find((s) => s.seq < seq && s.builder === 'native-hl-exec' && (s.artifact as { arrival?: HlCreditArrival } | null)?.arrival?.kind === 'hl-credit')
    const arrival = (depositStep?.artifact as { arrival?: HlCreditArrival } | null)?.arrival ?? null
    let collateral: number
    try {
      collateral = await readHlCollateralUsd(job.wallet)
    } catch {
      return {} // a venue read that failed is "not yet", never arrival — the timeout still bounds the wait
    }
    if (hlCreditSettled(collateral, arrival, pred.minUsd ?? 1)) {
      return { done: true, result: { withdrawableUsd: collateral, ...(arrival ? { baselineUsd: arrival.baselineUsd, creditedUsd: Number((collateral - arrival.baselineUsd).toFixed(2)) } : {}) } }
    }
    return {}
  }

  return { failed: `unknown wait predicate ${pred.kind}` }
}

/**
 * Finish the answer pack's step from the payment's own row. True when THIS call finished it.
 *
 * The step is done when this job's wallet has a settled pack payment made since the job was created that no other
 * job step has already counted. That is read from crypto_payments, which only POST /api/x402/answers writes after a
 * facilitator settled the money. Nothing a browser posts finishes this step, and a pack bought on /pricing while
 * the swap was landing finishes it too: the job set out to buy a pack and the pack is bought.
 */
/**
 * A Checkout order's step is finished by the ORDER'S OWN ROW: paid, by this job's wallet. Read on every pass, like
 * the pack's. A funding leg never marks an order paid, and neither does the card saying so.
 */
async function settleOrderStep(job: JobWithSteps, step: JobWithSteps['steps'][number]): Promise<boolean> {
  if (step.builder !== ORDER_STEP_BUILDER || step.kind !== 'sign' || (step.status !== 'pending' && step.status !== 'offered')) return false
  const orderId = String((step.params as { orderId?: unknown } | null)?.orderId ?? '')
  if (!ORDER_ID_RE.test(orderId)) return false
  const row = (await prisma.checkoutOrder.findUnique({ where: { id: orderId } }).catch(() => null)) as OrderRow | null
  if (!row || row.status !== 'paid' || (row.payer ?? '').toLowerCase() !== job.wallet.toLowerCase()) return false
  const txHash = typeof row.txHash === 'string' && /^0x[0-9a-f]{64}$/.test(row.txHash) ? row.txHash : null
  const result = { detail: 'Paid. The store has been told.', orderId, ...(txHash ? { txHash, chainId: chainIdOf(row.network as Parameters<typeof chainIdOf>[0]) } : {}) }
  const claim = await prisma.jobStep.updateMany({ where: { id: step.id, status: step.status }, data: { status: 'done', result: result as object } })
  return claim.count === 1
}

async function settlePackStep(job: JobWithSteps, step: JobWithSteps['steps'][number]): Promise<boolean> {
  if (step.builder !== PACK_STEP_BUILDER || step.kind !== 'sign' || (step.status !== 'pending' && step.status !== 'offered')) return false
  const paid = await packPaymentsSince(job.wallet, job.createdAt).catch(() => [])
  for (const p of paid) {
    const counted = await prisma.jobStep.findFirst({ where: { builder: PACK_STEP_BUILDER, status: 'done', result: { path: ['paymentId'], equals: p.id } }, select: { id: true } })
    if (counted) continue
    const txHash = typeof p.txHash === 'string' && /^0x[0-9a-f]{64}$/.test(p.txHash) ? p.txHash : null
    const result = { detail: `Paid. ${p.answers.toLocaleString('en-US')} answers were added to this wallet.`, paymentId: p.id, ...(txHash ? { txHash, chainId: chainIdOf(p.network) } : {}) }
    const claim = await prisma.jobStep.updateMany({ where: { id: step.id, status: step.status }, data: { status: 'done', result: result as object } })
    return claim.count === 1
  }
  return false
}

/** The signed-step callback from the JobCard: record evidence and advance
 *  inline so the next step offers without waiting a full cron tick. */
export async function completeSignStep(
  jobId: string,
  wallet: string,
  seq: number,
  result: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  const job = await getJobWithSteps(jobId)
  if (!job || job.wallet !== wallet.toLowerCase()) return { ok: false, error: 'job not found' }
  const step = job.steps.find((s) => s.seq === seq)
  if (!step || step.kind !== 'sign') return { ok: false, error: 'not a sign step' }
  // The answer pack: the card's post is a nudge to look, never evidence. The step finishes only if the payment's
  // row is there (settlePackStep), and no money row is booked for it: a pack is not a trade.
  if (step.builder === PACK_STEP_BUILDER || step.builder === ORDER_STEP_BUILDER) {
    if (step.status !== 'done') {
      // The order's step is finished only in its turn: a nudge never moves a job past conversions not yet signed.
      if (step.builder === ORDER_STEP_BUILDER && job.currentStep !== seq) return { ok: false, error: 'this step is not the current one' }
      const settled = step.builder === ORDER_STEP_BUILDER ? await settleOrderStep(job, step) : await settlePackStep(job, step)
      if (!settled) return { ok: false, error: step.builder === ORDER_STEP_BUILDER ? 'this order is not paid yet' : 'no settled payment for this pack yet' }
      await prisma.job.update({ where: { id: jobId }, data: { currentStep: seq + 1, status: 'running' } })
    }
    const again = await getJobWithSteps(jobId)
    if (again) await advanceJob(again).catch(() => {})
    return { ok: true }
  }
  // The fence (QA A2/F6, lib/job-step-money): only the keys the wire names, a well-formed hash,
  // a bounded body — refused rather than reshaped, and the step stays offered. One fence for both
  // doors (the REST route and the desk's broker_done post through here).
  const fenced = fenceLegResult(result)
  if (!fenced.ok) return { ok: false, error: `result refused: ${fenced.reason}` }
  result = fenced.result
  // THE BATCH RULE (lib/hl-batch, agent-desk C2): a completion whose `result.batch`
  // stops at a failed member does NOT finish the step — it goes back to pending
  // with the partial result kept, and the next build re-offers from the failed
  // member (a leverage the venue already applied is skipped by the builder). The
  // members that answered ok are the venue's word, kept on the row for the log.
  const verdict = batchCompletionVerdict(result)
  if (verdict.kind === 'reoffer') {
    const rearm = await prisma.jobStep.updateMany({
      where: { id: step.id, status: 'offered' },
      data: {
        status: 'pending',
        artifact: undefined,
        result: { error: `batch stopped at member ${verdict.failedIndex + 1}: ${verdict.error}`, batchPartial: (result as { batch?: unknown }).batch ?? [], reoffer: true } as object,
      },
    })
    if (rearm.count !== 1) return { ok: false, error: 'step is not awaiting a signature' }
    await prisma.job.update({ where: { id: jobId }, data: { status: 'running' } })
    const again = await getJobWithSteps(jobId)
    if (again) await advanceJob(again).catch(() => {})
    return { ok: true }
  }
  const claim = await prisma.jobStep.updateMany({ where: { id: step.id, status: 'offered' }, data: { status: 'done', result: result as object } })
  if (claim.count !== 1) return { ok: false, error: 'step is not awaiting a signature' }
  // ONE server-side money writer (lib/job-step-money, agent-desk round-2 decision 1): every sign
  // step's money row is booked HERE — browser or agent — receipt-verified, internal from the job
  // row; the browser beacon for the same step is deduped at the telemetry route. Fail-soft.
  await recordJobStepMoney({
    jobId,
    seq,
    wallet: job.wallet,
    builder: step.builder,
    artifact: step.artifact,
    valueUsd: step.valueUsd ?? null,
    result,
    internal: job.isInternal === true,
    source: job.source,
  })
  await prisma.job.update({ where: { id: jobId }, data: { currentStep: seq + 1, status: 'running' } })
  const fresh = await getJobWithSteps(jobId)
  if (fresh) await advanceJob(fresh).catch(() => {})
  return { ok: true }
}

/** Re-arm a failed job for a fresh build of its failed step — the fix (a
 *  policy change, a topped-up balance) happened OUTSIDE the job, so the step
 *  goes back to pending and rebuilds through the same guarded path. Completed
 *  steps keep their receipts; nothing is signed here. */
export async function retryFailedJob(jobId: string, wallet: string): Promise<{ ok: boolean; error?: string }> {
  const job = await getJobWithSteps(jobId)
  if (!job || job.wallet !== wallet.toLowerCase()) return { ok: false, error: 'job not found' }
  if (job.status !== 'failed') return { ok: false, error: 'only a failed job can be retried' }
  const failed = job.steps.find((s) => s.status === 'failed')
  if (!failed) return { ok: false, error: 'no failed step to retry' }
  // Atomic re-arm: overlapping retries converge on one pending step.
  const claim = await prisma.jobStep.updateMany({ where: { id: failed.id, status: 'failed' }, data: { status: 'pending' } })
  if (claim.count !== 1) return { ok: false, error: 'already retried' }
  await prisma.job.update({ where: { id: jobId }, data: { status: 'running', failReason: null, currentStep: failed.seq } })
  const fresh = await getJobWithSteps(jobId)
  if (fresh) await advanceJob(fresh).catch(() => {})
  return { ok: true }
}

/** Rebuild the sign step a live job is OFFERING — its artifact went stale
 *  before the user signed (a Hyperliquid nonce lives 2 minutes; the offer
 *  stands for 30). Exactly the TTL-expiry path, asked for early: the step
 *  goes back to pending and rebuilds through the same guarded builder.
 *  Nothing is signed here; a step that isn't offered is left alone. */
export async function refreshOfferedStep(jobId: string, wallet: string): Promise<{ ok: boolean; error?: string }> {
  const job = await getJobWithSteps(jobId)
  if (!job || job.wallet !== wallet.toLowerCase()) return { ok: false, error: 'job not found' }
  if (job.status !== 'waiting_signature') return { ok: false, error: 'this job is not waiting on a signature' }
  const offered = job.steps.find((s) => s.seq === job.currentStep && s.kind === 'sign' && s.status === 'offered')
  if (!offered) return { ok: false, error: 'no offered step to refresh' }
  const claim = await prisma.jobStep.updateMany({ where: { id: offered.id, status: 'offered' }, data: { status: 'pending' } })
  if (claim.count !== 1) return { ok: false, error: 'already refreshing' }
  await prisma.job.update({ where: { id: jobId }, data: { status: 'running' } })
  const fresh = await getJobWithSteps(jobId)
  if (fresh) await advanceJob(fresh).catch(() => {})
  return { ok: true }
}

export async function cancelJob(jobId: string, wallet: string): Promise<boolean> {
  const res = await prisma.job.updateMany({
    where: { id: jobId, wallet: wallet.toLowerCase(), status: { in: ['running', 'waiting_signature', 'waiting_settlement', 'paused'] } },
    data: { status: 'canceled' },
  })
  return res.count === 1
}
