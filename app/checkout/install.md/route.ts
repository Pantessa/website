import { stockSourcesOn } from '@/lib/checkout/spec'
import { checkoutInstallDoc } from '../install-doc'

// /checkout/install.md: the whole install instruction at an address of its own, so "read this file and add Checkout"
// works from any coding assistant that can open a link. It starts with the prompt printed on /checkout, then carries
// the calls, the webhook check, complete code for curl, Next.js and Express, and the mistakes to avoid.
//
// Drawn on each request: the section on tokenized stocks is in the file only while this server offers them
// (lib/checkout/spec stockSourcesOn). With the switch off the file carries no stock word.
export const dynamic = 'force-dynamic'

export function GET() {
  return new Response(checkoutInstallDoc(stockSourcesOn()), { headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=300' } })
}
