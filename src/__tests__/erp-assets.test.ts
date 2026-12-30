/**
 * «Оборудование» (ERP card 047h): the count of the wear by itself — the figures the program writes month by month (rules U2-B-644, U2-B-645).
 */
import { describe, expect, it } from "vitest"
import { firstWear, percentOf, standing, sumOf, sumsProblem, wearByMonths, wearOfMonth, yearsAhead, type WearOf } from "@/lib/erp/assets"

const thing = (cost: string, percent: string, starts: string, more: Partial<WearOf> = {}): WearOf => ({ cost, opened: "0", starts, terms: [{ from: starts, method: "balance", percent }], ...more })

describe("the wear of a thing", () => {
  it("u2-B-645: of a declining balance the year takes a part of what was left in January, the month a twelfth, December the rest", () => {
    const lorry = thing("75000.00", "25", "2024-01")
    expect(wearOfMonth(lorry, "2024-01")).toBe("1562.50")
    expect(wearOfMonth(lorry, "2024-12")).toBe("1562.50")
    expect(wearOfMonth(lorry, "2025-01")).toBe("1171.88")
    expect(wearOfMonth(lorry, "2025-11")).toBe("1171.88")
    // 14 062,50 of the year less eleven months.
    expect(wearOfMonth(lorry, "2025-12")).toBe("1171.82")
    expect(standing(lorry, "2025-12")).toEqual({ worn: "32812.50", left: "42187.50" })
  })

  it("u2-B-644: bought in September, it wears from September; one that was there before the books — from the month after the day of the balances; the next year begins from what is left", () => {
    expect(firstWear("2024-09-17", "warehouse")).toBe("2024-09")
    expect(firstWear("2024-12-31", "warehouse")).toBe("2024-12")
    expect(firstWear("2024-12-31", "owned")).toBe("2025-01")
    const welder = thing("1000.00", "25", "2024-10")
    expect(wearByMonths(welder, "2024-12").map((one) => one.amount)).toEqual(["20.83", "20.83", "20.84"])
    expect(wearOfMonth(welder, "2025-01")).toBe("19.53")
  })

  it("u2-B-645: in equal parts it is worn out in its years, and no month of kopecks is left behind", () => {
    const shelves = thing("1000.00", "20", "2024-04", { terms: [{ from: "2024-04", method: "linear", percent: "20" }] })
    const months = wearByMonths(shelves, "2035-12")
    expect(months[0]).toEqual({ month: "2024-04", amount: "16.67" })
    expect(months.length).toBe(60)
    expect(standing(shelves, "2035-12")).toEqual({ worn: "1000.00", left: "0.00" })
  })

  it("brought in the middle of a year with wear behind it, it goes on as it went", () => {
    const whole = thing("12000.00", "20", "2023-01")
    const { worn } = standing(whole, "2025-06")
    const moved = thing("12000.00", "20", "2025-07", { opened: worn })
    expect(wearOfMonth(moved, "2025-07")).toBe(wearOfMonth(whole, "2025-07"))
    expect(standing(moved, "2025-12").left).toBe(standing(whole, "2025-12").left)
  })

  it("other terms stand from their month, and the month it left is its last", () => {
    const oven = thing("6000.00", "20", "2026-01", { terms: [{ from: "2026-01", method: "balance", percent: "20" }, { from: "2026-07", method: "balance", percent: "30" }], left: "2026-09" })
    expect(wearOfMonth(oven, "2026-06")).toBe("100.00")
    expect(wearOfMonth(oven, "2026-07")).toBe("150.00")
    expect(wearOfMonth(oven, "2026-09")).toBe("150.00")
    expect(wearOfMonth(oven, "2026-10")).toBe("0.00")
    expect(standing(oven, "2027-12")).toEqual({ worn: "1050.00", left: "4950.00" })
  })

  it("the years ahead are drawn by the same count", () => {
    expect(yearsAhead(thing("18000.00", "20", "2027-01"), "2026", 3)).toEqual([
      { year: "2026", left: "18000.00", worn: "0.00" }, { year: "2027", left: "14400.00", worn: "3600.00" }, { year: "2028", left: "11520.00", worn: "2880.00" },
    ])
    expect(yearsAhead(thing("6000.00", "20", "2026-01", { left: "2027-06" }), "2026")).toEqual([{ year: "2026", left: "4800.00", worn: "1200.00" }, { year: "2027", left: "4320.00", worn: "480.00" }])
  })

  it("reads what a person writes", () => {
    expect(sumOf("1 200,5")).toBe("1200.50")
    expect(sumOf("12,345")).toBeNull()
    expect(percentOf("12,5 %")).toBe("12.50")
    expect(percentOf("0")).toBeNull()
    expect(percentOf("101")).toBeNull()
    expect(sumsProblem("100.00", "120.00")).toEqual({ field: "worn", problem: "more" })
    expect(sumsProblem("0.00", "0.00")).toEqual({ field: "cost", problem: "zero" })
    expect(sumsProblem("100.00", "100.00")).toBeNull()
  })
})
