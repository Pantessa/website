// IndexNow (Bing, Yandex, Seznam, Naver…): an engine accepts a list of
// changed URLs from a site that proves it owns the host by serving a key
// file. The key comes from env INDEXNOW_KEY (never committed); without it
// the key file is a 404 and nothing can be submitted.
//
// The file lives at /indexnow-key.txt (app/indexnow-key.txt/route.ts) and
// every submission names it as `keyLocation`, which the protocol allows for a
// key not at /<key>.txt. A key at the site root covers every URL on the host.

/** The key file's path on the site. */
export const INDEXNOW_KEY_PATH = '/indexnow-key.txt'

/** The protocol's key rule: 8–128 characters of a-z, A-Z, 0-9 and '-'. */
const KEY_RE = /^[A-Za-z0-9-]{8,128}$/

/** The configured key, or null when unset or malformed. */
export function indexNowKey(env: Record<string, string | undefined> = process.env): string | null {
  const k = (env.INDEXNOW_KEY ?? '').trim()
  return KEY_RE.test(k) ? k : null
}
