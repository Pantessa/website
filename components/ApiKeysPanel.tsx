'use client'

// The account's ONE secret API key (`yf_`), squad simplify 2026-12-18.
//
// No key yet: "Create secret key". A key: its prefix, when it was made and
// last used, and "Roll key" (a new secret over the same row, the old one stops
// at once) behind a plain confirm. The secret shows exactly once: the server
// keeps only its sha256.
//
// Accounts that made several keys before this change keep them: the newest is
// the key, the rest sit under "Older keys" with their last use and Revoke only.
// They still authenticate until revoked. Per-key budgets and pauses are no
// longer shown (the API still accepts them); the account Freeze on the
// overview is the one switch.

import { analytics } from '@/lib/analytics'
import { useCallback, useEffect, useState } from 'react'
import { Copy, Check, KeyRound, RefreshCw, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useToast } from '@/lib/toast'
import { splitKeys } from '@/lib/api-keys-rules'
import Button from '@/components/Button'

interface ApiKeyRow {
  id: string
  label: string
  prefix: string
  paused?: boolean
  perDayUsd?: number | null
  lastUsedAt: string | null
  createdAt: string
}

function fmtDate(iso: string | null): string {
  if (!iso) return 'never'
  const d = new Date(iso)
  return isNaN(d.getTime()) ? 'never' : d.toLocaleDateString()
}

/** What the key does, in the order the page says it. */
export const KEY_USES = [
  'Make Checkout orders and pay links.',
  'Read your account.',
  'Let your agents record what they spend.',
] as const

