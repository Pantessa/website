// The crypto pay doors' part of `npm run test:api` (lib/crypto-pay, 2026-12-15).
//
//   cryptoPayPins        pure: the fences that keep the door shut, and what the browser will and will not sign.
//   cryptoPayServedPins  the served routes, written to hold whether this server's door is open (the payment double,
//                        CREDITS_X402_FAKE=1) or closed (the harness default). They never sign and never pay.
// The money path itself (verify, settle, grant, replay, races) is scripts/crypto-pay-pins.ts --db, and the paid calls
// end to end on a served build are scripts/crypto-pay-drive.ts and scripts/pay-usdc-drive.mjs.
import fs from 'node:fs'
import { USDC_DOMAIN, prepareBrowserPayment } from '../lib/crypto-pay/browser'
import { facilitatorChoice, usdtRail } from '../lib/crypto-pay/facilitator'
import * as spec from '../lib/crypto-pay/spec'

type Check = (name: string, ok: boolean, extra?: string) => void

const PAYTO = '0x9Cc0B7A0DdB091E17647d689206e730131E9892A'
const WALLET = `0x${'ab'.repeat(20)}`

export function cryptoPayPins(check: Check): void {
  // ── The fences ──
  check('crypto pay: with nothing set the door is closed; a pay-to address alone does not open Base mainnet', facilitatorChoice({}).kind === 'none' && facilitatorChoice({ CREDITS_PAY_TO: PAYTO }).kind === 'none' && facilitatorChoice({ CREDITS_PAY_TO: PAYTO, CDP_API_KEY_ID: 'a', CDP_API_KEY_SECRET: 'b' }).kind === 'cdp')
  check(
    'crypto pay: the payment double is off on every Vercel deployment and beside a real pay-to address; Base Sepolia is closed on every Vercel deployment',
    !spec.fakePayOn({ CREDITS_X402_FAKE: '1', VERCEL: '1' }) &&
      !spec.fakePayOn({ CREDITS_X402_FAKE: '1', VERCEL_ENV: 'production' }) &&
      !spec.fakePayOn({ CREDITS_X402_FAKE: '1', CREDITS_PAY_TO: PAYTO }) &&
      spec.fakePayOn({ CREDITS_X402_FAKE: '1' }) &&
      facilitatorChoice({ CREDITS_PAY_TO: PAYTO, CREDITS_X402_NETWORK: 'base-sepolia', VERCEL: '1', CDP_API_KEY_ID: 'a', CDP_API_KEY_SECRET: 'b' }).kind === 'none',
  )
  const pack = spec.packProduct()
  check('crypto pay: the USDC pack is the card pack (same answers, same dollars), and a scan is priced at the pack\'s rate', pack.answers === 1000 && pack.usd === 10 && spec.scanProductFor(100).usd === 1 && spec.usdToAtomic(10) === '10000000')

  // ── What the browser signs ──
  const challenge = (over: Record<string, unknown> = {}) => ({ x402Version: 2, resource: { url: 'https://www.pantessa.com/api/x402/answers' }, accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: USDC_DOMAIN[8453].address, amount: '10000000', payTo: PAYTO, extra: { name: 'Evil Coin', version: '9' }, ...over }] })
  const good = prepareBrowserPayment(challenge(), WALLET, { usd: 10 }, 1_800_000_000)
  check(
    'crypto pay (browser): the wallet is asked to sign exactly the pack in USDC on Base, under USDC\'s own EIP-712 domain from the page\'s table (never the challenge\'s), good for ten minutes',
    !('error' in good) && good.chainId === 8453 && good.domain.name === 'USD Coin' && good.domain.version === '2' && good.domain.verifyingContract === USDC_DOMAIN[8453].address && good.message.value === BigInt(10_000_000) && good.message.to === PAYTO && good.message.from === WALLET && good.message.validBefore === BigInt(1_800_000_600),
    JSON.stringify(good, (_k, v) => (typeof v === 'bigint' ? String(v) : v)).slice(0, 240),
  )
  const refused = (c: unknown) => 'error' in prepareBrowserPayment(c, WALLET, { usd: 10 })
  check(
    'crypto pay (browser): a challenge for another token, another amount, another chain or another scheme is never signed',
    refused(challenge({ asset: `0x${'12'.repeat(20)}` })) && refused(challenge({ amount: '10000001' })) && refused(challenge({ amount: '1000000000' })) && refused(challenge({ network: 'eip155:1' })) && refused(challenge({ scheme: 'upto' })) && refused({ x402Version: 1, accepts: [] }) && refused(null),
  )
  if (!('error' in good)) {
    const sent = JSON.parse(Buffer.from(good.header('0xsig'), 'base64').toString('utf8')) as { x402Version: number; payload: { signature: string; authorization: Record<string, string> } }
    check('crypto pay (browser): the payment header carries the signature and the authorization it covers, and nothing else in the payload', sent.x402Version === 2 && JSON.stringify(Object.keys(sent.payload).sort()) === '["authorization","signature"]' && sent.payload.authorization.value === '10000000' && /^0x[0-9a-f]{64}$/.test(sent.payload.authorization.nonce))
  }

  // ── USDT, the second rail ──
  const ARB_PAYTO = '0x1111111111111111111111111111111111111111'
  const CDP = { CDP_API_KEY_ID: 'a', CDP_API_KEY_SECRET: 'b' }
  check(
    'crypto pay (usdt): USDT on Arbitrum is offered only beside an open USDC door on Base mainnet, through Coinbase\'s facilitator, to its own pay-to address; never alone, never to the USDC address, never in a testnet drill, never by the double beside a real address',
    usdtRail({ CREDITS_PAY_TO: PAYTO, ...CDP, CREDITS_PAY_TO_ARBITRUM: ARB_PAYTO })?.payTo === ARB_PAYTO &&
      usdtRail({ CREDITS_PAY_TO: PAYTO, ...CDP }) === null &&
      usdtRail({ ...CDP, CREDITS_PAY_TO_ARBITRUM: ARB_PAYTO }) === null &&
      usdtRail({ CREDITS_PAY_TO: PAYTO, CREDITS_PAY_TO_ARBITRUM: ARB_PAYTO }) === null &&
      usdtRail({ CREDITS_PAY_TO: PAYTO, ...CDP, CREDITS_PAY_TO_ARBITRUM: ARB_PAYTO, CREDITS_X402_NETWORK: 'base-sepolia' }) === null &&
      usdtRail({ CREDITS_X402_FAKE: '1', CREDITS_PAY_TO_ARBITRUM: ARB_PAYTO }) === null &&
      usdtRail({}) === null,
  )
  const USDT = spec.USDT_TOKEN
  const both = { x402Version: 2, resource: { url: 'https://www.pantessa.com/api/x402/answers' }, accepts: [{ scheme: 'exact', network: USDT.network, asset: USDT.address, amount: '10000000', payTo: ARB_PAYTO, extra: { name: 'Evil Tether', version: '9' } }, { scheme: 'exact', network: 'eip155:8453', asset: USDC_DOMAIN[8453].address, amount: '10000000', payTo: PAYTO }] }
  const inUsdt = prepareBrowserPayment(both, WALLET, { usd: 10, token: 'USDT' }, 1_800_000_000)
  const inUsdc = prepareBrowserPayment(both, WALLET, { usd: 10 }, 1_800_000_000)
  check(
    'crypto pay (usdt, browser): the USDT button signs the pack in Tether on Arbitrum, to the USDT address, under Tether\'s own domain from the page\'s table; the USDC button still signs USDC on Base whatever order the offers come in',
    !('error' in inUsdt) && inUsdt.symbol === 'USDT' && inUsdt.chainId === 42161 && inUsdt.domain.name === 'USD\u20AE0' && inUsdt.domain.version === '1' && inUsdt.domain.verifyingContract === USDT.address && inUsdt.message.to === ARB_PAYTO && inUsdt.message.value === BigInt(10_000_000) &&
      !('error' in inUsdc) && inUsdc.symbol === 'USDC' && inUsdc.chainId === 8453 && inUsdc.message.to === PAYTO,
  )
  const usdtOffer = (over: Record<string, unknown>) => ({ ...both, accepts: [{ ...both.accepts[0], ...over }] })
  check(
    'crypto pay (usdt, browser): a "USDT" offer on another chain, at another contract, for another amount, or missing altogether is never signed',
    'error' in prepareBrowserPayment(usdtOffer({ network: 'eip155:8453' }), WALLET, { usd: 10, token: 'USDT' }) &&
      'error' in prepareBrowserPayment(usdtOffer({ asset: `0x${'12'.repeat(20)}` }), WALLET, { usd: 10, token: 'USDT' }) &&
      'error' in prepareBrowserPayment(usdtOffer({ amount: '10000001' }), WALLET, { usd: 10, token: 'USDT' }) &&
      'error' in prepareBrowserPayment(challenge(), WALLET, { usd: 10, token: 'USDT' }) &&
      'error' in prepareBrowserPayment(usdtOffer({}), WALLET, { usd: 10 }),
  )

  // ── Source fences ──
  const button = fs.readFileSync('components/PayWithUsdc.tsx', 'utf8')
  check(
    'crypto pay (sources): the Pay with USDC button aligns the wallet\'s chain before asking for the signature, files a wallet error, posts only to /api/x402/answers, draws nothing where the door is closed, and with no wallet hands the press to connect-to-act (it pays only once an address is here)',
    button.indexOf('switchChainAsync({ chainId: prepared.chainId })') > 0 && button.indexOf('switchChainAsync({ chainId: prepared.chainId })') < button.indexOf('signTypedDataAsync(') && /reportWalletRefusal\(/.test(button) && (button.match(/fetch\('\/api\/x402\/answers'/g) ?? []).length === 2 && !/fetch\((?!'\/api\/x402\/answers')/.test(button) && /if \(!open\) return null/.test(button) && /onClick=\{\(\) => act\('USDC'\)\}/.test(button) && /onClick=\{\(\) => act\('USDT'\)\}/.test(button) && !/onClick=\{\(\) => void pay\(/.test(button) && /if \(!wanted \|\| !isConnected \|\| !address\) return/.test(button) && /useConnectToAct\(/.test(button),
  )
  const doors = fs.readFileSync('lib/crypto-pay/doors.ts', 'utf8')
  const accept = fs.readFileSync('lib/crypto-pay/accept.ts', 'utf8')
  check(
    'crypto pay (sources): the scan door records a proof of wallet before the scan runs and refuses a payment already taken; no door or route reads a session or a cookie',
    doors.indexOf('await recordProof(v') > 0 && doors.indexOf('await recordProof(v') < doors.indexOf('outcome = await runScan(') && /if \(paid\.replay\) return refusal\(409/.test(doors) && ![doors, accept, ...['answers/route.ts', 'scan/route.ts', '[transport]/route.ts'].map((f) => fs.readFileSync(`app/api/x402/${f}`, 'utf8'))].some((src) => /getSession|cookies\(\)|sessionAddress/.test(src)),
  )
}

export async function cryptoPayServedPins(check: Check, BASE: string): Promise<void> {
  const info = (await (await fetch(`${BASE}/api/x402/answers`)).json().catch(() => null)) as { open?: unknown; answers?: number; usd?: number; network?: string; tokens?: { token?: string; chain?: string }[] } | null
  check('crypto pay (served): GET /api/x402/answers says whether the door is open and the pack\'s price', typeof info?.open === 'boolean' && info.answers === 1000 && info.usd === 10 && /^eip155:(8453|84532)$/.test(info.network ?? ''), JSON.stringify(info))
  const open = info?.open === true
  const named = (info?.tokens ?? []).map((t) => `${t.token}@${t.chain}`)
  check('crypto pay (served): it names the tokens it takes: none where the door is closed, USDC first where it is open, USDT only on Arbitrum', Array.isArray(info?.tokens) && (open ? named[0]?.startsWith('USDC@') === true : named.length === 0) && named.filter((n) => n.startsWith('USDT@')).every((n) => n === 'USDT@Arbitrum'), named.join(','))
  const ask = await fetch(`${BASE}/api/x402/answers`, { method: 'POST' })
  const body = (await ask.json().catch(() => ({}))) as { x402Version?: number; accepts?: { amount?: string; scheme?: string }[]; status?: string; reason?: string }
  check(
    `crypto pay (served): an unpaid POST is the x402 challenge where the door is open and a refusal in words where it is closed, never a 500 (door ${open ? 'open' : 'closed'} here)`,
    open ? ask.status === 402 && body.x402Version === 2 && body.accepts?.[0]?.amount === '10000000' && body.accepts[0].scheme === 'exact' && !!ask.headers.get('payment-required') : ask.status === 503 && body.status === 'refused' && /by card/.test(body.reason ?? ''),
    `${ask.status} ${JSON.stringify(body).slice(0, 160)}`,
  )
  const junk = await fetch(`${BASE}/api/x402/answers`, { method: 'POST', headers: { 'PAYMENT-SIGNATURE': 'not a payment' } })
  check('crypto pay (served): a PAYMENT-SIGNATURE that is not a payment is a 400 in words', junk.status === 400 && /Nothing was charged/.test(((await junk.json().catch(() => ({}))) as { reason?: string }).reason ?? ''), String(junk.status))
  const badHandle = await fetch(`${BASE}/api/x402/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: 'not a handle!!', sym: 'BTC' }) })
  const noBody = await fetch(`${BASE}/api/x402/scan`, { method: 'POST' })
  // A call with no payment and no input is a price question (a catalog probes a route that way): the challenge where
  // the door is open, "not switched on" where it is closed. A bad handle is still refused before any challenge.
  check('crypto pay (served): the scan door refuses a bad handle before any challenge, and answers an empty call with its price', badHandle.status === 400 && noBody.status === (open ? 402 : 503), `${badHandle.status} ${noBody.status}`)
  const batch = await fetch(`${BASE}/api/x402/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }]) })
  check('crypto pay (served): the MCP door refuses a JSON-RPC batch', batch.status === 400, String(batch.status))
  const page = await (await fetch(`${BASE}/pricing`)).text()
  check('crypto pay (served): /pricing sells the pack by card, and shows the USDC button to a visitor with no wallet exactly where the door is open', /Buy \$10<span[^>]*> by card</.test(page) && /data-pay-usdc/.test(page) === open && (!open || /data-pay-wallet="none"/.test(page)))
  check('crypto pay (served): the subscription button says how it is paid', />Pay by Card</.test(page))
}
