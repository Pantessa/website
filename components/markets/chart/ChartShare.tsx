'use client'

// Share this chart — the dialog behind the chart's Share button.
//
// Two things leave from here:
//   · THE PICTURE  the chart with its drawings, a header (symbol, frame,
//     price, the UTC minute) and the Pantessa watermark (lib/chart-share).
//     Copy it, save it, or hand it to the phone's share sheet.
//   · THE CALL     for a signed-in wallet, the drawings publish as a post and
//     get a public page (/c/<id>) that stamps the time and the tape's price
//     and shows the author's verified fills. X cannot take an image from a
//     link, so the post on X carries the call's page and X draws its card.
//
// A third thing since 2026-12-08 (squad asset-page): THE TRADE as the sharer's
// own intent link, drawn as the same card the symbol page's LinkMint draws
// (components/markets/asset/link-mint-object). One filled action in the
// dialog (Post on X); the rest are quiet. With no drawings the publishing
// words wait behind one press. On a phone the dialog is a bottom sheet.
//
// "Post on X" from a signed-in wallet IS the publish: one press posts the
// lines, then opens X on the post's own page, so the card X draws shows the
// lines and the link lands where people can reply. The tab is opened inside
// the click and pointed at X once the post exists (a window opened after an
// await is a blocked popup in Safari). The picture is put on the clipboard on
// the same press, for anyone who wants the full-size image in the post too.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Copy, Download, ExternalLink, Link2, Share2, X } from 'lucide-react'
import CreateAccountButton from '@/components/CreateAccountButton'
import { useSession } from '@/lib/session'
import Link from 'next/link'
import { CHART_TFS, chartPairFor, type ChartPair, type ChartTf } from '@/lib/charts'
import { LinkActions, LinkObject, useLinkMint } from '@/components/markets/asset/link-mint-object'
import { LINK_EARN_LINE, LINK_FREE_LINE } from '@/components/markets/asset/link-mint-rules'
import type { ChartLine, ChartState } from '@/lib/chart-state'
import { canvasToBlob, shareFileName } from '@/lib/chart-share'
import { autoCallTitle, callTweetHref, callUrl, chartTweetHref, fmtCallTime } from '@/lib/chart-calls'
import { useShareVia } from '@/components/ShareActions'
import { withVia } from '@/lib/share-posts'
import { parsePlotParams, plotSharePath, plotShareSearch } from '@/lib/called-it/use-record'
import { absoluteUrl } from '@/lib/site-url'
import { viewUrl, type BoardMode, type ChartView } from '@/lib/markets'
import type { DepthSettings } from '@/lib/depth'
import { depthOgPath, depthTweetHref, depthWindowWords } from '@/lib/depth-share'
import { friendlyError } from '@/lib/friendly-error'
import { CALL_NEXT_LABEL, COMMUNITY_NEW_HREF } from '@/components/community/feed-rules'

export interface ChartShareProps {
  symbol: string
  tf: ChartTf
  lines: ChartLine[]
  /** The view the share is taken from: a Battlefield share links back to the Battlefield. */
  view?: ChartView
  board?: BoardMode | null
  /** The Depth view's window · unit · overlay — the link opens on the same picture. */
  depth?: DepthSettings | null
  /** Compose the picture from the chart as it stands (null = not ready). */
  capture: () => Promise<HTMLCanvasElement | null>
  onClose: () => void
}

function XMark() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.66l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  )
}

