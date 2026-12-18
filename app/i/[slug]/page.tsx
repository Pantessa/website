import type { Metadata } from 'next'
import { TITLE_MAX, clip, pageMeta } from '@/lib/page-meta'
import { notFound } from 'next/navigation'
import { headers } from 'next/headers'
import prisma from '@/lib/db'
import { brandFromRow } from '@/lib/brand-denylist'
import { INTENT_SLUG_RE, linkLifecycle, type LinkLifecycle } from '@/lib/intent-links'
import LinkRetired from '@/components/LinkRetired'
import { outboundHoldCopy, outboundToThirdParty } from '@/lib/content-origin'
import { COUNTED_TURN_WHERE } from '@/lib/value-origin'
import { notifyEligible } from '@/lib/broker-webhook'
import { originLine, readOrigin } from '@/lib/broker-origin'
import { MANDATE_KIND_LABELS, type MandateKind } from '@/lib/roster-client'
import IntentRuntime from '@/components/IntentRuntime'
import { getSessionAddress } from '@/lib/auth'
import { inAppBrowserOf } from '@/lib/inapp-browser'
import { linkBuyOf } from '@/lib/link-pay/buy'

// /i/<slug> — an intent link's runtime. The link row carries the ASK (a
// sentence, sanitized at mint) + the composed MCP set + an optional
// mint-time redirect. "Connect & build" is the consent: once a wallet is
// connected the ask runs through the chat machinery immediately — scan,
// plan, guarded build — and the wallet signs or nothing happens.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ slug: string }> }

type LinkRow = NonNullable<Awaited<ReturnType<typeof prisma.intentLink.findUnique>>>
type LinkLookup = { link: LinkRow; state: 'live' } | { link: null; state: Exclude<LinkLifecycle, 'live'> } | null

/** The row + its lifecycle. null = no such link (a true 404). A retired
 *  link (revoked / expired / capped — one rule, linkLifecycle, shared with
 *  the OG card) comes back with its STATE and no row: the page explains
 *  which way it went instead of a bare framework 404, and never re-shows
 *  the ask a creator may have retracted on purpose. Sign cap: SERVER-TRUTH
 *  signs only (guardrail-priced embed_turns) — client-reported funnel
 *  events can neither burn nor extend the cap. */
async function getLink(slug: string): Promise<LinkLookup> {
  if (!INTENT_SLUG_RE.test(slug)) return null
  try {
    const l = await prisma.intentLink.findUnique({ where: { id: slug } })
    if (!l) return null
    // Sign cap: SERVER-TRUTH signs only (guardrail-priced embed_turns) —
    // client-reported funnel events can neither burn nor extend the cap, and
    // (S-2) neither can a signed beacon whose receipt the verifier refused —
    // a stranger could otherwise exhaust a link's cap with spoofed hashes.
    const signs = l.maxSigns !== null ? await prisma.embedTurn.count({ where: { intentLinkSlug: slug, outcome: 'signed', ...COUNTED_TURN_WHERE } }) : 0
    const state = linkLifecycle(l, signs)
    return state === 'live' ? { link: l, state } : { link: null, state }
  } catch {
    return null
  }
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params
  const found = await getLink(slug)
  if (!found) return { title: 'Intent link · Pantessa', robots: { index: false, follow: false } }
  if (!found.link) return { title: 'This link is no longer live · Pantessa', robots: { index: false, follow: false } }
  const link = found.link
  const title = `${clip(link.ask, TITLE_MAX - ' · Pantessa'.length)} · Pantessa`
  const description =
    'One tap from ask to signed. Pantessa turns this ask into checked transactions, and your own wallet is the only thing that can sign them.'
  // House links (creator-less seeds, the asks the landing sends strangers
  // to) are first-party product pages and ride the sitemap; a creator's
  // link is theirs to share and stays out of the index (v1 default kept).
  const house = link.creator === null
  // A house link is indexed under its own address; a creator's keeps its noindex, nofollow.
  if (house) return pageMeta({ path: `/i/${encodeURIComponent(slug)}`, title, description })
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, siteName: 'Pantessa', type: 'website' },
    twitter: { card: 'summary_large_image', title, description },
  }
}

/** U2 — the closed loop, named on the receipt. When this link is DESK-BOUND
 *  (a broker intent minted it) or addressed (M5 senderLabel), the sender
 *  learns about the signature: via the M3 webhook when a callback is bound
 *  (push), else via broker_status server truth (feed). The runtime shows the
 *  honest variant after signing; only a label + mode cross the wire — never
 *  the callback URL. */
async function getNotify(link: { id: string; senderLabel: string | null; agent: string | null }) {
  try {
    const intent = await prisma.brokerIntent.findFirst({
      where: { linkSlug: link.id },
      select: { callbackUrl: true, agent: true, isInternal: true, origin: true },
    })
    const label = link.senderLabel ?? intent?.agent ?? link.agent
    if (!intent && !link.senderLabel) return null
    // PROVENANCE (lib/broker-origin): the agent's own claim of what it read
    // before it asked — worded for the page, never a link, never a factor.
    const origin = readOrigin(intent?.origin)
    const provenance = origin ? originLine(origin) : null
    // Stamped intents never notify (R2) — the push claim rides the same
    // rule as the webhook itself (lib/broker-webhook notifyEligible).
    return { label: label ?? 'The agent that sent this', push: notifyEligible(intent), provenance }
  } catch {
    return null
  }
}

