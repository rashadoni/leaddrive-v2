import { beforeEach, describe, expect, it, vi } from "vitest"

const org = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, asked: [] as string[], rates: {} as Record<string, string> }))
vi.mock("@/lib/prisma", () => ({ prisma: { organization: { findUnique: async () => ({ settings: org.settings }), findFirst: async () => ({ settings: org.settings }) }, currency: { findFirst: async () => null } } }))
vi.mock("@/lib/erp/currency-rates-store", () => ({ rateOn: async (_org: string, currency: string, day: string) => { org.asked.push(`${currency} ${day}`); return org.rates[currency] ? { rate: org.rates[currency], day, source: "bank" } : null } }))

import { approvalAmount, limitCurrency } from "@/lib/procurement/approval-amount"

/** The sum of an order as the approval limits see it (2026-12-29: 900 $ passed the limit of 1 000 ₼ as «900»). */
describe("an order's sum in the currency of the limits", () => {
  beforeEach(() => { org.settings = {}; org.asked = []; org.rates = { USD: "1.7", EUR: "2" } })

  it("a company that named no currency keeps its limits in manats, not in dollars", async () => {
    expect(await limitCurrency("a")).toBe("AZN")
    expect(await approvalAmount("a", 1000, "AZN")).toBe(1000)
    expect(await approvalAmount("a", 900, "USD")).toBe(1530)
    org.settings = { invoice: { defaultCurrency: "USD" } }
    expect(await limitCurrency("a")).toBe("USD")
    expect(await approvalAmount("a", 1700, "AZN")).toBe(1000)
    expect(await approvalAmount("a", 850, "EUR")).toBe(1000)
  })

  it("asks for the rate of the company's own day: after midnight in Baku it is still yesterday in UTC", async () => {
    await approvalAmount("a", 1, "USD", new Date("2026-12-29T20:36:00Z"))
    await approvalAmount("a", 1, "USD", new Date("2026-12-29T19:59:00Z"))
    expect(org.asked).toEqual(["USD 2026-12-30", "USD 2026-12-29"])
  })

  it("does not guess when nobody knows the rate", async () => {
    org.rates = {}
    expect(await approvalAmount("a", 5, "USD")).toBeNull()
    expect(await approvalAmount("a", 5, "XYZ")).toBeNull()
  })
})
