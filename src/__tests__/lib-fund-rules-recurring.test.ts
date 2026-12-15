/**
 * The plain rules of stage 4 (owner 2026-12-15): what a fund rule takes, which months it owes, which days a recurring
 * invoice's schedule has. What the database does with them is fund-rules-recurring-postgres.test.ts.
 */
import { describe, expect, it } from "vitest"
import { fundRuleProblem, monthsOwed, firstMonthlyDay, shareOf } from "@/lib/finance/fund-rules"
import { invoiceTitle, owedDays, resumeDay, scheduleDays, nextScheduleDay } from "@/lib/invoices/recurring-issue"

const baku = { timezone: "Asia/Baku" }
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const days = (list: Date[]) => list.map((day) => day.toISOString().slice(0, 10))

describe("a fund's rule", () => {
  it("runs only with a share between 0 and 100% or a sum of a cent and more; the old «when paid» never", () => {
    expect(fundRuleProblem({ triggerType: "revenue_percentage", percentage: 0.1, fixedAmount: null })).toBeNull()
    expect(fundRuleProblem({ triggerType: "revenue_percentage", percentage: 1, fixedAmount: null })).toBeNull()
    expect(fundRuleProblem({ triggerType: "revenue_percentage", percentage: 10, fixedAmount: null })).toBe("PERCENT_INVALID")
    expect(fundRuleProblem({ triggerType: "revenue_percentage", percentage: 0, fixedAmount: null })).toBe("PERCENT_INVALID")
    expect(fundRuleProblem({ triggerType: "fixed_monthly", percentage: null, fixedAmount: 500 })).toBeNull()
    expect(fundRuleProblem({ triggerType: "fixed_monthly", percentage: null, fixedAmount: 0.001 })).toBe("AMOUNT_INVALID")
    expect(fundRuleProblem({ triggerType: "invoice_paid", percentage: null, fixedAmount: null })).toBe("KIND_UNKNOWN")
    expect(fundRuleProblem({ name: "  ", triggerType: "fixed_monthly", percentage: null, fixedAmount: 5 })).toBe("NAME_REQUIRED")
  })

  it("takes a share to the cent, and nothing below a cent", () => {
    expect(shareOf("1234.56", 0.1)?.toFixed(2)).toBe("123.46")
    expect(shareOf(1500, 0.15)?.toFixed(2)).toBe("225.00")
    expect(shareOf("0.04", 0.1)).toBeNull()
  })

  it("owes months from the first 1st after it was turned on, by the organization's day, at most a year back", () => {
    // 30 November 22:00 UTC is already 1 December in Baku: the rule was turned on in December there.
    expect(monthsOwed(new Date("2026-11-30T22:00:00Z"), new Date("2026-12-31T10:00:00Z"), baku)).toEqual([])
    expect(firstMonthlyDay(new Date("2026-11-30T22:00:00Z"), baku)).toBe("2027-01-01")
    expect(monthsOwed(new Date("2026-12-15T10:00:00Z"), new Date("2027-01-01T08:00:00Z"), baku)).toEqual(["2027-01"])
    expect(monthsOwed(new Date("2026-12-15T10:00:00Z"), new Date("2027-03-02T08:00:00Z"), baku)).toEqual(["2027-01", "2027-02", "2027-03"])
    expect(monthsOwed(new Date("2024-01-15T10:00:00Z"), new Date("2027-03-02T08:00:00Z"), baku)).toHaveLength(12)
  })
})

