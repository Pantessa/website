// Who asked, and whether they may make the house pay X for a scan (squad
// called-it, lane SOURCE).
//
// A requester is `x:<X user id>` (proved with Verify with X), `w:<wallet>`
// (a SIWE session) or `ip:<hash>` (anyone else; the address is never stored,
// only a salted sha256 prefix, lib/turn-limits hashIp). The first two are
// PROVEN and get FREE_SCANS_PER_DAY free; a guest gets GUEST_SCANS_PER_DAY.
//
// A NEW SCAN NEEDS A WALLET (Nate, 2026-12-15). An X sign-in alone no longer
// starts one: without a wallet session beside it (a connected wallet that
// signed in, or the wallet an email, Google, Apple or X sign-up makes) an X
// requester has a guest's scans, which is none. A wallet the browser only
// claims is not one: the session is the proof. Records already scanned still
// open for everyone (hasWallet, allowanceFor).
// Over all of them the house spends at most DAILY_USD_CAP on FREE scans in
// a UTC day, and a free scan is refused while what is left could not pay for
// a whole scan at its cap (so the cap is a ceiling, never a target).
//
// PAID WITH ANSWERS (2026-11-16): past the free one, a new scan costs
// SCAN_ANSWER_PRICE house answers (lib/billing: the plan's month first, then
// the bank) from the WALLET SESSION's own balance. It is never spent unless
// the request says `pay: true`: without it the refusal carries the offer.
// Paid scans do not draw on the free pool; they have their own daily fuse.
//
// ADMINS ARE UNLIMITED (Nate, 2026-12-04): a wallet SESSION on the admin list
// (lib/admin: OWNER_WALLETS + ADMIN_WALLETS) starts a scan with no daily count,
// no lookup cap and no house pool check, and is never charged answers. The post
// cap per scan still holds. Only the SIWE-proven wallet counts, never a claim.
//
// Every refusal names what is over and offers somewhere to go.
import { getSessionAddress } from '@/lib/auth'
import { isInternalRun as houseInternalRun } from '@/lib/internal-run'
import { clientIpFrom, hashIp } from '@/lib/turn-limits'
import { connectionKey } from './connection'
import { pricingHref } from '@/lib/pricing-return'
import { MORE_SCANS_LABEL, SIGN_IN_HASH, SIGN_IN_TO_SCAN_LABEL, comesBackWords } from './next-path'
import { fakeModeOn, ADDS_PER_MINUTE, DAILY_USD_CAP, ENV, GUEST_ADDS_PER_DAY, GUEST_LOOKUPS_PER_DAY, FREE_SCANS_PER_DAY, GUEST_SCANS_PER_DAY, PAID_DAILY_USD_CAP, PAID_SCANS_PER_DAY, PROVEN_ADDS_PER_DAY, PROVEN_LOOKUPS_PER_DAY, SCAN_ANSWER_PRICE, SCAN_POST_CAP, X_POST_COST_USD, X_USER_COST_USD, chartHref, recordHref, type Requester } from './spec'
import { addsCount, ipScansToday, lookupsToday, paidScansToday, paidSpentTodayUsd, scansToday, spentTodayUsd } from './store'
import { getXIdentity } from './x-auth'
import { answersLeft } from '@/lib/billing'
import { isAdminAddress } from '@/lib/admin'

type HeadersOf = { headers: Headers }

/** The house's ceiling on FREE scans' X spend per UTC day (env XCALLS_DAILY_USD_CAP). */
export function dailyUsdCap(): number {
  const v = Number(process.env[ENV.dailyUsdCap])
  return Number.isFinite(v) && v >= 0 ? v : DAILY_USD_CAP
}

/** The fuse on X spend PAID WITH ANSWERS per UTC day (env XCALLS_PAID_DAILY_USD_CAP). */
export function paidDailyUsdCap(): number {
  const v = Number(process.env[ENV.paidDailyUsdCap])
  return Number.isFinite(v) && v >= 0 ? v : PAID_DAILY_USD_CAP
}

