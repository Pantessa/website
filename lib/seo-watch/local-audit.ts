// The last local SEO audit's summary, read from disk with no database
// (squad seo, lane watch, 2026-11-30). scripts/seo-audit.mjs writes
// node_modules/.cache/seo-watch/latest-audit.json on every run; a local
// `next start` in the same checkout shows it on /dashboard/admin/seo. On
// Vercel the file does not exist and the page says so.
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export interface LocalAuditSummary {
  base: string
  generatedAt: string
  audited: number
  reportDir: string | null
  sitemap: { urls: number; lastmod: number }
  summary: Record<string, number | null>
  duplicateTitles: Array<{ value: string; urls: string[] }>
  hard: Array<{ url: string; problems: string[] }>
}

export const LOCAL_AUDIT_FILE = ['node_modules', '.cache', 'seo-watch', 'latest-audit.json'] as const

export async function readLocalAudit(): Promise<LocalAuditSummary | null> {
  try {
    const file = path.join(/* turbopackIgnore: true */ process.cwd(), ...LOCAL_AUDIT_FILE)
    const j = JSON.parse(await readFile(file, 'utf8')) as Partial<LocalAuditSummary>
    if (!j || typeof j !== 'object' || !j.summary || !j.generatedAt) return null
    return {
      base: String(j.base ?? ''),
      generatedAt: String(j.generatedAt),
      audited: Number(j.audited ?? 0),
      // The folder name only: a full path would print the machine's user dir on the page.
      reportDir: j.reportDir ? path.basename(String(j.reportDir)) : null,
      sitemap: { urls: Number(j.sitemap?.urls ?? 0), lastmod: Number(j.sitemap?.lastmod ?? 0) },
      summary: j.summary,
      duplicateTitles: Array.isArray(j.duplicateTitles) ? j.duplicateTitles.slice(0, 20) : [],
      hard: Array.isArray(j.hard) ? j.hard.slice(0, 50) : [],
    }
  } catch {
    return null
  }
}
