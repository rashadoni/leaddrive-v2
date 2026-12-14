import { describe, expect, it } from "vitest"
import { dealLinesFromQuote, matchDealLines, ownProductValues, quoteLinesFromDeal, saysTheSameToDeal, type QuoteForDeal, type QuoteForDealLine } from "@/lib/cpq/deal-from-quote"
import { lineItemSchema, resolveQuoteLines } from "@/lib/cpq/line-input"
import { dealAmount } from "@/lib/deals/line-items"

/** «Если я отправляю КП, карточка должна сама изменяться везде, где есть данные» (owner 2026-12-14). */
const line = (over: Partial<QuoteForDealLine>): QuoteForDealLine => ({
  productId: null, productName: "CRM", sku: null, unit: null, quantity: 20, unitPrice: 50, lineTotal: 1000,
  billingPeriod: "month", optional: false, priceOnRequest: false, ...over,
})
const quote = (over: Partial<QuoteForDeal> = {}): QuoteForDeal => ({
  currency: "AZN",
  validUntil: new Date("2026-12-31T00:00:00Z"),
  lineItems: [
    line({ productId: "p-crm" }),
    line({ productId: "p-field", productName: "Route & Field mobil tətbiq" }),
    line({ productName: "1C inteqrasiyası", quantity: 1, unitPrice: 5000, lineTotal: 5000, billingPeriod: "once", optional: true }),
  ],
  ...over,
})

describe("a quote's lines as its deal keeps them", () => {
  it("takes what the customer pays for, with how it is paid; an option is not sold yet", () => {
    const lines = dealLinesFromQuote(quote())
    expect(lines.map((l) => [l.name, l.quantity, l.unitPrice, l.discountPct, l.billingPeriod])).toEqual([
      ["CRM", 20, 50, 0, "month"],
      ["Route & Field mobil tətbiq", 20, 50, 0, "month"],
    ])
    // The deal's own rule: monthly lines over 12 months, no VAT.
    expect(dealAmount(lines)).toBe(24_000)
  })

  it("a line's percent stays a percent; a sum off the line and the block's discount go into the price", () => {
    const lines = dealLinesFromQuote(quote({
      monthlyDiscountPct: 10,
      lineItems: [
        line({}),
        line({ productName: "Quraşdırma", quantity: 1, unitPrice: 1000, lineTotal: 850, lineDiscountPct: 15, billingPeriod: "once" }),
        line({ productName: "Təlim", quantity: 2, unitPrice: 300, lineTotal: 500, lineDiscountAmount: 100, billingPeriod: "once" }),
      ],
    }))
    expect(lines.map((l) => [l.unitPrice, l.discountPct])).toEqual([[45, 0], [1000, 15], [250, 0]])
    expect(dealAmount(lines)).toBe(900 * 12 + 850 + 500)
  })

  it("only a change of the offer is news to the deal", () => {
    expect(saysTheSameToDeal(quote(), quote())).toBe(true)
    expect(saysTheSameToDeal(quote(), quote({ validUntil: new Date("2027-01-15T00:00:00Z") }))).toBe(false)
    expect(saysTheSameToDeal(quote(), quote({ monthlyDiscountPct: 5 }))).toBe(false)
  })

  it("a line of the same product keeps its id, so what was bought for it stays; the rest are new", () => {
    const matched = matchDealLines([{ id: "l1", productId: "p-field", name: "köhnə ad" }, { id: "l2", productId: null, name: "Başqa" }], dealLinesFromQuote(quote()))
    expect(matched.map((l) => l.id)).toEqual([undefined, "l1"])
  })
})

describe("own fields that name the product", () => {
  const product = { fieldName: "product", fieldType: "select", options: ["Visitor Analytics", "CRM", "1C inteqrasiyası"], adminOnly: false }
  const lines = dealLinesFromQuote(quote())
  it("a list with an option called like the quote's product takes it, in the option's own spelling", () => {
    expect(ownProductValues([{ ...product, options: ["Visitor Analytics", "crm"] }], { product: "Visitor Analytics" }, lines)).toEqual({ product: "crm" })
  })
  it("leaves a value that is already one of the products, a field only the administrator changes, and lists about something else", () => {
    expect(ownProductValues([product], { product: "CRM" }, lines)).toEqual({})
    expect(ownProductValues([{ ...product, adminOnly: true }], {}, lines)).toEqual({})
    expect(ownProductValues([{ ...product, options: ["Bakı", "Gəncə"] }, { ...product, fieldType: "text", options: [] }], {}, lines)).toEqual({})
  })
})

describe("a new quote of a deal starts with the deal's products", () => {
  it("their prices, percents and periods; a part of a service; a line without a price is «by agreement», not free", () => {
    const base = { productId: null, sku: null, unit: null, discountPct: 0, billingPeriod: null }
    const lines = quoteLinesFromDeal([
      { ...base, productId: "p-crm", name: "CRM", quantity: 20, unitPrice: 50, discountPct: 10, billingPeriod: "month", unit: "istifadəçi" },
      { ...base, name: "Təlim", quantity: 1.5, unitPrice: 200 },
      { ...base, name: "1C inteqrasiyası", quantity: 1, unitPrice: null },
    ])
    for (const line of lines) expect(lineItemSchema.safeParse(line).success, line.productName).toBe(true)
    const resolved = resolveQuoteLines(lines.map((line) => lineItemSchema.parse(line)))
    expect(resolved.map((l) => [l.productName, l.billingPeriod, Number(l.lineTotal), l.optional])).toEqual([
      ["CRM", "month", 900, false], ["Təlim", "once", 300, false], ["1C inteqrasiyası", "once", 0, true],
    ])
  })
})
