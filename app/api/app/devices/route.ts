import { NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { appError, listDevices } from '@/lib/app-device'

// The phones connected to this account, for the "Remove" list. SIWE session ONLY.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json(appError('unauthorized'), { status: 401 })
  const devices = await listDevices(addr)
  return NextResponse.json(
    {
      devices: devices.map((d) => ({
        id: d.id,
        name: d.name,
        createdAt: d.createdAt.toISOString(),
        lastUsedAt: d.lastUsedAt ? d.lastUsedAt.toISOString() : null,
      })),
    },
    { headers: { 'cache-control': 'no-store' } },
  )
}
