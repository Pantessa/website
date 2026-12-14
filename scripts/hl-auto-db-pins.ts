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
  const grantIds: string[] = []
  const { verifyHlAutoConsent } = await import('../lib/hl-auto')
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
  const funded = async (): Promise<HlAutoAccount> => ({ collateralUsd: 500, accountLeverage: { type: 'cross', value: 3 }, approvedBuilderFeeTenthBps: null, positionSzi: 0 })
  const broke = async (): Promise<HlAutoAccount> => ({ collateralUsd: 0, accountLeverage: { type: 'cross', value: 3 }, approvedBuilderFeeTenthBps: null, positionSzi: 0 })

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

    // ══ Round 2: the security review's findings, on the database ════════════
    const DAY = 86_400_000
    const two: HlAutoTerms = { ...daily, times: 2 }
    const newWallet = async () => {
      const acct = mkWallet()
      await fakeDelegation(acct.address.toLowerCase())
      return { acct, w: acct.address.toLowerCase() }
    }
    const depsFor = (wallet: string) => ({ onlyWallets: [wallet], readAccount: funded, submit, readMarkets: async () => markets, quiet: true })
    const ruleOf = (id: string) => prisma.hlAutoRule.findUniqueOrThrow({ where: { id } })

    // ── H1: two passes holding different period keys and the same count ─────
    {
      const { acct, w: hw } = await newWallet()
      const r = await store.armHlAutoRule(hw, await signArm(acct, two), { internal: true, markets })
      check('db H1: a "2 times" daily rule arms', r.ok, r.ok ? '' : r.error)
      if (r.ok) {
        let openA: () => void = () => {}
        let openB: () => void = () => {}
        const gateA = new Promise<void>((res) => (openA = res))
        const gateB = new Promise<void>((res) => (openB = res))
        const real = Date.now()
        // Both passes read the rule (count 0) before either goes on: the gate
        // sits on the market read, which comes after the rule read.
        // Pass A's clock is yesterday and pass B's is today (not today and
        // tomorrow: the throwaway agent approval in these pins lasts one day).
        const passA = store.runHlAutoSweep({ ...depsFor(hw), now: () => real - DAY, readMarkets: async () => (await gateA, markets) })
        const passB = store.runHlAutoSweep({ ...depsFor(hw), now: () => real, readMarkets: async () => (await gateB, markets) })
        await new Promise((res) => setTimeout(res, 1500))
        openA()
        const a1 = await passA
        openB()
        const b1 = await passB
        const after = await ruleOf(r.rule.id)
        const fires = await prisma.hlAutoRun.count({ where: { ruleId: r.rule.id, action: 'practice' } })
        check('db H1: the pass holding the first day\'s key fires', a1.practiced === 1, JSON.stringify(a1))
        check('db H1: the pass that read the count BEFORE that fire, holding the next day\'s key, loses the flip and fires nothing', b1.practiced === 0 && b1.skipped === 1 && b1.due === 1, JSON.stringify(b1))
        check('db H1: one fire on the ledger, the counter says one, no claim left behind', fires === 1 && after.firesDone === 1 && after.status === 'armed' && (await prisma.hlAutoRun.count({ where: { ruleId: r.rule.id, action: 'claimed' } })) === 0)
        const keys = (await prisma.hlAutoRun.findMany({ where: { ruleId: r.rule.id, periodKey: { not: null } }, select: { periodKey: true } })).map((x) => x.periodKey)
        check('db H1: the one fire sits under the first day\'s key; the second day is still open', keys.length === 1 && keys[0] === utcDayKey(real - DAY))
        const next = await store.runHlAutoSweep({ ...depsFor(hw), now: () => real })
        const done = await ruleOf(r.rule.id)
        check('db H1: a fresh pass the next day fires the second and last trade; the rule is done at exactly 2', next.practiced === 1 && done.firesDone === 2 && done.status === 'done')
        await prisma.hlAutoRule.update({ where: { id: r.rule.id }, data: { status: 'armed' } })
        const third = await store.runHlAutoSweep({ ...depsFor(hw), now: () => real + DAY - 60_000 })
        check('db H1: there is no third trade, even with the rule set back to armed by hand', third.practiced === 0 && third.due === 0 && (await prisma.hlAutoRun.count({ where: { ruleId: r.rule.id, action: 'practice' } })) === 2)
      }
    }

    // ── H2: a freeze outlives the grant it was pressed on ───────────────────
    {
      const { acct, w: fw } = await newWallet()
      const r = await store.armHlAutoRule(fw, await signArm(acct, two), { internal: true, markets })
      check('db H2: a wallet with no grant is not frozen and arms', r.ok && !(await store.hlAutoWalletFrozen(fw)))
      const grant = await prisma.spendGrant.create({ data: { ownerAddress: fw, label: 'pins: frozen then expired', allow: [], perCallUsd: 1, perDayUsd: 1, expiresAt: new Date(Date.now() - DAY), paused: true } })
      grantIds.push(grant.id)
      check('db H2: a frozen grant that has EXPIRED still freezes the wallet', await store.hlAutoWalletFrozen(fw))
      const { getActiveGrant } = await import('../lib/grant-store')
      check('db H2: (the old read sees no grant at all here, which used to mean "clear")', (await getActiveGrant(fw)) === null)
      const frozenPass = await store.runHlAutoSweep(depsFor(fw))
      check('db H2: the sweep holds the rule back as kill-switch and fires nothing', r.ok && frozenPass.practiced === 0 && frozenPass.refused === 1 && (await ruleOf(r.rule.id)).lastCode === 'kill-switch' && (await ruleOf(r.rule.id)).status === 'armed', JSON.stringify(frozenPass))
      const fresh = await prisma.spendGrant.create({ data: { ownerAddress: fw, label: 'pins: a new unfrozen grant', allow: [], perCallUsd: 1, perDayUsd: 1, expiresAt: new Date(Date.now() + DAY), paused: false } })
      grantIds.push(fresh.id)
      check('db H2: a newer unfrozen grant does not lift the freeze', (await store.hlAutoWalletFrozen(fw)) && (await store.runHlAutoSweep(depsFor(fw))).practiced === 0)
      const armFrozen = await store.armHlAutoRule(fw, await signArm(acct, { ...two, usd: 21 }), { internal: true, markets })
      check('db H2: arming a new rule while frozen is refused by name', !armFrozen.ok && armFrozen.code === 'frozen' && armFrozen.status === 409)
      // The panel's "Lift the kill switch": every frozen row of the wallet, the expired one included.
      const lifted = await store.liftHlAutoFreeze(fw)
      check('db H2: lifting the kill switch thaws the expired frozen grant and nobody else\'s', lifted === 1 && !(await store.hlAutoWalletFrozen(fw)) && (await prisma.spendGrant.findUnique({ where: { id: grant.id } }))?.paused === false, String(lifted))
      const thawed = await store.runHlAutoSweep(depsFor(fw))
      check('db H2: once that grant is thawed the rule fires', thawed.practiced === 1, JSON.stringify(thawed))

      // Pause all: the wallet-level stop that needs no grant.
      const second = await store.armHlAutoRule(fw, await signArm(acct, { ...two, usd: 22 }), { internal: true, markets })
      const pausedN = await store.pauseAllHlAutoRules(fw)
      const mine = await prisma.hlAutoRule.findMany({ where: { wallet: fw } })
      check('db pause all: every watching rule of the wallet is paused in one call', second.ok && pausedN === 2 && mine.every((m) => m.status === 'paused'), `${pausedN} ${mine.map((m) => m.status)}`)
      check('db pause all: nothing of that wallet is swept afterwards', (await store.runHlAutoSweep(depsFor(fw))).checked === 0)
      check('db pause all: another wallet\'s rules are untouched', (await prisma.hlAutoRule.count({ where: { wallet: b.address.toLowerCase(), status: 'armed' } })) === 10)

      // M7: turning trading off pauses the rules; turning it on again does not wake them.
      if (r.ok) await store.setHlAutoRulePaused(fw, r.rule.id, false)
      const guardian = await import('../lib/hl-guardian-store')
      await guardian.revokeDelegation(fw)
      const afterRevoke = r.ok ? await ruleOf(r.rule.id) : null
      check('db M7: revoking the agent pauses the wallet\'s watching auto trades and says why', afterRevoke?.status === 'paused' && afterRevoke.lastCode === 'agent-off' && /resume it by hand/.test(afterRevoke.lastNote ?? ''))
      await fakeDelegation(fw)
      const reEnabled = await store.runHlAutoSweep({ ...depsFor(fw), now: () => Date.now() + DAY })
      check('db M7: with trading enabled again the rule stays paused and nothing fires', reEnabled.checked === 0 && reEnabled.practiced === 0 && (r.ok ? (await ruleOf(r.rule.id)).status : '') === 'paused')
      if (r.ok) await store.setHlAutoRulePaused(fw, r.rule.id, false)
      const active = await prisma.hlGuardianDelegation.findFirstOrThrow({ where: { wallet: fw, status: 'active' } })
      await guardian.retireDelegation(active.id)
      check('db M7: retiring the agent (the venue no longer knows it) pauses them too', (r.ok ? (await ruleOf(r.rule.id)).status : '') === 'paused')
    }

    // ── L4: a deleted rule can never verify again ───────────────────────────
    {
      const { acct, w: dw } = await newWallet()
      const r = await store.armHlAutoRule(dw, await signArm(acct, two), { internal: true, markets })
      if (r.ok) {
        await store.deleteHlAutoRule(dw, r.rule.id)
        const gone = await ruleOf(r.rule.id)
        check('db L4: delete overwrites the signature', gone.status === 'deleted' && gone.signature === store.DELETED_SIGNATURE && !(await verifyHlAutoConsent(store.hlAutoRecordOf(gone))).ok)
        await prisma.hlAutoRule.update({ where: { id: r.rule.id }, data: { status: 'armed' } })
        const revived = await store.runHlAutoSweep(depsFor(dw))
        const row = await ruleOf(r.rule.id)
        check('db L4: a deleted row set back to armed by a database write fails consent, is stopped, and fires nothing', revived.practiced === 0 && revived.refused === 1 && row.status === 'error' && row.lastCode === 'consent')
        const reuse = await store.armHlAutoRule(dw, await signArm(acct, two, { nonce: gone.nonce }), { internal: true, markets })
        check('db L4: its nonce stays used', !reuse.ok && reuse.status === 409)
      } else check('db L4: the rule arms', false, r.error)
    }

    // ── L7: a practice pass cut short, and the time budget ──────────────────
    {
      const { acct, w: kw } = await newWallet()
      const r = await store.armHlAutoRule(kw, await signArm(acct, two), { internal: true, markets })
      if (r.ok) {
        // What a killed pass leaves: the rule in `firing`, a bare claim row.
        await prisma.hlAutoRule.update({ where: { id: r.rule.id }, data: { status: 'firing', firingSince: new Date(Date.now() - 6 * 60_000) } })
        await prisma.hlAutoRun.create({ data: { ruleId: r.rule.id, wallet: kw, action: 'claimed', mode: 'practice', periodKey: utcDayKey(Date.now()), reason: 'pin: a pass that was killed', valueUsd: 20 } })
        const recovered = await store.runHlAutoSweep(depsFor(kw))
        const row = await ruleOf(r.rule.id)
        check('db L7: a PRACTICE rule left mid-fire by a killed pass goes back to watching and fires in the same pass, not stopped for good', recovered.practiced === 1 && recovered.errors === 0 && row.status === 'armed' && row.firesDone === 1, JSON.stringify(recovered))
        const slow = await store.runHlAutoSweep({ ...depsFor(kw), now: () => Date.now() + DAY, clock: (() => { let t = 0; return () => (t += 21_000) })() })
        check('db L7: a pass past its 20 second budget starts no new fire', slow.practiced === 0 && slow.due === 0 && slow.skipped >= 1 && slow.notes.some((n) => /time budget/.test(n)) && (await ruleOf(r.rule.id)).firesDone === 1, JSON.stringify(slow))
      } else check('db L7: the rule arms', false, r.error)
    }

    // ── L1: ten at most, even when the arms arrive together ─────────────────
    {
      const { acct, w: lw } = await newWallet()
      const signedAll = await Promise.all(Array.from({ length: 14 }, (_, i) => signArm(acct, { ...daily, usd: 30 + i })))
      const results = await Promise.all(signedAll.map((sig) => store.armHlAutoRule(lw, sig, { internal: true, markets })))
      const held = await prisma.hlAutoRule.count({ where: { wallet: lw, status: { in: ['armed', 'paused', 'firing'] } } })
      check('db L1: fourteen arms sent at once leave exactly ten rules', held === 10 && results.filter((x) => x.ok).length === 10, `${held} held, ${results.filter((x) => x.ok).length} ok`)
    }

    // ── M2: a rule with a stop never touches the owner's own Guardian policy ─
    {
      const { acct, w: gw } = await newWallet()
      const withStop: HlAutoTerms = { ...two, coin: 'ETH', usd: 50, stopPct: 10 }
      const r = await store.armHlAutoRule(gw, await signArm(acct, withStop), { internal: true, markets })
      const del = await prisma.hlGuardianDelegation.findFirstOrThrow({ where: { wallet: gw } })
      const policy = await prisma.hlGuardianPolicy.create({ data: { delegationId: del.id, wallet: gw, coin: 'ETH', side: 'long', kind: 'stop_loss', triggerMode: 'price_move_pct', triggerValue: 7, status: 'paused', isInternal: true } })
      const held = await store.runHlAutoSweep(depsFor(gw))
      const samePolicy = await prisma.hlGuardianPolicy.findUniqueOrThrow({ where: { id: policy.id } })
      check('db M2: a rule with a stop is held back while the owner has a (paused) Guardian stop on that coin, and that stop is untouched', r.ok && held.practiced === 0 && held.refused === 1 && (await ruleOf(r.rule.id)).lastCode === 'stop-clear' && samePolicy.status === 'paused' && samePolicy.triggerValue === 7, JSON.stringify(held))
      const holding = await store.runHlAutoSweep({ ...depsFor(gw), readAccount: async () => ({ ...(await funded()), positionSzi: 10 }) })
      await prisma.hlGuardianPolicy.delete({ where: { id: policy.id } })
      const stillHolding = await store.runHlAutoSweep({ ...depsFor(gw), readAccount: async () => ({ ...(await funded()), positionSzi: 10 }) })
      check('db M2: and while the account already holds a position on that coin', holding.practiced === 0 && stillHolding.practiced === 0 && stillHolding.refused === 1)
      const short = await store.runHlAutoSweep({ ...depsFor(gw), readAccount: async () => ({ ...(await funded()), positionSzi: -1 }) })
      check('db M2: a long is held back, not fatal, while the account is short that coin', short.practiced === 0 && r.ok && (await ruleOf(r.rule.id)).lastCode === 'no-opposite' && (await ruleOf(r.rule.id)).status === 'armed')
      const clear = await store.runHlAutoSweep(depsFor(gw))
      check('db M2: flat and with no policy, it fires', clear.practiced === 1, JSON.stringify(clear))
    }

    // ── M6 and L6: the LIVE branch, with every door to the venue replaced ───
    // The server stays in practice mode (HL_AUTO_LIVE is never set). These
    // rows are written straight to the TEST database, signed as live by a
    // throwaway key, and swept with an injected submit function and an
    // injected stop: nothing here can reach Hyperliquid.
    {
      const liveRow = async (acct: ReturnType<typeof privateKeyToAccount>, terms: HlAutoTerms) => {
        const sig = await signArm(acct, terms, { mode: 'live' })
        return prisma.hlAutoRule.create({
          data: { wallet: acct.address.toLowerCase(), network: store.hlAutoNetwork(), mode: 'live', originEnv: store.hlAutoEnv(), kind: terms.kind, coin: terms.coin, side: terms.side, usd: terms.usd, leverage: terms.leverage, direction: terms.direction, triggerPx: terms.triggerPx, period: terms.period, times: terms.times, stopPct: terms.stopPct, issuedAt: new Date(sig.issuedAt), expiresAt: new Date(sig.expiresAt), nonce: sig.nonce, signature: sig.signature, isInternal: true },
        })
      }
      const { acct, w: mw } = await newWallet()
      const stopRule = await liveRow(acct, { ...two, coin: 'ETH', usd: 50, times: 3, stopPct: 10 })
      const before = calls.length
      const stopCalls: string[] = []
      const m6 = await store.runHlAutoSweep({ ...depsFor(mw), live: true, quiet: false, armStop: async (_w, coin) => (stopCalls.push(coin), { ok: false as const, error: 'pin: the stop would not arm' }) })
      const m6Row = await ruleOf(stopRule.id)
      const m6Runs = await prisma.hlAutoRun.findMany({ where: { ruleId: stopRule.id } })
      const m6Bell = await prisma.alertNotification.findMany({ where: { owner: mw } })
      check('db M6: the (injected) fill is recorded and the stop is tried once', m6.filled === 1 && calls.length === before + 1 && stopCalls.length === 1 && m6Runs.some((x) => x.action === 'filled') && m6Runs.some((x) => x.action === 'stop_failed'), JSON.stringify(m6))
      check('db M6: when the stop does not arm the rule is PAUSED, with fires left', m6Row.status === 'paused' && m6Row.firesDone === 1 && m6Row.lastCode === 'stop-failed' && /opened WITHOUT its 10% stop/.test(m6Row.lastNote ?? ''))
      check('db M6: the notification says the position opened WITHOUT its stop', m6Bell.length === 1 && /^Auto trade opened WITHOUT its stop/.test(m6Bell[0].title) && /This position has NO stop/.test(m6Bell[0].body ?? ''), m6Bell[0]?.title)
      const m6Next = await store.runHlAutoSweep({ ...depsFor(mw), live: true, now: () => Date.now() + DAY })
      check('db M6: the next day nothing more opens', m6Next.filled === 0 && calls.length === before + 1)

      const { acct: rAcct, w: rw } = await newWallet()
      const rejRule = await liveRow(rAcct, two)
      let rejections = 0
      const reject = async () => (rejections++, { status: 'unfilled' as const, error: 'pin: the venue said no', raw: null })
      const passes = []
      for (let i = 0; i < 4; i++) passes.push(await store.runHlAutoSweep({ ...depsFor(rw), live: true, submit: reject }))
      const rejRow = await ruleOf(rejRule.id)
      check('db L6: the same venue rejection three times in a row stops the rule; a fourth pass asks nothing', rejections === 3 && rejRow.status === 'error' && rejRow.lastCode === 'rejected' && passes[3].checked === 0, `${rejections} ${rejRow.status} ${rejRow.lastCode}`)
      check('db L6: the count comes from the receipts: three unfilled, one stopped', (await prisma.hlAutoRun.count({ where: { ruleId: rejRule.id, action: 'unfilled' } })) === 3 && (await prisma.hlAutoRun.count({ where: { ruleId: rejRule.id, action: 'stopped' } })) === 1)
      check('db: every submit in these pins was the injected one; the server switch was never on', store.hlAutoLive() === false && process.env.HL_AUTO_LIVE === undefined)
    }
  } finally {
    const mine = { in: wallets }
    await prisma.hlAutoRun.deleteMany({ where: { wallet: mine } })
    await prisma.hlAutoRule.deleteMany({ where: { wallet: mine } })
    await prisma.alertNotification.deleteMany({ where: { owner: mine } })
    await prisma.hlGuardianPolicy.deleteMany({ where: { wallet: mine } })
    await prisma.hlGuardianDelegation.deleteMany({ where: { wallet: mine } })
    await prisma.spendGrant.deleteMany({ where: { id: { in: grantIds } } })
    await prisma.$executeRaw`DELETE FROM unsigned_turn_windows WHERE key = ANY(${wallets.map((x) => `ha:w:${x}`)}::text[])`
    const left = (await prisma.hlAutoRule.count({ where: { wallet: mine } })) + (await prisma.hlAutoRun.count({ where: { wallet: mine } })) + (await prisma.hlGuardianDelegation.count({ where: { wallet: mine } })) + (await prisma.spendGrant.count({ where: { ownerAddress: mine } })) + (await prisma.hlGuardianPolicy.count({ where: { wallet: mine } })) + (await prisma.alertNotification.count({ where: { owner: mine } }))
    check('db cleanup: every row these pins wrote is gone', left === 0)
    await prisma.$disconnect()
  }
}
