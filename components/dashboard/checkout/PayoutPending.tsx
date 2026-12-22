'use client'

// A payout address change that is WAITING (lib/checkout/change-spec): what the store pays now, what it would change
// to, when, and one button that cancels it. Drawn at the top of the store's page for as long as the server says a
// change is waiting. The cancel is the server's (PATCH /api/checkout/merchant { cancelPayoutChange: true }): it needs
// no signature, because it keeps the address the store already pays.

import { useState } from 'react'
import type { Merchant, PendingPayout } from './types'
import { SETTINGS, whenText } from './SetupWords'

export default function PayoutPending({ merchant: m, pending, onChanged }: { merchant: Merchant; pending: PendingPayout; onChanged: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const cancel = async () => {
    setBusy(true)
    setFailed(null)
    try {
      const res = await fetch('/api/checkout/merchant', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cancelPayoutChange: true }) })
      if (!res.ok) setFailed(SETTINGS.failed)
      else await onChanged()
    } catch {
      setFailed(SETTINGS.offline)
    }
    setBusy(false)
  }

  return (
    <div className="ckd-note ckd-note--hot" role="status" data-cko-payout-pending>
      <p><strong>{SETTINGS.pendingTitle}</strong></p>
      <dl className="ckd-pair" style={{ margin: '10px 0' }}>
        <dt>{SETTINGS.pendingNow}</dt>
        <dd>{m.payoutAddress}</dd>
        <dt>{SETTINGS.pendingTo}</dt>
        <dd data-cko-payout-pending-to>{pending.address}</dd>
        <dt>{SETTINGS.pendingWhen}</dt>
        <dd data-cko-payout-pending-when>{whenText(pending.effectiveAt)}</dd>
      </dl>
      <p>{SETTINGS.pendingWhat}</p>
      <p>{pending.notified ? SETTINGS.pendingMailed : SETTINGS.pendingNotMailed}</p>
      <div className="ckd-note__act">
        <button type="button" className="ckd-btn ckd-btn--sm" disabled={busy} onClick={() => void cancel()} data-cko-payout-cancel>{SETTINGS.pendingCancel}</button>
      </div>
      {failed ? <p className="ckd-says" data-tone="bad" role="alert">{failed}</p> : null}
    </div>
  )
}
