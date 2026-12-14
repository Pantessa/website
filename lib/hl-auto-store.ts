// ─────────────────────────────────────────────────────────────────────────
//  Hyperliquid AUTO TRADES: the I/O half (squad hyper, lane `auto`).
//
//  Reads the venue and the database, hands the facts to the pure half
//  (lib/hl-auto.ts), and writes down what it decided. It chooses nothing: the
//  grammar, the limits, the guard, the consent text and the branch between
//  practice and live are all over there, pinned by scripts/hl-auto-pins.ts.
//
//  Three things live here and nowhere else:
//    - arming: a session that owns the wallet AND the wallet's signature over
//      the rule's own text (re-derived here, never taken from the caller);
//    - the sweep (/api/cron/hl-auto, every minute): the Guardian sweep's
//      discipline, i.e. bounded work, a network and env fence, an atomic
//      claim, one market read per pass, a receipt for every consequential
//      decision;
//    - the live submit function, the ONE place an order can leave for the
//      venue, reached only when HL_AUTO_LIVE=1 AND the rule was signed live.
// ─────────────────────────────────────────────────────────────────────────

import { ExchangeClient, HttpTransport } from '@nktkas/hyperliquid'
import { privateKeyToAccount } from 'viem/accounts'
import prisma from '@/lib/db'
import { HL_BUILDER_FEE_TENTH_BPS } from '@/lib/fees'
import { newTurnId, recordTraceLine } from '@/lib/route-trace'
import { hourStartUTC } from '@/lib/turn-limits'
import { notifyAlertFired } from '@/lib/alerts-exec'
import { armGuardianPolicy, decryptAgentKey, getActiveDelegation, getDelegation, guardianIsTestnet, hlInfo } from '@/lib/hl-guardian-store'
import { builderFeeEligible, fetchHlSnapshot, readHlCollateralUsd } from '@/lib/hyperliquid-exec'
import {
  HL_AUTO_MAX_RULES,
  HL_AUTO_MAX_SAME_REJECTIONS,
  HL_AUTO_MIN_DAY_VOLUME_USD,
  evaluateHlAutoRule,
  fireHlAutoRule,
  hlAutoAsk,
  hlAutoTermsProblem,
  hlAutoWindowProblem,
  planHlAutoFire,
  verifyHlAutoConsent,
  type HlAutoAccount,
  type HlAutoFireFacts,
  type HlAutoMarket,
  type HlAutoMode,
  type HlAutoNetwork,
  type HlAutoRecord,
  type HlAutoSubmit,
  type HlAutoSubmitInput,
  type HlAutoSubmitResult,
  type HlAutoTerms,
} from '@/lib/hl-auto'

// ── Switches and fences ────────────────────────────────────────────────────

/** Live only when the server says so in so many characters. Anything else,
 *  including unset, is practice. */
export function hlAutoLive(): boolean {
  return process.env.HL_AUTO_LIVE === '1'
}

/** The mode a rule armed right now is signed with. */
export function hlAutoMode(): HlAutoMode {
  return hlAutoLive() ? 'live' : 'practice'
}

export function hlAutoNetwork(): HlAutoNetwork {
  return guardianIsTestnet() ? 'Testnet' : 'Mainnet'
}

/** Shared-database fence (the jobs runner's): a rule is swept only by the
 *  env that armed it. */
export function hlAutoEnv(): string {
  return process.env.VERCEL_ENV ?? 'dev'
}

// ── Rows ───────────────────────────────────────────────────────────────────

type RuleRow = NonNullable<Awaited<ReturnType<typeof prisma.hlAutoRule.findFirst>>>

function termsOf(row: RuleRow): HlAutoTerms {
  return {
    kind: row.kind as HlAutoTerms['kind'],
    coin: row.coin,
    side: row.side as HlAutoTerms['side'],
    usd: row.usd,
    leverage: row.leverage,
    direction: row.direction as HlAutoTerms['direction'],
    triggerPx: row.triggerPx,
    period: row.period as HlAutoTerms['period'],
    times: row.times,
    stopPct: row.stopPct,
  }
}

/** The signed record, read back from the row's own columns and nothing else. */
export function hlAutoRecordOf(row: RuleRow): HlAutoRecord {
  return {
    wallet: row.wallet,
    network: row.network as HlAutoNetwork,
    mode: row.mode as HlAutoMode,
    terms: termsOf(row),
    issuedAt: row.issuedAt.getTime(),
    expiresAt: row.expiresAt.getTime(),
    nonce: row.nonce,
    signature: row.signature,
  }
}

export interface HlAutoRuleView {
  id: string
  sentence: string
  terms: HlAutoTerms
  mode: HlAutoMode
  status: string
  firesDone: number
  times: number
  expiresAt: string
  createdAt: string
  lastChecked: string | null
  lastCode: string | null
  lastNote: string | null
  lastRun: { action: string; mode: string; reason: string; valueUsd: number | null; at: string } | null
}

const LIVE_STATUSES = ['armed', 'paused', 'firing']

/** The owner's rules, newest first, each with its last receipt. Deleted rules
 *  are gone from the list (their receipts stay in the table). */
export async function listHlAutoRules(wallet: string): Promise<HlAutoRuleView[]> {
  const w = wallet.toLowerCase()
  const rows = await prisma.hlAutoRule.findMany({ where: { wallet: w, status: { not: 'deleted' } }, orderBy: { createdAt: 'desc' }, take: 40 })
  if (rows.length === 0) return []
  const runs = await prisma.hlAutoRun.findMany({
    where: { ruleId: { in: rows.map((r) => r.id) }, action: { not: 'claimed' } },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: { ruleId: true, action: true, mode: true, reason: true, valueUsd: true, createdAt: true },
  })
  const lastOf = new Map<string, (typeof runs)[number]>()
  for (const r of runs) if (!lastOf.has(r.ruleId)) lastOf.set(r.ruleId, r)
  return rows.map((row) => {
    const terms = termsOf(row)
    const last = lastOf.get(row.id)
    return {
      id: row.id,
      sentence: hlAutoAsk(terms),
      terms,
      mode: row.mode === 'live' ? 'live' : 'practice',
      status: row.status,
      firesDone: row.firesDone,
      times: row.times,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      lastChecked: row.lastChecked?.toISOString() ?? null,
      lastCode: row.lastCode,
      lastNote: row.lastNote,
      lastRun: last ? { action: last.action, mode: last.mode, reason: last.reason, valueUsd: last.valueUsd, at: last.createdAt.toISOString() } : null,
    }
  })
}