/** THE ROSTER (R2): a proposal from a HIRED agent wears its mandate on the
 *  runtime header — kind + the canonical (grammar-constrained) sentence +
 *  the cap the wallet consented to. DB-stored text only, never a query
 *  param (threat T2). */
async function getRosterBadge(rosterSlotId: string | null) {
  if (!rosterSlotId) return null
  try {
    const slot = await prisma.rosterSlot.findUnique({
      where: { id: rosterSlotId },
      select: { mandateText: true, mandateKind: true, capUsd: true },
    })
    if (!slot) return null
    return {
      label: MANDATE_KIND_LABELS[slot.mandateKind as MandateKind] ?? slot.mandateKind,
      mandate: slot.mandateText.slice(0, 120),
      capUsd: slot.capUsd,
    }
  } catch {
    return null
  }
}

/** The creator's white-label brand (creator_handles) — the splash wears it,
 *  powered by Pantessa. House links (creator=null) stay pure Pantessa. */
async function getBrand(creator: string | null): Promise<{ brand: ReturnType<typeof brandFromRow>; handle: string | null }> {
  if (!creator) return { brand: null, handle: null }
  try {
    const row = await prisma.creatorHandle.findUnique({ where: { creator } })
    // (rule 7: a denied third-party brand renders as house — lib/brand-denylist)
    // The claimed handle rides too: the eyebrow says WHOSE (From @handle),
    // mirroring the OG card, without any brand scan.
    return { brand: brandFromRow(row), handle: row?.handle ?? null }
  } catch {
    return { brand: null, handle: null }
  }
}

export default async function IntentLinkPage({ params }: Params) {
  const { slug } = await params
  const found = await getLink(slug)
  if (!found) notFound()
  if (!found.link) return <LinkRetired state={found.state} />
  const link = found.link
  const { brand, handle: creatorHandle } = await getBrand(link.creator)
  const notify = await getNotify(link)
  const roster = await getRosterBadge(link.rosterSlotId)
  // A/B: one phrasing per visit, picked server-side (index 0 = the base
  // ask). The chosen phrasing IS the ask for this visit — every runtime
  // gate (transfer shape included) applies to what's actually shown — and
  // the funnel events carry the index so the creator sees which phrasing
  // converts. Metadata above stays on the base ask (stable OG card).
  const phrasings = [link.ask, ...link.variants]
  const variant = Math.floor(Math.random() * phrasings.length)
  // The creator previewing their own link: a session peek (never a
  // signature) so the page can say so — their visits don't count in the
  // funnel (events route) and the copy shouldn't sell them their own call.
  const viewer = link.creator ? await getSessionAddress().catch(() => null) : null
  const ownLink = !!viewer && !!link.creator && viewer.toLowerCase() === link.creator.toLowerCase()
  // Content-origin fence (SECURITY-AUDIT §E5), decided SERVER-SIDE: the row's
  // mint-time stamp OR a fresh read of the phrasing actually shown (legacy
  // rows, A/B variants). A held link PREFILLS — the visitor presses send.
  // The browser this link opened in (mobile-onboarding squad): a tweet or a
  // DM opens /i inside the app's OWN browser, where a wallet app can't be
  // launched at all. Read from the request UA so the escape line is in the
  // server HTML (the client re-derives the same verdict).
  const browser = inAppBrowserOf((await headers()).get('user-agent'))
  const shownVerdict = outboundToThirdParty(phrasings[variant])
  const prefillOnly = link.outboundThirdParty || shownVerdict.outbound
  const holdCopy = prefillOnly ? outboundHoldCopy(shownVerdict.outbound ? shownVerdict : { outbound: true, reasons: ['transfer-target'] }) : ''
  return (
    <IntentRuntime
      slug={link.id}
      ask={phrasings[variant]}
      prefillOnly={prefillOnly}
      // A dollar buy on Base, by the stored row (lib/link-pay/buy): a connected wallet is shown the ways it can pay.
      // Only the verdict crosses to the page; the plan is the server's (POST /api/intent-links/<slug>/ways).
      waysToPay={!prefillOnly && linkBuyOf(link) !== null}
      holdCopy={holdCopy}
      variant={variant}
      mcps={link.mcps ?? ''}
      agent={link.agent ?? ''}
      redirectUrl={link.redirectUrl ?? ''}
      hasCreator={!!link.creator}
      creatorHandle={creatorHandle}
      restricted={link.allowWallets.length > 0}
      brand={brand}
      notify={notify}
      provenance={notify?.provenance ?? null}
      roster={roster}
      recipient={link.recipient ?? null}
      ownLink={ownLink}
      browser={browser}
    />
  )
}
