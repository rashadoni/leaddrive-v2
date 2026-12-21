/** Finance → «ƏDV»: the months one after another (src/lib/finance/vat/chain.ts) — what one month leaves to the next. */
import { describe, expect, it } from "vitest"
import { dueDay, lastDay, nextMonth, vatMonths, type InvoiceRow, type ReceiptRow, type VatInputs } from "@/lib/finance/vat/chain"

const azn = (manat: number) => Math.round(manat * 100)
const invoice = (id: string, day: string, net: number, over: Partial<InvoiceRow> = {}): InvoiceRow => ({
  id, serial: `MT${id}`, direction: "inbox", kind: "defaultInvoice", state: "accepted", day, party: "s", name: "Satıcı",
  net18: azn(net), vat: azn(net * 0.18), goods18: 0, net0: 0, netExempt: 0, sources: [], ...over,
})
const sale = (id: string, day: string, net: number, party = "c") => invoice(id, day, net, { direction: "outbox", party, name: party })
const money = (id: string, day: string, net: number, party = "c", over: Partial<ReceiptRow> = {}): ReceiptRow => ({ id, day, party, name: party, amount: azn(net), net: azn(net), old: false, ...over })
const pay = (id: string, invoiceId: string | null, day: string, vat: number) => ({ id, invoiceId, day, vat: azn(vat) })
const run = (over: Partial<VatInputs>, upTo = "2026-11") => vatMonths({
  start: "2026-10", openingDebt: 0, invoices: [], payments: [], receipts: [], later: {}, declared: {},
  special: { "2026-10": [], "2026-11": [], "2026-12": [] }, ...over,
}, upTo)

describe("months", () => {
  it("know their ends across a year and a leap February", () => {
    expect([nextMonth("2026-12"), nextMonth("2026-01", -1), lastDay("2028-02"), dueDay("2026-12")]).toEqual(["2027-01", "2025-12", "2028-02-29", "2027-01-20"])
  })
})

describe("a supplier's invoice", () => {
  it("is set off in the month its VAT is paid, half by half, and never twice", () => {
    const [october, november] = run({ invoices: [invoice("a", "2026-10-05", 1000)], payments: [pay("1", "a", "2026-10-20", 90), pay("2", "a", "2026-11-03", 90)] })
    expect([october.lines["308"].vat, november.lines["308"].vat]).toEqual([azn(90), azn(90)])
    expect(vatMonths({ start: "2026-10", openingDebt: 0, invoices: [invoice("a", "2026-10-05", 1000)], payments: [pay("1", "a", "2026-10-20", 180)], receipts: [], later: {}, declared: {}, special: {} }, "2026-12").map((m) => m.lines["308"].vat)).toEqual([azn(180), 0, 0])
  })

  it("counts what was paid before the first month as set off then", () => {
    const [october] = run({ invoices: [invoice("a", "2026-09-05", 1000)], payments: [pay("0", "a", "2026-09-20", 90), pay("1", "a", "2026-10-20", 90)] })
    expect(october.lines["308"].vat).toBe(azn(90))
    expect(october.purchasesView[0]).toMatchObject({ before: azn(90), left: 0 })
  })

  it("cancelled after its month was sent gives the VAT back in the first open month, and the sent one stands", () => {
    const base = { payments: [pay("1", "a", "2026-10-20", 180)] }
    const [october] = run({ ...base, invoices: [invoice("a", "2026-10-05", 1000)] }, "2026-10")
    const declared = { "2026-10": { lines: october.lines, states: october.states } }
    const [sent, november] = run({ ...base, declared, invoices: [invoice("a", "2026-10-05", 1000, { state: "void" })] })
    expect(sent.moved).toBe(false)
    expect(sent.lines["308"].vat).toBe(azn(180))
    expect(november.lines["324"].vat).toBe(azn(180))
    expect(november.lines["326"].vat).toBe(azn(180))
  })

  it("cancelled before the first month is nobody's to give back", () => {
    const [october] = run({ invoices: [invoice("a", "2026-09-05", 1000, { state: "void" })], payments: [pay("1", "a", "2026-09-20", 180)] })
    expect(october.lines["324"].vat).toBe(0)
  })

  it("returned in part takes back only that part", () => {
    const back = invoice("r", "2026-11-10", 200, { direction: "outbox", kind: "returnInvoice", sources: ["MTa"] })
    const [october, november] = run({ invoices: [invoice("a", "2026-10-05", 1000), back], payments: [pay("1", "a", "2026-10-20", 180)] })
    expect([october.lines["308"].vat, november.lines["324"].vat]).toEqual([azn(180), azn(36)])
  })

  it("not approved yet waits, and «not this month» stops the question for that month only", () => {
    const facts = { invoices: [invoice("a", "2026-10-05", 1000, { state: "awaiting" })], payments: [pay("1", "a", "2026-10-20", 180)] }
    expect(run(facts)[0].issues.map((i) => i.code)).toEqual(["invoice_awaiting"])
    const [october, november] = run({ ...facts, later: { "2026-10": ["a"] } })
    expect([october.ready, october.lines["308"].vat]).toEqual([true, 0])
    expect(november.issues.map((i) => i.code)).toEqual(["invoice_awaiting"])
  })
})