// ── The market read (one per sweep) ────────────────────────────────────────

const numOrNull = (v: unknown): number | null => {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

/** The main book in ONE call (`metaAndAssetCtxs`): every market's id, step,
 *  leverage cap, mark, mid, oracle price and 24h volume. Keyed by the venue's
 *  OWN spelling of the coin, exactly (`kPEPE` is not `KPEPE`): a rule is
 *  matched to its market by that exact name and by nothing looser. */
export async function readHlAutoMarkets(): Promise<Map<string, HlAutoMarket>> {
  const [meta, ctxs] = await hlInfo().metaAndAssetCtxs()
  const out = new Map<string, HlAutoMarket>()
  meta.universe.forEach((u, i) => {
    const c = ctxs[i] as { markPx?: unknown; midPx?: unknown; oraclePx?: unknown; dayNtlVlm?: unknown } | undefined
    const row = u as { name: string; szDecimals: number; maxLeverage: number; onlyIsolated?: boolean; isDelisted?: boolean; marginMode?: string }
    out.set(row.name, {
      coin: row.name,
      assetIndex: i,
      szDecimals: row.szDecimals,
      maxLeverage: row.maxLeverage,
      onlyIsolated: row.onlyIsolated === true || row.marginMode === 'strictIsolated' || row.marginMode === 'noCross',
      delisted: row.isDelisted === true,
      markPx: numOrNull(c?.markPx),
      midPx: numOrNull(c?.midPx),
      oraclePx: numOrNull(c?.oraclePx),
      dayVolumeUsd: numOrNull(c?.dayNtlVlm),
    })
  })
  if (out.size === 0) throw new Error('Hyperliquid answered with no markets')
  return out
}

/** Find the market a person TYPED, before anything is signed: the exact name
 *  first, else the one market whose name differs only by case ("eth" is ETH).
 *  Two markets that differ only by case match neither. The answer carries the
 *  venue's spelling, which is what gets signed; the sweep never comes here. */
export function findHlAutoMarket(markets: Map<string, HlAutoMarket>, typed: string): HlAutoMarket | null {
  const exact = markets.get(typed)
  if (exact) return exact
  const loose = [...markets.values()].filter((m) => m.coin.toUpperCase() === typed.toUpperCase())
  return loose.length === 1 ? loose[0] : null
}

/** The same read, kept for 20 seconds: for the form's pre-sign check only,
 *  which anyone can call. Arming and the sweep always read fresh. */
let marketsCache: { at: number; markets: Map<string, HlAutoMarket> } | null = null
export async function readHlAutoMarketsCached(): Promise<Map<string, HlAutoMarket>> {
  if (marketsCache && Date.now() - marketsCache.at < 20_000) return marketsCache.markets
  try {
    const markets = await readHlAutoMarkets()
    marketsCache = { at: Date.now(), markets }
    return markets
  } catch (e) {
    // The venue rate-limits by address. A preview may lean on a read up to
    // two minutes old; arming and the sweep never come through here.
    if (marketsCache && Date.now() - marketsCache.at < 120_000) return marketsCache.markets
    throw e
  }
}

/** What the fire needs to know about the account, for one market. Collateral
 *  follows hlCollateralUsd's rule (never the raw `withdrawable`): the better
 *  of the per-market figure and the coin-less read. */
export async function readHlAutoAccount(wallet: string, coin: string, isBuy: boolean): Promise<HlAutoAccount> {
  const isTestnet = guardianIsTestnet()
  const [snap, coinless] = await Promise.all([fetchHlSnapshot(coin, wallet, isTestnet, isBuy), readHlCollateralUsd(wallet, isTestnet).catch(() => null)])
  const figures = [snap.withdrawableUsd, coinless].filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
  return {
    collateralUsd: figures.length ? Math.max(...figures) : null,
    accountLeverage: snap.accountLeverage,
    approvedBuilderFeeTenthBps: snap.approvedBuilderFeeTenthBps,
    // The live position on this market (0 = flat). The snapshot read throws
    // when the account could not be read, so a number here is a read number.
    positionSzi: Number.isFinite(snap.positionSzi) ? snap.positionSzi : null,
  }
}

// ── The kill switch and the owner's own stops ──────────────────────────────

/** Is this wallet frozen? True when ANY of its spend grants has `paused` set,
 *  whatever its status and whether or not it has expired: a freeze does not
 *  lapse with the grant it was pressed on. It ends when someone thaws that
 *  grant. A wallet with no grant is not frozen (its wallet-level stop is
 *  "Pause all" in the panel). A failed read counts as frozen. */
export async function hlAutoWalletFrozen(wallet: string): Promise<boolean> {
  try {
    const hit = await prisma.spendGrant.findFirst({ where: { ownerAddress: { equals: wallet.toLowerCase(), mode: 'insensitive' }, paused: true }, select: { id: true } })
    return !!hit
  } catch {
    return true
  }
}

/** Lift the freeze: thaw every grant row of this wallet that holds one, the
 *  same rows `hlAutoWalletFrozen` reads, expired ones included. This is the
 *  account's own kill switch, so paid calls resume with it. Returns how many
 *  rows it thawed. Only the wallet's signed-in session may call it. */
export async function liftHlAutoFreeze(wallet: string): Promise<number> {
  const res = await prisma.spendGrant.updateMany({ where: { ownerAddress: { equals: wallet.toLowerCase(), mode: 'insensitive' }, paused: true }, data: { paused: false } })
  return res.count
}

/** Does the owner already have a Guardian policy on this coin (armed, paused
 *  or mid-trigger)? null = unread, which a rule with a stop treats as a no-go. */
export async function hlAutoGuardianPolicyOnCoin(wallet: string, coin: string): Promise<boolean | null> {
  try {
    const hit = await prisma.hlGuardianPolicy.findFirst({ where: { wallet: wallet.toLowerCase(), coin, status: { in: ['active', 'paused', 'triggered'] } }, select: { id: true } })
    return !!hit
  } catch {
    return null
  }
}

/** Pause, delete and pause-all are the owner's brakes: they are fenced per
 *  SESSION WALLET, never per network address, so nobody sharing an address
 *  with the owner can use up the owner's brakes. Generous, and fail-open: a
 *  brake that a counter hiccup could block would be no brake. */
export const HL_AUTO_OWNER_HOURLY_CAP = 600
export async function hlAutoOwnerCallOver(wallet: string): Promise<boolean> {
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${`ha:w:${wallet.toLowerCase()}`}, ${hourStartUTC()}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > HL_AUTO_OWNER_HOURLY_CAP
  } catch {
    return false
  }
}

