/**
 * Who gets a place on a KPI Arena board and what the percent is made of. One rule for every department (owner, 2026-12-29:
 * «Построю экран по макету и исправлю подсчёт»). Until then a person with nothing to measure was «0 %, critical», one task
 * done in time stood above forty-eight of fifty, and work long overdue lowered nothing.
 *
 *  - nothing to measure is not zero: such a person waits beside the board with the reason (`waiting`);
 *  - a share of fewer than RANK_FROM pieces of work gives no place yet;
 *  - work that is late and still open counts as not done in time;
 *  - the same percent is the same place, whoever comes first in the alphabet;
 *  - a part that was not asked of a person (no photos this month) has no weight for them.
 */
import { round1, statusFromAttainment, type LeaderboardBoard, type LeaderboardPeriod, type NormalizedAgent, type ScorePart, type StatusThresholds, type WaitingAgent } from "./types"

export interface BoardPerson { id: string; name: string; avatar: string | null }

/** A day has little work by its nature: the first piece counts. */
export const rankFrom = (period: LeaderboardPeriod) => (period === "day" ? 1 : 3)

export const share = (key: string, done: number, total: number): ScorePart => ({ key, done, total, pct: total > 0 ? round1((done / total) * 100) : null, format: "count" })

/** The parts by weight; one that was not asked has none. Null — nothing was asked at all. */
export function weighed(parts: ReadonlyArray<{ part: ScorePart; weight: number }>): number | null {
  const asked = parts.filter(({ part, weight }) => part.pct !== null && weight > 0)
  const sum = asked.reduce((all, { weight }) => all + weight, 0)
  return sum > 0 ? round1(asked.reduce((all, { part, weight }) => all + part.pct! * weight, 0) / sum) : null
}

export interface Scored extends Omit<NormalizedAgent, "rank" | "status"> { status?: NormalizedAgent["status"] }

export function board(scored: ReadonlyArray<Scored>, waiting: WaitingAgent[], thresholds: StatusThresholds): LeaderboardBoard {
  let place = 0, shown = NaN
  const agents = [...scored]
    .sort((a, b) => b.attainmentPct - a.attainmentPct || b.volume - a.volume || a.name.localeCompare(b.name))
    .map((one, index): NormalizedAgent => {
      // Two people whose percent reads the same stand together; the next one keeps their own number: 1, 1, 3.
      if (Math.round(one.attainmentPct) !== shown) { place = index + 1; shown = Math.round(one.attainmentPct) }
      return { ...one, rank: place, status: one.status ?? statusFromAttainment(one.attainmentPct, thresholds) }
    })
  return { agents, waiting: [...waiting].sort((a, b) => a.name.localeCompare(b.name)) }
}
