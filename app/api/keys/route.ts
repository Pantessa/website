import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { getSessionAddress } from '@/lib/auth'
import { mintOrRotateKey, KEY_EXISTS_ERROR } from '@/lib/api-keys-one'
import { agentSpentTodayByKey } from '@/lib/grant-store'
import { requireRole } from '@/lib/org'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// List API keys, newest first. The first row is the account's key; any rows
// after it are older keys from before one-key-per-account, still valid until
// revoked. Never returns secrets or hashes. `?org=<id>` lists the org's keys
// instead of the wallet's (member+ may view).
export async function GET(req: NextRequest) {
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const orgId = req.nextUrl.searchParams.get('org')
  if (orgId) {
    const gate = await requireRole(orgId, addr, 'member')
    if (!gate.ok) return NextResponse.json({ error: 'Not found.' }, { status: gate.status })
  }

  const keys = await prisma.apiKey.findMany({
    where: orgId ? { orgId } : { ownerAddress: addr, orgId: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, label: true, prefix: true, perDayUsd: true, paused: true, orgId: true, ownerAddress: true, lastUsedAt: true, createdAt: true },
  })
  const spent = await agentSpentTodayByKey(keys.map((k) => k.id))
  return NextResponse.json(
    keys.map(({ ownerAddress, ...k }) => ({
      ...k,
      // For org keys, surface who minted it (members already see each other).
      mintedBy: orgId ? ownerAddress : undefined,
      spentTodayUsd: spent[k.id] ?? 0,
    })),
  )
}

// Create the account's one secret key, or roll it. SIWE-gated: only a wallet
// that proved itself in the browser can create headless credentials. The
// plaintext appears in this response ONLY. With a key already there the answer
// is 409 unless the body says `{ "rotate": true }`, which replaces the newest
// key (new secret, same row; the old secret stops working at once). Pass
// `orgId` for the org's key (admin+).
export async function POST(req: NextRequest) {
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const raw: unknown = await req.json().catch(() => null)
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>

  const orgId = typeof body.orgId === 'string' && body.orgId ? body.orgId : null
  if (orgId) {
    const gate = await requireRole(orgId, addr, 'admin')
    if (!gate.ok) {
      return NextResponse.json(
        { error: gate.status === 404 ? 'Not found.' : 'Requires the admin role.' },
        { status: gate.status },
      )
    }
  }

  const label =
    typeof body.label === 'string' && body.label.trim()
      ? body.label.trim().slice(0, 80)
      : 'API key'

  // One secret key per account: a second create is refused with words unless
  // the body asks to roll the newest key (lib/api-keys-one).
  const result = await mintOrRotateKey({ ownerAddress: addr, orgId, label, rotate: body.rotate === true })
  if (!result) {
    return NextResponse.json({ error: KEY_EXISTS_ERROR, code: 'KEY_EXISTS' }, { status: 409 })
  }
  return NextResponse.json(
    { ...result.key, secret: result.secret, rotated: result.action === 'rotate' },
    { status: result.action === 'rotate' ? 200 : 201 },
  )
}
