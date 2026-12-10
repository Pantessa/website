// lib/onramp.ts — the fiat on-ramp door, planned around the user's INTENT.
//
// The only TRUE dead end in the funnel. A wallet holding nothing on any chain
// we can bridge from gets an honest refusal and NO artifact: "top up USDC or
// ETH on Base, Ethereum, or Arbitrum, tell me when it's there" is homework,
// not an action. Measured on the live /i/buy-aapl link (2026-08-27):
// 55 opened → 31 connected → 14 built. The 17 that connected and never got an
// artifact are this gap, and preflight:house can never see it because it runs
// with the funded burner.
//
// This module turns that refusal into ONE chip. Two properties carry it:
//
//   1. THE INTENT SURVIVES THE ROUND TRIP. A fund chip is a normal
//      ClarifyOption, so it still carries `resume` — the original ask,
//      restated. The on-ramp takes the user off our page; when they come back
//      the resume fires and the ask they arrived with is still the ask. A
//      funding flow that loses the intent is just a link to an exchange.
//
//   2. FAIL CLOSED. Unconfigured → no chip at all, and every refusal reads
//      exactly as it does today. Same door discipline as the x402 paid tier:
//      a half-configured on-ramp must never render a button that 500s.
//
// ── PROVIDER: STRIPE (2026-09-04) ─────────────────────────────────────────
// Was Coinbase Onramp (CDP). Switched when the Stripe crypto onramp
// application was accepted. Stripe is the merchant of record and owns KYC,
// fraud and disputes; we mint a session server-side and redirect to the
// Stripe-hosted onramp at crypto.link.com, which is the same "open a tab,
// come back when it lands" shape the CDP flow had — so the chip, the consent
// signature and the resume contract are all unchanged.
//
// What DID change, and why it matters more than the vendor swap:
//
// ── THE ASSET IS NOW ETH, NOT USDC ────────────────────────────────────────
// The wallet we are funding is EMPTY. Empty means no gas. Delivering a stable
// into it lands money that cannot move itself — precisely the gas-stranded
// state the funding layer already has to apologise for elsewhere ("$20 USDC
// Base (no gas)", #499/#549). The user pays a card fee to arrive at a second
// wall, which is the worst possible second impression.
//
// ETH is the native asset on both networks here, so one delivery covers the
// gas AND the value, and the first hop needs no ERC-20 approval. Everything
// downstream already treats ETH as a first-class funding source: classify-
// FundingBalances (lib/funding-plan) reserves GAS_RESERVE_ETH and offers the
// rest, and the Robinhood/LiFi cascade (lib/lifi-bridge) carries ETH origins
// through fundSegment's "using eth" clause. So the ETH→USDC / →USDG swap the
// plan needs is not new code — it is the cascade that was already there,
// finally being handed an origin it can spend.
//
// Stripe cannot deliver to Robinhood Chain (4663) — no on-ramp reaches a
// custom Orbit chain. It lands ETH on a FUNDING_SCAN chain and the existing
// cascade carries it the rest of the way, so every plan here is denominated
// on a chain the scan reads and the bridge stays the layer that crosses.
//
// ── THE DEFAULT LANE IS ETHEREUM MAINNET, NOT BASE (2026-09-07) ───────────
// Base was the first default: cheapest gas, the lane every funding chip
// already used. It lasted three days. Stripe gates each currency+network
// pair by the customer's HOME ADDRESS, and the first real US session walled
// AFTER Link login + KYC with "Sorry, ETH (Base) isn't yet supported at your
// home address" — and, because we lock the session to a single network, the
// "Choose a different currency" button it offers has nothing to choose. The
// user paid in attention (a login and an identity check) and got nothing.
//
// ETH on Ethereum is the pair Stripe supports most widely, so it is the
// default; Base stays a valid lane a caller can ask for when it knows the
// customer can take it. The price of the switch is real and is carried
// honestly in the numbers below: mainnet keeps back 0.002 ETH instead of
// 0.0002, so an Ethereum preset is a few dollars higher for the same plan
// (ONRAMP_ETH_KEEP_USD), and the bridge leg pays L1 gas. Both are cheaper
// than a KYC round trip that ends at a wall.

import type { ClarifyOption } from '@/lib/clarify'
import { fundingOriginWords } from '@/lib/funding-origins'

/** Networks Stripe's onramp can deliver to that our funding scan also reads.
 *
 *  ARBITRUM IS GONE, deliberately: Stripe's destination_network enum has no
 *  arbitrum (base, ethereum, optimism, polygon, celo, worldchain, sui, tempo
 *  + the non-EVM chains), and Coinbase's did. Offering a network the provider
 *  will reject at their door reads to the user as our bug, so the type is the
 *  fence — lib/clarify's FUND_NETWORKS mirrors it and clamps anything else
 *  back to a plain chip. Ethereum is the default lane (ONRAMP_DEFAULT_
 *  NETWORK); Base is kept as the cheaper lane for a caller that knows the
 *  customer's address can take it. */
export type OnrampNetwork = 'base' | 'ethereum'

