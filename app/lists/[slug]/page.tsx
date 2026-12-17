import type { Metadata } from 'next'
import SpineLink from '@/components/SpineLink'
import { notFound } from 'next/navigation'
import Footer from '@/components/Footer'
import TokenIcon from '@/components/TokenIcon'
import FollowListButton from '@/components/markets/watchlist/FollowListButton'
import { chartPairFor, isLookOnlyPair, onRobinhoodChain } from '@/lib/charts'
import { readQuotes } from '@/lib/quotes'
import { fmtSymbolPrice, sectionedRows, symbolName } from '@/lib/watchlists'
import { publicWatchlistBySlug } from '@/lib/watchlists-store'
import ShareActions from '@/components/ShareActions'
import { listPost } from '@/lib/share-posts'
import { absoluteUrl } from '@/lib/site-url'
import { MARKETS_HREF } from '@/lib/markets'

// /lists/<slug> — a shared watchlist as a social object (BUSINESS-MODEL
// §4: shareable, followable, forkable, free). Server-rendered with live
// quotes; every row links to its symbol page and carries a Buy chip that
// PREFILLS chat (a URL never fires a turn). The read fences BOTH is_public
// and NOT is_internal (lib/watchlists-store publicWatchlistBySlug) — a
// harness list can never be a page here. `/w/` is the wallet briefing;
// lists live at `/lists/`.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params
  const list = await publicWatchlistBySlug(slug).catch(() => null)
  if (!list) return { title: 'List not found — Pantessa' }
  const title = `${list.name} — a Pantessa watchlist`
  const description = `${list.symbols.length} symbols: ${list.symbols.slice(0, 8).join(', ')}${list.symbols.length > 8 ? '…' : ''}. Live quotes, and every row trades from one sentence — your wallet signs.`
  return {
    title,
    description,
    alternates: { canonical: absoluteUrl(`/lists/${list.slug ?? slug}`) },
    openGraph: { title, description, url: absoluteUrl(`/lists/${list.slug ?? slug}`), type: 'website' },
    twitter: { card: 'summary_large_image', title, description },
  }
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

export default async function PublicListPage({ params }: Params) {
  const { slug } = await params
  const list = await publicWatchlistBySlug(slug).catch(() => null)
  if (!list) notFound()
  const { quotes } = await readQuotes(list.symbols).catch(() => ({ quotes: {} as Record<string, never> }))
  const groups = sectionedRows(list)
  return (
    <>
      <main className="x-main">
        <div className="lists">
          <div className="lists__eyebrow mono">Public watchlist{list.forkOf ? ` · followed from /lists/${list.forkOf}` : ''}</div>
          <h1 className="lists__title">{list.name}</h1>
          <div className="lists__meta">
            <span className="mono">{list.symbols.length} symbols</span>
            <span className="mono">{list.followers} following</span>
            <span className="mono" title={list.owner ?? ''}>by {list.owner ? short(list.owner) : 'guest'}</span>
            <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {/* Pass it on: the phone's share sheet, or copy / the pre-written post. */}
              <ShareActions post={listPost({ slug: list.slug ?? slug, name: list.name, symbols: list.symbols })} variant="pill" surface="lists" />
              <FollowListButton slug={slug} owner={list.owner ?? ''} />
            </span>
          </div>
          <div className="lists__table">
            {groups.map((g) => (
              <div key={g.name ?? '__tail'}>
                {/* The tail is named once anything above it is, or its rows
                    read as the section before them (lib/watchlists). */}
                {(g.name ?? (groups.length > 1 ? 'Other' : null)) && <div className="lists__section">{g.name ?? 'Other'}</div>}
                {g.symbols.map((sym) => {
                  const q = quotes[sym]
                  const pair = chartPairFor(sym)
                  const cls = q ? (q.chgPct > 0 ? ' lists__chg--up' : q.chgPct < 0 ? ' lists__chg--down' : '') : ''
                  return (
                    <SpineLink key={sym} href={`/t/${sym}`} className="lists__row" data-symbol={sym}>
                      <TokenIcon symbol={sym} size={22} {...(onRobinhoodChain(pair?.source) ? { chain: 'Robinhood Chain' } : {})} />
                      <span className="min-w-0">
                        <span className="lists__sym">{sym}</span>
                        <span className="lists__name">{pair ? symbolName(sym) : 'no chart yet'}</span>
                      </span>
                      <span className="lists__last">{q ? fmtSymbolPrice(sym, q.last) : '—'}</span>
                      <span className={`lists__chg${cls}`}>{q ? `${q.chgPct > 0 ? '+' : ''}${q.chgPct.toFixed(2)}%` : ''}</span>
                      {/* A look-only index (lib/charts isLookOnlyPair) is watched, never bought: its row wears no buy chip. */}
                      {!isLookOnlyPair(pair) && (
                        <span className="wl__chip wl__chip--accent" title="prefills chat · you send it">
                          Buy $10
                        </span>
                      )}
                    </SpineLink>
                  )
                })}
              </div>
            ))}
            {list.symbols.length === 0 && <div className="lists__row">This list is empty.</div>}
          </div>
          <p className="lists__foot">
            Follow copies these symbols into your own lists — unlimited lists, tickers and alerts, free at every tier.
            Every row opens its live chart; a Buy chip prefills one sentence in chat, and nothing moves until your wallet signs.{' '}
            <SpineLink href={MARKETS_HREF} className="wl__link">
              Markets →
            </SpineLink>
          </p>
        </div>
      </main>
      <Footer />
    </>
  )
}
