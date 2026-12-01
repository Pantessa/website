import type { MetadataRoute } from 'next'
import { indexableUrls } from '@/lib/seo-urls'

// The sitemap re-renders hourly: house links retire, creator pages get
// claimed, posts publish — none of that should wait for a deploy.
export const revalidate = 3600

// The list itself lives in lib/seo-urls (indexableUrls): ONE set, read by
// this route, scripts/indexnow-submit.ts, the SEO audit and the harness.
// Every URL in it answers 200, is self-canonical and indexable
// (scripts/seo-crawl-pins.ts fetches them all from a local `next start`).
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return indexableUrls()
}
