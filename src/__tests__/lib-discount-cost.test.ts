import { describe, expect, it } from "vitest"
import { discountCostOf } from "@/lib/cpq/discount-cost"
import { editorLineOf, editorTermsOf } from "@/lib/cpq/editor"

const line = (id: string, quantity: number, unitPrice: number, over: Record<string, unknown> = {}) => editorLineOf({ id, productId: id, productName: id, quantity: String(quantity), unitPrice: String(unitPrice), billingPeriod: "once", ...over } as Parameters<typeof editorLineOf>[0])
const terms = (over: Record<string, unknown> = {}) => ({ ...editorTermsOf({}), ...over })

describe("the price of a discount", () => {
  it("a tenth off a margin of 40 % asks for a third more, a margin of 20 % — for twice as much", () => {
    const ten = terms({ onceDiscountMode: "pct", onceDiscountValue: "10" })
    expect(discountCostOf([line("a", 1, 100)], ten, { a: 60 })).toEqual({ state: "cut", full: 100, off: 10, before: 40, profit: 30, margin: 40, more: 33 })
    expect(discountCostOf([line("a", 1, 100)], ten, { a: 80 })).toMatchObject({ more: 100 })
    expect(discountCostOf([line("a", 1, 100)], ten, { a: 90 })).toMatchObject({ state: "gone", profit: 0, more: null })
  })
  it("counts a line's own discount and an amount too, and what is paid monthly over the counted months", () => {
    expect(discountCostOf([line("a", 1, 100, { lineDiscountAmount: "5" })], terms({ onceDiscountMode: "amount", onceDiscountValue: "5" }), { a: 60 })).toMatchObject({ off: 10, more: 33 })
    expect(discountCostOf([line("a", 1, 100, { billingPeriod: "month" })], terms({ monthlyDiscountPct: "10", termMonths: 24 }), { a: 60 })).toMatchObject({ full: 2400, off: 240, more: 33 })
  })
  it("options and prices by agreement are left out; VAT changes nothing", () => {
    const lines = [line("a", 1, 100), line("b", 1, 50, { optional: true }), line("c", 1, 0, { priceOnRequest: true })]
    expect(discountCostOf(lines, terms({ vatPct: "18" }), { a: 60 })).toEqual({ state: "plain", full: 100, profit: 40, margin: 40 })
  })
  it("goods priced below their cost lose with no discount at all", () => {
    expect(discountCostOf([line("a", 2, 10)], terms(), { a: 12 })).toMatchObject({ state: "below", profit: -4 })
  })
  it("is silent when no purchase price is kept, and names the line that lacks one", () => {
    expect(discountCostOf([line("a", 1, 100)], terms(), {})).toBeNull()
    expect(discountCostOf([], terms(), { a: 1 })).toBeNull()
    expect(discountCostOf([line("a", 1, 100), line("b", 1, 100)], terms(), { a: 1 })).toEqual({ state: "unknown", names: ["b"] })
  })
})