/** Answers one paid scan costs (env XCALLS_SCAN_ANSWERS, a whole number from 1 to 10,000). */
export function scanAnswerPrice(env: Record<string, string | undefined> = process.env): number {
  const raw = env[ENV.scanAnswers]
  if (raw !== undefined && /^\d{1,5}$/.test(raw.trim()) && Number(raw.trim()) >= 1 && Number(raw.trim()) <= 10_000) return Number(raw.trim())
  return SCAN_ANSWER_PRICE
}

/**
 * Free new scans a signed-in requester may start in a UTC day (env XCALLS_FREE_SCANS). Fake mode (the harness, never a
 * Vercel deployment) keeps the ten it always had, so its drives still run.
 */
export function freeScansPerDay(env: Record<string, string | undefined> = process.env): number {
  const raw = env[ENV.freeScans]
  if (raw !== undefined && /^\d{1,3}$/.test(raw.trim())) return Number(raw.trim())
  return fakeModeOn(env) ? 10 : FREE_SCANS_PER_DAY
}

/**
 * FREE scans one CONNECTION may start in a UTC day, whoever asks (squad scan-gtm; env XCALLS_FREE_SCANS_PER_IP, 0 to
 * 999). An identity costs nothing to mint, so the free scan is also counted per connection. Three, not one: an address
 * is often a household or an office. A scan paid with answers is never counted here.
 */
export const FREE_SCANS_PER_CONNECTION = 3
export function freeScansPerConnection(env: Record<string, string | undefined> = process.env): number {
  const raw = env.XCALLS_FREE_SCANS_PER_IP
  return raw !== undefined && /^\d{1,3}$/.test(raw.trim()) ? Number(raw.trim()) : FREE_SCANS_PER_CONNECTION
}

/**
 * The most pasted posts the whole site labels in a UTC day (squad scan-gtm; env XCALLS_ADDS_DAILY_CAP). Each paste is a
 * house-paid model call capped only per identity, and identities are free: this is the ceiling.
 */
export const ADDS_DAILY_CAP = 600
export function addsDailyCap(env: Record<string, string | undefined> = process.env): number {
  const raw = env.XCALLS_ADDS_DAILY_CAP
  return raw !== undefined && /^\d{1,6}$/.test(raw.trim()) ? Number(raw.trim()) : ADDS_DAILY_CAP
}

/** Posts one scan may read (env XCALLS_SCAN_POST_CAP, at least 10, at most 3,000). */
export function scanPostCap(): number {
  const v = Math.floor(Number(process.env[ENV.scanPostCap]))
  return Number.isFinite(v) && v >= 10 ? Math.min(v, 3000) : SCAN_POST_CAP
}

/** The most one scan can cost: its profile read and every post its cap allows. */
export function maxScanCostUsd(postCap = scanPostCap()): number {
  return Math.round((postCap * X_POST_COST_USD + X_USER_COST_USD) * 1e6) / 1e6
}

export function isProven(requester: Requester): boolean {
  return /^(x|w):./.test(requester)
}

/** `x:<id>` when the browser proved an X account, else `w:<wallet>` from the SIWE session, else `ip:<hash>`. Never throws. */
export async function requesterOf(req: HeadersOf): Promise<Requester> {
  try {
    const x = await getXIdentity()
    if (x?.xUserId && /^\d{1,20}$/.test(x.xUserId)) return `x:${x.xUserId}`
  } catch {
    // no identity
  }
  try {
    const w = await getSessionAddress()
    if (w && /^0x[0-9a-f]{40}$/.test(w)) return `w:${w}`
  } catch {
    // no session
  }
  // A guest is their connection; an IPv6 one counts as its /64 (lib/called-it/connection), as the per-connection count does.
  return `ip:${hashIp(connectionKey(clientIpFrom(req.headers)) ?? 'local')}`
}

/** The house's "this is our own run" header (x-yf-internal-run: 1). */
export function isInternalRun(req: HeadersOf): boolean {
  return houseInternalRun(req.headers)
}

