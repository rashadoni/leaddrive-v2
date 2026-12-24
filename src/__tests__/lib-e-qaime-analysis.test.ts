// «Analysis» and «Tax risks» of the e-qaimə tab: the figures themselves. The routes, the lock and the other
// organization are e-qaime-postgres.test.ts; the screens are finance-e-qaime-insight-ui.test.ts.
import { describe, expect, it } from "vitest"
import { analyseEQaime, analysisRanges, analysisSince, billRefusalOf, type AnalysisInvoice } from "@/lib/finance/e-qaime-analysis"
import { CHECKS_PER_PRESS, eQaimeRisks } from "@/lib/finance/e-qaime-risks"
import type { StoredTaxCheck } from "@/lib/clm/counterparty-check-store"

const TODAY = "2026-12-24"
let serial = 0
function invoice(over: Partial<AnalysisInvoice> & { sum?: number; price?: number; quantity?: number; product?: string } = {}): AnalysisInvoice {
  const { sum, price = 10, quantity = 10, product = "Kərpic", ...rest } = over
  const net = sum ?? price * quantity
  serial += 1
  return {
    id: `i${serial}`, serialNumber: `MT${serial}`, direction: "inbox", kind: "defaultInvoice", status: "approved", day: "2026-12-10",
    counterpartyVoen: "1700000011", counterpartyName: "Gəncə Kərpic", net: String(net), vat: String(net * 0.18),
    items: [{ name: product, unit: "ədəd", quantity: String(quantity), cost: String(net) }], ...rest,
  }
}

describe("the period and the one it is compared with", () => {
  it.each([
    ["thisMonth", "2026-12-01", "2026-12-24", "2026-11-01", "2026-11-24"],
    ["lastMonth", "2026-11-01", "2026-11-30", "2026-10-01", "2026-10-31"],
    ["quarter", "2026-10-01", "2026-12-24", "2026-07-01", "2026-09-24"],
    ["year", "2026-01-01", "2026-12-24", "2025-01-01", "2025-12-24"],
  ] as const)("%s", (period, from, to, from2, to2) => {
    expect(analysisRanges(period, TODAY)).toEqual({ range: { from, to }, previous: { from: from2, to: to2 } })
  })
  it("in January last month is December, and the 31st meets a shorter month at its last day", () => {
    expect(analysisRanges("lastMonth", "2027-01-15").range).toEqual({ from: "2026-12-01", to: "2026-12-31" })
    expect(analysisRanges("thisMonth", "2027-03-31").previous).toEqual({ from: "2027-02-01", to: "2027-02-28" })
  })
  it("reads back far enough for twelve months and for last year", () => {
    expect(analysisSince("thisMonth", TODAY)).toBe("2026-01-01")
    expect(analysisSince("year", TODAY)).toBe("2025-01-01")
  })
})

describe("what was bought and sold", () => {
  it("leaves the cancelled out, subtracts returns on their own side, and counts advances apart", () => {
    const found = analyseEQaime([
      invoice({ sum: 1000 }),
      invoice({ sum: 500, status: "canceled" }),
      invoice({ sum: 200, kind: "returnInvoice", direction: "outbox" }), // we gave goods back: purchases are smaller
      invoice({ sum: 3000, direction: "outbox", counterpartyVoen: "1900000049", counterpartyName: "Ağ Şəhər" }),
      invoice({ sum: 100, kind: "returnInvoice", counterpartyVoen: "1900000049", counterpartyName: "Ağ Şəhər" }), // a customer's
      invoice({ sum: 700, kind: "advanceInvoice" }),
      invoice({ sum: 400, day: "2026-11-20" }),
      invoice({ sum: 999, day: "2026-11-28" }), // after the same day of the month before
    ], "thisMonth", TODAY)
    expect(found.bought).toEqual({ net: 800, vat: 144, count: 2, before: 400, change: 100 })
    expect(found.sold).toEqual({ net: 2900, vat: 522, count: 2, before: 0, change: null })
    expect(found.leftOut).toBe(1)
    expect(found.months.at(-1)).toEqual({ month: "2026-12", bought: 800, sold: 2900 })
    expect(found.months.at(-2)).toEqual({ month: "2026-11", bought: 1399, sold: 0 })
    expect(found.months).toHaveLength(12)
  })
  it("one supplier under two spellings of its name is one, by its VÖEN", () => {
    const found = analyseEQaime([invoice({ sum: 300 }), invoice({ sum: 100, counterpartyName: "GƏNCƏ KƏRPİC ASC" }), invoice({ sum: 600, counterpartyVoen: "1111111111", counterpartyName: "B" })], "thisMonth", TODAY)
    expect(found.suppliers.map((one) => [one.voen, one.net, one.count, one.share])).toEqual([["1111111111", 600, 1, 60], ["1700000011", 400, 2, 40]])
  })
  it("adds six-decimal sums without losing a qəpik", () => {
    expect(analyseEQaime(Array.from({ length: 1000 }, () => invoice({ net: "0.333333", vat: "0", items: [] })), "thisMonth", TODAY).bought.net).toBe(333.33)
  })
})

