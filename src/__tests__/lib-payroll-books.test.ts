import { describe, expect, it } from "vitest"
import { ACCOUNT_KEYS, ACCOUNT_NAMES, DEFAULT_ACCOUNTS, groupOf, OPERATION, isAccount, payrollBook, readBooksSetting, unknownUnits, type BookSlip } from "@/lib/mtm/payroll-books"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import type { PayrollResult } from "@/lib/mtm/payroll"

const slip = (name: string, unit: string | null, more: Partial<PayrollResult> = {}, answers: BookSlip["answers"] = {}): BookSlip => ({
  currency: "AZN", person: { name, unit }, answers,
  result: {
    gross: 100_000, withheld: 11_800, held: 0, given: 0, adjust: 0, pay: 88_200, employer: { social: 16_400, unemployment: 500, medical: 2_000 }, complete: true, notes: [],
    lines: [{ key: "salary", section: "paid" as const, name: null, cents: more.gross ?? 100_000, how: null, hand: false }, ...([["incomeTax", 0], ["social", 8_600], ["unemployment", 500], ["medical", 2_700]] as const).map(([key, cents]) => ({ key, section: "withheld" as const, name: null, cents, how: null, hand: false }))], ...more,
  },
})
const setting = readBooksSetting({ units: { Satış: "sales", "": "office" } })

describe("a month of pay in the books", () => {
  it("puts the expense where the unit belongs and leaves on the pay account what is still to be handed out", () => {
    const book = payrollBook([slip("a", "Satış"), slip("b", null, { held: 5_000, given: 20_000, pay: 63_200 })], setting), of = (key: string) => book.lines.filter((line) => line.key === key)
    expect(of("salary").map((line) => [line.debit, line.credit, line.cents, line.unit])).toEqual([["721.04", "533.01", 100_000, ""], ["711.02", "533.01", 100_000, "Satış"]])
    expect(of("socialCompany").map((line) => line.debit)).toEqual(["721.03", "711.03"])
    // No tax was taken: a line of nothing is not written.
    expect(of("incomeTax")).toEqual([]); expect(of("held")).toMatchObject([{ debit: "533.01", credit: "522.07", cents: 5_000 }])
    const people = book.lines.reduce((sum, line) => sum + (line.credit === "533.01" ? line.cents : line.debit === "533.01" ? -line.cents : 0), 0)
    expect(people).toBe(88_200 + 63_200 + 20_000)
    expect(book.totals).toEqual([{ currency: "AZN", expense: 237_800, people, state: 37_800 + 23_600, held: 5_000, turnover: book.lines.reduce((sum, line) => sum + line.cents, 0) }])
  })
  it("carries the difference of an earlier month with its own tax and both parts of its insurance", () => {
    const adjust = [{ month: "2026-11", gross: 10_000, incomeTax: 0, social: 1_000, unemployment: 50, medical: 200, net: 8_750, employer: { social: 1_500, unemployment: 50, medical: 200 } }]
    const [plain, more] = [payrollBook([slip("a", "Satış")], setting), payrollBook([slip("a", "Satış", { adjust: 8_750, pay: 96_950 }, { adjust })], setting)]
    expect(more.totals[0].expense - plain.totals[0].expense).toBe(11_750); expect(more.totals[0].people - plain.totals[0].people).toBe(8_750)
  })
  it("keeps leave, a bonus and a correction apart from the salary, and a writ apart from other deductions", () => {
    const line = (key: string, section: "paid" | "held", cents: number) => ({ key, section, name: null, cents, how: null, hand: false })
    const one = slip("a", "Satış", { gross: 100_000, held: 9_000, pay: 91_000, employer: { social: 0, unemployment: 0, medical: 0 }, lines: [line("salary", "paid", 60_000), line("leave", "paid", 25_000), line("bonus.0", "paid", 10_000), line("bonus.1", "paid", 5_000), line("held.x", "held", 6_000), line("held.y", "held", 2_000), line("off.0", "held", 1_000)] })
    const book = payrollBook([{ ...one, facts: { held: [{ id: "x", kind: "alimony", name: "A", cents: 6_000, percent: null }, { id: "y", kind: "other", name: "B", cents: 2_000, percent: null }] } }], setting)
    expect(book.lines.map((row) => [OPERATION[row.key], groupOf(row.key), row.debit, row.credit, row.cents])).toEqual([
      ["SALARY", "PAY", "711.02", "533.01", 60_000], ["VACATION_PAY", "PAY", "711.02", "533.01", 25_000], ["BONUS", "PAY", "711.02", "533.01", 15_000],
      ["ENFORCEMENT_WRIT", "DEDUCTION", "533.01", "538.41", 6_000], ["OTHER_DEDUCTION", "DEDUCTION", "533.01", "522.07", 3_000]])
  })
  it("names each account as 1C's own chart does", () => {
    const chart = new Map(CHART_SUPPLY.split("\n").map((row) => row.split("|") as [string, string]))
    for (const key of ACCOUNT_KEYS) expect(chart.get(DEFAULT_ACCOUNTS[key]), key).toBe(ACCOUNT_NAMES[key])
  })
  it("asks about a unit nobody has said of, and says when the company's part is the accountant's", () => {
    expect(unknownUnits([slip("a", "Anbar"), slip("b", "Satış"), slip("c", " ")], setting)).toEqual(["Anbar"])
    expect(() => payrollBook([slip("a", "Anbar")], setting)).toThrow("PAYROLL_BOOKS_UNIT")
    expect(payrollBook([slip("a", "Satış", { employer: null })], setting)).toMatchObject({ companyUnknown: 1, totals: [{ expense: 100_000 }] })
  })
  it("reads only accounts that are accounts", () => {
    expect(["533", "533.01", "533.02.1"].every(isAccount)).toBe(true); expect(["", "53", "533.", "=533", "533,01", 533].some(isAccount)).toBe(false)
    expect(readBooksSetting({ accounts: { people: "=1+1", held: "545" }, units: { a: "x" } })).toEqual({ units: {}, accounts: { ...DEFAULT_ACCOUNTS, held: "545" } })
  })
})
