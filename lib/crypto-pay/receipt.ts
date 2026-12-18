// lib/crypto-pay/receipt.ts — the receipt of one crypto payment (2026-12-18).
//
// A payment that settled has a page, /receipt/<id>, and can be mailed once the payer asks for it there. The id is the
// payment row's own (lib/crypto-pay/store openPayment: 14 random characters), so the address is not guessable, and
// everything the page says is already public on the chain: the wallet, the amount, the transaction.
//
// Only a payment whose money moved has a receipt: `settled` or `granted`, with a transaction. A `proof` row (an
// authorization that only proved its wallet), a failed one and one still being processed have none.
//
// The email is sent to an address the payer types on the receipt page. THE ADDRESS IS NOT STORED: it goes to the mail
// service for this one message and nowhere else (no column, no list). What is counted is how many times a receipt was
// mailed (lib/turn-limits bumpAndCheckReceiptEmail), so a receipt link cannot be used to mail strangers at will.
import { SITE_URL } from '@/lib/site-url'
import { PAY_TOKENS, chainIdOf, isMainnet } from './spec'

export const RECEIPT_ID_RE = /^[A-Za-z0-9_-]{8,32}$/

/** The receipt page of a payment. */
export const receiptHref = (id: string): string => `/receipt/${id}`

const EXPLORER_TX: Record<number, string> = {
  8453: 'https://basescan.org/tx/',
  84532: 'https://sepolia.basescan.org/tx/',
  42161: 'https://arbiscan.io/tx/',
}

export interface Receipt {
  id: string
  product: 'pack' | 'scan'
  /** What was bought, in words: "1,000 answers". */
  item: string
  answers: number
  usd: number
  token: string
  chainName: string
  payer: string
  txHash: string
  /** The transaction on the chain's explorer, or null for a test payment (nothing is there to open). */
  txUrl: string | null
  /** ISO time the payment settled. */
  paidAt: string
  /** The local payment double or a testnet: no real money moved. */
  test: boolean
}

export interface ReceiptRow {
  id: string
  kind: string
  product: string
  payer: string
  network: string
  asset: string
  amountAtomic: string
  answers: number
  status: string
  txHash: string | null
  createdAt: Date
  settledAt: Date | null
}

