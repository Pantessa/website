// The meter in front of POST /api/swap/build and POST /api/tx/refresh
// (squad app-transact). Same table and hourly windows as lib/turn-limits,
// its own keys, so a re-quote never eats a visitor's chat turns.
//
// Who is counted, and on which window:
//   - a SIWE session: per session address, 300 an hour;
//   - a live `yfa_` device token whose address is the body's `from`: per
//     device id, 60 an hour;
//   - anyone else: per IP (IPv6 by /64), 150 an hour, AND per wallet
//     together with that IP, 60 an hour. The wallet in the body is not
//     proven, so its window is shared only with callers on the same network:
//     nobody can use up another person's hour from elsewhere.
// Direct (loopback) traffic is exempt, as everywhere in lib/turn-limits.
// Every store hiccup fails open.

import type { NextRequest } from 'next/server'
import { clientIpFrom, hashIp, hourStartUTC, UNSIGNED_IP_HOURLY_CAP, UNSIGNED_WALLET_HOURLY_CAP } from '@/lib/turn-limits'
import { ipv6Prefix64 } from '@/lib/app-device'

export const SWAP_SESSION_HOURLY_CAP = 300
export const SWAP_DEVICE_HOURLY_CAP = UNSIGNED_WALLET_HOURLY_CAP
export const SWAP_IP_HOURLY_CAP = UNSIGNED_IP_HOURLY_CAP
export const SWAP_WALLET_HOURLY_CAP = UNSIGNED_WALLET_HOURLY_CAP

export type SwapMeterScope = 'sb' | 'tr'
export type SwapMeterWho =
  | { kind: 'session'; address: string }
  | { kind: 'device'; deviceId: string }
  | { kind: 'open'; wallet: string | null }

/** The IP a window is keyed on: IPv6 by its /64, IPv4 as is; null on loopback. */
export function swapMeterIp(headers: Headers): string | null {
  const ip = clientIpFrom(headers)
  return ip ? (ipv6Prefix64(ip) ?? ip) : null
}

/** Pure: the windows one call bumps, each with its cap. */
export function swapMeterKeys(scope: SwapMeterScope, ip: string, who: SwapMeterWho): { key: string; cap: number }[] {
  const ipHash = hashIp(ip)
  if (who.kind === 'session') return [{ key: `ss:${scope}:${who.address.toLowerCase()}`, cap: SWAP_SESSION_HOURLY_CAP }]
  if (who.kind === 'device') return [{ key: `sd:${scope}:${who.deviceId}`, cap: SWAP_DEVICE_HOURLY_CAP }]
  const keys = [{ key: `i:${scope}:${ipHash}`, cap: SWAP_IP_HOURLY_CAP }]
  if (who.wallet) keys.push({ key: `w:${scope}:${ipHash}:${who.wallet.toLowerCase()}`, cap: SWAP_WALLET_HOURLY_CAP })
  return keys
}

/** Pure: is any window over its cap after this call? */
export function swapMeterOver(keys: { key: string; cap: number }[], counts: { key: string; count: number }[]): boolean {
  return counts.some((c) => {
    const k = keys.find((x) => x.key === c.key)
    return !!k && c.count > k.cap
  })
}

/** Who this request is, for the meter: a session, else a device token that
 *  reads for `from`, else an open caller naming `from`. */
export async function swapMeterWho(req: NextRequest, from: string | null): Promise<SwapMeterWho> {
  const { getSessionAddress } = await import('@/lib/auth')
  const session = await getSessionAddress()
  if (session) return { kind: 'session', address: session }
  if (from && /^Bearer\s+yfa_/i.test(req.headers.get('authorization') ?? '')) {
    const { getDevice } = await import('@/lib/app-device')
    const device = await getDevice(req).catch(() => null)
    if (device && device.address === from.toLowerCase()) return { kind: 'device', deviceId: device.id }
  }
  return { kind: 'open', wallet: from }
}

/** Bump this call's windows; true when it is over a cap. Pass `who` when the
 *  route already read it. */
export async function bumpAndCheckSwapMeter(req: NextRequest, scope: SwapMeterScope, from: string | null, who?: SwapMeterWho): Promise<boolean> {
  const ip = swapMeterIp(req.headers)
  if (!ip) return false
  try {
    const keys = swapMeterKeys(scope, ip, who ?? (await swapMeterWho(req, from)))
    const { default: prisma } = await import('@/lib/db')
    const counts = await prisma.$queryRaw<{ key: string; count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      SELECT unnest(${keys.map((k) => k.key)}::text[]), ${hourStartUTC()}, 1
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING key, count
    `
    return swapMeterOver(keys, counts.map((c) => ({ key: c.key, count: Number(c.count) })))
  } catch {
    return false
  }
}
