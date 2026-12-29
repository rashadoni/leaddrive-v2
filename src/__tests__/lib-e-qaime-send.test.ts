// An invoice of the CRM as a draft of the tax portal (src/lib/finance/e-qaime-send/draft.ts): the sums, the gaps, the body.
import { describe, expect, it } from "vitest"
import { codeKey, maySend, portalDraft, portalLines, sendGaps, sendStage, unitOf, type SendInvoice } from "@/lib/finance/e-qaime-send/draft"

const own = { name: "«Nümunə Reklam» MMC", voen: "1700987651" }
const line = (id: string, over = {}) => ({ id, name: `Mal ${id}`, quantity: 1, total: 100, unit: null, code: "4911109000", ...over })
const invoice = (over: Partial<SendInvoice> = {}): SendInvoice => ({
  id: "i", number: "INV-1", status: "sent", currency: "AZN", day: "2026-12-26", customer: { id: "c", name: "«Bərəkət Market» MMC", voen: "1701100021" },
  includeVat: true, taxRate: 0.18, subtotal: 3400, discount: 0, vat: 612, total: 4012,
  lines: [line("a", { name: "Bannerlər", quantity: 24, total: 3000 }), line("b", { name: "Quraşdırma", total: 400, code: "9901100000" })], ...over,
})
const kinds = (one: SendInvoice, who = own) => sendGaps(one, who).map((gap) => gap.kind)

describe("the lines of the draft", () => {
  it("price times quantity, the base under the 18 % column, units by the portal's own codes", () => {
    const draft = portalDraft(invoice()) as { items: Record<string, unknown>[]; receiver: unknown }
    expect(draft).toMatchObject({ kind: "defaultInvoice", type: "current", receiver: { tin: "1701100021", name: "«Bərəkət Market» MMC" }, invoiceComment: "INV-1" })
    expect(draft.items).toMatchObject([
      { productName: "Bannerlər", productGroupCode: "4911109000", unit: "ədəd", unitCode: "666", quantity: 24, pricePerUnit: 125, cost: 3000, vat18: 3000, vatFree: 0 },
      { productName: "Quraşdırma", productGroupCode: "9901100000", unit: "xidmət", unitCode: null, quantity: 1, cost: 400, vat18: 400 },
    ])
  })
  it("the invoice's discount is divided to the cent, the last line takes what is left", () => {
    const one = invoice({ subtotal: 100, discount: 10, vat: 16.2, total: 106.2, lines: [line("a", { total: 33.33 }), line("b", { total: 33.33 }), line("c", { total: 33.34 })] })
    expect(portalLines(one).map((row) => row.net)).toEqual([30, 30, 30])
    const odd = invoice({ subtotal: 100, discount: 0.01, vat: 18, total: 117.99, lines: [line("a", { total: 50, quantity: 3 }), line("b", { total: 50 })] })
    expect(portalLines(odd).reduce((sum, row) => sum + row.net, 0)).toBeCloseTo(99.99, 6)
    expect(kinds(odd)).toEqual([])
  })
  it("a sale without VAT stands under «not taxed»; a free line at the end takes no remainder", () => {
    const one = invoice({ includeVat: false, subtotal: 50, vat: 0, total: 50, lines: [line("a", { total: 50, quantity: 7 }), line("gift", { total: 0 })] })
    expect(kinds(one)).toEqual([])
    expect((portalDraft(one) as { items: unknown[] }).items).toMatchObject([{ vat18: 0, vatFree: 49.999999 }])
  })
  it("knows a unit however it is written", () => {
    expect([unitOf("шт.", null), unitOf("Ədəd", null), unitOf("kg", null), unitOf("м²", null), unitOf("qutu", null)].map((unit) => [unit.unit, unit.unitCode])).toEqual([["ədəd", "666"], ["ədəd", "666"], ["kq", "529937"], ["m2", "6666"], ["qutu", null]])
  })
})

describe("what keeps an invoice from the portal", () => {
  it("each thing by its own name", () => {
    expect(kinds(invoice())).toEqual([])
    expect(kinds(invoice(), { ...own, voen: "" })).toEqual(["own"])
    expect(kinds(invoice({ customer: { id: null, name: "Aysel", voen: null } }))).toEqual(["voen"])
    expect(kinds(invoice({ customer: { id: "c", name: "Biz", voen: own.voen } }))).toEqual(["self"])
    expect(kinds(invoice({ currency: "USD" }))).toEqual(["currency"])
    expect(kinds(invoice({ taxRate: 0.08 }))).toEqual(["rate"])
    expect(kinds(invoice({ total: 4100 }))).toEqual(["sum"])
    expect(kinds(invoice({ status: "draft" }))).toEqual(["status"])
    expect(kinds(invoice({ lines: [] }))).toEqual(["lines"])
  })
  it("one good on two lines is asked about once; an older rate written as 18 is 18 %", () => {
    const gaps = sendGaps(invoice({ taxRate: 18, lines: [line("a", { name: "Çap", total: 3000, code: null }), line("b", { name: " çap ", total: 400, code: "49" })] }), own)
    expect(gaps).toEqual([{ kind: "code", line: "a", name: "Çap" }])
    expect(codeKey(" İşıqlı  LÖVHƏ")).toBe("işıqlı lövhə")
  })
})

it("the portal's word is stronger than ours, and a refused one may go again", () => {
  expect([sendStage(null, null), sendStage({ state: "dropped" }, null), sendStage({ state: "loaded" }, null), sendStage({ state: "sent" }, "sent"), sendStage({ state: "sent" }, "agreed"), sendStage({ state: "sent" }, "refused"), sendStage({ state: "sent" }, "off")])
    .toEqual(["none", "none", "loaded", "waits", "agreed", "returned", "returned"])
  expect((["none", "ready", "loading", "loaded", "refused", "waits", "agreed", "returned"] as const).filter(maySend)).toEqual(["none", "refused", "returned"])
})
