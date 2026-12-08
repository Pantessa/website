// lib/desk-public-read.ts — the public desk log's I/O. One loader, read by /desk and by
// GET /api/desk/log, cached for a minute so a crawler or a loop cannot turn the page into a
// query per request.
//
// The select lists are the privacy rule in code: `ask`, `agent`, `origin`, `callbackUrl`
// and `callbackSecret` are never selected, so no later edit to the fold can print them.
// The wallet IS selected, only to drop team wallets; lib/desk-public never returns it.

import { unstable_cache } from 'next/cache'
import prisma from '@/lib/db'
import { TEST_WALLETS } from '@/lib/admin'
import type { DeskJobRaw, DeskTurnRaw } from '@/lib/desk-activity'
import { PUBLIC_DESK_WINDOW_DAYS, foldPublicDesk, publicDeskLog, type PublicDeskLinkEvent, type PublicDeskLog } from '@/lib/desk-public'

/** Intents read per pass. Only intents that reached a job or a sign link are read at all. */
export const PUBLIC_DESK_SCAN_CAP = 300

export interface PublicDeskRead extends PublicDeskLog {
  /** False when a table did not answer: the page says so and never says "no trades". */
  ok: boolean
  asOf: string
}

async function load(): Promise<PublicDeskRead> {
  const asOf = new Date().toISOString()
  try {
    const since = new Date(Date.now() - PUBLIC_DESK_WINDOW_DAYS * 86_400_000)
    const intents = await prisma.brokerIntent.findMany({
      where: { isInternal: false, updatedAt: { gte: since }, OR: [{ jobId: { not: null } }, { linkSlug: { not: null } }] },
      orderBy: { updatedAt: 'desc' },
      take: PUBLIC_DESK_SCAN_CAP,
      select: { wallet: true, agentKeyHash: true, isInternal: true, linkSlug: true, jobId: true },
    })
    const jobIds = intents.map((i) => i.jobId).filter((x): x is string => !!x)
    const slugs = intents.map((i) => i.linkSlug).filter((x): x is string => !!x)
    const [jobs, linkEvents, turns] = await Promise.all([
      jobIds.length
        ? prisma.job.findMany({
            where: { id: { in: jobIds }, isInternal: false },
            select: {
              id: true, status: true, valueUsd: true, failReason: true, isInternal: true, createdAt: true, updatedAt: true,
              steps: { orderBy: { seq: 'asc' }, select: { seq: true, kind: true, status: true, builder: true, title: true, artifact: true, result: true, valueUsd: true, expiresAt: true, createdAt: true, updatedAt: true } },
            },
          })
        : Promise.resolve([] as DeskJobRaw[]),
      slugs.length
        ? prisma.intentLinkEvent.findMany({
            where: { slug: { in: slugs }, kind: { in: ['signed', 'settled'] }, isInternal: false },
            orderBy: { createdAt: 'asc' },
            select: { slug: true, kind: true, wallet: true, valueUsd: true, txHash: true, chainId: true, verification: true, isInternal: true, createdAt: true },
          })
        : Promise.resolve([] as (PublicDeskLinkEvent & { slug: string })[]),
      jobIds.length
        ? prisma.embedTurn.findMany({
            where: { outcome: 'signed', originKind: 'job-step', verification: 'verified', OR: jobIds.map((id) => ({ sessionId: { startsWith: `job-${id}-` } })) },
            select: { sessionId: true, valueUsd: true, verification: true, txUrl: true, isInternal: true, origin: true, createdAt: true },
          })
        : Promise.resolve([] as DeskTurnRaw[]),
    ])
    const jobById = new Map(jobs.map((j) => [j.id, j as DeskJobRaw]))
    const eventsBySlug = new Map<string, PublicDeskLinkEvent[]>()
    for (const e of linkEvents) eventsBySlug.set(e.slug, [...(eventsBySlug.get(e.slug) ?? []), e])
    const turnsByJob = new Map<string, DeskTurnRaw[]>()
    for (const t of turns) {
      const jobId = t.sessionId.match(/^job-(.+)-\d+$/)?.[1]
      if (jobId) turnsByJob.set(jobId, [...(turnsByJob.get(jobId) ?? []), t])
    }
    const testers = new Set(Array.from(TEST_WALLETS).map((w) => w.toLowerCase()))
    const rows = intents.map((intent) => {
      // A job the query left out was stamped internal: its intent has no public row.
      if (intent.jobId && !jobById.has(intent.jobId)) return null
      return foldPublicDesk({
        intent,
        job: intent.jobId ? jobById.get(intent.jobId) ?? null : null,
        linkEvents: intent.linkSlug ? eventsBySlug.get(intent.linkSlug) ?? [] : [],
        turns: intent.jobId ? turnsByJob.get(intent.jobId) ?? [] : [],
        testers,
      })
    })
    return { ...publicDeskLog(rows), ok: true, asOf }
  } catch (e) {
    console.warn('[desk/log] read failed:', e instanceof Error ? e.message.split('\n')[0] : e)
    return { ...publicDeskLog([]), ok: false, asOf }
  }
}

/** The public log, at most a minute old. */
export const readPublicDeskLog = unstable_cache(load, ['desk-public-log-v1'], { revalidate: 60 })
