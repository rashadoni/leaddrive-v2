import { describe, expect, it } from "vitest"
import { quoteLinesOfDeal, type DealLineForQuote } from "@/lib/cpq/deal-lines"
import { lineItemSchema, resolveQuoteLines } from "@/lib/cpq/line-input"

/** The deal's products as the first lines of its quote: what the quote's own route accepts and writes of them. */
const line = (over: Partial<DealLineForQuote>): DealLineForQuote => ({
  productId: "p", name: "Visitor Analytics", sku: null, quantity: 1, unitPrice: 20, discountPct: 0, billingPeriod: null, unit: null, priceTiers: null, ...over,
})
const written = (lines: DealLineForQuote[]) => resolveQuoteLines(quoteLinesOfDeal(lines).map((one) => lineItemSchema.parse(one)))
const TIERS = [{ from: 1, price: 25 }, { from: 6, price: 20 }]

describe("quoteLinesOfDeal", () => {
  it("keeps the quantity, the price, the discount and how the line is paid", () => {
    expect(written([line({ quantity: 8, discountPct: 10, billingPeriod: "month", unit: "kamera" })])[0])
      .toMatchObject({ quantity: "8", unitPrice: "20", lineDiscountPct: "10", lineTotal: "144", billingPeriod: "month", unit: "kamera", optional: false })
  })
  it("a line nobody priced goes «by agreement», never at zero", () => {
    expect(written([line({ unitPrice: null })])[0]).toMatchObject({ priceOnRequest: true, optional: true })
  })
  it("price steps go along while they give the deal's price; a typed price stays typed", () => {
    expect(written([line({ quantity: 8, priceTiers: TIERS })])[0]).toMatchObject({ unitPrice: "20", priceTiers: TIERS })
    expect(written([line({ quantity: 8, unitPrice: 17, priceTiers: TIERS })])[0]).toMatchObject({ unitPrice: "17", priceTiers: null })
  })
  it("part of a piece is accepted: 2.5 hours stay 2.5", () => {
    expect(written([line({ quantity: 2.5 })])[0]).toMatchObject({ quantity: "2.5", lineTotal: "50" })
  })
})
