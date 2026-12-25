/** The builder's rules without a database: what a stored report means, when its letter is due, what a file may hold. */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import { ReportError, REPORT_ENTITIES, readReportDefinition } from "@/lib/reports/fields"
import { letterIsDue } from "@/lib/reports/mailing"
import { reportCsv } from "@/lib/reports/report-file"
import { shiftMonth, taskFigures } from "@/lib/reports/sales-figures"
import az from "../../messages/az.json"

const problem = (raw: Record<string, unknown>) => {
  try { readReportDefinition(raw) } catch (error) { return error instanceof ReportError ? { code: error.code, field: error.field } : error }
  return null
}

describe("a report as it was stored", () => {
  it("reads both spellings of columns and of a filter's operator", () => {
    const expected = { entity: "deals", columns: ["name", "stage"], filters: [{ field: "stage", op: "neq", value: "LOST" }], groupBy: "", sortBy: "", sortOrder: "desc" }
    expect(readReportDefinition({ entity: "deals", columns: ["name", "stage"], filters: [{ id: "x", field: "stage", operator: "neq", value: "LOST" }], groupBy: "" })).toEqual(expected)
    expect(readReportDefinition({ entityType: "deals", columns: [{ field: "name" }, { field: "stage" }], filters: [{ field: "stage", op: "neq", value: "LOST" }], groupBy: null })).toEqual(expected)
  })

  it("leaves out an unfinished filter and refuses one it cannot read", () => {
    expect(readReportDefinition({ entity: "deals", columns: ["name"], filters: [{ field: "stage", operator: "eq", value: " " }] }).filters).toEqual([])
    expect(problem({ entity: "deals", columns: ["name"], filters: [{ field: "organizationId", operator: "eq", value: "other" }] })).toEqual({ code: "UNKNOWN_FIELD", field: "organizationId" })
    expect(problem({ entity: "deals", columns: ["name"], filters: [{ field: "stage", operator: "raw", value: "1" }] })).toEqual({ code: "BAD_FILTER", field: "stage" })
    expect(problem({ entity: "constructor", columns: ["name"] })).toEqual({ code: "UNKNOWN_ENTITY", field: undefined })
    expect(problem({ entity: "deals", columns: [] })).toEqual({ code: "NO_COLUMNS", field: undefined })
  })

  it("has a label for every field", () => {
    const words = az.reportBuilder as unknown as Record<string, unknown>
    for (const entity of Object.values(REPORT_ENTITIES)) for (const field of entity.fields) expect(words[field.tKey], field.tKey).toBeTypeOf("string")
  })
})

describe("when a letter is due", () => {
  // Baku is UTC+4 all year: 05:00Z is nine in the morning.
  const at = (day: string, hour = 5) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`)
  const due = (schedule: "daily" | "weekly" | "monthly", started: Date, last: Date | null, now: Date) => letterIsDue(schedule, started, last, now, "Asia/Baku")

  it("goes in the morning only, the first one the morning after it was turned on", () => {
    expect(due("daily", at("2027-03-01"), null, at("2027-03-01", 6))).toBe(false)
    expect(due("daily", at("2027-03-01", 2), null, at("2027-03-01"))).toBe(true)
    expect(due("daily", at("2027-03-01"), null, at("2027-03-02", 3))).toBe(false)
    expect(due("daily", at("2027-03-01"), null, at("2027-03-02", 4))).toBe(true)
    expect(due("daily", at("2027-03-01"), null, at("2027-03-02", 8))).toBe(false)
  })

  it("keeps the period, and the last day of a shorter month", () => {
    const started = at("2027-01-01")
    expect(due("daily", started, at("2027-03-02"), at("2027-03-02", 6))).toBe(false)
    expect(due("daily", started, at("2027-03-02", 7), at("2027-03-03", 4))).toBe(true)
    expect(due("weekly", started, at("2027-03-02"), at("2027-03-08"))).toBe(false)
    expect(due("weekly", started, at("2027-03-02"), at("2027-03-09"))).toBe(true)
    expect(due("monthly", started, at("2027-01-31"), at("2027-02-27"))).toBe(false)
    expect(due("monthly", started, at("2027-01-31"), at("2027-02-28"))).toBe(true)
  })

  it("starts again when the mailing was turned off and on", () => {
    expect(due("monthly", at("2027-03-05"), at("2027-03-01"), at("2027-03-06"))).toBe(true)
  })
})

describe("the figures", () => {
  it("counts both spellings of a finished task and leaves a cancelled one out of the share", () => {
    expect(taskFigures([{ status: "done", count: 2 }, { status: "completed", count: 1 }, { status: "testing", count: 1 }, { status: "cancelled", count: 6 }])).toEqual({
      byStatus: [{ status: "in_progress", count: 1 }, { status: "done", count: 3 }, { status: "cancelled", count: 6 }], completionRate: 75,
    })
    expect(taskFigures([]).completionRate).toBe(0)
  })
  it("moves by months over a year's end", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01")
    expect(shiftMonth("2026-01", -2)).toBe("2025-11")
  })
})

it("a name that looks like a formula stays a name in the CSV", () => {
  const csv = reportCsv("deals", { columns: [{ key: "name", type: "string" }, { key: "valueAmount", type: "number" }], rows: [{ name: '=HYPERLINK("x")', valueAmount: -5 }], total: 1, grouped: false, truncated: false }, (key) => key)
  expect(csv).toBe('\uFEFFfieldDealName,fieldValue\r\n"\'=HYPERLINK(""x"")",-5')
})
