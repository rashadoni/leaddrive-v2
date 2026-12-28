/**
 * Leave pay is not less than the salary for the same working days (Labour Code, art. 111; the accountant's answer of
 * 2026-12-28, docs/module-plans/MEZUNIYYET_AUDITI_AZ.md). Every expected sum here is written out from his table or counted
 * by hand beside it, never taken from the functions under test. Sums are before anything is withheld.
 */
import { describe, expect, it } from "vitest"
import { calculateSettlement, settlementDraft, readSettlementInput, type SettlementKnown } from "@/lib/mtm/final-settlement"
import { leaveAverage, leavePartsOf } from "@/lib/mtm/leave-pay"
import { leaveChargedDates } from "@/lib/mtm/leave-year"
import { adjustmentOf, calculatePayroll, commonAnswer, DEFAULT_PAYROLL_RULES, leaveInHand, leaveLacks, ownRates, questionsOf, readPayrollAnswer, type PayrollAnswers, type PayrollFacts, type PayrollRules } from "@/lib/mtm/payroll"
import { paperLine } from "@/lib/mtm/payroll-paper"

const RULES: PayrollRules = { ...DEFAULT_PAYROLL_RULES, sector: "private" }
type Part = { from: string; days: number; workDays: number; last: number | null }
const month = (over: Partial<PayrollFacts>, leave?: { monthly: number | null; parts: Part[] }): PayrollFacts => ({
  month: "2027-02", mainJob: true, relief: { status: null, dependents: false }, salary: 100_000, salaryChanged: false, addition: 0, monthDays: 20, workedDays: 0, ahead: 0, norm: 9600, ownNorm: 0, workedMinutes: 0, absent: [], noMarks: false, unpaidDays: 0,
  sick: null, other: null, trip: null, overtime: { minutes: 0, agreed: 0 }, offday: { minutes: 0, dates: [] }, night: { minutes: 0 }, bonuses: [], held: [], advance: null,
  leave: leave ? { spans: leave.parts.map((one) => ({ from: one.from, to: one.from })), days: leave.parts.reduce((sum, one) => sum + one.days, 0), whole: 0, monthly: leave.monthly, parts: leave.parts } : null, ...over,
})
const run = (facts: PayrollFacts, answers: PayrollAnswers = {}) => calculatePayroll(facts, answers, ownRates(RULES, "AZN", facts.month))
const line = (facts: PayrollFacts, answers: PayrollAnswers, key = "leave") => run(facts, answers).lines.find((one) => one.key === key)
const paid = (facts: PayrollFacts) => line(facts, { leave: { of: facts.leave!.days, monthly: facts.leave!.monthly!, given: null } })!

