/**
 * What gives a place on the KPI Arena (owner, 2026-12-29). Every case is one the old rule got wrong: nobody's work was
 * «0 %, critical», one task stood above forty-eight, late work lowered nothing, an agent never asked for a photo lost 30 %.
 */
import { DEFAULT_STATUS_THRESHOLDS } from "@/lib/leaderboard/types"
import { board as placed } from "@/lib/leaderboard/score"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import { buildDeadlineItems } from "@/lib/leaderboard/agent-items"
import { buildFieldBoard } from "@/lib/leaderboard/mtm"
import { buildProjectBoard, type ProjectRow } from "@/lib/leaderboard/projects"
import { buildSalesBoard, planFor, planQuarters, type QuotaRow } from "@/lib/leaderboard/sales"
import { buildTaskBoard, type TaskRow } from "@/lib/leaderboard/tasks"
import { buildTicketBoard, type TicketRow } from "@/lib/leaderboard/tickets"
import { daysLeft, scoreWindow } from "@/lib/leaderboard/window"

const ZONE = "Asia/Baku"
const NOW = new Date("2026-12-29T10:00:00Z")
const month = scoreWindow("month", NOW, ZONE)!
const day = (key: string, hour = 8) => new Date(`2026-${key}T${String(hour).padStart(2, "0")}:00:00Z`)
const person = (id: string) => ({ id, name: id, avatar: null })
const metric = (agent: { metrics: Array<{ key: string; value: number }> }, key: string) => agent.metrics.find((one) => one.key === key)?.value

describe("the days a board counts", () => {
  it("follow the organization's calendar, and the period before is whole", () => {
    expect(month.start!.toISOString()).toBe("2026-11-30T20:00:00.000Z")
    expect(month.end).toEqual(NOW)
    const before = scoreWindow("month", NOW, ZONE, 1)!
    expect([before.start!.toISOString(), before.end.toISOString(), before.elapsed]).toEqual(["2026-10-31T20:00:00.000Z", "2026-11-30T20:00:00.000Z", 1])
    expect(scoreWindow("quarter", NOW, ZONE)!.start!.toISOString()).toBe("2026-09-30T20:00:00.000Z")
    expect(scoreWindow("quarter", new Date("2027-01-05T00:00:00Z"), ZONE, 1)!.start!.toISOString()).toBe("2026-09-30T20:00:00.000Z")
    expect(scoreWindow("year", NOW, ZONE)!.start!.toISOString()).toBe("2025-12-31T20:00:00.000Z")
  })
  it("say how many days are left", () => {
    expect(daysLeft(month)).toBe(2)
    expect(daysLeft(scoreWindow("month", new Date("2026-12-31T18:00:00Z"), ZONE)!)).toBe(0)
    expect(daysLeft(scoreWindow("week", NOW, ZONE)!)).toBeNull()
  })
})

describe("tasks", () => {
  const task = (assignedTo: string, due: string | null, done: string | null): TaskRow => ({ assignedTo, dueDate: due ? day(due, 0) : null, completedAt: done ? day(done, 15) : null })
  const many = (count: number, make: () => TaskRow) => Array.from({ length: count }, make)

  it("one task in time gives no place above forty-eight of fifty", () => {
    const { agents, waiting } = buildTaskBoard([person("many"), person("one")], [...many(48, () => task("many", "12-20", "12-19")), ...many(2, () => task("many", "12-20", "12-22")), task("one", "12-20", "12-19")], month)
    expect(agents.map((agent) => [agent.rank, agent.id, agent.attainmentPct])).toEqual([[1, "many", 96]])
    expect(waiting).toEqual([{ ...person("one"), reason: "few", count: 1 }])
  })
  it("late work that is still open lowers the percent", () => {
    const { agents } = buildTaskBoard([person("u")], [...many(3, () => task("u", "12-20", "12-19")), ...many(3, () => task("u", "12-20", null))], month)
    expect(agents[0].attainmentPct).toBe(50)
    expect(metric(agents[0], "overdue")).toBe(3)
  })
  it("a task finished on its own day is in time, one due today is not late yet", () => {
    const { agents } = buildTaskBoard([person("u")], [...many(3, () => task("u", "12-20", "12-20")), task("u", "12-29", null)], month)
    expect(agents[0].parts[0]).toMatchObject({ done: 3, total: 3, pct: 100 })
  })
  it("a person with nothing but tasks without a deadline waits, not zero", () => {
    expect(buildTaskBoard([person("u"), person("idle")], many(4, () => task("u", null, "12-10")), month)).toEqual({ agents: [], waiting: [{ ...person("u"), reason: "no_work", count: 0 }] })
  })
  it("the month before is seen as it ended: what was finished later was still open then", () => {
    const before = scoreWindow("month", NOW, ZONE, 1)!
    const rows = [...many(2, () => task("u", "11-20", "11-19")), ...many(2, () => task("u", "11-20", "12-05"))]
    expect(buildTaskBoard([person("u")], rows, before).agents[0].attainmentPct).toBe(50)
  })
})

