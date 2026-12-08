'use client'

// The public desk log on /desk. The server draws the first read; this re-reads
// GET /api/desk/log once a minute while the tab is visible, so a trade that verifies while
// someone is looking lands without a reload.
//
// Every cell is text from a closed vocabulary or a number (lib/desk-public). Times are
// printed in UTC on the server and the client alike, so the two renders agree.

import { useEffect, useState } from 'react'
import type { PublicDeskRow } from '@/lib/desk-public'
import { DESK_LOG } from '@/app/desk/copy'

type Log = { rows: PublicDeskRow[]; count: number; verifiedUsd: number; windowDays: number; ok: boolean }

const REFRESH_MS = 60_000

const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function clean(v: unknown): Log | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Partial<Log>
  if (!Array.isArray(o.rows) || typeof o.count !== 'number' || typeof o.verifiedUsd !== 'number') return null
  return { rows: o.rows, count: o.count, verifiedUsd: o.verifiedUsd, windowDays: typeof o.windowDays === 'number' ? o.windowDays : 90, ok: o.ok !== false }
}

export default function DeskLogTable({ initial }: { initial: Log }) {
  const [log, setLog] = useState<Log>(initial)

  useEffect(() => {
    let dead = false
    const tick = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const res = await fetch('/api/desk/log', { cache: 'no-store' })
        const next = clean(await res.json())
        if (!dead && next) setLog(next)
      } catch {
        /* keep what is on screen */
      }
    }
    const id = setInterval(tick, REFRESH_MS)
    return () => {
      dead = true
      clearInterval(id)
    }
  }, [])

  if (!log.ok && log.rows.length === 0) {
    return (
      <div className="agd-log__empty" data-desk-log="failed">
        <p className="agd-log__emptytitle">{DESK_LOG.failed}</p>
      </div>
    )
  }

  if (log.rows.length === 0) {
    return (
      <div className="agd-log__empty" data-desk-log="empty">
        <p className="agd-log__emptytitle">{DESK_LOG.empty}</p>
        <p className="agd-log__emptysub">{DESK_LOG.emptySub}</p>
      </div>
    )
  }

  return (
    <div data-desk-log="rows">
      <p className="agd-log__tally mono">
        {log.count} verified {log.count === 1 ? 'trade' : 'trades'} · {usd(log.verifiedUsd)} · last {log.windowDays} days
      </p>
      <div className="agd-log__scroll">
        <table className="agd-log__table">
          <thead>
            <tr>
              <th>When</th>
              <th>Who signed</th>
              <th>What</th>
              <th>Where</th>
              <th className="agd-num">Verified</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {log.rows.map((r, i) => (
              <tr key={`${r.at}-${i}`}>
                <td className="mono">{when(r.at)}</td>
                <td>
                  {r.lane === 'agent' ? 'The agent’s key' : 'A person'}
                  {r.agent ? <span className="agd-log__agent mono"> · agent {r.agent.slice(0, 8)}</span> : null}
                </td>
                <td>
                  {r.action}
                  {r.venue ? <span className="agd-log__venue"> · {r.venue}</span> : null}
                </td>
                <td>{r.chain ?? '—'}</td>
                <td className="agd-num mono">{usd(r.usd)}</td>
                <td>
                  <span className="agd-log__state" data-stage={r.stage}>
                    {r.stage === 'settled' ? 'Settled' : 'Signed'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
