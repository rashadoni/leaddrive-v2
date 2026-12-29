/**
 * The days right before a report's period, as many as it has: what the page
 * compares each figure with. Plain date keys (YYYY-MM-DD), no timezone — the
 * API turns them into the organization's days.
 */
export function previousRangeKeys(from: string, to: string): { from: string; to: string } {
  const day = 86_400_000
  const start = Date.parse(`${from}T00:00:00Z`)
  const length = Math.round((Date.parse(`${to}T00:00:00Z`) - start) / day) + 1
  const key = (time: number) => new Date(time).toISOString().slice(0, 10)
  return { from: key(start - length * day), to: key(start - day) }
}

/**
 * What «this week» and «this month» are compared with: the same days of the week or the month before. On Monday
 * «this week» is one day, and the one day right before it is Sunday, when nobody works — every figure said
 * «keçən dövrdə 0 idi» (audit 2026-12-28). Other periods keep the days right before (`previousRangeKeys`).
 */
export function comparedRangeKeys(from: string, to: string, preset: string | null): { from: string; to: string } {
  const day = 86_400_000
  const key = (time: number) => new Date(time).toISOString().slice(0, 10)
  if (preset === "week") {
    return { from: key(Date.parse(`${from}T00:00:00Z`) - 7 * day), to: key(Date.parse(`${to}T00:00:00Z`) - 7 * day) }
  }
  if (preset === "month") {
    const [year, month] = from.split("-").map(Number)
    const lastOfPrevious = new Date(Date.UTC(year, month - 1, 0)).getUTCDate()
    const previous = `${new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7)}`
    const toDay = Math.min(Number(to.slice(8, 10)), lastOfPrevious)
    return { from: `${previous}-01`, to: `${previous}-${String(toDay).padStart(2, "0")}` }
  }
  return previousRangeKeys(from, to)
}
