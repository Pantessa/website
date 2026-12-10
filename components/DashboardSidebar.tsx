'use client'

// The dashboard's left rail (Vercel-style): section links with active state.
// Pathname comes in as a prop, which keeps the markup static-render testable
// despite the wallet gate (effects don't run under renderToStaticMarkup).

import Link from 'next/link'
import { useEffect, useRef } from 'react'
import { LayoutDashboard, KeyRound, Bot, Activity, Building2, LineChart, MessageSquare, BookOpen, AlertTriangle, CreditCard, Globe, Palette, ScrollText, ShieldAlert, ShieldCheck, Users, Landmark, Inbox, Smartphone, Tag } from 'lucide-react'
import { isAdminAddress } from '@/lib/admin'

// Links-first order (Nate, 2026-07-22): App rides right under Overview,
// Intent links at the top of the product sections — the link rail is the
// product's front door. Guardian rides right below it (Nate, 2026-07-23).
// Slimmed 2026-07-23 (Nate): Servers moved to the site footer; Routing +
// Earnings retired from the rail (pages stay routable by URL).
export const DASH_SECTIONS = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, exact: true },
  // Post-pivot language: the chat IS the product ("App" was the App-mode-era
  // word). On desktop the spine also carries this door; this row keeps chat
  // reachable from the MOBILE drawer, where the spine doesn't render.
  { href: '/chat', label: 'Chat', icon: MessageSquare, exact: false },
  // Intent links is NOT here (2026-09-03, Nate): the link center is the
  // app's LINKS destination now (the spine's LINKS tab), not a dashboard
  // section. /dashboard/links redirects there. The dashboard is settings.
  // The creator page's own door (2026-08-27, Nate): customizing /l used to be
  // one row at the top of Intent links, which is where creators scrolled past
  // it. Sits with the rest of the account surfaces.
  { href: '/dashboard/customize', label: 'Customize page', icon: Palette, exact: false },
  { href: '/dashboard/guardian', label: 'Guardian', icon: ShieldCheck, exact: false },
  { href: '/dashboard/embeds', label: 'Embeds', icon: Globe, exact: false },
  { href: '/dashboard/agents', label: 'Agents', icon: Bot, exact: false },
  { href: '/dashboard/keys', label: 'API Keys', icon: KeyRound, exact: false },
  // The iPhone app pairs from its own page (squad ios-connect, 2026-11-30):
  // a QR and a code, and the list of phones on the account.
  { href: '/app/pair', label: 'iPhone app', icon: Smartphone, exact: false },
  { href: '/dashboard/plan', label: 'Usage', icon: CreditCard, exact: false },
  // PRICING (2026-12-10, Nate: "add pricing button to the settings nav"): the public /pricing page, so a plan is one press from billing.
  { href: '/pricing', label: 'Pricing', icon: Tag, exact: false },
  { href: '/dashboard/activity', label: 'Activity', icon: Activity, exact: false },
  { href: '/dashboard/org', label: 'Organization', icon: Building2, exact: false },
  { href: '/docs', label: 'Docs', icon: BookOpen, exact: false },
] as const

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

/** All sections visible to this wallet (admin rows appended on the allowlist). */
export function sectionsFor(address?: string | null) {
  return isAdminAddress(address) ? [...DASH_SECTIONS, ...ADMIN_SECTIONS] : DASH_SECTIONS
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

export default function DashboardSidebar({
  pathname,
  address,
  onNavigate,
}: {
  pathname: string
  address?: string | null
  /** Fired when a section link is tapped — the mobile drawer uses it to close. */
  onNavigate?: () => void
}) {
  const nav = useRef<HTMLElement>(null)
  // Keep the active section in view (harmless on the vertical rail; matters
  // when this list renders inside a scrollable mobile drawer).
  useEffect(() => {
    nav.current
      ?.querySelector('.is-on')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' as ScrollBehavior })
  }, [pathname])

  return (
    <nav className="dash__side" aria-label="Dashboard sections" ref={nav}>
      {sectionsFor(address).map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          onClick={onNavigate}
          className={`dash__link mono ${activeSectionHref(pathname, address) === href ? 'is-on' : ''}`}
        >
          <Icon width={15} height={15} />
          {label}
        </Link>
      ))}
    </nav>
  )
}