/** Where a chip delivers unless its caller knows better. Ethereum, not Base —
 *  see THE DEFAULT LANE in the header: Stripe's per-address support for ETH
 *  on Base walled a real US customer after KYC, and a locked session cannot
 *  fall back. Changing this constant changes every fund chip's chain, the
 *  consent text the wallet shows and the preset arithmetic, so the harness
 *  pins it by name. */
export const ONRAMP_DEFAULT_NETWORK: OnrampNetwork = 'ethereum'

/** The chain's name as the reply copy says it ("it lands as ETH on Ethereum").
 *  Keyed by OnrampNetwork so a new lane cannot ship without its word. */
export const ONRAMP_NETWORK_LABEL: Record<OnrampNetwork, string> = {
  base: 'Base',
  ethereum: 'Ethereum',
}

/** Stripe's `destination_network` enum value per network. Identity today —
 *  it exists so the wallet-address asymmetry below has a sibling and neither
 *  gets "simplified" into a bare string. */
export const STRIPE_NETWORK: Record<OnrampNetwork, string> = {
  base: 'base',
  ethereum: 'ethereum',
}

/** Stripe's `wallet_addresses[…]` KEY per network — and no, it does not match
 *  the network enum. The network is `base`; the address key is `base_network`
 *  (their object is keyed avalanche / base_network / bitcoin / celo /
 *  ethereum / optimism / polygon / sui / tempo / worldchain / …). On Ethereum
 *  the two words agree, which is precisely what makes Base easy to get wrong.
 *
 *  Verified against the live API 2026-09-04: the intuitive `wallet_addresses
 *  [base]` is rejected outright — HTTP 400, `parameter_unknown`, "Received
 *  unknown parameter: wallet_addresses[base]". So the failure is loud, but it
 *  is loud only ON A LIVE CALL, and it takes the funding path down for every
 *  user at once behind a generic "Could not start the funding session". That
 *  is the argument for a named map plus a harness pin over a template
 *  string: the mistake becomes catchable without spending a request. */
export const STRIPE_WALLET_KEY: Record<OnrampNetwork, string> = {
  base: 'base_network',
  ethereum: 'ethereum',
}

/** Stripe's ENTIRE `source_currency` enum — two values, verified against the
 *  API reference 2026-09-07. That is what makes the country map below a
 *  two-way choice rather than a currency table: there is no third answer to
 *  get wrong, and a European who cannot pay in EUR has only USD left.
 *
 *  We used to hardcode `usd`. It is a DEFAULT, not a lock (Stripe: "Users can
 *  still select a different currency in the onramp UI"), which is exactly how
 *  the bug hid: a customer in Portugal was shown a dollar checkout, it failed,
 *  and they had to find the currency switcher themselves. Every step before
 *  that — the ask, the plan, the consent signature, the KYC — was already
 *  spent by the time they hit it. */
export const ONRAMP_SOURCE_CURRENCIES = ['usd', 'eur'] as const
export type OnrampSourceCurrency = (typeof ONRAMP_SOURCE_CURRENCIES)[number]

/** Where EUR is the better default of the two Stripe offers. Broader than the
 *  euro area on purpose: Stripe has no PLN, SEK, DKK, CHF or GBP here, so for
 *  a customer in Warsaw or London the real question is not "is EUR their
 *  currency" but "which of dollars and euros is their card more likely to
 *  take" — and in Europe that is euros. Everywhere else on earth defaults to
 *  USD, which is both Stripe's widest lane and the status quo.
 *
 *  ISO-3166-1 alpha-2, upper case, as the geo headers report them. */
export const ONRAMP_EUR_COUNTRIES: ReadonlySet<string> = new Set([
  // Euro area
  'AT', 'BE', 'HR', 'CY', 'EE', 'FI', 'FR', 'DE', 'GR', 'IE',
  'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PT', 'SK', 'SI', 'ES',
  // EU, own currency — no Stripe onramp lane for any of them
  'BG', 'CZ', 'DK', 'HU', 'PL', 'RO', 'SE',
  // EEA / Europe outside the EU
  'CH', 'GB', 'IS', 'LI', 'NO',
  // Microstates and unilateral euro users
  'AD', 'MC', 'ME', 'SM', 'VA', 'XK',
])

/** Which of Stripe's two fiat currencies to open the checkout in.
 *
 *  FAILS OPEN TO USD. An unknown country is the status quo, and the status
 *  quo is a checkout the user can still switch by hand — whereas guessing EUR
 *  for someone in Ohio would break a case that works today. */
export function onrampSourceCurrencyFor(country: string | null | undefined): OnrampSourceCurrency {
  if (typeof country !== 'string') return 'usd'
  const cc = country.trim().toUpperCase()
  return ONRAMP_EUR_COUNTRIES.has(cc) ? 'eur' : 'usd'
}

/** The customer's country from the edge's own geo headers, or null when the
 *  platform did not resolve one.
 *
 *  Vercel sets `x-vercel-ip-country` on every request; Cloudflare's
 *  `cf-ipcountry` is read too so a preview behind a different proxy is not
 *  silently country-less. Both use `XX` (and Cloudflare `T1`, for Tor) to
 *  mean "could not tell" — which must read as null, not as a country code
 *  that happens to miss the EUR set. Never trust a client-supplied value:
 *  this is only ever read from headers the platform writes. */