export default function ChartShare({ symbol, tf, lines, view, board, depth, capture, onClose }: ChartShareProps) {
  const session = useSession()
  const tfLabel = CHART_TFS.find((t) => t.key === tf)?.label ?? tf
  const [blob, setBlob] = useState<Blob | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [call, setCall] = useState<{ id: string; createdAt: number; title: string } | null>(null)
  const shotAt = useRef(new Date())
  const hasAction = useMemo(() => lines.some((l) => (l.kind === 'h' || l.kind === 'zone') && l.action), [lines])

  // One picture per opening: the chart as it stood when Share was pressed.
  // From the Depth view it is the depth card itself (app/api/og/depth), the
  // same picture X draws for the link, so what you see is what gets posted.
  useEffect(() => {
    let alive = true
    let url: string | null = null
    void (async () => {
      try {
        let b: Blob | null
        if (depth) {
          const r = await fetch(depthOgPath(symbol, depth, Date.now()), { cache: 'no-store' })
          b = r.ok && (r.headers.get('content-type') ?? '').startsWith('image/') ? await r.blob() : null
        } else {
          const canvas = await capture()
          b = canvas ? await canvasToBlob(canvas) : null
        }
        if (!alive) return
        if (!b) {
          setFailed(true)
          return
        }
        url = URL.createObjectURL(b)
        setBlob(b)
        setPreview(url)
      } catch {
        if (alive) setFailed(true)
      }
    })()
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const fileName = shareFileName(symbol, depth ? 'depth' : tfLabel, shotAt.current)
  // A Depth share is the book, not lines: no call to post, the link carries its own card.
  const depthRests = !!depth && chartPairFor(symbol)?.source === 'coinbase'
  const file = useMemo(() => (blob ? new File([blob], fileName, { type: 'image/png' }) : null), [blob, fileName])
  const canNativeShare = useMemo(() => {
    try {
      return !!file && typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
    } catch {
      return false
    }
  }, [file])

  const copyImage = useCallback(async () => {
    if (!blob) return
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setNote('Image copied. Paste it into your post.')
    } catch {
      setNote('This browser would not copy an image. Use Save instead.')
    }
  }, [blob])

  const save = useCallback(() => {
    if (!preview) return
    const a = document.createElement('a')
    a.href = preview
    a.download = fileName
    a.click()
    setNote('Saved.')
  }, [preview, fileName])

  // The plain chart's own address: the frame rides along, and the sharer's id
  // when a wallet is connected (a one-way hash, never the address).
  const via = useShareVia()
  // The plot (`?x=handle&side&pins`) and a named call ride along: a share of
  // dcinvestor's calls on ETH opens on dcinvestor's calls, not the bare chart.
  // Read once, when the dialog opens (it mounts on the press, never at a page render).
  const [plotSearch] = useState(() => (typeof window === 'undefined' ? '' : plotShareSearch(window.location.search)))
  const plotHandle = useMemo(() => parsePlotParams(plotSearch)?.handle ?? null, [plotSearch])
  const shareSearch = useMemo(() => {
    const q = new URLSearchParams(plotSearch)
    if (tf !== '1d') q.set('tf', tf)
    const s = q.toString().replace(/%2C/gi, ',')
    return s ? `?${s}` : ''
  }, [plotSearch, tf])
  // A share from the Battlefield links to the Battlefield (and its board).
  // A PLOTTED chart shares the record's own page (`/x/<handle>/<SYM>`), never `/t/<SYM>?x=` (Nate, 2026-12-09):
  // that page's card is its own, so the link always unfurls as the account's Called it card. The Depth view and
  // the boards keep their own address (their card is the view, and the record page has neither).
  const recordPath = useMemo(() => ((view ?? 'candles') === 'candles' && !depth ? plotSharePath(plotSearch, symbol) : null), [plotSearch, symbol, view, depth])
  const chartUrl = withVia(absoluteUrl(recordPath ?? viewUrl(view ?? 'candles', board ?? null, `/t/${symbol}`, shareSearch, depth ?? null)), via)
  // A browser with a share sheet that cannot take a file (desktop Safari,
  // Firefox on Android) still shares the link.
  const [canShareLink, setCanShareLink] = useState(false)
  useEffect(() => {
    setCanShareLink(typeof navigator !== 'undefined' && typeof navigator.share === 'function')
  }, [])

  const nativeShare = useCallback(async () => {
    const link = call ? callUrl(call.id) : chartUrl
    const words = call ? `$${symbol}: ${call.title}` : depth ? `$${symbol} order book on Pantessa` : plotHandle ? `$${symbol} · @${plotHandle}'s calls on Pantessa` : `$${symbol} · ${tfLabel} on Pantessa`
    try {
      // With a picture the link goes in the text (most targets drop `url`
      // when files are attached); without one it is the share itself.
      if (file && canNativeShare) await navigator.share({ files: [file], title: `${symbol} · ${tfLabel}`, text: `${words} ${link}` })
      else await navigator.share({ title: `${symbol} · ${tfLabel}`, text: words, url: link })
    } catch {
      /* dismissed */
    }
  }, [file, canNativeShare, symbol, tfLabel, call, chartUrl, depth, plotHandle])

  const copyLink = useCallback(async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setNote('Link copied.')
    } catch {
      setNote(url)
    }
  }, [])

  const publish = async (as: string): Promise<{ id: string; createdAt: number; title: string } | null> => {
    setBusy(true)
    setErr(null)
    try {
      const chartState: ChartState = { v: 1, symbol, tf, lines }
      const r = await fetch('/api/posts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ symbol, kind: 'idea', title: as, body: '', chartState, mint: hasAction }),
      })
      const d = (await r.json()) as { error?: string; post?: { id: string; createdAt: number; title: string } }
      if (!r.ok || !d.post) throw new Error(d.error ?? `Could not publish (${r.status}).`)
      const made = { id: d.post.id, createdAt: d.post.createdAt, title: d.post.title }
      setCall(made)
      return made
    } catch (e) {
      setErr(friendlyError(e, 'Could not publish.'))
      return null
    } finally {
      setBusy(false)
    }
  }

  /** One press: post the lines, then X opens on the post's own page. */
  const postOnX = async () => {
    const tab = window.open('', '_blank')
    if (blob) {
      try {
        void navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).catch(() => {})
      } catch {
        /* no image clipboard here — the card carries the lines */
      }
    }
    const made = await publish(title.trim().length >= 3 ? title.trim() : autoCallTitle(symbol, tfLabel, lines))
    if (!made) {
      tab?.close()
      return
    }
    const href = callTweetHref({ id: made.id, symbol, title: made.title })
    if (tab) {
      tab.opener = null
      tab.location.href = href
      setNote('Posted. The picture is on your clipboard too, if you want it in the post.')
    } else {
      setNote('Posted. Your browser blocked the new tab: use "Post the call on X" below.')
    }
  }

  const canPublish = lines.length > 0 && !depth
  // The trade itself as a link (the share that can pay its maker): offered for a market a swap can buy.
  const linkPair = useMemo(() => chartPairFor(symbol), [symbol])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])

  // The publishing words, kept whole: what a posted call is, and that it cannot be edited.
  const callLede = (
    <p className="mkt-share__lede">
      Posting gives these lines a public page: the time and the price are stamped, the trades your wallet made on {symbol} that the chain confirms are shown, and anyone can reply. It cannot be edited afterwards. Leave the line blank and Post on X names it from your first label.
    </p>
  )

  // The share that can pay its maker: a plain chart link pays its sharer
  // nothing; the trade itself as an intent link pays its maker a share of the
  // fee on swaps made through it. The same card the symbol page's LinkMint
  // draws, with the same one press.
  const linkRow = linkPair ? <ShareLinkRow symbol={symbol} pair={linkPair} /> : null

  // The call: time + price stamped, position verified (lines, so not from the Depth view).
  const callBlock = depth ? null : (
    <>
      {call ? (
        <div className="mkt-share__call">
          <span className="mono mkt-share__eyebrow mkt-share__eyebrow--done">
            <Check className="h-3 w-3" aria-hidden /> Call stamped · {fmtCallTime(call.createdAt)}
          </span>
          <p className="mkt-share__lede">
            It has its own page now: the time, the tape&apos;s price at that minute, and any trade your wallet made on {symbol} that the chain confirms.
          </p>
          <div className="mkt-share__acts">
            <a className="sk-btn mkt-share__go" href={callTweetHref({ id: call.id, symbol, title: call.title })} target="_blank" rel="noopener noreferrer">
              <XMark /> Post the call on X
            </a>
            <div className="mkt-share__quiet">
              <button type="button" className="mkt-share__q" onClick={() => void copyLink(callUrl(call.id))}>
                <Copy className="h-4 w-4" aria-hidden /> Copy link
              </button>
              <a className="mkt-share__q" href={`/c/${call.id}`} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4" aria-hidden /> Open the call
              </a>
            </div>
          </div>
          {/* The one next step: the call is a post, and the feed (newest first) has it on top. */}
          <p className="mkt-share__note" data-call-next="">
            It is posted on the {symbol} board and in the community feed, where people vote and reply.{' '}
            <Link href={COMMUNITY_NEW_HREF} className="mkt-share__a" target="_blank" rel="noopener" data-journey="See it in the community">
              {CALL_NEXT_LABEL}
            </Link>
          </p>
        </div>
      ) : canPublish ? (
        <div className="mkt-share__call">
          <span className="mono mkt-share__eyebrow">Say what it is (optional)</span>
          {callLede}
          {session.address ? (
            <form
              className="mkt-share__form"
              onSubmit={(e) => {
                e.preventDefault()
                if (!busy && title.trim().length >= 3) void publish(title.trim())
              }}
            >
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={`Your call on ${symbol}, in one line`} aria-label="Your call, one line" />
              <button type="submit" className="mkt-share__q mkt-share__q--solo" disabled={busy || title.trim().length < 3}>
                {busy ? 'Posting…' : 'Post without X'}
              </button>
            </form>
          ) : (
            // Rule 6: the unified door, and no redirect: the chart stays put.
            <CreateAccountButton className="mkt-share__q mkt-share__q--solo" label="Sign in to post your lines" />
          )}
          {hasAction && session.address && <p className="mkt-share__note">The first order on your lines is minted as a link: readers can take the trade, and the creator share is yours.</p>}
          {err && <p className="mkt-share__note mkt-share__note--err">{err}</p>}
        </div>
      ) : (
        // No drawings: the publishing words wait behind one press.
        <details className="mkt-share__more">
          <summary>
            <span>Post your lines as a call</span>
            <ChevronDown className="h-4 w-4" aria-hidden />
          </summary>
          <div className="mkt-share__more-body">
            {callLede}
            <p className="mkt-share__note">Draw a level, a zone or a trend line first: a call is the lines.</p>
          </div>
        </details>
      )}
    </>
  )

  return (
    <div className="mkt-share mkt-share--sheet" role="dialog" aria-modal="true" aria-label={`Share the ${symbol} chart`} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mkt-share__card">
        <div className="mkt-share__head">
          <span className="mono mkt-share__eyebrow">
            <Share2 className="h-3 w-3" aria-hidden /> Share {symbol} · {depth ? `depth ${depthWindowWords(depth.pct)}` : tfLabel}
          </span>
          <button type="button" className="mkt-pop__x mkt-share__x" aria-label="Close" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mkt-share__shot">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt={depth ? `${symbol} order book depth: the card X draws for this link` : `${symbol} ${tfLabel} chart with your drawings and the Pantessa watermark`} />
          ) : (
            <span className="mono">{failed ? 'Could not draw the picture: the chart is still loading.' : 'Drawing the picture…'}</span>
          )}
        </div>

        {/* ONE filled action (Post on X); the rest are quiet cells beside it. */}
        <div className="mkt-share__acts">
          {!call &&
            (canPublish && session.address ? (
              <button type="button" className="sk-btn mkt-share__go" onClick={() => void postOnX()} disabled={busy} title="Posts these lines, then opens X on the post's page: the card shows your lines and people can reply there">
                <XMark /> {busy ? 'Posting…' : 'Post on X'}
              </button>
            ) : (
              <a
                className="sk-btn mkt-share__go"
                href={depth ? depthTweetHref(symbol, chartUrl, depth.pct, depthRests) : chartTweetHref(symbol, tfLabel, chartUrl, plotHandle)}
                target="_blank"
                rel="noopener noreferrer"
                title={depth ? 'Opens X with a link to this depth view: the card shows the book as X reads it' : 'Opens X with a link to this chart'}
                data-depth-share={depth ? '' : undefined}
              >
                <XMark /> Post on X
              </a>
            ))}
          <div className="mkt-share__quiet">
            {!call && (
              <button type="button" className="mkt-share__q" onClick={() => void copyLink(chartUrl)} title={recordPath ? "The link to this account's record on this market" : "The link to this chart, on this timeframe"}>
                <Link2 className="h-4 w-4" aria-hidden /> Copy link
              </button>
            )}
            <button type="button" className="mkt-share__q" onClick={() => void copyImage()} disabled={!blob}>
              <Copy className="h-4 w-4" aria-hidden /> Copy image
            </button>
            <button type="button" className="mkt-share__q" onClick={save} disabled={!preview}>
              <Download className="h-4 w-4" aria-hidden /> Save PNG
            </button>
            {(canNativeShare || canShareLink) && (
              <button type="button" className="mkt-share__q" onClick={() => void nativeShare()}>
                <Share2 className="h-4 w-4" aria-hidden /> Share…
              </button>
            )}
          </div>
        </div>
        {!call && canPublish && !session.address && (
          <p className="mkt-share__note">Signed out, the post on X links the plain {symbol} chart. Sign in below and it links your lines instead: the card on X shows them, and people can reply on the page.</p>
        )}
        {depth && !note && (
          <p className="mkt-share__note" data-depth-share-note="">
            The link opens this view ({depthWindowWords(depth.pct)}{depth.unit === 'base' ? `, in ${symbol}` : ''}), and the card on X is the book as it stands when X reads the link.
          </p>
        )}
        {note && (
          <p className="mkt-share__note mkt-share__note--said" role="status">
            {note}
          </p>
        )}

        {/* With lines on the chart the call's own words sit under the action they name; without, the link leads and the publishing words wait behind a press. */}
        {canPublish || call ? (
          <>
            {callBlock}
            {linkRow}
          </>
        ) : (
          <>
            {linkRow}
            {callBlock}
          </>
        )}
      </div>
    </div>
  )
}

/** The trade as the visitor's own link: the card, the rule, one press. */
function ShareLinkRow({ symbol, pair }: { symbol: string; pair: ChartPair }) {
  const link = useLinkMint(symbol, pair)
  if (!link.ask) return null
  return (
    <section className="mkt-share__link" aria-label={`${link.ask} as a link to share`} data-share-earn>
      <div className="mkt-share__link-words">
        <h3 className="mkt-share__link-title">{link.slug ? 'This link is yours. Pass it on.' : 'Or send the trade as your link.'}</h3>
        <p className="mkt-share__note">
          {LINK_EARN_LINE} {LINK_FREE_LINE}
        </p>
        <LinkActions link={link} quiet />
      </div>
      <LinkObject link={link} compact />
    </section>
  )
}