describe("support", () => {
  const ticket = (assignedTo: string, extra: Partial<TicketRow>): TicketRow => ({ assignedTo, resolvedAt: null, slaDueAt: null, firstResponseAt: null, satisfactionRating: null, handleTimeSeconds: 0, escalationLevel: 0, reopenCount: 0, createdAt: day("12-10"), ...extra })
  it("nobody's work is nobody's failure", () => {
    expect(buildTicketBoard([person("a"), person("b")], [], month)).toEqual({ agents: [], waiting: [{ ...person("a"), reason: "no_work", count: 0 }, { ...person("b"), reason: "no_work", count: 0 }] })
  })
  it("a promise is an hour; one that ran out and is still open is missed", () => {
    const { agents } = buildTicketBoard([person("a")], [
      ticket("a", { resolvedAt: day("12-10", 9), slaDueAt: day("12-10", 12) }), ticket("a", { resolvedAt: day("12-10", 13), slaDueAt: day("12-10", 12) }),
      ticket("a", { resolvedAt: day("12-11", 9), slaDueAt: day("12-11", 12) }), ticket("a", { slaDueAt: day("12-12") }),
    ], month)
    expect(agents[0].parts[0]).toMatchObject({ key: "sla", done: 2, total: 4, pct: 50 })
    expect(metric(agents[0], "csat")).toBeUndefined()
  })
  it("without promised times it is the share of what came and was solved", () => {
    const { agents } = buildTicketBoard([person("a")], [ticket("a", { resolvedAt: day("12-11") }), ticket("a", { resolvedAt: day("12-12"), satisfactionRating: 4 }), ticket("a", {}), ticket("a", {})], month)
    expect(agents[0].parts[0]).toMatchObject({ key: "solved", pct: 50 })
    expect(metric(agents[0], "csat")).toBe(4)
  })
})

describe("projects", () => {
  const project = (managerId: string, status: string, end: string | null, actual: string | null): ProjectRow => ({ managerId, status, endDate: end ? day(end) : null, actualEndDate: actual ? day(actual) : null, actualStartDate: null })
  it("one finished project is enough; a running one is not a zero", () => {
    const { agents, waiting } = buildProjectBoard([person("done"), person("late"), person("busy"), person("gone")], [
      project("done", "completed", "12-20", "12-18"), project("late", "completed", "12-10", "12-09"), project("late", "in_progress", "12-15", null), project("busy", "in_progress", null, null), project("gone", "cancelled", "12-01", null),
    ], month)
    expect(agents.map((agent) => [agent.id, agent.attainmentPct])).toEqual([["done", 100], ["late", 50]])
    expect(waiting.map((one) => [one.id, one.reason])).toEqual([["busy", "no_work"]])
  })
})