// ── Arming ─────────────────────────────────────────────────────────────────

export interface HlAutoArmInput {
  terms: HlAutoTerms
  mode: HlAutoMode
  issuedAt: number
  expiresAt: number
  nonce: string
  signature: string
}

export type HlAutoArmResult = { ok: true; rule: HlAutoRuleView } | { ok: false; status: number; error: string; code?: string }

/** Coerce a request body's terms into the exact shape the text is derived
 *  from: known keys only, numbers as numbers, nothing a caller added. */
export function cleanHlAutoTerms(raw: unknown): HlAutoTerms | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const s = (v: unknown) => (typeof v === 'string' ? v : null)
  const kind = s(r.kind)
  const usd = n(r.usd)
  const times = n(r.times)
  if ((kind !== 'price' && kind !== 'schedule') || usd === null || times === null || !s(r.coin) || !s(r.side)) return null
  return {
    kind,
    coin: s(r.coin) as string,
    side: s(r.side) as HlAutoTerms['side'],
    usd,
    leverage: r.leverage == null ? null : n(r.leverage),
    direction: r.direction == null ? null : (s(r.direction) as HlAutoTerms['direction']),
    triggerPx: r.triggerPx == null ? null : n(r.triggerPx),
    period: r.period == null ? null : (s(r.period) as HlAutoTerms['period']),
    times,
    stopPct: r.stopPct == null ? null : n(r.stopPct),
  }
}

/** Would these terms make a rule right now? The live half of the check: the
 *  coin is a live main-book market, inside its leverage cap, busy enough, the
 *  ask clears the venue minimum, and a price rule would not fire at once.
 *  Returns the terms with the venue's own casing for the coin. Shared by the
 *  arm route and the chat turn. */
export async function checkHlAutoTerms(
  terms: HlAutoTerms,
  markets?: Map<string, HlAutoMarket>,
): Promise<{ ok: true; terms: HlAutoTerms; market: HlAutoMarket } | { ok: false; status: number; error: string }> {
  const shape = hlAutoTermsProblem(terms)
  if (shape) return { ok: false, status: 400, error: shape }
  let all: Map<string, HlAutoMarket>
  try {
    all = markets ?? (await readHlAutoMarkets())
  } catch (e) {
    console.warn('[hl-auto] market read failed:', (e as Error).message)
    return { ok: false, status: 502, error: 'Hyperliquid did not answer with its prices just now. Nothing was armed. Try again in a minute.' }
  }
  const market = findHlAutoMarket(all, terms.coin)
  if (!market || market.delisted) return { ok: false, status: 400, error: `${terms.coin.toUpperCase()} is not a live market on the main Hyperliquid book. Auto trades run there only.` }
  const resolved = { ...terms, coin: market.coin }
  const px = market.midPx ?? market.markPx
  const problem = hlAutoTermsProblem(resolved, { maxLeverage: market.maxLeverage, px, szDecimals: market.szDecimals })
  if (problem) return { ok: false, status: 400, error: problem }
  if (!(typeof market.dayVolumeUsd === 'number' && market.dayVolumeUsd >= HL_AUTO_MIN_DAY_VOLUME_USD)) {
    return { ok: false, status: 400, error: `${market.coin} traded less than $1,000,000 on Hyperliquid today. Auto trades only run on busier markets, so this rule would never fire.` }
  }
  if (resolved.kind === 'price') {
    if (market.markPx === null) return { ok: false, status: 502, error: `The ${market.coin} mark could not be read. Nothing was armed. Try again.` }
    const already = resolved.direction === 'falls' ? market.markPx <= (resolved.triggerPx as number) : market.markPx >= (resolved.triggerPx as number)
    if (already) {
      return {
        ok: false,
        status: 400,
        error: `${market.coin} is at ${market.markPx} now, already ${resolved.direction === 'falls' ? 'at or below' : 'at or above'} ${resolved.triggerPx}, so this rule would fire at once. Set the price ${resolved.direction === 'falls' ? 'below' : 'above'} the mark.`,
      }
    }
  }
  return { ok: true, terms: resolved, market }
}

/**
 * Arm one rule. The caller has already proven a session owns `wallet`; this
 * proves the wallet signed these exact terms. Nothing the caller sent is
 * trusted as text: the consent is re-derived from the fields, issuedAt is
 * checked both ways, the mode and the network are this server's own, and the
 * signature must recover to the wallet.
 */
