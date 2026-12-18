'use client'

// The dashboard's left rail (Vercel-style): section links with active state.
// Pathname comes in as a prop, which keeps the markup static-render testable
// despite the wallet gate (effects don't run under renderToStaticMarkup).

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { LayoutDashboard, KeyRound, Activity, Building2, LineChart, MessageSquare, BookOpen, AlertTriangle, CreditCard, Globe, Palette, ScrollText, ShieldAlert, ShieldCheck, Landmark, Inbox, Smartphone, Tag, ShoppingBag, ChevronRight } from 'lucide-react'
import { isAdminAddress } from '@/lib/admin'

// The settings rail (squad simplify, 2026-12-18; Nate: "simplify the settings
// page"). Checkout is the centre and the account has ONE secret key, so the
// rail says that first: Overview · Checkout · API key · Usage · Activity ·
// iPhone app · Docs. Everything else sits behind one quiet "More" disclosure
// (MORE_SECTIONS), closed unless the page you are on is inside it. Chat rides
// only in the phone drawer (CHAT_SECTION), where the spine does not render.
// The pages that left the rail earlier still answer by URL: /dashboard/agents
// redirects to the overview (lane keys), /dashboard/servers to /servers,
// /dashboard/routing to /dashboard/activity, /dashboard/users to Growth.
export const DASH_SECTIONS = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/dashboard/checkout', label: 'Checkout', icon: ShoppingBag, exact: false },
  { href: '/dashboard/keys', label: 'API key', icon: KeyRound, exact: false },
  { href: '/dashboard/plan', label: 'Usage', icon: CreditCard, exact: false },
  { href: '/dashboard/activity', label: 'Activity', icon: Activity, exact: false },
  // The iPhone app pairs from its own page (squad ios-connect, 2026-11-30):
  // a QR and a code, and the list of phones on the account.
  { href: '/app/pair', label: 'iPhone app', icon: Smartphone, exact: false },
  { href: '/docs', label: 'Docs', icon: BookOpen, exact: false },
] as const

/** Behind the "More" disclosure: kept, reachable, out of the way. */
export const MORE_SECTIONS = [
  { href: '/dashboard/embeds', label: 'Embeds', icon: Globe, exact: false },
  { href: '/dashboard/guardian', label: 'Guardian', icon: ShieldCheck, exact: false },
  // The creator page's own door (2026-08-27, Nate).
  { href: '/dashboard/customize', label: 'Customize page', icon: Palette, exact: false },
  { href: '/dashboard/org', label: 'Organization', icon: Building2, exact: false },
  // PRICING (2026-12-10, Nate: "add pricing button to the settings nav"): the public /pricing page.
  { href: '/pricing', label: 'Pricing', icon: Tag, exact: false },
] as const

/** The phone drawer's door back to chat (the spine carries it on desktop). */
export const CHAT_SECTION = { href: '/chat', label: 'Chat', icon: MessageSquare, exact: false } as const

// Admin-only sections, appended when the connected wallet is on the allowlist
// (server-enforced by each page; this is just nav visibility). Incidents =
// /incidents (the self-heal logs); admins only, page 404s for everyone else.
const ADMIN_SECTIONS = [
  // The go-to-market books (was Adoption) — /dashboard/users redirects here.
  { href: '/dashboard/admin', label: 'Growth', icon: LineChart, exact: false },
  // The agent desk's log (squad agent-desk 2026-09-23): one row per brokered intent, leg by
  // leg. Sits under Growth, whose Desk section is the summary of this page.
  { href: '/dashboard/admin/desk', label: 'Desk log', icon: ScrollText, exact: false },
  { href: '/dashboard/treasury', label: 'Treasury', icon: Landmark, exact: false },
  { href: '/dashboard/failures', label: 'Failures', icon: ShieldAlert, exact: false },
  // The MCP admission queue (lib/mcp-review.ts). Non-admin reviewer wallets
  // (MCP_REVIEWER_WALLETS) reach it by URL — the page self-gates server-side.
  { href: '/dashboard/mcp-requests', label: 'MCP requests', icon: Inbox, exact: false },
  { href: '/incidents', label: 'Incidents', icon: AlertTriangle, exact: false },
] as const

export function isSectionActive(pathname: string, href: string, exact: boolean): boolean {
  return exact ? pathname === href : pathname.startsWith(href)
}

/** The ONE section a path lights: the most specific match, so a child row (Desk log under
 *  Growth) never lights its parent as well. */
