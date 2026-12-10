'use client'

// How much to put in, for a card door that has no ask to size the buy to
// (2026-12-10): the watchlist rail's Fund your wallet card, the Apps page's
// first-run screen and the Wallet window. One-tap presets beside a typed
// amount. The amount is read with lib/onramp readFundAmount, the same bounds
// the session route clamps to, so the number shown is the number signed.

import { useState } from 'react'
import { FUND_AMOUNT_PRESETS, readFundAmount } from '@/lib/onramp'
import { cn } from '@/lib/utils'

export function useFundAmount(initial: number = FUND_AMOUNT_PRESETS[0]) {
  const [text, setText] = useState(String(initial))
  const read = readFundAmount(text)
  const usd = read && 'usd' in read ? read.usd : null
  const error = read && 'error' in read ? read.error : null
  return { text, setText, usd, error }
}

export type FundAmountState = ReturnType<typeof useFundAmount>

export default function FundAmount({
  amount,
  disabled,
  className,
  id = 'fund-amount',
}: {
  amount: FundAmountState
  disabled?: boolean
  className?: string
  id?: string
}) {
  const { text, setText, usd, error } = amount
  return (
    <div className={cn('min-w-0', className)} data-fund-amount="">
      <label htmlFor={id} className="block text-[11px] text-[color:var(--muted)]">
        How much?
      </label>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {FUND_AMOUNT_PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            disabled={disabled}
            aria-pressed={usd === p}
            data-fund-preset={p}
            onClick={() => setText(String(p))}
            className="fundamt__preset"
          >
            ${p}
          </button>
        ))}
        <span className="fundamt__field" data-invalid={error ? '' : undefined}>
          <span className="text-[color:var(--muted-2)]" aria-hidden>
            $
          </span>
          <input
            id={id}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            disabled={disabled}
            value={text}
            placeholder="Other"
            aria-invalid={!!error}
            onChange={(e) => setText(e.target.value.replace(/[^0-9.,$]/g, '').slice(0, 7))}
            className="ml-0.5 w-full min-w-0 bg-transparent tabular-nums text-[color:var(--fg)] outline-none placeholder:text-[color:var(--muted-2)]"
            data-fund-amount-input=""
          />
        </span>
      </div>
      {error && (
        <p className="mt-1.5 text-[11px] text-[color:var(--sell)]" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