export async function armHlAutoRule(wallet: string, input: HlAutoArmInput, opts: { internal?: boolean; now?: number; /** A market read already in hand (tests). The route never passes one: arming reads fresh. */ markets?: Map<string, HlAutoMarket> } = {}): Promise<HlAutoArmResult> {
  const w = wallet.toLowerCase()
  const now = opts.now ?? Date.now()
  if (input.mode !== hlAutoMode()) {
    return { ok: false, status: 409, code: 'mode-changed', error: `Auto trades are in ${hlAutoMode()} mode right now, and this rule was signed as ${input.mode === 'live' ? 'live' : 'practice'}. Nothing was armed. Sign it again.` }
  }
  const checked = await checkHlAutoTerms(input.terms, opts.markets)
  if (!checked.ok) return checked
  // The text is derived from the terms AS SIGNED (the caller's casing of the
  // coin included): the browser resolved the venue's casing before signing.
  if (checked.terms.coin !== input.terms.coin) {
    return { ok: false, status: 400, error: `Hyperliquid names this market ${checked.terms.coin}. Sign the rule with that name.` }
  }
  const windowProblem = hlAutoWindowProblem(input, now, { fresh: true })
  if (windowProblem) return { ok: false, status: 400, error: windowProblem }
  const record: HlAutoRecord = { wallet: w, network: hlAutoNetwork(), mode: input.mode, terms: checked.terms, issuedAt: input.issuedAt, expiresAt: input.expiresAt, nonce: input.nonce, signature: input.signature }
  const consent = await verifyHlAutoConsent(record)
  if (!consent.ok) return { ok: false, status: 403, error: 'That signature is not this wallet\'s signature over this rule. Nothing was armed.' }

  const delegation = await getActiveDelegation(w, guardianIsTestnet())
  if (!delegation) return { ok: false, status: 409, code: 'delegation-required', error: 'Enable trading first: one approval lets the Pantessa agent place orders for this wallet. It can never withdraw.' }
  if (await hlAutoWalletFrozen(w)) {
    return { ok: false, status: 409, code: 'frozen', error: 'Your kill switch is on: your Pantessa account is frozen. Resume the account on your dashboard first. Nothing was armed.' }
  }

  const t = checked.terms
  try {
    // Count and create under one lock per wallet, so two arms sent at the
    // same moment cannot both pass the count of ten.
    const row = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hl-auto-arm:${w}`}::text))`
      const liveCount = await tx.hlAutoRule.count({ where: { wallet: w, status: { in: LIVE_STATUSES } } })
      if (liveCount >= HL_AUTO_MAX_RULES) return null
      return tx.hlAutoRule.create({
      data: {
        wallet: w,
        network: record.network,
        mode: record.mode,
        originEnv: hlAutoEnv(),
        kind: t.kind,
        coin: t.coin,
        side: t.side,
        usd: t.usd,
        leverage: t.leverage,
        direction: t.direction,
        triggerPx: t.triggerPx,
        period: t.period,
        times: t.times,
        stopPct: t.stopPct,
        issuedAt: new Date(record.issuedAt),
        expiresAt: new Date(record.expiresAt),
        nonce: record.nonce,
        signature: input.signature,
        isInternal: opts.internal === true,
      },
      })
    })
    if (!row) return { ok: false, status: 409, error: `A wallet holds at most ${HL_AUTO_MAX_RULES} auto trades at once. Delete one first.` }
    // The row must read back as what was signed. A float or a timestamp that
    // did not survive the round trip would strand the rule, so find out now.
    const back = await verifyHlAutoConsent(hlAutoRecordOf(row))
    if (!back.ok) {
      await prisma.hlAutoRule.update({ where: { id: row.id }, data: { status: 'deleted', signature: DELETED_SIGNATURE, lastCode: 'consent', lastNote: 'The stored rule did not read back as the signed one.' } })
      return { ok: false, status: 500, error: 'The rule could not be stored exactly as signed, so it was not armed. Try again.' }
    }
    const [view] = await listHlAutoRules(w).then((rules) => rules.filter((r) => r.id === row.id))
    return { ok: true, rule: view }
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return { ok: false, status: 409, error: 'That signature already armed a rule. Sign a new one to add another.' }
    throw e
  }
}

/** Pause or resume. Needs only the owner: nothing is signed, nothing trades.
 *  A resume re-checks the clock; the signature is re-checked before any fire. */
export async function setHlAutoRulePaused(wallet: string, id: string, paused: boolean): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const w = wallet.toLowerCase()
  const row = await prisma.hlAutoRule.findFirst({ where: { id, wallet: w, status: { not: 'deleted' } } })
  if (!row) return { ok: false, status: 404, error: 'No such auto trade on this wallet.' }
  if (paused) {
    const res = await prisma.hlAutoRule.updateMany({ where: { id, wallet: w, status: 'armed' }, data: { status: 'paused' } })
    return res.count === 1 || row.status === 'paused' ? { ok: true } : { ok: false, status: 409, error: `This auto trade is ${row.status}; there is nothing to pause.` }
  }
  if (row.expiresAt.getTime() <= Date.now()) return { ok: false, status: 409, error: 'This auto trade has expired. Add a new one.' }
  const res = await prisma.hlAutoRule.updateMany({ where: { id, wallet: w, status: 'paused' }, data: { status: 'armed', lastCode: null, lastNote: null } })
  return res.count === 1 || row.status === 'armed' ? { ok: true } : { ok: false, status: 409, error: `This auto trade is ${row.status}; it cannot be resumed.` }
}

/** What a deleted rule's signature column holds. Not a signature: a deleted
 *  rule can never recover to its wallet again, whatever its status is set to. */
export const DELETED_SIGNATURE = 'deleted'

/** Delete: the rule stops for good and leaves the list. Receipts stay. The
 *  signature is overwritten, so revoking is more than a status word: no later
 *  write to the row can make it verify, and the nonce stays used. */
export async function deleteHlAutoRule(wallet: string, id: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const res = await prisma.hlAutoRule.updateMany({ where: { id, wallet: wallet.toLowerCase(), status: { not: 'deleted' } }, data: { status: 'deleted', signature: DELETED_SIGNATURE, firingSince: null } })
  return res.count === 1 ? { ok: true } : { ok: false, status: 404, error: 'No such auto trade on this wallet.' }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Pause every watching rule of one wallet. The wallet-level stop that needs
 * no spend grant: "Pause all" in the panel, and what turning trading off does
 * (lib/hl-guardian-store revokeDelegation / retireDelegation). A rule caught
 * mid-fire goes back to armed when its fire is recorded, so this looks again
 * for a few seconds until none is left firing. Paused rules stay paused until
 * the owner resumes each one by hand. Returns how many it paused.
 */
export async function pauseAllHlAutoRules(wallet: string, why?: { code: string; note: string }): Promise<number> {
  const w = wallet.toLowerCase()
  let paused = 0
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await prisma.hlAutoRule.updateMany({ where: { wallet: w, status: 'armed' }, data: { status: 'paused', lastCode: why?.code ?? null, lastNote: why?.note ?? null } })
    paused += res.count
    const firing = await prisma.hlAutoRule.count({ where: { wallet: w, status: 'firing' } })
    if (firing === 0) break
    await sleep(700)
  }
  return paused
}

/** Trading was turned off for this wallet (the agent revoked or retired).
 *  Its auto trades pause, and stay paused when trading is enabled again. */