export function activeSectionHref(pathname: string, address?: string | null): string | null {
  return (
    sectionsFor(address)
      .filter((s) => isSectionActive(pathname, s.href, s.exact))
      .sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null
  )
}

type Section = { href: string; label: string; icon: typeof LayoutDashboard; exact: boolean }

/** Admin rows for this wallet (none off the allowlist). */
function adminFor(address?: string | null): readonly Section[] {
  return isAdminAddress(address) ? ADMIN_SECTIONS : []
}

/** All sections visible to this wallet: the rail, the More rows, then the
 *  admin rows on the allowlist. The active-row and label lookups read this. */
export function sectionsFor(address?: string | null): Section[] {
  return [...DASH_SECTIONS, ...MORE_SECTIONS, ...adminFor(address)]
}

/** True when the page you are on is one of the More rows: the disclosure opens. */
export function isInMore(pathname: string, address?: string | null): boolean {
  const on = activeSectionHref(pathname, address)
  return MORE_SECTIONS.some((s) => s.href === on)
}

/**
 * The label of the section the current path sits under — used by the mobile
 * bar so "you are here" is always legible (the old horizontal-scroll row
 * buried it). Picks the most specific match (longest matching href).
 */
export function currentSectionLabel(pathname: string, address?: string | null): string {
  const match = sectionsFor(address)
    .filter((s) => isSectionActive(pathname, s.href, s.exact))
    .sort((a, b) => b.href.length - a.href.length)[0]
  return match?.label ?? 'Dashboard'
}

function RailLink({ s, on, onNavigate }: { s: Section; on: boolean; onNavigate?: () => void }) {
  const Icon = s.icon
  return (
    <Link href={s.href} onClick={onNavigate} className={`dash__link mono ${on ? 'is-on' : ''}`} aria-current={on ? 'page' : undefined}>
      <Icon width={15} height={15} />
      {s.label}
    </Link>
  )
}

export default function DashboardSidebar({
  pathname,
  address,
  onNavigate,
  withChat = false,
}: {
  pathname: string
  address?: string | null
  /** Fired when a section link is tapped — the mobile drawer uses it to close. */
  onNavigate?: () => void
  /** The phone drawer adds the Chat row (the spine carries chat on desktop). */
  withChat?: boolean
}) {
  const nav = useRef<HTMLElement>(null)
  const on = activeSectionHref(pathname, address)
  const inMore = isInMore(pathname, address)
  // Closed by default; open when the page is inside it, and it follows a
  // navigation INTO it (a press can still close it there).
  const [moreOpen, setMoreOpen] = useState(inMore)
  useEffect(() => {
    if (inMore) setMoreOpen(true)
  }, [inMore])

  // Keep the active section in view (harmless on the vertical rail; matters
  // when this list renders inside a scrollable mobile drawer).
  useEffect(() => {
    nav.current
      ?.querySelector('.is-on')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' as ScrollBehavior })
  }, [pathname])

  const admin = adminFor(address)
  return (
    <nav className="dash__side" aria-label="Dashboard sections" ref={nav}>
      {DASH_SECTIONS.map((s) => (
        <RailLink key={s.href} s={s} on={on === s.href} onNavigate={onNavigate} />
      ))}
      {withChat && <RailLink s={CHAT_SECTION} on={false} onNavigate={onNavigate} />}
      <button
        type="button"
        // Folded shut over the page you are on: the More row lights in its place.
        className={`dash__link mono w-full text-left ${inMore && !moreOpen ? 'is-on' : ''}`}
        aria-expanded={moreOpen}
        onClick={() => setMoreOpen((o) => !o)}
        data-dash-more
      >
        <ChevronRight
          width={15}
          height={15}
          aria-hidden
          className="transition-transform"
          style={{ transform: moreOpen ? 'rotate(90deg)' : undefined }}
        />
        More
      </button>
      {moreOpen && (
        <div id="dash-more" className="flex flex-col gap-[2px] pl-3">
          {MORE_SECTIONS.map((s) => (
            <RailLink key={s.href} s={s} on={on === s.href} onNavigate={onNavigate} />
          ))}
        </div>
      )}
      {admin.length > 0 && (
        <div className="flex flex-col gap-[2px] mt-3 pt-3 border-t border-[var(--line)]">
          {admin.map((s) => (
            <RailLink key={s.href} s={s} on={on === s.href} onNavigate={onNavigate} />
          ))}
        </div>
      )}
    </nav>
  )
}
