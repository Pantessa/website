/**
 * The intent net — the last gate before the planner.
 *
 * Every native layer reads a grammar. When a money ask is worded a way no
 * grammar knows, it used to fall to the planner, whose house model has no
 * builders: it disclaims ("I can't execute trades"), then sends the user to
 * the venue's own site (live 2026-09-21: a $4,300 wallet asked "buy $20 worth
 * of HYPE and long for 2x" and was told to go use Hyperliquid's UI; memory
 * `planner-competitor-referrals` has the rest of the class).
 *
 * This module turns that fall into chips. It reads the ask LOOSELY — verb
 * family, amount, token, leverage, venue, chains — and composes the canonical
 * sentence each connected dapp's grammar reads. It never builds anything and
 * never guesses silently:
 *
 *   • a candidate is kept only if the REAL ladder parses it to an action
 *     (`verify`, injected — the route passes scripts/ask-ladder), so a chip
 *     can't be a second dead end;
 *   • ONE reading re-enters the ladder by itself, in the same turn (the
 *     route's net site, 2026-10-20 — a lone chip used to be dropped by the
 *     client as "not a question", so "tap it" pointed at nothing); two or
 *     more are chips, and the user taps the reading they meant. Either way
 *     the sentence re-enters as an ordinary ask, where the layer's own
 *     funding plan (bridge legs, gas legs, card door) takes over. The net
 *     finds the door; funding is the layer's job.
 *
 * PURE: no I/O, no env. The harness pins it without a server.
 */
import { normalizeWorth } from '@/lib/chain-lexicon'
import { chartSymbolByName } from '@/lib/charts'
import { englishAsk } from '@/lib/ask-lingua'
import { CARD_CLAUSE } from '@/lib/swap-intent'
import { hlStopOrderAsk, hlTargetOrderAsk } from '@/lib/hl-asks'
import { hlAutoAsk, parseHlAutoAsk } from '@/lib/hl-auto'

export interface RescueChip {
  label: string
  resume: string
  /** Which dapp's grammar the sentence belongs to — the route turns these
   *  into the working-set slugs the chip needs (lib/ask-apps). */
  venue: 'hyperliquid' | 'lido' | 'aave' | 'morpho' | 'swap' | 'bridge'
  /** What the ask named that this reading cannot carry ("a stop at 1300").
   *  A chip with this set is OFFERED with those words, never built unasked. */
  drops?: string
  /** The sentence that adds the dropped part once the position exists. */
  then?: string
  /** The chip's sentence was checked against its own grammar here (an auto
   *  trade rule), so the ladder's `verify` is not asked. */
  selfVerified?: boolean
}

export interface RescueResult {
  chips: RescueChip[]
  /** What the net understood, for the reply line and the trace. */
  read: string
  /** Set when the one reading leaves out a part of the ask (a price-level
   *  stop or target). The route says so and offers the chip; it never
   *  re-enters the ladder with a reading that silently drops it. */
  dropped?: { what: string; then: string }
}

interface Slots {
  usd?: number
  units?: number
  token?: string
  leverage?: number
  /** "with a 5% stop" / "10% take profit" — a second action riding a perp
   *  open. A reading that drops it is never offered. */
  protect?: { pct: number; kind: 'stop' | 'take profit' }
  /** "with a stop loss at 1300" / "target 1600": a stop or target named by
   *  PRICE. No canonical open carries it; the reading says so. */
  levels?: { px: number; kind: 'stop' | 'target' }[]
  /** "close my eth long", "exit", "reduce": about a position that exists.
   *  Never read as a new position. */
  closing?: boolean
  /** Every number in the sentence. A perp reading that leaves one of them
   *  out ("when it hits 1300", "below 1300", "for 2 days") is not offered. */
  numbers?: number[]
  /** "$10k", "2m": a suffix the grammar does not read. Never guessed. */
  suffixed?: boolean
  /** "when it drops to 1300" / "if it breaks above 1500" / "once it hits
   *  1400": the open waits for a price. That is an auto trade rule, which the
   *  wallet reviews and signs once; it is never a market order now. */
  waitsFor?: { direction: 'falls' | 'rises' | null }
  /** A percent anywhere ("drops 5%"): a move, not a price. No rule is guessed from it. */
  percent?: boolean
  /** A later time said in words ("tomorrow at noon", "next week"): the order is not for now. */
  later?: boolean
  /** "at 1400" / "@ 1400" / "limit 1400": the price of a resting order. */
  limitPx?: number
  /** "post only", "reduce only", "trailing", "twap"... an order type no
   *  canonical sentence carries. A perp reading is not offered at all. */
  orderType?: string
  side?: 'long' | 'short'
  fromChain?: string
  toChain?: string
  onChain?: string
  /** A question mark or a question word anywhere — a read, never a verbless ask. */
  question?: boolean
  /** "0.01 eth to usdc" — the token after `to`/`for` when it is not a chain. */
  toToken?: string
  /** The ask names a card or bank as the money ("card buy $30 of apple",
   *  "use my debit card to get $20 of ETH"). A spot buy reading keeps it. */
  card?: boolean
  venues: Set<string>
  verbs: Set<string>
}