describe("a recurring invoice's schedule", () => {
  const monthly = { startDate: d("2027-01-31"), frequency: "monthly", intervalCount: 1, dayOfMonth: null, endDate: null }

  it("counts each day from the start: the 31st stays the 31st after February", () => {
    expect(days(scheduleDays(monthly, d("2027-05-31")))).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"])
  })

  it("keeps the day of the month it is told, and starts no earlier than the start", () => {
    const tenth = { ...monthly, startDate: d("2027-01-15"), dayOfMonth: 10 }
    expect(days(scheduleDays(tenth, d("2027-04-10")))).toEqual(["2027-02-10", "2027-03-10", "2027-04-10"])
  })

  it("steps by weeks, quarters and years, and stops at its end", () => {
    expect(days(scheduleDays({ ...monthly, startDate: d("2027-01-04"), frequency: "weekly", intervalCount: 2 }, d("2027-02-15")))).toEqual(["2027-01-04", "2027-01-18", "2027-02-01", "2027-02-15"])
    expect(days(scheduleDays({ ...monthly, frequency: "quarterly" }, d("2027-12-31")))).toEqual(["2027-01-31", "2027-04-30", "2027-07-31", "2027-10-31"])
    expect(days(scheduleDays({ ...monthly, endDate: d("2027-03-15") }, d("2027-12-31")))).toEqual(["2027-01-31", "2027-02-28"])
    expect(nextScheduleDay({ ...monthly, endDate: d("2027-03-15") }, d("2027-02-28"))).toBeNull()
  })

  it("owes the days that came, the newest twelve, as many as it may still make", () => {
    const weekly = { ...monthly, startDate: d("2026-01-05"), frequency: "weekly" }
    const owed = owedDays(weekly, d("2026-01-05"), d("2026-12-14"), null)
    expect(owed.due).toHaveLength(12)
    expect(days(owed.due).at(-1)).toBe("2026-12-14")
    expect(owed.passedOver).toBeGreaterThan(30)
    expect(days([owed.next!])).toEqual(["2026-12-21"])
    expect(owedDays(weekly, d("2026-12-07"), d("2026-12-14"), 1).due).toHaveLength(1)
    expect(owedDays(weekly, d("2026-12-21"), d("2026-12-14"), null).due).toEqual([])
  })

  it("turned back on, it carries on from today", () => {
    expect(days([resumeDay(monthly, d("2027-03-05"))!])).toEqual(["2027-03-31"])
    expect(days([resumeDay(monthly, d("2027-03-31"))!])).toEqual(["2027-03-31"])
  })

  it("names the invoice of a day by its month", () => {
    expect(invoiceTitle("IT xidmətləri — {month} {year} №{number}", "IT", d("2027-03-31"), 4)).toBe("IT xidmətləri — mart 2027 №4")
    // The organization's language, small mid-title in az and ru (until 2026-12-15 always «Mart» / «Dekabr»).
    expect(invoiceTitle("Логистика — {month} {year}", "IT", d("2026-12-15"), 1, "ru")).toBe("Логистика — декабрь 2026")
    expect(invoiceTitle("Logistics — {month} {year}", "IT", d("2026-12-15"), 1, "en")).toBe("Logistics — December 2026")
    expect(invoiceTitle("İT — {month} {year}", "IT", d("2026-08-15"), 1, "az")).toBe("İT — avqust 2026")
    expect(invoiceTitle(null, "IT", d("2027-03-31"), 4)).toBe("IT")
  })
})

describe("a schedule's payment terms", () => {
  it("are an invoice's: the form's old «net_15» is 15 days, not the default 30", async () => {
    const { invoiceTerms } = await import("@/lib/invoices/recurring-issue")
    expect(invoiceTerms("net_15")).toEqual({ paymentTerms: "net15", paymentTermsDays: null })
    expect(invoiceTerms("net30")).toEqual({ paymentTerms: "net30", paymentTermsDays: null })
    expect(invoiceTerms("net_7")).toEqual({ paymentTerms: "custom", paymentTermsDays: 7 })
    expect(invoiceTerms("due_on_receipt")).toEqual({ paymentTerms: "due_on_receipt", paymentTermsDays: null })
    expect(invoiceTerms(null)).toEqual({ paymentTerms: "net30", paymentTermsDays: null })
  })
})
