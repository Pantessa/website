'use client'

// JobCard — one compound intent, every guarded step of it, live. The
// generalization of SendTxChain across venues: sign steps embed the EXISTING
// sign buttons (SendTxButton for EVM transfers, SignHlActionButton for HL
// L1 actions), wait steps breathe while the runner polls settlement, auto
// steps show the server acting under an existing consent. Nothing here is
// aspirational: a step renders only what the runner actually built and
// guard-checked.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Bot, CheckCircle2, ChevronDown, ChevronUp, Circle, Loader2, PenLine, ShieldCheck, XCircle } from 'lucide-react'
import SendTxButton from '@/components/SendTxButton'
import SendTxChain from '@/components/SendTxChain'
import SignHlActionButton from '@/components/SignHlActionButton'
import SignNftListingButton from '@/components/SignNftListingButton'
import SpendPolicyFix, { type PolicyBlockInfo } from '@/components/SpendPolicyFix'
import ShareReceiptButton from '@/components/ShareReceiptButton'
import PostProofDoor from '@/components/community/PostProofDoor'
import { jobProofDoorHref } from '@/components/community/feed-rules'
import { orderRequestOf, txChainOf, txRequestOf } from '@/lib/transaction-layer'
import { PACK_STEP_BUILDER, answersPackOf } from '@/lib/crypto-pay/pack-step'
import PackStepPay, { PackStepBack } from '@/components/pay/PackStepPay'
import { ORDER_STEP_BUILDER, checkoutOrderOf } from '@/lib/checkout/order-step'
import OrderStepPay from '@/components/checkout/OrderStepPay'
import { feeBpsOfArtifact } from '@/lib/fees'
import { chainById } from '@/lib/chains'
import { jobStepBuildPath, jobStepChainId, type JobStepSignal } from '@/lib/job-step-telemetry'
import { LIVE_JOB_STATUSES } from '@/lib/step-status'
import { JOB_EXPIRED_LINE, jobDisplayWord, jobExpired, stepFixFor } from '@/lib/job-status'
import { useYeetfulStore } from '@/lib/store'

interface StepRow {
  seq: number
  kind: 'sign' | 'wait' | 'auto'
  status: string
  builder: string
  title: string
  params?: unknown
  artifact?: Record<string, unknown> | null
  result?: Record<string, unknown> | null
  valueUsd?: number | null
}

interface JobRow {
  id: string
  title: string
  status: string
  currentStep: number
  valueUsd?: number | null
  failReason?: string | null
  steps: StepRow[]
}

const ACTIVE = new Set<string>(LIVE_JOB_STATUSES)

function StepIcon({ step, isCurrent }: { step: StepRow; isCurrent: boolean }) {
  if (step.status === 'done') return <CheckCircle2 className="w-4 h-4 text-[color:var(--done)] flex-shrink-0" aria-hidden />
  if (step.status === 'failed') return <XCircle className="w-4 h-4 text-[color:var(--fail)] flex-shrink-0" aria-hidden />
  if (step.status === 'offered') return <PenLine className="w-4 h-4 text-[color:var(--fg)] flex-shrink-0" aria-hidden />
  if (step.status === 'running' || (isCurrent && step.kind === 'wait'))
    return <Loader2 className="w-4 h-4 animate-spin text-[color:var(--muted)] flex-shrink-0" aria-hidden />
  if (step.kind === 'auto') return <Bot className="w-4 h-4 text-[color:var(--muted-2)] flex-shrink-0" aria-hidden />
  return <Circle className="w-3.5 h-3.5 text-[color:var(--line-2)] flex-shrink-0" aria-hidden />
}

