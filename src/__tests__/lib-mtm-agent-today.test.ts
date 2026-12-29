import { describe, expect, it } from "vitest"
import { agentTodaySummary } from "@/lib/mtm/agent-today"

// Audit 2026-12-28: the agent card showed no today, plan, visits or last GPS. It reads the Panel's own week.
const day = (date: string, summary: Record<string, number>, workday: Record<string, unknown> = { state: "NOT_STARTED", startedAt: null }) => ({
  date, isToday: false, summary, workday,
})

describe("agentTodaySummary", () => {
  it("takes today's day, the week so far and the last position from the week answer", () => {
    const summary = agentTodaySummary({
      success: true,
      data: {
        today: "2026-12-29",
        days: [
          day("2026-12-28", { plannedStops: 9, actualStops: 9, visits: 10, unplannedVisits: 1 }, { state: "CLOSED", startedAt: "2026-12-28T05:10:00Z", completedAt: "2026-12-28T14:00:00Z" }),
          { ...day("2026-12-29", { plannedStops: 8, actualStops: 3, visits: 4, unplannedVisits: 1 }, { state: "ACTIVE", startedAt: "2026-12-29T05:05:00Z", completedAt: null, workedSeconds: 7200 }), isToday: true },
          day("2026-12-30", { plannedStops: 7, actualStops: 0, visits: 0 }),
        ],
        gps: { recordedAt: "2026-12-29T08:00:00Z", freshness: "ONLINE" },
      },
    })
    expect(summary?.today).toMatchObject({ state: "ACTIVE", plannedStops: 8, actualStops: 3, visits: 4, unplannedVisits: 1, startedAt: "2026-12-29T05:05:00Z" })
    // Tomorrow's planned stops are not «planned so far».
    expect(summary?.week).toEqual({ visits: 14, plannedStops: 17, actualStops: 12, workedDays: 2, daysSoFar: 2 })
    expect(summary?.lastPosition).toEqual({ recordedAt: "2026-12-29T08:00:00Z", freshness: "ONLINE" })
  })

  it("is null for a refusal, and a week without today has no day", () => {
    expect(agentTodaySummary({ success: false, error: "MTM_FIELD_SCOPE_REQUIRED" })).toBeNull()
    expect(agentTodaySummary({ success: true, data: { today: "2027-01-10", days: [day("2026-12-28", { visits: 2 })], gps: null } })).toMatchObject({ today: null, lastPosition: null })
  })
})
