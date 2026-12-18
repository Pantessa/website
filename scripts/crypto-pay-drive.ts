// Drive the crypto pay doors on a SERVED build, the way a paying agent would: x402 over HTTP and over MCP.
// The server must run the payment double and the fixture X source, so no money and no X read is involved:
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 CREDITS_X402_NETWORK=base-sepolia npx next start -p <port>
//   BASE=http://localhost:<port> npx tsx scripts/crypto-pay-drive.ts
//
// Every wallet is a throwaway key made here. Every request carries x-yf-internal-run, so the rows it leaves are
// marked internal; with DATABASE_URL readable from .env.local it also removes its own ledger and payment rows.
import { existsSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error('BASE must be a local server (http://localhost:<port>): this drive signs payments and expects the double.')
  process.exit(1)
}

let failed = 0
let passed = 0
const check = (name: string, ok: boolean, extra?: string) => {
  if (ok) passed++
  else {
    failed++
    console.log(`  FAIL  ${name}${extra ? `  (${extra})` : ''}`)
  }
}

const INTERNAL = { 'x-yf-internal-run': '1' }
const TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const

type Accepted = { scheme: string; network: string; asset: string; amount: string; payTo: string; extra: { name: string; version: string } }
type Required = { x402Version: number; accepts: Accepted[]; resource: { url: string }; extensions?: Record<string, unknown>; error?: string }

async function payloadFor(account: PrivateKeyAccount, required: Required, pick = 0) {
  const accepted = required.accepts[pick]
  const now = Math.floor(Date.now() / 1000)
  const authorization = { from: account.address, to: accepted.payTo as `0x${string}`, value: accepted.amount, validAfter: String(now - 600), validBefore: String(now + 600), nonce: toHex(randomBytes(32)) }
  const signature = await account.signTypedData({
    domain: { name: accepted.extra.name, version: accepted.extra.version, chainId: Number(accepted.network.split(':')[1]), verifyingContract: accepted.asset as `0x${string}` },
    types: TYPES,
    primaryType: 'TransferWithAuthorization',
    message: { from: authorization.from, to: authorization.to, value: BigInt(authorization.value), validAfter: BigInt(authorization.validAfter), validBefore: BigInt(authorization.validBefore), nonce: authorization.nonce },
  })
  return { x402Version: 2, resource: required.resource, accepted, payload: { signature, authorization }, extensions: required.extensions ?? {} }
}
const headerOf = (payload: unknown) => Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...INTERNAL, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
const handleFor = () => `d${randomBytes(6).toString('hex')}` // 13 characters, never scanned before

type Paid = { status?: string; reason?: string; answers?: number; payment?: { wallet?: string; paid_in?: string; network?: string; charged_usd?: number; transaction?: string | null; answers_bought?: number; answers_left?: number | null; note?: string } }

