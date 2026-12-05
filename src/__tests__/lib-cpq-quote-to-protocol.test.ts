/**
 * What an accepted quote hands to its contract (src/lib/cpq/quote-to-protocol.ts): the price
 * protocol in sections, the contract's last day, and when the first monthly invoice may come.
 */
import { describe, expect, it } from "vitest"
import { documentTotals, lineAmount } from "@/lib/clm/contract-documents"
import { quoteBlocks } from "@/lib/cpq/blocks"
import { quoteToProtocol, termEndDate, type AcceptedQuoteLine } from "@/lib/cpq/quote-to-protocol"

const line = (over: Partial<AcceptedQuoteLine> & { lineTotal: number }): AcceptedQuoteLine => ({
  productId: null,
  productName: "Line",
  unit: null,
  quantity: 1,
  billingPeriod: "once",
  optional: false,
  priceOnRequest: false,
  ...over,
})

// The Visitor Analytics quote of the mockup: 8 cameras at 20 a month, setup 150 once,
// 1C integration by agreement, a yearly support line, and an optional Excel report.
const cameras = line({ productId: "p-cam", productName: "Visitor Analytics — camera", unit: "camera", quantity: 8, billingPeriod: "month", lineTotal: 160 })
const setup = line({ productId: "p-setup", productName: "Setup", unit: "branch", quantity: 1, billingPeriod: "once", lineTotal: 150 })
const onec = line({ productId: "p-1c", productName: "1C integration", billingPeriod: "once", priceOnRequest: true, optional: true, lineTotal: 0 })
const report = line({ productName: "Daily Excel report", billingPeriod: "month", optional: true, lineTotal: 30 })

const accepted = new Date("2026-12-05T14:30:00Z")

describe("quoteToProtocol", () => {
  it("puts monthly lines in the monthly section and the rest in one-time; options and «by agreement» stay out", () => {
    const protocol = quoteToProtocol({ lines: [cameras, setup, onec, report], vatPct: 18 }, accepted)
    expect(protocol.lines.map((l) => [l.name, l.section, l.quantity, l.unitPrice])).toEqual([
      ["Visitor Analytics — camera", "monthly", 8, 20],
      ["Setup", "one_time", 1, 150],
    ])
    expect(protocol.lines[0]).toMatchObject({ productId: "p-cam", unit: "camera" })
    expect(protocol.vatRate).toBe(0.18)
    expect(protocol.validFrom.toISOString()).toBe("2026-12-05T00:00:00.000Z")
  })

  it("a quote without monthly lines gives a protocol without sections and no monthly billing", () => {
    const protocol = quoteToProtocol({ lines: [setup], vatPct: 0 }, accepted)
    expect(protocol.lines).toHaveLength(1)
    expect(protocol.lines[0].section).toBeNull()
    expect(protocol.billingDay).toBeNull()
    expect(protocol.billedMonth).toBeNull()
  })

  it("a yearly line is invoiced once, so it goes to the one-time section", () => {
    const yearly = line({ productName: "Support", billingPeriod: "year", lineTotal: 600 })
    const protocol = quoteToProtocol({ lines: [cameras, yearly] }, accepted)
    expect(protocol.lines.map((l) => l.section)).toEqual(["monthly", "one_time"])
  })

  it("block discounts are inside the prices, and each block's lines add up to the block's net to the cent", () => {
    const a = line({ productName: "A", quantity: 3, billingPeriod: "month", lineTotal: 100 })
    const b = line({ productName: "B", quantity: 7, billingPeriod: "month", lineTotal: 33.33 })
    const c = line({ productName: "C", quantity: 1, billingPeriod: "once", lineTotal: 99.99 })
    const quote = { lines: [a, b, c], monthlyDiscountPct: 10, discountAmount: 9.99, vatPct: 18 }
    const protocol = quoteToProtocol(quote, accepted)
    const blocks = quoteBlocks({ lines: quote.lines, discounts: { once: { amount: 9.99 }, month: { pct: 10 } }, vatPct: 18 })
    const sum = (section: string) => protocol.lines.filter((l) => l.section === section).reduce((s, l) => s + lineAmount(l), 0)
    expect(sum("monthly")).toBeCloseTo(blocks.month.net, 2)
    expect(sum("one_time")).toBeCloseTo(blocks.once.net, 2)
    // The protocol's own totals are what the customer accepted, VAT included.
    const totals = documentTotals(protocol.lines, protocol.vatRate)
    expect(totals.totalAmount).toBeCloseTo(blocks.month.total + blocks.once.total, 1)
  })

  it("without a trial the first monthly invoice is due this month, on the acceptance day", () => {
    const protocol = quoteToProtocol({ lines: [cameras] }, accepted)
    expect(protocol.billingDay).toBe(5)
    expect(protocol.billedMonth).toBe("2026-11")
  })

  it("a 14-day trial moves the first invoice to the day the trial ends, and nothing is due before it", () => {
    const protocol = quoteToProtocol({ lines: [cameras], trialDays: 14 }, accepted)
    expect(protocol.billingDay).toBe(19)
    expect(protocol.billedMonth).toBe("2026-11")
    const late = quoteToProtocol({ lines: [cameras], trialDays: 30 }, accepted)
    // 5 Dec + 30 days = 4 Jan: December counts as invoiced, the first invoice comes on 4 January.
    expect(late.billingDay).toBe(4)
    expect(late.billedMonth).toBe("2026-12")
  })

  it("a first invoice on the 29th–31st moves to the 1st of the next month — never earlier, never inside the trial", () => {
    const protocol = quoteToProtocol({ lines: [cameras] }, new Date("2026-12-30T09:00:00Z"))
    expect(protocol.billingDay).toBe(1)
    expect(protocol.billedMonth).toBe("2026-12")
    // 15 Jan + 14 days = 29 Jan: invoiced on 1 February, January counts as done
    const trial = quoteToProtocol({ lines: [cameras], trialDays: 14 }, new Date("2027-01-15T09:00:00Z"))
    expect([trial.billingDay, trial.billedMonth]).toEqual([1, "2027-01"])
    expect(quoteToProtocol({ lines: [cameras] }, new Date("2027-02-28T09:00:00Z")).billingDay).toBe(28)
  })

  it("the term gives the contract's last day; no term — no last day", () => {
    expect(quoteToProtocol({ lines: [cameras], termMonths: 12 }, accepted).endDate?.toISOString()).toBe("2027-12-04T00:00:00.000Z")
    expect(quoteToProtocol({ lines: [cameras], termMonths: null }, accepted).endDate).toBeNull()
  })
})

describe("termEndDate", () => {
  it("counts whole months and ends the day before", () => {
    expect(termEndDate(new Date("2026-01-01T00:00:00Z"), 12).toISOString()).toBe("2026-12-31T00:00:00.000Z")
    expect(termEndDate(new Date("2026-01-31T00:00:00Z"), 1).toISOString()).toBe("2026-02-27T00:00:00.000Z")
    expect(termEndDate(new Date("2026-03-15T08:00:00Z"), 6).toISOString()).toBe("2026-09-14T00:00:00.000Z")
  })
})