export default function ApiKeysPanel({
  orgId,
}: {
  /** Org scope: the org's key (create and roll are admin only, checked by the server). */
  orgId?: string | null
}) {
  const { toast } = useToast()
  const [keys, setKeys] = useState<ApiKeyRow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [revealed, setRevealed] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirmRoll, setConfirmRoll] = useState(false)
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/keys${orgId ? `?org=${orgId}` : ''}`, { cache: 'no-store' })
      setKeys(res.ok ? await res.json() : [])
    } catch {
      setKeys([])
    }
  }, [orgId])

  useEffect(() => {
    void load()
  }, [load])

  const { current, older } = splitKeys(keys ?? [])

  const make = async (rotate: boolean) => {
    setBusy(true)
    setError('')
    setConfirmRoll(false)
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orgId: orgId || undefined, rotate: rotate || undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not make the key.')
      setRevealed(data.secret)
      setCopied(false)
      if (!rotate) analytics.apiKeyMinted()
      await load()
      toast(rotate ? 'Key rolled. Copy the new secret now.' : 'Key created. Copy the secret now.', 'success')
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not make the key.'
      setError(msg)
      toast(msg, 'error')
    } finally {
      setBusy(false)
    }
  }

  const copySecret = async () => {
    if (!revealed) return
    try {
      await navigator.clipboard.writeText(revealed)
      setCopied(true)
    } catch {
      /* clipboard unavailable: the secret is selectable below */
    }
  }

  const revoke = async (id: string) => {
    if (confirmRevoke !== id) {
      setConfirmRevoke(id)
      return
    }
    setConfirmRevoke(null)
    setKeys((prev) => prev?.filter((k) => k.id !== id) ?? prev) // optimistic
    try {
      const res = await fetch(`/api/keys/${id}`, { method: 'DELETE' })
      toast(res.ok ? 'Older key revoked.' : `Could not revoke the key (${res.status}).`, res.ok ? 'success' : 'error')
    } catch {
      toast('Could not revoke the key. Network error.', 'error')
    } finally {
      void load()
    }
  }

  return (
    <div className="rounded-2xl border border-[var(--line)] bg-[var(--surf-1)] p-4 mb-6" data-api-key-card>
      <h2 className="text-sm font-semibold text-[color:var(--fg)]">Your secret key</h2>
      <p className="text-xs text-[color:var(--muted)] mt-1">One key for this account. It lets you:</p>
      <ol className="mt-2 mb-3 space-y-1 text-xs text-[color:var(--muted)] list-decimal list-inside">
        {KEY_USES.map((u) => (
          <li key={u}>{u}</li>
        ))}
      </ol>

      {/* The new secret, shown once */}
      {revealed && (
        <div className="my-3 rounded-xl border tint-border-accent-40 tint-bg-accent-8 p-3" data-key-reveal>
          <p className="text-xs text-[color:var(--fg)] font-medium">
            Copy it now. You won&apos;t see it again.
          </p>
          <div className="flex items-center gap-2 mt-2">
            <code className="flex-1 min-w-0 text-[length:var(--fs-xs)] mono text-[color:var(--fg)] bg-black/40 rounded-lg px-2.5 py-2 break-all select-all">
              {revealed}
            </code>
            <button
              onClick={copySecret}
              className="flex-shrink-0 flex items-center gap-1.5 text-xs font-medium px-3 py-2 max-lg:min-h-10 rounded-lg bg-[var(--fg)] text-zinc-950 hover:bg-zinc-200 transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <button
            onClick={() => setRevealed(null)}
            className="mt-2 text-[length:var(--fs-xs)] text-[color:var(--muted)] hover:text-[color:var(--fg)] transition-colors underline underline-offset-2 decoration-dotted"
          >
            I&apos;ve saved it
          </button>
        </div>
      )}

      {!keys ? (
        <p className="text-xs text-[color:var(--muted-2)] py-4">Loading your key…</p>
      ) : !current ? (
        <div className="flex flex-wrap items-center gap-3 mt-2">
          <Button variant="primary" onClick={() => void make(false)} loading={busy} icon={KeyRound}>
            Create secret key
          </Button>
          <span className="text-[length:var(--fs-xs)] text-[color:var(--muted-2)]">
            The secret shows once. Keep it on your server, never in a browser.
          </span>
        </div>
      ) : (
        <div className="mt-2 rounded-xl border border-[var(--line)] bg-black/20 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="mono text-[length:var(--fs-xs)] text-[color:var(--fg)]">{current.prefix}…</span>
            <span className="text-[length:var(--fs-xs)] text-[color:var(--muted-2)] flex-1 min-w-0">
              Made {fmtDate(current.createdAt)} · Last used {fmtDate(current.lastUsedAt)}
            </span>
            {!confirmRoll && (
              <Button variant="secondary" size="sm" onClick={() => setConfirmRoll(true)} loading={busy} icon={RefreshCw}>
                Roll key
              </Button>
            )}
          </div>
          {(current.paused || current.perDayUsd != null) && (
            <p className="mt-2 text-[length:var(--fs-xs)] text-[color:var(--muted)]">
              {current.paused ? 'This key was paused on an older page, so it does not work right now.' : 'This key carries a daily budget set on an older page.'}{' '}
              Rolling the key clears it.
            </p>
          )}
          {confirmRoll && (
            <div className="mt-3 flex flex-wrap items-center gap-2" data-roll-confirm>
              <p className="text-xs text-[color:var(--fg)] w-full">
                Rolling makes a new key and stops this one now. Anything that uses it will need the new key.
              </p>
              <Button variant="primary" size="sm" onClick={() => void make(true)} loading={busy}>
                Roll key
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setConfirmRoll(false)}>
                Cancel
              </Button>
            </div>
          )}
        </div>
      )}
      {error && <p className="text-[length:var(--fs-xs)] text-red-400 mt-2" role="alert">{error}</p>}

      {older.length > 0 && (
        <div className="mt-5" data-older-keys>
          <h3 className="text-xs font-semibold text-[color:var(--fg)]">Older keys</h3>
          <p className="text-[length:var(--fs-xs)] text-[color:var(--muted-2)] mt-0.5">
            Made before one key per account. They still work until you revoke them.
          </p>
          <ul className="mt-2 space-y-1.5">
            {older.map((k) => (
              <li
                key={k.id}
                className="flex items-center gap-3 px-3 py-2 rounded-xl border border-[var(--line)] bg-black/20"
              >
                <span className="mono text-[length:var(--fs-xs)] text-[color:var(--fg)] flex-shrink-0">{k.prefix}…</span>
                <span className="text-[length:var(--fs-xs)] text-[color:var(--muted-2)] truncate flex-1 min-w-0">
                  Last used {fmtDate(k.lastUsedAt)}
                </span>
                <button
                  onClick={() => void revoke(k.id)}
                  onBlur={() => setConfirmRevoke((c) => (c === k.id ? null : c))}
                  className={cn(
                    'flex-shrink-0 flex items-center gap-1 text-[length:var(--fs-xs)] px-2 py-1 max-lg:min-h-10 rounded-md transition-colors',
                    confirmRevoke === k.id
                      ? 'bg-red-500/15 text-red-400 border border-red-500/30'
                      : 'text-[color:var(--muted-2)] hover:text-red-400',
                  )}
                >
                  <Trash2 className="w-3 h-3" />
                  {confirmRevoke === k.id ? 'Confirm revoke' : 'Revoke'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
