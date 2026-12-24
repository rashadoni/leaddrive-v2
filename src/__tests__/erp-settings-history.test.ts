/** ERP card 010: the settings of the books that keep a history by month — the rules without a database. */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import {
  firstMonth, latest, needsMonth, NEW_POLICY, nextMonth, policyWriteSchema, recordOn, repostPeriod, taxWriteSchema, type PolicyFields,
} from "@/lib/erp/accounting-settings"

const record = (validFrom: string) => ({ id: validFrom, validFrom })
const CHANGED = { ...NEW_POLICY, vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" }

describe("the settings of the books with a history", () => {
  it("u1-A-10: a document takes the record of the latest month not later than its day", () => {
    const history = [record("2026-03"), record("2025-01"), record("2026-01")]
    const on = (day: string) => recordOn(history, day)?.validFrom ?? null
    expect([on("2025-12-31"), on("2026-01-01"), on("2026-02-28"), on("2026-03-01"), on("2030-07-15")]).toEqual(["2025-01", "2026-01", "2026-01", "2026-03", "2026-03"])
    // Before the first record nothing is set up: the document is told so, it does not take a later one.
    expect(on("2024-12-31")).toBeNull()
    expect(latest(history).validFrom).toBe("2026-03")
  })

  it("starts in January of the year before the organization was entered", () => {
    expect(firstMonth(new Date("2026-10-08T09:00:00Z"))).toBe("2025-01")
  })

  it("u1-A-16#010: the months to post again begin after the record's own", () => {
    expect(repostPeriod("2026-01", "2026-01-20")).toEqual({ from: "2026-02", to: "2026-12" })
    // Documents of the next year are not left out of the period.
    expect(repostPeriod("2026-01", "2027-03-05")).toEqual({ from: "2026-02", to: "2027-12" })
    expect(repostPeriod("2026-12", "2026-12-31")).toEqual({ from: "2027-01", to: "2027-12" })
    expect([nextMonth("2026-09"), nextMonth("2026-12")]).toEqual(["2026-10", "2027-01"])
  })

  it("u1-A-22b#010: each switch is its own, and «Retail» alone does not call for a month", () => {
    const change = (part: Partial<PolicyFields>) => needsMonth(NEW_POLICY, { ...NEW_POLICY, ...part })
    expect(change({ vatRetail: true })).toBe(false)
    expect(change({ vatWholesale: true })).toBe(true)
    expect(change({ vatWholesale: true, vatRetail: true })).toBe(true)
    expect(change({ costAccount: "721.05" })).toBe(true)
    expect(change({ stockValuation: "average" })).toBe(true)
    expect(change({})).toBe(false)
  })

  it("u1-A-17: a policy is not written without the month it applies from", () => {
    const body = { ...CHANGED, validFrom: "2026-03", seen: "2026-12-21T10:00:00.000Z", isNew: false }
    expect(policyWriteSchema.safeParse(body).success).toBe(true)
    const { validFrom: _month, ...without } = body
    for (const wrong of [without, { ...body, validFrom: "2026-13" }, { ...body, validFrom: "2026-03-15" }, { ...body, vatAccount: "21" }, { ...body, more: 1 }]) {
      expect(policyWriteSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false)
    }
    // A switch that is on with the account empty is a record like any other.
    expect(policyWriteSchema.safeParse({ ...body, vatAccount: "" }).success).toBe(true)
  })

  it("u1-A-09: a record of a tax page carries that page's values only", () => {
    const written = { validFrom: "2026-03", seen: "2026-12-21T10:00:00.000Z", isNew: true }
    expect(taxWriteSchema.safeParse({ ...written, page: "tax_system", taxSystem: "general" }).success).toBe(true)
    expect(taxWriteSchema.safeParse({ ...written, page: "vat", vatExempt: false, advanceInvoices: "always" }).success).toBe(true)
    expect(taxWriteSchema.safeParse({ ...written, page: "tax_system", taxSystem: "general", vatExempt: false }).success).toBe(false)
    expect(taxWriteSchema.safeParse({ ...written, page: "vat", vatExempt: false, advanceInvoices: "never" }).success).toBe(false)
  })

  it("asks the postings themselves as soon as there are any", () => {
    // Card 015 brings «erp_postings»: until its table is read here, a policy written over posted months would keep silent.
    if (!readFileSync("prisma/schema.prisma", "utf8").includes('@@map("erp_postings")')) return
    expect(readFileSync("src/lib/erp/books-state.ts", "utf8")).toMatch(/erpPosting|erp_postings/)
  })
})
