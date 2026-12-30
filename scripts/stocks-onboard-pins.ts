// Pantessa Checkout, the store owner's choice about tokenized stocks (squad stocks, 2026-12-29): the pins.
//   npm run pins:stocks-onboard
// Pure and source pins only. The served walk is scripts/checkout-merchant-drive.mjs (runStocks).
//
// What they hold: every store is told what it already has (a buyer's stock is sold for USDC in the buyer's own
// wallet) and the choice to receive the shares themselves is explained before it can be made; ONE component sends the
// request, the same request as before, and the settings and the first run both draw it; nothing about stocks is drawn
// where the server does not offer them; the first run leaves the choice off and its way on sends nothing; the words
// say what happens and never whether to do it; a wallet made at an email sign-in is told where its shares can be
// seen and moved, and what it lacks; a refusal is words a person can act on; a share-paid order is never USDC
// received, in the list, the email or the file.
import fs from 'node:fs'
import type { OrderRow } from '../lib/checkout/spec'

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? '✅' : '❌'} ${name}${!ok && extra ? ` (${extra})` : ''}`)
}
const src = (p: string) => fs.readFileSync(p, 'utf8')
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const DASH = 'components/dashboard/checkout'

async function main() {
  const W = await import('../components/dashboard/checkout/SetupWords')
  const S = W.SETTINGS_STOCKS
  const { DIRECT_NOTICE, MAX_DIRECT_LEGS, STOCK_CHAIN_LABEL, receivedOf } = await import('../lib/checkout/stock-direct')
  const choice = code(`${DASH}/StocksChoice.tsx`)
  const settings = code(`${DASH}/StoreSettings.tsx`)
  const next = code(`${DASH}/SetupNext.tsx`)
  const flow = code(`${DASH}/SetupFlow.tsx`)
  const page = code('app/dashboard/checkout/page.tsx')
  const panel = code(`${DASH}/OrdersPanel.tsx`)
  const route = code('app/api/checkout/merchant/route.ts')

  // ── One implementation, the same request, the server's checks untouched ──
  const dashFiles = fs.readdirSync(DASH).filter((f) => /\.tsx?$/.test(f)).map((f) => `${DASH}/${f}`).concat('app/dashboard/checkout/page.tsx')
  const senders = dashFiles.filter((f) => /acceptStocks: /.test(code(f)) && /method: 'PATCH'/.test(code(f)))
  check('one place flips it: only StocksChoice sends acceptStocks, with the same PATCH to /api/checkout/merchant and nothing else in the body', senders.join() === `${DASH}/StocksChoice.tsx` && /fetch\('\/api\/checkout\/merchant', \{ method: 'PATCH', headers: \{ 'content-type': 'application\/json' \}, body: JSON\.stringify\(\{ acceptStocks: to \}\) \}\)/.test(choice) && (choice.match(/fetch\(/g) ?? []).length === 1, senders.join())
  check('the settings and the first run both draw that one component', /<StocksChoice state=\{state\} merchant=\{m\} onSaved=\{onSaved\} \/>/.test(settings) && /<StocksChoice\s+state=\{state\}\s+merchant=\{m\}\s+onSaved=\{read\}\s+firstRun/.test(page) && !/acceptStocks: !/.test(settings))
  check('the route still checks the payout address before turning it on, refuses in a sentence, and its GET says whether stocks are offered', /if \(body\.acceptStocks && !\(await payeeCanHold\(payoutTo \?\? merchant\.payoutAddress\)\)\) return json\(\{ error: `[^`]*Nothing was changed\.` \}, 400\)/.test(route) && /stocksOffered: stockSourcesOn\(\)/.test(route))
  check('the page reads a refusal of that request as the address check, and nothing else as one', /else if \(to && res\.status === 400\) \{[\s\S]{0,160}setSaid\('refused'\)/.test(choice))

  // ── Nothing about stocks where the server does not offer them ──
  check('settings: the section is drawn only where stocks are offered or the store already has them on', /const showStocks = state\.stocksOffered === true \|\| m\.acceptStocks === true/.test(settings) && /\{showStocks \? \(\s*<Section id="cko-set-stocks"/.test(settings))
  check('first run: the screen comes only where the server offers stocks, after the store is made, and the store is still made with a name and a payout address only', /if \(state\.stocksOffered === true\) \{\s*setAfter\(way === 'site' \? 'keys' : 'link'\)\s*setRun\('choice'\)/.test(page) && /\{m && run === 'choice' \? \(/.test(page) && /body: JSON\.stringify\(\{ name: cleanName, payoutAddress: to \}\)/.test(flow) && !/acceptStocks|StocksChoice/.test(flow))
  check('store page: its one line is drawn only where the server offers stocks, and says on only when the store also said yes', /\{state\.stocksOffered === true \? \(\s*<p className="ckd-store__more" data-cko-store-line=\{accepts \? 'on' : 'off'\}>/.test(next) && /const accepts = takesStocks\(state\)/.test(next))
  check('what every store has is said only where offered; what a buyer sees is drawn only when the store is on AND offered', /\{offered \? \(\s*<div className="ckd-get" data-cko-stocks-have>/.test(choice) && /\{on && offered \? <BuyerSees \/> : null\}/.test(choice))
  const setupWords = src(`${DASH}/SetupWords.ts`)
  const block = /export const SETTINGS_STOCKS = \{[\s\S]*?\n\} as const/.exec(setupWords)?.[0] ?? ''
  check('every stock word of the dashboard\'s words file is inside SETTINGS_STOCKS', block.length > 2000 && !/\b(stock|stocks|shares|tokenized|Robinhood)\b/i.test(setupWords.replace(block, '').replace(/^\s*\/\/.*$|\/\*\*[\s\S]*?\*\//gm, '')))

  // ── The first run: once, off, one press on ──
  check('first run: the way on is one button that calls onDone and sends nothing; while off it reads "Leave it off and go on"', /<button type="button" className="ckd-btn ckd-btn--wide" disabled=\{busy\} onClick=\{onDone\} data-cko-stocks-skip=\{on \? 'go' : 'skip'\}>/.test(choice) && S.skip === 'Leave it off and go on' && /onDone=\{\(\) => \{\s*setRun\(after\)/.test(page))
  check('first run: the main button is the way on, and turning it on is the quiet button', /className="ckd-btn ckd-btn--sm ckd-btn--quiet" disabled=\{busy\} onClick=\{\(\) => void flip\(\)\} data-cko-stocks-toggle>/.test(choice))
  check('first run: the stepper does not move for it (it is part of the payout step)', /<SetupSteps at=\{1\} way=\{after === 'keys' \? 'site' : 'links'\} \/>/.test(page) && W.SETUP_STEPS.links.join() === 'Store,Payout,Link,Share' && W.SETUP_STEPS.site.join() === 'Store,Payout,Keys,Next')

  // ── The words ──
  const said = [S.haveTitle, S.have, S.what, S.choiceTitle, S.choiceName, ...Object.values(S.facts).flatMap(([k, v]) => [k, typeof v === 'function' ? (v as (x: never) => string)(('0x52e1…9c40' as unknown) as never) : v]), ...Object.values(S.wallet), S.lineOff, S.lineOn, S.refusedTitle, S.refused('0x52e1…9c40'), ...S.refusedDo, S.buyerLede, S.buyerSum, S.buyerNeeds, S.nowOn, S.nowOff, S.orderNoUsdc].join('\n')
  check('what every store has: sold for USDC in the buyer\'s own wallet, the store receives USDC, nothing to switch on', /sold for USDC in the buyer's own wallet/.test(S.have) && /you receive USDC on Base/.test(S.have) && /nothing to switch on/.test(S.have) && /can already pay/.test(S.lineOff) && /you receive USDC/.test(S.lineOff))
  check('the choice: what arrives and where', /shares themselves/.test(S.facts.arrives[1](MAX_DIRECT_LEGS)) && S.facts.arrives[1](MAX_DIRECT_LEGS).includes(`up to ${MAX_DIRECT_LEGS} together in one transaction`) && /No USDC arrives for that order/.test(S.facts.arrives[1](4)) && /same payout address, 0xab…cd, on Robinhood Chain/.test(S.facts.where[1]('0xab…cd')) && /different network from Base/.test(S.facts.where[1]('x')))
  check('the choice: what the shares are worth, and that their worth then moves with the market, said once and plainly', /worth the order's price at that moment/.test(S.facts.worth[1]) && (said.match(/moves with the market/g) ?? []).length === 1 && /up or down/.test(S.facts.worth[1]))
  check('the choice: what the owner needs: a wallet whose key they hold, not a contract wallet or an exchange deposit address, and ETH on Robinhood Chain to move shares', /recovery phrase or key you hold/.test(S.facts.need[1]) && /contract wallet/.test(S.facts.need[1]) && /deposit address at an exchange/.test(S.facts.need[1]) && /a little ETH on Robinhood Chain/.test(S.facts.need[1]))
  check('the choice: USDC still works and a picked stock is then sent, not sold (lib/checkout/fund-server leaves stock rows out of the conversion plan at such a store), how to turn it off, and the accountant line and no more about tax', /Nothing changes for a buyer who pays with USDC/.test(S.facts.usdc[1]) && /no longer offered at your store/.test(S.facts.usdc[1]) && !/a stock sold for USDC, or shares/.test(S.facts.usdc[1]) && /One press in your store settings/.test(S.facts.off[1]) && /your own accountant/.test(S.facts.books[1]) && !/\btax/i.test(said))
  const advice = said.match(/.{0,30}\b(recommend\w*|should|best|better|worth it|suggest\w*|good idea|upside|profit\w*|gains?|earn\w*|invest\w*|returns?|safe(ly)?|risk-free|grow\w*)\b.{0,30}/gi) ?? []
  check('no advice: the words say what happens, never whether to do it, and promise nothing about the shares', advice.length === 0, advice.slice(0, 3).join(' || '))
  const banned = said.match(/.{0,30}(stripe|paypal|yeetful|\binstant|subscri|recurring|\bfees?\b|pricing|partner|\$\s?\d|guarantee).{0,30}/gi) ?? []
  check('honest words: no price, no fee, no "instant", no payment company, no partner; Robinhood only as "Robinhood Chain"; the visible word is "store"', banned.length === 0 && (said.match(/Robinhood(?! Chain)/g) ?? []).length === 0 && !/\bmerchants?\b/i.test(said) && STOCK_CHAIN_LABEL === 'Robinhood Chain', banned.slice(0, 3).join(' || '))
  check('the wallet made at an email, Google or Apple sign-in: it can hold shares, they show on the Wallet page, it cannot be opened elsewhere today, and it has no ETH on Robinhood Chain unless the owner sent some', /made for you when you signed in with email, Google or Apple/.test(S.wallet.made) && /can hold shares on Robinhood Chain/.test(S.wallet.made) && /Wallet page here on Pantessa/.test(S.wallet.made) && /cannot be opened in another wallet app from here today/.test(S.wallet.made) && /Unless you have sent ETH to it on Robinhood Chain it has none/.test(S.wallet.made) && /cannot be moved/.test(S.wallet.made))
  const A = '0x52e1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa9c40'
  check('which wallet note is drawn: made at sign-in, the one signed in with, or some other address', W.payoutWalletKind(A, A.toUpperCase().replace('0X', '0x'), true) === 'made' && W.payoutWalletKind(A, A, false) === 'mine' && W.payoutWalletKind(A, `0x${'1'.repeat(40)}`, true) === 'other' && W.payoutWalletKind(A, null, true) === 'other' && /connector\?\.id === EMBEDDED_CONNECTOR_ID/.test(choice) && /W\.wallet\[kind\]/.test(choice))
  const embedded = code('components/EmbeddedAuth.tsx')
  const chains = code('lib/wallet-chains.ts')
  check('why that note may say "plain wallet": the sign-in makes an ordinary key pair, set up to sign on Robinhood Chain, and nothing on the site hands out its key', /ethereum: \{ createOnLogin: 'users-without-wallets' \}/.test(embedded) && /supportedChains: \[\.\.\.WALLET_CHAINS\]/.test(embedded) && /WALLET_CHAINS = \[[^\]]*robinhoodChain/.test(chains) && !/exportWallet|useExportWallet/.test(embedded))
  check('a refusal: nothing was changed, why, and three things to do, one of them a way to the payout address', /Nothing was changed/.test(S.refusedTitle) && /could not confirm that it can hold shares on Robinhood Chain/.test(S.refused('x')) && /the check did not go through/.test(S.refused('x')) && S.refusedDo.length === 3 && /Try again/.test(S.refusedDo[0]) && /change the payout address to a plain wallet/.test(S.refusedDo[1]) && /leave it off/.test(S.refusedDo[2]) && /href="#cko-set-payout" data-cko-stocks-refused-change/.test(choice))
  check('how to look at the shares: the address on the chain\'s own explorer, from the chain definition', /`\$\{robinhoodChain\.blockExplorers\.default\.url\}\/address\/\$\{address\}`/.test(choice) && /blockExplorers: \{\s*default: \{ name: 'Robinhood Chain Explorer', url: 'https:\/\/robinhoodchain\.blockscout\.com' \}/.test(code('lib/chains.ts')))
  check('what a buyer sees: a drawing with nothing to press, and the notice is the pay page\'s own sentence', /function BuyerSees\(\)/.test(choice) && !/<(button|a|input)\b/.test(/function BuyerSees\(\) \{[\s\S]*?\n\}/.exec(choice)?.[0] ?? '<a') && /\{DIRECT_NOTICE\}/.test(choice) && /taxable event/.test(DIRECT_NOTICE) && /made-up holdings/.test(S.buyerLede))

  // ── A share-paid order is never USDC received ──
  check('orders list: a share-paid order\'s USDC figure is called its price, with what arrived, its worth at the price read for this payment, and that no USDC was sent', /const inShares = o\.status === 'paid' && o\.paidWith === 'stock'/.test(panel) && /\{inShares \? `\$\{SETTINGS_STOCKS\.orderPrice\} ` : ''\}\{o\.amountUsdc\} USDC/.test(panel) && /inShares && typeof r\.valueUsd === 'number' \? ` \(worth \$\{r\.valueUsd\.toFixed\(2\)\} USD at the price read for this payment\)` : ''/.test(panel) && /\{inShares \? <span data-checkout-order-shares>\{SETTINGS_STOCKS\.orderNoUsdc\}<\/span> : null\}/.test(panel) && S.orderNoUsdc === 'Paid in shares. No USDC was sent for this order.')
  const { merchantOrder } = await import('../lib/checkout/spec')
  const { paidNotice } = await import('../lib/checkout/paid-mail')
  const { EXPORT_HEADER, ordersCsv } = await import('../lib/checkout/export')
  const TX = `0x${'cd'.repeat(32)}`
  const leg = (symbol: string, atoms: string, priceUsd: number, usd: number) => ({ symbol, token: `0x${'1'.repeat(40)}`, decimals: 18, atoms, priceUsd, priceAsOf: Date.parse('2026-12-29T10:00:00Z'), feed: 'pin', usd })
  const received = receivedOf({ legs: [leg('AAPL', '123400000000000000', 178.61, 22.04), leg('SPY', '31250000000000000', 670.72, 20.96)] }, TX)
  const row = (more: object = {}) => ({ id: 'co_abcdefghijklmnopqrstuvwx', merchantId: 'cm_pin', payoutAddress: `0x${'2'.repeat(40)}`, network: 'eip155:8453', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountAtomic: '43000000', displayCurrency: 'USD', displayAmount: '43.00', status: 'paid', payer: `0x${'3'.repeat(40)}`, txHash: TX, paidAt: new Date('2026-12-29T10:01:00Z'), createdAt: new Date('2026-12-29T10:00:00Z'), expiresAt: new Date('2026-12-29T10:15:00Z'), isInternal: false, description: 'Two nights in May', ...more }) as unknown as OrderRow
  const api = merchantOrder(row({ received }), 'https://x')
  check('the order the list reads carries paidWith and each share\'s worth, built by the real builder', api.paidWith === 'stock' && (api.received ?? []).length === 2 && (api.received as { valueUsd?: number }[]).every((r) => typeof r.valueUsd === 'number') && merchantOrder(row(), 'https://x').paidWith === 'usdc')
  const mail = paidNotice('Casa', row({ received }), 'https://www.pantessa.com')
  check('email: a share-paid order: price, what arrived, worth at the price read for this payment, no USDC sent, and no "Amount" line', mail.text.includes('Order price: 43.00 USDC') && mail.text.includes('Arrived: 0.1234 AAPL on Robinhood Chain + 0.03125 SPY on Robinhood Chain') && mail.text.includes('Worth at the price read for this payment: AAPL 22.04 USD + SPY 20.96 USD') && /No USDC was sent for this order/.test(mail.text) && /went straight to your payout address on Robinhood Chain/.test(mail.text) && /never holds your money or your shares/.test(mail.text) && !/^Amount:/m.test(mail.text) && !/USDC/.test(mail.subject), mail.text)
  check('email: its words are still text in the HTML, and it gives no advice', mail.html.includes('Worth at the price read for this payment') && !/\b(should|recommend|sell them|hold them)\b/i.test(mail.text))
  const csv = ordersCsv([row({ received }), row({ id: 'co_usdc' })]).slice(1).trim().split('\r\n').map((l) => l.split(','))
  const at = (r: string[], name: string) => r[EXPORT_HEADER.indexOf(name)]
  check('file: the same columns as before; a share-paid row has no USDC received and its shares with their worth at the price read for this payment; a USDC row is as it was', EXPORT_HEADER.join() === 'Order ID,Made at (UTC),Paid at (UTC),Status,Amount,Currency,USDC received,Other tokens received,Description,Reference,Pay link ID,Chain,Transaction,Paid from,Mode' && at(csv[1], 'USDC received') === '' && at(csv[1], 'Other tokens received') === '0.1234 AAPL (22.04 USD at the price read for this payment) + 0.03125 SPY (20.96 USD at the price read for this payment)' && at(csv[1], 'Chain') === 'Robinhood Chain' && at(csv[2], 'USDC received') === '43.00' && at(csv[2], 'Other tokens received') === '', csv[1]?.join('|'))
  check('orders list: a Robinhood Chain transaction links to the chain\'s explorer, the same one the chain definition names', /4663: 'https:\/\/robinhoodchain\.blockscout\.com\/tx\/'/.test(code(`${DASH}/SignalsShared.tsx`)) && !/explorer\.robinhood\.com/.test(dashFiles.map(code).join('\n')))

  console.log(`\nstocks onboard pins: ${pass} passed, ${fail} failed\n`)
  process.exit(fail ? 1 : 0)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
