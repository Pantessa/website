// Pins for lib/free-mcp-hosts and its two uses in lib/endpoint-planner.
//   npx tsx scripts/free-mcp-hosts-pins.ts
import { FREE_MCP_HOST_WAS, movedFreeMcpUrl, otherFreeMcpHost, sameFreeMcpHost } from '../lib/free-mcp-hosts'
import { overrideFreeMcpBase } from '../lib/endpoint-planner'

let pass = 0
let fail = 0
function pin(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) pass++
  else {
    fail++
    console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)
  }
}

for (const [now, was] of Object.entries(FREE_MCP_HOST_WAS)) {
  pin(`${now} ends pantessa.com`, now.endsWith('.pantessa.com'), true)
  pin(`${was} ends yeetful.com`, was.endsWith('.yeetful.com'), true)
  pin(`same label ${now}`, now.split('.')[0], was.split('.')[0])
  pin(`same(${now})`, sameFreeMcpHost(now), was)
  pin(`same(${was})`, sameFreeMcpHost(was), was)
  pin(`other(${now})`, otherFreeMcpHost(now), was)
  pin(`other(${was})`, otherFreeMcpHost(was), now)
  pin(`moved ${was}`, movedFreeMcpUrl(`https://${was}/mcp/quote`), `https://${now}/mcp/quote`)
  pin(`moved twice ${was}`, movedFreeMcpUrl(movedFreeMcpUrl(`https://${was}/mcp#quote`)), `https://${now}/mcp#quote`)
}
pin('13 hosts', Object.keys(FREE_MCP_HOST_WAS).length, 13)
pin('case', sameFreeMcpHost('Cow-MCP.Pantessa.com'), 'cow-mcp.yeetful.com')

// Never the policy identifiers, the paid services, or a look-alike.
for (const h of ['uniswap.yeetful.com', 'lifi.yeetful.com', 'transfer.yeetful.com', 'allowance.yeetful.com', 'snapshot.yeetful.com', 'nansen.yeetful.com', 'anthropic.yeetful.com', 'www.pantessa.com', 'api.cow.fi', 'cow-mcp.yeetful.com.evil.example', 'evil-cow-mcp.yeetful.com']) {
  pin(`same(${h}) unchanged`, sameFreeMcpHost(h), h)
  pin(`other(${h}) none`, otherFreeMcpHost(h), null)
  pin(`moved(${h}) unchanged`, movedFreeMcpUrl(`https://${h}/mcp`), `https://${h}/mcp`)
}
pin('http is not moved', movedFreeMcpUrl('http://cow-mcp.yeetful.com/mcp'), 'http://cow-mcp.yeetful.com/mcp')
pin('not a url', movedFreeMcpUrl('cow-mcp.yeetful.com'), 'cow-mcp.yeetful.com')
pin('query and hash kept', movedFreeMcpUrl('https://lido-mcp.yeetful.com/mcp/stats?x=1#y'), 'https://lido-mcp.pantessa.com/mcp/stats?x=1#y')

// The local-dev override is found under either name of the host.
const before = process.env.FREE_MCP_URL_OVERRIDES
process.env.FREE_MCP_URL_OVERRIDES = JSON.stringify({ 'uniswap-mcp.yeetful.com': 'http://localhost:3261', 'cow-mcp.pantessa.com': 'http://localhost:3263/' })
pin('old key, new row', overrideFreeMcpBase('https://uniswap-mcp.pantessa.com/mcp'), 'http://localhost:3261/mcp')
pin('old key, old row', overrideFreeMcpBase('https://uniswap-mcp.yeetful.com/mcp'), 'http://localhost:3261/mcp')
pin('new key, old row', overrideFreeMcpBase('https://cow-mcp.yeetful.com/mcp'), 'http://localhost:3263/mcp')
pin('no key', overrideFreeMcpBase('https://lido-mcp.pantessa.com/mcp'), 'https://lido-mcp.pantessa.com/mcp')
if (before === undefined) delete process.env.FREE_MCP_URL_OVERRIDES
else process.env.FREE_MCP_URL_OVERRIDES = before

console.log(`free-mcp-hosts pins: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
