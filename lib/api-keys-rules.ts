// Pure rules for the one secret API key (no database, safe in the browser).
// The database side is lib/api-keys-one.ts.

export type KeyPostAction = 'create' | 'rotate' | 'exists'

/** Pure: what a POST does, given how many keys the scope holds and whether it asked to roll. */
export function decideKeyPost(existing: number, rotate: boolean): KeyPostAction {
  if (existing === 0) return 'create'
  return rotate ? 'rotate' : 'exists'
}

/** The words a second create gets back. */
export const KEY_EXISTS_ERROR =
  'This account already has a secret key. Roll it to get a new one (send { "rotate": true }), or revoke it first.'

/** Pure: the newest key is "the key"; anything older is listed apart. Rows may come in any order. */
export function splitKeys<T extends { createdAt: string | Date }>(rows: T[]): { current: T | null; older: T[] } {
  const sorted = [...rows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  return { current: sorted[0] ?? null, older: sorted.slice(1) }
}