// A question is a READ — the planner (with its data tools) owns those. A
// polite imperative ("can you buy…", "could you stake…") is still an ask.
const QUESTION_RE = /^(?:what|whats|what's|how|why|when|which|who|where|should|is|are|does|do|did|will|would it|explain|tell me|show|list|compare)\b/i
const NEGATED_RE = /\b(?:don['’]?t|do\s+not|never|shouldn['’]?t|should\s+not|won['’]?t|will\s+not|not)\s+(?:\w+\s+){0,3}?(?:long|short|buy|sell|open|place|swap|stake|bridge|borrow|lend|supply|deposit|withdraw)\b/i
const POLITE_RE = /^(?:can|could|would|will)\s+you\b|^(?:please|pls|hey|hi|yo|ok|okay)\b[\s,]*/i

const CHAIN_WORDS: Record<string, string> = {
  base: 'base', ethereum: 'ethereum', mainnet: 'ethereum', eth: 'ethereum', arbitrum: 'arbitrum', arb: 'arbitrum',
  optimism: 'optimism', op: 'optimism', robinhood: 'robinhood chain', arc: 'arc',
}
const VERB_FAMILIES: [string, RegExp][] = [
  ['perp', /\b(?:long|short|perps?|perpetuals?|leverag(?:e|ed)|margin|futures)\b/],
  // A stop / take-profit on something the wallet HOLDS. Kept ahead of `earn`
  // so "set a 5% stop on my UNI" can never read as a deposit.
  ['protect', /\bprotect\b|\bstop[\s-]?loss\b|\btake[\s-]?profit\b|\d+(?:\.\d+)?\s*%\s*(?:stop|drop)\b/],
  // "I need gas on base", "get me some ETH on arbitrum for gas" — a chain
  // that holds tokens it can't sign with. No amount is ever in the sentence.
  ['gas', /\bgas\b(?!\s*(?:fee|price|war)s?\b)|\bcan'?t\s+(?:sign|send|transact)\b/],
  ['stake', /\b(?:stak(?:e|ing)|steth|wsteth)\b/],
  ['borrow', /\bborrow\b/],
  ['repay', /\b(?:repay|pay\s+(?:back|off))\b/],
  ['withdraw', /\b(?:withdraw|pull\s+out|take\s+out|unlend)\b/],
  ['earn', /\b(?:earn|yield|apy|apr|interest|lend|lending|supply|deposit|save|savings)\b|\bput\b.*\bto\s+work\b/],
  ['bridge', /\b(?:bridge|move|send|transfer|get)\b.*\b(?:to|onto|over\s+to)\b/],
  ['sell', /\b(?:sell|dump|offload|cash\s+out|exit)\b/],
  ['buy', /\b(?:buy|purchase|get|gimme|grab|acquire|ape|yeet|pick\s+up|invest|want|need)\b/],
  ['swap', /\b(?:swap|convert|trade|exchange|turn)\b/],
]
const STOP = new Set([
  'i', 'id', 'im', 'me', 'my', 'we', 'you', 'the', 'a', 'an', 'and', 'or', 'but', 'so', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'into', 'onto', 'from', 'by', 'as', 'it',
  'is', 'be', 'this', 'that', 'some', 'all', 'more', 'please', 'pls', 'now', 'then', 'want', 'wanna', 'would', 'like', 'need', 'lets', 'can', 'could', 'will', 'get', 'go',
  'buy', 'purchase', 'sell', 'swap', 'convert', 'trade', 'exchange', 'long', 'short', 'open', 'close', 'position', 'perp', 'perps', 'perpetual', 'perpetuals', 'leverage',
  'leveraged', 'margin', 'stake', 'staking', 'earn', 'yield', 'apy', 'apr', 'interest', 'lend', 'lending', 'supply', 'deposit', 'borrow', 'repay', 'withdraw', 'bridge',
  'move', 'send', 'transfer', 'put', 'work', 'worth', 'dollars', 'dollar', 'usd', 'bucks', 'stock', 'stocks', 'share', 'shares', 'token', 'tokens', 'coin', 'coins',
  'crypto', 'money', 'funds', 'wallet', 'best', 'rate', 'idle', 'using', 'use', 'via', 'through', 'times', 'x', 'up', 'out', 'over', 'back', 'off', 'pay', 'grab', 'acquire',
  'invest', 'pick', 'turn', 'save', 'savings', 'yeet', 'fix', 'issue', 'hyperliquid', 'hl', 'aave', 'morpho', 'lido', 'uniswap', 'cow', 'cowswap', 'near', 'intents', 'chain', 'robinhood', 'base',
  // Protection / gas vocabulary — never a ticker, and left in the pile it
  // blocked the "one word nothing else explains" token fallback (a 2026-09-21
  // sweep fall: "2x long hype $12, 5% stop" had `hype` AND `stop` unexplained).
  'protect', 'stop', 'loss', 'profit', 'take', 'tp', 'sl', 'set', 'guard', 'guardian', 'watch', 'alert', 'trigger', 'drop', 'drops', 'gas', 'fee', 'fees', 'sign', 'cover',
  'ethereum', 'mainnet', 'arbitrum', 'arb', 'optimism', 'arc', 'futures', 'dump', 'offload', 'cash', 'exit', 'ape', 'some', 'little', 'bit', 'there', 'here', 'just',
  // Wave 2 (pre-gtm 2026-10-06): "sell everything" composed "Sell all my EVERYTHING"; "buy the dip" would have
  // bought a token called DIP. Quantity words, slang objects and foreign prepositions are never tickers.
  'everything', 'anything', 'nothing', 'dip', 'dips', 'top', 'bottom', 'bag', 'bags', 'moon', 'rip', 'pls', 'plz', 'thanks', 'thx', 'asap', 'today', 'tomorrow',
  // How a buy is paid for is never the thing bought ("card buy $30 aapl").
  'card', 'credit', 'debit', 'bank',
  'de', 'di', 'von', 'para', 'por', 'pour', 'fur', 'für', 'el', 'la', 'le', 'les', 'der', 'die', 'das', 'un', 'una', 'une', 'eine', 'ein', 'y', 'et', 'und',
])

function readSlots(raw: string): Slots {
  // An arrow is how people write "to" when they mean a route
  // ("transfer 5 usdc base -> arbitrum", live paraphrase sweep 2026-09-21).
  // Normalised before anything reads a chain slot, so the bridge family and
  // the `to`/`from` matchers below see an ordinary sentence.
  const m = normalizeWorth(raw).toLowerCase().replace(/\s*(?:->|-->|=>|→|»)\s*/g, ' to ').replace(/\s+/g, ' ').trim()
  const s: Slots = { venues: new Set(), verbs: new Set(), question: /\?|\b(?:which|what|how|why|quote|price|best)\b/.test(m) }
  for (const [name, re] of VERB_FAMILIES) if (re.test(m)) s.verbs.add(name)
  for (const v of ['hyperliquid', 'aave', 'morpho', 'lido', 'uniswap', 'robinhood']) if (new RegExp(String.raw`\b${v}\b`).test(m)) s.venues.add(v)
  if (/\bhl\b/.test(m)) s.venues.add('hyperliquid')
  // "put $10 into AAPL" is a BUY; "put $25 of USDC into Aave" is a deposit.
  // One phrasing, two meanings — the named venue decides, never a guess.
  // (It read as `earn` for everything until 2026-09-21, so a stranger buying
  // a stock was offered "Supply $10 of AAPL to Aave": a chip that parses and
  // then dies at build, because AAPL is no Aave reserve.)
  if (/\bput\b.*\b(?:into|in\s+to)\b/.test(m)) s.verbs.add(s.venues.has('aave') || s.venues.has('morpho') ? 'earn' : 'buy')

  // "$20" and "20$" — the trailing form is a real typo, not a curiosity.
  const usd = [...m.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s?\$/g)].map((d) => Number((d[1] ?? d[2]).replace(/,/g, '')))
  if (new Set(usd).size === 1 && usd[0] > 0) s.usd = usd[0]
  // How the user said they'd pay. The reading must not drop it (prod
  // 2026-12-01: "buy with card $30 worth of APPL" was read as "Buy $30 of
  // APPL", and the answer planned bridges out of the wallet instead).
  s.card = /\b(?:(?:credit|debit)\s+card|card|apple\s+pay|google\s+pay)\b|\b(?:with|by|using|via|from|through)\s+(?:my\s+|a\s+|the\s+)?bank\b/.test(m)

  const lev = m.match(/(?<![\w$.])(\d{1,3})\s?x\b/) ?? m.match(/\bx\s?(\d{1,3})\b/) ?? m.match(/\b(\d{1,3})\s+times\b/)
  if (lev && s.verbs.has('perp')) s.leverage = Number(lev[1])
  if (/\blong\b/.test(m) !== /\bshort\b/.test(m)) s.side = /\blong\b/.test(m) ? 'long' : 'short'

  const prot = m.match(/(\d{1,2}(?:\.\d+)?)\s?%\s+(stop(?:[\s-]?loss)?|take[\s-]?profit|tp|sl)\b/) ?? m.match(/\b(stop(?:[\s-]?loss)?|take[\s-]?profit)\s+(?:at|of)\s+(\d{1,2}(?:\.\d+)?)\s?%/)
  if (prot) {
    const [pct, word] = /^\d/.test(prot[1]) ? [prot[1], prot[2]] : [prot[2], prot[1]]
    s.protect = { pct: Number(pct), kind: /^(?:take|tp)/.test(word) ? 'take profit' : 'stop' }
  }

  // A stop or target named by price, a limit price, an order type. Read so
  // that no perp reading can drop one of them (2026-12-14: "long $25 of eth
  // on hyperliquid with a stop loss at 1300" was read as the bare long and
  // built as a market order with no stop).
  const NUM = String.raw`\$?\s?(\d[\d,]*(?:\.\d+)?)(?![\d,.]*\s?(?:%|x\b|times\b))`
  const lvls = [...m.matchAll(new RegExp(String.raw`\b(stop(?:[\s-]?loss)?|sl|take[\s-]?profit|tp|target)\s+(?:order\s+)?(?:at|of|@|price)?\s*${NUM}`, 'g'))]
  if (lvls.length) s.levels = lvls.map((l) => ({ px: Number(l[2].replace(/,/g, '')), kind: /^(?:take|tp|target)/.test(l[1]) ? ('target' as const) : ('stop' as const) }))
  const noLvl = lvls.reduce((t, l) => t.replace(l[0], ' '), m)
  const px = noLvl.match(new RegExp(String.raw`(?:\bat|@|\blimit(?:\s+(?:price|at|of))?)\s*${NUM}`))
  if (px) s.limitPx = Number(px[1].replace(/,/g, ''))
  const type = m.match(/\b(post[\s-]?only|reduce[\s-]?only|trailing|twap|bracket|oco|ioc|fok|alo)\b/)
  if (type) s.orderType = type[1]
  s.closing = /\b(?:clos(?:e|ing)|exit|flatten|reduce|trim|unwind|cancel)\b/.test(m)
  s.numbers = [...m.matchAll(/(?<![a-z\d.])\d[\d,]*(?:\.\d+)?(?![a-z]{2,}|\d)/g)].map((d) => Number(d[0].replace(/,/g, '')))
  s.suffixed = /\d\s?[km]\b/.test(m)
  s.percent = /%|\bpercent\b/.test(m)
  s.later = /\b(?:tomorrow|tonight|later|noon|midnight|next\s+(?:week|month|hour|day)|in\s+(?:an?|\d+)\s+(?:min(?:ute)?s?|hours?|days?|weeks?)|(?:on|by|this)\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/.test(m)
  const falls = /\b(?:drops?|falls?|dips?|sinks?|slides?|goes\s+down|comes?\s+down|down\s+to|below|under|at\s+or\s+below)\b/.test(m)
  const rises = /\b(?:rises?|climbs?|breaks?(?:\s+out)?|pumps?|goes\s+up|up\s+to|above|over|at\s+or\s+above)\b/.test(m)
  if (/\b(?:when|if|once|as\s+soon\s+as)\b/.test(m) || falls || rises) s.waitsFor = { direction: falls === rises ? null : falls ? 'falls' : 'rises' }

  const ok = (w?: string): w is string => !!w && /^[a-z][a-z0-9.]{1,11}$/.test(w) && !STOP.has(w)
  const from = m.match(/\bfrom\s+(?:my\s+)?([a-z]+)\b/)
  const to = m.match(/\b(?:to|onto)\s+([a-z]+)\b(?!\s+work)/)
  const on = m.match(/\bon\s+([a-z]+)\b/)
  if (from && CHAIN_WORDS[from[1]]) s.fromChain = CHAIN_WORDS[from[1]]
  if (to && CHAIN_WORDS[to[1]] && to[1] !== 'eth') s.toChain = CHAIN_WORDS[to[1]]
  const toTok = m.match(/\b(?:to|for|into)\s+\$?([a-z][a-z0-9.]{1,11})\b/)
  if (toTok && (!CHAIN_WORDS[toTok[1]] || toTok[1] === 'eth') && ok(toTok[1])) s.toToken = toTok[1]
  if (on && CHAIN_WORDS[on[1]] && on[1] !== 'eth') s.onChain = CHAIN_WORDS[on[1]]
  // "my optimism usdc" — a chain worn as an adjective is the origin.
  const adj = m.match(/\bmy\s+(base|arbitrum|optimism|ethereum|mainnet)\s+[a-z]{2,6}\b/)
  if (adj && !s.fromChain) s.fromChain = CHAIN_WORDS[adj[1]]

  // Token: "of X" first, then "<n> X", then the one word nothing else explains.
  const ofTok = m.match(/\b(?:of|worth)\s+\$?([a-z][a-z0-9.]{1,11})\b/)
  const usdTok = m.match(/\$\s?\d[\d,]*(?:\.\d+)?\s+(?:worth\s+)?(?:of\s+)?([a-z][a-z0-9.]{1,11})\b/)
  if (!ok(ofTok?.[1]) && ok(usdTok?.[1])) s.token = usdTok![1]
  const unitTok = m.match(/(?<![\w$.])(\d+(?:\.\d+)?)\s+([a-z][a-z0-9.]{1,11})\b/)
  if (ok(ofTok?.[1])) s.token = ofTok![1]
  if (unitTok && ok(unitTok[2]) && !/^(?:x|times)$/.test(unitTok[2])) {
    s.token ??= unitTok[2]
    if (s.token === unitTok[2] && s.usd === undefined) s.units = Number(unitTok[1])
  }
  // The perp coin sits NEXT TO the side word in most real phrasings, and the
  // "one word nothing else explains" fallback below can't see it once a
  // second unexplained word rides along ("…and protect it with a 5% stop"
  // leaves `protect` and `stop` in the pile). Read the adjacency directly.
  if (!s.token && s.verbs.has('perp')) {
    const near =
      m.match(/\b(?:long|short)\s+(?:on\s+|into\s+)?(?:\$?\d[\d,]*(?:\.\d+)?\s+(?:of\s+)?)?([a-z][a-z0-9.]{1,11})\b/) ??
      m.match(/\b([a-z][a-z0-9.]{1,11})\s+(?:perp|long|short)\b/) ??
      m.match(/\b\d{1,3}\s?x\s+([a-z][a-z0-9.]{1,11})\b/)
    if (ok(near?.[1])) s.token = near![1]
  }
  if (!s.token) {
    const rest = [...new Set((m.match(/\b[a-z][a-z0-9.]{1,11}\b/g) ?? []).filter(ok))]
    if (rest.length === 1) s.token = rest[0]
  }
  return s
}

// The ticker a word means. "apple" → AAPL, "bitcoin" → BTC (lib/charts' own
// name tables), so a chip reads the way the swap layer will spell the
// artifact; any other word is its own upper-case ticker.
const up = (t: string) => chartSymbolByName(t) ?? t.toUpperCase()
const amt = (s: Slots, tok: string) => (s.usd !== undefined ? `$${s.usd} of ${up(tok)}` : s.units !== undefined ? `${s.units} ${up(tok)}` : null)

/** Every canonical sentence the slots could mean, best reading first. */
function compose(s: Slots): RescueChip[] {
  const out: RescueChip[] = []
  const add = (venue: RescueChip['venue'], resume: string, label = resume) => out.push({ venue, resume, label })
  const tok = s.token
  const stable = !!tok && /^usd[ctg]?$|^dai$|^usdc\.e$/.test(tok)
  const ethLike = !!tok && /^(?:w?eth|ether|ethereum)$/.test(tok)

  // A perp reading carries every number the sentence named, or it is not
  // offered: a condition ("when it hits 1300", "below 1300"), a duration, a
  // suffix ("$10k") or a sentence about closing is never read as a plain open.
  const carried = [s.usd, s.units, s.leverage, s.protect?.pct, s.limitPx, ...(s.levels ?? []).map((l) => l.px)]
  const perpUnread = !!s.closing || !!s.suffixed || !!s.later || (s.numbers ?? []).some((n) => !carried.includes(n))

  // "long $25 of eth when it drops to 1300": an open that waits for a price
  // is an auto trade rule. The reading is that rule's own sentence, which
  // arms nothing: the turn answers with what it would do and where to review
  // and sign it. Offered only when exactly one number is left over (the
  // price), and with both directions as chips when the words do not say which.
  if (s.verbs.has('perp') && s.side && tok && !stable && s.waitsFor && s.usd !== undefined && !s.closing && !s.suffixed && !s.later && !s.percent && !s.protect && !s.levels?.length && !s.orderType && s.units === undefined) {
    const left = (s.numbers ?? []).filter((n) => ![s.usd, s.leverage].includes(n))
    const price = left.length === 1 ? left[0] : s.limitPx
    if (price !== undefined && price > 0 && left.every((n) => n === price)) {
      for (const direction of s.waitsFor.direction ? [s.waitsFor.direction] : (['falls', 'rises'] as const)) {
        const resume = hlAutoAsk({ kind: 'price', coin: up(tok), side: s.side, usd: s.usd, leverage: s.leverage ?? null, direction, triggerPx: price, period: null, times: 1, stopPct: null })
        if (parseHlAutoAsk(resume)?.ok) out.push({ venue: 'hyperliquid', resume, label: resume, selfVerified: true })
      }
      if (out.length) return out
    }
  }

  // Perps — side + coin, sized or not (the HL layer asks the size with chips).
  if (s.verbs.has('perp') && s.side && tok && !stable && !perpUnread) {
    const lev = s.leverage ? `${s.leverage}x ` : ''
    const size = s.usd !== undefined ? `$${s.usd} of ${up(tok)}` : s.units !== undefined ? `${s.units} ${up(tok)}` : up(tok)
    const Side = `${s.side[0].toUpperCase()}${s.side.slice(1)}`
    if (s.protect) {
      // A percent stop beside a price or a second level: no one sentence carries both.
      if (s.levels?.length || s.limitPx !== undefined || s.orderType) return out
      // The whole ask or nothing: long + stop is a two-step JOB the compiler
      // builds. The bare long is never offered beside it — it would drop the stop.
      const guard = `protect my ${up(tok)} ${s.side} with a ${s.protect.pct}% ${s.protect.kind}`
      add('hyperliquid', `${lev}${s.side} ${size} on hyperliquid, then ${guard}`, `${lev}${Side} ${size} on Hyperliquid, then a ${s.protect.pct}% ${s.protect.kind}`)
      return out
    }
    // An order type the grammar does not carry: no reading is offered. The
    // Hyperliquid layer names what it builds instead; the net never guesses.
    if (s.orderType) return out
    // A limit price rides the sentence (the Hyperliquid layer builds it as a
    // resting order); a reading without it would be a different order.
    const at = s.limitPx !== undefined && s.limitPx > 0 ? ` at ${s.limitPx}` : ''
    add('hyperliquid', `${lev}${s.side} ${size}${at} on hyperliquid`, `${lev}${Side} ${size}${at} on Hyperliquid`)
    if (s.levels?.length) {
      // A stop or target by price is its own order on a position that exists.
      // The open is offered with that said, and is never built unasked.
      const chip = out[out.length - 1]
      const side = s.side
      chip.drops = s.levels.map((l) => `${l.kind === 'stop' ? 'a stop' : 'a target'} at ${l.px}`).join(' and ')
      chip.then = s.levels.map((l) => (l.kind === 'stop' ? hlStopOrderAsk : hlTargetOrderAsk)({ coin: up(tok), side, price: l.px })).join('", then "')
      chip.label = `${chip.label} (no ${[...new Set(s.levels.map((l) => l.kind))].join(' or ')} yet)`
      return out
    }
  }
  // A perp word with a coin and no side ("perp hype", "leverage eth", "hype
  // futures"): the two sides as chips — the HL layer asks the size next.
  if (s.verbs.has('perp') && !s.side && tok && !stable && !s.protect && !s.levels?.length && !s.orderType && s.limitPx === undefined && !perpUnread) {
    const lev = s.leverage ? `${s.leverage}x ` : ''
    add('hyperliquid', `${lev}long ${up(tok)} on hyperliquid`, `${lev}Long ${up(tok)} on Hyperliquid`)
    add('hyperliquid', `${lev}short ${up(tok)} on hyperliquid`, `${lev}Short ${up(tok)} on Hyperliquid`)
  }
  // Staking — Lido is the fleet's one ETH staking venue.
  const lidoNamed = s.venues.has('lido')
  if ((s.verbs.has('stake') || lidoNamed) && (ethLike || !tok)) {
    if (s.units !== undefined) add('lido', `Stake ${s.units} ETH on Lido`)
    else add('lido', 'Help me stake ETH on Lido', 'Stake ETH on Lido — size it from my balance')
  }
  // Lending — the named venue first; with none named, both.
  if (tok && (s.verbs.has('earn') || s.verbs.has('borrow') || s.verbs.has('repay') || s.verbs.has('withdraw')) && !s.verbs.has('stake') && !lidoNamed && !s.venues.has('hyperliquid')) {
    const a = amt(s, tok)
    // Borrow / repay / withdraw grammars read token amounts only; a dollar
    // figure of a stable IS the unit figure. Anything else can't be sized here.
    const opAmt = s.units !== undefined ? `${s.units} ${up(tok)}` : s.usd !== undefined && stable ? `${s.usd} ${up(tok)}` : null
    const chain = s.onChain && s.onChain !== 'robinhood chain' ? ` on ${s.onChain}` : ''
    const venues = s.venues.has('morpho') ? ['morpho'] : s.venues.has('aave') ? ['aave'] : ['aave', 'morpho']
    for (const v of venues) {
      const V = v === 'aave' ? 'Aave' : 'Morpho'
      if (s.verbs.has('borrow')) { if (opAmt) add(v as 'aave', `Borrow ${opAmt} ${v === 'aave' ? 'from' : 'on'} ${V}${chain}`) }
      else if (s.verbs.has('repay')) { if (opAmt) add(v as 'aave', `Repay ${opAmt} on ${V}${chain}`) }
      else if (s.verbs.has('withdraw')) { if (opAmt) add(v as 'aave', `Withdraw ${opAmt} from ${V}${chain}`) }
      else if (s.verbs.has('earn') && a) add(v as 'aave', v === 'aave' ? `Supply ${a} to Aave${chain}` : `Lend ${a} on Morpho${chain}`)
    }
    // Unsized "earn yield on my usdc": the rebalance/briefing layer sizes it.
    if (s.verbs.has('earn') && !a && stable) add('aave', `Supply $25 of ${up(tok)} to Aave`, `Supply $25 of ${up(tok)} to Aave (pick any size)`)
    // "earn on my ETH" — ETH's yield venue in this fleet is Lido, not a
    // lending pool, so the lending chips above compose nothing for it.
    if (s.verbs.has('earn') && ethLike) add('lido', 'Help me stake ETH on Lido', 'Stake ETH on Lido — size it from my balance')
  }
  // "earn yield", "put my money to work", "earn interest" — a yield ask that
  // names nothing (pre-gtm 2026-10-06: it fell to the planner while "earn on
  // my usdc" got chips). The fleet's two yield doors, one chip each; the
  // layer behind the tap sizes and refuses by name if the wallet holds none.
  if (!tok && s.verbs.has('earn') && !s.verbs.has('perp') && !s.verbs.has('stake') && !lidoNamed && !s.venues.has('hyperliquid')) {
    if (!s.venues.has('morpho')) add('aave', 'Supply $25 of USDC to Aave', 'Supply $25 of USDC to Aave (pick any size)')
    if (s.venues.has('morpho')) add('morpho', 'Lend $25 of USDC on Morpho', 'Lend $25 of USDC on Morpho (pick any size)')
    if (!s.venues.has('aave') && !s.venues.has('morpho')) add('lido', 'Help me stake ETH on Lido', 'Stake ETH on Lido — size it from my balance')
  }
  // Moves between chains — NEAR Intents' grammar.
  if (tok && s.toChain && (s.verbs.has('bridge') || s.fromChain) && s.toChain !== 'robinhood chain') {
    const a = s.units !== undefined ? `${s.units} ${up(tok)}` : s.usd !== undefined && stable ? `${s.usd} ${up(tok)}` : null
    if (a) for (const from of s.fromChain ? [s.fromChain] : ['base', 'ethereum', 'arbitrum', 'optimism'].filter((c) => c !== s.toChain)) add('bridge', `Swap ${a} from ${from} to ${s.toChain}`, `Move ${a} from ${from} to ${s.toChain}`)
  }
  // Protection on something the wallet HOLDS. The canonical sentence is the
  // spot guardian's own ("protect my X in my wallet with a N% stop"), so the
  // net only normalises the wording — the layer owns what it can honestly
  // promise (lib/spot-guard-exec). `parseSpotGuardArm` is deliberately NOT
  // widened: routing more asks into a layer is only safe because that layer
  // now answers with a live alert door and a sell chip instead of a wall.
  // With no percentage in the sentence we never invent one: offer both.
  if (tok && !stable && s.verbs.has('protect') && !s.verbs.has('perp') && !s.side) {
    const pcts = s.protect ? [s.protect.pct] : [5, 10]
    const kind = s.protect?.kind ?? 'stop'
    for (const pct of pcts) add('swap', `protect my ${up(tok)} in my wallet with a ${pct}% ${kind}`, `Protect my ${up(tok)} with a ${pct}% ${kind}`)
  }
  // A chain that holds tokens but no ETH to sign with. The ask never carries
  // a size, so the chip proposes the smallest leg worth quoting on that
  // chain and the swap layer prices it. ASK(FUND): export MIN_GAS_LEG_USD /
  // gasTopupLegUsd's chain floors so these two can never drift.
  if (s.verbs.has('gas') && !s.verbs.has('perp')) {
    const chain = s.onChain ?? s.toChain ?? s.fromChain
    const stables = tok && stable ? [up(tok)] : ['USDC', 'USDT']
    if (chain) for (const st of stables) add('swap', `Swap ${chain === 'ethereum' ? 15 : 5} ${st} for ETH on ${chain}`, `Top up gas on ${chain} with ${st}`)
    // No chain named ("fix my gas issue" — the /wallet button's own words).
    // The swap layer reads the chain picker, so the sentence needs none, and
    // guessing one here would be worse than letting the layer decide.
    else for (const st of stables) add('swap', `Swap 5 ${st} for ETH`, `Top up gas with ${st}`)
  }
  // Spot — buy / sell by dollars or units. The swap layer finds the chain,
  // the venue and (for a short wallet) the funding plan.
  if (tok && !s.side && !s.verbs.has('stake') && !lidoNamed && !s.verbs.has('protect')) {
    const chain = s.onChain ? ` on ${s.onChain}` : ''
    // A buy the user said to pay for by card stays a card buy: the swap
    // layer answers that sentence with the checkout (lib/card-buy).
    const card = s.card ? CARD_CLAUSE : ''
    if (s.verbs.has('sell') && amt(s, tok)) add('swap', `Sell ${amt(s, tok)}${chain}`)
    // A price with the thing it buys and no verb at all ("$10 of AAPL
    // please") is a buy — a verb list can never cover "no verb".
    else if ((s.verbs.has('buy') || s.verbs.size === 0) && s.usd !== undefined && !stable) add('swap', `Buy $${s.usd} of ${up(tok)}${chain}${card}`)
    // An UNSIZED buy ("I want to buy some apple shares", "buy tesla stock"):
    // the swap grammar sizes buys by what you spend, so the net offers the
    // same preset dollars the swap layer's own clarify does — each a
    // complete ask the ladder builds (2026-09-24; it fell to the planner).
    else if (s.verbs.has('buy') && s.usd === undefined && s.units === undefined && !stable && !s.verbs.has('swap') && !s.verbs.has('sell') && !s.verbs.has('bridge'))
      for (const usd of UNSIZED_BUY_USD) add('swap', `Buy $${usd} of ${up(tok)}${chain}${card}`)
    // An unsized sell of something held ("sell my apple shares") is the
    // swap layer's whole-holding sell; `verify` keeps it only if it builds.
    else if (s.verbs.has('sell') && s.usd === undefined && s.units === undefined && !stable) add('swap', `Sell all my ${up(tok)}${chain}`)
  }
  // A verbless or swap-worded pair with a size: "0.01 eth to usdc",
  // "swap 5 usdc into eth" (wave 2). The swap layer reads the chain.
  // A verbless pair is an ask only when nothing about it asks a question
  // ("Quote 100 USDC to WETH on Base — which fee tier is best?" is a read).
  if (tok && s.toToken && s.toToken !== tok && !s.side && !s.question && (s.verbs.size === 0 || s.verbs.has('swap') || s.verbs.has('sell') || s.verbs.has('buy'))) {
    const a = s.units !== undefined ? `${s.units} ${up(tok)}` : s.usd !== undefined ? `$${s.usd} of ${up(tok)}` : null
    if (a) add('swap', `Swap ${a} for ${up(s.toToken)}${s.onChain ? ` on ${s.onChain}` : ''}`)
  }
  // A bare verb ("buy", "invest", "i want to trade") names no asset at all.
  // The three doors a stranger most often means, each the hero's own $10
  // sentence — a tap says which, never a guess (pre-gtm 2026-10-06; it fell
  // to the planner).
  if (!tok && s.usd === undefined && s.units === undefined && !s.side && (s.verbs.has('buy') || s.verbs.has('swap')) && !s.verbs.has('sell') && !s.verbs.has('earn') && !s.verbs.has('stake') && !s.verbs.has('bridge') && !s.verbs.has('perp') && !s.verbs.has('protect') && !s.verbs.has('gas')) {
    for (const sym of ['ETH', 'AAPL', 'BTC']) add('swap', `Buy $${UNSIZED_BUY_USD[0]} of ${sym}`)
  }
  return out
}

/** The sizes an unsized buy is offered at — the hero's own $10 first. */
export const UNSIZED_BUY_USD = [10, 25, 50] as const

/**
 * One probe sentence per verb family. The net is only ever reached through
 * `moneyShaped` (lib/ask-failure-shape) in the chat route, so a family whose
 * wording that gate rejects is DEAD CODE in production — which is exactly
 * what happened to `earn`, `ape` and `put …into` until 2026-09-21. Every
 * probe must be money-shaped AND produce at least one chip;
 * scripts/audit-asks.ts pins it, so adding a family without a door fails the
 * audit instead of falling to the planner on a stranger's phone.
 */
export const INTENT_NET_PROBES: { family: string; ask: string }[] = [
  { family: 'perp', ask: 'go 2x long on $12 of HYPE' },
  { family: 'protect', ask: 'set a 5% stop on my UNI' },
  { family: 'gas', ask: 'i need gas on base' },
  { family: 'stake', ask: 'stake 0.05 ETH' },
  { family: 'borrow', ask: 'borrow $10 usdc from aave' },
  { family: 'repay', ask: 'pay back $10 of usdc on aave' },
  { family: 'withdraw', ask: 'pull out 10 USDC from aave' },
  { family: 'earn', ask: 'earn yield on my usdc' },
  { family: 'bridge', ask: 'get 5 USDC over to arbitrum from base' },
  { family: 'sell', ask: 'cash out $50 of ETH' },
  { family: 'buy', ask: 'ape $20 into PEPE' },
  { family: 'put-into', ask: 'put 0.1 eth into lido' },
  { family: 'verbless', ask: '$10 of AAPL please' },
  { family: 'unsized-buy', ask: 'I want to buy some apple shares' },
]

/**
 * The net. `verify` answers "does the real ladder build this sentence?" —
 * the route passes `(a) => simulateLadder(a).kind !== 'planner'`. Returns
 * null when the ask isn't a money imperative or nothing verifiable reads out
 * of it (the planner keeps those, as before).
 */
export function rescueIntent(message: string, verify: (ask: string) => boolean, max = 4): RescueResult | null {
  const text = message.trim()
  if (!text || text.length > 280 || /\n/.test(text)) return null
  if (/0x[0-9a-f]{8,}|\.eth\b|https?:\/\//i.test(text)) return null // addresses + links: never re-worded
  const stripped = text.replace(POLITE_RE, '')
  if (QUESTION_RE.test(stripped)) return null
  // "don't long $25 of eth": telling us not to trade is never read as the trade.
  if (NEGATED_RE.test(stripped)) return null
  const slots = readSlots(englishAsk(stripped))
  // No verb at all is still an ask when a price names the thing it buys
  // ("$10 of AAPL please"); compose() reads that shape as a buy.
  if (slots.verbs.size === 0 && !(slots.usd !== undefined && slots.token) && !(slots.units !== undefined && slots.token && slots.toToken)) return null
  const seen = new Set<string>()
  const chips: RescueChip[] = []
  for (const c of compose(slots)) {
    const key = c.resume.toLowerCase()
    if (seen.has(key) || key === text.toLowerCase()) continue
    seen.add(key)
    if (c.selfVerified || verify(c.resume)) chips.push(c)
    if (chips.length >= max) break
  }
  if (!chips.length) return null
  const bits = [
    slots.side ? `${slots.leverage ? `${slots.leverage}x ` : ''}${slots.side}` : ([...slots.verbs][0] ?? 'buy'),
    slots.usd !== undefined ? `$${slots.usd}` : slots.units !== undefined ? String(slots.units) : null,
    slots.token ? up(slots.token) : null,
  ].filter(Boolean)
  const partial = chips.length === 1 && chips[0].drops && chips[0].then ? { what: chips[0].drops, then: chips[0].then } : undefined
  return { chips, read: bits.join(' · '), ...(partial ? { dropped: partial } : {}) }
}

/** The auto trade rules an order that waits for a price reads as ("long $25 of
 *  eth when it drops to 1300"): each chip is a sentence `parseHlAutoAsk` reads
 *  back. Empty when the sentence is not one. For the Hyperliquid layer, which
 *  answers such a sentence before the net is reached; it arms nothing. */
export function hlWaitingOrderRules(message: string, builds: Parameters<typeof rescueIntent>[1]): RescueChip[] {
  return (rescueIntent(message, builds)?.chips ?? []).filter((c) => c.selfVerified)
}
