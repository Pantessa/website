// The overview's data and its words (squad simplify, 2026-12-18).
//
// Pure: no React, no fetch. The page reads /api/dashboard/stats and hands the
// answer here; every row the two sides draw is decided by these functions, so
// the pins (scripts/simplify-dash-pins.ts) test the decisions without a page.
//
// The one rule for numbers: a block the stats route could not read is null,
// and its number is a dash. Nothing is invented and nothing reads as a zero
// it did not read.

import type { Stats } from '@/lib/dashboard-ui'
import { LINKS_STUDIO_HREF } from '@/lib/links-href'

export interface OverviewStats extends Stats {
  earn: {
    servers: { claimed: number; toClaim: number; firstToClaim: string | null; earnedUsd: number; earned30dUsd: number; calls: number } | null
    checkout: { merchant: boolean; name: string | null; paidOrders: number; paidUsd: number; paid30dUsd: number } | null
    links: { count: number; earnedUsd: number } | null
  } | null
  keys: { count: number; newestAt: string | null; lastUsedAt: string | null } | null
  answers: { planName: string; allowance: number; planLeft: number; bank: number } | null
}

export interface Row {
  id: string
  label: string
  /** The one number, already formatted; a dash when it could not be read. */
  value: string
  sub: string
  door: { href: string; label: string }
}

/** The missing-number mark (an em dash, written as an escape so the copy holds none). */
export const DASH = '\u2014'

export function money(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return DASH
  if (n > 0 && n < 0.01) return `$${n.toFixed(4)}`
  if (n >= 10_000) return `$${Math.round(n).toLocaleString('en-US')}`
  return `$${n.toFixed(2)}`
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** EARN: what came in. Checkout first (the product's centre), then servers, then links. */
export function earnRows(s: Pick<OverviewStats, 'earn'>): Row[] {
  const e = s.earn
  const c = e?.checkout ?? null
  const sv = e?.servers ?? null
  const l = e?.links ?? null

  const checkout: Row =
    c && c.merchant && c.paidOrders > 0
      ? {
          id: 'checkout',
          label: 'Checkout',
          value: money(c.paidUsd),
          sub: `${plural(c.paidOrders, 'paid order')} · ${money(c.paid30dUsd)} in 30 days`,
          door: { href: '/dashboard/checkout', label: 'Open Checkout' },
        }
      : {
          id: 'checkout',
          label: 'Checkout',
          value: c ? money(0) : DASH,
          sub: c?.merchant ? 'No paid orders yet. Send your first pay link.' : 'Get paid in USDC from what your buyers hold.',
          door: { href: '/dashboard/checkout', label: 'Take your first payment' },
        }

  const servers: Row = !sv
    ? { id: 'servers', label: 'MCP servers', value: DASH, sub: 'Could not read your servers.', door: { href: '/servers', label: 'Directory' } }
    : sv.toClaim > 0
      ? {
          id: 'servers',
          label: 'MCP servers',
          value: money(sv.earnedUsd),
          sub: `${plural(sv.toClaim, 'server')} paid to this wallet ${sv.toClaim === 1 ? 'is' : 'are'} not claimed yet.`,
          door: { href: `/servers/${encodeURIComponent(sv.firstToClaim ?? '')}`, label: 'Claim it' },
        }
      : sv.claimed > 0 || sv.calls > 0
        ? {
            id: 'servers',
            label: 'MCP servers',
            value: money(sv.earnedUsd),
            sub: `${plural(sv.claimed, 'claimed server')} · ${money(sv.earned30dUsd)} in 30 days`,
            door: { href: '/dashboard/receipts', label: 'Earnings' },
          }
        : {
            id: 'servers',
            label: 'MCP servers',
            value: money(0),
            sub: 'Run a paid MCP server? Claim it to see what it collects.',
            door: { href: '/servers', label: 'Find your server' },
          }

  const links: Row = !l
    ? { id: 'links', label: 'Links', value: DASH, sub: 'Could not read your links.', door: { href: LINKS_STUDIO_HREF, label: 'Your links' } }
    : {
        id: 'links',
        label: 'Links',
        value: money(l.earnedUsd),
        sub: l.count > 0 ? `What your ${plural(l.count, 'link')} earned you` : 'Share a link and earn on the trades it brings.',
        door: { href: LINKS_STUDIO_HREF, label: 'Your links' },
      }

  return [checkout, servers, links]
}

/** True when nothing has come in anywhere yet: the side shows its one start line. */
export function earnIsEmpty(s: Pick<OverviewStats, 'earn'>): boolean {
  const e = s.earn
  if (!e) return false
  return (e.checkout?.paidOrders ?? 0) === 0 && (e.servers?.earnedUsd ?? 0) === 0 && (e.servers?.toClaim ?? 0) === 0 && (e.links?.earnedUsd ?? 0) === 0
}

/** The 30-day spend: the sum of the stats route's daily series (read from the ledger). */
export function spent30d(s: Pick<OverviewStats, 'daily'>): number {
  return (s.daily ?? []).reduce((t, d) => t + (Number.isFinite(d.spent) ? d.spent : 0), 0)
}

/** SPEND: what went out. Agents through the key, then answers. The Freeze switch is its own control. */
export function spendRows(s: Pick<OverviewStats, 'keys' | 'answers' | 'kpis' | 'grant' | 'daily'>, personal: boolean): Row[] {
  const k = s.keys
  const today = s.grant?.spentTodayUsd ?? s.kpis?.spentTodayUsd ?? 0
  const agents: Row = !k
    ? { id: 'agents', label: 'Agents', value: DASH, sub: 'Could not read your key.', door: { href: '/dashboard/keys', label: 'API key' } }
    : k.count === 0
      ? {
          id: 'agents',
          label: 'Agents',
          value: money(spent30d(s)),
          sub: 'Make your secret key so your agents can record what they pay for.',
          door: { href: '/dashboard/keys', label: 'Create secret key' },
        }
      : {
          id: 'agents',
          label: 'Agents',
          value: money(spent30d(s)),
          sub: `${money(today)} today · 30 days through your key`,
          door: { href: '/dashboard/activity', label: 'Receipts' },
        }

  const rows = [agents]
  if (personal) {
    const a = s.answers
    rows.push(
      a
        ? {
            id: 'answers',
            label: 'Answers',
            value: (a.planLeft + a.bank).toLocaleString('en-US'),
            sub: `${a.planName} plan${a.allowance > 0 ? ` · ${a.planLeft.toLocaleString('en-US')} of ${a.allowance.toLocaleString('en-US')} left this month` : ''}${a.bank > 0 ? ` · ${a.bank.toLocaleString('en-US')} banked` : ''}`,
            door: { href: '/dashboard/plan', label: 'Plan' },
          }
        : { id: 'answers', label: 'Answers', value: DASH, sub: 'Could not read your balance.', door: { href: '/dashboard/plan', label: 'Plan' } },
    )
  }
  return rows
}

/** True when nothing has gone out and there is no key yet: the side shows its one start line. */
export function spendIsEmpty(s: Pick<OverviewStats, 'keys' | 'kpis'>): boolean {
  return (s.keys?.count ?? 1) === 0 && (s.kpis?.calls ?? 0) === 0
}

/** The last few receipts the ledger holds (settled first-class, refused ones marked). */
export function lastReceipts(s: Pick<OverviewStats, 'recent'>, n = 3): OverviewStats['recent'] {
  return (s.recent ?? []).slice(0, n)
}
