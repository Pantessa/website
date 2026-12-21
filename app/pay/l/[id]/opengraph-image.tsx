import { ImageResponse } from 'next/og'
import { linkPreview, moneyOf } from '@/lib/checkout/link-open'
import { OG_DISPLAY, OG_MONO, brandOgFonts, ogTrack } from '@/lib/og-brand-fonts'
import { cutPMarkSvg } from '@/lib/og-marks'
import { readPayLink } from './read'

// The card a chat app or an email draws when a pay link (/pay/l/<id>) is pasted: who is asking, what for, how much,
// and where the money goes. It carries what the link's own page shows a stranger and nothing more: the store's name,
// the link's title, a fixed amount, its state. Never the link's details, a return address or anything about a payer.
// Fetching it reads the stored link: the store is asked nothing and no order is made.
//
// The look is the house card's (brand guidelines section 7): the ground #07080D edge to edge, flat fills, hard
// corners, hairlines. The Cut P wears its own magenta and violet; violet is the accent; green only says a link was
// paid.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const alt = 'A payment request through Pantessa Checkout: the store, what it is for and the amount.'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

const INK = '#FFFFFF'
const MUTED = '#8A91A5'
const LINE = '#2A2D38'
const ACCENT = '#9F7AFF'
const DONE = '#2AF598'
const toDataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`)

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const read = await readPayLink(id).catch(() => null)
  const link = read?.view ?? null
  const words = link ? linkPreview(link, link.merchant, link.state, read!.facts.stop) : null
  const open = !!link && words?.tag === 'Payment request'
  const store = link ? cut(link.merchant, 34) : 'A pay link'
  const what = link ? cut(link.title, 96) : 'Pay a store with USDC or what your wallet holds.'
  const money = link?.amount ? moneyOf(link.amount, link.currency) : null
  const tag = (words?.tag ?? 'Pantessa Checkout').toUpperCase()
  const tagInk = words?.tag === 'Paid' ? DONE : open ? ACCENT : MUTED
  const foot = !link
    ? 'The money goes straight to the store. Pantessa never holds it.'
    : words?.tag === 'Paid'
      ? 'This was paid. There is nothing more to pay on this link.'
      : !open
        ? `${store} is not taking this payment now.`
        : `Goes straight to ${store}'s own wallet. Pantessa never holds it.`
  const fonts = await brandOgFonts()

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#07080D', fontFamily: 'Geist', padding: '56px 64px 52px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={toDataUri(cutPMarkSvg())} width={44} height={44} alt="" />
            <span style={{ color: INK, fontFamily: OG_DISPLAY, fontSize: 34, fontWeight: 600, letterSpacing: -0.8 }}>pantessa</span>
            <span style={{ color: MUTED, fontFamily: OG_MONO, fontSize: 16, letterSpacing: ogTrack(16), marginLeft: 6, marginTop: 8 }}>CHECKOUT</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontFamily: OG_MONO, fontSize: 17, letterSpacing: ogTrack(17), color: tagInk }}>
            <div style={{ display: 'flex', width: 9, height: 9, background: tagInk }} />
            <span>{tag}</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, justifyContent: 'center' }}>
          {link ? <span style={{ fontFamily: OG_MONO, fontSize: 17, letterSpacing: ogTrack(17), color: MUTED }}>{open ? 'PAYMENT REQUEST FROM' : 'A PAY LINK FROM'}</span> : null}
          <span style={{ marginTop: 10, fontFamily: OG_DISPLAY, fontWeight: 600, fontSize: store.length > 22 ? 56 : 68, lineHeight: 1.1, letterSpacing: -1.2, color: INK }}>{store}</span>
          <span style={{ marginTop: 14, fontSize: what.length > 60 ? 28 : 34, lineHeight: 1.3, color: MUTED, maxHeight: 92, overflow: 'hidden' }}>{what}</span>
          {money ? (
            <span style={{ marginTop: 26, fontSize: money.length > 10 ? 96 : 120, fontWeight: 600, lineHeight: 1, letterSpacing: -4, color: open ? INK : MUTED }}>{money}</span>
          ) : link && open ? (
            <span style={{ marginTop: 26, fontSize: 34, fontWeight: 600, lineHeight: 1.2, color: INK }}>{`${store} confirms the price when you continue.`}</span>
          ) : null}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 22, borderTop: `1.5px solid ${LINE}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 22, color: INK, maxWidth: 880 }}>
            <div style={{ display: 'flex', flexShrink: 0, width: 9, height: 9, background: words?.tag === 'Paid' ? DONE : ACCENT }} />
            <span>{foot}</span>
          </div>
          <span style={{ fontSize: 22, fontWeight: 600, color: ACCENT }}>pantessa.com</span>
        </div>
      </div>
    ),
    { ...size, fonts, headers: { 'cache-control': 'public, max-age=300, s-maxage=300', 'x-robots-tag': 'noindex' } },
  )
}
