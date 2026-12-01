// Dashboard · Growth · SEO — is Google indexing our pages? (admin-only; squad seo, lane watch).
// The data is admin-gated server-side (GET /api/admin/seo); the dashboard layout sends a
// signed-out visitor home. Nothing on this page writes to Google.
import type { Metadata } from 'next'
import SeoWatch from './SeoWatch'

export const metadata: Metadata = { title: 'SEO', robots: { index: false, follow: false } }

export default function SeoPage() {
  return <SeoWatch />
}
