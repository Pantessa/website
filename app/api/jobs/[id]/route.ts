import { NextRequest, NextResponse } from 'next/server'
import { getAuthAddress } from '@/lib/api-key'
import { jobTokenLooksValid, verifyJobToken } from '@/lib/job-token'
import { advanceJob, cancelJob, getJobWithSteps, jobsEnv } from '@/lib/jobs-runner'
import { PACK_STEP_BUILDER } from '@/lib/crypto-pay/pack-step'
import { ORDER_STEP_BUILDER } from '@/lib/checkout/order-step'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The JobCard's poll: the job + its steps (artifacts included — they carry
// the sign payloads the card's buttons need). Owner (SIWE/Bearer) — or the
// job's own capability token (?t=), which is how embed visitors watch the
// job their turn compiled without a session.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // §E6: the capability token binds to the job's own wallet + an expiry, so
  // the row is read first and the token verified against it.
  const t = req.nextUrl.searchParams.get('t')
  let job = await getJobWithSteps(id)
  const tokenOk = !!job && verifyJobToken(id, t, job.wallet)
  const addr = tokenOk ? null : await getAuthAddress(req)
  if (!tokenOk && !addr && !(!job && jobTokenLooksValid(t))) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!job || (!tokenOk && job.wallet !== addr)) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
  // The watcher IS the demand: a poll that finds its job mid-settlement (or
  // stalled mid-run) runs one advance tick inline, so the open card never
  // depends on the cron window to notice arrival — the 2026-09-02 stuck
  // wait sat with funds already on-chain because 32 zombie jobs starved the
  // cron's oldest-first window. Step claims are atomic, so a concurrent
  // cron tick converges; nothing here signs — an advance can only mark a
  // settled wait done and offer the next guarded artifact.
  // Same-env only — the originEnv fence says only the creating env's
  // runner advances a job (a preview poll must never drive a prod job).
  // An offered answer-pack step is also looked at on each poll: it is finished by its payment's row
  // (lib/jobs-runner settlePackStep), and the card must stop offering a pack that is already paid for even if the
  // browser's own nudge after the signature never arrived.
  const current = job.steps.find((s) => s.seq === job?.currentStep)
  const packOffered = job.status === 'waiting_signature' && (current?.builder === PACK_STEP_BUILDER || current?.builder === ORDER_STEP_BUILDER)
  if ((job.status === 'waiting_settlement' || job.status === 'running' || packOffered) && job.originEnv === jobsEnv()) {
    await advanceJob(job).catch(() => {})
    job = (await getJobWithSteps(id)) ?? job
  }
  return NextResponse.json({ job })
}

// Cancel (the only mutation; pause/resume can ride later).
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const row = await getJobWithSteps(id)
  const tokenOk = !!row && verifyJobToken(id, req.nextUrl.searchParams.get('t'), row.wallet)
  const addr = tokenOk ? row?.wallet : await getAuthAddress(req)
  if (!addr) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const ok = await cancelJob(id, addr)
  if (!ok) return NextResponse.json({ error: 'Not found (or already finished).' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
