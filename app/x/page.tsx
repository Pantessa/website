import type { Metadata } from 'next'
import { pageMeta } from '@/lib/page-meta'
import Footer from '@/components/Footer'
import HandleDoor from '@/components/called/HandleDoor'
import VerifyWithX from '@/components/called/VerifyWithX'
import Link from 'next/link'
import { JUDGE_DAYS, SCAN_WINDOW_DAYS } from '@/lib/called-it/spec'
import { LEADERBOARD_PATH, TOP_SHOWN } from '@/lib/called-it/leaders'
import { readLeaders } from '@/lib/called-it/leaderboard'
import { avatarDataUri } from './_lib/avatar'
import { featuredOf, readSummaries } from './_lib/featured'
import { LeaderList } from './_lib/leaders'
import { readPlotted } from './_lib/plotted'
import { Eyebrow, MethodBlock, Schematic } from './_lib/parts'
import { Featured, Tile } from './_lib/splash'
import '@/components/called/called-record.css'
import '@/components/called/called-leaders.css'

// /x — THE SPLASH (2026-11-12; it was lane RECORD's plain door). A hero that
// asks the question and shows a REAL record beside the door, then the
// accounts already scanned as tiles a visitor can open at once (no scan, no
// cost), then the eight best scores with the way to the whole leaderboard
// (2026-12-04; lib/called-it/leaders, drawn only when somebody is ranked),
// then how a call is judged.
//
// FLAT (2026-11-16, Nate: "flat no drop shadows, clean elegant modern,
// minimalist"): no card, no shadow, no gradient, no backdrop. The page is a
// ruled sheet: hairlines and type, the door is one line to write on, and the
// scanned accounts sit in a ruled grid. The styles are the `.xrc--splash`
// block of called-record.css.
//
// CACHED, ON PURPOSE (a minute): the page is the same for everybody. It reads
// no query and no cookie; the door and "Verify with X" are client pieces that
// find out who is here by themselves. The list is the public one
// (lib/called-it/store listPlotted through _lib/plotted: finished scans with
// at least one call, internal runs never listed). When the store does not
// answer, the page still renders, with the door, and says the list did not
// load.

export const runtime = 'nodejs'
export const revalidate = 60

const TITLE = 'Crypto calls track record for any X account · Pantessa'
const DESCRIPTION = `Type any X handle. Pantessa reads a year of their posts, pins each market call to its day and checks the price ${JUDGE_DAYS} days later. Misses count too.`
const IMAGE = { url: '/api/og/called', width: 1200, height: 630, alt: `See who actually called it. Type any X handle: a year of posts is read, each market call is pinned to its day and judged on the price ${JUDGE_DAYS} days later.`, type: 'image/png' }

export const metadata: Metadata = pageMeta({ path: '/x', title: TITLE, description: DESCRIPTION, images: [IMAGE] })

const LIST_ROWS = 12
/** A phone shows this many scanned accounts before "Show all" (two columns show four, a desk six: the sheet's rules). A fold that would hide fewer than three is never drawn: the sheet shows them all instead. */
const TILES_SHOWN = 3
const TILES_FOLD_MIN = 3

