// lib/core-actions/answers-live.ts — the answers layer on the real ledger and the real pay door (2026-12-17).
// Kept apart from ./answers so the pins drive that layer with a fake reader and never load the database.
import { getPlanUsage } from '@/lib/billing'
import { USDC_DOMAIN } from '@/lib/crypto-pay/browser'
import { facilitatorChoice, usdtOffered } from '@/lib/crypto-pay/facilitator'
import { chainIdOf, networkOf } from '@/lib/crypto-pay/spec'
import { makeAnswersLayer, type AnswersIo } from './answers'
import type { CoreActionLayer } from './types'

export const liveAnswersIo: AnswersIo = {
  async usage(owner) {
    try {
      const u = await getPlanUsage(owner)
      return { planName: u.planName, allowance: u.allowance, bank: u.bank, remaining: u.remaining, tasteDaily: u.tasteDaily }
    } catch {
      return null
    }
  },
  door() {
    const open = facilitatorChoice().kind !== 'none'
    return { open, chain: USDC_DOMAIN[chainIdOf(networkOf())]?.chainName ?? 'Base', usdtChain: open ? (usdtOffered()?.token.chainName ?? null) : null }
  },
}

export const answersLayer: CoreActionLayer = makeAnswersLayer(liveAnswersIo)
