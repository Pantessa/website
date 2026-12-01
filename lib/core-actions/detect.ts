// lib/core-actions/detect.ts — placeholder; squad chain-actions lane "net" owns this file.
//
// isCoreActionAsk answers ONE question for the route: must this sentence run
// the native cascade even when the turn asked for the Auto-Router? Pure.
import { parseMultiSendSegments, parseTransferSegment } from '@/lib/transfer-exec'
import { allowanceLayer } from './allowance'
import { nearMissLayer } from './near-miss'
import { readsLayer } from './reads'
import { wrapLayer } from './wrap'

export function isCoreActionAsk(message: string, opts?: { selectedChainId?: number | null }): boolean {
  if (parseTransferSegment(message, { fallbackChainId: opts?.selectedChainId ?? null }) !== null) return true
  if (parseMultiSendSegments(message) !== null) return true
  return [wrapLayer, allowanceLayer, readsLayer, nearMissLayer].some((l) => l.claims(message, opts))
}
