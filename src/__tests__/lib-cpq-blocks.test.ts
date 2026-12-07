import { describe, expect, it } from "vitest"
import { blockOf, optionalLineFigures, previewLineTotal, quoteBlocks, toCents } from "@/lib/cpq/blocks"
import { lineItemSchema, quoteTermsProblem, resolveQuoteLines, rollUpQuoteBlocks } from "@/lib/cpq/line-input"

const CAMERA = [
  { from: 1, price: 25 },
  { from: 6, price: 20 },
  { from: 21, price: 15 },
]

// The quote the owner could not write: 8 cameras a month, one setup, 1C by agreement.
const OFFER = [
  { billingPeriod: "month", lineTotal: "160.00" },
  { billingPeriod: "once", lineTotal: "150.00" },
  { billingPeriod: "once", optional: true, priceOnRequest: true, lineTotal: "0" },
]

describe("a quote in blocks", () => {
  it("never adds what is paid monthly to what is paid once", () => {
    const blocks = quoteBlocks({ lines: OFFER })
    expect(blocks.month.total).toBe(160)
    expect(blocks.once.total).toBe(150)
    expect(blocks.year.lineCount).toBe(0)
    expect(blocks.optionalCount).toBe(1)
    expect(blocks.hasRecurring).toBe(true)
    // No term named: the value stands for twelve months.
    expect(blocks.countedMonths).toBe(12)
    expect(blocks.contractValue).toBe(150 + 160 * 12)
    expect(blocks.subtotal).toBe(310)
  })

  it("adds VAT to each block on its own and counts the term the quote names", () => {
    const blocks = quoteBlocks({ lines: OFFER, vatPct: 18, termMonths: 12 })
    expect(blocks.month).toMatchObject({ gross: 160, net: 160, vat: 28.8, total: 188.8 })
    expect(blocks.once).toMatchObject({ gross: 150, net: 150, vat: 27, total: 177 })
    expect(blocks.contractValue).toBe(2442.6)
    expect(quoteBlocks({ lines: OFFER, vatPct: 18, termMonths: 24 }).contractValue).toBe(4708.2)
  })

  it("discounts a block before its VAT; the one-time block may take an amount, a recurring one only a percent", () => {
    const blocks = quoteBlocks({
      lines: OFFER,
      vatPct: 18,
      discounts: { month: { pct: 10, amount: 100 }, once: { amount: 50, pct: 10 } },
    })
    // 160 − 10 % = 144; the amount on a monthly block is ignored.
    expect(blocks.month).toMatchObject({ discount: 16, discountPct: 10, net: 144, vat: 25.92, total: 169.92 })
    // The amount wins over the percent on the one-time block.
    expect(blocks.once).toMatchObject({ discount: 50, discountPct: null, net: 100, vat: 18, total: 118 })
  })

  it("never discounts a block below zero", () => {
    const blocks = quoteBlocks({ lines: [{ billingPeriod: "once", lineTotal: "40" }], discounts: { once: { amount: 500 } } })
    expect(blocks.once).toMatchObject({ discount: 40, net: 0, total: 0 })
  })

  it("counts a yearly block once per started year of the term", () => {
    const lines = [{ billingPeriod: "year", lineTotal: "1200" }]
    expect(quoteBlocks({ lines }).contractValue).toBe(1200)
    expect(quoteBlocks({ lines, termMonths: 12 }).contractValue).toBe(1200)
    expect(quoteBlocks({ lines, termMonths: 13 }).contractValue).toBe(2400)
    expect(quoteBlocks({ lines, termMonths: 24 }).contractValue).toBe(2400)
  })

  it("reads a quote written before blocks exactly as it read: one one-time block", () => {
    const blocks = quoteBlocks({
      lines: [{ lineTotal: "1000.00" }, { billingPeriod: null, lineTotal: "500.00" }],
      discounts: { once: { amount: "0", pct: "10" } },
    })
    expect(blocks.hasRecurring).toBe(false)
    expect(blocks.subtotal).toBe(1500)
    expect(blocks.once.discount).toBe(150)
    expect(blocks.contractValue).toBe(1350)
  })

  it("puts an optional line and a line by agreement outside every sum", () => {
    expect(blockOf({ billingPeriod: "month", optional: true })).toBe("optional")
    expect(blockOf({ billingPeriod: "once", priceOnRequest: true })).toBe("optional")
    const blocks = quoteBlocks({ lines: [{ billingPeriod: "month", optional: true, lineTotal: "999" }] })
    expect(blocks.month.lineCount).toBe(0)
    expect(blocks.contractValue).toBe(0)
  })

  it("the optional block's discount lowers each option on its own, in cents, and enters no total", () => {
    const lines = [...OFFER, { billingPeriod: "once", optional: true, lineTotal: "250" }, { billingPeriod: "month", optional: true, lineTotal: "4500" }]
    const plain = quoteBlocks({ lines, vatPct: 18, termMonths: 12 })
    const discounted = quoteBlocks({ lines, vatPct: 18, termMonths: 12, discounts: { optional: { pct: 10 } } })
    expect(discounted.optionalDiscountPct).toBe(10)
    expect({ ...discounted, optionalDiscountPct: 0 }).toEqual(plain)
    expect(optionalLineFigures("250", 10)).toEqual({ gross: 250, discount: 25, net: 225 })
    expect(optionalLineFigures("4500", "12.5")).toEqual({ gross: 4500, discount: 562.5, net: 3937.5 })
    // 0.285 × 10 % rounds half-up per line; nothing below zero, nothing past 100 %.
    expect(optionalLineFigures("0.285", 10)).toEqual({ gross: 0.29, discount: 0.03, net: 0.26 })
    expect(optionalLineFigures("100", 250)).toEqual({ gross: 100, discount: 100, net: 0 })
    expect(optionalLineFigures("100", null)).toEqual({ gross: 100, discount: 0, net: 100 })
    expect(quoteTermsProblem({ optionalDiscountPct: 101 })).toBe("optionalDiscountPct must be between 0 and 100")
    expect(quoteTermsProblem({ optionalDiscountPct: "15" })).toBeNull()
    // The two numbers the quote stores do not move.
    expect(rollUpQuoteBlocks(lines, { optionalDiscountPct: 50 })).toMatchObject({ subtotal: rollUpQuoteBlocks(lines, {}).subtotal, totalAmount: rollUpQuoteBlocks(lines, {}).totalAmount })
  })

  it("counts in whole cents", () => {
    expect(toCents("0.285")).toBe(29)
    expect(toCents(0.1 + 0.2)).toBe(30)
    expect(toCents("1234.5")).toBe(123450)
    expect(toCents(null)).toBe(0)
    // 3 × 33.33 at 18 % — the sum a float would print as 117.98820000000001.
    const blocks = quoteBlocks({ lines: [{ billingPeriod: "month", lineTotal: "99.99" }], vatPct: 18 })
    expect(blocks.month.vat).toBe(18)
    expect(blocks.month.total).toBe(117.99)
    expect(previewLineTotal({ quantity: 3, unitPrice: "33.33", lineDiscountPct: 10 })).toBe(89.99)
  })
})

