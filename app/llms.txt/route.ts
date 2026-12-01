import { llmsText } from './llms'

// /llms.txt (llmstxt.org): a short, plain map of the site for AI crawlers and
// assistants, built in ./llms from the copy the public pages already carry.
export const dynamic = 'force-static'

export function GET(): Response {
  return new Response(llmsText(), {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  })
}