export function onrampCountryFrom(headers: Headers): string | null {
  for (const h of ['x-vercel-ip-country', 'cf-ipcountry']) {
    const raw = headers.get(h)?.trim().toUpperCase()
    if (raw && /^[A-Z]{2}$/.test(raw) && raw !== 'XX' && raw !== 'T1') return raw
  }
  return null
}

/** USD per 1 EUR when the live ECB rate is unreachable (lib/ecb-fx).
 *
 *  Deliberately BELOW the recent trading range (~1.05-1.20 since 2023), so a
 *  stale-rate day over-provisions rather than under-funds — the same
 *  asymmetry as ONRAMP_HEADROOM. At the live 1.16 it presents about 7% more
 *  euros than the plan strictly needs; at parity it would present about 7%
 *  fewer, which the preset's own 15% headroom still covers. */
export const EUR_USD_FALLBACK = 1.08

/** Bounds on any rate we will actually spend. A malformed feed that parsed to
 *  0.01 would preset thousands of euros; one that parsed to 100 would preset
 *  pennies and buy nothing. EUR/USD has never left this band. */
export const EUR_USD_MIN = 0.5
export const EUR_USD_MAX = 2

/** The `source_amount` for a session, in `currency`.
 *
 *  USD is the identity case and MUST stay byte-identical to what shipped
 *  before this function existed. For EUR the plan is converted at
 *  `usdPerEur` and rounded UP — Stripe rejects fractional minor units, and
 *  over-provisioning leaves the user ETH they own while under-provisioning
 *  burns a card payment to arrive at the same wall.
 *
 *  Pure, so the harness pins the arithmetic rather than a live rate. */
export function onrampSourceAmount(
  presetFiatUsd: number,
  currency: OnrampSourceCurrency,
  usdPerEur: number,
): number {
  if (currency === 'usd') return presetFiatUsd
  const rate = Number.isFinite(usdPerEur) && usdPerEur >= EUR_USD_MIN && usdPerEur <= EUR_USD_MAX ? usdPerEur : EUR_USD_FALLBACK
  return Math.max(1, Math.ceil(presetFiatUsd / rate))
}

/** Assets we can both buy at Stripe and plan with downstream. ETH is what the
 *  chip emits (it is the gas); USDC stays valid because the funding scan
 *  reads it and the consent signature has to bind whatever we send. */
export const ONRAMP_ASSETS = ['ETH', 'USDC'] as const
export type OnrampAsset = (typeof ONRAMP_ASSETS)[number]

/** Stripe's `destination_currency` enum value per asset (lowercase codes). */
export const STRIPE_CURRENCY: Record<OnrampAsset, string> = { ETH: 'eth', USDC: 'usdc' }

/** Native, so it funds its own gas. See the ASSET note in the header. */
export const ONRAMP_ASSET: OnrampAsset = 'ETH'

/** Narrow an asset string to one we can actually deliver, else null. */
export function onrampAssetOf(raw: unknown): OnrampAsset | null {
  if (typeof raw !== 'string') return null
  const up = raw.trim().toUpperCase()
  return (ONRAMP_ASSETS as readonly string[]).includes(up) ? (up as OnrampAsset) : null
}

// ── WHAT A CHECKOUT CAN SELL, BY CURRENCY (2026-09-17) ────────────────────
// Stripe minting a session doesn't mean Stripe can price it. The watchlist
// rail's "Buy USDC", opened from Portugal (EUR checkout, locked to USDC on
// Ethereum), landed on "An unknown error occurred" with Receive 0 and
// Continue dead. The hosted page's own quote call had answered HTTP 499
// `liquidity_api_error` ("An unrecoverable server error was encountered").
// We never see that: the create call is a clean 200, and the wall is on
// Stripe's page, after the wallet has signed the consent.
//
// Measured against that quote call the same day, on our account AND on
// Stripe's own crypto.link.com account (so it isn't ours):
//   EUR → USDC on Ethereum: 58 of 60 failed, at every amount from €22 to
//     €400, debit and credit alike. On Base, Solana and Polygon, every
//     sample failed.
//   EUR → ETH on Base: `crypto_onramp_invalid_currency_pair`. It isn't a euro
//     pair at all (Stripe's docs: ETH (Base) "isn't supported in the EU").
//   EUR → ETH on Ethereum: 20 of 20 priced (Bitstamp).
//   USD → every lane here priced on every sample (Zero Hash).
// Stripe's availability table still lists USDC (Ethereum) for the EU. The
// docs and the live quote disagree, and the quote is what the customer sees.
//
// A dollar checkout doesn't get a European around it: that's the checkout
// that failed after Link login + KYC on 2026-09-07 (the currency note above).
// So the euro lanes are all Europe can buy.
//
// Per currency the table is an ALLOWLIST, so a pair nobody has priced stays
// closed. When Stripe prices a pair, add it here; the rail and the dashboard
// card offer it again with no other change.

/** One thing a card checkout can deliver: an asset on a network. */
export interface OnrampLane {
  asset: OnrampAsset
  network: OnrampNetwork
}

/** Every lane this module can mint, in offer order: ETH first (it pays its
 *  own gas), the default network first. */
