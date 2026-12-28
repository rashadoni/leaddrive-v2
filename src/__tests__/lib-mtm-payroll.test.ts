import { describe, expect, it } from "vitest"
import {
  adjustmentOf, advanceOf, calculatePayroll, commonAnswer, DEFAULT_PAYROLL_RULES, leaveInHand, ownRates, payDayOf, payrollTotals, questionsOf, readPayrollAnswer, readPayrollLines, readPayrollRules,
  type PayrollAnswers, type PayrollFacts, type PayrollRules,
} from "@/lib/mtm/payroll"
import { employerCost, offdayPay, payrollRates, payrollTax, sickPay } from "@/lib/mtm/payroll-rules"

const RULES: PayrollRules = { ...DEFAULT_PAYROLL_RULES, sector: "private" }
const RATES = ownRates(RULES, "AZN", "2026-12")
const facts = (over: Partial<PayrollFacts> = {}): PayrollFacts => ({
  month: "2026-12", mainJob: true, relief: { status: null, dependents: false }, salary: 100_000, salaryChanged: false, addition: 0, monthDays: 22, workedDays: 22, ahead: 0, norm: 10_560, ownNorm: 10_560, workedMinutes: 10_560, absent: [], noMarks: false, unpaidDays: 0,
  leave: null, sick: null, other: null, trip: null, overtime: { minutes: 0, agreed: 0 }, offday: { minutes: 0, dates: [] }, night: { minutes: 0 }, bonuses: [], held: [], advance: null, ...over,
})
const run = (f: PayrollFacts, a: PayrollAnswers = {}, month = f.month) => calculatePayroll(f, a, ownRates(RULES, "AZN", month))
const sums = (f: PayrollFacts, a: PayrollAnswers = {}) => Object.fromEntries(run(f, a).lines.map((one) => [one.key, one.cents]))
const SICK = { spans: [{ from: "2026-12-07", to: "2026-12-22" }], start: "2026-12-07", days: 16, companyDays: 14, earned: 1_440_000, quarterDays: 365, quarters: { from: "2025-10-01", to: "2026-09-30" }, excluded: 5, record: true }