export type Allowance =
  /** `charge`: the answers this scan costs its wallet (0 or absent = a free one). */
  | { ok: true; scansLeft: number; postCap: number; usdLeft: number; charge?: number }
  /** `pay`: the scan can run for that many answers and the wallet has them; nothing is spent until the request says so. */
  | { ok: false; reason: string; next: { label: string; href: string }[]; over: 'requester' | 'house' | 'pay'; pay?: { answers: number; have: number } }

export interface AllowanceInput {
  requester: Requester
  /** This requester's FREE scans today. */
  scansToday: number
  /** The free pool's spend today (scans nobody paid answers for). */
  spentTodayUsd: number
  capUsd: number
  postCap: number
  /** Profile reads this requester caused today, misses included (review R4c). Absent = not counted. */
  lookupsToday?: number
  /** The wallet session that could pay with answers (never an X-only or guest requester). */
  owner?: string | null
  /** That wallet's answers: the plan's month left plus the bank. */
  answers?: number
  /** The request said to spend answers. */
  pay?: boolean
  /** Paid scans' spend today and its fuse. Absent: the paid lane is closed. */
  paidSpentTodayUsd?: number
  paidCapUsd?: number
  /** This wallet's paid scans today. */
  paidScansToday?: number
  /** Answers one scan costs. Absent: scanAnswerPrice(). */
  price?: number
  /** For the refusal's links. */
  handle?: string
  symbol?: string
  /** The time of the ask. With it, "at 00:00 UTC" also says how long that is ("in about 3 hours"). */
  nowMs?: number
  /**
   * FREE scans started today from the connection that asks, whoever asked. Absent or null: the ask named no connection
   * (localhost, the harness) and it is not counted.
   */
  ipScansToday?: number | null
  /** Free scans one connection may start in a day. Absent: freeScansPerConnection(). */
  freeScansPerIp?: number
  /** Everybody's pasted posts today. At the site's ceiling no door offers a paste. Absent: not known, the paste door stays. */
  addsTodayAll?: number
  /**
   * The ask came through a door that only sells scans (lib/crypto-pay/scan-door: an agent that paid, or proved its
   * wallet, with x402). The free scan is never spent there: it belongs to a person on the site, and an agent that
   * paid for a scan must be charged for one, not handed the free one with its answers left over.
   */
  paidOnly?: boolean
}

/**
 * The door to pricing from a scan limit. It carries the way back to this handle and market (the record's own page;
 * a chart rewrites it to its own address, lib/called-it/next-path scanDoors), so paying never strands the visitor.
 */
function getAnswers(ctx: { handle?: string; symbol?: string }): { label: string; href: string } {
  return { label: MORE_SCANS_LABEL, href: pricingHref(ctx.handle && ctx.symbol ? recordHref(ctx.handle, ctx.symbol) : null) }
}

/**
 * The sign-in door of a refusal a wallet opens (a guest's, or an X sign-in's with no wallet). A page draws it as the unified sign-in door, aimed back at
 * this handle and market (components/called/ScanDoors); followed as a plain link it is the record's own page.
 */
function signInDoor(ctx: { handle?: string; symbol?: string }): { label: string; href: string } {
  return { label: SIGN_IN_TO_SCAN_LABEL, href: `${ctx.handle && ctx.symbol ? recordHref(ctx.handle, ctx.symbol) : '/x'}${SIGN_IN_HASH}` }
}

/** Pasted posts are resting for the day, site-wide: a door to paste one would be refused on the press. */
function pastesResting(ctx: { addsTodayAll?: number }): boolean {
  return ctx.addsTodayAll !== undefined && ctx.addsTodayAll >= addsDailyCap()
}

function nextFor(ctx: { handle?: string; symbol?: string; addsTodayAll?: number }): { label: string; href: string }[] {
  const next = [{ label: 'Open a handle that is already plotted', href: '/x' }]
  if (ctx.handle && ctx.symbol && !pastesResting(ctx)) next.push({ label: 'Paste one of their posts instead', href: chartHref(ctx.handle, ctx.symbol) })
  return next
}

/**
 * New scans a guest may start in a UTC day: 0 unless XCALLS_GUEST_SCANS says otherwise. Fake mode (the harness, never a
 * Vercel deployment) keeps the two it always had, so its guest drives still run.
 */
