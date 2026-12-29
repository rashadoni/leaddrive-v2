/** Wages in the books: the pure rules (ERP card 047d, src/lib/erp/wages.ts) — what adds up, on which accounts, and what of each month is still to be paid. */
import { describe, expect, it } from "vitest"
import { leftOf, sameUnits, wageDay, wageProblem, type WageMonthInput } from "@/lib/erp/wages"

const month = (more: Partial<WageMonthInput> = {}): WageMonthInput => ({
  month: "2026-11", legalEntityId: "ld", people: 1, toPeople: "880.00", toState: "270.00", toOthers: "50.00", units: [{ name: "Ofis", kind: "office", people: 1, pay: "1000.00", company: "200.00" }],
  lines: [
    { debit: "721.04", credit: "533.01", amount: "1000.00", content: "", article: "pay" }, { debit: "721.04", credit: "522.01", amount: "200.00", content: "", article: "insurance" },
    { debit: "533.01", credit: "521.01", amount: "70.00", content: "", article: null }, { debit: "533.01", credit: "538.41", amount: "50.00", content: "", article: null },
  ], ...more,
})
describe("wages of a month", () => {
  it("u4-D-11.1 u4-D-11.4 are taken only when their lines say what their sums say, on the accounts of wages alone", () => {
    expect(wageProblem(month())).toBeNull()
    expect(wageProblem(month({ month: "2026-13" }))).toBe("month")
    expect(wageProblem(month({ lines: [] }))).toBe("empty")
    expect(wageProblem(month({ toPeople: "880.01" }))).toBe("sums")
    expect(wageProblem(month({ toState: "269.00" }))).toBe("sums")
    expect(wageProblem(month({ toOthers: "0.00" }))).toBe("sums")
    expect(wageProblem(month({ units: [{ name: "Ofis", kind: "office", people: 1, pay: "1000.00", company: "100.00" }] }))).toBe("sums")
    const [first, ...rest] = month().lines
    expect(wageProblem(month({ lines: [{ ...first, debit: "223.01" }, ...rest] }))).toBe("account")
    expect(wageProblem(month({ lines: [first, ...rest, { debit: "533.01", credit: "533.01", amount: "1.00", content: "", article: null }] }))).toBe("account")
    expect([wageDay("2026-11"), wageDay("2028-02")]).toEqual(["2026-11-30", "2028-02-29"])
  })
  it("u4-D-11.7 what stands on the account belongs to the latest months: the earliest is paid first", () => {
    expect(leftOf("250.00", ["100.00", "100.00", "100.00"])).toEqual(["100.00", "100.00", "50.00"])
    expect(leftOf("0.00", ["100.00"])).toEqual(["0.00"])
    // Paid more than was owed: nothing is left, and nothing goes below zero.
    expect(leftOf("-30.00", ["100.00", "100.00"])).toEqual(["0.00", "0.00"])
    // What was owed before the first month stays out of the months.
    expect(leftOf("350.00", ["100.00", "100.00"])).toEqual(["100.00", "100.00"])
  })
  it("u4-D-11.6 a unit that does another work now is another month to the books; the order of the units is not", () => {
    const [unit] = month().units, other = { ...unit, name: "Sex", kind: "making" as const }
    expect(sameUnits([unit, other], [other, unit])).toBe(true); expect(sameUnits([unit], [{ ...unit, kind: "sales" }])).toBe(false); expect(sameUnits([unit], [unit, other])).toBe(false)
  })
})
