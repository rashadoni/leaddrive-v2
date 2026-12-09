/**
 * A contract in two parts (src/lib/clm/contract-parts.ts) and the section discounts every reader of a protocol's
 * money takes (src/lib/clm/payment-schedule.ts, contract-documents.ts, protocol-invoice.ts). Prices are made up.
 */
import { describe, expect, it } from "vitest"
import { contractPartsFigures, defaultBillingDay, monthlyInvoices, partsProblem, partsProtocolLines, type ContractPartsInput } from "@/lib/clm/contract-parts"
import { discountedTotals, documentSigningText, documentTotals, linesFromInvoice, totalRows, type DocumentFacts } from "@/lib/clm/contract-documents"
import { discountsToStore, monthsOwed, protocolLayout, protocolTotals, sectionTotals, stageAmounts } from "@/lib/clm/payment-schedule"
import { protocolInvoice } from "@/lib/clm/protocol-invoice"
import { amendmentParagraphs } from "@/lib/clm/contract-amendment"

const day = (s: string) => new Date(`${s}T00:00:00.000Z`)

const INPUT: ContractPartsInput = {
  vatRate: 0.18,
  oneTime: { lines: [{ name: "Quraşdırma", quantity: 1, unitPrice: 6000 }], discountPct: 10, stages: [{ percent: 60, trigger: "signed", eventText: null }, { percent: 40, trigger: "act", eventText: null }] },
  monthly: {
    lines: [
      { name: "Lisenziya", unit: "istifadəçi", quantity: 3, unitPrice: 250 },
      { name: "Dəstək", quantity: 1, unitPrice: 450 },
    ],
    discountPct: 4,
    billingDay: 10,
    paymentDays: 10,
  },
}

