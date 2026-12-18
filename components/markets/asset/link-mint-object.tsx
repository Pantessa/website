'use client'

// The link as an object, and the one press that makes it yours (squad
// asset-page, lane share). Two surfaces draw it: the symbol page's LinkMint
// section and the chart's Share dialog, so the offer reads the same wherever
// a visitor meets it.
//
//   useLinkMint   the size, the sentence, the mint and the visitor's own link
//   LinkObject    the card: what a friend receives (mark, sentence, address, size)
//   LinkActions   ONE primary button before the mint; Copy and Post on X after
//
// Minting is an account action (engineering rule 6): the route wants a
// signed-in session, so a guest's button IS the unified sign-in door
// (CreateAccountButton, no redirect: the page stays put). Nothing here opens a
// wallet list, nothing signs in on its own, and nothing mints without a press.
// A mint costs nothing and sends no transaction: it is one row
// (app/api/intent-links POST), the sentence with an address.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Check, Copy, Link2 } from 'lucide-react'
import CreateAccountButton from '@/components/CreateAccountButton'
import { PantessaMark } from '@/components/Logo'
import TokenIcon from '@/components/TokenIcon'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { onRobinhoodChain, pairTicker, type ChartPair } from '@/lib/charts'
import { friendlyError } from '@/lib/friendly-error'
import { linkEyebrow } from '@/lib/intent-links'
import type { LinkRow } from '@/lib/intent-links-ui'
import { notifyLinksChanged } from '@/lib/links-changed'
import { LINKS_STUDIO_HREF } from '@/lib/links-href'
import { followOrderSize, useOrderSize } from '@/lib/order-size'
import { useSession } from '@/lib/session'
import { intentLinkXHref } from '@/lib/share-posts'
import { absoluteUrl } from '@/lib/site-url'
import { LINK_DEFAULT_USD, LINK_MEMO_KEY, dropLinkMemo, linkAskFor, linkSizesFor, linkUsdOf, memoSlugFor, plainLinkFor, readLinkMemo, writeLinkMemo } from './link-mint-rules'
import './link-mint.css'

export interface LinkMintState {
  symbol: string
  pair: ChartPair
  /** The sentence the link carries; null = this market gets no offer. */
  ask: string | null
  usd: number
  sizes: number[]
  pick: (usd: number) => void
  /** The visitor's own link for this sentence, once made (or remembered). */
  slug: string | null
  busy: boolean
  error: string | null
  /** True when the press needs the sign-in door first. */
  needsDoor: boolean
  mint: () => void
}

export function useLinkMint(symbol: string, pair: ChartPair): LinkMintState {
  const session = useSession()
  const self = useId()

  // The size follows the page's shared ticket size until it is picked here. A
  // pick here stays here: a link's size is not the visitor's own order.
  const shared = useOrderSize((s) => s.size)
  const followedUsd = linkUsdOf(followOrderSize(shared, symbol, self)?.usd)
  const [picked, setPicked] = useState<number | null>(null)
  useEffect(() => {
    setPicked(null)
  }, [followedUsd])
  const usd = picked ?? followedUsd ?? LINK_DEFAULT_USD
  const sizes = useMemo(() => linkSizesFor(followedUsd ?? LINK_DEFAULT_USD), [followedUsd])
  const ask = useMemo(() => linkAskFor(pair, usd), [pair, usd])

  // Links this browser made for this account: read after mount (the first
  // HTML is the offer, for everyone).
  const address = session.status === 'authed' ? session.address : null
  const [memo, setMemo] = useState<Record<string, string>>({})
  useEffect(() => {
    try {
      setMemo(readLinkMemo(window.localStorage.getItem(LINK_MEMO_KEY), address))
    } catch {
      setMemo({})
    }
  }, [address])

  // A remembered link is checked once against the visitor's live links (the
  // only read this makes on its own, and only when this browser remembers
  // one): a link retired in the studio is not shown as theirs.
  const remembered = memoSlugFor(memo, ask)
  const checked = useRef(new Set<string>())
  useEffect(() => {
    if (!address || !remembered || checked.current.has(remembered)) return
    checked.current.add(remembered)
    let alive = true
    void fetch('/api/intent-links', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ links?: LinkRow[] }>) : null))
      .then((d) => {
        if (!alive || !d || !Array.isArray(d.links) || d.links.some((l) => l.slug === remembered)) return
        setMemo((m) => Object.fromEntries(Object.entries(m).filter(([, v]) => v !== remembered)))
        try {
          window.localStorage.setItem(LINK_MEMO_KEY, dropLinkMemo(window.localStorage.getItem(LINK_MEMO_KEY), address, remembered))
        } catch {
          /* storage blocked */
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [address, remembered])

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A 401 from the mint itself, for a session the status still read as signed in.
  const [lapsed, setLapsed] = useState(false)
  useEffect(() => {
    if (session.status !== 'authed') setLapsed(false)
  }, [session.status])
  useEffect(() => {
    setError(null)
  }, [ask])

  const remember = useCallback(
    (forAsk: string, slug: string) => {
      checked.current.add(slug)
      setMemo((m) => ({ ...m, [forAsk.trim().toLowerCase()]: slug }))
      if (!address) return
      try {
        window.localStorage.setItem(LINK_MEMO_KEY, writeLinkMemo(window.localStorage.getItem(LINK_MEMO_KEY), address, forAsk, slug))
      } catch {
        /* storage blocked: the link still shows for this visit */
      }
    },
    [address],
  )

  const mint = useCallback(() => {
    if (busy || !ask) return
    setBusy(true)
    setError(null)
    void (async () => {
      try {
        // One read first: a visitor who already has this plain sentence as a
        // link gets THAT link back, never a second copy of it.
        try {
          const r = await fetch('/api/intent-links', { cache: 'no-store' })
          if (r.status === 401) {
            setLapsed(true)
            return
          }
          if (r.ok) {
            const d = (await r.json()) as { links?: LinkRow[] }
            const have = plainLinkFor(d.links, ask)
            if (have) {
              remember(ask, have)
              return
            }
          }
        } catch {
          /* the read failed: the mint below still answers */
        }
        const res = await fetch('/api/intent-links', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ask }),
        })
        const data = (await res.json().catch(() => ({}))) as { slug?: string; error?: string }
        if (res.status === 401) {
          setLapsed(true)
          return
        }
        if (!res.ok || !data.slug) {
          setError(data.error ?? `The link was not made (${res.status}). Try again.`)
          return
        }
        remember(ask, String(data.slug))
        notifyLinksChanged()
      } catch (e) {
        setError(friendlyError(e, 'The link was not made. Try again.'))
      } finally {
        setBusy(false)
      }
    })()
  }, [busy, ask, remember])

  return {
    symbol,
    pair,
    ask,
    usd,
    sizes,
    pick: setPicked,
    slug: remembered,
    busy,
    error,
    needsDoor: session.status !== 'authed' || lapsed,
    mint,
  }
}