describe("the accountant's own table", () => {
  const A = month({ workedDays: 5 }, { monthly: 100_000, parts: [{ from: "2027-02-01", days: 21, workDays: 15, last: 100_000 }] })
  it("A: 21 days of February at 1 000 — 750,00 and not 690,79", () => {
    expect(paid(A).cents).toBe(75_000)
    expect(paid(A).how).toMatchObject({ kind: "leaveFloor", monthly: 100_000, days: 21, compared: { average: 69_079, floor: 75_000, workDays: 15, of: 20 } })
  })
  it("A1: with five days worked the month is 1 000,00, and the 59,21 are in it once", () => {
    const result = run(A, { leave: { of: 21, monthly: 100_000, given: null } }), sums = Object.fromEntries(result.lines.map((one) => [one.key, one.cents]))
    // 5 % of 1 000 − 200; 6 + 10 % of 800; 0,5 %; 2 %.
    expect(sums).toEqual({ salary: 25_000, leave: 75_000, incomeTax: 4000, social: 8600, unemployment: 500, medical: 2000 })
    expect([result.gross, result.withheld, result.pay]).toEqual([100_000, 15_100, 84_900])
  })
  it("C: two months are compared apart — 300,00 and 280,00, 580,00 in all and never 572,73", () => {
    const first = month({ salary: 120_000 }, { monthly: 121_600, parts: [{ from: "2027-02-22", days: 7, workDays: 5, last: 120_000 }] }), second = month({ month: "2027-03", salary: 120_000, monthDays: 22 }, { monthly: 121_600, parts: [{ from: "2027-02-22", days: 7, workDays: 5, last: 120_000 }] })
    expect([paid(first).cents, paid(second).cents]).toEqual([30_000, 28_000]); expect(paid(first).cents + paid(second).cents).toBe(58_000)
    expect(paid(second).how).toMatchObject({ kind: "leave", compared: { average: 28_000, floor: 27_273 } })
  })
  it("E: the average is higher and is paid; F: they are equal, and the difference is nothing", () => {
    const higher = month({}, { monthly: 121_600, parts: [{ from: "2027-02-01", days: 7, workDays: 5, last: 100_000 }] }), equal = month({ salary: 112_000 }, { monthly: 121_600, parts: [{ from: "2027-02-01", days: 7, workDays: 5, last: 112_000 }] })
    expect(paid(higher)).toMatchObject({ cents: 28_000, how: { kind: "leave", compared: { average: 28_000, floor: 25_000 } } })
    expect(paid(equal)).toMatchObject({ cents: 28_000, how: { kind: "leave", compared: { average: 28_000, floor: 28_000 } } })
  })
  it("B: the pay of the contract is 1 000 — 900, 70 and 30; the 200 given once stay in the average alone", () => {
    const pay = { salaries: [{ from: "2025-01-01", pay: { cents: 90_000, currency: "AZN" } }], additions: [] }, known = { pay, currency: "AZN", works: weekday, hired: "2025-01-01", bonuses: [{ month: "2027-01", cents: 20_000 }] }
    // 900 on file: (12 × 900 + 200) / 12 = 916,67.
    const facts = month({ salary: 90_000 }, { monthly: leaveAverage("2027-02-01", known), parts: leavePartsOf([{ from: "2027-02-01", days: new Set(leaveChargedDates("2027-02-01", "2027-02-21", new Set())) }], known) })
    expect(facts.leave).toMatchObject({ monthly: 91_667, parts: [{ from: "2027-02-01", days: 21, workDays: 15, last: 90_000 }] })
    // The accountant writes the lasting addition and bonus into the contract's pay, and it is counted once.
    const read = readPayrollAnswer({ kind: "leave" }, { of: 21, monthly: "1000", last: "1000", given: null }, facts)
    expect(read).toEqual({ ok: true, value: { leave: { of: 21, monthly: 100_000, last: 100_000, given: null } } })
    expect(line(facts, (read as { value: PayrollAnswers }).value)).toMatchObject({ cents: 75_000, how: { kind: "leaveFloor", compared: { last: 100_000, floor: 75_000 } } })
  })
  it("D: 21 unused days at a leaving are 690,79 — the average alone, with nothing compared", () => {
    const exit = { reason: "own", hiredOn: "2026-02-01", lastDay: "2027-02-26", noticeOn: "2027-01-26" }
    const known: SettlementKnown = { exit, currency: "AZN", salaries: [{ from: "2026-02-01", pay: { cents: 100_000, currency: "AZN" } }], additions: [], bonuses: [], works: weekday, last: { monthDays: 20, workedDays: 20 }, leave: { years: [{ from: "2026-02-01", to: "2027-01-31", left: 21 }], overdrawn: 0 } }
    const { input, problems } = readSettlementInput(settlementDraft(known, { addition: "", bonus: String }), exit, "AZN"), result = calculateSettlement(input, exit)
    expect(problems).toEqual([]); expect(result.lines.filter((one) => one.key.startsWith("leave.")).map((one) => [one.cents, one.how?.kind])).toEqual([[69_079, "leave"]])
    expect(JSON.stringify(result)).not.toContain("compared")
  })
})

const weekday = (day: string) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())
const at = (from: string, to: string, leave: [string, string], pay: Array<[string, number]>, works = weekday, holidays: string[] = []) =>
  leavePartsOf([{ from: leave[0], days: new Set(leaveChargedDates(leave[0] > from ? leave[0] : from, leave[1] < to ? leave[1] : to, new Set(holidays))) }], { pay: { salaries: pay.map(([day, cents]) => ({ from: day, pay: { cents, currency: "AZN" } })), additions: [] }, currency: "AZN", works })

