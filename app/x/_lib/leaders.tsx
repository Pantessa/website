// The leaderboard's rows, as /x/leaderboard and the "Top scores" strip on /x
// both draw them (2026-12-04). Server components, no script.
//
// One row is one account: its place, who it is, the markets it is scanned
// on, its whole tally as the kit's bar, `N of M judged calls`, and the score.
// The score never stands without the judged count beside it, and a verdict's
// colour belongs to the bar alone: the score is set in the page's ink, since
// green here means a market went up or a call was right, never "a high number".
import Link from 'next/link'
import ScoreBar from '@/components/sleek/ScoreBar'
import { VERDICT_WORDS } from '@/lib/called-it/spec'
import { cleanLine, fmtCount } from '@/lib/called-it/card-layout'
import { leaderHref, type LeaderRow } from '@/lib/called-it/leaders'
import { Avatar } from './parts'

/** Markets named on a row before "+N". */
const MARKETS_SHOWN = 3

function marketsWords(row: LeaderRow): string {
  const shown = row.markets.slice(0, MARKETS_SHOWN).map((m) => m.symbol)
  const more = row.markets.length - shown.length
  return more > 0 ? `${shown.join(' · ')} +${more}` : shown.join(' · ')
}

function spoken(row: LeaderRow): string {
  const who = `@${row.handle}`
  if (row.score === null) return `${who}: ${row.tally.total} ${row.tally.total === 1 ? 'call' : 'calls'}, not ranked yet`
  return `Number ${row.rank}: ${who}, score ${row.score}, ${row.hitRate}`
}

export function LeaderItem({ row, avatar, journey }: { row: LeaderRow; avatar: string | null; journey: string }) {
  const named = row.name && row.name.trim().toLowerCase() !== row.handle
  return (
    <li className="xld-row">
      <Link href={leaderHref(row.handle)} className="xld-row__link" prefetch={false} data-journey={journey} aria-label={spoken(row)}>
        <span className="xld-rank">{row.rank ?? '·'}</span>
        <span className="xrc-who xld-who">
          <Avatar uri={avatar} name={row.name} handle={row.handle} size="sm" />
          <span className="xrc-who__text">
            <span className="xrc-who__name">
              <bdi className="xld-who__n">{named ? cleanLine(row.name ?? '', 32) : `@${row.handle}`}</bdi>
              {row.verified && <span className="xrc-who__verified">Verified</span>}
            </span>
            <span className="xrc-who__handle">
              {named ? <span className="xrc-who__part">@{row.handle}</span> : null}
              {named && row.followers ? ' · ' : null}
              {row.followers ? <span className="xrc-who__part">{fmtCount(row.followers)} followers</span> : null}
            </span>
          </span>
        </span>
        <span className="xld-mkts">{marketsWords(row)}</span>
        <span className="xld-bar">
          <ScoreBar counts={row.tally} words={VERDICT_WORDS} bare />
        </span>
        <span className="xld-rate">{row.hitRate ?? `${row.tally.total} ${row.tally.total === 1 ? 'call' : 'calls'}`}</span>
        <span className="xld-score">
          {row.score === null ? (
            <span className="xld-score__none">not ranked yet</span>
          ) : (
            <>
              <b>{row.score}</b>
              <span>score</span>
            </>
          )}
        </span>
      </Link>
    </li>
  )
}

export function LeaderList({ rows, avatars, journey, ranked = true }: { rows: readonly LeaderRow[]; avatars: readonly (string | null)[]; journey: string; ranked?: boolean }) {
  const Tag = ranked ? 'ol' : 'ul'
  return (
    <Tag className="xld-list">
      {rows.map((r, i) => (
        <LeaderItem key={r.handle} row={r} avatar={avatars[i] ?? null} journey={journey} />
      ))}
    </Tag>
  )
}