/** The link's address as a person reads it: no scheme, no www. */
const shortUrl = (url: string) => url.replace(/^https?:\/\/(?:www\.)?/, '')

/** The card: what a friend receives. `compact` is the Share dialog's row. */
export function LinkObject({ link, compact = false }: { link: LinkMintState; compact?: boolean }) {
  const { pair, ask, usd, sizes, pick, slug } = link
  if (!ask) return null
  const markWhere = onRobinhoodChain(pair.source) ? { chain: 'Robinhood Chain' } : {}
  const url = slug ? absoluteUrl(`/i/${slug}`) : null
  return (
    <div className={`lmt-obj sk-card${compact ? ' lmt-obj--compact' : ''}${slug ? ' is-mine' : ''}`} data-link-object="" data-link-mine={slug ? '' : undefined}>
      <div className="lmt-obj__head">
        <span className="lmt-obj__brand">
          <PantessaMark size={compact ? 14 : 16} />
          <span className="lmt-obj__word">pantessa</span>
        </span>
        <span className="sk-label lmt-obj__eyebrow">{slug ? 'Your link' : linkEyebrow({ hasCreator: false }, '')}</span>
      </div>
      <p className="lmt-obj__ask">
        <TokenIcon symbol={pairTicker(pair)} size={compact ? 28 : 36} {...markWhere} />
        <span>{ask}</span>
      </p>
      <p className="lmt-obj__url sk-num" aria-live="polite">
        <Link2 className="h-3.5 w-3.5" aria-hidden />
        <span>{url ? shortUrl(url) : <>{shortUrl(absoluteUrl('/i/'))}<i aria-hidden>········</i></>}</span>
      </p>
      <div className="sk-seg lmt-obj__sizes" role="group" aria-label="The link's size">
        {sizes.map((s) => (
          <button key={s} type="button" aria-pressed={s === usd} onClick={() => pick(s)}>
            ${s}
          </button>
        ))}
      </div>
    </div>
  )
}

function XMark() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.66l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  )
}

/** One primary button before the mint; the link's own Copy and Post on X after. */
export function LinkActions({ link, block = false, quiet = false }: { link: LinkMintState; block?: boolean; quiet?: boolean }) {
  const session = useSession()
  const { ask, slug, busy, error, needsDoor, mint } = link
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    setCopied(false)
  }, [slug])
  if (!ask) return null
  // `quiet`: the surface already has its one filled action (the Share dialog), so this one is an outline.
  const btn = `sk-btn lmt-go${block ? ' lmt-go--block' : ''}${quiet ? ' lmt-go--quiet' : ''}`

  if (slug) {
    const url = absoluteUrl(`/i/${slug}`)
    const copy = () => {
      void navigator.clipboard
        .writeText(url)
        .then(() => setCopied(true))
        .catch(() => setCopied(false))
    }
    return (
      <div className="lmt-acts" data-link-actions="mine">
        <div className="lmt-acts__row">
          <button type="button" className={btn} onClick={copy}>
            {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
            {copied ? 'Copied' : 'Copy link'}
          </button>
          <a className={`sk-btn sk-btn--quiet lmt-go${block ? ' lmt-go--block' : ''}`} href={intentLinkXHref(ask, url)} target="_blank" rel="noopener noreferrer">
            <XMark /> Post on X
          </a>
        </div>
        <p className="lmt-fine">
          It is live now. Watch it or retire it in{' '}
          <Link href={LINKS_STUDIO_HREF} className="lmt-a">
            your links
          </Link>
          .
        </p>
      </div>
    )
  }

  return (
    <div className="lmt-acts" data-link-actions="offer">
      {needsDoor ? (
        embeddedEnabled ? (
          // Rule 6: the unified door, and no redirect. The page stays put.
          <CreateAccountButton className={btn} label="Sign in to make it yours" />
        ) : (
          <button type="button" className={btn} onClick={() => session.connectAndSignIn()}>
            Sign in to make it yours
          </button>
        )
      ) : (
        <button type="button" className={btn} onClick={mint} disabled={busy} data-link-mint="">
          {busy ? 'Making your link…' : 'Make it my link'}
        </button>
      )}
      {error && (
        <p className="lmt-fine lmt-fine--err" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
