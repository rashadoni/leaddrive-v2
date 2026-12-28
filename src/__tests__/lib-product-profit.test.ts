import { describe, expect, it } from "vitest"
import { marginOf, perPiece, priceToKeep, profitDays, profitReport, worstSeller, type SoldRow } from "@/lib/reports/product-profit"

const row = (itemId: string, quantity: number, revenue: number, cost: number, costed = quantity): SoldRow => ({ itemId, name: itemId, unit: "ədəd", quantity, revenue, costed, cost })
const report = (...rows: SoldRow[]) => profitReport(rows, { from: "2026-12-01", to: "2026-12-28" }, "AZN")

describe("profit by product", () => {
  it("is sales less cost, summed over the documents, the best first", () => {
    const made = report(row("Kofe", 3, 9, 5), row("Kofe", 2, 6, 3.5), row("Səhər yeməyi", 10, 70, 77.4))
    expect(made.items).toMatchObject([{ itemId: "Kofe", quantity: 5, revenue: 15, cost: 8.5, profit: 6.5 }, { itemId: "Səhər yeməyi", profit: -7.4 }])
    expect(made).toMatchObject({ revenue: 85, profit: -0.9, loss: -7.4, losing: 1 })
    expect(worstSeller(made)?.itemId).toBe("Səhər yeməyi")
    expect([marginOf(made.items[0]), perPiece(made.items[1], made.items[1].cost), priceToKeep(made.items[1])]).toEqual([43, 7.74, 7.74])
  })
  it("a return takes its sale back; one of the same period leaves nothing", () => {
    expect(report(row("Kofe", 3, 9, 5), row("Kofe", -1, -3, -1.67)).items).toMatchObject([{ quantity: 2, revenue: 6, cost: 3.33, profit: 2.67 }])
    expect(report(row("Kofe", 3, 9, 5), row("Kofe", -3, -9, -5)).items).toEqual([])
  })
  it("a sale without a cost, or with half of it, stands apart and is in no total", () => {
    const made = report(row("Kofe", 3, 9, 5), row("Çay", 4, 8, 0, 0), row("Kofe", 6, 18, 5, 3))
    expect(made.items).toMatchObject([{ itemId: "Kofe", quantity: 3, profit: 4 }])
    expect(made.unknown).toEqual([{ itemId: "Kofe", name: "Kofe", unit: "ədəd", quantity: 6, revenue: 18 }, { itemId: "Çay", name: "Çay", unit: "ədəd", quantity: 4, revenue: 8 }])
    expect([made.revenue, made.profit]).toEqual([9, 4])
  })
  it("the price to keep is never rounded into a loss, and nothing is divided by nothing", () => {
    expect(priceToKeep({ ...report(row("A", 3, 1, 10)).items[0] })).toBe(3.34)
    const back = report(row("A", -1, -5, -4)).items[0]
    expect([marginOf(back), perPiece(back, back.revenue), priceToKeep(back)]).toEqual([null, null, null])
  })
  it("the periods are whole days of the company's calendar", () => {
    expect(profitDays("month", "2027-03-15")).toEqual({ from: "2027-03-01", to: "2027-03-15" })
    expect(profitDays("last", "2027-01-15")).toEqual({ from: "2026-12-01", to: "2026-12-31" })
    expect(profitDays("quarter", "2027-05-15")).toEqual({ from: "2027-04-01", to: "2027-05-15" })
    expect(profitDays("year", "2027-05-15")).toEqual({ from: "2027-01-01", to: "2027-05-15" })
  })
})