describe("a leave over the edges of months, years and salaries", () => {
  it("runs over New Year: each month by its own days and its own tax, the salary and the average of the day it began", () => {
    const pay: Array<[string, number]> = [["2025-01-01", 120_000], ["2027-01-01", 300_000]], leave: [string, string] = ["2026-12-28", "2027-01-10"], days = ["2026-12-31", "2027-01-01", "2027-01-02"]
    const december = at("2026-12-01", "2026-12-31", leave, pay, (day) => weekday(day) && !days.includes(day), days), january = at("2027-01-01", "2027-01-31", leave, pay, (day) => weekday(day) && !days.includes(day), days)
    // 28–30 December; 3–10 January. The raise of January is not the pay the leave began by.
    expect([december, january]).toEqual([[{ from: "2026-12-28", days: 3, workDays: 3, last: 120_000 }], [{ from: "2026-12-28", days: 8, workDays: 5, last: 120_000 }]])
    const first = month({ month: "2026-12", salary: 120_000, monthDays: 22 }, { monthly: 100_000, parts: december }), second = month({ month: "2027-01", salary: 300_000, monthDays: 20 }, { monthly: 100_000, parts: january })
    // 1 200 / 22 × 3 = 163,64 over 98,68; 1 200 / 20 × 5 = 300,00 over 263,16.
    expect([paid(first).cents, paid(second).cents]).toEqual([16_364, 30_000])
    // 3 % in December, 5 % in January, each month under its own 200 AZN: nothing is due of 163,64, and 5 % of 100 of the 300.
    const tax = (facts: PayrollFacts) => line(facts, { leave: { of: facts.leave!.days, monthly: 100_000, given: null } }, "incomeTax")!.cents
    expect([tax(first), tax(second)]).toEqual([0, 500])
  })
  it("takes the average once, by the month the leave began in", () => {
    const known = { pay: { salaries: [{ from: "2025-01-01", pay: { cents: 80_000, currency: "AZN" } }, { from: "2027-02-01", pay: { cents: 200_000, currency: "AZN" } }], additions: [] }, currency: "AZN", works: weekday, hired: "2025-01-01", bonuses: [] }
    expect(leaveAverage("2027-02-22", known)).toBe(80_000)
    // Asked by the next month it would have had a February of 2 000 in it.
    expect(leaveAverage("2027-03-01", known)).toBe(90_000)
  })
  it("averages whoever has not worked a year by the full months there are, and says nothing without one", () => {
    const known = { pay: { salaries: [{ from: "2026-11-16", pay: { cents: 80_000, currency: "AZN" } }], additions: [] }, currency: "AZN", works: weekday, hired: "2026-11-16", bonuses: [] }
    expect(leaveAverage("2027-02-01", known)).toBe(80_000); expect(leaveAverage("2026-12-07", known)).toBeNull()
  })
  it("counts a six-day week and shifts by the person's own working days", () => {
    const six = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() !== 0, shifts = (day: string) => Number(day.slice(8)) % 4 < 2
    expect(at("2027-02-01", "2027-02-28", ["2027-02-01", "2027-02-07"], [["2025-01-01", 96_000]], six)).toMatchObject([{ days: 7, workDays: 6 }])
    // 1, 4, 5, 8, 9, 12, 13 of the month.
    expect(at("2027-02-01", "2027-02-28", ["2027-02-01", "2027-02-14"], [["2025-01-01", 96_000]], shifts)).toMatchObject([{ days: 14, workDays: 7 }])
    // 960 / 24 × 6 = 240,00 over 960 / 30,4 × 7 = 221,05.
    expect(paid(month({ salary: 96_000, monthDays: 24 }, { monthly: 96_000, parts: [{ from: "2027-02-01", days: 7, workDays: 6, last: 96_000 }] })).cents).toBe(24_000)
  })
  it("leaves a holiday out of both sums", () => {
    // 8 March 2027 is a Monday and a holiday: six days are charged, four of them working.
    expect(at("2027-03-01", "2027-03-31", ["2027-03-08", "2027-03-14"], [["2025-01-01", 100_000]], (day) => weekday(day) && day !== "2027-03-08", ["2027-03-08"])).toEqual([{ from: "2027-03-08", days: 6, workDays: 4, last: 100_000 }])
  })
  it("keeps the average where only days off fall in the month", () => {
    const rest = month({}, { monthly: 100_000, parts: at("2027-01-01", "2027-01-31", ["2027-01-30", "2027-02-05"], [["2025-01-01", 100_000]]) })
    // Two days: 1 000 / 30,4 × 2.
    expect(rest.leave!.parts).toEqual([{ from: "2027-01-30", days: 2, workDays: 0, last: 100_000 }]); expect(paid(rest)).toMatchObject({ cents: 6579, how: { kind: "leave", compared: { floor: 0 } } })
  })
  it("compares each of two leaves of one month by itself", () => {
    // A Saturday and a Sunday at 65,79, and a Monday at 50,00 instead of 32,89.
    const two = month({}, { monthly: 100_000, parts: [{ from: "2027-02-06", days: 2, workDays: 0, last: 100_000 }, { from: "2027-02-15", days: 1, workDays: 1, last: 100_000 }] })
    expect(paid(two).cents).toBe(11_579)
  })
  it("does not reach a leave that began before the law changed", () => {
    expect(paid(month({ month: "2026-01", monthDays: 20 }, { monthly: 100_000, parts: [{ from: "2026-01-12", days: 14, workDays: 10, last: 100_000 }] }))).toMatchObject({ cents: 46_053, how: { kind: "leave", monthly: 100_000, days: 14 } })
  })
  it("rounds once, after the comparison", () => {
    // 1 000 / 30,4 is 32,8947…: seven days are 230,26 and not 7 × 32,89 = 230,23.
    expect(paid(month({}, { monthly: 100_000, parts: [{ from: "2027-02-01", days: 7, workDays: 0, last: 100_000 }] })).cents).toBe(23_026)
  })
})

