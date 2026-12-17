// The free MCPs moved from *.yeetful.com to *.pantessa.com on 2026-12-16.
// Both names serve the same deployment and the old ones keep serving (outside
// agents, the `yeetful` npm package). Pure: safe on client and server.
//
// Only the FREE MCP hosts are here. The synthetic policy hosts
// (uniswap|lifi|transfer|allowance.yeetful.com, and aave-mcp / morpho-mcp
// when used as AAVE_POLICY_HOST / MORPHO_POLICY_HOST) are identifiers, not
// addresses, and the paid services (snapshot|nansen|anthropic.yeetful.com)
// have not moved.

/** new host → the host the same service had before the move. */
export const FREE_MCP_HOST_WAS: Readonly<Record<string, string>> = {
  'uniswap-mcp.pantessa.com': 'uniswap-mcp.yeetful.com',
  'snapshot-mcp.pantessa.com': 'snapshot-mcp.yeetful.com',
  'cow-mcp.pantessa.com': 'cow-mcp.yeetful.com',
  'aave-mcp.pantessa.com': 'aave-mcp.yeetful.com',
  'hyperliquid-mcp.pantessa.com': 'hyperliquid-mcp.yeetful.com',
  'near-intents.pantessa.com': 'near-intents.yeetful.com',
  'wallet-mcp.pantessa.com': 'wallet-mcp.yeetful.com',
  'lido-mcp.pantessa.com': 'lido-mcp.yeetful.com',
  'robinhood-mcp.pantessa.com': 'robinhood-mcp.yeetful.com',
  'opensea-mcp.pantessa.com': 'opensea-mcp.yeetful.com',
  'morpho-mcp.pantessa.com': 'morpho-mcp.yeetful.com',
  'funding-mcp.pantessa.com': 'funding-mcp.yeetful.com',
  'hands-mcp.pantessa.com': 'hands-mcp.yeetful.com',
}

const NOW: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(FREE_MCP_HOST_WAS).map(([now, was]) => [was, now]))

/** One name per service whichever host a row or a ledger entry carries: the
 *  host it had first. History recorded before the move keeps counting. */
export function sameFreeMcpHost(host: string): string {
  const h = host.toLowerCase()
  return FREE_MCP_HOST_WAS[h] ?? h
}

/** The other name of a free MCP host, or null when the host is not one. */
export function otherFreeMcpHost(host: string): string | null {
  const h = host.toLowerCase()
  return FREE_MCP_HOST_WAS[h] ?? NOW[h] ?? null
}

/** A URL on an old free MCP host, rewritten to its new host. Anything else
 *  (another host, not a URL, already moved) comes back unchanged. */
export function movedFreeMcpUrl(url: string): string {
  try {
    const u = new URL(url)
    const now = NOW[u.host.toLowerCase()]
    if (!now || u.protocol !== 'https:') return url
    return `https://${now}${url.slice(u.origin.length)}`
  } catch {
    return url
  }
}
