// What «Şirkətin göstəriciləri» compares and says (lib/reports/home). The figures — saved-reports-postgres.test.ts.
import { describe, expect, it, vi } from "vitest"
import { monthDays, periodDays } from "@/lib/reports/home/period"
import { changeOf, changedFigures, compareGroups, mainFigures, topTwo, verdictOf, worstFigure } from "@/lib/reports/home/story"

const ai = vi.hoisted(() => ({ answer: "", allowed: true, asked: [] as string[] }))
vi.mock("@/lib/ai/budget", () => ({ checkAiBudget: async () => ({ allowed: ai.allowed }) }))
vi.mock("@/lib/ai/gateway", () => ({
  anthropicAvailable: async () => true,
  anthropicFor: async () => ({ messages: { create: async (input: { messages: Array<{ content: string }> }) => { ai.asked.push(input.messages[0].content); return { content: [{ type: "thinking", thinking: "…" }, { type: "text", text: ai.answer }] } } } }),
}))
vi.mock("@/lib/crm-metrics", () => ({ dealStageRule: async () => ({ won: ["WON"], lost: ["LOST"] }) }))

const figure = (key: string, now: number | null, before: number | null, good: 1 | -1 | 0 = 1, rest = {}) => ({ key, now, before, good, standing: false, why: null, ...rest })

describe("the same days of the period before", () => {
  it("stops at the same day, and at the end of a shorter month", () => {
    expect(periodDays("month", "2026-12-25")).toEqual({ now: { from: "2026-12-01", to: "2026-12-25" }, before: { from: "2026-11-01", to: "2026-11-25" } })
    expect(periodDays("month", "2027-03-31").before).toEqual({ from: "2027-02-01", to: "2027-02-28" })
    expect(periodDays("month", "2027-01-10").before).toEqual({ from: "2026-12-01", to: "2026-12-10" })
    expect(periodDays("quarter", "2026-12-25")).toEqual({ now: { from: "2026-10-01", to: "2026-12-25" }, before: { from: "2026-07-01", to: "2026-09-25" } })
    expect(periodDays("year", "2028-02-29").before).toEqual({ from: "2027-01-01", to: "2027-02-28" })
    // 25.12.2026 is a Friday, 27.12 — the Sunday that ends its week.
    expect(periodDays("week", "2026-12-25")).toEqual({ now: { from: "2026-12-21", to: "2026-12-25" }, before: { from: "2026-12-14", to: "2026-12-18" } })
    expect(periodDays("week", "2026-12-27").now.from).toBe("2026-12-21")
    expect(monthDays("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" })
  })
})

describe("what is said about a figure", () => {
  it("gives no percent where there is nothing to compare with", () => {
    expect(changeOf(figure("a", 5, 0))).toBeNull()
    expect(changeOf(figure("a", null, 4))).toBeNull()
    expect(changeOf(figure("a", 12, 8))).toBe(50)
    expect(verdictOf(figure("firstReply", 12, 8, -1))).toBe(-1)
    expect(verdictOf(figure("calls", 12, 8, 0))).toBe(0)
  })
  it("names whoever moved the same way the figure did, and the few who hold most of it", () => {
    expect(compareGroups([{ name: "A", value: 10 }, { name: "B", value: 1 }], [{ name: "A", value: 2 }, { name: "B", value: 30 }], -21)).toEqual({ kind: "moved", name: "B", by: -29 })
    expect(topTwo([{ name: "A", value: 40 }, { name: "B", value: 30 }, { name: "C", value: 30 }], 100)).toEqual({ kind: "held", names: ["A", "B"], percent: 70 })
    expect(topTwo([{ name: "A", value: 60 }, { name: "B", value: 40 }], 100)).toEqual({ kind: "held", names: ["A"], percent: 60 })
    expect(topTwo([{ name: "A", value: 100 }], 100)).toBeNull()
    expect(topTwo(Array.from({ length: 10 }, (_, index) => ({ name: String(index), value: 10 })), 100)).toBeNull()
  })
  it("puts what got worse first and leaves small numbers alone", () => {
    const all = [figure("wonDeals", 2, 1), figure("newCustomers", 26, 21), figure("firstReply", 12, 8, -1), figure("newTickets", 9, 8, -1), figure("overdueDebt", 700, null, -1, { standing: true, why: { kind: "held", names: ["Nur"], percent: 80 } }), figure("tasksLate", 3, null, -1, { standing: true })]
    expect(changedFigures(all).map((row) => row.key)).toEqual(["firstReply", "newTickets", "overdueDebt", "newCustomers"])
    expect(worstFigure(all)?.key).toBe("firstReply")
    expect(mainFigures([figure("receipts", 9, 8), figure("tillSum", 90, 80), figure("firstReply", null, null), ...all.slice(0, 2)]).map((row) => row.key)).toEqual(["tillSum", "wonDeals", "newCustomers"])
  })
})

describe("a question in the reader's own words", () => {
  it("becomes a report only when the builder's own rules can read it", async () => {
    const { definitionOf } = await import("@/lib/reports/home/ask")
    const input = { orgId: "o", today: "2026-12-25" }
    ai.answer = 'Here: {"entity":"deals","columns":["valueAmount"],"groupBy":"assignedTo","filters":[{"field":"stage","op":"in","value":"WON"}],"sortBy":"","sortOrder":"desc"}'
    expect(await definitionOf("Kim çox satıb? +994501234567", input)).toMatchObject({ ok: true, definition: { entity: "deals", groupBy: "assignedTo" } })
    expect(ai.asked[0]).not.toContain("501234567")
    for (const answer of ['{"entity":""}', "no idea", '{"entity":"deals","columns":["passwordHash"]}', '{"entity":"users","columns":["email"]}']) {
      ai.answer = answer
      expect(await definitionOf("?", input), answer).toEqual({ ok: false, code: "NOT_UNDERSTOOD" })
    }
    ai.allowed = false
    expect(await definitionOf("?", input)).toEqual({ ok: false, code: "BUDGET" })
  })
})
