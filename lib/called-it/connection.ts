// What "one connection" means for the Called it meters (squad scan-gtm, round 2).
//
// The free scan is also counted per connection (lib/called-it/budget). An
// IPv6 visitor is usually handed a whole /64, so a fresh address in the same
// /64 is the same household, not a new one: the key is the /64. An IPv4
// address is itself, and an IPv4-mapped IPv6 address (::ffff:a.b.c.d) is
// that IPv4. Anything that is not an address is passed through unchanged
// (it is hashed the way it always was). Pure; never throws. The shared
// lib/turn-limits hashIp is not changed: other meters keep their own keys.

const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

function v4(s: string): string | null {
  const m = V4.exec(s)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  return parts.every((n) => n <= 255) ? parts.join('.') : null
}

/** The eight 16-bit groups of an IPv6 address, or null. Accepts `::` and an IPv4 tail. */
function v6Groups(s: string): number[] | null {
  let text = s.toLowerCase()
  // An IPv4 tail (::ffff:1.2.3.4) is two groups.
  const tail = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text)
  if (tail) {
    const four = v4(tail[2])
    if (!four) return null
    const [a, b, c, d] = four.split('.').map(Number)
    text = `${tail[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const side = (h: string) => (h === '' ? [] : h.split(':'))
  const head = side(halves[0])
  const rest = halves.length === 2 ? side(halves[1]) : []
  const missing = 8 - head.length - rest.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest]
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null
  return all.map((g) => parseInt(g, 16))
}

/**
 * The key one connection is counted under: an IPv4 address as itself, an IPv6 address as its /64 ("2001:db8:0:1::/64"),
 * an IPv4-mapped IPv6 address as the IPv4. Null stays null; anything else comes back trimmed, unchanged.
 */
export function connectionKey(ip: string | null | undefined): string | null {
  if (ip === null || ip === undefined) return null
  try {
    const raw = String(ip).trim()
    if (!raw) return null
    // [addr] and a zone id (fe80::1%en0) are not part of the address.
    const bare = raw.replace(/^\[(.*)\]$/, '$1').replace(/%.*$/, '')
    const four = v4(bare)
    if (four) return four
    if (!bare.includes(':')) return raw
    const g = v6Groups(bare)
    if (!g) return raw
    if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`
    return `${g.slice(0, 4).map((n) => n.toString(16)).join(':')}::/64`
  } catch {
    return typeof ip === 'string' ? ip : null
  }
}
