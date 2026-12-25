/**
 * Owner 2026-09-22 on the history map: «why a straight line — he does not
 * move like that». The blue track joined every consecutive pair of points,
 * so a phone that sent nothing for hours drew a ruler across the city, and
 * the red «no data» dash was painted on top of that same blue line. The
 * track now breaks where the data does; only the red dash marks the unknown
 * stretch between the last point before a gap and the first one after it.
 */
export type HistoryPathPoint = { latitude: number; longitude: number; recordedAt: string }
export type HistoryPathGap = { startedAt: string; endedAt: string }

/** A gap or a break takes some of the time between two fixes: nothing may join them. */
export function isGapBetween(earlierMs: number, laterMs: number, gap: { from: number; to: number }): boolean {
  return gap.from < laterMs && gap.to > earlierMs
}

/**
 * The accepted points as runs of the actual track, split at every gap. A lost
 * signal runs from fix to fix, a break by the workday's journal, so the cut is
 * wherever the gap takes any of the time between two points — also where the
 * map's thinned day left out the very point the gap began at.
 */
export function splitHistoryPathAtGaps(
  points: readonly HistoryPathPoint[],
  gaps: readonly HistoryPathGap[],
): Array<Array<[number, number]>> {
  const spans = gaps
    .map((gap) => ({ from: Date.parse(gap.startedAt), to: Date.parse(gap.endedAt) }))
    .filter((span) => Number.isFinite(span.from) && Number.isFinite(span.to))
  const runs: Array<Array<[number, number]>> = []
  let run: Array<[number, number]> = []
  let previous: number | null = null
  for (const point of points) {
    const at = Date.parse(point.recordedAt)
    const from = previous
    if (from !== null && spans.some((span) => isGapBetween(from, at, span))) {
      if (run.length > 1) runs.push(run)
      run = []
    }
    run.push([point.latitude, point.longitude])
    previous = at
  }
  if (run.length > 1) runs.push(run)
  return runs
}

/** One palette for the map and its legend, so the two cannot disagree. */
export const HISTORY_MAP_COLORS = {
  /** The day's line where he drove (owner 2026-11-01: car / on foot on the line itself). */
  track: "#1d4ed8",
  /** Where he walked: the same line, green and dotted. */
  walk: "#0d8a4a",
  gap: "#dc2626",
  plan: "#7c3aed",
  stop: "#f59e0b",
  visit: "#10b981",
  current: "#fb923c",
  /** The GPS fixes joined straight, drawn thin under the road-matched track. */
  raw: "#94a3b8",
} as const