export async function pauseHlAutoRulesForAgentOff(wallet: string): Promise<number> {
  return pauseAllHlAutoRules(wallet, { code: 'agent-off', note: 'Paused because trading was turned off for this wallet. It stays paused: resume it by hand after you enable trading again.' })
}

// ── The daily cap's ledger ─────────────────────────────────────────────────

const COUNTED = ['claimed', 'practice', 'filled', 'error']

/** Auto-trade notional this wallet opened (or reserved) since UTC midnight.
 *  A claim counts from the moment it is written, so two sweeps firing two
 *  rules of one wallet each see the other's reservation; an `error` row
 *  counts too, because a fire that broke mid-flight may have traded. */
export async function hlAutoSpentTodayUsd(wallet: string, now: number, exceptRunId?: string): Promise<number> {
  const midnight = new Date(now)
  midnight.setUTCHours(0, 0, 0, 0)
  const agg = await prisma.hlAutoRun.aggregate({
    where: { wallet: wallet.toLowerCase(), createdAt: { gte: midnight }, action: { in: COUNTED }, ...(exceptRunId ? { id: { not: exceptRunId } } : {}) },
    _sum: { valueUsd: true },
  })
  return Number((agg._sum.valueUsd ?? 0).toFixed(2))
}

// ── The live submit function: the ONE door to the venue ────────────────────

/** Thrown before anything is sent: the agent key was encrypted by another
 *  env's secret, so the rule is not this server's to trade. */
class StandAside extends Error {}

function liveSubmitFor(delegation: { agentKeyEnc: string; agentAddress: string }): HlAutoSubmit {
  return async (input: HlAutoSubmitInput): Promise<HlAutoSubmitResult> => {
    let agentKey: `0x${string}`
    try {
      agentKey = decryptAgentKey(delegation.agentKeyEnc)
    } catch {
      throw new StandAside('agent key encrypted by another env')
    }
    const agent = privateKeyToAccount(agentKey)
    if (agent.address.toLowerCase() !== delegation.agentAddress.toLowerCase()) throw new StandAside('agent key does not match its recorded address')
    const exchange = new ExchangeClient({ transport: new HttpTransport({ isTestnet: guardianIsTestnet() }), wallet: agent })
    try {
      if (input.leverageAction) {
        await exchange.updateLeverage({ asset: input.leverageAction.asset, isCross: input.leverageAction.isCross, leverage: input.leverageAction.leverage })
      }
      const res = await exchange.order({
        orders: input.order.orders,
        grouping: input.order.grouping,
        ...(input.order.builder ? { builder: { b: input.order.builder.b as `0x${string}`, f: input.order.builder.f } } : {}),
      })
      const status = res.response.data.statuses[0]
      if (status && typeof status === 'object' && 'filled' in status) {
        const filled = status.filled as { totalSz: string; avgPx: string; oid?: number }
        return { status: 'filled', totalSz: filled.totalSz, avgPx: filled.avgPx, oid: filled.oid ?? null, raw: status }
      }
      const error = status && typeof status === 'object' && 'error' in status ? String((status as { error: unknown }).error) : 'The order did not fill.'
      return { status: 'unfilled', error, raw: status ?? null }
    } catch (e) {
      // The venue ANSWERED with a rejection: nothing traded, the rule may try
      // again. Anything else (a timeout after the send) is unknown and stops
      // the rule; the caller treats a throw that way.
      if ((e as { name?: string }).name === 'ApiRequestError') return { status: 'unfilled', error: (e as Error).message.slice(0, 300), raw: null }
      throw e
    }
  }
}

// ── The sweep ──────────────────────────────────────────────────────────────

export interface HlAutoSweepSummary {
  mode: HlAutoMode
  checked: number
  due: number
  /** Practice fires recorded. */
  practiced: number
  /** Live fills. */
  filled: number
  refused: number
  expired: number
  skipped: number
  errors: number
  notes: string[]
}

export interface HlAutoSweepDeps {
  now: () => number
  /** The server switch. Defaults to hlAutoLive(). */
  live: boolean
  readMarkets: () => Promise<Map<string, HlAutoMarket>>
  readAccount: (wallet: string, coin: string, isBuy: boolean) => Promise<HlAutoAccount>
  /** Replaces the live submit function (tests). Never called in practice. */
  submit: HlAutoSubmit
  /** Sweep only these wallets (tests on a shared database). */
  onlyWallets: string[]
  /** Skip the bell notification (tests). */
  quiet: boolean
  /** Replaces the Guardian stop arming after a live fill (tests). */
  armStop: (wallet: string, coin: string, stopPct: number, internal: boolean) => Promise<{ ok: true } | { ok: false; error: string }>
  /** Wall clock for the pass's time budget (tests). Not the market clock. */
  clock: () => number
}

/** Rules looked at per pass, and fires attempted per pass (each costs venue
 *  reads). The queue is least-recently-checked first, so a pass that runs out
 *  of budget starves nobody: what it skipped is first in line next minute. */
export const HL_AUTO_SWEEP_TAKE = 200
export const HL_AUTO_SWEEP_MAX_DUE = 20
/** A rule left in `firing` this long broke mid-fire. It is stopped, never retried. */
export const HL_AUTO_FIRING_STALE_MS = 5 * 60_000
/** A pass starts no new fire after this long. The function is cut at 30 s and
 *  one fire can take several venue reads, so the last ten seconds are kept
 *  for the fire already under way. What was skipped is first in line next
 *  minute. */
export const HL_AUTO_SWEEP_BUDGET_MS = 20_000

