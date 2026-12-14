// Store pins for Hyperliquid auto trades (squad hyper, lane `auto`): arming,
// the atomic claim, the period key's unique constraint and the sweep, against
// the database in .env.local. Run through `npx tsx scripts/hl-auto-pins.ts --db`.
//
// It refuses to run unless that database is the TEST one. Every wallet is a
// throwaway key made in this process; the "delegation" it writes names an
// agent nobody approved and a key that does not decrypt; the submit function
// is injected and counted; the account facts are injected. The only network
// call is Hyperliquid's public market read. Nothing is signed for a venue and
// nothing is sent to one. Every row it writes is removed at the end.

import { readFileSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { hlAutoConsentText, hlAutoDefaultExpiry, utcDayKey, type HlAutoAccount, type HlAutoMarket, type HlAutoMode, type HlAutoSubmitInput, type HlAutoTerms } from '../lib/hl-auto'

type Check = (name: string, ok: boolean, extra?: string) => void

function loadEnv() {
  const env = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
  for (const key of ['DATABASE_URL', 'GUARDIAN_KEY_SECRET']) {
    if (process.env[key]) continue
    const v = env.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1]?.trim().replace(/^"|"$/g, '')
    if (v) process.env[key] = v
  }
  const host = (() => {
    try {
      return new URL(process.env.DATABASE_URL ?? '').host
    } catch {
      return ''
    }
  })()
  if (!/^ep-tiny-butterfly/.test(host)) throw new Error('hl-auto db pins: DATABASE_URL is not the TEST database. Refusing to run.')
  // The pins prove practice mode; never inherit a live switch from the shell.
  delete process.env.HL_AUTO_LIVE
}