describe("a customer", () => {
  it("pays a debt first and the rest ahead; the advance then covers the next sale", () => {
    const [october, november] = run({
      invoices: [sale("1", "2026-10-02", 1000), sale("2", "2026-11-02", 700)],
      receipts: [money("p", "2026-10-15", 1500)],
    })
    expect(october.lines["301"].vat).toBe(azn(270))
    expect(october.lines["301.1.2.7"]).toEqual({ supplied: 0, received: azn(500) })
    expect(november.lines["301"].vat).toBe(0)
    expect(november.lines["301.1.2.7"].supplied).toBe(azn(500))
    expect(november.lines["307.1"]).toEqual({ before: 0, arisen: azn(200), settled: 0, after: azn(200) })
  })

  it("who owed before the first month settles that debt, and no more than it", () => {
    const [october] = run({ openingDebt: azn(300), receipts: [money("p", "2026-10-15", 500, "old", { old: true })] })
    expect(october.lines["307.1"]).toEqual({ before: azn(300), arisen: 0, settled: azn(300), after: 0 })
    expect(october.lines["301.1.2.7"].received).toBe(azn(200))
  })

  it("is not one with another: money of one never closes the debt of the other", () => {
    const [october] = run({ invoices: [sale("1", "2026-10-02", 1000, "x")], receipts: [money("p", "2026-10-15", 1000, "y")] })
    expect(october.lines["307.1"].after).toBe(azn(1000))
    expect(october.lines["301.1.2.7"].received).toBe(azn(1000))
  })
})

describe("a sent month", () => {
  it("is «moved» when money of that month is found later, and the next one says the debts differ", () => {
    const [october] = run({ invoices: [sale("1", "2026-10-02", 1000)] }, "2026-10")
    const declared = { "2026-10": { lines: JSON.parse(JSON.stringify(october.lines)), states: october.states } }
    expect(run({ declared, invoices: [sale("1", "2026-10-02", 1000)] })[0].moved).toBe(false)
    const [moved, november] = run({ declared, invoices: [sale("1", "2026-10-02", 1000)], receipts: [money("p", "2026-10-29", 700)] })
    expect(moved.moved).toBe(true)
    expect(moved.lines["326"].vat).toBe(azn(126))
    expect(november.issues.map((i) => i.code)).toContain("debt_differs_from_declared")
  })
})

describe("what stops a month from being ready", () => {
  const stops = (over: Partial<VatInputs>) => run(over, "2026-10")[0]
  it("special cases nobody was asked about, and any that were named", () => {
    expect(stops({ special: {} })).toMatchObject({ ready: false, specialAsked: true })
    expect(stops({}).ready).toBe(true)
    expect(stops({ special: { "2026-10": ["import"] } }).ready).toBe(false)
  })
  it("sales without VAT, unknown kinds of invoice, a return of nothing known, other currencies", () => {
    const what = (over: Partial<VatInputs>) => stops(over).issues.map((i) => ("what" in i ? i.what : i.code))
    expect(what({ invoices: [{ ...sale("1", "2026-10-02", 100), netExempt: 5 }] })).toEqual(["exempt"])
    expect(what({ invoices: [invoice("1", "2026-10-02", 100, { kind: "advanceInvoice" })] })).toEqual(["other_kind"])
    expect(what({ invoices: [invoice("1", "2026-10-02", 100, { kind: "returnInvoice", sources: ["MT?"] })] })).toEqual(["return_unclear"])
    expect(what({ receipts: [money("p", "2026-10-02", 5, "c", { foreign: true })] })).toEqual(["foreign_currency"])
  })
})