// Each number below that the accountant wrote in his answers of 2026-12-25 is named by the answer it comes from.
describe("the accountant's own examples", () => {
  it("1: a December is taxed as a December, whenever it is paid; a January as a January", () => {
    expect([run(facts()).lines.find((one) => one.key === "incomeTax")!.cents, run(facts({ month: "2027-01" })).lines.find((one) => one.key === "incomeTax")!.cents]).toEqual([2400, 4000])
    const tax = (income: number, month: string) => payrollTax(income, false, { status: null, dependents: false }, payrollRates(month)!)
    expect([tax(250_000, "2026-12"), tax(800_000, "2026-12"), tax(900_000, "2026-12"), tax(800_000, "2027-01"), tax(900_000, "2027-01")]).toEqual([7500, 62_500, 76_500, 67_500, 81_500])
  })
  it("2: sixteen days of illness — fourteen are the company's, at 40 AZN a day", () => {
    expect(sickPay({ start: "2026-12-07", month: "2026-12", salary: 250_000, earned: 1_440_000, quarterDays: 365, excluded: 5, companyDays: 14, monthDays: 16 })).toEqual({ cents: 56_000, daily: 4000 })
    const limit = (salary: number, earned: number) => sickPay({ start: "2026-12-01", month: "2026-12", salary, earned, quarterDays: 100, excluded: 0, companyDays: 10, monthDays: 10 })
    // The limits of a month: 2 000, 5 000, 8 000, 8 000 for these salaries. Reached, the sum is the accountant's.
    for (const [salary, most] of [[100_000, 200_000], [250_000, 500_000], [500_000, 800_000], [1_000_000, 800_000]]) { expect(limit(salary, most * 10)).toMatchObject({ cents: most }); expect(limit(salary, most * 10 + 10)).toEqual({ refused: "limit" }) }
    expect(sickPay({ start: "2026-04-30", month: "2026-05", salary: 100_000, earned: 1, quarterDays: 365, excluded: 0, companyDays: 5, monthDays: 5 })).toEqual({ refused: "before" })
    expect(sickPay({ start: "2026-12-07", month: "2026-12", salary: 100_000, earned: 1, quarterDays: 365, excluded: 365, companyDays: 5, monthDays: 5 })).toEqual({ refused: "noDays" })
  })
  it("3: 800 of salary and 200 for illness leave 890 in the hand", () => {
    const ill = facts({ salary: 176_000, monthDays: 22, workedDays: 10, sick: { ...SICK, days: 5, companyDays: 5 } })
    const result = run(ill, { sick: { of: 5, by: "hand", cents: 20_000 } })
    expect(Object.fromEntries(result.lines.map((one) => [one.key, one.cents]))).toEqual({ salary: 80_000, sick: 20_000, incomeTax: 2400, social: 6600, unemployment: 400, medical: 1600 })
    expect(result.pay).toBe(89_000)
  })
  it("4: a leave over New Year is taxed in each month with that month's salary, under one 200 AZN", () => {
    // A day of 40: an average month of 1 216.
    const december = facts({ salary: 176_000, workedDays: 10, leave: { spans: [], days: 5, whole: 14, monthly: 121_600 } }), january = facts({ month: "2027-01", salary: 64_000, leave: { spans: [], days: 9, whole: 14, monthly: 121_600 } })
    expect(sums(december, { leave: { of: 5, monthly: 121_600, given: null } })).toMatchObject({ salary: 80_000, leave: 20_000, incomeTax: 2400 })
    expect(Object.fromEntries(run(january, { leave: { of: 9, monthly: 121_600, given: null } }).lines.map((one) => [one.key, one.cents]))).toMatchObject({ salary: 64_000, leave: 36_000, incomeTax: 4000 })
  })
  it("5: 1 760 over 176 hours — three hours over, and four on a holiday", () => {
    const over = facts({ salary: 176_000, overtime: { minutes: 180, agreed: 0 } })
    expect(sums(over, { overtime: { of: 180, by: "rule" } }).overtime).toBe(6000)
    expect([offdayPay(176_000, 240, 10_000, 10_560, 10_560), offdayPay(176_000, 240, 10_560, 10_560, 10_560)]).toEqual([{ cents: 4000, within: 240, over: 0 }, { cents: 8000, within: 0, over: 240 }])
    expect(offdayPay(176_000, 240, 10_440, 10_560, 10_560)).toEqual({ cents: 6000, within: 120, over: 120 })
  })
  it("6: eight hours at night — 16, and 32 where people work in shifts", () => {
    const night = facts({ salary: 176_000, night: { minutes: 480 } })
    expect([sums(night, { night: { of: 480, by: "rule", rate: 20 } }).night, sums(night, { night: { of: 480, by: "rule", rate: 40 } }).night]).toEqual([1600, 3200])
  })
  it("7: three days of a trip by the average of two months, and not by the salary as well", () => {
    const trip = facts({ salary: 220_000, trip: { spans: [], days: 3, earned: 420_000, workDays: 42 } })
    expect(sums(trip)).toMatchObject({ salary: 190_000, trip: 30_000 })
    expect(questionsOf(trip, {}, true)).toEqual([])
    // Somebody who had not worked those months is paid by the days of this one.
    expect(sums(facts({ salary: 220_000, trip: { spans: [], days: 3, earned: null, workDays: 0 } }))).toMatchObject({ salary: 220_000 })
  })
  it("8: 865 a month, 400 of it already given — 465 at the end", () => {
    const result = run(facts({ advance: { cents: 40_000, on: "2026-12-20" } }))
    expect(sums(facts())).toMatchObject({ incomeTax: 2400, social: 8600, unemployment: 500, medical: 2000 })
    expect([result.gross - result.withheld, result.pay]).toEqual([86_500, 46_500])
  })
  it("9: a quarter of what is left after the tax goes to alimony: 244, and 621 stay", () => {
    const result = run(facts({ held: [{ id: "a", kind: "alimony", name: "Aliment", cents: null, percent: 25 }] }))
    expect([result.held, result.pay, result.notes]).toEqual([24_400, 62_100, []])
    expect(run(facts({ held: [{ id: "a", kind: "debt", name: "Borc", cents: 48_900, percent: null }] })).notes).toEqual(["over:debt"])
    expect(run(facts(), { off: [{ name: "Telefon", cents: 19_600 }] }).notes).toEqual(["over:other"])
  })
  it("10: a salary of 1 000 costs the company 1 189", () => {
    expect(run(facts()).employer).toEqual({ social: 16_400, unemployment: 500, medical: 2000 })
    expect(employerCost(900_000)).toEqual({ social: 132_400, unemployment: 4500, medical: 8250 })
  })
  it("11: 1 500 with 400 of a status, 50 for three dependants and 200 — a tax of 25,50 and 42,50", () => {
    const relief = { status: 400 as const, dependents: true }, own = facts({ salary: 150_000, relief })
    expect([sums(own).incomeTax, sums({ ...own, month: "2027-01" }).incomeTax]).toEqual([2550, 4250])
    // The reliefs are the main job's, and leave the insurance alone.
    expect(sums({ ...own, mainJob: false }).incomeTax).toBe(4500)
    expect(sums(own).social).toBe(13_600)
    expect(sums(facts({ salary: 10_000, relief })).incomeTax).toBe(0)
  })
  it("12: a December of 1 000 that should have been 1 100 — 84,50 more in the hand, once, by December's rates", () => {
    const was = run(facts()), now = run(facts({ salary: 110_000 })), found = adjustmentOf("2026-12", was, now, [])!
    expect(found).toEqual({ month: "2026-12", gross: 10_000, incomeTax: 300, social: 1000, unemployment: 50, medical: 200, net: 8450, employer: { social: 1500, unemployment: 50, medical: 200 } })
    expect(adjustmentOf("2026-12", was, now, [found])).toBeNull()
    const january = run(facts({ month: "2027-01" }), { adjust: [found] }), plain = run(facts({ month: "2027-01" }))
    expect([january.gross, january.withheld, january.pay - plain.pay]).toEqual([plain.gross, plain.withheld, 8450])
  })
})