export async function runDbPins(check: Check): Promise<void> {
  loadEnv()
  const { default: prisma } = await import('../lib/db')
  const store = await import('../lib/hl-auto-store')
  const wallets: string[] = []
  const mkWallet = () => {
    const key = generatePrivateKey()
    const acct = privateKeyToAccount(key)
    wallets.push(acct.address.toLowerCase())
    return acct
  }
  const fakeDelegation = async (wallet: string) =>
    prisma.hlGuardianDelegation.create({
      data: {
        wallet,
        agentAddress: privateKeyToAccount(generatePrivateKey()).address.toLowerCase(),
        agentKeyEnc: 'v1:pins:never:approved', // does not decrypt: this agent can sign nothing
        hlChain: store.hlAutoNetwork(),
        status: 'active',
        nonce: BigInt(Date.now()),
        sigChainId: 1,
        approvedAt: new Date(),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    })
  const signArm = async (acct: ReturnType<typeof privateKeyToAccount>, terms: HlAutoTerms, over: Partial<{ mode: HlAutoMode; issuedAt: number; nonce: string; wallet: string }> = {}) => {
    const issuedAt = over.issuedAt ?? Date.now()
    const base = { terms, mode: over.mode ?? ('practice' as HlAutoMode), issuedAt, expiresAt: hlAutoDefaultExpiry(terms, issuedAt), nonce: over.nonce ?? generatePrivateKey().slice(2, 34) }
    const signature = await acct.signMessage({ message: hlAutoConsentText({ ...base, wallet: over.wallet ?? acct.address.toLowerCase(), network: store.hlAutoNetwork() }) })
    return { ...base, signature }
  }

  const calls: HlAutoSubmitInput[] = []
  const submit = async (input: HlAutoSubmitInput) => {
    calls.push(input)
    return { status: 'filled' as const, totalSz: input.order.orders[0].s, avgPx: '1', oid: 1, raw: null }
  }
  const funded = async (): Promise<HlAutoAccount> => ({ collateralUsd: 500, accountLeverage: { type: 'cross', value: 3 }, approvedBuilderFeeTenthBps: null })
  const broke = async (): Promise<HlAutoAccount> => ({ collateralUsd: 0, accountLeverage: { type: 'cross', value: 3 }, approvedBuilderFeeTenthBps: null })

  try {
    const markets = await store.readHlAutoMarkets()
    const hype = markets.get('HYPE')
    const eth = markets.get('ETH')
    check('db: the live market read carries mark, mid, oracle and volume for ETH and HYPE', !!hype && !!eth && [hype, eth].every((m) => !!m && (m.markPx ?? 0) > 0 && (m.midPx ?? 0) > 0 && (m.oraclePx ?? 0) > 0 && (m.dayVolumeUsd ?? 0) > 0))
    if (!hype || !eth) return

    const a = mkWallet()
    const w = a.address.toLowerCase()
    const daily: HlAutoTerms = { kind: 'schedule', coin: 'HYPE', side: 'long', usd: 20, leverage: null, direction: null, triggerPx: null, period: 'day', times: 2, stopPct: null }

    // ── Arming ──────────────────────────────────────────────────────────────
    const noDelegation = await store.armHlAutoRule(w, await signArm(a, daily), { internal: true })
    check('db arm: no approved agent is refused with the enable-trading code', !noDelegation.ok && noDelegation.status === 409 && noDelegation.code === 'delegation-required')
    await fakeDelegation(w)
    const stranger = mkWallet()
    const strangerSig = await signArm(stranger, daily, { wallet: w })
    const forged = await store.armHlAutoRule(w, strangerSig, { internal: true })
    check("db arm: another key's signature over this wallet's rule is refused", !forged.ok && forged.status === 403)
    const signedOnce = await signArm(a, daily)
    const swapped = await store.armHlAutoRule(w, { ...signedOnce, terms: { ...daily, usd: 900 } }, { internal: true })
    check('db arm: terms changed after signing are refused', !swapped.ok && swapped.status === 403)
    const stale = await store.armHlAutoRule(w, await signArm(a, daily, { issuedAt: Date.now() - 11 * 60_000 }), { internal: true })
    check('db arm: a signature issued 11 minutes ago is refused', !stale.ok && stale.status === 400 && /too old/.test(stale.error))
    const future = await store.armHlAutoRule(w, await signArm(a, daily, { issuedAt: Date.now() + 5 * 60_000 }), { internal: true })
    check('db arm: a signature dated in the future is refused', !future.ok && stale.ok === false && /future/.test((future as { error: string }).error))
    const liveSigned = await store.armHlAutoRule(w, await signArm(a, daily, { mode: 'live' }), { internal: true })
    check('db arm: a rule signed live is refused while the server is in practice mode', !liveSigned.ok && liveSigned.code === 'mode-changed')
    const over = await store.armHlAutoRule(w, await signArm(a, { ...daily, usd: 1001 }), { internal: true })
    check('db arm: $1,001 is refused by the limit', !over.ok && over.status === 400)
    const unknown = await store.armHlAutoRule(w, await signArm(a, { ...daily, coin: 'NOTACOINXYZ' }), { internal: true })
    check('db arm: an unknown coin is refused by name', !unknown.ok && /not a live market/.test(unknown.error))
    const atOnce = await store.armHlAutoRule(w, await signArm(a, { kind: 'price', coin: 'ETH', side: 'long', usd: 50, leverage: null, direction: 'falls', triggerPx: Math.round((eth.markPx as number) * 2), period: null, times: 1, stopPct: null }), { internal: true })
    check('db arm: a price rule that would fire at once is refused', !atOnce.ok && /fire at once/.test(atOnce.error))

    const armed = await store.armHlAutoRule(w, signedOnce, { internal: true })
    check('db arm: a fresh, signed, in-limits rule arms', armed.ok, armed.ok ? '' : armed.error)
    if (!armed.ok) return
    const again = await store.armHlAutoRule(w, signedOnce, { internal: true })
    check('db arm: the same signature cannot arm a second rule', !again.ok && again.status === 409)
    const stored = await prisma.hlAutoRule.findUniqueOrThrow({ where: { id: armed.rule.id } })
    check('db arm: the row is practice, armed, and stamped with this env and network', stored.mode === 'practice' && stored.status === 'armed' && stored.originEnv === store.hlAutoEnv() && stored.network === store.hlAutoNetwork() && stored.isInternal)
    const { verifyHlAutoConsent } = await import('../lib/hl-auto')
    check('db arm: the stored row re-derives to the signed text (floats and timestamps survive Postgres)', (await verifyHlAutoConsent(store.hlAutoRecordOf(stored))).ok)

    // ── The sweep, practice mode, server switch forced ON to prove the signed mode holds ──
    const deps = { onlyWallets: [w], readAccount: funded, submit, readMarkets: async () => markets }
    const first = await store.runHlAutoSweep({ ...deps, live: true })
    check('db sweep: a due schedule records one practice fire', first.practiced === 1 && first.filled === 0, JSON.stringify(first))
    check('db sweep: the submit function was never called (rule signed as practice, server switch on)', calls.length === 0)
    const runs = await prisma.hlAutoRun.findMany({ where: { ruleId: armed.rule.id } })
    const fire = runs.find((r) => r.action === 'practice')
    const built = fire?.orderJson as { order?: { type?: string; orders?: { r?: boolean; b?: boolean; t?: { limit?: { tif?: string } } }[] } } | null
    check("db sweep: the receipt says mode 'practice' and carries the built action and the guard report", !!fire && fire.mode === 'practice' && built?.order?.type === 'order' && built.order.orders?.[0]?.r === false && built.order.orders?.[0]?.b === true && built.order.orders?.[0]?.t?.limit?.tif === 'Ioc' && !!(fire.guardReport as { ok?: boolean } | null)?.ok)
    check('db sweep: the receipt holds the period key and the notional', fire?.periodKey === utcDayKey(Date.now()) && (fire?.valueUsd ?? 0) > 19 && (fire?.valueUsd ?? 0) <= 20)
    const afterFirst = await prisma.hlAutoRule.findUniqueOrThrow({ where: { id: armed.rule.id } })
    check('db sweep: the rule counts the fire and keeps watching', afterFirst.firesDone === 1 && afterFirst.status === 'armed' && afterFirst.lastChecked !== null)
    const bell = await prisma.alertNotification.findMany({ where: { owner: w } })
    check('db sweep: the fire reaches the bell as a practice notification', bell.length === 1 && /^Practice auto trade/.test(bell[0].title) && bell[0].isInternal)
    const second = await store.runHlAutoSweep({ ...deps, live: true })
    check('db sweep: the same day does not fire twice', second.practiced === 0 && second.due === 0 && (await prisma.hlAutoRun.count({ where: { ruleId: armed.rule.id, periodKey: { not: null } } })) === 1)
    check('db ledger: the daily cap counts the practice fire', Math.abs((await store.hlAutoSpentTodayUsd(w, Date.now())) - (fire?.valueUsd ?? 0)) < 0.01)

    // ── The unique constraint and the atomic flip, directly ──────────────────
    let dupe = ''
    try {
      await prisma.hlAutoRun.create({ data: { ruleId: armed.rule.id, wallet: w, action: 'claimed', mode: 'practice', periodKey: utcDayKey(Date.now()), reason: 'pin: a second claim' } })
    } catch (e) {
      dupe = (e as { code?: string }).code ?? ''
    }
    check('db claim: a second row for the same rule and period is refused by the unique constraint', dupe === 'P2002')
    const flips = await Promise.all([0, 1, 2, 3].map(() => prisma.hlAutoRule.updateMany({ where: { id: armed.rule.id, status: 'armed' }, data: { status: 'firing' } })))
    check('db claim: four concurrent flips, one winner', flips.reduce((n, f) => n + f.count, 0) === 1)
    await prisma.hlAutoRule.update({ where: { id: armed.rule.id }, data: { status: 'armed' } })

    // ── Two sweeps at once on a due price rule: one fire ─────────────────────
    const trigger = Math.round((eth.markPx as number) * 0.5)
    const priceTerms: HlAutoTerms = { kind: 'price', coin: 'ETH', side: 'long', usd: 50, leverage: 2, direction: 'falls', triggerPx: trigger, period: null, times: 1, stopPct: 10 }
    const priceRule = await store.armHlAutoRule(w, await signArm(a, priceTerms), { internal: true })
    check('db arm: a price rule with leverage and a stop arms', priceRule.ok, priceRule.ok ? '' : priceRule.error)
    if (!priceRule.ok) return
    const calm = await store.runHlAutoSweep({ ...deps, quiet: true })
    check('db sweep: a price rule above its trigger is checked and holds', calm.practiced === 0 && (await prisma.hlAutoRun.count({ where: { ruleId: priceRule.rule.id } })) === 0)
    const fallen = new Map(markets)
    const at = trigger * 0.999
    fallen.set('ETH', { ...(eth as HlAutoMarket), markPx: at, midPx: at, oraclePx: at })
    const wick = new Map(markets)
    wick.set('ETH', { ...(eth as HlAutoMarket), markPx: at, midPx: at, oraclePx: eth.oraclePx })
    const wicked = await store.runHlAutoSweep({ ...deps, readMarkets: async () => wick, quiet: true })
    const wickRule = await prisma.hlAutoRule.findUniqueOrThrow({ where: { id: priceRule.rule.id } })
    check('db sweep: a mark that fell while the oracle did not (a wick) is held back, not fired', wicked.practiced === 0 && wicked.refused === 1 && wickRule.lastCode === 'oracle-fence' && wickRule.status === 'armed')
    const wickedAgain = await store.runHlAutoSweep({ ...deps, readMarkets: async () => wick, quiet: true })
    check('db sweep: the same refusal a minute later writes no second receipt', wickedAgain.refused === 1 && (await prisma.hlAutoRun.count({ where: { ruleId: priceRule.rule.id, action: 'refused' } })) === 1)
    const noMoney = await store.runHlAutoSweep({ ...deps, readMarkets: async () => fallen, readAccount: broke, quiet: true })
    check('db sweep: no free collateral is held back as margin, rule stays armed', noMoney.refused === 1 && (await prisma.hlAutoRule.findUniqueOrThrow({ where: { id: priceRule.rule.id } })).lastCode === 'margin')
    const race = await Promise.all([0, 1, 2].map(() => store.runHlAutoSweep({ ...deps, readMarkets: async () => fallen, quiet: true })))
    const priceRuns = await prisma.hlAutoRun.findMany({ where: { ruleId: priceRule.rule.id, action: 'practice' } })
    check('db sweep: three concurrent sweeps on a due price rule fire it once', race.reduce((n, s) => n + s.practiced, 0) === 1 && priceRuns.length === 1 && priceRuns[0].periodKey === 'once', JSON.stringify(race.map((s) => [s.practiced, s.skipped, s.refused])))
    const priceBuilt = priceRuns[0]?.orderJson as { leverage?: { type?: string; leverage?: number }; order?: unknown } | null
    check('db sweep: the receipt of a 2x rule carries the leverage update beside the order', priceBuilt?.leverage?.type === 'updateLeverage' && priceBuilt.leverage.leverage === 2 && !!priceBuilt.order)
    const priceDone = await prisma.hlAutoRule.findUniqueOrThrow({ where: { id: priceRule.rule.id } })
    check('db sweep: a fired price rule is done and never armed again', priceDone.status === 'done' && priceDone.firesDone === 1)
    check('db sweep: practice arms no Guardian stop', (await prisma.hlGuardianPolicy.count({ where: { wallet: w } })) === 0)
    check('db sweep: still zero submit calls', calls.length === 0)

    // ── A tampered row never trades ──────────────────────────────────────────
    const weekly = await store.armHlAutoRule(w, await signArm(a, { ...daily, period: 'week', times: 3 }), { internal: true })
    if (weekly.ok) {
      await prisma.hlAutoRule.update({ where: { id: weekly.rule.id }, data: { usd: 900 } })
      const tampered = await store.runHlAutoSweep({ ...deps, live: true, quiet: true })
      const row = await prisma.hlAutoRule.findUniqueOrThrow({ where: { id: weekly.rule.id } })
      check('db sweep: a row edited in the database fails its signature, is stopped, and nothing is built for the venue', tampered.practiced === 0 && tampered.refused === 1 && row.status === 'error' && row.lastCode === 'consent' && calls.length === 0)
    } else check('db arm: the weekly rule arms', false, weekly.error)

    // ── Owner controls ───────────────────────────────────────────────────────
    const paused = await store.setHlAutoRulePaused(w, armed.rule.id, true)
    const whilePaused = await store.runHlAutoSweep({ ...deps, quiet: true })
    check('db owner: a paused rule is not swept', paused.ok && whilePaused.checked === 0)
    check("db owner: another wallet cannot pause, resume or delete it", !(await store.setHlAutoRulePaused(stranger.address, armed.rule.id, false)).ok && !(await store.deleteHlAutoRule(stranger.address, armed.rule.id)).ok)
    check("db owner: another wallet's list is empty", (await store.listHlAutoRules(stranger.address)).length === 0)
    check('db owner: resume works', (await store.setHlAutoRulePaused(w, armed.rule.id, false)).ok && (await prisma.hlAutoRule.findUniqueOrThrow({ where: { id: armed.rule.id } })).status === 'armed')
    const list = await store.listHlAutoRules(w)
    check('db owner: the list carries each rule as its sentence with its last receipt', list.length === 3 && list.some((r) => r.sentence === 'Auto long $20 of HYPE on Hyperliquid every day, 2 times' && r.lastRun?.action === 'practice'))
    check('db owner: delete removes it from the list and keeps the receipts', (await store.deleteHlAutoRule(w, armed.rule.id)).ok && (await store.listHlAutoRules(w)).length === 2 && (await prisma.hlAutoRun.count({ where: { ruleId: armed.rule.id } })) >= 1)
    const afterDelete = await store.runHlAutoSweep({ ...deps, quiet: true })
    check('db owner: a deleted rule is never swept', afterDelete.checked === 0)

    // ── The limit of ten ────────────────────────────────────────────────────
    const b = mkWallet()
    await fakeDelegation(b.address.toLowerCase())
    let armedCount = 0
    for (let i = 0; i < 11; i++) {
      const r = await store.armHlAutoRule(b.address, await signArm(b, { ...daily, usd: 20 + i }), { internal: true })
      if (r.ok) armedCount++
      else check('db limit: the eleventh rule is refused by name', i === 10 && r.status === 409 && /at most 10/.test(r.error), r.error)
    }
    check('db limit: ten rules arm', armedCount === 10)
  } finally {
    const mine = { in: wallets }
    await prisma.hlAutoRun.deleteMany({ where: { wallet: mine } })
    await prisma.hlAutoRule.deleteMany({ where: { wallet: mine } })
    await prisma.alertNotification.deleteMany({ where: { owner: mine } })
    await prisma.hlGuardianPolicy.deleteMany({ where: { wallet: mine } })
    await prisma.hlGuardianDelegation.deleteMany({ where: { wallet: mine } })
    const left = (await prisma.hlAutoRule.count({ where: { wallet: mine } })) + (await prisma.hlAutoRun.count({ where: { wallet: mine } })) + (await prisma.hlGuardianDelegation.count({ where: { wallet: mine } }))
    check('db cleanup: every row these pins wrote is gone', left === 0)
    await prisma.$disconnect()
  }
}
