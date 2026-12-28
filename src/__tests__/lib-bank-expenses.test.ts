import { describe, expect, it } from "vitest"
import { checkExpenses, doublesIn, payeeOf, regularsIn, type SpentLine } from "@/lib/finance/bank-statement/expenses"

let next = 0
const line = (on: string, amount: number, over: Partial<SpentLine> = {}): SpentLine => ({ id: `l${++next}`, on, amount, currency: "AZN", name: "«Yol Logistika» MMC", taxId: null, account: null, purpose: "Daşınma, hesab 311", document: null, category: null, ...over })
const monthly = (months: string[], amount: number | number[], over: Partial<SpentLine> = {}) => months.map((month, index) => line(`${month}-05`, Array.isArray(amount) ? amount[index] : amount, { name: "Foto Stok Pro", purpose: "Abunə", ...over }))
const M = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]

describe("the payee of a line", () => {
  it("is its VÖEN, else its name without quotes and marks, else its account, else a card's purpose without numbers", () => {
    const none = { name: null, taxId: null, account: null, purpose: null }
    expect(payeeOf({ ...none, name: "X", taxId: "1701445512" })).toBe("t:1701445512")
    expect(payeeOf({ ...none, name: "«Sürət Net» MMC" })).toBe(payeeOf({ ...none, name: "SURET NET MMC" }))
    expect(payeeOf({ ...none, purpose: "CARD 4821 GOOGLE ADS 05.12" })).toBe(payeeOf({ ...none, purpose: "CARD 4821 GOOGLE ADS 05.11" }))
    expect(payeeOf(none)).toBeNull()
  })
})

describe("one payment twice", () => {
  it("is the same sum, payee and purpose within three days", () => {
    expect(doublesIn([line("2026-12-03", 1240), line("2026-12-03", 1240)])).toMatchObject([{ kind: "double", amount: 1240 }])
    expect(doublesIn([line("2026-12-03", 1240), line("2026-12-06", 1240)])).toHaveLength(1)
    expect(doublesIn([line("2026-12-03", 1240), line("2026-12-07", 1240)])).toEqual([])
    expect(doublesIn([line("2026-12-03", 1240), line("2026-12-03", 1240, { purpose: "Daşınma, hesab 312" })])).toEqual([])
    expect(doublesIn([line("2026-12-03", 1240), line("2026-12-03", 1240, { currency: "USD" })])).toEqual([])
  })
  it("is not two lines of two bills, nor salaries, taxes, fees and own transfers", () => {
    expect(doublesIn([line("2026-12-03", 1240, { document: "bill:a" }), line("2026-12-03", 1240, { document: "bill:b" })])).toEqual([])
    expect(doublesIn([line("2026-12-03", 1240, { document: "bill:a" }), line("2026-12-03", 1240)])).toHaveLength(1)
    for (const category of ["salary", "tax", "transfer", "fee"]) expect(doublesIn([line("2026-12-03", 900, { category }), line("2026-12-03", 900, { category })])).toEqual([])
  })
  it("keeps its key whichever way the lines are read", () => {
    const [a, b] = [line("2026-12-03", 1240), line("2026-12-04", 1240)]
    expect(doublesIn([b, a])[0].key).toBe(doublesIn([a, b])[0].key)
  })
})

describe("what leaves every month", () => {
  it("is one payment a month about the same day, three months on end, still going on", () => {
    expect(regularsIn(monthly(M.slice(-3), 89), "2026-12-28")).toMatchObject([{ name: "Foto Stok Pro", amount: 89, dayOfMonth: 5, months: 3 }])
    // This month's is still ahead.
    expect(regularsIn(monthly(M.slice(3, 6), 89), "2026-12-02")).toHaveLength(1)
    expect(regularsIn(monthly(M.slice(0, 3), 89), "2026-12-28")).toEqual([])
    expect(regularsIn(monthly(["2026-10", "2026-12"], 89), "2026-12-28")).toEqual([])
    expect(regularsIn([...monthly(M.slice(-3), 89), line("2026-11-20", 89, { name: "Foto Stok Pro" })], "2026-12-28")).toEqual([])
    expect(regularsIn(monthly(M.slice(-3), [89, 500, 89]), "2026-12-28")).toEqual([])
  })
  it("takes the turn of a month as neighbouring days", () => {
    const rent = [line("2026-10-01", 2400, { name: "Plaza" }), line("2026-11-02", 2400, { name: "Plaza" }), line("2026-12-01", 2400, { name: "Plaza" })]
    expect(regularsIn(rent, "2026-12-28")).toHaveLength(1)
  })
  it("one that became dearer says from what to what; a few qəpik are no news", () => {
    const [found] = checkExpenses(monthly(M.slice(2), [130, 130, 130, 130, 177]), "2026-12-28").findings
    expect(found).toMatchObject({ kind: "dearer", amount: 47, was: 130, now: 177, percent: 36, months: 4 })
    expect(checkExpenses(monthly(M.slice(2), [130, 130, 130, 130, 131]), "2026-12-28").findings).toEqual([])
  })
  it("half a year with no document is asked about; one that pays bills is not", () => {
    expect(checkExpenses(monthly(M, 89), "2026-12-28").findings).toMatchObject([{ kind: "monthly", amount: 89, months: 7, total: 623 }])
    expect(checkExpenses(monthly(M, 89, { document: "bill:x" }), "2026-12-28").findings).toEqual([])
    expect(checkExpenses(monthly(M.slice(2), 89), "2026-12-28").findings).toEqual([])
  })
})

describe("what «Mühasibat» has said about a line", () => {
  const year = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]
  it("is never asked about as «no document», and a payment sent twice is still seen", () => {
    expect(checkExpenses(monthly(year, 89), "2026-12-27").findings.map((one) => one.kind)).toEqual(["monthly"])
    expect(checkExpenses(monthly(year, 89, { told: true }), "2026-12-27").findings).toEqual([])
    expect(doublesIn([line("2026-12-03", 1240, { told: true }), line("2026-12-03", 1240, { told: true })])).toHaveLength(1)
  })
})
