// POST /api/receipt/<id>/email  { email }  →  mail the receipt of one crypto payment to the address given.
//
// Open to whoever holds the receipt's link (the id is the payment row's own 14 random characters): no session is
// read, because the payer may never have signed in. The address is used for this one message and is NOT stored
// (lib/crypto-pay/receipt). Fenced by lib/turn-limits bumpAndCheckReceiptEmail: three sends in a receipt's life, a
// handful an hour from one connection.
import { emailEnabled, isUndeliverable, sendEmail } from '@/lib/email'
import { RECEIPT_ID_RE, readReceipt, receiptEmail } from '@/lib/crypto-pay/receipt'
import { bumpAndCheckReceiptEmail, clientIpFrom } from '@/lib/turn-limits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/
const say = (status: 'sent' | 'refused', reason: string, http: number) => Response.json({ status, reason }, { status: http, headers: { 'cache-control': 'no-store' } })

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!RECEIPT_ID_RE.test(id)) return say('refused', 'There is no receipt at this address.', 404)
  const body = (await req.json().catch(() => ({}))) as { email?: unknown }
  const email = typeof body.email === 'string' ? body.email.trim() : ''
  if (!EMAIL_RE.test(email) || email.length > 254) return say('refused', 'That does not look like an email address.', 400)
  if (isUndeliverable(email)) return say('refused', 'That address cannot receive mail.', 400)
  if (!emailEnabled()) return say('refused', 'Mail is not switched on on this server. The receipt stays at this address: you can bookmark it.', 503)

  let receipt
  try {
    receipt = await readReceipt(id)
  } catch {
    return say('refused', 'The receipt did not load just now. Try again in a moment.', 503)
  }
  if (!receipt) return say('refused', 'There is no receipt at this address.', 404)

  const over = await bumpAndCheckReceiptEmail(clientIpFrom(req.headers), id)
  if (over === 'receipt') return say('refused', 'This receipt was already mailed three times, which is the most it can be. It stays at this address: you can bookmark it.', 429)
  if (over === 'ip') return say('refused', 'Too many receipts were asked for from this connection in the last hour. Try again within the hour.', 429)
  if (over === 'unknown') return say('refused', 'The receipt could not be mailed just now. Try again in a moment.', 503)

  const mail = receiptEmail(receipt)
  const sent = await sendEmail({ to: email, subject: mail.subject, html: mail.html, text: mail.text })
  if (!sent) return say('refused', 'The receipt could not be mailed just now. Try again in a moment.', 502)
  return say('sent', `The receipt is on its way to ${email}.`, 200)
}