export async function runHlAutoSweep(deps: Partial<HlAutoSweepDeps> = {}): Promise<HlAutoSweepSummary> {
  const now = deps.now?.() ?? Date.now()
  const clock = deps.clock ?? Date.now
  const startedAt = clock()
  const live = deps.live ?? hlAutoLive()
  const summary: HlAutoSweepSummary = { mode: live ? 'live' : 'practice', checked: 0, due: 0, practiced: 0, filled: 0, refused: 0, expired: 0, skipped: 0, errors: 0, notes: [] }
  const envNetwork = hlAutoNetwork()
  const fence = { network: envNetwork, originEnv: hlAutoEnv(), ...(deps.onlyWallets ? { wallet: { in: deps.onlyWallets.map((w) => w.toLowerCase()) } } : {}) }

  // A fire that never finished: stop the rule and say so. Its claim row keeps
  // the period, so nothing can fire that period again.
  const stale = await prisma.hlAutoRule.findMany({ where: { ...fence, status: 'firing', firingSince: { lt: new Date(now - HL_AUTO_FIRING_STALE_MS) } }, take: 20 })
  for (const row of stale) {
    if (row.mode !== 'live') {
      // Signed as practice: the submit line was never reachable for this
      // rule, so a pass that died mid-way sent nothing. Drop the unfinished
      // claim, recount the fires from the receipts, and watch again.
      await prisma.hlAutoRun.deleteMany({ where: { ruleId: row.id, action: 'claimed' } })
      const fired = await prisma.hlAutoRun.count({ where: { ruleId: row.id, action: 'practice', periodKey: { not: null } } })
      const back = await prisma.hlAutoRule.updateMany({
        where: { id: row.id, status: 'firing', mode: { not: 'live' } },
        data: { status: fired >= row.times ? 'done' : 'armed', firesDone: fired, firingSince: null, lastCode: null, lastNote: 'A practice pass was cut short before it was recorded. Nothing was sent. Watching again.' },
      })
      if (back.count === 1) summary.notes.push(`rule ${row.id.slice(0, 8)}: practice pass recovered`)
      continue
    }
    const flip = await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'firing' }, data: { status: 'error', lastCode: 'interrupted', lastNote: 'A trade was interrupted before it was recorded. Check your Hyperliquid fills. This auto trade has stopped.' } })
    if (flip.count === 1) {
      await recordRun(row, 'error', live && row.mode === 'live' ? 'live' : 'practice', null, 'Interrupted mid-fire and never recorded: stopped, not retried.', null, null, null)
      summary.errors++
    }
  }

  const rules = await prisma.hlAutoRule.findMany({
    where: { ...fence, status: 'armed' },
    orderBy: [{ lastChecked: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    take: HL_AUTO_SWEEP_TAKE,
  })
  if (rules.length === 0) return summary

  // ONE market read for the whole pass. If it fails nothing can be judged,
  // so nothing fires (a schedule included: its order needs a price).
  let markets: Map<string, HlAutoMarket> | null = null
  try {
    markets = await (deps.readMarkets ?? readHlAutoMarkets)()
  } catch (e) {
    summary.errors++
    summary.notes.push(`market read failed: ${(e as Error).message}`)
  }

  const firedRows = await prisma.hlAutoRun.findMany({ where: { ruleId: { in: rules.map((r) => r.id) }, periodKey: { not: null } }, select: { ruleId: true, periodKey: true } })
  const firedKeysOf = new Map<string, string[]>()
  for (const r of firedRows) firedKeysOf.set(r.ruleId, [...(firedKeysOf.get(r.ruleId) ?? []), r.periodKey as string])

  let dueBudget = HL_AUTO_SWEEP_MAX_DUE
  for (const row of rules) {
    summary.checked++
    const record = hlAutoRecordOf(row)
    const t = record.terms
    // What a receipt says: live only when the server is live AND the rule was
    // signed live (the same two facts the pure fire branches on).
    const effMode: HlAutoMode = live && row.mode === 'live' ? 'live' : 'practice'
    const market = markets?.get(t.coin) ?? null
    const firedKeys = firedKeysOf.get(row.id) ?? []
    const verdict = evaluateHlAutoRule(record, { now, markPx: market?.markPx ?? null, firesDone: row.firesDone, firedKeys })

    if (verdict.expired) {
      const flip = await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'armed' }, data: { status: 'expired', lastChecked: new Date(now), lastCode: null, lastNote: verdict.reason } })
      if (flip.count === 1) {
        await recordRun(row, 'expired', effMode, null, verdict.reason, null, null, null)
        summary.expired++
      }
      continue
    }
    if (!verdict.due) {
      // Nothing to do. A rule that was held back and is no longer due is
      // simply watching again.
      await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'armed' }, data: { lastChecked: new Date(now), ...(row.lastCode ? { lastCode: null, lastNote: null } : {}) } })
      continue
    }
    if (!markets) {
      summary.skipped++
      continue
    }
    if (dueBudget <= 0) {
      summary.skipped++
      continue
    }
    if (clock() - startedAt > HL_AUTO_SWEEP_BUDGET_MS) {
      // Out of time: start nothing new. Everything left is first next minute.
      summary.skipped += rules.length - summary.checked + 1
      summary.notes.push('time budget reached: the rest waits for the next pass')
      break
    }
    dueBudget--
    summary.due++

    const turnId = newTurnId()
    let seq = -1000
    const trace = (event: unknown) => recordTraceLine(turnId, seq++, event, 'agent')
    trace({ type: 'status', label: `auto trade (${effMode}): ${hlAutoAsk(t)} is due. ${verdict.reason}` })

    try {
      // The facts, read for due rules only.
      const [frozen, activeDelegation, anyDelegation, account, spentToday, guardianPolicyOnCoin] = await Promise.all([
        hlAutoWalletFrozen(row.wallet),
        getActiveDelegation(row.wallet, guardianIsTestnet()),
        getDelegation(row.wallet),
        market ? (deps.readAccount ?? readHlAutoAccount)(row.wallet, market.coin, t.side === 'long').catch(() => null) : Promise.resolve(null),
        hlAutoSpentTodayUsd(row.wallet, now),
        t.stopPct !== null && market ? hlAutoGuardianPolicyOnCoin(row.wallet, market.coin) : Promise.resolve(null),
      ])
      const delegationRow = activeDelegation ?? anyDelegation
      const approved = account?.approvedBuilderFeeTenthBps ?? null
      const builderFee =
        HL_BUILDER_FEE_TENTH_BPS > 0 && approved !== null && approved >= HL_BUILDER_FEE_TENTH_BPS ? await builderFeeEligible(guardianIsTestnet()).catch(() => false) : false
      const facts: HlAutoFireFacts = {
        now,
        network: envNetwork,
        claimWon: true,
        killSwitchPaused: frozen,
        guardianPolicyOnCoin,
        delegation: delegationRow ? { status: delegationRow.status, expiresAt: delegationRow.expiresAt.getTime(), network: delegationRow.hlChain } : null,
        market,
        account,
        spentTodayUsd: spentToday,
        firesDone: row.firesDone,
        firedKeys,
        builderFee,
      }

      // Judge it BEFORE claiming anything: a rule that would be refused
      // (no collateral, a wick, the kill switch) stays armed and untouched.
      const consent = await verifyHlAutoConsent(record)
      const dry = planHlAutoFire(record, consent, facts)
      if (!dry.ok) {
        await refuse(row, effMode, dry, summary, trace, now)
        continue
      }

      // The claim. First the status flip (one winner), then the period row
      // (one per rule and period, by a unique constraint).
      // The count this pass READ is part of the claim: a pass holding a stale
      // count (another pass fired this rule since) loses here, so two passes
      // with two different period keys cannot both fire on one count.
      const flip = await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'armed', firesDone: row.firesDone }, data: { status: 'firing', firingSince: new Date(now) } })
      if (flip.count !== 1) {
        summary.skipped++
        continue
      }
      const claim = await claimPeriod(row, effMode, verdict.periodKey, t.usd)
      if (!claim) {
        await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'firing' }, data: { status: 'armed', firingSince: null } })
        summary.skipped++
        continue
      }

      // The owner may have deleted or paused it since this pass read it. Look
      // once more, as late as possible, before anything can be sent.
      const fresh = await prisma.hlAutoRule.findUnique({ where: { id: row.id }, select: { status: true, signature: true, firesDone: true } })
      if (!fresh || fresh.status !== 'firing' || fresh.signature !== row.signature || fresh.firesDone !== row.firesDone) {
        await prisma.hlAutoRun.delete({ where: { id: claim.id } }).catch(() => {})
        await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'firing' }, data: { status: 'armed', firingSince: null } })
        summary.skipped++
        continue
      }

      // The cap again, now that this claim and any rival's are on the ledger.
      const spentWithRivals = await hlAutoSpentTodayUsd(row.wallet, now, claim.id)
      const submit: HlAutoSubmit =
        deps.submit ??
        (activeDelegation
          ? liveSubmitFor(activeDelegation)
          : async () => {
              throw new StandAside('no active delegation at submit')
            })

      let outcome
      try {
        outcome = await fireHlAutoRule(record, { ...facts, spentTodayUsd: spentWithRivals }, live, submit)
      } catch (e) {
        if (e instanceof StandAside) {
          // Not ours to trade (another env's key): release everything.
          await prisma.hlAutoRun.delete({ where: { id: claim.id } }).catch(() => {})
          await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'firing' }, data: { status: 'armed', firingSince: null, lastChecked: new Date(now) } })
          trace({ type: 'note', level: 'info', label: `auto trade: standing aside (${e.message})` })
          summary.skipped++
          continue
        }
        // Unknown: the order may have reached the venue. The claim keeps the
        // period and the dollars; the rule stops.
        const msg = (e as Error).message.slice(0, 300)
        await prisma.hlAutoRun.update({ where: { id: claim.id }, data: { action: 'error', reason: `The trade broke after it may have been sent: ${msg}` } }).catch(() => {})
        await prisma.hlAutoRule.updateMany({ where: { id: row.id }, data: { status: 'error', firingSince: null, lastChecked: new Date(now), lastCode: 'error', lastNote: 'The trade broke part way. Check your Hyperliquid fills. This auto trade has stopped.' } })
        trace({ type: 'error', label: `auto trade: ${msg}` })
        summary.errors++
        continue
      }

      const built = outcome.plan.order ? { ...(outcome.plan.leverageAction ? { leverage: outcome.plan.leverageAction } : {}), order: outcome.plan.order } : null
      if (outcome.kind === 'refused') {
        // Refused between the dry run and the fire (a rival's claim took the
        // cap, the mark moved back). Release the period.
        await prisma.hlAutoRun.delete({ where: { id: claim.id } }).catch(() => {})
        await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'firing' }, data: { status: 'armed', firingSince: null } })
        await refuse(row, effMode, outcome.plan, summary, trace, now)
        continue
      }
      if (outcome.kind === 'unfilled') {
        await prisma.hlAutoRun.update({
          where: { id: claim.id },
          data: { action: 'unfilled', periodKey: null, valueUsd: null, mode: 'live', reason: `The order did not fill (${outcome.result.error}). It will try again.`, orderJson: built as object, guardReport: outcome.plan.report as object, hlResponse: (outcome.result.raw ?? undefined) as object | undefined },
        })
        await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'firing' }, data: { status: 'armed', firingSince: null, lastChecked: new Date(now), lastCode: 'unfilled', lastNote: `The last order did not fill: ${outcome.result.error}`.slice(0, 300) } })
        trace({ type: 'note', level: 'warn', label: `auto trade: order did not fill (${outcome.result.error})` })
        summary.errors++
        // The same answer from the venue, several times running: stop asking.
        const lastFew = await prisma.hlAutoRun.findMany({ where: { ruleId: row.id, action: { not: 'claimed' } }, orderBy: { createdAt: 'desc' }, take: HL_AUTO_MAX_SAME_REJECTIONS, select: { action: true, reason: true } })
        if (lastFew.length === HL_AUTO_MAX_SAME_REJECTIONS && lastFew.every((r) => r.action === 'unfilled' && r.reason === lastFew[0].reason)) {
          const note = `Hyperliquid turned the same order down ${HL_AUTO_MAX_SAME_REJECTIONS} times in a row (${outcome.result.error}). This auto trade has stopped. Add a new one when that is sorted.`.slice(0, 300)
          const stop = await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'armed' }, data: { status: 'error', lastCode: 'rejected', lastNote: note } })
          if (stop.count === 1) await recordRun(row, 'stopped', 'live', null, note, null, null, null)
        }
        continue
      }

      // A fire: practice or live. Same bookkeeping either way.
      // The flip above proved row.firesDone is still the stored count, and a
      // firing rule belongs to this pass alone; the write is an increment so
      // the database, not this pass's memory, owns the number.
      const done = row.firesDone + 1 >= row.times
      const sizeWords = `${outcome.plan.order!.orders[0].s} ${t.coin} ${t.side}, about $${outcome.valueUsd}`
      const reason =
        outcome.kind === 'practice'
          ? `Practice: would have opened ${sizeWords}. Nothing was sent. ${verdict.reason}`
          : `Opened ${outcome.result.totalSz} ${t.coin} ${t.side} at ${outcome.result.avgPx} ($${outcome.valueUsd}). ${verdict.reason}`
      await prisma.hlAutoRun.update({
        where: { id: claim.id },
        data: {
          action: outcome.kind,
          mode: outcome.mode,
          reason,
          valueUsd: outcome.valueUsd,
          orderJson: built as object,
          guardReport: outcome.plan.report as object,
          ...(outcome.kind === 'filled' ? { hlResponse: (outcome.result.raw ?? undefined) as object | undefined } : {}),
        },
      })
      await prisma.hlAutoRule.updateMany({
        where: { id: row.id, status: 'firing' },
        data: { status: done ? 'done' : 'armed', firesDone: { increment: 1 }, firingSince: null, lastChecked: new Date(now), lastCode: null, lastNote: reason.slice(0, 300) },
      })
      trace({ type: 'receipt', receipt: { summary: `auto trade (${outcome.mode}): ${reason}` } })
      if (outcome.kind === 'practice') summary.practiced++
      else summary.filled++

      // "with a N% stop": only a real position can be guarded. If the stop
      // does not arm, the rule PAUSES (no further trade opens without one)
      // and the bell says, first thing, that the position has no stop.
      let stopFailed = ''
      if (outcome.kind === 'filled' && t.stopPct) {
        const armStop =
          deps.armStop ??
          ((wallet: string, coin: string, stopPct: number, internal: boolean) =>
            armGuardianPolicy(wallet, { coin, kind: 'stop_loss', triggerMode: 'price_move_pct', triggerValue: stopPct }, { internal }))
        const armed = await armStop(row.wallet, t.coin, t.stopPct, row.isInternal).catch((e) => ({ ok: false as const, error: (e as Error).message }))
        if (!armed.ok) stopFailed = String(armed.error).slice(0, 200)
        await recordRun(row, armed.ok ? 'stop_armed' : 'stop_failed', 'live', null, armed.ok ? `Armed the ${t.stopPct}% stop on the new ${t.coin} position.` : `The ${t.stopPct}% stop was NOT armed: ${stopFailed}`, null, null, null)
        if (!armed.ok) {
          const note = `The ${t.coin} ${t.side} opened WITHOUT its ${t.stopPct}% stop (${stopFailed}). Set a stop yourself. ${done ? 'This auto trade is done.' : 'This auto trade is paused until you resume it.'}`.slice(0, 300)
          await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'armed' }, data: { status: 'paused', lastCode: 'stop-failed', lastNote: note } })
          await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: 'done' }, data: { lastCode: 'stop-failed', lastNote: note } })
          trace({ type: 'note', level: 'warn', label: `auto trade: ${note}` })
        }
      }
      if (!deps.quiet) {
        await notifyAlertFired({
          owner: row.wallet,
          alertId: row.id,
          symbol: t.coin.toUpperCase(),
          title: outcome.kind === 'practice' ? `Practice auto trade: ${t.coin} ${t.side}` : stopFailed ? `Auto trade opened WITHOUT its stop: ${t.coin} ${t.side}` : `Auto trade opened: ${t.coin} ${t.side}`,
          body: stopFailed ? `This position has NO stop. The ${t.stopPct}% stop was not armed (${stopFailed}). Set one yourself. ${done ? '' : 'The rule is paused. '}${reason}` : reason,
          actionAsk: null,
          price: market?.markPx ?? 0,
          isInternal: row.isInternal,
          email: null,
        }).catch(() => {})
      }
    } catch (e) {
      summary.errors++
      summary.notes.push(`rule ${row.id.slice(0, 8)}: ${(e as Error).message.slice(0, 160)}`)
    }
  }
  return summary
}