describe("a quote line as the routes write it", () => {
  const parse = (line: Record<string, unknown>) => lineItemSchema.parse(line)

  it("prices a stepped line by its quantity, whatever unit price the request carried", () => {
    const [eight, thirty] = resolveQuoteLines([
      parse({ productName: "Visitor Analytics", productType: "subscription", quantity: 8, unitPrice: 1, billingPeriod: "month", unit: " kamera ", priceTiers: CAMERA }),
      parse({ productName: "Visitor Analytics", productType: "subscription", quantity: 30, unitPrice: 25, billingPeriod: "month", priceTiers: CAMERA }),
    ])
    expect(eight).toMatchObject({ unitPrice: "20", lineTotal: "160", billingPeriod: "month", unit: "kamera", optional: false, priceOnRequest: false, priceTiers: CAMERA })
    expect(thirty).toMatchObject({ unitPrice: "15", lineTotal: "450" })
  })

  it("writes a line by agreement without a price, a discount or a total, and as an option", () => {
    const [line] = resolveQuoteLines([
      parse({ productName: "1C", unitPrice: 500, lineDiscountPct: 10, priceOnRequest: true, optional: false, priceTiers: CAMERA }),
    ])
    expect(line).toMatchObject({ unitPrice: "0", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "0", optional: true, priceOnRequest: true, priceTiers: null, billingPeriod: "once" })
  })

  it("keeps a line from a client that knows nothing of blocks as a one-time line", () => {
    const [line] = resolveQuoteLines([parse({ productName: "Laptop", productType: "hardware", quantity: 2, unitPrice: "100", lineDiscountAmount: "20" })])
    expect(line).toMatchObject({ billingPeriod: "once", unit: null, optional: false, priceOnRequest: false, priceTiers: null, unitPrice: "100", lineTotal: "180" })
  })

  it("refuses steps that do not start from one", () => {
    expect(lineItemSchema.safeParse({ productName: "X", unitPrice: 1, priceTiers: [{ from: 2, price: 1 }] }).success).toBe(false)
  })

  it("rolls the lines up into the two numbers a quote stores", () => {
    const lines = resolveQuoteLines([
      parse({ productName: "Visitor Analytics", productType: "subscription", quantity: 8, unitPrice: 0, billingPeriod: "month", priceTiers: CAMERA }),
      parse({ productName: "Setup", productType: "service", quantity: 1, unitPrice: 150, billingPeriod: "once" }),
      parse({ productName: "1C", unitPrice: 0, priceOnRequest: true }),
    ])
    const rolled = rollUpQuoteBlocks(lines, { vatPct: 18, termMonths: 12 })
    expect(rolled.subtotal).toBe("310.00")
    expect(rolled.totalAmount).toBe("2442.60")
  })

  it("refuses a percent outside 0–100 in the quote's terms", () => {
    expect(quoteTermsProblem({ vatPct: 18, monthlyDiscountPct: "10" })).toBeNull()
    expect(quoteTermsProblem({ vatPct: 101 })).toContain("vatPct")
    expect(quoteTermsProblem({ monthlyDiscountPct: -1 })).toContain("monthlyDiscountPct")
    expect(quoteTermsProblem({ yearlyDiscountPct: "abc" })).toContain("yearlyDiscountPct")
  })
})
