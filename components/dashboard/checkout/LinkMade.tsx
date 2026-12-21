'use client'

// Dashboard · Checkout · PAY LINKS · the link just made: the address large, Copy, Open, and a QR code drawn here in
// the browser (qrcode.react draws an SVG; nothing is sent anywhere). Then "Make another".

import { QRCodeSVG } from 'qrcode.react'
import { useCopy, moneyOf } from './LinkList'
import type { PayLink } from './types'

export default function LinkMade({ link, onAnother }: { link: PayLink; onAnother: () => void }) {
  const { copied, copy } = useCopy()
  let host = ''
  try {
    host = link.successUrl ? new URL(link.successUrl).host : ''
  } catch {}
  return (
    <section className="max-w-xl mt-2 border border-[color:var(--line)] p-4 sm:p-5" data-checkout-link-made aria-live="polite">
      <p className="mono text-[11px] uppercase tracking-wider" style={{ color: 'var(--up)' }}>Your link is ready{link.livemode ? '' : ' (test)'}</p>
      <p className="text-base mt-2 [overflow-wrap:anywhere]">
        {link.title}
        <span className="text-[color:var(--muted)]"> · {link.priced === 'fixed' ? moneyOf(link.amount, link.currency) : 'priced by your server'}</span>
      </p>
      <div className="flex flex-col sm:flex-row gap-5 mt-4 sm:items-start">
        <div className="min-w-0 flex-1">
          <a href={link.url} target="_blank" rel="noopener noreferrer" className="block mono text-[17px] sm:text-[19px] leading-snug break-all underline underline-offset-4" data-checkout-link-url>
            {link.url}
          </a>
          <div className="flex gap-2 mt-4 flex-wrap">
            <button type="button" className="btn btn--solid" onClick={() => void copy(link.url)} data-checkout-link-copy>
              {copied ? 'Copied' : 'Copy link'}
            </button>
            <a className="btn btn--ghost" href={link.url} target="_blank" rel="noopener noreferrer" data-checkout-link-open>
              Open
            </a>
          </div>
          <p className="text-[13px] leading-relaxed text-[color:var(--muted)] mt-4">
            Send it by message or email, or show the code. {link.once ? 'One payment and the link is done.' : 'It can be paid again and again until you close it.'}{' '}
            {link.thanksPage ? 'After paying, the buyer sees a Pantessa page that says the payment arrived.' : host ? `After paying, the buyer goes to ${host}.` : ''}
          </p>
        </div>
        <figure className="m-0 flex flex-col items-center sm:items-start flex-none">
          {/* A white plate in both themes: a phone camera reads dark squares on light. */}
          <div style={{ background: '#ffffff', padding: 10, lineHeight: 0 }} data-checkout-link-qr>
            <QRCodeSVG value={link.url} size={148} level="M" bgColor="#ffffff" fgColor="#000000" title={`QR code for ${link.url}`} />
          </div>
          <figcaption className="mono text-[11px] text-[color:var(--muted)] mt-2">Point a phone camera here.</figcaption>
        </figure>
      </div>
      <button type="button" className="underline underline-offset-4 text-sm mt-5" onClick={onAnother} data-checkout-link-another>
        Make another
      </button>
    </section>
  )
}
