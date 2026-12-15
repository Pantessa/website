// Squad scan-gtm, lane limits: no refused scan is a dead end, and nobody
// burns a scan by accident.
//
//   npx tsx scripts/scan-gtm-limits-pins.ts
//
// Pure: no server, no database, no network. Each check names what a visitor
// sees. The modules are read as namespaces, so on a tree without these fixes
// every check is red by itself instead of the file failing to load.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Budget from '@/lib/called-it/budget'
import * as NP from '@/lib/called-it/next-path'
import * as UR from '@/lib/called-it/use-record'
import * as Spec from '@/lib/called-it/spec'
import { PAID_PARAM, backWithPaid, pricingHref, safeBackPath } from '@/lib/pricing-return'

type Check = (name: string, ok: boolean, extra?: string) => void

const read = (p: string): string => {
  try {
    return readFileSync(join(process.cwd(), p), 'utf8')
  } catch {
    return ''
  }
}
/** Source without comments, so a header that names a thing is not counted as using it. */
const code = (p: string): string => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const attempt = <T,>(f: () => T, fallback: T): T => {
  try {
    return f()
  } catch {
    return fallback
  }
}

type Next = { label: string; href: string }[]
type Door = { kind: string; label?: string; href?: string; back?: string | null; answers?: number; have?: number }
type Doors = { primary: Door | null; rest: Door[] }
const np = NP as unknown as {
  scanDoors?: (i: { next: Next; pay?: { answers: number; have: number } | null; viewer: 'guest' | 'x' | 'wallet'; place: 'chart' | 'record'; handle: string; symbol: string; side?: 'all' | 'bull' | 'bear' }) => Doors
  scanPlacePath?: (place: 'chart' | 'record', handle: string, symbol: string, side?: 'all' | 'bull' | 'bear') => string | null
  isPricingHref?: (h: string) => boolean
  isSignInHref?: (h: string) => boolean
  untilUtcMidnight?: (now: number) => string
  withComesBack?: (reason: string, now: number) => string
  paidFromSearch?: (s: string) => string | null
  withoutPaidParam?: (p: string, s: string, h?: string) => string
  paidLook?: (a: { status: string; canScan?: boolean; next?: Next; pay?: { answers: number; have: number } } | null) => { kind: string; answers?: number; have?: number } | null
  scanMarkValue?: (h: string, s: string, now: number, tab: string) => string
  scanMarkHeld?: (raw: string | null, h: string, s: string, now: number, tab?: string) => boolean
  scannedAgoWords?: (ms: number) => string
  recordScope?: (h: string | null | undefined) => string | null
  countWithScope?: (n: number, h: string | null | undefined) => string
  SCAN_MARK_MS?: number
}
const ur = UR as unknown as {
  plotIntentAsks?: (raw: string | null, h: string, s: string, now: number) => boolean
  plotIntentValue: (h: string, s: string, now: number, sure?: boolean) => string
}

