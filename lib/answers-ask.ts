// lib/answers-ask.ts — the two sentences about Pantessa's own credit (2026-12-17).
//
// The credit is the ANSWER (lib/billing, table credit_ledger). People call it a credit as often as an answer, so both
// words are read. Two asks, and nothing else:
//   balance: "how many answers do I have", "show me how many credits I have", "my credits", "answers left"
//   buy:     "buy more answers", "buy more credits", "top up my answers", "get 1,000 answers"
//
// Pure and client-safe (lib/ask-apps ships it in the browser bundle so these sentences light no app). Anchored on the
// whole sentence: a sentence that merely contains the word ("what answers does Morpho give lenders") is not an ask
// about the balance, and goes on to whoever owns it.

export type AnswersAsk = { kind: 'balance' } | { kind: 'buy' }

function clean(message: string): string {
  let s = message.toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim()
  s = s.replace(/[?.!]+$/g, '').trim()
  s = s.replace(/^(?:(?:hey|hi|ok|okay|yo|pantessa)[,:]?\s+)+/, '')
  s = s.replace(/^(?:please|pls|plz)\s+/, '').replace(/\s+(?:please|pls|plz)$/, '')
  s = s.replace(/^(?:can|could|would|will) (?:you|u|i) (?:please )?/, '')
  s = s.replace(/^(?:i want to|i'd like to|i would like to|i need to|let me|lemme|how do i|how can i|where do i|where can i) /, '')
  s = s.replace(/\s+(?:right now|now|today|currently|atm|at the moment)$/, '')
  s = s.replace(/,/g, '')
  return s.trim()
}

/** The thing itself: "answers", "credits", "AI answers", "Pantessa credits", "answer pack". */
const NOUN = "(?:(?:ai|pantessa|pantessa's|chat|scan) )?(?:answers?|credits?)"
const LEFT = '(?: left| remaining| available)?'

const BALANCE: RegExp[] = [
  new RegExp(`^how (?:many|much) ${NOUN} (?:do i (?:still )?have|have i got|i have|i've got|are|is|do i have to spend)${LEFT}$`),
  new RegExp(`^how (?:many|much) ${NOUN}${LEFT}$`),
  new RegExp(`^(?:show|tell|give)(?: me)? how (?:many|much) ${NOUN} (?:i have|i've got|do i have|are|is)${LEFT}$`),
  new RegExp(`^(?:show|tell|give|check|see|view|what(?:'s| is| are)|whats)(?: me)?(?: my| the)? ${NOUN}(?: balance| count| total)?${LEFT}$`),
  new RegExp(`^(?:my |the )?${NOUN}(?: balance| count| total)?${LEFT}$`),
  new RegExp(`^do i (?:still )?have (?:any |some )?${NOUN}${LEFT}$`),
  new RegExp(`^(?:am i|have i run) out of ${NOUN}$`),
]

/** "1,000", "1000", "a thousand": a count before the noun changes nothing, one pack is what is sold. */
const SOME = '(?:some|more|extra|another|a few|\\d[\\d ]*k?|a thousand|one thousand) (?:more )?'
const COUNT = `(?:${SOME})?`
const WITH = '(?: (?:with|in|using|by) (?:usdc|usdt|crypto|card|a card|my wallet|eth|stripe))?'

const BUY: RegExp[] = [
  new RegExp(`^(?:buy|purchase|order)(?: me)? ${COUNT}${NOUN}${WITH}$`),
  // "get answers" is what a chat is for; "get more answers" is a purchase.
  new RegExp(`^(?:get|add)(?: me)? ${SOME}${NOUN}${WITH}$`),
  new RegExp(`^(?:buy|get|purchase)(?: me)? (?:an?|the|another) (?:answers?|credits?) pack${WITH}$`),
  new RegExp(`^(?:top up|top-up|topup|refill|reload)(?: my| the)? ${NOUN}${WITH}$`),
  // "I need answers" is a figure of speech; "I need more answers" is a purchase.
  new RegExp(`^(?:i want|i need|give me) ${SOME}${NOUN}$`),
  new RegExp(`^(?:more|extra) ${NOUN}$`),
  new RegExp(`^pay for (?:more )?${NOUN}${WITH}$`),
]

/** The ask a sentence makes about answers, or null when it makes none. */
export function parseAnswersAsk(message: string): AnswersAsk | null {
  if (typeof message !== 'string' || message.length > 160) return null
  const s = clean(message)
  // One bare word is not a question about a balance.
  if (!s || s === 'answer' || s === 'credit') return null
  if (BUY.some((re) => re.test(s))) return { kind: 'buy' }
  if (BALANCE.some((re) => re.test(s))) return { kind: 'balance' }
  return null
}

/** The two asks as chips: what the chat's own examples and cards send. */
export const ANSWERS_BALANCE_ASK = 'How many answers do I have?'
export const ANSWERS_BUY_ASK = 'Buy more answers'
