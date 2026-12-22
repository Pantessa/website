// /pay/l/<id> — a store's PAY LINK (lib/checkout/link-spec, 2026-12-18; the buyer's pass, 2026-12-21).
//
// Public, handed out by the store in a text message or an email. It draws who is asking, what the payment is for, a
// fixed amount when the link has one, where the money goes, and the ways to pay that are true on this server for this
// store (lib/checkout/link-open). Loading it makes nothing: the order is made when the visitor presses continue (a
// POST), so a crawler or a link preview holds nothing at the store. Not framed, not indexed, like the pay page.
// Every state wears components/checkout/PayFrame: no app navigation, the mark and the wallet chip, one column.
//
// Pasted into a chat it previews with the store, what it is for and the amount (generateMetadata here, and
// ./opengraph-image): what this page shows a stranger and nothing more. Never the link's details.
import type { Metadata } from 'next'
import OpenPayLink from '@/components/checkout/OpenPayLink'
import PayFrame from '@/components/checkout/PayFrame'
import { UNKNOWN_WORDS } from '@/components/checkout/link/words'
import '@/components/checkout/checkout.css'
import '@/components/checkout/link/link.css'
import { linkPreview } from '@/lib/checkout/link-open'
import { readPayLink } from './read'

export const dynamic = 'force-dynamic'

const PLAIN = { title: 'A pay link', description: "Pay a store through Pantessa Checkout. The money goes straight to the store's own wallet." }

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const read = await readPayLink(id)
  const words = read ? linkPreview(read.view, read.view.merchant, read.view.state, read.facts.stop) : PLAIN
  return {
    title: { absolute: `${words.title} · Pantessa Checkout` },
    description: words.description,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
    openGraph: { title: words.title, description: words.description, siteName: 'Pantessa Checkout', type: 'website' },
    twitter: { card: 'summary_large_image', title: words.title, description: words.description },
  }
}

export default async function PayLinkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const read = await readPayLink(id)
  if (!read) {
    return (
      <PayFrame>
        <section className="cko cko--plain ckl" data-cko-link="unknown">
          <p className="cko__to mono">{UNKNOWN_WORDS.label}</p>
          <h1 className="cko__merchant">{UNKNOWN_WORDS.head}</h1>
          <p className="cko__state">{UNKNOWN_WORDS.says}</p>
          <p className="ckl__next" data-ckl-next>
            {UNKNOWN_WORDS.next}
          </p>
        </section>
      </PayFrame>
    )
  }
  return (
    <PayFrame>
      <OpenPayLink link={read.view} facts={read.facts} />
    </PayFrame>
  )
}
