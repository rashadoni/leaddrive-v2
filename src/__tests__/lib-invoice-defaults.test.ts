/** What «Настройки → Счета» says a new invoice starts with. Until 2026-12-27 the page kept it and nothing read it. */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import { generateInvoiceNumber } from "@/lib/invoice-number"
import { invoiceDefaults } from "@/lib/invoices/defaults"
import { vatPercent } from "@/lib/invoices/vat-rate"

describe("a new invoice", () => {
  it("starts as before in a company that has set nothing", () => {
    for (const settings of [null, {}, { invoice: {} }]) expect(invoiceDefaults(settings)).toEqual({ numberPrefix: "INV-", paymentTerms: "net30", taxRate: 0.18, includeVat: false })
  })

  it("starts with VAT only in a company that said it pays VAT", () => {
    expect(["vat", "no_vat", "simplified", undefined].map((taxRegime) => invoiceDefaults({ invoice: { taxRegime, defaultTaxRate: 0.18 } }).includeVat)).toEqual([true, false, false, false])
  })

  it("takes the company's prefix, days to pay and VAT", () => {
    expect(invoiceDefaults({ invoice: { numberPrefix: "KP-", defaultPaymentTerms: "dueOnReceipt", defaultTaxRate: 0.08 } })).toEqual({ numberPrefix: "KP-", paymentTerms: "due_on_receipt", taxRate: 0.08, includeVat: false })
  })

  it.each([["INV", "INV-"], ["QF/", "QF/"], ["  hs ", "hs-"], ['a"b<', "ab-"], ["   ", "INV-"]])("the prefix %j is written %j", (typed, written) => {
    expect(invoiceDefaults({ invoice: { numberPrefix: typed } }).numberPrefix).toBe(written)
  })

  it("a prefix has a count of its own", async () => {
    const year = new Date().getFullYear()
    const taken = [`INV-${year}-00041`, `KP-${year}-00002`]
    const client = {
      organization: { findUnique: async () => ({ settings: { invoice: { numberPrefix: "KP" } } }) },
      invoice: { findMany: async ({ where }: { where: { invoiceNumber: { startsWith: string } } }) => taken.filter((number) => number.startsWith(where.invoiceNumber.startsWith)).map((invoiceNumber) => ({ invoiceNumber })) },
    }
    expect(await generateInvoiceNumber("org-1", client as never)).toBe(`KP-${year}-00003`)
  })

  it("says a rate in per cent, however the row keeps it", () => {
    expect([0.18, 18, 0.08, "0.18", 0].map(vatPercent)).toEqual([18, 18, 8, 18, 0])
  })
})
