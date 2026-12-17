// lib/core-actions/index.ts — the two hooks app/api/chat/route.ts calls.
// Owned by the squad coordinator; a lane edits its own layer file, not this.
import { allowanceLayer } from './allowance'
import { answersLayer } from './answers-live'
import { nearMissLayer } from './near-miss'
import { readsLayer } from './reads'
import type { CoreActionLayer, CoreTurnBody, CoreTurnCtx } from './types'
import { wrapLayer } from './wrap'

export type { CoreActionLayer, CoreTurnBody, CoreTurnCtx } from './types'
export { isCoreActionAsk } from './detect'

/** Run in order, just after the send layer and before the swap layer. The answers layer (Pantessa's own credit:
 *  the balance and the pack) is last: it claims only whole sentences about answers or credits. */
export const CORE_ACTION_LAYERS: readonly CoreActionLayer[] = [wrapLayer, allowanceLayer, readsLayer, answersLayer]

async function runLayers(layers: readonly CoreActionLayer[], ctx: CoreTurnCtx): Promise<CoreTurnBody | null> {
  for (const layer of layers) {
    if (!layer.claims(ctx.message, { selectedChainId: ctx.selectedChainId })) continue
    const body = await layer.run(ctx)
    if (body) return body
  }
  return null
}

/** Hook 1: wrap/unwrap, allowances, wallet reads, the answers balance and pack. */
export const runCoreActionLayers = (ctx: CoreTurnCtx) => runLayers(CORE_ACTION_LAYERS, ctx)

/** Hook 2: the near-miss net, run after every native layer has passed and
 *  before the planner sees the turn. */
export const runCoreNearMiss = (ctx: CoreTurnCtx) => runLayers([nearMissLayer], ctx)