export default async function CalledDoorPage() {
  const [list, leaders] = await Promise.all([readPlotted({ limit: LIST_ROWS }), readLeaders()])
  const summaries = await readSummaries(list.rows)
  const top = leaders.ranked.slice(0, TOP_SHOWN)
  const [avatars, topAvatars] = await Promise.all([Promise.all(summaries.map((s) => avatarDataUri(s.avatarUrl))), Promise.all(top.map((r) => avatarDataUri(r.avatarUrl)))])
  const featured = featuredOf(summaries)
  const featuredAvatar = featured ? avatars[summaries.indexOf(featured)] : null
  const now = Date.now()
  return (
    <>
      <main className="xrc xrc--splash" data-xrc="door" data-plots={summaries.length}>
        <section className="xrc-hero">
          <div className="xrc-hero__in">
            <div className="xrc-hero__say">
              <Eyebrow />
              <h1 className="xrc-hero__title sk-display">See who actually called it.</h1>
              <p className="xrc-hero__lede">
                Type any X handle. Pantessa reads a year of their posts, pins every market call to the day it was posted, and checks it against the price {JUDGE_DAYS} days later.
              </p>
              <div className="xrc-hero__door" id="plot">
                <HandleDoor variant="page" />
              </div>
              <div className="xrc-hero__you">
                <span>Is it your account? Your own record says Verified.</span>
                <VerifyWithX className="xva-flat" />
              </div>
            </div>
            <div className="xrc-hero__show">{featured ? <Featured summary={featured} avatar={featuredAvatar} /> : <Schematic />}</div>
          </div>
        </section>

        <section className="xrc-gallery" aria-label="Recently scanned">
          <div className="xrc-gallery__head">
            <h2 className="xrc-gallery__title">Recently scanned</h2>
            <p className="xrc-gallery__sub">Already read and judged. Open one: no scan, no wait.</p>
            {summaries.length > 0 && <span className="xrc-gallery__n">{summaries.length} {summaries.length === 1 ? 'record' : 'records'}</span>}
          </div>
          {summaries.length > 0 ? (
            <>
              {/* The list is capped: the first few are shown, the rest are in the page behind one press (a checkbox and its label, no script). */}
              {summaries.length >= TILES_SHOWN + TILES_FOLD_MIN && <input type="checkbox" id="xrc-all-tiles" className="xrc-tiles__toggle" aria-label={`Show all ${summaries.length} scanned accounts`} data-journey="called_door_show_all" />}
              <ul className="xrc-tiles">
                {summaries.map((s, i) => (
                  <li key={`${s.handle}:${s.symbol}`}>
                    <Tile summary={s} avatar={avatars[i]} now={now} />
                  </li>
                ))}
              </ul>
              {summaries.length >= TILES_SHOWN + TILES_FOLD_MIN && (
                <label htmlFor="xrc-all-tiles" className="xrc-tiles__more" aria-hidden>
                  <span className="xrc-tiles__more-open">Show all {summaries.length}</span>
                  <span className="xrc-tiles__more-shut">Show fewer</span>
                </label>
              )}
            </>
          ) : (
            <p className="xrc-recent__none">{list.failed ? 'The list did not load just now. The door still works: type a handle.' : 'Nobody has scanned an account here yet. Plot one and it is the first on this list.'}</p>
          )}
        </section>

        {top.length > 0 && (
          <section className="xrc-gallery xld xld--top" aria-label="Top scores">
            <div className="xrc-gallery__head">
              <h2 className="xrc-gallery__title">Top scores</h2>
              <p className="xrc-gallery__sub">The best records so far, across every market scanned. Misses count.</p>
              <Link href={LEADERBOARD_PATH} className="xrc-go xld-top__go" prefetch={false} data-journey="called_door_leaderboard">
                Full leaderboard
              </Link>
            </div>
            <LeaderList rows={top} avatars={topAvatars} journey="called_door_leader" />
          </section>
        )}

        <section className="xrc-how" aria-label="How it works">
          <div className="xrc-gallery__head">
            <h2 className="xrc-gallery__title">How it works</h2>
          </div>
          <ol className="xrc-steps">
            <li>
              <h3>Type a handle</h3>
              <p>Any public X account, on any market Pantessa charts. A record somebody already scanned opens at once.</p>
            </li>
            <li>
              <h3>A year of posts is read</h3>
              <p>Up to {SCAN_WINDOW_DAYS} days back, only the posts that name the market. A post counts as a call when it says where the price goes or tells people what to do.</p>
            </li>
            <li>
              <h3>Every call is judged the same way</h3>
              <p>The close on the day it was posted against the close {JUDGE_DAYS} days later. Hits and misses are both on the chart, and every call is counted.</p>
            </li>
          </ol>
          <MethodBlock />
        </section>
      </main>
      <Footer />
    </>
  )
}
