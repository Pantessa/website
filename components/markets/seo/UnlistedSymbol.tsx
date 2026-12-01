import Link from 'next/link'
import SpineLink from '@/components/SpineLink'
import { PantessaMark } from '@/components/Logo'
import { PERPS_HUB_PATH, STOCKS_HUB_PATH } from '@/lib/hub-seo'

// The 404 body for /t/<symbol> when no market here goes by that symbol
// (squad seo fix2, 2026-12-01). app/global-not-found.tsx renders it, inside the
// root layout, on the server: the text is in the HTML a crawler reads. The
// symbol arrives already checked (lib/asset-unlisted: A–Z 0–9, twelve at
// most, never a symbol any table knows); null prints "that symbol". Same
// look as the site's own 404 (app/not-found.tsx).

const chip =
  'inline-flex items-center gap-2 px-4 min-h-[44px] rounded-full border bg-[var(--surf-1)] text-[length:var(--fs-md)] font-medium text-[color:var(--fg)] hover:border-[var(--accent)] transition-colors'

export default function UnlistedSymbol({ symbol }: { symbol: string | null }) {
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
          {/* /markets is the app's own board (a public app page): a SpineLink, as every door into the shell from outside it. */}
          <SpineLink href="/markets" className={`${chip} border-[var(--accent)] tint-bg-accent-10`}>
            All markets
          </SpineLink>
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
