import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Link from 'next/link'
import SpineLink from '@/components/SpineLink'
import { PantessaMark } from '@/components/Logo'
import { UNLISTED_HEADER, unlistedFromHeader } from '@/lib/asset-unlisted'
import { PERPS_HUB_PATH, STOCKS_HUB_PATH } from '@/lib/hub-seo'

// The site-wide 404. Without this file Next renders its own unstyled
// "404 | This page could not be found." — no nav, no brand, no way on —
// which on a money product reads as "is this broken?". Retired intent
// links never reach here — /i/[slug] renders LinkRetired with the reason
// itself; this page is for slugs and routes that never existed.

//
// An asset address nothing lists (`/t/ZZZZNOTREAL`) lands here too (squad seo
// fix2, 2026-12-01): proxy.ts rewrites it to an address no route matches, so
// this page renders on the server inside the site's theme with a 404, and
// hands the symbol over in a request header (lib/asset-unlisted). The header
// is printed only as A–Z 0–9 (twelve at most) and never for a symbol any
// table here knows; anything else reads "that symbol".

async function unlisted(): Promise<{ symbol: string | null } | null> {
  return unlistedFromHeader((await headers()).get(UNLISTED_HEADER))
}

export async function generateMetadata(): Promise<Metadata> {
  const u = await unlisted()
  if (!u) return { title: 'Page not found · Pantessa', robots: { index: false, follow: false } }
  return { title: { absolute: u.symbol ? `${u.symbol} is not listed | Pantessa` : 'Not found | Pantessa' }, robots: { index: false, follow: true } }
}

const chip =
  'inline-flex items-center gap-2 px-4 min-h-[44px] rounded-full border bg-[var(--surf-1)] text-[length:var(--fs-md)] font-medium text-[color:var(--fg)] hover:border-[var(--accent)] transition-colors'

export default async function NotFound() {
  const u = await unlisted()
  if (u) return <UnlistedSymbol symbol={u.symbol} />
  return (
    <main className="x-main">
      <div className="max-w-xl mx-auto px-4 max-sm:px-0 py-24 max-sm:py-14">
        <div className="flex items-center gap-2 mb-8">
          <PantessaMark size={15} />
          <span className="mono text-[length:var(--fs-xs)] uppercase tracking-widest text-[color:var(--muted-2)]">404 · not found</span>
        </div>
        <h1
          className="text-[clamp(1.6rem,4vw,2.4rem)] leading-tight font-medium text-[color:var(--fg)] [text-wrap:balance]"
          style={{ fontFamily: 'var(--font-serif)' }}
        >
          There’s nothing at this address.
        </h1>
        <p className="mt-4 text-[14px] leading-relaxed text-[color:var(--muted)] max-w-md">
          The page may have moved, or the link you followed is missing a character. Nothing ran and nothing was
          signed by opening it.
        </p>
        <div className="mt-8 flex flex-wrap gap-2">
          <Link href="/" className={`${chip} border-[var(--accent)] tint-bg-accent-10`}>
            Home
          </Link>
          <SpineLink href="/chat" className={`${chip} border-[var(--line)]`}>
            Open the app
          </SpineLink>
          <Link href="/links" className={`${chip} border-[var(--line)]`}>
            Intent links
          </Link>
          <Link href="/docs" className={`${chip} border-[var(--line)]`}>
            Docs
          </Link>
        </div>
      </div>
    </main>
  )
}

/** The 404 for /t/<symbol> when no market here goes by that symbol. */
function UnlistedSymbol({ symbol }: { symbol: string | null }) {
  const what = symbol ?? 'that symbol'
  return (
    <main className="x-main" data-unlisted={symbol ?? ''}>
      <div className="max-w-xl mx-auto px-4 max-sm:px-0 py-24 max-sm:py-14">
        <div className="flex items-center gap-2 mb-8">
          <PantessaMark size={15} />
          <span className="mono text-[length:var(--fs-xs)] uppercase tracking-widest text-[color:var(--muted-2)]">404 · not listed</span>
        </div>
        <h1
          className="text-[clamp(1.6rem,4vw,2.4rem)] leading-tight font-medium text-[color:var(--fg)] [text-wrap:balance]"
          style={{ fontFamily: 'var(--font-serif)' }}
        >
          We don’t list {what}.
        </h1>
        <p className="mt-4 text-[14px] leading-relaxed text-[color:var(--muted)] max-w-md">
          No coin, stock token, perp or index on Pantessa goes by {what}. The ticker may be spelled another way, or the
          market may not be listed here. Nothing ran and nothing was signed by opening this page.
        </p>
        <div className="mt-8 flex flex-wrap gap-2">
          <Link href="/markets" className={`${chip} border-[var(--accent)] tint-bg-accent-10`}>
            All markets
          </Link>
          <Link href={STOCKS_HUB_PATH} className={`${chip} border-[var(--line)]`}>
            Stock tokens
          </Link>
          <Link href={PERPS_HUB_PATH} className={`${chip} border-[var(--line)]`}>
            Perps
          </Link>
        </div>
      </div>
    </main>
  )
}