/** Write the period row. Null when another sweep already holds this period. */
async function claimPeriod(row: RuleRow, mode: HlAutoMode, periodKey: string, usd: number): Promise<{ id: string } | null> {
  try {
    return await prisma.hlAutoRun.create({
      data: { ruleId: row.id, wallet: row.wallet, action: 'claimed', mode, periodKey, reason: 'Claimed by a sweep.', valueUsd: usd },
      select: { id: true },
    })
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return null
    throw e
  }
}

/** Codes that mean the rule itself is broken, not the moment: it stops. */
const FATAL_CODES = new Set(['consent', 'terms', 'window', 'mode', 'network'])

/** Record a refusal: once per distinct reason, not once per minute. */
async function refuse(row: RuleRow, mode: HlAutoMode, plan: ReturnType<typeof planHlAutoFire>, summary: HlAutoSweepSummary, trace: (e: unknown) => void, now: number) {
  const code = plan.refusal?.code ?? 'refused'
  const note = (plan.refusal?.note ?? 'Refused.').slice(0, 300)
  const fatal = FATAL_CODES.has(code)
  if (row.lastCode !== code) {
    await recordRun(row, 'refused', mode, null, `${code}: ${note}`, plan.order ? { ...(plan.leverageAction ? { leverage: plan.leverageAction } : {}), order: plan.order } : null, plan.report, null)
  }
  await prisma.hlAutoRule.updateMany({ where: { id: row.id, status: { in: ['armed', 'firing'] } }, data: { ...(fatal ? { status: 'error' } : {}), firingSince: null, lastChecked: new Date(now), lastCode: code, lastNote: note } })
  trace({ type: 'note', level: 'warn', label: `auto trade held back (${code}): ${note}` })
  summary.refused++
}

async function recordRun(row: { id: string; wallet: string }, action: string, mode: string, periodKey: string | null, reason: string, orderJson: unknown, guardReport: unknown, valueUsd: number | null) {
  await prisma.hlAutoRun
    .create({
      data: {
        ruleId: row.id,
        wallet: row.wallet,
        action,
        mode: mode === 'live' ? 'live' : 'practice',
        periodKey,
        reason: reason.slice(0, 600),
        orderJson: orderJson === null ? undefined : (orderJson as object),
        guardReport: guardReport === null ? undefined : (guardReport as object),
        valueUsd,
      },
    })
    .catch(() => {})
}