const isPricing = (h: string) => /^\/pricing(?:[?#]|$)/.test(h)
const isSignIn = (h: string) => h.endsWith('#sign-in')

export function scanGtmLimitsPins(check: Check): void {
  // The allowance reads its numbers from the environment: pin the shipped ones.
  for (const k of [Spec.ENV.freeScans, Spec.ENV.guestScans, Spec.ENV.scanAnswers, 'XCALLS_FAKE']) delete process.env[k]

  const T0 = Date.UTC(2026, 11, 1, 21, 0, 0) // 21:00 UTC: three hours to midnight
  const base = { requester: 'w:0xabc' as Spec.Requester, scansToday: 1, spentTodayUsd: 0, capUsd: 5, postCap: 150, owner: '0xabc', answers: 0, paidSpentTodayUsd: 0, paidCapUsd: 50, paidScansToday: 0, handle: 'somebody', symbol: 'NVDA' }
  const refusal = (i: Partial<Budget.AllowanceInput> & { nowMs?: number }) => {
    const a = Budget.allowanceFor({ ...base, ...i } as Budget.AllowanceInput)
    return a.ok ? null : a
  }

  // ── The answers the API itself returns (lib/called-it/budget) ──
  const used = refusal({})
  check('limits budget: signed in, free scan used, no answers → the first door is pricing, and it carries the way back to this handle and market', !!used && used.over === 'requester' && !used.pay && isPricing(used.next[0]?.href ?? '') && used.next[0].href === pricingHref('/x/somebody/NVDA') && used.next[0].href.includes('back='), JSON.stringify(used?.next))
  check('limits budget: that refusal still offers a handle already plotted and a pasted post, and no sign-in (the visitor is signed in)', !!used && used.next.some((n) => n.href === '/x') && used.next.some((n) => n.href === '/t/NVDA?x=somebody') && !used.next.some((n) => isSignIn(n.href)))
  check('limits budget: no bare /pricing is left in the allowance (every pricing link is built with the way back)', !/['"`]\/pricing['"`]/.test(code('lib/called-it/budget.ts')) && /pricingHref\(/.test(code('lib/called-it/budget.ts')))
  const bare = attempt(() => Budget.allowanceFor({ ...base, handle: undefined, symbol: undefined } as Budget.AllowanceInput), null)
  check('limits budget: with no handle and market to return to, the pricing link is the plain page (never a broken back)', !!bare && !bare.ok && bare.next[0]?.href === '/pricing')

  const rich = refusal({ answers: 540 })
  check('limits budget: signed in, free scan used, enough answers → the offer is the price ("Nothing is spent until you say so"), and pricing is not offered', !!rich && rich.over === 'pay' && rich.pay?.answers === Spec.SCAN_ANSWER_PRICE && rich.pay.have === 540 && /Nothing is spent until you say so/.test(rich.reason) && !rich.next.some((n) => isPricing(n.href)))
  const paidGo = Budget.allowanceFor({ ...base, answers: 540, pay: true } as Budget.AllowanceInput)
  check('limits budget: answers are spent only when the request says pay', paidGo.ok && paidGo.charge === Spec.SCAN_ANSWER_PRICE && !!rich && !('charge' in rich))

  const guest = refusal({ requester: 'ip:aa' as Spec.Requester, scansToday: 0, owner: null })
  check('limits budget: signed out → the first door is the sign-in, back to this handle and market; pricing rides beside it', !!guest && guest.over === 'requester' && isSignIn(guest.next[0]?.href ?? '') && guest.next[0].href === '/x/somebody/NVDA#sign-in' && guest.next.some((n) => isPricing(n.href) && n.href === pricingHref('/x/somebody/NVDA')) && /needs a connected wallet/.test(guest.reason), JSON.stringify(guest?.next))
  // RE-PINNED 2026-12-15 (Nate: a new scan needs a connected wallet): an X sign-in alone has a guest's scans, which is none.
  const xOnly = refusal({ requester: 'x:1' as Spec.Requester, scansToday: 0, owner: null })
  const xWallet = Budget.allowanceFor({ ...base, requester: 'x:1' as Spec.Requester, scansToday: 0 } as Budget.AllowanceInput)
  const walletOnly = Budget.allowanceFor({ ...base, scansToday: 0, owner: null } as Budget.AllowanceInput)
  check('limits budget: an X sign-in with no wallet session cannot start a scan (its free one unused): it is told a wallet is needed and its first door is the sign-in; the same X account with a wallet session, and a wallet session alone, scan free',
    !!xOnly && xOnly.over === 'requester' && !xOnly.pay && /needs a connected wallet/.test(xOnly.reason) && !/verify with x/i.test(xOnly.reason) && isSignIn(xOnly.next[0]?.href ?? '') && xOnly.next[0].href === '/x/somebody/NVDA#sign-in' &&
      xWallet.ok && xWallet.charge === 0 && walletOnly.ok && walletOnly.charge === 0 && Budget.hasWallet({ requester: 'x:1', owner: '0xabc' }) && Budget.hasWallet({ requester: 'w:0xabc' }) && !Budget.hasWallet({ requester: 'x:1', owner: null }) && !Budget.hasWallet({ requester: 'ip:aa' }), JSON.stringify(xOnly))

  const house = refusal({ scansToday: 0, spentTodayUsd: 5 })
  const houseShut = refusal({ scansToday: 0, spentTodayUsd: 5, paidSpentTodayUsd: 50 })
  check("limits budget: the house's free pool is spent → it says when it comes back; pricing only while paying actually opens a scan", !!house && house.over === 'house' && /come back at 00:00 UTC/.test(house.reason) && house.next.some((n) => isPricing(n.href)) && !!houseShut && houseShut.over === 'house' && !houseShut.next.some((n) => isPricing(n.href)) && !/paid for/.test(houseShut.reason), `${JSON.stringify(house?.next)} | ${JSON.stringify(houseShut?.next)}`)
  const usedShut = refusal({ paidSpentTodayUsd: 50 })
  check('limits budget: free scan used and the paid lane is at its fuse → no pricing door (paying would not open it), still somewhere to go', !!usedShut && !usedShut.next.some((n) => isPricing(n.href)) && usedShut.next.length > 0)

  const capped = refusal({ answers: 5000, paidScansToday: Spec.PAID_SCANS_PER_DAY })
  check(`limits budget: today's ${Spec.PAID_SCANS_PER_DAY} paid scans are run → it says when they come back, and offers no pricing (paying more does not help)`, !!capped && capped.over === 'requester' && !capped.pay && /come back at 00:00 UTC/.test(capped.reason) && !capped.next.some((n) => isPricing(n.href)) && capped.next.length > 0)

  const looked = refusal({ scansToday: 0, lookupsToday: Spec.PROVEN_LOOKUPS_PER_DAY })
  const lookedGuest = refusal({ requester: 'ip:aa' as Spec.Requester, scansToday: 0, owner: null, lookupsToday: Spec.GUEST_LOOKUPS_PER_DAY })
  check('limits budget: the lookup limit → it says when lookups come back, no pricing; a guest is offered the sign-in (a signed-in visitor has more lookups)', !!looked && /come back at 00:00 UTC/.test(looked.reason) && !looked.next.some((n) => isPricing(n.href) || isSignIn(n.href)) && !!lookedGuest && isSignIn(lookedGuest.next[0]?.href ?? '') && !lookedGuest.next.some((n) => isPricing(n.href)))

  const timed = refusal({ nowMs: T0 })
  check('limits budget: with the time of the ask, "at 00:00 UTC" is also said in the visitor\'s terms; without it, nothing is guessed', !!timed && /comes back at 00:00 UTC, in about 3 hours\./.test(timed.reason) && !!used && /comes back at 00:00 UTC\. /.test(used.reason) && !/in about/.test(used.reason), timed?.reason)
  check('limits budget: scanAllowance (the look and the record route) hands the time in', /addsTodayAll: adds,\s*nowMs,/.test(code('lib/called-it/budget.ts')))
  const everyRefusal = [used, rich, guest, house, houseShut, usedShut, capped, looked, lookedGuest]
  check('limits budget: every refusal offers somewhere to go, every link is a path on this site, and none carries an em dash', everyRefusal.every((r) => !!r && r.next.length > 0 && r.next.every((n) => /^\/(?![/\\])\S*$/.test(n.href) && n.label.length > 0) && !/—/.test(r.reason)))

  // ── The doors (lib/called-it/next-path scanDoors) ──
  const doors = (i: Parameters<NonNullable<typeof np.scanDoors>>[0]): Doors => attempt(() => np.scanDoors!(i), { primary: null, rest: [] })
  const at = { handle: 'somebody', symbol: 'NVDA' }
  const dUsedChart = doors({ next: used?.next ?? [], viewer: 'wallet', place: 'chart', ...at })
  check('limits doors (chart): signed in, free scan used, no answers → ONE primary door, pricing, whose way back is this chart with the handle on it', dUsedChart.primary?.kind === 'pricing' && dUsedChart.primary.href === pricingHref('/t/NVDA?x=somebody') && decodeURIComponent(dUsedChart.primary.href ?? '').endsWith('back=/t/NVDA?x=somebody'), JSON.stringify(dUsedChart.primary))
  check('limits doors (chart): after pricing comes "a handle already plotted"; a link back to the chart the visitor is standing on is not drawn as a door', dUsedChart.rest[0]?.kind === 'link' && dUsedChart.rest[0].href === '/x' && !dUsedChart.rest.some((d) => d.href === '/t/NVDA?x=somebody') && !dUsedChart.rest.some((d) => d.kind === 'pricing'))
  const dUsedRecord = doors({ next: used?.next ?? [], viewer: 'wallet', place: 'record', ...at })
  check('limits doors (record page): the same refusal → pricing whose way back is the record page; then a plotted handle; then paste one of their posts', dUsedRecord.primary?.kind === 'pricing' && dUsedRecord.primary.href === pricingHref('/x/somebody/NVDA') && dUsedRecord.rest.map((d) => d.href).join(' ') === '/x /t/NVDA?x=somebody', JSON.stringify(dUsedRecord))
  const dPay = doors({ next: rich?.next ?? [], pay: rich?.pay, viewer: 'wallet', place: 'chart', ...at })
  check(`limits doors: the wallet has the answers → "Scan for ${Spec.SCAN_ANSWER_PRICE} answers" stays the primary and pricing is not shown`, dPay.primary?.kind === 'pay' && dPay.primary.label === `Scan for ${Spec.SCAN_ANSWER_PRICE} answers` && !dPay.rest.some((d) => d.kind === 'pricing' || d.kind === 'signin'))
  const dShort = doors({ next: used?.next ?? [], pay: { answers: 100, have: 40 }, viewer: 'wallet', place: 'chart', ...at })
  check('limits doors: a price the wallet cannot cover is never drawn as a pay button', dShort.primary?.kind === 'pricing')
  const dGuest = doors({ next: guest?.next ?? [], viewer: 'guest', place: 'chart', side: 'bear', ...at })
  check('limits doors: signed out → the wallet sign-in is the primary and returns to this handle, market and side; pricing is a quiet link; Verify with X is not a door to a scan', dGuest.primary?.kind === 'signin' && dGuest.primary.label === 'Connect a wallet to scan' && dGuest.primary.back === '/t/NVDA?x=somebody&side=bear' && dGuest.rest[0]?.kind === 'pricing' && dGuest.rest[0].href === pricingHref('/t/NVDA?x=somebody&side=bear') && dGuest.rest.some((d) => d.kind === 'link' && d.href === '/x') && !dGuest.rest.some((d) => (d.kind as string) === 'verify'), JSON.stringify(dGuest))
  const dXOnly = doors({ next: xOnly?.next ?? [], viewer: 'x', place: 'chart', ...at })
  check('limits doors: an X sign-in with no wallet is asked for one too (the same primary door as a guest)', dXOnly.primary?.kind === 'signin' && dXOnly.primary.back === '/t/NVDA?x=somebody', JSON.stringify(dXOnly))
  const dLanded = doors({ next: guest?.next ?? [], viewer: 'wallet', place: 'record', ...at })
  check('limits doors: a visitor who is already signed in is never asked to sign in (a look answered a moment before the sign-in landed)', dLanded.primary?.kind === 'pricing' && !dLanded.rest.some((d) => d.kind === 'signin'))
  const dCapped = doors({ next: capped?.next ?? [], viewer: 'wallet', place: 'chart', ...at })
  check('limits doors: where paying does not help, the primary is a handle already plotted and pricing is not offered', dCapped.primary?.kind === 'link' && dCapped.primary.href === '/x' && !dCapped.rest.some((d) => d.kind === 'pricing'))
  const dFailed = doors({ next: [], viewer: 'guest', place: 'chart', ...at })
  check('limits doors: a refusal with no doors of its own (the scan failed, no such account) gets none invented: no sign-in, no pricing', dFailed.primary === null && dFailed.rest.length === 0)
  const dJunk = doors({ next: [{ label: 'x', href: '/pricing?back=https%3A%2F%2Fevil.example' }], viewer: 'wallet', place: 'record', ...at })
  check("limits doors: whatever back a pricing link arrived with, the door's back is rebuilt from the handle and the symbol", dJunk.primary?.href === pricingHref('/x/somebody/NVDA'))
  const places = [np.scanPlacePath?.('chart', 'Somebody', 'nvda') ?? null, np.scanPlacePath?.('record', 'Somebody', 'nvda', 'bull') ?? null]
  check('limits doors: the way back is a path the pricing page accepts (contract with lane pricing), and a bad handle or market makes none', places[0] === '/t/NVDA?x=somebody' && places[1] === '/x/somebody/NVDA?side=bull' && places.every((p) => !!p && safeBackPath(p) === p) && (np.scanPlacePath?.('chart', 'a b', 'NVDA') ?? null) === null && (np.scanPlacePath?.('record', 'ok', '../x') ?? null) === null && pricingHref(null) === '/pricing')
  const doorsSrc = code('components/called/ScanDoors.tsx')
  check('limits doors (rule 6): the sign-in door is the unified modal with redirectTo back to this handle and market; never raw RainbowKit, never the address bar at render', /CreateAccountButton/.test(doorsSrc) && /redirectTo=\{d\.back/.test(doorsSrc) && /connectAndSignIn\(d\.back/.test(doorsSrc) && !/openConnectModal|useConnectModal/.test(doorsSrc) && !/window\.location|usePathname|useSearchParams/.test(doorsSrc))
  check('limits doors: the scan doors draw no Verify with X (it opens no scan); the component still checks its next (safeNextProp)', !/VerifyWithX/.test(doorsSrc) && /safeNextProp\(nextProp\)/.test(code('components/called/VerifyWithX.tsx')))

  // ── Every surface draws them ──
  const door = code('components/called/HandleDoor.tsx')
  const note = door.slice(door.indexOf('xcc-note'), door.indexOf('xcc-pop'))
  check("limits chart note: the note under the handle pill draws the doors for a refused scan and for a look that cannot scan (Nate's dead end: it offered only Dismiss)", /<ScanDoors/.test(note) && /place="chart"/.test(note) && /next=\{status\.next\}/.test(note) && /pay=\{status\.pay\}/.test(note) && /scan\(\{ pay: true \}\)/.test(note))
  {
    // The two quiet links in the chart note (the doors' "Open a handle that is already plotted" and the note's own "Paste one
    // of their posts" / "Dismiss") are one size: the note's links used to inherit the pill's larger type.
    const css = read('components/called/called-chart.css')
    const size = (sel: RegExp) => (new RegExp(`${sel.source}\\s*\\{[^}]*font-size:\\s*([^;]+);`).exec(css) ?? [])[1]?.trim() ?? null
    const doorLink = size(/\.xcc-doors__rest > \.xcc-link/)
    const noteLink = size(/\.xcc-note__acts > \.xcc-link/)
    check('limits chart note: the quiet links under the pill render at one size (the doors\' and the note\'s)', !!doorLink && doorLink === noteLink, `${doorLink} vs ${noteLink}`)
  }
  const answer = UR.asRecordResponse({ status: 'unscanned', handle: 'somebody', symbol: 'NVDA', canScan: false, reason: used?.reason, next: used?.next }) as { next?: Next } | null
  const answerPay = UR.asRecordResponse({ status: 'unscanned', handle: 'somebody', symbol: 'NVDA', canScan: true, reason: rich?.reason, next: rich?.next, pay: rich?.pay }) as { pay?: { answers: number; have: number } } | null
  const answerBare = UR.asRecordResponse({ status: 'unscanned', handle: 'somebody', symbol: 'NVDA', canScan: true, next: [{ label: 'x', href: '/pricing' }], pay: { answers: 100, have: 500 } }) as { next?: Next; pay?: unknown } | null
  check('limits look: the browser reads the doors and the price a look carries (they were dropped), and takes none without a reason', (answer?.next?.length ?? 0) === (used?.next.length ?? -1) && answerPay?.pay?.have === 540 && !!answerBare && answerBare.next === undefined && answerBare.pay === undefined)
  const st = (response: unknown) => UR.plotStatus({ plot: { handle: 'somebody' }, symbol: 'NVDA', phase: 'settled', response: response as Spec.RecordResponse, record: null, scanning: false, progress: '' }) as UR.PlotStatus & { pay?: { answers: number; have: number } | null }
  const sUsed = st(answer)
  const sPay = st(answerPay)
  check('limits look: the plot says "not scanned" with the refusal\'s words AND its doors; a look with a price keeps the price and its words', sUsed.kind === 'unscanned' && !sUsed.canScan && sUsed.next.some((n) => isPricing(n.href)) && sUsed.line === used?.reason && sPay.canScan && sPay.pay?.answers === Spec.SCAN_ANSWER_PRICE && /Nothing is spent until you say so/.test(sPay.line))
  const strip = code('components/called/CallsPanel.tsx')
  check('limits strip: the band over the chart and the Calls strip under it draw the same doors (a phone has no note: the band is its door)', (strip.match(/<ScanDoors/g) ?? []).length >= 4 && /only="primary"/.test(strip) && /noteNext/.test(strip))
  const scanNow = code('components/called/ScanNow.tsx')
  check('limits record page: the Scan button looks before it is pressed and draws the doors, not a sentence with links in it', /<ScanDoors[^>]*place="record"/.test(scanNow) && /lookOf\(/.test(scanNow) && !/phase\.next\.map/.test(scanNow))

  // ── A scan is never spent by accident ──
  const sure = ur.plotIntentValue('Somebody', 'btc', T0)
  const unsure = ur.plotIntentValue('Somebody', 'btc', T0, false)
  check("limits accident: Plot on the door's default market leaves a mark that ASKS; a market the visitor chose leaves one that scans", UR.plotIntentMatches(sure, 'somebody', 'BTC', T0 + 1000) && !UR.plotIntentMatches(unsure, 'somebody', 'BTC', T0 + 1000) && ur.plotIntentAsks?.(unsure, 'somebody', 'BTC', T0 + 1000) === true && ur.plotIntentAsks?.(sure, 'somebody', 'BTC', T0 + 1000) === false && ur.plotIntentAsks?.(unsure, 'somebody', 'ETH', T0 + 1000) === false && ur.plotIntentAsks?.(unsure, 'somebody', 'BTC', T0 + UR.PLOT_INTENT_MS + 1) === false)
  check('limits accident: the door calls a market chosen only when the page names it or the visitor typed in the market field', /sure = !!symbol \|\| marketChosen/.test(door) && /setMarketChosen\(true\)/.test(door) && /plotIntentValue\(h, on, Date\.now\(\), sure\)/.test(door))
  check('limits accident: the record page scans by itself only after a look that says the scan is free; a scan with a price is always its own press', /pressed && l\?\.canScan && !l\.pay/.test(scanNow) && /onPay=\{\(\) => void start\(true\)\}/.test(scanNow) && !/start\(true\)(?![\s\S]{0,4}\})/.test(scanNow.replace(/onPay=\{\(\) => void start\(true\)\}/g, '')))
  const store = code('lib/called-it/use-record.ts')
  check('limits accident: on a chart the typed handle still scans with one press (the visitor is on that market), but never a scan with a price', /r\?\.status === 'unscanned' && r\.canScan && !r\.pay\) void get\(\)\.scan\(\)/.test(store))
  const held = (raw: string | null, tab?: string, now = T0 + 5000) => np.scanMarkHeld?.(raw, 'somebody', 'NVDA', now, tab)
  const mark = np.scanMarkValue?.('Somebody', 'nvda', T0, 'tab-a') ?? null
  check('limits one scan: a press leaves a mark for this handle and market that another tab respects for as long as a scan can run, and no longer', held(mark, 'tab-b') === true && held(mark, 'tab-a') === false && held(mark) === true && held(mark, 'tab-b', T0 + (np.SCAN_MARK_MS ?? 0) + 1) === false && held(mark, 'tab-b', T0 - 1) === false && np.scanMarkHeld?.(mark, 'somebody', 'ETH', T0 + 5000, 'tab-b') === false && held('junk', 'tab-b') === false && held(null, 'tab-b') === false)
  check('limits one scan: every scan button takes the scan before it posts and gives it back after (the chart store and the record page share one guard)', /if \(!beginScan\(plot\.handle, symbol\)\)/.test(store) && (store.match(/endScan\(plot\.handle, symbol\)/g) ?? []).length >= 2 && /if \(!beginScan\(handle, symbol\)\)/.test(scanNow) && /endScan\(handle, symbol\)/.test(scanNow) && /if \(busy\.current\) return/.test(scanNow))

  // ── Back from pricing ──
  const back = backWithPaid('/t/NVDA?x=somebody', 'pack') ?? ''
  const [bp, bq = ''] = back.split('?')
  check('limits return: the address lane pricing sends the visitor back to is read here, and cleaned to exactly the place they left', np.paidFromSearch?.(`?${bq}`) === 'pack' && np.withoutPaidParam?.(bp, `?${bq}`) === '/t/NVDA?x=somebody' && np.withoutPaidParam?.('/x/somebody/NVDA', `?${PAID_PARAM}=plus`, '#record') === '/x/somebody/NVDA#record' && np.paidFromSearch?.('?paid=<script>') === null && np.paidFromSearch?.('?x=somebody') === null && np.withoutPaidParam?.('/t/BTC', '?x=a&pins=1,2') === '/t/BTC?x=a&pins=1,2')
  // RE-PINNED (lane abuse, requests.md, twice): `?paid=` is a key anybody can write on a link, so it proves nothing. What the
  // page says is decided by the server's look alone: the offer only when the balance covers the price, "waiting" only where
  // paying opens the scan, and nothing at all for a guest or a scan closed for a reason paying does not change.
  const pricingNext = [{ label: 'x', href: pricingHref('/x/somebody/BTC') }, { label: 'Open a handle that is already plotted', href: '/x' }]
  const lk = (a: Parameters<NonNullable<typeof np.paidLook>>[0]) => np.paidLook?.(a)?.kind
  check('limits return: the words come from the balance, never from the key (offer only when the answers cover the price; waiting only where paying opens it; quiet for a guest or a closed scan)',
    np.paidFromSearch?.('?paid=zzz') === null && np.paidFromSearch?.('?paid=PACK') === null && np.paidFromSearch?.('?paid=plus') === 'plus' &&
      lk({ status: 'unscanned', canScan: false, next: pricingNext, pay: { answers: 100, have: 1000 } }) === 'offer' &&
      lk({ status: 'unscanned', canScan: false, next: pricingNext, pay: { answers: 100, have: 50 } }) === 'waiting' &&
      lk({ status: 'unscanned', canScan: false, next: pricingNext }) === 'waiting' &&
      lk({ status: 'unscanned', canScan: true }) === 'free' &&
      lk({ status: 'unscanned', canScan: false, next: [{ label: 'Sign in to scan', href: '/x/somebody/BTC#sign-in' }, ...pricingNext] }) === 'quiet' &&
      lk({ status: 'unscanned', canScan: false, next: [{ label: 'Open a handle that is already plotted', href: '/x' }] }) === 'quiet' &&
      lk({ status: 'refused' }) === 'quiet' && lk({ status: 'ready' }) === 'record' && np.paidLook?.(null) === null,
  )
  const paid = code('components/called/PaidReturn.tsx')
  const calls = paid.match(/onScan\((?:true|false)\)/g) ?? []
  const presses = paid.match(/onClick=\{\(\) => onScan\((?:true|false)\)\}/g) ?? []
  check('limits return: arriving with ?paid= starts nothing. The scan is offered with its price, and every call of it is a press', calls.length === 2 && presses.length === 2 && !/useEffect\([^]*?onScan\((?:true|false)\)[^]*?\}, \[look\]\)/.test(paid) && /Nothing is spent until you say so\./.test(paid) && /costs \{phase\.answers\}/.test(paid))
  check('limits return: no sentence asserts a payment (the key alone says only "back from pricing"); answers that have not landed are said conditionally, checked again, and never a second dead end', !/Thank you|paid for|went through|Plus is on|not on your account yet/i.test(paid) && /Back from pricing\. Checking your answers\./.test(paid) && /If you just paid/.test(paid) && /phase\.kind === 'quiet'\) return null/.test(paid) && !('paidArrivedWords' in NP) && /PAID_RECHECKS/.test(paid) && /Check again/.test(paid) && /setTimeout\(\(\) => void look\(true\), PAID_RECHECK_MS\)/.test(paid) && /replaceState\(window\.history\.state, '', clean\)/.test(paid))
  const page = code('app/x/[handle]/[symbol]/page.tsx')
  check('limits return: the record page and the chart both mount it', (page.match(/<PaidReturn /g) ?? []).length >= 2 && /<PaidReturn/.test(strip) && /PAID_SCAN_EVENT/.test(scanNow))

  // ── A record scanned a while ago ──
  check('limits refresh: a record scanned more than a day ago has a control that says what a new scan reads and what it costs BEFORE the press', /sinceScan > RESCAN_AFTER_MS/.test(page) && /variant="refresh"/.test(page) && /Last scanned \{scannedAgoWords\(sinceScan\)\}/.test(page) && /\{SCAN_ANSWER_PRICE\} answers/.test(page) && /Nothing is spent until you say so\./.test(page) && page.indexOf('xcc-refresh__line') < page.indexOf('variant="refresh"'))
  check('limits refresh: "19 days ago" is whole days, and a refused refresh goes through the same doors', np.scannedAgoWords?.(19 * 86_400_000 + 5) === '19 days ago' && np.scannedAgoWords?.(86_400_000) === '1 day ago' && np.scannedAgoWords?.(1000) === 'today' && /variant === 'refresh' \? 'xrc-btn'/.test(scanNow))

  // ── The time, in the visitor's terms ──
  const until = (h: number, m = 0) => np.untilUtcMidnight?.(Date.UTC(2026, 11, 1, h, m, 0))
  check('limits words: how long until 00:00 UTC is said plainly and never as zero', until(21) === 'in about 3 hours' && until(23, 1) === 'in about 1 hour' && until(23, 40) === 'in about 20 minutes' && until(23, 59) === 'in about 1 minute' && np.untilUtcMidnight?.(Date.UTC(2026, 11, 1, 23, 59, 30)) === 'in under a minute' && until(0) === 'in about 24 hours')
  const twice = np.withComesBack?.(np.withComesBack?.(used?.reason ?? '', T0) ?? '', T0)
  check('limits words: a refusal that names 00:00 UTC gains the visitor\'s terms once; words that do not name it are left alone', twice === timed?.reason && np.withComesBack?.('The scan did not finish.', T0) === 'The scan did not finish.')
  const css = read('components/called/called-chart.css')
  const mine = css.slice(css.indexOf('.xcc-doors {'), css.indexOf('@media (max-width: 767px) {\n  .xcc-doors'))
  check('limits look and feel: the doors are flat (no gradient, no shadow, no glow), and a phone gets a 44px press', mine.length > 200 && !/gradient|box-shadow|text-shadow|blur\(/.test(mine) && /\.xcc-doors__go, \.xcc-doors__door, \.xcc-doors__door > \.xcc-doors__go \{ width: 100%; min-height: 44px; \}/.test(css))
  const copy = [paid, doorsSrc, scanNow, read('lib/called-it/next-path.ts').replace(/^\s*\/\/.*$/gm, '')].join('\n')
  check('limits copy: no em dash, no "Yeetful", no promise of profit in the new words', !/—/.test(copy.replace(/\/\*[\s\S]*?\*\//g, '')) && !/yeetful/i.test(copy) && !/profit|guarantee/i.test(copy))
}

/**
 * Every way back this lane builds, checked against lane pricing's safeBackPath as it stands on ITS branch (an allowlist:
 * x, t, chat, markets; no dot segment, no encoded slash), as well as against the copy on this branch. Until the lanes merge
 * the two differ; after the merge they are one file and the second half reads the same thing twice.
 */
export async function limitsBackPathPins(check: Check): Promise<void> {
  const emitted: string[] = []
  for (const sym of ['NVDA', 'btc', 'BRK.B', 'ETH-USD']) {
    for (const side of ['all', 'bull', 'bear'] as const) {
      for (const place of ['chart', 'record'] as const) {
        const p = np.scanPlacePath?.(place, 'Some_body1', sym, side)
        if (p) emitted.push(p)
      }
    }
    emitted.push(Spec.recordHref('some_body1', sym.toUpperCase()))
  }
  // The server's own pricing door (budget getAnswers) for a refused scan.
  const used = attempt(() => Budget.allowanceFor({ requester: 'w:0xabc' as Spec.Requester, scansToday: 1, spentTodayUsd: 0, capUsd: 5, postCap: 150, owner: '0xabc', answers: 0, paidSpentTodayUsd: 0, paidCapUsd: 50, paidScansToday: 0, handle: 'some_body1', symbol: 'NVDA' } as Budget.AllowanceInput), null)
  const serverBack = used && !used.ok ? (used.next ?? []).filter((n) => isPricing(n.href)).map((n) => decodeURIComponent(new URL(n.href, 'https://x.test').searchParams.get('back') ?? '')) : []
  emitted.push(...serverBack)
  let theirs: ((raw: unknown) => string | null) | null = null
  let where = 'origin/scan-gtm/pricing'
  try {
    const src = execFileSync('git', ['show', 'origin/scan-gtm/pricing:lib/pricing-return.ts'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const dir = mkdtempSync(join(tmpdir(), 'limits-pins-'))
    writeFileSync(join(dir, 'pricing-return.ts'), src)
    theirs = ((await import(join(dir, 'pricing-return.ts'))) as { safeBackPath: (raw: unknown) => string | null }).safeBackPath
  } catch {
    where = 'this branch (the pricing branch is merged or gone)'
    theirs = safeBackPath
  }
  const bad = emitted.filter((p) => theirs!(p) !== p || safeBackPath(p) !== p)
  check(`limits contract: every way back this lane emits (${emitted.length} paths: chart and record, every side, the server's pricing door) passes lane pricing's safeBackPath on ${where} unchanged`, emitted.length >= 25 && serverBack.length === 1 && bad.length === 0, JSON.stringify(bad))
}

/**
 * Lane quality's request: where this lane's files print a tally without the record's headline beside it, a partial read
 * says its scope. The rule is lane quality's spec `headlineScope`; this lane's copy is checked against ITS branch.
 */
/** The confirm line on the door's default market names the market and that it spends today's free scan, before any press. */
export function limitsAskWordsPins(check: Check): void {
  const scanNow = code('components/called/ScanNow.tsx')
  check("limits accident: on a market nobody picked, the page names the market and says the press uses today's free scan, before the press", /You did not pick a market, so this is \$\{symbol\}\. It uses today's free scan \(\$\{FREE_SCANS_PER_DAY\} new scan a day is free\)\./.test(scanNow) && /asks\s*\?/.test(scanNow))
}

/** lane qa: a record that did not load offered "Try again" in the strip but only a close X in the band over the chart (all a phone sees). */
export function limitsRetryPins(check: Check): void {
  const strip = code('components/called/CallsPanel.tsx')
  const band = strip.slice(strip.indexOf('export function CalledHead'), strip.indexOf('export default function CallsPanel'))
  check('limits band: a record that did not load offers Try again in the band over the chart as well as in the strip, and it re-reads (never a scan)', /!record && status\.kind === 'failed' \? \([\s\S]{0,200}onClick=\{\(\) => useCalled\.getState\(\)\.retry\(\)\}[\s\S]{0,120}Try again/.test(band) && !/called_head_retry[\s\S]{0,40}scan\(/.test(band))
}

export async function limitsScopePins(check: Check): Promise<void> {
  const partial = '@somebody on ETH, posts since 6 Aug 2026: 18 calls, 9 called it, 5 missed.'
  const whole = '@somebody on ETH: 18 calls, 9 called it, 5 missed.'
  const samples = [partial, whole, '@somebody on BTC, some posts not read: 3 calls.', '@a on X: 1 call.', 'no colon here', '']
  check('limits scope: a partial read says its scope beside a bare count; a whole read prints the count as before',
    np.recordScope?.(partial) === 'posts since 6 Aug 2026' && np.recordScope?.(whole) === null && np.recordScope?.(undefined) === null &&
      np.countWithScope?.(18, partial) === '18 calls (posts since 6 Aug 2026)' && np.countWithScope?.(1, whole) === '1 call' && np.countWithScope?.(18, whole) === '18 calls')
  const theirs = (Spec as unknown as { headlineScope?: (h: string) => string | null }).headlineScope ?? null
  check("limits scope: this lane's reading of the scope IS lane quality's headlineScope (one rule, one place), and agrees on every sample", !!theirs && typeof np.recordScope === 'function' && samples.every((h) => theirs!(h) === np.recordScope!(h)) && /return typeof headline === 'string' \? headlineScope\(headline\) : null/.test(read('lib/called-it/next-path.ts')))
  const splash = code('app/x/_lib/splash.tsx')
  const page = code('app/x/[handle]/[symbol]/page.tsx')
  const door = code('components/called/HandleDoor.tsx')
  const ur = code('lib/called-it/use-record.ts')
  check('limits scope: the /x tiles and the featured record print the count with its scope; the share lede and its link say "the record", not "the full record", for a partial read; the chart pill carries the scope',
    (splash.match(/countWithScope\(summary\.tally\.total, summary\.headline\)/g) ?? []).length === 2 && !/\{summary\.tally\.total\} \{summary\.tally\.total === 1/.test(splash) &&
      /recordScope\(record\.words\.headline\) \? `the record \(/.test(page) && /recordScope\(record\.words\.headline\) \? 'Share the record instead'/.test(page) &&
      /scope: recordScope\(rec\.words\.headline\)/.test(ur) && /status\.scope \? <span className="xch-sr">/.test(door))
}

if (process.argv[1]?.endsWith('scan-gtm-limits-pins.ts')) void (async () => {
  let failed = 0
  let n = 0
  const check: Check = (name, ok, extra) => {
    n++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
    if (!ok) failed++
  }
  try {
    scanGtmLimitsPins(check)
    await limitsBackPathPins(check)
    await limitsScopePins(check)
    limitsAskWordsPins(check)
    limitsRetryPins(check)
  } catch (err) {
    failed++
    console.log(`❌ the pins threw: ${(err as Error).message}`)
  }
  console.log(failed ? `\n${failed} of ${n} scan-gtm limits pins failed` : `\nall ${n} scan-gtm limits pins green`)
  process.exit(failed ? 1 : 0)
})()
