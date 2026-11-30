import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { appError, getDevice, revokeDevice } from '@/lib/app-device'

// The phone's own identity (GET) and sign out (DELETE). Bearer yfa_ ONLY.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'no-store' }

export async function GET(req: NextRequest) {
  const device = await getDevice(req)
  if (!device) return NextResponse.json(appError('unauthorized'), { status: 401 })
  const handle = await prisma.creatorHandle.findUnique({ where: { creator: device.address }, select: { handle: true } })
  return NextResponse.json(
    {
      address: device.address,
      handle: handle?.handle ?? null,
      device: { id: device.id, name: device.name, createdAt: device.createdAt.toISOString() },
    },
    { headers: NO_STORE },
  )
}

export async function DELETE(req: NextRequest) {
  const device = await getDevice(req)
  if (!device) return NextResponse.json(appError('unauthorized'), { status: 401 })
  await revokeDevice(device.id, device.address)
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}
