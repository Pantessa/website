import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { appError, revokeDevice } from '@/lib/app-device'

// Remove a connected phone. SIWE session ONLY, and only the owner's own.
// Its token reads nothing from the next request on.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

export async function DELETE(_req: NextRequest, { params }: Params) {
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json(appError('unauthorized'), { status: 401 })
  const { id } = await params
  if (!id || id.length > 64) return NextResponse.json(appError('bad_request'), { status: 400 })
  if (!(await revokeDevice(id, addr))) return NextResponse.json(appError('not_found'), { status: 404 })
  return NextResponse.json({ ok: true })
}