async function main() {
  const packWallet = privateKeyToAccount(generatePrivateKey())
  const scanWallet = privateKeyToAccount(generatePrivateKey())
  const mcpWallet = privateKeyToAccount(generatePrivateKey())
  const usdtWallet = privateKeyToAccount(generatePrivateKey())

  // ── The pack, over HTTP ──
  const info = (await (await fetch(`${BASE}/api/x402/answers`)).json()) as { open?: boolean; answers?: number; usd?: number; network?: string; tokens?: { token: string; chain: string; network: string }[] }
  check('GET /api/x402/answers says the door is open, and the pack', info.open === true && info.answers === 1000 && info.usd === 10, JSON.stringify(info))
  const ask = await post('/api/x402/answers', undefined)
  const required = (await ask.json()) as Required
  check('POST with no payment is a 402 with the x402 challenge', ask.status === 402 && required.x402Version === 2 && required.accepts?.[0]?.amount === '10000000', `${ask.status}`)
  const headerChallenge = ask.headers.get('payment-required')
  check('the PAYMENT-REQUIRED header carries the same challenge', !!headerChallenge && JSON.parse(Buffer.from(headerChallenge, 'base64').toString('utf8')).accepts[0].amount === '10000000')
  check('the challenge is never cached', (ask.headers.get('cache-control') ?? '').includes('no-store'))
  check('a header that is not a payment is refused in words', (await post('/api/x402/answers', undefined, { 'PAYMENT-SIGNATURE': 'not base64 json' })).status === 400)

  const packPayment = headerOf(await payloadFor(packWallet, required))
  const paidRes = await post('/api/x402/answers', undefined, { 'PAYMENT-SIGNATURE': packPayment })
  const paid = (await paidRes.json()) as Paid
  check('a signed payment buys the pack for the wallet that signed', paidRes.status === 200 && paid.status === 'paid' && paid.answers === 1000 && paid.payment?.wallet === packWallet.address.toLowerCase() && paid.payment.answers_left === 1000 && paid.payment.charged_usd === 10, JSON.stringify(paid))
  // The receipt (2026-12-18): the answer names its page, and the page says what was paid.
  const slipPath = (paid.payment as { receipt?: string } | undefined)?.receipt ?? ''
  const slipPage = /^\/receipt\/[A-Za-z0-9_-]{8,32}$/.test(slipPath) ? await fetch(`${BASE}${slipPath}`) : null
  const slipHtml = slipPage ? await slipPage.text() : ''
  check('the paid answer names a receipt page, which says what was bought, by which wallet, and that the double moved no money', slipPage?.status === 200 && /Payment received/.test(slipHtml) && /1,000 answers/.test(slipHtml) && slipHtml.includes(packWallet.address.toLowerCase()) && /test payment/.test(slipHtml) && /noindex/.test(slipHtml), `${slipPath} ${slipPage?.status}`)
  const receipt = paidRes.headers.get('payment-response')
  check('the paid answer carries PAYMENT-RESPONSE with the settlement', !!receipt && JSON.parse(Buffer.from(receipt, 'base64').toString('utf8')).success === true)
  const replay = (await (await post('/api/x402/answers', undefined, { 'PAYMENT-SIGNATURE': packPayment })).json()) as Paid
  check('the same payment sent again adds nothing', replay.status === 'paid' && replay.answers === 0 && replay.payment?.answers_left === 1000, JSON.stringify(replay))

  // ── The pack and a scan in USDT (Tether on Arbitrum), over HTTP ──
  const USDT_ARB = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'
  check('the door names both tokens it takes', (info.tokens ?? []).map((t) => `${t.token}@${t.chain}`).join() === `USDC@${info.network === 'eip155:84532' ? 'Base Sepolia' : 'Base'},USDT@Arbitrum`, JSON.stringify(info.tokens))
  const offerT = required.accepts?.[1]
  check('the challenge offers USDT on Arbitrum beside USDC, for the same dollars', required.accepts?.length === 2 && offerT?.network === 'eip155:42161' && offerT.asset.toLowerCase() === USDT_ARB && offerT.amount === '10000000' && offerT.extra?.version === '1', JSON.stringify(offerT ?? null))
  const packT = headerOf(await payloadFor(usdtWallet, required, 1))
  const paidTRes = await post('/api/x402/answers', undefined, { 'PAYMENT-SIGNATURE': packT })
  const paidT = (await paidTRes.json()) as Paid
  check('a payment signed in USDT buys the pack for the wallet that signed, and says what it was paid in', paidTRes.status === 200 && paidT.status === 'paid' && paidT.answers === 1000 && paidT.payment?.wallet === usdtWallet.address.toLowerCase() && paidT.payment.paid_in === 'USDT' && paidT.payment.network === 'eip155:42161' && paidT.payment.charged_usd === 10 && paidT.payment.answers_left === 1000, JSON.stringify(paidT))
  const receiptT = paidTRes.headers.get('payment-response')
  check('its PAYMENT-RESPONSE names Arbitrum', !!receiptT && JSON.parse(Buffer.from(receiptT, 'base64').toString('utf8')).network === 'eip155:42161')
  const replayT = (await (await post('/api/x402/answers', undefined, { 'PAYMENT-SIGNATURE': packT })).json()) as Paid
  check('the same USDT payment sent again adds nothing', replayT.status === 'paid' && replayT.answers === 0 && replayT.payment?.answers_left === 1000, JSON.stringify(replayT))
  const crossed = await payloadFor(usdtWallet, required, 1)
  const crossedRes = await post('/api/x402/answers', undefined, { 'PAYMENT-SIGNATURE': headerOf({ ...crossed, accepted: required.accepts[0] }) })
  check('a USDT signature presented as the USDC offer is not a payment', crossedRes.status === 402, String(crossedRes.status))
  const scanWalletT = privateKeyToAccount(generatePrivateKey())
  const hT = handleFor()
  const scanAskT = (await (await post('/api/x402/scan', { handle: hT, sym: 'BTC' })).json()) as Required
  const freshT = await post('/api/x402/scan', { handle: hT, sym: 'BTC' }, { 'PAYMENT-SIGNATURE': headerOf(await payloadFor(scanWalletT, scanAskT, 1)) })
  const freshTBody = (await freshT.json()) as Paid
  check('a wallet with no answers pays $4 in USDT and the scan runs', freshT.status === 200 && freshTBody.payment?.charged_usd === 4 && freshTBody.payment.paid_in === 'USDT' && freshTBody.payment.answers_bought === 400 && / in USDT\./.test(freshTBody.payment.note ?? '') && !!freshT.headers.get('payment-response'), `${freshT.status} ${JSON.stringify(freshTBody).slice(0, 400)}`)

  // ── A scan, over HTTP ──
  const probe = await post('/api/x402/scan', {})
  const probeBare = await fetch(`${BASE}/api/x402/scan`, { method: 'POST', headers: { 'x-yf-internal-run': '1' } })
  const probeText = await fetch(`${BASE}/api/x402/scan`, { method: 'POST', headers: { 'x-yf-internal-run': '1', 'content-type': 'text/plain' }, body: 'hello' })
  check('an empty call with no payment is asked the scan\'s price (a catalog probes a route this way)', probe.status === 402 && probeBare.status === 402 && probeText.status === 402 && ((await probe.json()) as Required).accepts?.[0]?.amount === '4000000', `${probe.status} ${probeBare.status} ${probeText.status}`)
  check('a bad handle is refused before any challenge', (await post('/api/x402/scan', { handle: 'not a handle!!', sym: 'BTC' })).status === 400)
  check('a market with no chart is refused before any challenge', [400, 404].includes((await post('/api/x402/scan', { handle: handleFor(), sym: 'ZZZZNOPE9' })).status))
  const h1 = handleFor()
  const scanAsk = await post('/api/x402/scan', { handle: h1, sym: 'BTC' })
  const scanRequired = (await scanAsk.json()) as Required
  check('an unscanned pair asks for the scan\'s price', scanAsk.status === 402 && scanRequired.accepts?.[0]?.amount === '4000000', `${scanAsk.status} ${JSON.stringify(scanRequired).slice(0, 160)}`)

  // A wallet that already holds answers (the pack buyer): its answers are spent, its payment is not taken.
  const proofHeader = headerOf(await payloadFor(packWallet, scanRequired))
  const covered = await post('/api/x402/scan', { handle: h1, sym: 'BTC' }, { 'PAYMENT-SIGNATURE': proofHeader })
  const coveredBody = (await covered.json()) as Paid & { status?: string }
  check('a wallet holding answers scans without paying USDC', covered.status === 200 && coveredBody.payment?.charged_usd === 0 && coveredBody.payment.transaction === null && /was not submitted/.test(coveredBody.payment.note ?? ''), `${covered.status} ${JSON.stringify(coveredBody).slice(0, 400)}`)
  check('and no settlement header rides on it', !covered.headers.get('payment-response'))
  check('its balance fell by the scan, or the scan read nothing and gave them back', [600, 1000].includes(coveredBody.payment?.answers_left ?? -1), String(coveredBody.payment?.answers_left))

  // The proof is good once: whoever saw it cannot spend this wallet's answers on a scan of their choosing.
  const stolen = await post('/api/x402/scan', { handle: handleFor(), sym: 'BTC' }, { 'PAYMENT-SIGNATURE': proofHeader })
  const stolenBody = (await stolen.json()) as Paid
  const afterStolen = (await (await post('/api/x402/answers', undefined, { 'PAYMENT-SIGNATURE': packPayment })).json()) as Paid
  check('a proof of wallet sent a second time is refused and spends nothing', stolen.status === 409 && stolenBody.status === 'refused' && afterStolen.payment?.answers_left === coveredBody.payment?.answers_left, `${stolen.status} ${JSON.stringify(stolenBody).slice(0, 200)} ${afterStolen.payment?.answers_left}`)

  // The same pair again with no payment: still the challenge. A catalog lists the call only while it asks to be
  // paid, so a pair somebody scanned today must not answer 200 to an indexer.
  const again = await post('/api/x402/scan', { handle: h1, sym: 'BTC' })
  check('a pair scanned in the last day still answers an unpaid call with the challenge', again.status === 402 && !!again.headers.get('payment-required'), String(again.status))
  const againRequired = (await again.json()) as Required
  const walker = privateKeyToAccount(generatePrivateKey())
  const againPaid = await post('/api/x402/scan', { handle: h1, sym: 'BTC' }, { 'PAYMENT-SIGNATURE': headerOf(await payloadFor(walker, againRequired)) })
  const againBody = (await againPaid.json()) as Paid
  check('and a caller who comes with a payment reads it free: nothing charged, nothing settled', againPaid.status !== 402 && againBody.payment?.charged_usd === 0 && !againPaid.headers.get('payment-response'), `${againPaid.status} ${JSON.stringify(againBody).slice(0, 200)}`)

  // What a catalog reads off the challenge (lib/crypto-pay/discovery).
  const listed = scanRequired as unknown as { resource?: { url?: string; description?: string; serviceName?: string; tags?: string[]; iconUrl?: string }; extensions?: { bazaar?: { info?: { input?: { type?: string; method?: string; bodyType?: string; body?: { handle?: string; sym?: string } }; output?: { example?: unknown } } } } }
  check('the challenge names the service, its tags and its icon', listed.resource?.serviceName === 'Pantessa' && (listed.resource.tags ?? []).length > 0 && /^https:\/\/www\.pantessa\.com\/.+\.png$/.test(listed.resource.iconUrl ?? '') && (listed.resource.description ?? '').length <= 500 && /\/api\/x402\/scan$/.test(listed.resource.url ?? ''), JSON.stringify(listed.resource).slice(0, 300))
  const li = listed.extensions?.bazaar?.info
  check('its discovery block is a POST with a JSON body, an example input and an example answer', li?.input?.type === 'http' && li.input.method === 'POST' && li.input.bodyType === 'json' && !!li.input.body?.handle && !!li.input.body?.sym && !!li.output?.example, JSON.stringify(li).slice(0, 300))

  // A wallet with nothing: the payment settles, buys the scan's answers, and the scan spends them.
  const h2 = handleFor()
  const scanHeader = headerOf(await payloadFor(scanWallet, scanRequired))
  const fresh = await post('/api/x402/scan', { handle: h2, sym: 'BTC' }, { 'PAYMENT-SIGNATURE': scanHeader })
  const freshBody = (await fresh.json()) as Paid
  check('a wallet with no answers pays $4 and the scan runs', fresh.status === 200 && freshBody.payment?.charged_usd === 4 && freshBody.payment.answers_bought === 400 && !!freshBody.payment.transaction && !!fresh.headers.get('payment-response'), `${fresh.status} ${JSON.stringify(freshBody).slice(0, 400)}`)
  check('what it bought was spent on the scan, or returned if the scan read nothing', [0, 400].includes(freshBody.payment?.answers_left ?? -1), String(freshBody.payment?.answers_left))

  const reused = await post('/api/x402/scan', { handle: handleFor(), sym: 'BTC' }, { 'PAYMENT-SIGNATURE': scanHeader })
  const reusedBody = (await reused.json()) as Paid
  check('a payment already taken does not pay for a second scan', reused.status === 409 && reusedBody.status === 'refused' && /sign a new authorization/.test(reusedBody.reason ?? ''), `${reused.status} ${JSON.stringify(reusedBody).slice(0, 200)}`)

  // An account that does not exist: whatever was bought stays on the wallet, and the answer says so.
  const gone = await post('/api/x402/scan', { handle: 'pantessa_nobody', sym: 'BTC' }, { 'PAYMENT-SIGNATURE': headerOf(await payloadFor(scanWallet, scanRequired)) })
  const goneBody = (await gone.json()) as Paid
  check('a scan of an account that does not exist never loses the payer\'s answers', gone.status >= 400 && gone.status !== 402 && goneBody.status === 'refused' && (goneBody.payment === undefined || (goneBody.payment.answers_left ?? 0) >= (freshBody.payment?.answers_left ?? 0)), `${gone.status} ${JSON.stringify(goneBody).slice(0, 400)}`)

  // ── The same two calls as MCP tools ──
  const client = new Client({ name: 'crypto-pay-drive', version: '0.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/api/x402/mcp`), { requestInit: { headers: INTERNAL } }))
  const tools = (await client.listTools()).tools.map((t) => t.name).sort()
  check('the MCP server lists its four tools', JSON.stringify(tools) === JSON.stringify(['buy_answers', 'called_it_record', 'called_it_scan', 'pantessa_prices']), tools.join(','))
  const textOf = (r: unknown) => JSON.parse(((r as { content?: { text?: string }[] }).content?.[0]?.text ?? 'null') as string)
  const prices = textOf(await client.callTool({ name: 'pantessa_prices', arguments: {} }))
  check('pantessa_prices says the prices from the code, and the tokens taken', prices.open === true && prices.scan.usd === 2 && prices.scan.answers === 200 && prices.pack.usd === 10 && (prices.tokens as { token: string }[]).map((t) => t.token).join() === 'USDC,USDT', JSON.stringify(prices.tokens))
  const h3 = handleFor()
  const unpaid = (await client.callTool({ name: 'called_it_scan', arguments: { handle: h3, sym: 'BTC' } })) as { isError?: boolean; structuredContent?: Required }
  check('an unpaid tool call answers isError with the challenge as structuredContent', unpaid.isError === true && unpaid.structuredContent?.x402Version === 2 && unpaid.structuredContent.accepts?.[0]?.amount === '4000000' && /\/api\/x402\/mcp$/.test(unpaid.structuredContent.resource.url) && (unpaid.structuredContent as unknown as { extensions?: { bazaar?: { info?: { input?: { toolName?: string; example?: { handle?: string } } } } } }).extensions?.bazaar?.info?.input?.toolName === 'called_it_scan' && !!(unpaid.structuredContent as unknown as { extensions?: { bazaar?: { info?: { input?: { example?: { handle?: string } } } } } }).extensions?.bazaar?.info?.input?.example?.handle, JSON.stringify(unpaid).slice(0, 300))
  const mcpPaid = (await client.callTool({ name: 'called_it_scan', arguments: { handle: h3, sym: 'BTC' }, _meta: { 'x402/payment': await payloadFor(mcpWallet, unpaid.structuredContent!) } })) as { isError?: boolean; _meta?: Record<string, { success?: boolean; transaction?: string }> }
  const mcpBody = textOf(mcpPaid) as Paid
  check('the paid tool call runs the scan and carries the settlement in _meta', !mcpPaid.isError && mcpBody.payment?.charged_usd === 4 && mcpBody.payment.wallet === mcpWallet.address.toLowerCase() && mcpPaid._meta?.['x402/payment-response']?.success === true, JSON.stringify(mcpPaid).slice(0, 500))
  const record = (await client.callTool({ name: 'called_it_record', arguments: { handle: h3, sym: 'BTC' } })) as { isError?: boolean }
  check('called_it_record reads the pair for free afterwards', !record.isError && typeof textOf(record)?.status === 'string')
  const buyAsk = (await client.callTool({ name: 'buy_answers', arguments: {} })) as { isError?: boolean; structuredContent?: Required }
  check('buy_answers asks for the pack\'s price', buyAsk.isError === true && buyAsk.structuredContent?.accepts?.[0]?.amount === '10000000')
  const bought = (await client.callTool({ name: 'buy_answers', arguments: {}, _meta: { 'x402/payment': await payloadFor(mcpWallet, buyAsk.structuredContent!) } })) as { isError?: boolean }
  const boughtBody = textOf(bought) as Paid
  check('buy_answers adds the pack to the paying wallet', !bought.isError && boughtBody.status === 'paid' && boughtBody.answers === 1000 && boughtBody.payment?.wallet === mcpWallet.address.toLowerCase(), JSON.stringify(boughtBody).slice(0, 300))
  const usdtMcpWallet = privateKeyToAccount(generatePrivateKey())
  const boughtT = (await client.callTool({ name: 'buy_answers', arguments: {}, _meta: { 'x402/payment': await payloadFor(usdtMcpWallet, buyAsk.structuredContent!, 1) } })) as { isError?: boolean; _meta?: Record<string, { success?: boolean; network?: string }> }
  const boughtTBody = textOf(boughtT) as Paid
  check('buy_answers takes USDT too, and its settlement names Arbitrum', !boughtT.isError && boughtTBody.status === 'paid' && boughtTBody.answers === 1000 && boughtTBody.payment?.paid_in === 'USDT' && boughtT._meta?.['x402/payment-response']?.network === 'eip155:42161', JSON.stringify(boughtT).slice(0, 400))
  await client.close()
  const batch = await fetch(`${BASE}/api/x402/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...INTERNAL }, body: JSON.stringify([1, 2, 3].map((id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'pantessa_prices', arguments: {} } }))) })
  check('a JSON-RPC batch is refused: one message, one count on the fence', batch.status === 400, String(batch.status))

  // ── Clean up this run's own rows (the scans are marked internal and stay, like every harness scan) ──
  if (existsSync('.env.local')) {
    const m = /^DATABASE_URL=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))
    if (m && !process.env.DATABASE_URL) process.env.DATABASE_URL = m[1].trim().replace(/^"|"$/g, '')
  }
  if (process.env.DATABASE_URL) {
    const { default: prisma } = await import('../lib/db')
    for (const w of [packWallet, scanWallet, mcpWallet, usdtWallet, scanWalletT, usdtMcpWallet].map((a) => a.address.toLowerCase())) {
      const rows = await prisma.cryptoPayment.findMany({ where: { payer: w } })
      check(`every row of ${w.slice(0, 8)} is internal, the double's kind, and granted or a proof`, rows.length > 0 && rows.every((r) => r.isInternal && r.kind === 'x402-fake' && (r.status === 'granted' || (r.status === 'proof' && r.answers === 0 && r.txHash === null))), JSON.stringify(rows.map((r) => [r.status, r.isInternal])))
      await prisma.creditLedgerEntry.deleteMany({ where: { ownerAddress: w } })
      await prisma.cryptoPayment.deleteMany({ where: { payer: w } })
    }
  }

  console.log(`\ncrypto-pay drive: ${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
