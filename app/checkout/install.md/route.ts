import { CHECKOUT_INSTALL_DOC } from '../install-doc'

// /checkout/install.md: the whole install instruction at an address of its own, so "read this file and add Checkout"
// works from any coding assistant that can open a link. It starts with the prompt printed on /checkout, then carries
// the calls, the webhook check, complete code for curl, Next.js and Express, and the mistakes to avoid.
export const dynamic = 'force-static'

export function GET() {
  return new Response(CHECKOUT_INSTALL_DOC, { headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=3600' } })
}
