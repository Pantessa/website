// lib/checkout/export.ts — a store's orders as a CSV file (2026-12-29). Pure: rows in, text out.
//
// A CELL MAY RUN. A spreadsheet reads a cell that starts with = + - @ as a formula, and descriptions, link titles and
// references are typed by stores and by the servers that make their orders. So every cell goes through csvCell. Nothing
// Pantessa writes itself (ids, amounts, ISO times, hashes) starts with one of those characters, so those come out as
// they are.
//
// WHAT IS NOT IN THE FILE: the metadata (a shop's own note, which may hold a buyer's email), the return pages (which
// may carry a token), the payout address, webhook marks, internal notes and the store's id.
import { orderDescription } from './description'
import { receivedFor, statusOf, type OrderRow } from './spec'

/** The most orders one file holds: the newest. About 3 MB at the longest texts, under what the host lets an answer weigh. */
export const EXPORT_ROWS_MAX = 5_000

/** The first characters a spreadsheet takes for a formula, the full-width forms some of them accept included. */
const FORMULA = '=+\\-@\\uFF1D\\uFF0B\\uFF0D\\uFF20'
const STARTS = new RegExp(`^(?:[\\t\\r]|\\s*[${FORMULA}])`)
/** The same after a character that starts a new cell where the list separator is `;` (most of Europe) or a tab. */
const RESTARTS = new RegExp(`([;\\t\\r\\n]\\s*)(?=[${FORMULA}])`, 'g')

/** One safe cell. A `'` in front makes a spreadsheet read it as text; quotes are doubled; a cell that needs quotes gets them. */
export function csvCell(value: string | null | undefined): string {
  const raw = (value ?? '').replace(/\0/g, '')
  const inner = raw.replace(RESTARTS, "$1'")
  const text = STARTS.test(raw) ? `'${inner}` : inner
  return /[",;\t\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export type ExportRow = OrderRow & { linkTitle?: string | null }

const COLUMNS: [string, (o: ExportRow, now: number) => string | null | undefined][] = [
  ['Order ID', (o) => o.id],
  ['Made at (UTC)', (o) => o.createdAt.toISOString()],
  ['Paid at (UTC)', (o) => (o.status === 'paid' ? o.paidAt?.toISOString() : null)],
  ['Status', (o, now) => statusOf(o, now)],
  ['Amount', (o) => o.displayAmount],
  ['Currency', (o) => o.displayCurrency],
  ['USDC received', (o) => arrived(o).filter((r) => r.symbol === 'USDC').map((r) => r.amount).join(' + ')],
  // Shares: how many, and what they were worth in dollars at the price read when the buyer paid (when the order holds it).
  ['Other tokens received', (o) => arrived(o).filter((r) => r.symbol !== 'USDC').map((r) => `${r.amount} ${r.symbol}${r.worth ? ` (${r.worth} USD at the price read for this payment)` : ''}`).join(' + ')],
  ['Description', (o) => orderDescription(o) ?? o.linkTitle],
  ['Reference', (o) => o.reference],
  ['Pay link ID', (o) => o.payLinkId],
  ['Chain', (o) => [...new Set(arrived(o).map((r) => r.chain))].join(' + ')],
  ['Transaction', (o) => (o.status === 'paid' ? (arrived(o)[0]?.txHash || o.txHash) : null)],
  ['Paid from', (o) => (o.status === 'paid' ? o.payer : null)],
  ['Mode', (o) => (o.isInternal ? 'test' : 'live')],
]
const arrived = (o: OrderRow) => (receivedFor(o) ?? []).map((r) => ({ symbol: String(r.symbol ?? ''), amount: String(r.amount ?? ''), chain: String(r.chain ?? ''), txHash: String(r.txHash ?? ''), worth: typeof r.valueUsd === 'number' && Number.isFinite(r.valueUsd) ? r.valueUsd.toFixed(2) : '' }))

export const EXPORT_HEADER = COLUMNS.map(([name]) => name)

/** The file. It starts with a byte order mark: without one Excel reads it in the computer's old code page and breaks "São". */
export function ordersCsv(orders: ExportRow[], now: number = Date.now()): string {
  const lines = [EXPORT_HEADER.map(csvCell), ...orders.map((o) => COLUMNS.map(([, of]) => csvCell(of(o, now))))]
  return `\uFEFF${lines.map((cells) => cells.join(',')).join('\r\n')}\r\n`
}

/** The file's name: the day it was made (UTC) and, when older orders were left out, how many of the newest it holds. */
export const exportFilename = (now: Date, cut: boolean): string => `pantessa-orders-${now.toISOString().slice(0, 10)}${cut ? `-newest-${EXPORT_ROWS_MAX}` : ''}.csv`