export function guestScansPerDay(env: Record<string, string | undefined> = process.env): number {
  const raw = env[ENV.guestScans]
  if (raw !== undefined && /^\d{1,3}$/.test(raw.trim())) return Number(raw.trim())
  return fakeModeOn(env) ? 2 : GUEST_SCANS_PER_DAY
}

/** The ask comes with a wallet: a wallet session is the requester, or rides beside an X identity as the owner. */
export function hasWallet(i: { requester: Requester; owner?: string | null }): boolean {
  return !!i.owner || /^w:./.test(i.requester)
}

/** scansLeft for an admin: no daily count applies. */
export const ADMIN_SCANS_LEFT = Number.MAX_SAFE_INTEGER

/** The allowance arithmetic, pure. An admin session always scans; else a free scan when one is left and the free pool can pay for it; otherwise the paid lane. */
export function allowanceFor(i: AllowanceInput): Allowance {
  if (i.owner && isAdminAddress(i.owner)) {
    return { ok: true, scansLeft: ADMIN_SCANS_LEFT, postCap: i.postCap, usdLeft: Math.max(0, Math.round((i.capUsd - i.spentTodayUsd) * 1e6) / 1e6), charge: 0 }
  }
  const proven = isProven(i.requester)
  // A NEW SCAN NEEDS A WALLET: an X sign-in with no wallet session has a guest's scans (none, unless the env gives guests some).
  const walleted = hasWallet(i)
  const perDay = walleted ? freeScansPerDay() : guestScansPerDay()
  const worst = maxScanCostUsd(i.postCap)
  const usdLeft = Math.max(0, Math.round((i.capUsd - i.spentTodayUsd) * 1e6) / 1e6)
  const lookups = proven ? PROVEN_LOOKUPS_PER_DAY : GUEST_LOOKUPS_PER_DAY
  // When a day's allowance returns, in UTC and (when the ask's time is known) in the visitor's terms.
  const back = comesBackWords(i.nowMs)
  if ((i.lookupsToday ?? 0) >= lookups) {
    return {
      ok: false,
      over: 'requester',
      // Paying does not open this one: no door to pricing.
      reason: `You have looked up ${lookups} handles on X today, misses included. Lookups come back ${back}; handles already plotted still open.`,
      // A guest's lookups are fewer than a signed-in visitor's, so a sign-in opens more of them.
      next: proven ? nextFor(i) : [signInDoor(i), ...nextFor(i)],
    }
  }
  const poolOk = usdLeft >= worst
  // THE FREE SCAN IS ALSO COUNTED PER CONNECTION (squad scan-gtm). A free scan this requester could start, from a
  // connection that has had its share today, is decided as if the requester's own free scan were used: the paid lane,
  // with its price and its doors, or a refusal that says what is really over. The look and the press both ask here.
  const perIp = i.freeScansPerIp ?? freeScansPerConnection()
  const connectionOver = !i.paidOnly && i.scansToday < perDay && poolOk && i.ipScansToday != null && i.ipScansToday >= perIp
  const freeLeft = !i.paidOnly && i.scansToday < perDay && !connectionOver
  if (freeLeft && poolOk) return { ok: true, scansLeft: perDay - i.scansToday, postCap: i.postCap, usdLeft, charge: 0 }

  // THE PAID LANE: a wallet session with enough answers, under the paid fuse.
  const price = i.price ?? scanAnswerPrice()
  const have = Math.max(0, Math.floor(i.answers ?? 0))
  const paidLeft = i.paidCapUsd === undefined ? 0 : Math.max(0, Math.round((i.paidCapUsd - (i.paidSpentTodayUsd ?? 0)) * 1e6) / 1e6)
  const paidOpen = paidLeft >= worst
  const why = i.paidOnly
    ? 'This door runs paid scans only.'
    : connectionOver
    ? `This connection has started today's ${perIp} free scan${perIp === 1 ? '' : 's'}.`
    : !freeLeft
    ? perDay === 0
      ? walleted
        ? 'Free scans are off here.'
        : 'A free scan needs a connected wallet.'
      : `You have used today's free ${perDay === 1 ? 'scan' : `${perDay} scans`}.`
    : // It said "the house has spent its $5.00": true when a scan's worst case was $0.76, false at 800 posts ($4.01), where the pool rests after about a dollar.
      `Free scans are resting for today: what is left of the house's $${i.capUsd.toFixed(2)} a day for them cannot cover a whole scan.`
  if (i.owner && have >= price && paidOpen) {
    if ((i.paidScansToday ?? 0) >= PAID_SCANS_PER_DAY) {
      // Paying more does not help here either: the refusal says when it comes back and offers no pricing.
      return { ok: false, over: 'requester', reason: `You have run today's ${PAID_SCANS_PER_DAY} paid scans. They come back ${back}.`, next: nextFor(i) }
    }
    if (i.pay) return { ok: true, scansLeft: 0, postCap: i.postCap, usdLeft: paidLeft, charge: price }
    return {
      ok: false,
      over: 'pay',
      reason: `${why} This scan costs ${price} answers, and you have ${have.toLocaleString('en-US')}. Nothing is spent until you say so.`,
      next: nextFor(i),
      pay: { answers: price, have },
    }
  }

  // Nothing covers it. Say which door is closed, and how to open it. Pricing is offered only where paying opens the
  // scan (the paid lane is under its fuse): to a signed-in visitor as the way on, to a guest beside the sign-in.
  const doors = paidOpen ? [getAnswers(i), ...nextFor(i)] : nextFor(i)
  const paidWords = !paidOpen
    ? ''
    : i.owner
      ? ` A scan can also be paid for: ${price} answers each, and you have ${have.toLocaleString('en-US')}.`
      : ` A scan can also be paid for with ${price} answers, from a wallet sign-in.`
  if (i.paidOnly) {
    // The paid door's own refusals: the paid fuse is over for the day, or the wallet's answers do not cover the scan.
    return {
      ok: false,
      over: paidOpen ? 'pay' : 'house',
      reason: paidOpen
        ? `This scan costs ${price} answers, and this wallet has ${have.toLocaleString('en-US')}.`
        : `Paid scans are resting for today: the site has run as many as it pays X for in a day. They come back ${back}. Records already scanned still open.`,
      next: nextFor(i),
    }
  }
  if (connectionOver) {
    // A sign-in does not bring the connection's free scans back, so no sign-in door: pricing, where paying opens it.
    return { ok: false, over: 'requester', reason: `${why} Free scans come back ${back}.${paidWords}`, next: doors }
  }
  const pastes = !pastesResting(i)
  if (!freeLeft) {
    return {
      ok: false,
      over: 'requester',
      reason: walleted
        ? `${why} The next free one comes back ${back}.${paidWords}`
        : perDay === 0
          ? `Starting a new scan needs a connected wallet: connect one, or sign up with email or Google and one is made for you (${freeScansPerDay()} free scan${freeScansPerDay() === 1 ? '' : 's'} a day, more for ${price} answers each). Every record already scanned opens for everyone${pastes ? ', and one post can be pasted by its link' : ''}.`
          : `You have used today's ${perDay} free scans. Connect a wallet for more, or open a handle that is already plotted.`,
      // With no wallet (a guest, or an X sign-in alone) the first door is the sign-in, which connects one; pricing rides beside it.
      next: walleted ? doors : [signInDoor(i), ...doors],
    }
  }
  return {
    ok: false,
    over: 'house',
    reason: `${why} They come back ${back}.${paidWords} Handles already plotted still open${pastes ? ', and a pasted post still reads' : ''}.`,
    next: doors,
  }
}

