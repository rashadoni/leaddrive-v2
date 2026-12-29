/**
 * What the agent card says about the person's day and week (audit 2026-12-28: the card was only a client-assignment
 * tool — no today, plan, visits or last GPS, which is what a manager opens it for).
 *
 * Pure: it reads the answer of `/api/v1/mtm/week?agentId=…&days=7` — the same week the Panel shows for one
 * employee — and counts nothing of its own.
 */

export type AgentDayState = "ACTIVE" | "PAUSED" | "CLOSED" | "NOT_STARTED"

export interface AgentTodaySummary {
  today: {
    date: string
    state: AgentDayState
    startedAt: string | null
    completedAt: string | null
    workedSeconds: number | null
    plannedStops: number
    actualStops: number
    visits: number
    unplannedVisits: number
  } | null
  week: { visits: number; plannedStops: number; actualStops: number; workedDays: number; daysSoFar: number }
  lastPosition: { recordedAt: string; freshness: string } | null
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {})
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0)
const text = (value: unknown) => (typeof value === "string" && value ? value : null)
const STATES: readonly AgentDayState[] = ["ACTIVE", "PAUSED", "CLOSED", "NOT_STARTED"]

/** The card's figures, or null when the answer is not a week. */
export function agentTodaySummary(answer: unknown): AgentTodaySummary | null {
  const envelope = record(answer)
  if (envelope.success !== true) return null
  const data = record(envelope.data)
  if (!Array.isArray(data.days)) return null
  const todayKey = text(data.today)
  const days = data.days.map((raw) => {
    const day = record(raw)
    const summary = record(day.summary)
    const workday = record(day.workday)
    const state = STATES.includes(workday.state as AgentDayState) ? workday.state as AgentDayState : "NOT_STARTED"
    return {
      date: text(day.date) ?? "",
      isToday: day.isToday === true || (todayKey !== null && day.date === todayKey),
      state,
      startedAt: text(workday.startedAt),
      completedAt: text(workday.completedAt),
      workedSeconds: typeof workday.workedSeconds === "number" ? workday.workedSeconds : null,
      plannedStops: count(summary.plannedStops),
      actualStops: count(summary.actualStops),
      visits: count(summary.visits),
      unplannedVisits: count(summary.unplannedVisits),
    }
  })
  // The week so far: a day after today has not happened yet.
  const soFar = days.filter((day) => todayKey === null || day.date <= todayKey)
  const today = days.find((day) => day.isToday) ?? null
  const gps = record(data.gps)
  const recordedAt = text(gps.recordedAt)
  return {
    today: today ? {
      date: today.date, state: today.state, startedAt: today.startedAt, completedAt: today.completedAt,
      workedSeconds: today.workedSeconds, plannedStops: today.plannedStops, actualStops: today.actualStops,
      visits: today.visits, unplannedVisits: today.unplannedVisits,
    } : null,
    week: {
      visits: soFar.reduce((sum, day) => sum + day.visits, 0),
      plannedStops: soFar.reduce((sum, day) => sum + day.plannedStops, 0),
      actualStops: soFar.reduce((sum, day) => sum + day.actualStops, 0),
      workedDays: soFar.filter((day) => day.startedAt !== null).length,
      daysSoFar: soFar.length,
    },
    lastPosition: recordedAt ? { recordedAt, freshness: text(gps.freshness) ?? "UNKNOWN" } : null,
  }
}