export const ONRAMP_LANES: readonly OnrampLane[] = [
  { asset: 'ETH', network: 'ethereum' },
  { asset: 'ETH', network: 'base' },
  { asset: 'USDC', network: 'ethereum' },
  { asset: 'USDC', network: 'base' },
]

const laneKey = (lane: { asset: string; network: string }): string => `${lane.asset}@${lane.network}`

/** The lanes Stripe prices in each checkout currency, keyed `ASSET@network`.
 *  Measured, not taken from the docs; see the note above. */
export const ONRAMP_SELLABLE: Record<OnrampSourceCurrency, ReadonlySet<string>> = {
  usd: new Set(['ETH@ethereum', 'ETH@base', 'USDC@ethereum', 'USDC@base']),
  eur: new Set(['ETH@ethereum']),
}

/** Can a checkout in `currency` price this lane? */
export function onrampSellable(lane: { asset: string; network: string }, currency: OnrampSourceCurrency): boolean {
  return ONRAMP_SELLABLE[currency]?.has(laneKey(lane)) === true
}

/** The lanes a checkout in `currency` can sell, in offer order. */
export function onrampSellableLanes(currency: OnrampSourceCurrency): OnrampLane[] {
  return ONRAMP_LANES.filter((lane) => onrampSellable(lane, currency))
}

/** The lanes EVERY checkout sells: what a surface offers when it couldn't
 *  learn which checkout this visitor gets. ETH on Ethereum today, which is
 *  also the lane every chat fund chip uses (ONRAMP_ASSET on
 *  ONRAMP_DEFAULT_NETWORK). */
export const ONRAMP_LANES_EVERYWHERE: readonly OnrampLane[] = ONRAMP_LANES.filter((lane) =>
  ONRAMP_SOURCE_CURRENCIES.every((currency) => onrampSellable(lane, currency)),
)

export function onrampHasLane(lanes: readonly OnrampLane[], lane: { asset: string; network: string }): boolean {
  return lanes.some((l) => l.asset === lane.asset && l.network === lane.network)
}

/** The refusal for a lane this checkout can't price. It says what can't be
 *  sold and in which currency, and names a lane that does sell there. */
export function onrampUnsellableMessage(lane: { asset: string; network: OnrampNetwork }, currency: OnrampSourceCurrency): string {
  const money = currency === 'eur' ? 'euros' : 'dollars'
  const what = `${lane.asset} on ${ONRAMP_NETWORK_LABEL[lane.network] ?? lane.network}`
  const works = onrampSellableLanes(currency)[0]
  return works
    ? `Stripe can't sell ${what} for ${money} right now. ${works.asset} on ${ONRAMP_NETWORK_LABEL[works.network]} works: buy that instead, or send ${lane.asset} to this wallet.`
    : `Stripe can't sell ${what} for ${money} right now. You can still send ${lane.asset} to this wallet.`
}

/** What this visitor can buy by card. Decided from the same edge country
 *  read the session route uses, so the buttons a surface shows are exactly
 *  the lanes the route will mint. */
export interface OnrampOffer {
  /** This deployment can mint a Stripe session (onrampEnabled). */
  enabled: boolean
  /** The checkout currency this visitor gets (onrampSourceCurrencyFor). */
  currency: OnrampSourceCurrency
  /** The lanes that checkout can sell, in offer order; none when closed. */
  lanes: OnrampLane[]
}

export function onrampOfferFor(headers: Headers, enabled: boolean = onrampEnabled()): OnrampOffer {
  const currency = onrampSourceCurrencyFor(onrampCountryFrom(headers))
  return { enabled, currency, lanes: enabled ? onrampSellableLanes(currency) : [] }
}

/** The smallest preset any checkout opens at.
 *
 *  Sized 2026-09-03 against a $9 parity floor: a bridged value leg had to
 *  clear MIN_VALUE_LEG_USD (lib/lifi-bridge) and a gas-bearing segment
 *  carries GAS_LEG_USD ($2) on top, so ~$11 had to SURVIVE to the wallet.
 *  Against that, a preset loses Stripe's network fee on the way in, and
 *  ORIGIN_ETH_KEEPBACK + ETH_TWO_LEG_HEADROOM_USD + the floor() in the origin
 *  scan on the way out (~$2 on Base). $15 was the first round number that
 *  cleared both ends.
 *
 *  The parity floor dropped to $3 on 2026-09-21 (LiFi legs got ten times
 *  cheaper), so on Base this could now be ~$8. It was deliberately NOT moved
 *  with it: it is a price a stranger sees on every card chip, and it is also
 *  the clamp the session route applies to every preset, deliveries included.
 *  On the default Ethereum lane the L1 keep-back decides the preset long
 *  before this does. Lowering it is a pricing call, not a derivation.
 *
 *  It cannot import those constants — lib/lifi-bridge is server-side and this
 *  module is imported by a client component — so scripts/test-api.ts owns the
 *  cross-check and fails if the parity floor moves ABOVE what it covers. */
export const ONRAMP_MIN_USD = 15

/** Ceiling on any preset — mirrors clarify's MAX_FUND_USD clamp. */
export const ONRAMP_MAX_USD = 500