describe("the two parts and the contract's amount", () => {
  it("counts each part after its own discount and the amount over the term's invoices", () => {
    const f = contractPartsFigures(INPUT, day("2026-12-10"), day("2027-12-09"))
    expect(f.oneTime).toMatchObject({ gross: 6000, discount: 600, discountPct: 10, subtotal: 5400, vatAmount: 972, totalAmount: 6372 })
    expect(f.monthly).toMatchObject({ gross: 1200, discount: 48, discountPct: 4, subtotal: 1152, vatAmount: 207.36, totalAmount: 1359.36 })
    expect(f.invoices.count).toBe(12)
    expect(f.amount).toBe(6372 + 12 * 1359.36)
    expect(f.amount).toBe(22684.32)
    // the shares add up to the one-time part to the cent
    expect(f.shares.map((s) => s.totalAmount)).toEqual([3823.2, 2548.8])
  })

  it("counts the monthly invoices the way the finance job makes them", () => {
    // Its own day: twelve months, twelve invoices.
    expect(monthlyInvoices(day("2026-12-10"), day("2027-12-09"), 10)).toMatchObject({ count: 12, first: day("2026-12-10"), last: day("2027-11-10") })
    // The 1st, for a contract from the 10th: the first month on the start day, and a thirteenth for the last days.
    const early = monthlyInvoices(day("2026-12-10"), day("2027-12-09"), 1)
    expect(early).toMatchObject({ count: 13, first: day("2026-12-10"), last: day("2027-12-01") })
    // The same months the job owes once the term is over.
    const owed = monthsOwed({ now: day("2027-12-09"), billingDay: 1, billedMonth: null, firstDay: day("2026-12-10"), lastDay: day("2027-12-09") })
    expect(owed).toHaveLength(12) // the job reaches 12 months back: the 13th, December 2026, is older than that window
    // No end: the first twelve, said so.
    expect(monthlyInvoices(day("2026-12-10"), null, 10)).toMatchObject({ count: 12, open: true })
    // An end before the first invoice: none.
    expect(monthlyInvoices(day("2026-12-10"), day("2026-12-09"), 10).count).toBe(0)
  })

  it("the default invoice day is the contract's own, and the 28th past it", () => {
    expect(defaultBillingDay(day("2026-12-10"))).toBe(10)
    expect(defaultBillingDay(day("2026-12-30"))).toBe(28)
  })

  it("Əlavə №1's lines are in sections, one-time first", () => {
    expect(partsProtocolLines(INPUT).map((l) => [l.name, l.section])).toEqual([
      ["Quraşdırma", "one_time"],
      ["Lisenziya", "monthly"],
      ["Dəstək", "monthly"],
    ])
  })

  it("says what keeps it from being a contract", () => {
    const start = day("2026-12-10")
    const end = day("2027-12-09")
    expect(partsProblem(INPUT, start, end)).toBeNull()
    expect(partsProblem({ ...INPUT, oneTime: { ...INPUT.oneTime, lines: [] }, monthly: { ...INPUT.monthly, lines: [] } }, start, end)?.code).toBe("NO_LINES")
    expect(partsProblem({ ...INPUT, oneTime: { ...INPUT.oneTime, stages: [] } }, start, end)).toMatchObject({ code: "NO_STAGES", section: "one_time" })
    expect(partsProblem({ ...INPUT, oneTime: { ...INPUT.oneTime, stages: [{ percent: 60, trigger: "signed", eventText: null }] } }, start, end)?.code).toBe("STAGES_SUM")
    expect(partsProblem({ ...INPUT, monthly: { ...INPUT.monthly, discountPct: 101 } }, start, end)).toMatchObject({ code: "DISCOUNT", section: "monthly" })
    expect(partsProblem({ ...INPUT, monthly: { ...INPUT.monthly, lines: [{ name: " ", quantity: 1, unitPrice: 1 }] } }, start, end)).toMatchObject({ code: "LINE_NAME", section: "monthly", line: 0 })
    expect(partsProblem(INPUT, start, day("2026-12-09"))).toMatchObject({ code: "NO_MONTHLY_INVOICE" })
    expect(partsProblem({ ...INPUT, monthly: { ...INPUT.monthly, billingDay: 29 } }, start, end)?.code).toBe("BILLING_DAY")
    // Only a monthly part: no payment order needed.
    expect(partsProblem({ ...INPUT, oneTime: { lines: [], discountPct: 0, stages: [] } }, start, end)).toBeNull()
  })
})

