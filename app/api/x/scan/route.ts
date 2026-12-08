// POST /api/x/scan { handle, sym, pay? }  →  the record after the scan (RecordResponse).
// `pay: true` lets a scan past the free one spend the wallet session's answers; without it the refusal carries the price.
// `replot: true` (ADMINS ONLY, Nate 2026-12-08): read a pair further back with the deep setting (spec DEEP_SCAN: two
// years, 800 posts a pass). On a pair already plotted it reads only the stretch older than what the finished scans
// reached. It is honoured for a wallet SESSION on the admin list (lib/admin) and refused for everyone else.
// GET  /api/x/scan?id=               →  one scan's status and note (a second viewer polls this).
// Same-origin JSON only. The scan runs inside the request (lib/called-it/scan runScan).
import { NextResponse } from 'next/server'
import { readRecord } from '@/lib/called-it/record'
import { CROSS_SITE, DEEP_SCAN, SCAN_TIME_BUDGET_MS, isInternalRun, readWriteBody, requesterOf, runScan } from '@/lib/called-it/scan'
import { getScan } from '@/lib/called-it/store'
import { FIXTURE_HANDLE } from '@/lib/called-it/fixture'
import { marketFor } from '@/lib/called-it/market'
import { payerOf } from '@/lib/called-it/budget'
import { normalizeHandle, recordHref } from '@/lib/called-it/spec'
import { isAdminAddress } from '@/lib/admin'
import { clientIpFrom, hashIp } from '@/lib/turn-limits'
import { connectionKey } from '@/lib/called-it/connection'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } })

/**
 * The record after a scan. A read that throws here (the database blinked, the chart feed threw) used to end the
 * request as a bare 500 with no words, AFTER the scan had run and been counted: the visitor saw an error and could
 * not tell that their scan was safe. It answers in words instead: the scan is kept, and where to look.
 */
async function recordAfter(q: { handle: string; symbol: string; side: unknown; requester: Awaited<ReturnType<typeof requesterOf>> }) {
  try {
    const { http, body } = await readRecord(q)
    return json(body, http)
  } catch {
    return json({ status: 'refused', reason: `The scan of @${q.handle} on ${q.symbol} is kept, but its record did not load just now. Open it again in a moment. Nothing more is spent.`, next: [{ label: `Open @${q.handle} on ${q.symbol}`, href: `/x/${q.handle}/${encodeURIComponent(q.symbol)}` }] }, 503)
  }
}

export async function POST(req: Request) {
  // The time budget runs from the start of the request: the function is killed at maxDuration and nothing after that runs.
  const startedAt = Date.now()
  const body = await readWriteBody(req)
  if (body === 'cross-site') return json(CROSS_SITE, 403)
  if (!body) return json({ status: 'refused', reason: 'Send the handle and the market as JSON.', next: [{ label: 'Plot a handle', href: '/x' }] }, 400)
  const handle = normalizeHandle(body.handle)
  if (!handle) return json({ status: 'refused', reason: 'That is not an X handle. A handle is 1 to 15 letters, numbers or underscores.', next: [{ label: 'Plot a handle', href: '/x' }] }, 400)
  // One door for the market (lib/called-it/market): the symbol page's spelling, or a refusal before anything is read from X.
  const door = await marketFor(body.sym)
  if (!door.ok) return json({ status: 'refused', reason: door.reason, next: door.next }, door.http)
  const sym = door.symbol

  const requester = await requesterOf(req)
  // The fixture needs no scan; a market with no chart is refused before anything is read from X.
  if (handle === FIXTURE_HANDLE) return recordAfter({ handle, symbol: sym, side: body.side, requester })

  // THE ADMIN'S REPLOT. The deep setting reaches runScan only from here, and only for the SIWE-proven wallet of an
  // admin (never a claimed address, never an X sign-in alone). Anyone else who sends the flag is told so; nothing runs.
  const owner = await payerOf()
  const replot = body.replot === true
  if (replot && !isAdminAddress(owner)) {
    return json({ status: 'refused', reason: 'Reading a record further back is for Pantessa admins. Sign in with an admin wallet and press it again.', next: [{ label: `Open @${handle} on ${sym}`, href: recordHref(handle, sym) }] }, 403)
  }

  let outcome
  try {
    // The connection, as a salted hash (never the address): the free scan is counted per connection as well as per identity.
    // An IPv6 address counts as its /64 (lib/called-it/connection): a new address in the same /64 is the same connection.
    const ip = connectionKey(clientIpFrom(req.headers))
    outcome = await runScan({ handle, symbol: sym, requester, internal: isInternalRun(req), deadlineMs: startedAt + SCAN_TIME_BUDGET_MS, owner, pay: body.pay === true, ipHash: ip ? hashIp(ip) : null, ...(replot ? { deep: DEEP_SCAN } : {}) })
  } catch {
    // runScan finishes its own row whatever fails after it opens; a throw here is from BEFORE a row opened (the store
    // did not answer), so nothing was read, spent or counted.
    return json({ status: 'refused', reason: 'The scan did not start. Nothing was spent, and this was not counted as your scan. Try again in a moment.', next: [{ label: 'See handles already plotted', href: '/x' }] }, 503)
  }
  if (outcome.kind === 'refused') return json(outcome.body, outcome.http)
  if (outcome.kind === 'joined') return json({ status: 'scanning', handle, symbol: sym, scanId: outcome.scan.id, progress: outcome.scan.note ?? `Reading @${handle}'s posts` }, 202)
  return recordAfter({ handle, symbol: sym, side: body.side, requester })
}

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get('id') ?? ''
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) return json({ status: 'refused', reason: 'That is not a scan id.', next: [{ label: 'Plot a handle', href: '/x' }] }, 400)
  let row
  try {
    row = await getScan(id)
  } catch {
    row = null
  }
  if (!row) return json({ status: 'refused', reason: 'No scan by that id.', next: [{ label: 'Plot a handle', href: '/x' }] }, 404)
  // Public fields only: never who asked.
  const { handle, symbol, status, postsRead, callsFound, note, startedAt, finishedAt } = row
  return json({ id: row.id, handle, symbol, status, postsRead, callsFound, note, startedAt, finishedAt }, 200)
}