/** Headroom over the plan, as a fraction of it. Was 10% for a stable bought
 *  through Coinbase; 15% now because an ETH preset is spent three times over
 *  before the plan sees it:
 *
 *    • Stripe's onramp fee comes out of the fiat (their own worked example
 *      returns a $4.04 transaction fee + $0.07 network fee on $100.00),
 *    • ETH drifts between the preset and settlement — minutes, but a card
 *      purchase is not instant and the plan is denominated in dollars,
 *    • the ETH→stable leg pays gas, slippage and our own 20bps.
 *
 *  The asymmetry decides the direction to round: over-provisioning leaves the
 *  user ETH in their own wallet, which is theirs and which the next ask can
 *  spend. Under-provisioning burns a card payment AND a KYC round trip to
 *  arrive at the same wall. Round up. */
export const ONRAMP_HEADROOM = 0.15

/** Dollars of ETH that never reach the plan because the origin scan keeps
 *  them back: ORIGIN_ETH_KEEPBACK (0.0002 ETH on Base, 0.002 on mainnet)
 *  keeps the wallet signable after the leg, ETH_TWO_LEG_HEADROOM_USD covers
 *  a gas-bearing segment's first leg, and classifyFundingBalances floor()s
 *  the movable row to whole dollars.
 *
 *  Carried in USD rather than ETH, and carried HIGH, because this module is
 *  pure and has no price feed — the same round-up asymmetry as ONRAMP_HEADROOM
 *  applies. Mainnet: 0.002 ETH keep-back + $1 two-leg headroom + up to $1 to
 *  the floor() — about $7 at $2,500/ETH, $10 at $4,000/ETH. With the plan's
 *  own 15% headroom on top, the smallest plan ($12.5, the $10 AAPL buy)
 *  still funds from the landed ETH through ~$5,000/ETH — the harness pins
 *  $2k–$5k against the real planner — and a wallet that ends up a dollar
 *  short above that is still gas-funded and offered the downsized plan, not
 *  walled. Stripe's fee rides ON TOP of the preset (the full source amount
 *  converts; live 2026-09-04), so nothing here budgets for it. Was $16 when Ethereum was the
 *  lane nobody used (a fence sized for $7,000/ETH); now that it is the DEFAULT
 *  lane, every dollar here is a dollar on every fund chip a stranger sees —
 *  $30 to buy $10 of AAPL reads as broken, $24 reads as a card fee. */
export const ONRAMP_ETH_KEEP_USD: Record<OnrampNetwork, number> = { base: 2, ethereum: 10 }

/** The top of the ETH price range a preset is sized to hold through. The
 *  keep-back is ETH (0.002 on mainnet) while presets are dollars, so what a
 *  landing loses grows with the price. audit:funding and the harness land
 *  presets at $2,000 through this price and require chips that compile. */
export const ONRAMP_ETH_PRICE_CEILING_USD = 5_000

/** Dollars a landing can lose between the checkout and the wallet: Stripe's
 *  network fee plus a price move until delivery. The card fee itself rides ON
 *  TOP of the preset, so it isn't in here. Every landing check subtracts it
 *  before converting. */
export const ONRAMP_SETTLE_SLACK_USD = 1

/** Dollars a landed preset loses before ANY of it reaches a plan, whatever the
 *  plan's size, with ETH at ONRAMP_ETH_PRICE_CEILING_USD:
 *
 *    • the funding scan's keep-back (lib/funding-plan GAS_RESERVE_ETH: 0.002
 *      ETH on mainnet is $10 at $5,000, 0.0002 on Base is $1),
 *    • the planner's two-leg headroom on a gas-included plan (lib/lifi-bridge
 *      ETH_TWO_LEG_HEADROOM_USD: $1 on mainnet, $0.10 on Base),
 *    • ONRAMP_SETTLE_SLACK_USD.
 *
 *  This file is imported by client components and can't import those modules,
 *  so scripts/test-api.ts re-derives the sum from them.
 *
 *  ONRAMP_ETH_KEEP_USD plus the 15% headroom covers these costs on plans above
 *  ~$13, where 15% is at least $2. Smaller plans exist: the 2x HYPE long's
 *  deposit plan is $9.50, and a $2 Morpho lend's is $5. At $5,000/ETH their
 *  presets ($21, $16) landed $0.50 and $1 short. The charge would go through,
 *  the resume would wall, and it would offer the card again. So a preset is
 *  also never less than the plan plus these costs (found 2026-09-16). */
export const ONRAMP_LANDING_COST_USD: Record<OnrampNetwork, number> = { base: 2.1, ethereum: 12 }

/** What to preset in the on-ramp for a plan that needs `needUsd`. Always at
 *  or above the plan, at or above the derived floor, and never above the
 *  clamp. Pure — the harness pins the arithmetic, not a live quote. */
export function planFundUsd(needUsd: number, network: OnrampNetwork = ONRAMP_DEFAULT_NETWORK): number {
  const keep = ONRAMP_ETH_KEEP_USD[network] ?? ONRAMP_ETH_KEEP_USD.base
  // No plan to size against. Still never below the keep-back: a preset that
  // cannot even clear it delivers ETH the scan will not offer, which is a
  // charge for nothing.
  if (!Number.isFinite(needUsd) || needUsd <= 0) return Math.max(ONRAMP_MIN_USD, Math.ceil(keep))
  return Math.min(ONRAMP_MAX_USD, Math.max(ONRAMP_MIN_USD, presetBeforeCapUsd(needUsd, network)))
}

