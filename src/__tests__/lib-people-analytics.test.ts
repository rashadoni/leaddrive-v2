import { describe, expect, it } from "vitest"
import { countPeople, countUnits, countWeekdays, headcount, leaveClash, peopleByMonth, workedOn, type DayMark, type EmploymentStep, type LeaveBar } from "@/lib/mtm/people-analytics"

const cards = [{ id: "a", name: "Aysel", unit: "Anbar" }, { id: "b", name: "Babək", unit: "Anbar" }, { id: "c", name: "Cəmilə", unit: null }]
const step = (agentId: string, kind: "in" | "out", on: string): EmploymentStep => ({ agentId, kind, on })

describe("who works on a day", () => {
  const own = [step("a", "in", "2026-03-02"), step("a", "out", "2026-06-10"), step("a", "in", "2026-09-01")]
  it.each([["2026-03-01", false], ["2026-03-02", true], ["2026-06-10", true], ["2026-06-11", false], ["2026-08-31", false], ["2026-09-01", true]])("%s: %s", (day, works) => {
    expect(workedOn(own, day)).toBe(works)
  })
  it("counts somebody with no hire date in every month, and one who only left — until then", () => {
    expect(workedOn([], "2020-01-01")).toBe(true)
    expect(workedOn([step("a", "out", "2026-06-10")], "2026-06-10")).toBe(true)
    expect(workedOn([step("a", "out", "2026-06-10")], "2026-06-11")).toBe(false)
  })
  it("moves from month to month by exactly who came and who left", () => {
    const steps = [step("a", "in", "2026-10-05"), step("b", "in", "2026-10-31"), step("b", "out", "2026-11-30"), step("a", "out", "2026-12-20")]
    const months = peopleByMonth(cards, steps, "2026-12-27", 4)
    expect(months).toEqual([
      { month: "2026-09", count: 1, joined: 0, left: 0 }, { month: "2026-10", count: 3, joined: 2, left: 0 },
      // The thirtieth is still worked: the month ends with the person and the next one begins without.
      { month: "2026-11", count: 3, joined: 0, left: 1 }, { month: "2026-12", count: 1, joined: 0, left: 1 },
    ])
    expect(headcount(cards, steps, "2026-12-27").map((card) => card.id)).toEqual(["c"])
  })
})

describe("marks of the timesheet", () => {
  const mark = (agentId: string, unit: string | null, on: string): DayMark => ({ agentId, name: agentId, unit, on, kind: "late" })
  // 2026-12-21 is a Monday.
  const marks = [mark("a", "Anbar", "2026-12-21"), mark("a", "Anbar", "2026-12-22"), mark("b", "Satış", "2026-12-21"), mark("c", null, "2026-12-27")]
  it("adds up the same by unit, by person and by weekday", () => {
    expect(countUnits(marks)).toEqual([{ unit: "Anbar", count: 2 }, { unit: "Satış", count: 1 }, { unit: null, count: 1 }])
    expect(countPeople(marks).map((one) => [one.id, one.count])).toEqual([["a", 2], ["b", 1], ["c", 1]])
    expect(countWeekdays(marks)).toEqual([2, 1, 0, 0, 0, 0, 1])
  })
})

describe("leave that overlaps", () => {
  const range = { from: "2027-01-01", to: "2027-01-30" }
  const bar = (id: string, unit: string, from: string, to: string): LeaveBar => ({ id, name: id, unit, from, to })
  it("names the days on which the most of a unit are away", () => {
    const bars = [bar("a", "Anbar", "2026-12-28", "2027-01-14"), bar("b", "Anbar", "2027-01-05", "2027-01-16"), bar("c", "Anbar", "2027-01-08", "2027-01-20"), bar("d", "Satış", "2027-01-01", "2027-01-30")]
    expect(leaveClash(bars, new Map([["Anbar", 12], ["Satış", 3]]), range)).toEqual({ unit: "Anbar", people: 3, of: 12, from: "2027-01-08", to: "2027-01-14" })
  })
  it("is silent about one person, about a small part of a unit, and about one person's two leaves", () => {
    const two = [bar("a", "Anbar", "2027-01-05", "2027-01-10"), bar("b", "Anbar", "2027-01-05", "2027-01-10")]
    expect(leaveClash(two, new Map([["Anbar", 20]]), range)).toBeNull()
    expect(leaveClash([two[0]], new Map([["Anbar", 2]]), range)).toBeNull()
    expect(leaveClash([two[0], { ...two[0], from: "2027-01-08", to: "2027-01-12" }], new Map([["Anbar", 2]]), range)).toBeNull()
  })
})
