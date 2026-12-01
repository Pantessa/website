// Sign-in methods (wire D, squad app-transact 2026-11-30): the pure parts.
// Which of email, Google and Apple an embedded-wallet account has, and the
// plain sentence for each way adding one can fail. No React, so the harness
// pins it (scripts/web-door-pins.ts).

export type MethodId = 'email' | 'google' | 'apple'

export const METHOD_LABEL: Record<MethodId, string> = { email: 'Email', google: 'Google', apple: 'Apple' }

/** The rows, in the order the app lists them (Apple first on an iPhone is
 *  the app's business; here email leads because every account made here can
 *  have one). Apple only while its switch is on. */
export function methodRows(appleEnabled: boolean): MethodId[] {
  return appleEnabled ? ['email', 'google', 'apple'] : ['email', 'google']
}

type AuthMethods = {
  email?: { email?: string } | null
  google?: { email?: string } | null
  apple?: { email?: string } | null
} | null | undefined

/** What this account has: per method, null (not added) or the address it
 *  shows (which may be empty: Apple can hide the email). */
export function methodsOf(m: AuthMethods): Record<MethodId, { on: boolean; detail: string | null }> {
  const one = (x: { email?: string } | null | undefined) => ({ on: !!x, detail: x?.email?.trim() || null })
  return { email: one(m?.email), google: one(m?.google), apple: one(m?.apple) }
}

export type LinkFailure = 'already_linked' | 'account_exists' | 'cancelled' | 'failed'

/** Which failure an error from CDP's linking calls is. CDP names the two
 *  linking ones METHOD_ALREADY_LINKED and ACCOUNT_EXISTS; they may arrive as
 *  an `errorType`, a `code`, an OAuth `error` or only inside the message, in
 *  either case, so every field is read. */
export function linkFailureOf(err: unknown): LinkFailure {
  const parts: string[] = []
  if (typeof err === 'string') parts.push(err)
  else if (err && typeof err === 'object') {
    for (const k of ['errorType', 'code', 'error', 'errorDescription', 'errorMessage', 'message']) {
      const v = (err as Record<string, unknown>)[k]
      if (typeof v === 'string') parts.push(v)
    }
  }
  const text = parts.join(' ')
  if (/method[_\s-]?already[_\s-]?linked|already[_\s-]linked/i.test(text)) return 'already_linked'
  if (/account[_\s-]?exists|already[_\s-]?exists|already (?:has|belongs|associated)/i.test(text)) return 'account_exists'
  if (/access[_\s-]?denied|user[_\s-]?cancel+ed|cancel+ed/i.test(text)) return 'cancelled'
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
 *  someone else is noticed before the press. `embedded` = the CDP embedded
 *  wallet; otherwise the person's own wallet. Null while unknown. Shown on
 *  the page only, never put in a URL or a log. */
export function signedInAsLine(embedded: boolean, m: AuthMethods): string | null {
  if (!embedded) return 'Your own wallet'
  const has = methodsOf(m)
  const parts = (['apple', 'google', 'email'] as const)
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
    : `Add ${method === 'apple' ? 'an' : 'a'} ${METHOD_LABEL[method]} account to this wallet? Whoever signs in with that ${METHOD_LABEL[method]} account can open it.`
}