/** planFundUsd's arithmetic without the ceiling. Round to cents BEFORE the
 *  ceil: 100 * 1.15 is 114.99999999999999 in binary floating point, which
 *  would preset $115 off a $114.99 intent and read as a glitch either way it
 *  lands. */
function presetBeforeCapUsd(needUsd: number, network: OnrampNetwork): number {
  const keep = ONRAMP_ETH_KEEP_USD[network] ?? ONRAMP_ETH_KEEP_USD.base
  const landingCost = ONRAMP_LANDING_COST_USD[network] ?? ONRAMP_LANDING_COST_USD.base
  return Math.ceil(Number(Math.max(needUsd * (1 + ONRAMP_HEADROOM) + keep, needUsd + landingCost).toFixed(2)))
}

/** Can ONE checkout fund this plan? False when the preset it needs is past
 *  ONRAMP_MAX_USD: the capped chip would open a checkout that lands short of
 *  the plan its own label names, and the resume would walk into the same wall
 *  and offer the card again. A caller without a downsize path of its own must
 *  offer no chip there. */
export function planFitsOneCheckout(needUsd: number, network: OnrampNetwork = ONRAMP_DEFAULT_NETWORK): boolean {
  return Number.isFinite(needUsd) && needUsd > 0 && presetBeforeCapUsd(needUsd, network) <= ONRAMP_MAX_USD
}

/** What to preset when the delivery ITSELF is the ask: "Buy $50 of ETH" from
 *  an empty wallet, where the on-ramp delivers exactly the asset the user
 *  asked for and nothing moves afterwards. No headroom and no keep-back,
 *  because there is no plan downstream for them to protect: every dollar of
 *  the preset IS the buy, and Stripe's fee rides on top of it.
 *
 *  Still at or above ONRAMP_MIN_USD. That floor was derived for plans, not
 *  deliveries, but the session route clamps every preset to it and refuses a
 *  consent signed at any other figure — so a $10 chip would open a checkout
 *  that answers "out of date". A $10 ETH buy opens at $15, and the reply says
 *  so. */
export function deliveryFundUsd(askUsd: number): number {
  if (!Number.isFinite(askUsd) || askUsd <= 0) return ONRAMP_MIN_USD
  return Math.min(ONRAMP_MAX_USD, Math.max(ONRAMP_MIN_USD, Math.ceil(Number(askUsd.toFixed(2)))))
}

/** Clamp a preset the CLIENT sends back. Distinct from planFundUsd on
 *  purpose: the chip's amount ALREADY carries the headroom and the keep-back,
 *  so re-planning it server-side compounds — live drive 2026-08-27 rendered
 *  $14 and charged $16. The server's job here is bounds, not arithmetic. */
export function clampFundUsd(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n <= 0) return ONRAMP_MIN_USD
  return Math.min(ONRAMP_MAX_USD, Math.max(ONRAMP_MIN_USD, Math.ceil(n)))
}

/** The amounts a card door offers as one tap (2026-12-10, Nate: "let the user
 *  enter how much they want to fund their wallet"). A door with no ask to size
 *  the buy to shows these beside a typed amount; the first is the default. */
export const FUND_AMOUNT_PRESETS = [25, 50, 100] as const

/** A typed card amount, read the way the session route will clamp it: whole
 *  dollars, rounded up, inside ONRAMP_MIN_USD..ONRAMP_MAX_USD. Out of range is
 *  an error the door shows, never a silent clamp: the buyer sees the number
 *  they will pay before the wallet prompt. Null when the field is empty. */
export function readFundAmount(text: string): { usd: number } | { error: string } | null {
  // A comma before three digits groups thousands ("1,000"); any other comma is
  // a decimal point ("25,5" is $26, never $255).
  const t = text.replace(/[$\s]/g, '').replace(/,(?=\d{3}(?!\d))/g, '').replace(',', '.')
  if (!t) return null
  const n = Number(t)
  if (!Number.isFinite(n) || n <= 0) return { error: 'Enter an amount in dollars.' }
  const usd = Math.ceil(n)
  if (usd < ONRAMP_MIN_USD) return { error: `Card checkouts start at $${ONRAMP_MIN_USD}.` }
  if (usd > ONRAMP_MAX_USD) return { error: `Up to $${ONRAMP_MAX_USD} per checkout.` }
  return { usd }
}

/** Fail closed. STRIPE_SECRET_KEY is what mints the session; the flag is what
 *  says we mean it. Both, or no chip at all. */
export function onrampEnabled(): boolean {
  return process.env.ONRAMP_ENABLED === 'true' && Boolean(process.env.STRIPE_SECRET_KEY)
}

/** The exact Stripe create-session payload, as a pure function of the values
 *  the consent signature bound. Pure and exported so scripts/test-api.ts can
 *  pin it: the highest-risk detail in this integration is the wallet-address
 *  key (`base_network`, not `base`; see STRIPE_WALLET_KEY), and a payload
 *  assembled inline in the route handler could only ever be checked by
 *  spending a live request.
 *
 *  The single-value `destination_currencies` / `destination_networks` arrays
 *  are how Stripe LOCKS a choice; with `lock_wallet_address` they make the
 *  minted session capable of exactly one thing — the thing the user signed
 *  for — and nothing else. */