/** The wallet session that could pay for a scan, lower-cased; null for anyone else. Never throws. */
export async function payerOf(): Promise<string | null> {
  try {
    const w = await getSessionAddress()
    return w && /^0x[0-9a-fA-F]{40}$/.test(w) ? w.toLowerCase() : null
  } catch {
    return null
  }
}

/**
 * May this requester start a scan now? Reads today's scans, both pools' spend, the session wallet's answers, the
 * connection's free scans (when `ctx.ipHash` names one) and the site's pasted posts. It never says `pay`: a look (the
 * record's "can it scan") is told the price, and only the scan route spends. The arithmetic is allowanceFor's, the same
 * the scan's locked decision runs, so the look never offers a scan the press refuses.
 */
export async function scanAllowance(
  requester: Requester,
  nowMs: number = Date.now(),
  // `owner` and `paidOnly` come only from the paid door (lib/crypto-pay/scan-door), where the wallet is proven by its
  // payment and not by a session. `plusAnswers`: answers a verified payment is about to add, so the look can say
  // whether the scan would run BEFORE the payment is taken.
  ctx: { handle?: string; symbol?: string; ipHash?: string | null; owner?: string | null; paidOnly?: boolean; plusAnswers?: number } = {},
  payer: () => Promise<string | null> = payerOf,
): Promise<Allowance> {
  const owner = ctx.owner !== undefined ? ctx.owner : await payer()
  const ipHash = ctx.ipHash ?? null
  const [count, spent, lookups, paidSpent, paidCount, answers, ipCount, adds] = await Promise.all([
    scansToday(requester, nowMs),
    spentTodayUsd(nowMs),
    lookupsToday(requester, nowMs),
    paidSpentTodayUsd(nowMs),
    owner ? paidScansToday(owner, nowMs) : 0,
    owner ? answersLeft(owner).then((a) => a.planLeft + a.bank) : 0,
    ipHash ? ipScansToday(ipHash, nowMs) : null,
    // A count that does not answer leaves the paste door as it was (the paste's own press says it if it is resting).
    addsCount(requester, nowMs).then((c) => c.todayAll).catch(() => undefined),
  ])
  return allowanceFor({ requester, scansToday: count, spentTodayUsd: spent, lookupsToday: lookups, capUsd: dailyUsdCap(), postCap: scanPostCap(), owner, answers: answers + Math.max(0, Math.floor(ctx.plusAnswers ?? 0)), paidSpentTodayUsd: paidSpent, paidCapUsd: paidDailyUsdCap(), paidScansToday: paidCount, ipScansToday: ipCount, addsTodayAll: adds, nowMs, handle: ctx.handle, symbol: ctx.symbol, paidOnly: ctx.paidOnly === true })
}

