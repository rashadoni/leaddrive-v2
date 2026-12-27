// The company's money, movement by movement (owner 2026-12-27, «Банк» and the panel): what a figure is made of, the months
// and what they went on, the search and the periods. The panel, «Bank» and its list count with these functions alone.
import { describe, expect, it } from "vitest"
import { foldText, moneyOf, moneyYear, NOT_CHECKED, ofSide, periodChips, pickMoney, readPeriod, wentOn, type MoneyRow } from "@/lib/finance/money/money"

let at = 0
const row = (on: string, amount: number, over: Partial<MoneyRow> = {}): MoneyRow => ({
  key: `k${++at}`, on, amount, currency: "AZN", who: "«Nümunə» MMC", what: null, doc: null, category: amount < 0 ? "İcarə" : null, account: "a1", state: "bank", counted: true, line: null, by: null, undo: null, books: null, ...over,
})

describe("a figure", () => {
  it("is made of what is counted: a transfer between own accounts and a line left out are in no sum", () => {
    expect(moneyOf([row("2026-12-01", 1000.1), row("2026-12-02", -300.05), row("2026-12-03", -500, { counted: false }), row("2026-12-04", 0.1, { state: "new" })])).toEqual({ came: 1000.2, went: 300.05, left: 700.15 })
    expect(moneyOf([])).toEqual({ came: 0, went: 0, left: 0 })
  })
})

describe("a year of money", () => {
  const rows = [
    row("2026-01-05", 1000), row("2026-01-09", -400), row("2026-02-01", -400), row("2026-02-03", -900, { category: "bank:salary" }), row("2026-02-04", -70, { category: NOT_CHECKED, state: "new" }),
    row("2026-02-05", 50, { state: "nodate" }), row("2025-12-31", 7777), row("2026-02-06", 5, { currency: "USD" }), row("2026-02-07", -60, { counted: false }),
  ]
  it("keeps the month of the movement, one currency and only what is counted", () => {
    const year = moneyYear(rows, 2026, "AZN", [{ month: 1, amount: 700 }, { month: 1, amount: 300 }])
    expect(year.months[0]).toEqual({ came: 1000, went: 400, plan: 1000, noDay: 0 })
    expect(year.months[1]).toEqual({ came: 50, went: 1370, plan: null, noDay: 1 })
    expect(year.months.slice(2).every((month) => month.came === 0 && month.went === 0)).toBe(true)
    // the largest first
    expect(year.went.map((one) => one.category)).toEqual(["bank:salary", "İcarə", NOT_CHECKED])
    expect(moneyYear(rows, 2026, "USD").months[1].came).toBe(5)
  })

  it("names five of what it went on; what nobody checked and the rest stand apart, and together they are the whole", () => {
    const many = Array.from({ length: 8 }, (_, index) => row("2026-03-01", -(index + 1) * 10, { category: `C${index}` }))
    const year = moneyYear([...many, row("2026-03-02", -33, { category: NOT_CHECKED, state: "new" }), row("2026-03-03", -7, { category: null })], 2026, "AZN")
    const march = wentOn(year, 2)
    expect(march.named.map((one) => one.amount)).toEqual([80, 70, 60, 50, 40])
    expect(march.unchecked).toBe(33)
    expect(march.rest).toBe(30 + 20 + 10 + 7)
    expect(march.named.reduce((sum, one) => sum + one.amount, 0) + march.unchecked + march.rest).toBe(year.months[2].went)
    expect(wentOn(year, null)).toEqual(march)
    expect(wentOn(year, 0)).toEqual({ named: [], unchecked: 0, rest: 0 })
  })
})

describe("the list", () => {
  const rows = [
    row("2026-12-01", 1360.5, { who: "«Şəhər Kafe» MMC", what: "Avadanlığa xidmət", doc: { kind: "invoice", number: "INV-2026-00131", href: "" } }),
    row("2026-12-02", -64, { account: "cash", state: "cash" }), row("2026-12-03", -900, { state: "missing", category: "bank:salary" }), row("2026-12-04", 12, { currency: "USD", account: "a2" }),
  ]
  const all = { currency: "AZN", account: null, category: null, search: "" }
  it("is found by a name without the marks, a number and a sum as people type it", () => {
    const by = (search: string) => pickMoney(rows, { ...all, search }).map((one) => one.amount)
    expect(by("seher kafe")).toEqual([1360.5])
    expect(by("00131")).toEqual([1360.5])
    expect(by("1360,50")).toEqual([1360.5])
    expect(by("1360.5")).toEqual([1360.5])
    expect(by("avadanliga XIDMET")).toEqual([1360.5])
    expect(by("yoxdur")).toEqual([])
    expect(foldText("İŞIQ Ğəzəl")).toBe("isiq gezel")
  })
  it("one account, one category, one side", () => {
    expect(pickMoney(rows, { ...all, account: "cash" }).map((one) => one.amount)).toEqual([-64])
    expect(pickMoney(rows, { ...all, category: "bank:salary" }).map((one) => one.amount)).toEqual([-900])
    expect(pickMoney(rows, { ...all, currency: "USD" }).map((one) => one.amount)).toEqual([12])
    expect(ofSide(rows, "missing").map((one) => one.amount)).toEqual([-900])
    expect(ofSide(rows, "in").map((one) => one.amount)).toEqual([1360.5, 12])
    expect(ofSide(rows, "out")).toHaveLength(2)
    expect(ofSide(rows, null)).toHaveLength(4)
  })
})

describe("a period", () => {
  const today = new Date("2027-01-15T00:00:00.000Z")
  it("is a month or a year; anything else is this month", () => {
    expect(readPeriod("2026-12", today)).toEqual({ id: "2026-12", from: new Date("2026-12-01T00:00:00.000Z"), to: new Date("2026-12-31T23:59:59.999Z") })
    expect(readPeriod("2026", today).to).toEqual(new Date("2026-12-31T23:59:59.999Z"))
    for (const bad of [null, "", "2026-13", "всё", "1999", "2026-1"]) expect(readPeriod(bad, today).id, String(bad)).toBe("2027-01")
  })
  it("offers this month, three before it, the year — and the one somebody came with", () => {
    expect(periodChips(today, "2027-01")).toEqual(["2027-01", "2026-12", "2026-11", "2026-10", "2027"])
    expect(periodChips(today, "2026-03")).toEqual(["2027-01", "2026-12", "2026-11", "2026-10", "2026-03", "2027"])
    expect(periodChips(today, "2025")).toEqual(["2027-01", "2026-12", "2026-11", "2026-10", "2027", "2025"])
  })
})
