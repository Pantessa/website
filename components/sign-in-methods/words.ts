// Sign-in methods (wire D, squad app-transact 2026-11-30): the pure parts.
// Which of email, Google, Apple and X an embedded-wallet account has, and the
// plain sentence for each way adding one can fail. No React, so the harness
// pins it (scripts/web-door-pins.ts).

export type MethodId = 'email' | 'google' | 'apple' | 'x'

export const METHOD_LABEL: Record<MethodId, string> = { email: 'Email', google: 'Google', apple: 'Apple', x: 'X' }

/** The rows, in the order the app lists them (Apple first on an iPhone is
 *  the app's business; here email leads because every account made here can
 *  have one). Apple and X only while their switches are on. */
export function methodRows(appleEnabled: boolean, xEnabled = false): MethodId[] {
  return ['email', 'google', ...(appleEnabled ? (['apple'] as const) : []), ...(xEnabled ? (['x'] as const) : [])]
}

type AuthMethods = {
  email?: { email?: string } | null
  google?: { email?: string } | null
  apple?: { email?: string } | null
  x?: { handle?: string } | null
} | null | undefined

/** What this account has: per method, null (not added) or the address it
 *  shows (which may be empty: Apple can hide the email). X shows its
 *  handle. */
export function methodsOf(m: AuthMethods): Record<MethodId, { on: boolean; detail: string | null }> {
  const one = (x: { email?: string } | null | undefined) => ({ on: !!x, detail: x?.email?.trim() || null })
  const handle = m?.x?.handle?.trim().replace(/^@/, '')
  return { email: one(m?.email), google: one(m?.google), apple: one(m?.apple), x: { on: !!m?.x, detail: handle ? `@${handle}` : null } }
}

export type LinkFailure = 'already_linked' | 'account_exists' | 'cancelled' | 'failed'

/** Which failure an error from the linking calls is. Privy names the two
 *  linking ones `cannot_link_more_of_type` and `linked_to_another_user` (on
 *  `privyErrorCode`), and a declined consent screen `oauth_user_denied`. The
 *  Coinbase-era names (METHOD_ALREADY_LINKED, ACCOUNT_EXISTS) still read, and
 *  a failure may arrive as a code, an OAuth `error` or only inside the
 *  message, in either case, so every field is read. */
export function linkFailureOf(err: unknown): LinkFailure {
  const parts: string[] = []
  if (typeof err === 'string') parts.push(err)
  else if (err && typeof err === 'object') {
    for (const k of ['privyErrorCode', 'errorType', 'code', 'error', 'errorDescription', 'errorMessage', 'message']) {
      const v = (err as Record<string, unknown>)[k]
      if (typeof v === 'string') parts.push(v)
    }
  }
  const text = parts.join(' ')
  // Another account's method first: Privy's own words for it contain "already linked".
  if (/linked[_\s-]to[_\s-]another[_\s-]user|another (?:user|account)|account[_\s-]?exists|already[_\s-]?exists|already (?:belongs|associated)/i.test(text)) return 'account_exists'
  if (/cannot[_\s-]link[_\s-]more[_\s-]of[_\s-]type|method[_\s-]?already[_\s-]?linked|already[_\s-]linked|already has/i.test(text)) return 'already_linked'
  if (/oauth[_\s-]user[_\s-]denied|exited[_\s-]link[_\s-]flow|access[_\s-]?denied|user[_\s-]?cancel+ed|cancel+ed/i.test(text)) return 'cancelled'
  return 'failed'
}

/** One plain sentence per failure. */
export function linkFailureWords(f: LinkFailure, method: MethodId): string {
  const name = METHOD_LABEL[method]
  if (f === 'already_linked') return `${name} sign-in is already on for this account.`
  if (f === 'account_exists') {
    return method === 'email'
      ? 'That email already has its own Pantessa wallet. Sign in with it to use that one.'
      : `That ${name} account already has its own Pantessa wallet. Sign in with it to use that one.`
  }
  if (f === 'cancelled') return `${name} was not added. Nothing changed.`
  return `Could not add ${name}. Try again.`
}

/** The connect card's "who is this" line (/app/connect): how this account
 *  signs in and the identifier the person gave, so a browser signed in as
 *  someone else is noticed before the press. `embedded` = the Privy embedded
 *  wallet; otherwise the person's own wallet. Null while unknown. Shown on
 *  the page only, never put in a URL or a log. */
export function signedInAsLine(embedded: boolean, m: AuthMethods): string | null {
  if (!embedded) return 'Your own wallet'
  const has = methodsOf(m)
  const parts = (['apple', 'google', 'x', 'email'] as const)
    .filter((id) => has[id].on)
    .map((id) => (has[id].detail ? `${METHOD_LABEL[id]} · ${has[id].detail}` : METHOD_LABEL[id]))
  if (parts.length === 0) return null
  return `Signed in with ${parts.join(', or ')}`
}

/** Above the Add buttons, always: what adding a method grants. */
export const LINK_WARNING = 'Anyone who can sign in with a method you add can open this wallet. Add only your own.'

/** The confirm step before a link starts, naming the method. */
export function linkConfirmWords(method: MethodId): string {
  return method === 'email'
    ? 'Add an email address to this wallet? Whoever reads that inbox can sign in and open it.'
    : `Add ${method === 'apple' || method === 'x' ? 'an' : 'a'} ${METHOD_LABEL[method]} account to this wallet? Whoever signs in with that ${METHOD_LABEL[method]} account can open it.`
}
