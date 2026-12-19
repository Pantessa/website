import { SITE_URL } from '@/lib/site-url'

// /.well-known/security.txt (RFC 9116): where to report a security problem.
// The address is the one the site already prints. `Expires` is required by
// the RFC and must be in the future: it is one year from the build, so a
// deploy renews it and a site left alone for a year stops vouching for it.
const BUILT = Date.now()

export const dynamic = 'force-static'

export function GET() {
  const expires = new Date(BUILT + 365 * 24 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const body = [
    'Contact: mailto:hello@pantessa.com',
    `Expires: ${expires}`,
    'Preferred-Languages: en',
    `Canonical: ${SITE_URL}/.well-known/security.txt`,
    `Policy: ${SITE_URL}/docs/for-agents`,
    '',
  ].join('\n')
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } })
}