export const shortWallet = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`
const count = (n: number): string => n.toLocaleString('en-US')

/** The receipt a payment row gives, or null when no money moved through it. Pure. */
export function receiptOf(row: ReceiptRow | null): Receipt | null {
  if (!row || !row.txHash || (row.status !== 'settled' && row.status !== 'granted')) return null
  const token = PAY_TOKENS.find((t) => t.network === row.network && t.address.toLowerCase() === row.asset.toLowerCase())
  if (!token) return null
  // Both tokens this door takes have six decimals.
  const usd = Number(row.amountAtomic) / 1_000_000
  if (!Number.isFinite(usd) || usd <= 0) return null
  const test = row.kind === 'x402-fake' || !isMainnet(row.network)
  const explorer = EXPLORER_TX[chainIdOf(row.network)]
  const product = row.product === 'scan' ? 'scan' : 'pack'
  return {
    id: row.id,
    product,
    item: product === 'scan' ? `One Called it scan (${count(row.answers)} answers)` : `${count(row.answers)} answers`,
    answers: row.answers,
    usd,
    token: token.symbol,
    chainName: token.chainName,
    payer: row.payer,
    txHash: row.txHash,
    txUrl: row.kind !== 'x402-fake' && explorer ? `${explorer}${row.txHash}` : null,
    paidAt: (row.settledAt ?? row.createdAt).toISOString(),
    test,
  }
}

/** The receipt of a payment by its id. Null when there is none; throws only when the store did not answer. */
export async function readReceipt(id: string): Promise<Receipt | null> {
  if (!RECEIPT_ID_RE.test(id)) return null
  const { default: prisma } = await import('@/lib/db')
  const row = await prisma.cryptoPayment.findUnique({
    where: { id },
    select: { id: true, kind: true, product: true, payer: true, network: true, asset: true, amountAtomic: true, answers: true, status: true, txHash: true, createdAt: true, settledAt: true },
  })
  return receiptOf(row)
}

/** "Dec 18, 2026, 2:31 PM UTC": one way to say when, on the page and in the mail. */
export function paidAtWords(iso: string): string {
  return `${new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(iso))} UTC`
}

export const paidWords = (r: Receipt): string => `$${r.usd.toFixed(2)} in ${r.token} on ${r.chainName}`

/** The lines of a receipt, in order: the page's rows and the mail's rows are these. */
export function receiptLines(r: Receipt): { label: string; value: string; href?: string; mono?: boolean }[] {
  return [
    { label: 'Bought', value: r.item },
    { label: 'Paid', value: paidWords(r) },
    { label: 'Wallet', value: r.payer, mono: true },
    { label: 'When', value: paidAtWords(r.paidAt) },
    { label: 'Transaction', value: r.txHash, mono: true, ...(r.txUrl ? { href: r.txUrl } : {}) },
    { label: 'Receipt', value: r.id, mono: true },
  ]
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// The mail wears the brand's white-paper colours (brand guidelines, the Split palette): paper #FDFDFC, violet #5B2FD6
// for links and the button, market green #0A7350 for "done". Flat fills, hard edges. The header is the kit's own
// lockup for white paper (the mark and the Fraunces wordmark, as an image: a mail client has no Fraunces). Fraunces
// and Geist are still named first in the text and fall back to what a mail client has.
const PAPER = '#FDFDFC'
const INK = '#0B0B0C'
const MUTED = '#6B6B70'
const LINE = '#E4E3DF'
const VIOLET = '#5B2FD6'
const GREEN = '#0A7350'
const SANS = `Geist, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif`
const MONO = `'Geist Mono', ui-monospace, Menlo, Consolas, monospace`
const SERIF = `Fraunces, Georgia, 'Times New Roman', serif`

/** The receipt as a mail: subject, HTML and plain text. Pure; every value is escaped. */
export function receiptEmail(r: Receipt, site: string = SITE_URL): { subject: string; html: string; text: string } {
  const url = `${site}${receiptHref(r.id)}`
  const lines = receiptLines(r)
  const lead = `${count(r.answers)} answers were added to ${shortWallet(r.payer)}. They never expire.`
  const use = 'Sign in on pantessa.com with the same wallet to use them.'
  const testLine = r.test ? 'This was a test payment. No money moved.' : ''
  const subject = `Your Pantessa receipt: ${r.item}`

  const text = [
    'Payment received',
    '',
    lead,
    use,
    ...(testLine ? ['', testLine] : []),
    '',
    ...lines.map((l) => `${l.label}: ${l.value}`),
    ...(r.txUrl ? ['', `See the transaction: ${r.txUrl}`] : []),
    '',
    `This receipt online: ${url}`,
    '',
    'Pantessa, Inc. · hello@pantessa.com',
    'You are getting this because this address was typed on the receipt page. Pantessa did not keep it or add it to any list.',
  ].join('\n')

  const rows = lines
    .map((l) => {
      const shown = l.mono && l.value.length > 24 ? `${l.value.slice(0, 10)}…${l.value.slice(-8)}` : l.value
      const value = l.href ? `<a href="${esc(l.href)}" style="color:${VIOLET};text-decoration:underline">${esc(shown)}</a>` : esc(shown)
      return `<tr>
        <td style="padding:11px 0;border-top:1px solid ${LINE};font:400 13px/1.4 ${SANS};color:${MUTED};white-space:nowrap;vertical-align:top">${esc(l.label)}</td>
        <td align="right" style="padding:11px 0 11px 16px;border-top:1px solid ${LINE};font:500 13px/1.4 ${l.mono ? MONO : SANS};color:${INK};word-break:break-all">${value}</td>
      </tr>`
    })
    .join('')

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:0;background:${PAPER}">
<div style="display:none;max-height:0;overflow:hidden">${esc(lead)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER}">
  <tr><td align="center" style="padding:32px 16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
      <tr><td style="padding:0 0 28px">
        <img src="${esc(site)}/brand/cut-p/png/pantessa-lockup-ink-1600w.png" width="128" height="36" alt="pantessa" style="display:block;border:0;font:600 20px/36px ${SERIF};color:${INK}">
      </td></tr>
      <tr><td style="font:600 12px/1 ${MONO};letter-spacing:0.14em;color:${GREEN};padding:0 0 12px">PAID</td></tr>
      <tr><td style="font:600 30px/1.15 ${SERIF};letter-spacing:-0.015em;color:${INK};padding:0 0 12px">Payment received</td></tr>
      <tr><td style="font:400 15px/1.55 ${SANS};color:${INK};padding:0 0 6px">${esc(lead)}</td></tr>
      <tr><td style="font:400 15px/1.55 ${SANS};color:${MUTED};padding:0 0 24px">${esc(use)}</td></tr>
      ${testLine ? `<tr><td style="font:500 13px/1.5 ${SANS};color:${INK};border:1px solid ${LINE};padding:10px 12px">${esc(testLine)}</td></tr><tr><td style="height:20px"></td></tr>` : ''}
      <tr><td>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid ${LINE}">${rows}</table>
      </td></tr>
      <tr><td style="padding:28px 0 0">
        <a href="${esc(url)}" style="display:inline-block;background:${VIOLET};color:#FFFFFF;font:600 14px/1 ${SANS};text-decoration:none;padding:14px 22px">View this receipt</a>
      </td></tr>
      <tr><td style="font:400 12px/1.6 ${SANS};color:${MUTED};padding:36px 0 0">
        Pantessa, Inc. · <a href="mailto:hello@pantessa.com" style="color:${MUTED}">hello@pantessa.com</a><br>
        You are getting this because this address was typed on the receipt page. Pantessa did not keep it or add it to any list.
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`

  return { subject, html, text }
}
