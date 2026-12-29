import { ImageResponse } from 'next/og'
import { checkoutCardPage, checkoutCardWords } from '@/lib/checkout/card-words'
import { stockSourcesOn } from '@/lib/checkout/spec'
import { OG_SIZE } from '@/lib/og-brand'
import { brandOgFonts } from '@/lib/og-brand-fonts'
import { CheckoutCard } from '@/lib/og-checkout-card'

// The share card of Pantessa Checkout: what a link to `/`, /checkout or /start draws when it is pasted into a chat
// or a post (bound by path in lib/og-defaults, for Open Graph and for X). `?page=start` is /start's own line on the
// same frame; anything else is the headline `/` and /checkout open on.
//
// The words are the pages' own (lib/checkout/card-words reads them from the copy files). Stocks are named only while
// this server lists them as a way to pay, asked on each request, so the card cannot say more than the page does.
// It reads no database and asks no other server.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const page = checkoutCardPage(new URL(req.url).searchParams.get('page'))
  const stocks = stockSourcesOn()
  const fonts = await brandOgFonts()
  return new ImageResponse(<CheckoutCard words={checkoutCardWords(page, stocks)} />, {
    ...OG_SIZE,
    fonts,
    headers: { 'cache-control': 'public, max-age=300, s-maxage=300', 'x-pantessa-card': `checkout:${page}:${stocks ? 'stocks' : 'plain'}` },
  })
}