export function stripeOnrampParams(input: {
  address: string
  presetFiatUsd: number
  asset: OnrampAsset
  network: OnrampNetwork
  /** Real client IP, or null. Stripe uses it for geographic supportability
   *  and fraud; NEVER faked, because a wrong region is a wrong refusal. */
  customerIp?: string | null
  /** Which of Stripe's two fiat currencies to OPEN the checkout in, from the
   *  customer's country (onrampSourceCurrencyFor). Defaults to usd, which is
   *  what shipped before this parameter existed. */
  sourceCurrency?: OnrampSourceCurrency
  /** The preset expressed in `sourceCurrency` (onrampSourceAmount). Defaults
   *  to the USD figure, which is correct precisely when the currency is usd.
   *
   *  The two travel TOGETHER for a reason: `source_amount` carries no
   *  currency of its own, so a currency changed without its amount is not a
   *  smaller bug than leaving both alone — it is a bigger one. At the live
   *  ECB rate a "27" that means dollars but is read as euros charges about
   *  $31, and nothing on the page says so. */
  sourceAmount?: number
}): URLSearchParams {
  const { address, presetFiatUsd, asset, network, customerIp } = input
  const sourceCurrency = input.sourceCurrency ?? 'usd'
  const sourceAmount = input.sourceAmount ?? presetFiatUsd
  const params = new URLSearchParams({
    source_currency: sourceCurrency,
    source_amount: String(sourceAmount),
    destination_currency: STRIPE_CURRENCY[asset],
    'destination_currencies[0]': STRIPE_CURRENCY[asset],
    destination_network: STRIPE_NETWORK[network],
    'destination_networks[0]': STRIPE_NETWORK[network],
    [`wallet_addresses[${STRIPE_WALLET_KEY[network]}]`]: address,
    lock_wallet_address: 'true',
  })
  if (customerIp) params.set('customer_ip_address', customerIp)
  return params
}

/** Stripe's error code when it will not serve the customer the session
 *  describes — at create time the only "information provided about the
 *  customer" is the IP we pass, so this is, in practice, the region check
 *  answering early (docs: "If the user's IP is in a region we can't support,
 *  we return an HTTP 400 with an appropriate error code"). */
export const STRIPE_UNSUPPORTABLE_CUSTOMER = 'crypto_onramp_unsupportable_customer'

export type StripeOnrampFailure =
  /** About the USER: Stripe will not onramp from where they are. A complete
   *  sentence, no operator suffix. */
  | { kind: 'region'; message: string }
  /** About US: key rejected (401), onramp not approved (403), bad payload
   *  (400), anything else. Generic copy; the status is the diagnostic. */
  | { kind: 'stripe'; message: string }

/** Classify a non-2xx create-session response. Pure — takes the status and
 *  the raw body — because the first cut of this lived inline in the route as
 *  a regex over message text and was WRONG: it looked for "unsupported" and
 *  "not supported", and Stripe's actual words are "unsupportable" and "unable
 *  to support". Codes are the contract; prose is a fallback. */
export function classifyStripeOnrampFailure(status: number, rawBody: string): StripeOnrampFailure {
  let code = ''
  let message = ''
  try {
    const parsed = JSON.parse(rawBody) as { error?: { code?: unknown; message?: unknown } }
    code = typeof parsed.error?.code === 'string' ? parsed.error.code : ''
    message = typeof parsed.error?.message === 'string' ? parsed.error.message : ''
  } catch {
    message = rawBody
  }
  const unsupportable =
    status === 400 &&
    (code === STRIPE_UNSUPPORTABLE_CUSTOMER || /unsupportable|unable to support|region|country/i.test(message))
  if (unsupportable) {
    return {
      kind: 'region',
      message:
        `Stripe can't offer card funding from where you are right now — you can still send USDC or ETH to this wallet on ${fundingOriginWords()}.`,
    }
  }
  return { kind: 'stripe', message: 'Could not start the funding session.' }
}