// ── Pasted posts (review R2b): each one is a house-paid model call ──────────

export type AddAllowance = { ok: true; leftToday: number } | { ok: false; reason: string; next: { label: string; href: string }[]; over: 'day' | 'minute' }

/**
 * May this requester paste one more post? Pure over the counts of their rows in x_calls (added_by) and, with `todayAll`,
 * everybody's: past the site's ceiling (addsDailyCap) no paste is labeled until 00:00 UTC, whoever asks, and paying
 * does not open it (no pricing door).
 */
export function addAllowanceFor(i: { requester: Requester; today: number; lastMinute: number; todayAll?: number; addsDailyCap?: number; handle?: string; symbol?: string; nowMs?: number }): AddAllowance {
  const proven = isProven(i.requester)
  const perDay = proven ? PROVEN_ADDS_PER_DAY : GUEST_ADDS_PER_DAY
  const back = comesBackWords(i.nowMs)
  if ((i.todayAll ?? 0) >= (i.addsDailyCap ?? addsDailyCap())) {
    return {
      ok: false,
      over: 'day',
      reason: `Pasted posts are resting for today: the site has labeled as many as it does in a day. They come back ${back}. Records already scanned still open.`,
      next: [{ label: 'Open a handle that is already plotted', href: '/x' }],
    }
  }
  const next = nextFor(i)
  if (i.lastMinute >= ADDS_PER_MINUTE) return { ok: false, over: 'minute', reason: `That is ${ADDS_PER_MINUTE} posts added in the last minute. Wait a minute and paste the next one.`, next }
  if (i.today >= perDay) {
    return {
      ok: false,
      over: 'day',
      reason: proven
        ? `You have added today's ${perDay} posts. More can be added ${back}.`
        : `You have added today's ${perDay} posts. Verify with X or sign in with a wallet for ${PROVEN_ADDS_PER_DAY} a day.`,
      next,
    }
  }
  return { ok: true, leftToday: perDay - i.today }
}
