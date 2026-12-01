import { indexNowKey } from '@/lib/indexnow'

// The IndexNow key file (lib/indexnow): the key as plain text when env
// INDEXNOW_KEY is set, a 404 when it is not. Read per request so setting the
// env needs no rebuild.
export const dynamic = 'force-dynamic'

export function GET(): Response {
  const key = indexNowKey()
  if (!key) return new Response('Not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  return new Response(key, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      // A file, not a page: no reason for it to sit in an index.
      'x-robots-tag': 'noindex',
      'cache-control': 'public, max-age=300',
    },
  })
}