describe("sales", () => {
  const quota = (userId: string, amount: number, currency = "AZN", quarter = 4): QuotaRow => ({ userId, year: 2026, quarter, amount, currency, user: person(userId) })
  it("a month takes a third of the quarter's plan, a year its quarters together", () => {
    expect(planFor([quota("a", 90_000)], month)).toBe(30_000)
    expect(planFor([quota("a", 90_000), quota("a", 60_000, "AZN", 3)], scoreWindow("year", NOW, ZONE)!)).toBe(150_000)
    expect(Math.round(planFor([quota("a", 92_000)], scoreWindow("week", NOW, ZONE)!))).toBe(7_000)
    expect(planQuarters(scoreWindow("month", new Date("2027-01-10T00:00:00Z"), ZONE, 1)!)).toEqual({ year: 2026, quarter: 4 })
  })
  it("a seller without a plan is named, not hidden; another currency is not added", () => {
    const { agents, waiting } = buildSalesBoard([person("free"), person("a")], [quota("a", 90_000)], [{ assignedTo: "a", currency: "AZN", amount: 27_000 }, { assignedTo: "a", currency: "USD", amount: 50_000 }], month)
    expect(agents).toMatchObject([{ id: "a", attainmentPct: 90, volume: 27_000, parts: [{ key: "plan", done: 27_000, total: 30_000 }] }])
    expect(waiting).toEqual([{ ...person("free"), reason: "no_plan", count: 0 }])
  })
  it("on the third of the month ten percent is on schedule", () => {
    const early = scoreWindow("month", new Date("2026-12-04T00:00:00Z"), ZONE)!
    expect(buildSalesBoard([], [quota("a", 90_000)], [{ assignedTo: "a", currency: "AZN", amount: 3_000 }], early).agents[0].status).toBe("on_track")
    expect(buildSalesBoard([], [quota("a", 90_000)], [{ assignedTo: "a", currency: "AZN", amount: 3_000 }], month).agents[0].status).toBe("critical")
  })
  it("a plan and nothing sold is an honest zero", () => {
    expect(buildSalesBoard([], [quota("a", 90_000)], [], month).agents[0].attainmentPct).toBe(0)
  })
})

describe("the field", () => {
  const sums = (id: string, done: number, total: number) => new Map([[id, { done, total }]])
  const none = new Map<string, { done: number; total: number }>()
  it("what was not asked weighs nothing", () => {
    const { agents } = buildFieldBoard([person("a")], { points: sums("a", 57, 60), tasks: none, photos: none, visits: new Map([["a", 61]]) }, 3)
    expect(agents[0]).toMatchObject({ attainmentPct: 95, volume: 61, status: "on_track" })
    expect(agents[0].parts.map((part) => [part.key, part.pct])).toEqual([["visits", 95], ["tasks", null], ["photos", null]])
  })
  it("the organization's weights are among what was asked", () => {
    const work = { points: sums("a", 5, 10), tasks: sums("a", 10, 10), photos: none, visits: new Map<string, number>() }
    // 0.2 of visits and 0.5 of tasks: (50·0.2 + 100·0.5) / 0.7
    expect(buildFieldBoard([person("a")], work, 3).agents[0].attainmentPct).toBe(85.7)
    expect(buildFieldBoard([person("a")], work, 3, { task: 0, photo: 0, route: 1 }).agents[0].attainmentPct).toBe(50)
  })
  it("no route this month: waits", () => {
    expect(buildFieldBoard([person("a")], { points: none, tasks: none, photos: none, visits: new Map() }, 3).waiting).toEqual([{ ...person("a"), reason: "no_work", count: 0 }])
  })
})

describe("the list behind a percent", () => {
  it("late and still open first, then the newest", () => {
    const items = buildDeadlineItems([
      { id: "old", title: "old", doneAt: day("12-05"), due: day("12-04") }, { id: "new", title: "new", doneAt: day("12-20"), due: null, href: "/tasks/new" }, { id: "open", title: "open", doneAt: null, due: day("12-02") },
    ], month)
    expect(items.map((item) => [item.id, item.onTime, item.open ?? false])).toEqual([["open", false, true], ["new", null, false], ["old", false, false]])
    expect(items[1].href).toBe("/tasks/new")
  })
})

describe("places", () => {
  it("the same percent is the same place, and the next one keeps their own number", () => {
    const one = (id: string, attainmentPct: number, volume = 1) => ({ id, name: id, avatar: null, volume, volumeFormat: "count" as const, attainmentPct, parts: [], metrics: [] })
    const { agents } = placed([one("c", 60), one("b", 100, 125), one("a", 100.2, 125), one("d", 0)], [], DEFAULT_STATUS_THRESHOLDS)
    expect(agents.map((agent) => [agent.id, agent.rank])).toEqual([["a", 1], ["b", 1], ["c", 3], ["d", 4]])
  })
})
