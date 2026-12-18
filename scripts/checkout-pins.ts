// Pantessa Checkout's pins on their own (lib/checkout, 2026-12-18): `npm run pins:checkout`.
// The pure pins always; with DATABASE_URL readable from .env.local (the TEST database) the money path too, against
// the payment double. With BASE=http://localhost:<port> the served routes as well. Nothing here moves money.
import { checkoutFundingDbPins, checkoutFundingPins } from './checkout-funding-pins'
import { existsSync, readFileSync } from 'node:fs'
import { checkoutFatePins, checkoutMoneyPins, checkoutPins, checkoutServedPins } from './checkout-harness-pins'

if (!process.env.DATABASE_URL && existsSync('.env.local')) {
  const m = /^DATABASE_URL=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))
  if (m) process.env.DATABASE_URL = m[1].trim().replace(/^"|"$/g, '')
}

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, extra?: string) => {
  if (ok) pass++
  else {
    fail++
    console.log(`  FAIL  ${name}${extra ? `  (${extra})` : ''}`)
  }
}

async function main() {
  checkoutPins(check)
  await checkoutFatePins(check)
  await checkoutMoneyPins(check)
  checkoutFundingPins(check)
  await checkoutFundingDbPins(check)
  const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
  if (BASE) await checkoutServedPins(check, BASE)
  console.log(`\ncheckout pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served routes not walked: no BASE)'}\n`)
  process.exit(fail ? 1 : 0)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