export interface FundChipParams {
  /** Dollars the smallest plan needs, solver fees included. */
  needUsd: number
  /** What the money is FOR, as the refusal already says it ("buy $10 of
   *  AAPL"). This is the whole point — the chip names the intent. */
  actionLabel: string
  /** The ask, restated, fired when the user returns from the on-ramp. Must
   *  round-trip the parse ladder like any other resume string. */
  resume: string
  /** Where the on-ramp should deliver. ONRAMP_DEFAULT_NETWORK (Ethereum)
   *  unless the caller knows better — Base is cheaper but Stripe refuses it
   *  for some home addresses, after KYC. */
  network?: OnrampNetwork
  /** The delivery IS the ask — a buy of the very asset the on-ramp delivers
   *  ("Buy $50 of ETH"). `needUsd` is then the dollars to deliver, not a plan
   *  to fund: the preset is deliveryFundUsd, the label says what lands, and
   *  the surface confirms the arrival instead of firing the resume. Firing it
   *  would be circular — re-asking "Buy $50 of ETH" from a wallet holding
   *  only the ETH that just landed plans ETH → USDC → ETH and charges both
   *  swaps for the round trip. */
  completes?: boolean
  /** The delivery lands the very asset the ask spends, on the very chain it
   *  runs on: a Lido stake of ETH, delivered on the Ethereum lane. Unlike
   *  `completes`, the ask still needs its own signature afterwards.
   *  `needUsd` is then the dollars of ETH to land. The preset is
   *  deliveryFundUsd: nothing converts or bridges, so there's no plan
   *  headroom or keep-back to add. The label reads like any plan chip's, and
   *  the resume fires on arrival to build the action (lib/layer-shortfall).
   *  Ignored when `completes` is set. */
  direct?: boolean
  /** A floor on the preset, for a caller whose landing must clear a threshold
   *  of its own. Example: an Aave supply on Ethereum, where the card lane IS
   *  the destination chain, so the landed ETH must also cover that chain's
   *  gas floor (lib/layer-shortfall). Still capped at ONRAMP_MAX_USD.
   *  Ignored when `completes` is set. */
  minPresetUsd?: number
}

/** The fund chip, or null when the door is closed. Callers append it to their
 *  existing options and MUST keep their own refusal copy intact — the chip is
 *  an addition to an honest answer, never a replacement for one. */
export function fundChipFor(params: FundChipParams): ClarifyOption | null {
  if (!onrampEnabled()) return null
  const { needUsd, actionLabel, resume, network = ONRAMP_DEFAULT_NETWORK, completes = false, direct = false, minPresetUsd } = params
  if (!resume.trim() || !actionLabel.trim()) return null
  if (completes) {
    const presetFiatUsd = deliveryFundUsd(needUsd)
    return {
      label: `Buy $${presetFiatUsd} of ${ONRAMP_ASSET} with card or bank`,
      resume,
      fund: { presetFiatUsd, asset: ONRAMP_ASSET, network, completes: true },
    }
  }
  const sized = direct ? deliveryFundUsd(needUsd) : planFundUsd(needUsd, network)
  const floor = typeof minPresetUsd === 'number' && Number.isFinite(minPresetUsd) ? Math.ceil(minPresetUsd) : 0
  const presetFiatUsd = Math.min(ONRAMP_MAX_USD, Math.max(sized, floor))
  return {
    label: `Add $${presetFiatUsd} with card or bank → ${actionLabel}`,
    resume,
    fund: { presetFiatUsd, asset: ONRAMP_ASSET, network },
  }
}

/** How long a consent signature stays good. Long enough to read the wallet
 *  prompt and think, short enough that a captured signature is worthless by
 *  the time it is replayed. */
export const ONRAMP_CONSENT_TTL_MS = 10 * 60_000

export interface OnrampConsentInput {
  address: string
  presetFiatUsd: number
  asset: string
  network: OnrampNetwork
  /** Client clock, echoed back with the signature. Bounds the replay window. */
  issuedAt: number
}

/**
 * The exact personal_sign text the wallet shows, and the exact text the server
 * re-derives to recover the signer. Line-keyed so a human can read every fact
 * it binds — Coinbase's integration review (case 500PC00000kDVUv, 2026-08-28)
 * called the unauthenticated route spoofable, and this is the answer: proof
 * that whoever asked for a session controls the address it delivers to. The
 * provider changed; the finding was about us, so the proof stays.
 *
 * personal_sign, not a transaction: the wallet being funded is empty by
 * definition, so it can pay no gas. It can still sign, which costs nothing and
 * is the only ownership proof available before there are funds — the same
 * consent-over-a-free-signature shape the HL delegated door uses.
 *
 * Deliberately NOT SIWE: signing in is how you KEEP a thread (#553), and this
 * wallet has not transacted yet. This proves address control for ONE funding
 * session and mints no session of its own.
 *
 * Every fact on these lines is also LOCKED at Stripe (lock_wallet_address plus
 * single-value destination_currencies / destination_networks), so the consent
 * is not a description of what we intend — it is a description of the only
 * thing the session can do.
 */
export function onrampConsentMessage(input: OnrampConsentInput): string {
  return [
    'Pantessa — fund this wallet',
    `Wallet: ${input.address.toLowerCase()}`,
    // A STARTING amount, said plainly: Stripe's source_amount is a default
    // their checkout lets the user change. The wallet, asset and chain ARE
    // locked (lock_wallet_address + single-value destination arrays), so the
    // consent must not imply it caps a number it does not cap.
    // "about", and no claim about WHICH currency: the checkout opens in
    // dollars or euros depending on where the customer is
    // (onrampSourceCurrencyFor), so a line promising dollars would be a
    // promise we break for every European. The VALUE is what is authorised,
    // and it is a starting value either way.
    `Amount: about $${input.presetFiatUsd} USD to start — the checkout may price this in your local currency, and you can change it there`,
    `Asset: ${input.asset} on ${input.network}`,
    `Issued: ${new Date(input.issuedAt).toISOString()}`,
    'Signing opens a Stripe checkout that can only deliver funds TO this wallet. It moves nothing out and costs no gas.',
  ].join('\n')
}