export default function JobCard({
  jobId,
  token,
  onStepSigned,
  onSettled,
  onFix,
}: {
  jobId: string
  /** Capability token from the turn that compiled the job — the embed path's
   *  auth (no SIWE session in an iframe visitor). Appended as ?t=. */
  token?: string
  /** Telemetry hook — fired once per signed step with everything the `signed`
   *  beacon needs (lib/job-step-telemetry): what it BUILT (never the raw
   *  builder id), the chain it signed on, and the (jobId, seq) identity the
   *  double-report fence keys on. Every mount point must report: the rail's
   *  overlay used to drop this signal, so steps signed there recorded no
   *  money moved at all. */
  onStepSigned?: (info: JobStepSignal) => void
  /** Fired ONCE when the poll first observes a terminal status — the
   *  settlement signal /i's arc and embed hosts read. Also fires on mount
   *  for an already-finished job (a reopened thread), which is truthful. */
  onSettled?: (info: { jobId: string; status: 'done' | 'failed' | 'canceled'; valueUsd?: number | null }) => void
  /** Where a fix chip's ask goes (lib/job-status stepFixFor). Default: the
   *  composer, PREFILLED and never sent (the rail's prefill contract). The
   *  overlay passes its own, which also closes it and opens the chat. */
  onFix?: (resume: string) => void
}) {
  const setComposerPrefill = useYeetfulStore((s) => s.setComposerPrefill)
  const [job, setJob] = useState<JobRow | null>(null)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(true)
  // Polls that never answered while the card still has no job — after a few
  // the card says so and offers a reload instead of sitting on "Loading
  // job…" forever (squad LINKS, 2026-09-08: one chip → job drive sat on the
  // loading line for two minutes with nothing to tap).
  const [misses, setMisses] = useState(0)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const q = token ? `?t=${token}` : ''

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/jobs/${jobId}${q}`, { cache: 'no-store' })
      if (!res.ok) {
        setError(res.status === 401 ? 'Sign in to watch this job.' : 'Job not found.')
        // Auth won't materialize mid-poll — stop instead of hammering 401s.
        if (timer.current) clearInterval(timer.current)
        return
      }
      const data = (await res.json()) as { job: JobRow }
      setJob(data.job)
      setError('')
      setMisses(0)
    } catch {
      /* transient poll miss — keep the last state, count it while empty */
      setMisses((n) => n + 1)
    }
  }, [jobId, q])

  useEffect(() => {
    void load()
    timer.current = setInterval(() => void load(), 4000)
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [load])

  // Back from the wallet app (a phone), or a parked tab: the poll was
  // throttled while hidden, so read the job the moment the page shows — a
  // step that settled, expired or was rebuilt while the visitor was away is
  // on screen before their thumb reaches the button (lib/sign-round-trip).
  useEffect(() => {
    if (typeof document === 'undefined') return
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pageshow', onVisible)
    }
  }, [load])

  // Stop polling once terminal — and emit the one-shot settlement signal.
  const settledFired = useRef(false)
  useEffect(() => {
    if (!job || ACTIVE.has(job.status)) return
    if (timer.current) clearInterval(timer.current)
    if (!settledFired.current) {
      settledFired.current = true
      onSettled?.({ jobId, status: job.status as 'done' | 'failed' | 'canceled', valueUsd: job.valueUsd })
    }
  }, [job, jobId, onSettled])

  const completeStep = async (
    seq: number,
    builder: string,
    result: Record<string, unknown>,
    valueUsd?: number | null,
    // The receipt the sign surface handed back: an EVM chain + hash for tx
    // steps, a venue explorer URL for HL/OpenSea orders. Rides the beacon so
    // a job step's row carries the same tx evidence a one-shot's does.
    receipt?: { chainId?: number; txUrl?: string },
  ) => {
    await fetch(`/api/jobs/${jobId}/complete${q}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seq, result }),
    }).catch(() => {})
    // What the signed step was, read from its OWN artifact: the fee tier
    // (the shared lib/fees reader) AND the build path + chain + receipt the
    // one-shot lanes have always reported. Without the path every job-step
    // row landed with build_path NULL, so a swap that paid 20/50 bps on
    // chain counted as volume and earned its link creator nothing
    // (lib/job-step-telemetry).
    const stepArtifact = job?.steps.find((s) => s.seq === seq)?.artifact
    // The receipt the sign surface handed back is the truth about WHERE the
    // step signed — it is the only source for an off-chain venue order
    // (HL/OpenSea have no EVM chain in the artifact). Fall back to reading
    // the artifact for any caller that passes none.
    const chainId = receipt?.chainId ?? jobStepChainId(stepArtifact)
    const txHash = typeof result.txHash === 'string' ? result.txHash : ''
    const explorer = chainId ? chainById(chainId)?.explorerTx : undefined
    onStepSigned?.({
      jobId,
      seq,
      builder,
      valueUsd,
      detail: String(result.detail ?? result.txHash ?? ''),
      feeBps: feeBpsOfArtifact(stepArtifact),
      // What the step BUILT, not the builder id: a raw id fails the telemetry
      // allowlist and the row lands with build_path NULL, which is $0 of fee
      // and $0 of creator earnings on a swap that really paid it.
      buildPath: jobStepBuildPath(builder, stepArtifact),
      chainId,
      txUrl:
        receipt?.txUrl ??
        (explorer && /^0x[0-9a-fA-F]{64}$/.test(txHash) ? `${explorer}${txHash}` : undefined),
    })
    void load()
  }

  // The answer pack's step (lib/crypto-pay/pack-step): the wallet signed and the pay door settled. The post is a
  // nudge for the runner to read the payment's row, which is what finishes the step. No `signed` beacon: a pack is
  // not a trade, and the payment has its own row.
  const packPaid = async (seq: number) => {
    await fetch(`/api/jobs/${jobId}/complete${q}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seq, result: {} }),
    }).catch(() => {})
    void load()
  }

  // Explorer link for a confirmed hash — the chain registry is the single
  // source (a basescan fallback would mislabel a Robinhood/Arbitrum tx).
  const explorerFor = (chainId: number, hash: string): string | undefined => {
    const base = chainById(chainId)?.explorerTx
    return base ? `${base}${hash}` : undefined
  }

  const cancel = async () => {
    await fetch(`/api/jobs/${jobId}${q}`, { method: 'DELETE' }).catch(() => {})
    void load()
  }

  // Re-arm the failed step (after a policy fix, a top-up, …). Polling stopped
  // when the job went terminal — restart it so the fresh offer appears live.
  const retry = async () => {
    await fetch(`/api/jobs/${jobId}/retry${q}`, { method: 'POST' }).catch(() => {})
    if (timer.current) clearInterval(timer.current)
    timer.current = setInterval(() => void load(), 4000)
    void load()
  }

  if (error) return <p className="mt-2 text-[12px] text-[color:var(--muted-2)]">{error}</p>
  if (!job) {
    return (
      <p className="mt-2 text-[12px] text-[color:var(--muted-2)]">
        {misses >= 2 ? 'Still loading the job — the server hasn\u2019t answered yet. ' : 'Loading job…'}
        {misses >= 2 && (
          <button type="button" onClick={() => void load()} className="underline underline-offset-2 hover:text-[color:var(--fg)]">
            Reload
          </button>
        )}
      </p>
    )
  }

  const doneCount = job.steps.filter((s) => s.status === 'done').length
  // An offer nobody signed for 7 days is `expired`, a neutral end: the row is
  // stored as failed (no schema change) but it is never drawn in the fail red.
  const expired = jobExpired(job)
  const statusLine = jobDisplayWord(job)
  const live = ACTIVE.has(job.status)
  // A step that stopped on a shortfall carries its fix (lib/job-status).
  const fix = stepFixFor(job)
  const sendFix = (resume: string) => (onFix ? onFix(resume) : setComposerPrefill(resume))

  return (
    <div className="mt-2.5 rounded-xl border border-[var(--line)] overflow-hidden">
      {/* header */}
      <button
        onClick={() => setExpanded((e) => !e)}
        className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-left"
      >
        {/* flex-1: without it the status pill (flex-shrink-0) squeezed this
            span to its meta line at 375 and the title — "Buy $10 of AAPL…",
            the money — rendered at zero width. Inside the 343px job-detail
            panel even flex-1 leaves the title ~31px, so on phones the title
            takes its OWN row under the meta + pill (the basis-full span). */}
        <span className="flex flex-1 items-center gap-2 min-w-0">
          <ShieldCheck className="w-4 h-4 flex-shrink-0 text-[color:var(--muted)]" aria-hidden />
          <span className="mono text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] flex-shrink-0">
            Job · {doneCount}/{job.steps.length}
          </span>
          <span className="text-[12.5px] min-w-0 truncate max-sm:hidden">{job.title}</span>
        </span>
        <span className="flex items-center gap-2 flex-shrink-0">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
              job.status === 'done'
                ? 'border-[color:color-mix(in_srgb,var(--done)_40%,transparent)] text-[color:var(--done)]'
                : expired
                  ? 'border-[color:var(--line-2)] text-[color:var(--muted-2)]'
                  : job.status === 'failed'
                  ? 'border-[color:color-mix(in_srgb,var(--fail)_40%,transparent)] text-[color:var(--fail)]'
                  : job.status === 'waiting_signature'
                    ? 'border-[color:color-mix(in_srgb,var(--accent)_45%,transparent)] text-[color:var(--accent)]'
                    : 'border-[color:var(--line-2)] text-[color:var(--muted)]'
            }`}
          >
            {live && job.status !== 'waiting_signature' && (
              <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: 'var(--live)' }} aria-hidden />
            )}
            {job.status === 'done' && <CheckCircle2 className="w-3 h-3" aria-hidden />}
            {statusLine}
          </span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" aria-hidden /> : <ChevronDown className="w-3.5 h-3.5" aria-hidden />}
        </span>
        <span className="sm:hidden basis-full pl-6 text-[12.5px] leading-snug line-clamp-2">{job.title}</span>
      </button>

      {/* progress — visible even collapsed; the card's heartbeat */}
      <div className={`yprog mx-3 mb-0.5 ${job.status === 'failed' && !expired ? 'yprog--fail' : job.status === 'done' ? 'yprog--full' : ''}`}>
        <div className="yprog__fill" style={{ width: `${job.steps.length ? (doneCount / job.steps.length) * 100 : 0}%` }} />
      </div>

      {expanded && (
        <div className="px-3 pb-2.5">
          {job.steps.map((step, i) => {
            const isCurrent = step.seq === job.currentStep && ACTIVE.has(job.status)
            const prevDone = i > 0 && job.steps[i - 1].status === 'done'
            const isFirst = i === 0
            const isLast = i === job.steps.length - 1
            // A sign surface only on a LIVE job: an expired or canceled job may
            // still hold an offered step row, and its artifact is long stale.
            const signable = step.status === 'offered' && live
            const order = signable ? orderRequestOf(step.artifact) : null
            const chain = signable && !order ? txChainOf(step.artifact) : null
            const tx = signable && !order && !chain ? txRequestOf(step.artifact) : null
            const pack = signable && step.builder === PACK_STEP_BUILDER ? answersPackOf(step.artifact) : null
            const orderPay = signable && step.builder === ORDER_STEP_BUILDER ? checkoutOrderOf(step.artifact) : null
            const resultNote =
              step.status === 'done' && step.result
                ? String(
                    (step.result as { positionNote?: string }).positionNote ??
                      (step.result as { status?: string }).status ??
                      (step.result as { detail?: string }).detail ??
                      '',
                  )
                : step.status === 'failed' && step.result
                  ? String((step.result as { error?: string }).error ?? '')
                  : step.status === 'pending' && (step.result as { withheld?: boolean } | null)?.withheld
                    ? `⏸ ${String((step.result as { error?: string }).error ?? '')} ${
                        // An RPC withhold retries on its own (the runner's
                        // hold-down); an affordability withhold waits on money.
                        (step.result as { withheldKind?: string }).withheldKind === 'rpc' ? 'It retries on its own.' : "It's offered the moment the funds are there."
                      }`
                    : ''
            // Timeline rail: each row draws its own connector segments so
            // progress reads as a line filling in, not floating icons — the
            // segment above an icon turns emerald the moment the step before
            // it lands.
            const railUp = prevDone ? 'bg-[color:color-mix(in_srgb,var(--done)_60%,transparent)]' : 'bg-[var(--line)]'
            const railDown = step.status === 'done' ? 'bg-[color:color-mix(in_srgb,var(--done)_60%,transparent)]' : 'bg-[var(--line)]'
            return (
              <div key={step.seq} className={`flex gap-2 rounded-lg px-2 ${isCurrent ? 'bg-[color:color-mix(in_srgb,var(--fg)_4%,transparent)]' : ''}`}>
                <div className="flex flex-col items-center w-4 flex-shrink-0 self-stretch">
                  <span className={`w-px h-[7px] flex-none ${isFirst ? 'opacity-0' : railUp}`} aria-hidden />
                  <StepIcon step={step} isCurrent={isCurrent} />
                  <span className={`w-px flex-1 min-h-[7px] ${isLast ? 'opacity-0' : railDown}`} aria-hidden />
                </div>
                <div className="flex-1 min-w-0 py-1.5">
                  <div className="flex items-center gap-2 text-[12.5px]">
                    <span className={step.status === 'pending' ? 'text-[color:var(--muted-2)]' : ''}>{step.title}</span>
                    {step.valueUsd != null && <span className="mono text-[11px] text-[color:var(--muted)]">${step.valueUsd.toFixed(2)}</span>}
                    {step.kind === 'auto' && step.status !== 'failed' && (
                      <span className="mono text-[10px] uppercase tracking-wider text-[color:var(--muted-2)]">auto</span>
                    )}
                  </div>
                  {resultNote && (
                    <div className={`text-[11.5px] ${step.status === 'failed' ? 'text-[color:var(--fail)]' : 'text-[color:var(--muted-2)]'}`}>{(step.result as { withheld?: boolean } | null)?.withheld ? resultNote : resultNote.slice(0, 180)}</div>
                  )}
                  {/* A spend-policy refusal is fixable in place: the failed step
                      persisted the structured block, so offer the exact policy
                      change + a retry that rebuilds this step fresh. */}
                  {step.status === 'failed' && job.status === 'failed' && (step.result as { policyBlock?: PolicyBlockInfo } | null)?.policyBlock && (
                    <SpendPolicyFix block={(step.result as { policyBlock: PolicyBlockInfo }).policyBlock} onFixed={() => void retry()} retryLabel="Try the build again" />
                  )}
                  {/* A step stopped on a shortfall (funds, Hyperliquid collateral):
                      the fix is a chip. Each one is a lone ask the chat plans from
                      this wallet's own money; it lands in the composer, never sent. */}
                  {fix && fix.seq === step.seq && (fix.chips.length > 0 || fix.retry) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5" data-job-fix={fix.shortfall.kind}>
                      {fix.chips.map((c) => (
                        <button
                          key={c.resume}
                          type="button"
                          onClick={() => sendFix(c.resume)}
                          className="px-2.5 py-1.5 rounded-lg border border-[var(--line-2)] text-[11.5px] font-medium text-[color:var(--accent)] hover:border-[var(--accent)] transition-colors [@media(hover:none)]:min-h-11"
                        >
                          {c.label}
                        </button>
                      ))}
                      {fix.retry && (
                        <button
                          type="button"
                          onClick={() => void retry()}
                          className="px-2.5 py-1.5 rounded-lg border border-[var(--line)] text-[11.5px] text-[color:var(--muted)] hover:text-[color:var(--fg)] transition-colors [@media(hover:none)]:min-h-11"
                        >
                          I added funds, try again
                        </button>
                      )}
                    </div>
                  )}
                  {/* the embedded sign surface — the SAME buttons chat uses;
                      orderRequest artifacts dispatch on their protocol */}
                  {order && order.protocol === 'opensea' && (
                    <SignNftListingButton
                      order={order}
                      onPlaced={(info) =>
                        void completeStep(
                          step.seq,
                          step.builder,
                          { detail: info.orderUid ? `Listed on OpenSea — order ${info.orderUid.slice(0, 12)}…` : 'Listed on OpenSea', explorerUrl: info.explorerUrl },
                          step.valueUsd,
                          { txUrl: info.explorerUrl ?? undefined },
                        )
                      }
                    />
                  )}
                  {order && order.protocol !== 'opensea' && (
                    <SignHlActionButton
                      order={order}
                      onStale={retry}
                      onPlaced={(info) =>
                        void completeStep(step.seq, step.builder, { detail: info.detail, explorerUrl: info.explorerUrl }, info.valueUsd, {
                          txUrl: info.explorerUrl,
                        })
                      }
                    />
                  )}
                  {tx && (
                    <SendTxButton
                      tx={tx}
                      summary={(step.artifact as { summary?: string } | null)?.summary}
                      onConfirmed={(hash) => {
                        const chainId = tx.chainId ?? 8453
                        void completeStep(
                          step.seq,
                          step.builder,
                          { txHash: hash, txs: [{ hash, chainId, title: step.title }] },
                          step.valueUsd,
                          { chainId, txUrl: explorerFor(chainId, hash) },
                        )
                      }}
                    />
                  )}
                  {/* the answer pack as a step: the same pay button /pricing draws, one token */}
                  {pack && <PackStepPay pack={pack} onPaid={() => void packPaid(step.seq)} />}
                  {/* a Checkout order as a step: the pay page's own button, which asks the server where the money goes */}
                  {orderPay && <OrderStepPay orderId={orderPay.orderId} onPaid={() => void packPaid(step.seq)} />}
                  {step.builder === ORDER_STEP_BUILDER && step.status === 'done' && <OrderStepPay orderId={String((step.params as { orderId?: unknown } | null)?.orderId ?? '')} />}
                  {step.builder === PACK_STEP_BUILDER && step.status === 'done' && <PackStepBack />}
                  {/* multi-tx sign steps (approve → bridge/swap) ride the SAME
                      self-advancing chain card chat uses — deadline watch,
                      per-step re-quotes and all; the job step completes when
                      the FINAL tx of the chain confirms. */}
                  {chain && (
                    <SendTxChain
                      chain={chain}
                      // txs = every confirmed hash in the chain (approve AND
                      // swap AND fee), so the persisted step result carries
                      // the full signing log the shared page renders.
                      onCompleted={(info) =>
                        void completeStep(step.seq, step.builder, { txHash: info.hash, txs: info.txs }, step.valueUsd, {
                          chainId: info.chainId,
                          txUrl: explorerFor(info.chainId, info.hash),
                        })
                      }
                    />
                  )}
                </div>
              </div>
            )
          })}

          <div className="flex items-center justify-between pt-1.5 mt-1 border-t border-[var(--line)]">
            {job.status === 'done' ? (
              <span className="inline-flex items-center gap-3 flex-wrap">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[color:var(--done)]">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden />
                  <span>
                    <span className="mono font-semibold">${(job.valueUsd ?? 0).toFixed(2)}</span> moved — every step receipted.
                  </span>
                </span>
                {/* the aha moment, one tap from leaving the app as a link */}
                <ShareReceiptButton kind="job" refId={jobId} />
                {/* only when a step built a same-chain swap and left its mined transaction */}
                <PostProofDoor href={jobProofDoorHref(job.steps, (s) => jobStepBuildPath(s.builder, s.artifact))} />
              </span>
            ) : (
              <span className="text-[11px] text-[color:var(--muted-2)]">
                {expired
                  ? JOB_EXPIRED_LINE
                  : job.status === 'failed' && job.failReason
                  ? job.failReason.slice(0, 160)
                  : 'Steps are built + guard-checked only when offered; waits verify settlement.'}
              </span>
            )}
            {ACTIVE.has(job.status) && (
              <button onClick={() => void cancel()} className="text-[11px] mono text-[color:var(--muted-2)] hover:text-[color:var(--fail)] transition-colors [@media(hover:none)]:min-h-11 [@media(hover:none)]:px-3 [@media(hover:none)]:-mr-3 [@media(hover:none)]:text-[12px]">
                cancel
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
