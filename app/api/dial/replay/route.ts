import { NextRequest, NextResponse } from 'next/server'
import { DIAL_PRESETS, clampDays, clampLimits, isDialPhase, parseBasket, replayDial, targetShare } from '@/lib/dial'
import { loadDialBars } from '@/lib/dial-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// THE DIAL, paper run (2026-12-08). Public and read-only: it walks fixed
// rules over daily bars the charts already serve and answers what those
// rules would have done. No wallet, no order, no model call, no DB write.
//
// GET ?coins=NEAR,UNI,ETH&phase=accumulation&usd=100000&start=cash|basket
//     &maxCoin=30&turnover=10&fee=0.06&brake=20&days=90
//     (maxCoin, turnover, fee and brake are percents, as a person types them)
//
// A refusal is a 200 with { ok: false, refusal }: the page prints it.

function pctParam(v: string | null): number | undefined {
  if (v === null || v.trim() === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n / 100 : undefined
}

function numParam(v: string | null): number | undefined {
  if (v === null || v.trim() === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams
  const headers = { 'cache-control': 'no-store' }
  const phase = q.get('phase')
  if (!isDialPhase(phase)) return NextResponse.json({ ok: false, refusal: 'Pick a phase first.', retry: false }, { headers })

  const limits = clampLimits({
    startUsd: numParam(q.get('usd')),
    start: q.get('start') === 'basket' ? 'basket' : 'cash',
    maxCoin: pctParam(q.get('maxCoin')),
    maxTurnover: pctParam(q.get('turnover')),
    fee: pctParam(q.get('fee')),
    brake: pctParam(q.get('brake')),
  })
  const days = clampDays(numParam(q.get('days')))

  const loaded = await loadDialBars(parseBasket(q.get('coins') ?? ''), days)
  if (!loaded.ok) return NextResponse.json(loaded, { headers })

  const replay = replayDial({ phase, coins: loaded.coins, bars: loaded.bars, limits })
  const last = Object.fromEntries(loaded.coins.map((c) => [c, loaded.bars[c][loaded.bars[c].length - 1].c]))
  return NextResponse.json(
    {
      ok: true,
      phase,
      preset: DIAL_PRESETS[phase],
      coins: loaded.coins,
      feeds: loaded.feeds,
      limits,
      days: loaded.days,
      share: targetShare(phase, loaded.coins.length, limits.maxCoin),
      last,
      replay,
    },
    { headers },
  )
}
