import type { Metadata } from 'next'
import Link from 'next/link'
import Footer from '@/components/Footer'
import { pageMeta } from '@/lib/page-meta'
import { MIN_JUDGED } from '@/lib/called-it/gtm'
import { LEADERBOARD_PATH } from '@/lib/called-it/leaders'
import { readLeaders } from '@/lib/called-it/leaderboard'
import { VERDICT_WORDS } from '@/lib/called-it/spec'
import { avatarDataUri } from '../_lib/avatar'
import { LeaderList } from '../_lib/leaders'
import { Eyebrow, MethodBlock } from '../_lib/parts'
import '@/components/called/called-record.css'
import '@/components/called/called-leaders.css'

// /x/leaderboard — THE LEADERBOARD (2026-12-04, Nate: "a leaderboard for our
// scanned twitter people, needs to be its own page"). Every account on the
// public list, one row each across all the markets it is scanned on, ranked
// by score (lib/called-it/leaders: the hit rate, marked down for a short
// record). Accounts with too few judged calls are listed apart and wear no
// score. A row opens the account's own page.
//
// CACHED five minutes, like the read under it (lib/called-it/leaderboard):
// the page is the same for everybody and reads no query and no cookie.
//
// The static segment wins over /x/<handle>, so the X account named
// "leaderboard" has no account page at this address; its records
// (/x/leaderboard/<SYMBOL>) and its plot on a chart are untouched.

export const runtime = 'nodejs'
export const revalidate = 300

const TITLE = 'Leaderboard: which X accounts call the market best · Pantessa'
const DESCRIPTION = 'Every X account scanned on Pantessa, ranked by how its market calls went. Each call is pinned to its day and judged by the price 30 days later. Misses count.'
const IMAGE = { url: '/api/og/called', width: 1200, height: 630, alt: 'Called it on Pantessa: an X handle’s market calls, pinned on the chart.', type: 'image/png' }

export const metadata: Metadata = pageMeta({ path: LEADERBOARD_PATH, title: TITLE, description: DESCRIPTION, images: [IMAGE] })

/** Rows that get the account's picture. The rest wear their initial: the page never waits on X's image host for a long tail. */
const AVATARS = 60

export default async function CalledLeaderboardPage() {
  const board = await readLeaders()
  const rows = [...board.ranked, ...board.unranked]
  const avatars = await Promise.all(rows.map((r, i) => (i < AVATARS ? avatarDataUri(r.avatarUrl) : Promise.resolve(null))))
  const n = board.ranked.length
  return (
    <>
      <main className="xrc xrc--splash xld xld--board" data-xrc="leaderboard" data-ranked={n}>
        <section className="xld-head">
          <div className="xld-head__in">
            <Eyebrow> / Leaderboard</Eyebrow>
            <h1 className="xld-head__title sk-display">Who calls it best.</h1>
            <p className="xld-head__lede">Every X account scanned on Pantessa, ranked by how its market calls went. One row per account, across every market it is scanned on. Misses count the same as hits.</p>
            <div className="xld-head__foot">
              <Link href="/x#plot" className="xrc-go xld-head__go" prefetch={false} data-journey="called_leaders_plot">
                Plot a handle
              </Link>
              {n > 0 && <span className="xld-head__n">{n} ranked</span>}
            </div>
          </div>
        </section>

        <section className="xrc-gallery" aria-label="Ranked accounts">
          {n > 0 ? (
            <LeaderList rows={board.ranked} avatars={avatars.slice(0, n)} journey="called_leader" />
          ) : (
            <p className="xrc-recent__none">{board.failed ? 'The leaderboard did not load just now. Try again in a moment.' : `Nobody is ranked yet. An account needs ${MIN_JUDGED} judged calls. Plot one and it can be the first.`}</p>
          )}
        </section>

        {board.unranked.length > 0 && (
          <section className="xrc-gallery" aria-label="Not ranked yet">
            <div className="xrc-gallery__head">
              <h2 className="xrc-gallery__title">Not ranked yet</h2>
              <p className="xrc-gallery__sub">Scanned, with fewer than {MIN_JUDGED} judged calls so far.</p>
            </div>
            <div className="xld-list--plain">
              <LeaderList rows={board.unranked} avatars={avatars.slice(n)} journey="called_leader_unranked" ranked={false} />
            </div>
          </section>
        )}

        <section className="xrc-how" aria-label="How the score works">
          <div className="xrc-gallery__head">
            <h2 className="xrc-gallery__title">How the score works</h2>
          </div>
          <p className="xld-note">
            The score starts from the hit rate: the calls that read <b>{VERDICT_WORDS.right}</b> out of the calls judged either way, added up across every market the account is scanned on. It is then marked down for a short record, so 3 of 3 does not outrank 15 of 20. In full: the low end of a 95% range on the hit rate, times 100.
          </p>
          <p className="xld-note">
            Calls that read <b>{VERDICT_WORDS.flat}</b> or <b>{VERDICT_WORDS.open}</b> are on the bar and are not judged. An account needs {MIN_JUDGED} judged calls to be ranked. The board is a record of past posts, not a forecast, and it is not advice to follow anyone.
          </p>
          <MethodBlock />
        </section>
      </main>
      <Footer />
    </>
  )
}
