import { CHECKOUT_AI_PROMPT } from '../copy'

// /checkout/install.md: the install prompt at an address of its own, so "read this file and add Checkout" works from
// any coding assistant that can open a link. The same text is printed on /checkout.
export const dynamic = 'force-static'

export function GET() {
  const body = `# Install Pantessa Checkout\n\n${CHECKOUT_AI_PROMPT}\n`
  return new Response(body, { headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=3600' } })
}
