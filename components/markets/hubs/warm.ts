import { warmHlPerps } from '@/lib/charts'

/** The hubs' one network dependency: Hyperliquid's perp universe (cached
 *  10 min per process, a failure retried after a minute, never thrown —
 *  lib/hl-universe). Capped in time: a slow venue costs a hub its stock and
 *  macro perps for one render, never its first byte. Server only. */
export const HUB_WARM_CAP_MS = 2500

export async function warmHubTable(capMs = HUB_WARM_CAP_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const cap = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), capMs)
  })
  try {
    return await Promise.race([warmHlPerps().catch(() => false), cap])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
