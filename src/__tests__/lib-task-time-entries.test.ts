import { describe, expect, it } from "vitest"
import { clockText, daysBetween, durationText, groupTime, isDay, overEstimate, parseDuration, periodDays, weekStart, type TimeReportTask } from "@/lib/tasks/time-entries"

describe("time on tasks: what was typed, and which days it falls on", () => {
  it.each([
    ["1:30", 90], ["0:45", 45], ["1,5", 90], ["1.5", 90], [",5", 30], ["2", 120], ["12", 720], ["13", 13], ["90", 90], ["0", 0],
    ["2 s 15 dəq", 135], ["90 dəq", 90], ["2 saat", 120], ["2 ч 15 мин", 135], ["1h 5m", 65], [" 1:05 ", 65], ["24:00", 1440],
  ])("«%s» is %i minutes", (text, minutes) => expect(parseDuration(text)).toBe(minutes))
  it.each(["", "abc", "1:75", "-5", "25:00", "1441", "1:2:3", "dəq"])("«%s» is not an amount of time", (text) => expect(parseDuration(text)).toBeNull())

  it("reads back what it shows", () => {
    for (const minutes of [1, 45, 60, 90, 605, 1440]) {
      expect(parseDuration(clockText(minutes))).toBe(minutes)
      expect(parseDuration(durationText(minutes, { h: "s", m: "dəq" }))).toBe(minutes)
    }
  })

  it("weeks begin on Monday and periods end today", () => {
    expect(weekStart("2026-12-14")).toBe("2026-12-14")
    expect(weekStart("2026-12-20")).toBe("2026-12-14")
    expect(periodDays("week", "2026-12-16")).toEqual({ from: "2026-12-14", to: "2026-12-16" })
    expect(periodDays("month", "2027-01-01")).toEqual({ from: "2027-01-01", to: "2027-01-01" })
    expect(periodDays("lastMonth", "2027-03-31")).toEqual({ from: "2027-02-01", to: "2027-02-28" })
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(2)
    expect([isDay("2026-02-30"), isDay("2026-2-3"), isDay("2028-02-29")]).toEqual([false, false, true])
  })

  it("the estimate belongs to the task: two people inside their halves can be over it together", () => {
    const task: TimeReportTask = { id: "a", title: "A", taskKey: null, boardId: null, type: null, clientId: null, estimateMinutes: 120, allTimeMinutes: 150 }
    const rows = groupTime([{ taskId: "a", userId: "x", day: "2026-12-16", minutes: 75 }, { taskId: "a", userId: "y", day: "2026-12-16", minutes: 75 }], new Map([["a", task]]), "person")
    expect(rows.map((row) => [row.key, row.minutes, row.overCount])).toEqual([["x", 75, 1], ["y", 75, 1]])
    expect(overEstimate(task)).toBe(30)
    expect(overEstimate({ estimateMinutes: null, allTimeMinutes: 500 })).toBe(0)
  })
})