describe("a protocol section's discount", () => {
  const lines = partsProtocolLines(INPUT)
  const discounts = { one_time: 10, monthly: 4 }

  it("without a discount every total is what it was", () => {
    const plain = [{ quantity: 3, unitPrice: 33.33 }, { quantity: 1, unitPrice: 0.01 }]
    expect(discountedTotals(plain, 0.18)).toEqual({ ...documentTotals(plain, 0.18), gross: documentTotals(plain, 0.18).subtotal, discount: 0, discountPct: 0 })
    expect(protocolTotals(lines, 0.18)).toEqual(documentTotals(lines, 0.18))
  })

  it("the protocol keeps its sections after their discounts", () => {
    expect(protocolTotals(lines, 0.18, discounts)).toEqual({ subtotal: 6552, vatAmount: 1179.36, totalAmount: 7731.36 })
    // A discount lives only on a section that is there; a protocol without sections keeps none.
    expect(discountsToStore(lines, discounts)).toEqual({ oneTimeDiscountPct: 10, monthlyDiscountPct: 4 })
    expect(discountsToStore(lines.filter((l) => l.section === "monthly"), discounts)).toEqual({ oneTimeDiscountPct: null, monthlyDiscountPct: 4 })
    expect(discountsToStore(lines.map((l) => ({ ...l, section: null })), discounts)).toEqual({ oneTimeDiscountPct: null, monthlyDiscountPct: null })
  })

  it("prints as a row of its own under the section", () => {
    const rows = totalRows(lines.filter((l) => l.section === "one_time"), 0.18, 10, { gross: "Cəm", discount: "Endirim", subtotal: "Cəmi ƏDV-siz", vat: "ƏDV 18%" }, "Cəmi birdəfəlik")
    expect(rows.map((r) => [r.label, r.amount])).toEqual([
      ["Cəm", 6000],
      ["Endirim 10 %", -600],
      ["Cəmi ƏDV-siz", 5400],
      ["ƏDV 18%", 972],
      ["Cəmi birdəfəlik", 6372],
    ])
    const facts: DocumentFacts = {
      kind: "price_protocol", number: 1, documentDate: day("2026-12-10"), validFrom: day("2026-12-10"), validTo: day("2027-12-09"),
      contractNumber: "2026-001", contractDate: day("2026-12-10"), contractTitle: "Xidmət müqaviləsi",
      our: { name: "Biz MMC", director: null }, counterparty: { name: "Müştəri MMC", director: null }, invoiceNumber: null, vatRate: 0.18,
    }
    const layout = protocolLayout(lines, 0.18, { stages: INPUT.oneTime.stages, billingDay: 10, paymentDays: 10 }, "AZN", "az", discounts)
    const text = documentSigningText(facts, lines, "AZN", "az", layout)
    expect(text).toContain("Endirim 10 %: -600,00 AZN")
    expect(text).toContain("Endirim 4 %: -48,00 AZN")
    expect(text).toContain("Cəmi aylıq: 1 359,36 AZN")
    // the payment order names the shares of what is paid, after the discount
    expect(text).toContain("60 % (3 823,20 AZN)")
    expect(text).toContain("40 % (2 548,80 AZN)")
  })

  it("a share is of the one-time part after its discount", () => {
    const share = stageAmounts(sectionTotals(lines, 0.18, discounts).one_time, [60, 40])
    expect(share[0]).toEqual({ subtotal: 3240, vatAmount: 583.2, totalAmount: 3823.2 })
  })

  it("an invoice from the monthly lines carries the section's discount and comes to the month's total", () => {
    const made = protocolInvoice(lines.filter((l) => l.section === "monthly"), 0.18, discounts)
    expect(made.money.discountType).toBe("fixed")
    expect(Number(made.money.subtotal)).toBe(1200)
    expect(Number(made.money.discountAmount)).toBe(48)
    expect(Number(made.money.taxAmount)).toBe(207.36)
    expect(made.total).toBe(1359.36)
    expect(made.items.map((i) => [i.name, i.quantity, Number(i.unitPrice)])).toEqual([["Lisenziya", 3, 250], ["Dəstək", 1, 450]])
    // without a discount — the invoice it always was
    const plain = protocolInvoice(lines.filter((l) => l.section === "monthly"), 0.18, { one_time: 0, monthly: 0 })
    expect(plain.money.discountType).toBe("percentage")
    expect(plain.total).toBe(1416)
  })

  it("an act from such an invoice comes to what the invoice charged", () => {
    const act = linesFromInvoice([{ productId: null, name: "Lisenziya", quantity: 3, unitPrice: 250 }, { productId: null, name: "Dəstək", quantity: 1, unitPrice: 450 }], 48)
    expect(documentTotals(act, 0.18)).toEqual({ subtotal: 1152, vatAmount: 207.36, totalAmount: 1359.36 })
  })

  it("an amendment's «was / becomes» counts both sides under the base's discount", () => {
    const base = lines.map((l, i) => ({ ...l, id: `b${i}` }))
    const changed = base.map((l) => ({ ...l, baseLineId: l.id, unitPrice: l.name === "Dəstək" ? 550 : l.unitPrice }))
    const [first] = amendmentParagraphs(
      { changeKind: "lines", validFrom: day("2027-03-01"), newEndDate: null, clauseText: null, baseNumber: 1, base, lines: changed, vatRate: 0.18, currency: "AZN", discounts },
      "az",
    )
    // monthly: 1 300 less 4 % = 1 248, + 18 % = 1 472,64 (was 1 359,36)
    expect(first).toContain("1 359,36 AZN")
    expect(first).toContain("1 472,64 AZN")
  })
})