describe("whose prices moved", () => {
  it("compares with the last price before the period and says what the period cost more", () => {
    const [one, ...rest] = analyseEQaime([
      invoice({ day: "2026-09-01", price: 8 }),
      invoice({ day: "2026-11-28", price: 10 }),
      invoice({ day: "2026-12-05", price: 11, quantity: 100 }),
      invoice({ day: "2026-12-20", price: 12, quantity: 50 }),
    ], "thisMonth", TODAY).prices
    expect(rest).toEqual([])
    expect(one).toMatchObject({ before: 10, beforeDay: "2026-11-28", now: 12, nowDay: "2026-12-20", change: 20, extra: 200 })
  })
  it("another supplier's price, another unit and a line without a quantity are no comparison", () => {
    expect(analyseEQaime([
      invoice({ day: "2026-11-01", price: 5, counterpartyVoen: "1111111111" }),
      invoice({ day: "2026-11-02", items: [{ name: "Kərpic", unit: "palet", quantity: "1", cost: "900" }] }),
      invoice({ day: "2026-11-03", items: [{ name: "Kərpic", unit: "ədəd", quantity: null, cost: "900" }] }),
      invoice({ day: "2026-12-05", price: 11 }),
    ], "thisMonth", TODAY).prices).toEqual([])
  })
  it("a cheaper one is said too, below zero", () => {
    expect(analyseEQaime([invoice({ day: "2026-11-01", price: 10 }), invoice({ price: 9 })], "thisMonth", TODAY).prices[0]).toMatchObject({ change: -10, extra: -10 })
  })
})

it("a bill is made only of goods bought and not cancelled", () => {
  const of = (direction: string, kind: string | null, status = "approved") => billRefusalOf({ direction, kind, status })
  expect(of("inbox", "defaultInvoice")).toBeNull()
  expect([of("outbox", "defaultInvoice"), of("inbox", "returnInvoice"), of("outbox", "returnInvoice"), of("inbox", "advanceInvoice"), of("inbox", "agent")]).toEqual(Array(5).fill("NOT_A_PURCHASE"))
  expect(of("inbox", "defaultInvoice", "canceled")).toBe("INVOICE_DEAD")
})

describe("tax risks", () => {
  const NOW = new Date("2026-12-24T09:00:00Z")
  const check = (voen: string, over: Partial<StoredTaxCheck["facts"]> = {}, checkedAt = "2026-12-20T09:00:00Z"): StoredTaxCheck => ({
    voen, checkedAt, questions: 0, checkedBy: null,
    facts: { voen, card: { active: true, vatPayer: true, director: "Əli" } as StoredTaxCheck["facts"]["card"], risky: { listed: false, since: null }, changes: [], debt: { amount: 0, asOf: "2026-12-19" }, ...over },
  })
  const about = (voen: string, sum: number, over: Partial<AnalysisInvoice> = {}) => invoice({ counterpartyVoen: voen, counterpartyName: voen, sum, ...over })
  const checks = (...list: StoredTaxCheck[]) => new Map(list.map((one) => [one.voen, one]))

  it("puts those that need attention first and sums what was bought from them", () => {
    const view = eQaimeRisks(
      [about("1000000001", 100), about("1000000002", 1000), about("1000000003", 50), about("1000000004", 9000), about("1000000005", 10)],
      [{ voen: "1400000000", name: "Bizim" }],
      checks(check("1000000001"), check("1000000002", { risky: { listed: true, since: "2026-10-01" } }), check("1000000003", { changes: [{ field: "director", date: "2026-11-01" }] }), check("1000000005", { risky: null })), NOW)
    expect(view.parties.map((one) => [one.voen, one.state])).toEqual([["1000000002", "bad"], ["1000000003", "warn"], ["1000000004", "unchecked"], ["1000000005", "partly"], ["1000000001", "good"]])
    expect([view.badBought, view.badVat]).toEqual([1000, 180])
    expect(view.parties[0].reasons).toEqual(["risky"])
    expect(view.own).toMatchObject([{ voen: "1400000000", state: "unchecked" }])
  })
  it("never calls a company nobody asked about clean, and asks ten at most: the unchecked and biggest first, then the old", () => {
    const many = Array.from({ length: 14 }, (_, i) => about(String(2000000000 + i), i + 1))
    const all = eQaimeRisks(many, [], new Map(), NOW)
    expect(all.counts.unchecked).toBe(14)
    expect(all.next).toHaveLength(CHECKS_PER_PRESS)
    expect(all.next[0]).toBe("2000000013")
    const kept = eQaimeRisks([about("1000000001", 5000), about("1000000002", 1), about("1000000003", 1)], [], checks(check("1000000001", {}, "2026-10-01T00:00:00Z"), check("1000000003")), NOW)
    expect(kept.next).toEqual(["1000000002", "1000000001"])
  })
  it("counts what waits for our approval, and parties without a VÖEN", () => {
    const view = eQaimeRisks([
      about("1000000001", 100, { status: "onApproval", day: "2026-12-20" }), about("1000000001", 200, { status: "onApproval", day: "2026-12-01" }),
      about("1000000001", 300, { status: "onApproval", direction: "outbox" }), about("1000000001", 400, { status: "canceled" }),
      invoice({ counterpartyVoen: null, counterpartyName: "Foreign Ltd" }),
    ], [], new Map(), NOW)
    expect(view.waiting).toEqual({ count: 2, oldest: "2026-12-01", sum: 354 })
    expect(view.withoutVoen).toBe(1)
  })
})