describe("what the comparison lacks", () => {
  const none = month({ monthDays: 0, salary: 100_000 }, { monthly: 100_000, parts: [{ from: "2027-02-01", days: 21, workDays: 0, last: 100_000 }] })
  it("does not divide by a month without working days, and does not pass the average off as the answer", () => {
    expect(leaveLacks(none)).toBe("norm"); expect(commonAnswer("leave", none)).toBeNull()
    // An answer given while the schedule was there stops holding with it.
    const was: PayrollAnswers = { leave: { of: 21, monthly: 100_000, given: null } }
    expect(line(none, was)).toBeUndefined(); expect(questionsOf(none, was, true)).toEqual([{ kind: "leave" }]); expect(run(none, was).complete).toBe(false)
    expect(readPayrollAnswer({ kind: "leave" }, { of: 21, monthly: "1000", given: null }, none)).toEqual({ ok: false, problem: "cents:required" })
    const by = readPayrollAnswer({ kind: "leave" }, { of: 21, cents: "750", given: null }, none) as { value: PayrollAnswers }
    expect(line(none, by.value)).toMatchObject({ cents: 75_000, hand: true, how: null }); expect(run(none, by.value).complete).toBe(true)
  })
  it("asks for the salary the leave began by when none is written", () => {
    const unknown = month({}, { monthly: 100_000, parts: [{ from: "2027-02-01", days: 21, workDays: 15, last: null }] })
    expect(leaveLacks(unknown)).toBe("last"); expect(commonAnswer("leave", unknown)).toBeNull()
    expect(readPayrollAnswer({ kind: "leave" }, { of: 21, monthly: "1000", last: "", given: null }, unknown)).toEqual({ ok: false, problem: "last:required" })
    const by = readPayrollAnswer({ kind: "leave" }, { of: 21, monthly: "1000", last: "1000", given: null }, unknown) as { value: PayrollAnswers }
    expect(line(unknown, by.value)!.cents).toBe(75_000)
  })
})

describe("one sum everywhere", () => {
  const A = month({ workedDays: 5 }, { monthly: 100_000, parts: [{ from: "2027-02-01", days: 21, workDays: 15, last: 100_000 }] }), with_: PayrollAnswers = { leave: { of: 21, monthly: 100_000, given: null } }
  it("money given before the leave comes off once, and counting again changes nothing", () => {
    const inHand = leaveInHand(A, {}, ownRates(RULES, "AZN", "2027-02"), { monthly: 100_000 })!, before = run(A, { leave: { of: 21, monthly: 100_000, given: inHand } }), after = run(A, with_)
    expect(before.lines.filter((one) => one.key === "leave")).toHaveLength(1); expect([before.gross, before.withheld]).toEqual([after.gross, after.withheld]); expect(before.pay + inHand).toBe(after.pay)
    expect(run(A, with_)).toEqual(after)
  })
  it("prints both sums and the difference on the slip", () => {
    expect(paperLine(line(A, with_)!).how.replace(/\s/g, " ")).toBe("Orta aylıq 1 000,00 : 30,4 × 21 gün = 690,79 Maaş 1 000,00 : 20 iş günü × 15 gün = 750,00 Maaşdan az ödənilmir, fərq 59,21")
  })
  it("a month approved by the average alone stays as it was, and what it lacks is a difference of 59,21", () => {
    const { parts: _parts, ...old } = A.leave!, was = run({ ...A, leave: old }, with_), now = run(A, with_)
    expect(was.lines.find((one) => one.key === "leave")).toMatchObject({ cents: 69_079, how: { kind: "leave", monthly: 100_000, days: 21 } })
    const difference = adjustmentOf("2027-02", was, now, [])!
    // Of 59,21: 5 % of tax, 10 % and 0,5 % and 2 % of insurance.
    expect(difference).toMatchObject({ gross: 5921, incomeTax: 296, social: 592, unemployment: 30, medical: 118, net: 4885 }); expect(adjustmentOf("2027-02", was, now, [difference])).toBeNull()
  })
})
