import { describe, expect, it } from "vitest"
import { addLeaveMonths, hourlyLeaveShare, leaveAnniversary, leaveBalance, leaveChargedDates, leaveOpeningNeeded, leaveWorkYear, type LeaveFacts } from "@/lib/mtm/leave-year"

const facts = (over: Partial<LeaveFacts> = {}): LeaveFacts => ({ hireDate: "2025-03-10", cardSince: "2025-03-01", entitlements: [], opening: null, norms: [{ since: null, days: 21 }], taken: new Map(), ...over })
const taken = (from: string, to: string, holidays: string[] = []) => leaveChargedDates(from, to, new Set(holidays)).map(date => [date, 1] as const)

describe("annual leave by the employee's own work year", () => {
  it("starts the year on the hire date, the last day of February included", () => {
    expect(leaveWorkYear("2025-03-10", "2026-03-09")).toEqual({ from: "2025-03-10", to: "2026-03-09" })
    expect(leaveWorkYear("2025-03-10", "2026-03-10")).toEqual({ from: "2026-03-10", to: "2027-03-09" })
    expect(leaveWorkYear("2025-03-10", "2025-03-09")).toBeNull()
    expect(leaveAnniversary("2024-02-29", 1)).toBe("2025-03-01")
    expect(leaveWorkYear("2024-02-29", "2025-02-28")).toEqual({ from: "2024-02-29", to: "2025-02-28" })
    expect(leaveWorkYear("2024-02-29", "2028-02-29")).toEqual({ from: "2028-02-29", to: "2029-02-28" })
    expect(addLeaveMonths("2025-08-31", 6)).toBe("2026-02-28")
  })
  it("charges every calendar day but the holidays", () => {
    expect(leaveChargedDates("2026-12-28", "2027-01-03", new Set(["2026-12-31", "2027-01-01", "2027-01-02"]))).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2027-01-03"])
    expect(hourlyLeaveShare(240)).toBe(0.5)
    expect(hourlyLeaveShare(900)).toBe(1)
  })
  it("asks for the hire date, then for what was used before LeadDrive — only of someone who could have used it", () => {
    expect(leaveBalance(facts({ hireDate: null }), "2026-05-01").state).toBe("HIRE_DATE_MISSING")
    const old = facts({ hireDate: "2020-01-15", cardSince: "2026-05-01" })
    expect(leaveOpeningNeeded(old)).toBe(true)
    expect(leaveBalance(old, "2026-05-01")).toMatchObject({ state: "OPENING_MISSING", remainingDays: null })
    // Hired two months before the card: no leave could have been taken yet.
    expect(leaveBalance(facts({ hireDate: "2026-03-01", cardSince: "2026-05-01" }), "2026-05-01")).toMatchObject({ state: "READY", remainingDays: 21, eligibleFrom: "2026-09-01" })
  })
  it("counts norm, additional days and the opening, splits used from planned and moves the rest to the next year", () => {
    const person = facts({ hireDate: "2020-01-15", cardSince: "2026-05-01", opening: { workYearStart: "2026-01-15", usedDays: 5, carryDays: 3 },
      entitlements: [{ since: "2026-05-01", baseDays: null, extraDays: 2 }], taken: new Map([...taken("2026-04-06", "2026-04-10"), ...taken("2026-08-03", "2026-08-09"), ...taken("2027-01-11", "2027-01-18")]) })
    expect(leaveBalance(person, "2026-06-01")).toMatchObject({ state: "READY", workYear: { from: "2026-01-15", to: "2027-01-14" }, baseDays: 21, extraDays: 2, carryDays: 3, entitledDays: 26, usedDays: 10, plannedDays: 11, remainingDays: 5 })
    // A leave across the boundary: its last four days belong to the year that has begun.
    expect(leaveBalance(person, "2027-01-16")).toMatchObject({ workYear: { from: "2027-01-15", to: "2028-01-14" }, carryDays: 5, entitledDays: 28, usedDays: 2, plannedDays: 2, remainingDays: 24 })
  })
  it("takes an overdrawn year out of the next one", () => {
    const person = facts({ taken: new Map(taken("2025-10-01", "2025-10-25")) })
    expect(leaveBalance(person, "2026-03-09").remainingDays).toBe(-4)
    expect(leaveBalance(person, "2026-03-10")).toMatchObject({ carryDays: -4, entitledDays: 17, remainingDays: 17 })
  })
  it("keeps a finished year as it was when the norm or the person's days change later", () => {
    const person = facts({ norms: [{ since: null, days: 21 }, { since: "2026-06-01", days: 30 }], entitlements: [{ since: "2026-06-02", baseDays: null, extraDays: 0 }, { since: "2027-04-01", baseDays: 24, extraDays: 4 }] })
    expect(leaveBalance(person, "2026-01-01").entitledDays).toBe(21)
    expect(leaveBalance(person, "2026-12-01")).toMatchObject({ baseDays: 30, carryDays: 21, entitledDays: 51 })
    expect(leaveBalance(person, "2027-05-01")).toMatchObject({ baseDays: 24, extraDays: 4, carryDays: 51 })
  })
  it("forgets an opening written for an earlier employment", () => {
    const rehired = facts({ hireDate: "2026-02-01", cardSince: "2024-01-01", opening: { workYearStart: "2024-01-01", usedDays: 10, carryDays: 40 } })
    expect(leaveBalance(rehired, "2026-09-01")).toMatchObject({ state: "READY", carryDays: 0, remainingDays: 21 })
  })
})
