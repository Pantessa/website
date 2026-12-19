import { readyPages } from '@/lib/docs'
import { FEED_NOTE, HOME_DESCRIPTION, SPLASH } from '@/lib/markets-copy'
import { SITE_URL as SITE } from '@/lib/site-url'
import { DESK_DESCRIPTION, DESK_MCP_URL, DESK_PATH } from '@/app/desk/copy'
import { CHECKOUT_DESCRIPTION, CHECKOUT_INSTALL_PATH, CHECKOUT_PATH, CHECKOUT_RULES } from '@/app/checkout/copy'

// The words of /llms.txt (route.ts serves them). Every sentence is one the
// public pages already say: the markets copy (lib/markets-copy) and the docs
// registry's own titles and descriptions (lib/docs readyPages). Nothing here
// is written for this file alone, so it can never say more than the site does.
// The agents section reads /desk's own copy file (app/desk/copy.ts), and the
// Checkout section reads /checkout's (app/checkout/copy.ts).

const line = (title: string, path: string, note?: string) => `- [${title}](${path === '/' ? SITE : `${SITE}${path}`})${note ? `: ${note}` : ''}`

export function llmsText(): string {
  const docs = readyPages()
  const proofs = SPLASH.proofs.map((p) => `${p.lead} ${p.rest}`).join(' ')
  return [
    '# Pantessa',
    '',
    `> ${SPLASH.h1} ${HOME_DESCRIPTION}`,
    '',
    proofs,
    '',
    '## Markets',
    '',
    line('Markets', '/', SPLASH.sub),
    line(`A market's page, e.g. ${SPLASH.chartSymbol}`, `/t/${SPLASH.chartSymbol}`, 'one page per chartable symbol at /t/<SYMBOL>: the live chart, and every chart is the order form'),
    line('Compare', '/compare'),
    line('Called it', '/x', docs.find((p) => p.slug === 'called-it')?.description),
    line('Community', '/community'),
    line('Links', '/links'),
    line('Pricing', '/pricing'),
    line('The story', '/story', SPLASH.storyDescription),
    '',
    `Where the candles come from: ${FEED_NOTE}`,
    '',
    '## Checkout: take a payment',
    '',
    line('Pantessa Checkout', CHECKOUT_PATH, CHECKOUT_DESCRIPTION),
    line('Checkout reference', '/docs/checkout', docs.find((p) => p.slug === 'checkout')?.description),
    line('Install file for coding assistants', CHECKOUT_INSTALL_PATH, 'The whole instruction for adding Checkout to a project, as plain text. Hand it to any coding assistant.'),
    ...CHECKOUT_RULES.map(([lead, rest]) => `- ${lead} ${rest}`),
    '',
    '## For agents',
    '',
    line('What an AI model can check about Pantessa', '/docs/for-agents', docs.find((p) => p.slug === 'for-agents')?.description),
    line('Agent desk', DESK_PATH, DESK_DESCRIPTION),
    `- MCP server (Streamable HTTP, no key): ${DESK_MCP_URL}. Call the tool broker_capabilities first: it lists every tool and the rules.`,
    `- Server card: ${DESK_MCP_URL}/server-card`,
    '',
    '## Docs',
    '',
    ...docs.filter((p) => p.group !== 'legal').map((p) => line(p.seoTitle, p.slug ? `/docs/${p.slug}` : '/docs', p.description)),
    '',
    '## Optional',
    '',
    ...docs.filter((p) => p.group === 'legal').map((p) => line(p.seoTitle, `/docs/${p.slug}`)),
    line('Blog', '/blog'),
    line('Formerly Yeetful: the rebrand note', '/rebrand'),
    line('Sitemap', '/sitemap.xml', 'every page the site asks to be indexed'),
    '',
  ].join('\n')
}