describe("a month of pay", () => {
  it("pays the days worked, and days nobody explained only when HR says so", () => {
    const absent = facts({ salary: 110_000, workedDays: 20, absent: ["2026-12-03", "2026-12-04"] })
    expect(questionsOf(absent, {}, true)).toEqual([{ kind: "absent" }])
    expect([sums(absent).salary, sums(absent, { absent: { of: 2, paid: true } }).salary]).toEqual([100_000, 110_000])
    // A third day appeared after the answer: it is asked again, and nothing is paid by the old one.
    const later = { ...absent, workedDays: 19, absent: [...absent.absent, "2026-12-07"] }
    expect(questionsOf(later, { absent: { of: 2, paid: true } }, true)).toEqual([{ kind: "absent" }])
    expect(sums(later, { absent: { of: 2, paid: true } }).salary).toBe(95_000)
  })
  it("a leave paid before it began changes when the money comes and not how much", () => {
    const away = facts({ salary: 220_000, workedDays: 14, leave: { spans: [], days: 10, whole: 10, monthly: 220_000 } }), inHand = leaveInHand(away, {}, RATES, { monthly: 220_000 })!
    const paid = run(away, { leave: { of: 10, monthly: 220_000, given: inHand } }), without = run(away)
    expect(sums(away, { leave: { of: 10, monthly: 220_000, given: null } }).leave).toBe(72_368)
    expect(paid.pay).toBe(without.pay)
  })
  it("asks for the doctor's paper, and pays the company's days only", () => {
    const ill = facts({ salary: 250_000, workedDays: 10, sick: SICK })
    expect(questionsOf(ill, {}, true)).toEqual([{ kind: "sick" }])
    expect(sums(ill, { sick: { of: 16, by: "rule", earned: 1_440_000, excluded: 5 } }).sick).toBe(56_000)
    expect(run(ill, { sick: { of: 16, by: "none" } })).toMatchObject({ gross: 113_636, complete: true })
    // From the fifteenth day on it is the state's: there is nothing to ask the company.
    expect(questionsOf(facts({ sick: { ...SICK, companyDays: 0 } }), {}, true)).toEqual([])
  })
  it("asks about hours when they were agreed or are worth asking about", () => {
    expect(questionsOf(facts({ overtime: { minutes: 20, agreed: 0 }, night: { minutes: 29 } }), {}, true)).toEqual([])
    expect(questionsOf(facts({ overtime: { minutes: 20, agreed: 20 }, night: { minutes: 30 } }), {}, true)).toEqual([{ kind: "overtime" }, { kind: "night" }])
    expect(run(facts({ overtime: { minutes: 300, agreed: 0 } }))).toMatchObject({ gross: 100_000, complete: false })
    expect(sums(facts({ overtime: { minutes: 300, agreed: 0 } }), { overtime: { of: 300, by: "none" } }).overtime).toBeUndefined()
  })
  it("asks every month for a sum that differs, and holds a written one by itself", () => {
    const held = facts({ held: [{ id: "a", kind: "debt", name: "Kredit", cents: null, percent: null }, { id: "b", kind: "other", name: "Borc", cents: 5000, percent: null }] })
    expect(questionsOf(held, {}, true)).toEqual([{ kind: "held", heldId: "a" }])
    expect(run(held, { held: { a: 20_000 } })).toMatchObject({ held: 25_000, complete: true })
  })
  it("withholds nothing by itself where the accountant does it, and waits for his four sums", () => {
    for (const rates of [ownRates({ sector: "hand" }, "AZN", "2026-12"), ownRates(RULES, "USD", "2026-12"), ownRates(RULES, "AZN", "2031-01"), ownRates({ sector: null }, "AZN", "2026-12")]) expect(rates).toBeNull()
    expect(questionsOf(facts(), {}, false)).toEqual([{ kind: "taxes" }])
    const typed = calculatePayroll(facts(), { hand: { incomeTax: 1, social: 2, unemployment: 3, medical: 0 } }, null)
    expect(typed).toMatchObject({ withheld: 6, complete: true, employer: null })
    expect(payrollTotals([run(facts()), typed]).employer).toBeNull()
  })
  it("reads an answer against the timesheet of today, never against the days it was sent with", () => {
    const ill = facts({ salary: 250_000, sick: SICK }), ask = (raw: unknown) => readPayrollAnswer({ kind: "sick" }, raw, ill)
    expect(ask({ of: 15, by: "none" })).toEqual({ ok: false, problem: "sick:stale" })
    expect(ask({ of: 16, by: "rule", earned: "", excluded: 0 })).toEqual({ ok: false, problem: "earned:required" })
    expect(ask({ of: 16, by: "rule", earned: "900000", excluded: 5 })).toEqual({ ok: false, problem: "cents:limit" })
    expect(ask({ of: 16, by: "rule", earned: "14 400", excluded: 5 })).toEqual({ ok: true, value: { sick: { of: 16, by: "rule", earned: 1_440_000, excluded: 5 } } })
    expect(ask({ of: 16, by: "hand", cents: "207,12" })).toEqual({ ok: true, value: { sick: { of: 16, by: "hand", cents: 20_712 } } })
    expect(readPayrollAnswer({ kind: "overtime" }, { of: 60, by: "rule" }, facts({ salary: null, overtime: { minutes: 60, agreed: 0 } }))).toEqual({ ok: false, problem: "salary:required" })
    expect(readPayrollAnswer({ kind: "night" }, { of: 60, by: "rule", rate: 60 }, facts({ night: { minutes: 60 } }))).toEqual({ ok: false, problem: "night:required" })
  })
  it("answers many at once only with what asks nothing of anybody apart", () => {
    expect(commonAnswer("overtime", facts({ overtime: { minutes: 90, agreed: 0 } }))).toEqual({ overtime: { of: 90, by: "none" } })
    expect(commonAnswer("leave", facts({ leave: { spans: [], days: 7, whole: 7, monthly: null } }))).toBeNull()
    expect(commonAnswer("salary", facts({ salary: null }))).toBeNull()
  })
  it("reads the lines written by hand, and names the one that does not read", () => {
    const own = facts({ trip: { spans: [], days: 3, earned: 420_000, workDays: 42 } })
    expect(readPayrollLines({ extra: [{ name: "Yemək pulu", cents: "50", withheld: "none" }], hand: { incomeTax: "" }, trip: "310" }, own, true)).toEqual({ ok: true, value: { extra: [{ name: "Yemək pulu", cents: 5000, withheld: "none" }], off: [], given: [], hand: {}, trip: { of: 3, cents: 31_000 } } })
    expect(sums(own, { trip: { of: 3, cents: 31_000 } }).trip).toBe(31_000)
    expect(readPayrollLines({ off: [{ name: "", cents: "5" }] }, own, true)).toEqual({ ok: false, problem: "off.0.name:required" })
    expect(readPayrollLines({ given: [{ name: "Avans", cents: "0" }] }, own, true)).toEqual({ ok: false, problem: "given.0.cents:required" })
    expect(readPayrollLines({ hand: { incomeTax: "3" } }, own, false)).toEqual({ ok: false, problem: "hand.social:required" })
  })
  it("keeps the company's days, and pays the advance in whole manats", () => {
    expect(readPayrollRules({ payDay: 31, advanceDay: 20, sector: "oil" })).toEqual({ ...DEFAULT_PAYROLL_RULES, advanceDay: 20 })
    expect(readPayrollRules({ advanceDay: null }, { ...RULES, advanceDay: 20 }).advanceDay).toBeNull()
    expect([payDayOf("2026-12", RULES), payDayOf("2026-12", { payDay: 28, payNext: false })]).toEqual(["2027-01-05", "2026-12-28"])
    expect([advanceOf(77_777, 40), advanceOf(null, 40)]).toEqual([31_100, null])
  })
})
