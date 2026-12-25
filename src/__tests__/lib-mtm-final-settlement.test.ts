/**
 * «Son haqq-hesab» (src/lib/mtm/final-settlement.ts): the sums of the answers the owner brought on 2026-12-25, one by one —
 * docs/module-plans/hr-pay-and-orders.md. People and sums are invented.
 */
import { describe, expect, it } from "vitest"
import { calculateSettlement, earlierLeaveYear, cutTerms, incomeTaxOf, keptDraft, monthPay, noticeGap, readSettlementInput, readSettlementSaved, SETTLEMENT_RATES, settlementDraft, settlementPaper, socialOf, yearsWith, type SettlementCase, type SettlementDraft, type SettlementKnown } from "@/lib/mtm/final-settlement"
import { leaveYearsLeft, type LeaveFacts } from "@/lib/mtm/leave-year"

const weekday = (day: string) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())
const NAMES = { addition: "Əvəzetmə əlavəsi", bonus: (number: string) => `Mükafat, əmr № ${number}` }
const own: SettlementCase = { reason: "own", hiredOn: "2026-03-01", lastDay: "2026-07-31", noticeOn: "2026-06-30" }
const facts = (over: Partial<LeaveFacts> = {}): LeaveFacts => ({ hireDate: "2026-03-01", cardSince: "2026-03-01", entitlements: [], opening: null, norms: [], taken: new Map(), ...over })
const known = (over: Partial<SettlementKnown> = {}): SettlementKnown => ({ exit: own, currency: "AZN", salaries: [{ from: "2026-03-01", pay: { cents: 100_000, currency: "AZN" } }], additions: [], bonuses: [], works: weekday, last: { monthDays: 23, workedDays: 23 }, leave: leaveYearsLeft(facts(), "2026-07-31"), ...over })
const settle = (draft: SettlementDraft, exit = own, currency = "AZN") => { const { input, problems } = readSettlementInput(draft, exit, currency); return { ...calculateSettlement(input, exit), problems, sum: (key: string) => calculateSettlement(input, exit).lines.find((line) => line.key.startsWith(key))?.cents } }
const draftOf = (over: Partial<SettlementKnown> = {}, form: Partial<SettlementDraft> = {}) => ({ ...settlementDraft(known(over), NAMES), ...form })

describe("the worked example of the answers", () => {
  it("counts it to the qəpik: a month worked whole, 8,75 days of leave, 1 128,22 to be paid", () => {
    const draft = draftOf(), result = settle(draft)
    expect(draft).toMatchObject({ salary: "1000", monthDays: "23", workedDays: "23", leave: [{ from: "2026-03-01", to: "2027-02-28", days: "8,75" }], paidOn: "2026-07-31" })
    expect(draft.months.map((one) => one.month)).toEqual(["2026-03", "2026-04", "2026-05", "2026-06"])
    expect(result.problems).toEqual([]); expect(result.notes).toEqual([])
    expect(result.average).toEqual({ months: 4, monthly: 100_000, daily: 3_289 })
    expect([result.sum("salary"), result.sum("leave")]).toEqual([100_000, 28_783])
    expect([result.sum("incomeTax"), result.sum("social"), result.sum("unemployment"), result.sum("medical")]).toEqual([2_663, 10_078, 644, 2_576])
    expect([result.gross, result.withheld, result.net]).toEqual([128_783, 15_961, 112_822])
  })
  it("prints the same sums on the accountant's sheet, and says it is to be checked", () => {
    const draft = draftOf(), { problems, sum, ...result } = settle(draft), paper = settlementPaper({ currency: "AZN", draft, result })
    expect(problems).toEqual([]); expect(sum("salary")).toBe(100_000)
    expect(paper.lines.find((line) => line.label.startsWith("Məzuniyyət"))).toEqual({ label: "Məzuniyyət, 01.03.2026 – 28.02.2027", how: "8,75 gün × 1 000,00 ÷ 30,4", sum: "287,83", strong: false })
    expect(paper.lines.at(-1)).toMatchObject({ label: "Ödəniləcək, AZN", sum: "1 128,22", strong: true })
    expect(paper.note).toContain("4 tam ayın ortası 1 000,00 ÷ 30,4"); expect(paper.note).toContain("mühasib tərəfindən yoxlanılmalıdır")
  })
})

describe("what is withheld", () => {
  const of = (year: number) => SETTLEMENT_RATES[year], at = (year: number, sum: number) => incomeTaxOf(sum * 100, of(year), true)
  it("takes the income tax by the bands of the year, the 200 AZN off only up to 2 500", () => {
    expect([1000, 800, 600, 400, 150].map((sum) => at(2026, sum))).toEqual([2_400, 1_800, 1_200, 600, 0])
    expect([2500, 2501, 8000, 8001].map((sum) => at(2026, sum))).toEqual([6_900, 7_510, 62_500, 62_514])
    expect([1000, 2501, 8000, 10_000].map((sum) => at(2027, sum))).toEqual([4_000, 12_510, 67_500, 95_500])
    expect(incomeTaxOf(100_000, of(2026), false), "not the main job").toBe(3_000)
  })
  it("takes the social insurance 3% to 200 and 10% above", () => expect([100, 200, 201, 1000, 8000, 9000].map((sum) => socialOf(sum * 100, of(2026)))).toEqual([300, 600, 610, 8_600, 78_600, 88_600]))
  it("comes to the net of a plain salary: 865 in 2026, 849 in 2027", () => {
    const plain = { leave: [], extra: [] }
    expect(settle(draftOf({}, plain)).net).toBe(86_500); expect(settle(draftOf({}, { ...plain, paidOn: "2027-01-05" })).net).toBe(84_900)
  })
  it("taxes the leave of every work year apart, each with its own 200 AZN", () => {
    const days = (sum: number) => String(Math.round(sum * 30.4 / 1000 * 1e4) / 1e4), years = [800, 600, 400].map((sum, index) => ({ from: `202${3 + index}-08-01`, to: `202${4 + index}-07-31`, days: days(sum) }))
    const result = settle(draftOf({}, { leave: years }))
    expect(result.lines.filter((line) => line.key.startsWith("leave.")).map((line) => line.cents)).toEqual([80_000, 60_000, 40_000])
    expect(result.sum("incomeTax")).toBe(2_400 + 1_800 + 1_200 + 600)
    // Together it is over 2 500: how the medical insurance takes its limit then, nobody has said.
    expect(result.notes).toEqual(["medicalTogether"]); expect(result.sum("medical")).toBe(5_000 + 150)
  })
  it("withholds nothing by itself for a year it has no rates of, another currency or another sector", () => {
    const early = settle(draftOf({}, { paidOn: "2025-08-01" }))
    expect(early.notes).toEqual(["yearUnknown", "taxesByHand"]); expect(early.net).toBeNull()
    expect(early.problems.map((one) => one.field)).toEqual(["hand.incomeTax", "hand.social", "hand.unemployment", "hand.medical"])
    const hand = { incomeTax: "100", social: "90", unemployment: "5", medical: "20,50" }
    expect(settle(draftOf({}, { taxes: "hand", hand })).withheld).toBe(21_550); expect(settle(draftOf({ currency: "USD", salaries: [{ from: "2026-03-01", pay: { cents: 100_000, currency: "USD" } }] }, { hand }), own, "USD")).toMatchObject({ withheld: 21_550, notes: ["taxesByHand"] })
  })
})

describe("the average", () => {
  it("counts only full calendar months: hired on 15 February, left on 20 September — six of them", () => {
    const exit = { ...own, hiredOn: "2026-02-15", lastDay: "2026-09-20" }, draft = settlementDraft(known({ exit, salaries: [{ from: "2026-02-15", pay: { cents: 120_000, currency: "AZN" } }], last: { monthDays: 22, workedDays: 14 } }), NAMES)
    expect(draft.months.map((one) => [one.month, one.skip])).toEqual([["2026-02", true], ["2026-03", false], ["2026-04", false], ["2026-05", false], ["2026-06", false], ["2026-07", false], ["2026-08", false]])
    expect(settle(draft, exit).average).toEqual({ months: 6, monthly: 120_000, daily: 3_947 })
  })
  it("rounds once, at the sum: ten days of 1 000 are 328,95 and not 328,90", () => expect(settle(draftOf({}, { leave: [{ from: "2026-03-01", to: "2027-02-28", days: "10" }] })).sum("leave")).toBe(32_895))
  it("asks for the day's wage when there is no full month, and never counts a zero", () => {
    const exit = { ...own, hiredOn: "2026-07-06" }, draft = settlementDraft(known({ exit, salaries: [{ from: "2026-07-06", pay: { cents: 100_000, currency: "AZN" } }] }), NAMES), open = { ...draft, leave: [{ from: "2026-07-06", to: "2027-07-05", days: "1,5" }] }
    expect(settle(open, exit)).toMatchObject({ problems: [{ field: "daily", what: "required" }], average: null, net: null, notes: ["averageUnknown"] })
    expect(settle({ ...open, daily: "32,89" }, exit)).toMatchObject({ problems: [], average: { months: 0, monthly: null, daily: 3_289 } })
    expect(settle({ ...open, daily: "32,89" }, exit).sum("leave")).toBe(4_934)
  })
  it("names the month whose salary is not written, and lets it be left out", () => {
    const draft = draftOf({ salaries: [{ from: "2026-05-01", pay: { cents: 100_000, currency: "AZN" } }] })
    expect(settle(draft).problems.map((one) => one.field)).toEqual(["months.2026-03", "months.2026-04"]); expect(settle(draft).sum("leave")).toBeNull()
    expect(settle({ ...draft, months: draft.months.map((one) => ({ ...one, skip: one.skip || !one.cents })) })).toMatchObject({ problems: [], average: { months: 2 } })
  })
  it("reads a salary that changed inside a month, and standing in for somebody, by the working days", () => {
    // May 2026: 21 working days, 11 of them before the 16th, a Saturday.
    const pay = monthPay("2026-05", known({ salaries: [{ from: "2026-03-01", pay: { cents: 100_000, currency: "AZN" } }, { from: "2026-05-16", pay: { cents: 142_000, currency: "AZN" } }], additions: [{ from: "2026-05-18", to: "2026-05-31", pay: { cents: 21_000, currency: "AZN" } }] }))
    expect(pay).toEqual({ salary: (11 * 100_000 + 10 * 142_000) / 21, addition: 10_000 })
  })
})

describe("the last month and what goes with it", () => {
  it("pays the salary by the working days: 13 of 22", () => expect(settle(draftOf({ last: { monthDays: 22, workedDays: 13 } })).sum("salary")).toBe(59_091))
  it("puts a bonus of that month beside the salary, taxed together with it", () => {
    const draft = draftOf({ bonuses: [{ month: "2026-07", number: "3-P", cents: 15_000 }, { month: "2026-05", number: "1-P", cents: 9_900 }] }, { leave: [] })
    expect(draft.extra).toEqual([{ name: "Mükafat, əmr № 3-P", cents: "150", taxed: true }])
    expect(settle(draft)).toMatchObject({ gross: 115_000 }); expect(settle(draft).sum("incomeTax")).toBe(2_850)
  })
  it("takes off what was already paid, and says when that is more than is due", () => {
    const paid = settle(draftOf({}, { leave: [], held: [{ name: "Avans", cents: "400" }] }))
    expect(paid.net).toBe(46_500); expect(settle(draftOf({}, { leave: [], held: [{ name: "Avans", cents: "900" }] })).notes).toEqual(["belowZero"])
  })
  it("keeps a sum the accountant wrote, counts the rest from it, and says it is by hand", () => {
    const result = settle(draftOf({}, { leave: [], hand: { salary: "800" } }))
    expect(result.lines[0]).toMatchObject({ cents: 80_000, hand: true, how: null }); expect(result.sum("incomeTax")).toBe(1_800)
  })
})

describe("a cut of staff", () => {
  const exit: SettlementCase = { reason: "cut", hiredOn: "2020-07-01", lastDay: "2026-07-31", noticeOn: "2026-07-31" }, draft = { ...draftOf(), leave: [], average: "1000" }
  it("knows the severance and the notice of every length of service, the edge days included", () => {
    expect([0, 1, 4, 5, 9, 10, 30].map((years) => cutTerms(years))).toEqual([{ severance: 10, notice: 5, weeks: 2 }, ...Array(2).fill({ severance: 14, notice: 9, weeks: 4 }), ...Array(2).fill({ severance: 17, notice: 14, weeks: 6 }), ...Array(2).fill({ severance: 20, notice: 20, weeks: 9 })])
    expect(["2026-06-29", "2026-06-30", "2026-07-01"].map((lastDay) => yearsWith({ hiredOn: "2025-07-01", lastDay }))).toEqual([0, 1, 1])
  })
  it("pays 1 700 and 1 400 after six years when no notice was given, free of tax", () => {
    const result = settle({ ...draft, noticePaid: true }, exit)
    expect([result.sum("severance"), result.sum("notice")]).toEqual([170_000, 140_000]); expect(result.sum("incomeTax")).toBe(2_400)
    expect(result.net).toBe(86_500 + 310_000); expect(result.notes).toEqual(["severanceAverage"])
  })
  it("pays only the part of the notice that was not given, and asks whether the person agreed to money", () => {
    const short = { ...exit, noticeOn: "2026-07-10" }
    expect(noticeGap(short)).toEqual({ due: 42, given: 21, left: 21 }); expect(noticeGap({ ...exit, noticeOn: "2026-06-01" })!.left).toBe(0); expect(noticeGap(own)).toBeNull()
    expect(settle(draft, short).problems).toEqual([{ field: "noticePaid", what: "required" }])
    expect(settle({ ...draft, noticePaid: true }, short).sum("notice")).toBe(70_000); expect(settle({ ...draft, noticePaid: false }, short).sum("notice")).toBeUndefined()
  })
  it("offers the average of the two months before", () => expect(settlementDraft(known({ exit, salaries: [{ from: "2020-07-01", pay: { cents: 90_000, currency: "AZN" } }, { from: "2026-06-01", pay: { cents: 110_000, currency: "AZN" } }] }), NAMES).average).toBe("1000"))
})

describe("the leave of every work year", () => {
  const left = (over: Partial<LeaveFacts>, day: string) => leaveYearsLeft(facts(over), day)
  it("gives a twelfth of the norm for every whole month of the last year", () => {
    const five = (baseDays: number) => left({ entitlements: [{ since: "2026-03-01", baseDays, extraDays: 0 }] }, "2026-07-31")!.years[0].left
    expect([21, 30, 32, 34, 42, 56].map(five)).toEqual([8.75, 12.5, 13.3333, 14.1667, 17.5, 23.3333])
    expect(left({}, "2026-08-14")!.years).toEqual([{ from: "2026-03-01", to: "2027-02-28", months: 5, spare: 14, earned: 8.75, left: 8.75 }])
  })
  it("takes what was used from the oldest year first, and lays out what was left before LeadDrive over the years before it", () => {
    const taken = new Map(Array.from({ length: 14 }, (_, index) => [`2026-04-${String(index + 1).padStart(2, "0")}`, 1] as const))
    expect(left({ hireDate: "2024-07-01", cardSince: "2024-07-01", taken }, "2026-12-31")!.years.map((one) => [one.from, one.earned, one.left])).toEqual([["2024-07-01", 21, 7], ["2025-07-01", 21, 21], ["2026-07-01", 10.5, 10.5]])
    const opened = left({ hireDate: "2022-01-10", cardSince: "2026-06-01", opening: { workYearStart: "2026-01-10", usedDays: 0, carryDays: 30 } }, "2027-01-09")!
    expect(opened.years.map((one) => [one.from, one.left])).toEqual([["2024-01-10", 9], ["2025-01-10", 21], ["2026-01-10", 21]])
  })
  it("says how many days were taken ahead", () => {
    const taken = new Map(Array.from({ length: 20 }, (_, index) => [`2026-05-${String(index + 1).padStart(2, "0")}`, 1] as const)), balance = left({ entitlements: [{ since: "2026-03-01", baseDays: 30, extraDays: 0 }], taken }, "2026-07-31")!
    expect(balance).toMatchObject({ overdrawn: 7.5, years: [{ earned: 12.5, left: 0 }] })
    const draft = draftOf({ leave: balance }); expect(draft).toMatchObject({ leave: [], overusedDays: "7,5", overusedHeld: null })
    expect(settle(draft).problems).toEqual([{ field: "overusedHeld", what: "required" }])
    expect(settle({ ...draft, overusedHeld: true })).toMatchObject({ net: 86_500 - 24_671, notes: ["overLimit"] }); expect(settle({ ...draft, overusedHeld: false }).net).toBe(86_500)
  })
  it("is not known without the hire date or what was used before LeadDrive, and is asked for", () => {
    expect(left({ hireDate: null }, "2026-07-31")).toBeNull(); expect(left({ hireDate: "2020-01-10", cardSince: "2026-06-01" }, "2026-07-31")).toBeNull()
    expect(settle(draftOf({ leave: null })).problems).toEqual([{ field: "leave.0", what: "required" }])
    // Tax is taken from each work year apart, so the last two are asked by the year; an earlier one is one press away.
    const exit = { ...own, hiredOn: "2023-05-13", lastDay: "2027-01-15" }, asked = settlementDraft(known({ exit, leave: null }), NAMES).leave
    expect(asked).toEqual([{ from: "2025-05-13", to: "2026-05-12", days: "" }, { from: "2026-05-13", to: "2027-05-12", days: "" }])
    expect(earlierLeaveYear(exit.hiredOn, "2025-05-13")).toEqual({ from: "2024-05-13", to: "2025-05-12", days: "" }); expect(earlierLeaveYear(exit.hiredOn, "2023-05-13")).toBeNull()
  })
})

describe("the form", () => {
  it("names every wrong field and reads nothing it was not sent", () => {
    const { problems } = readSettlementInput({ salary: "1,200", monthDays: "0", workedDays: "9", months: [{ month: "2026-13", cents: "1" }], leave: [{ from: "x" }], extra: [{ name: " ", cents: "-1" }], held: "no", paidOn: "2026-02-31", hand: { medical: "abc", secret: "1" } }, own, "AZN")
    expect(problems.map((one) => `${one.field}:${one.what}`)).toEqual(["salary:number", "monthDays:range", "workedDays:order", "extra.0.name:required", "extra.0.cents:number", "paidOn:date", "hand.medical:number"])
    expect(readSettlementInput(null, own, "AZN").problems.map((one) => one.field)).toEqual(["salary", "monthDays", "workedDays", "paidOn"])
  })
  it("opens again exactly as it was kept", () => {
    const draft = draftOf({}, { held: [{ name: "Avans", cents: "400,50" }], hand: { medical: "20" } }), { input } = readSettlementInput(draft, own, "AZN"), kept = keptDraft(input)
    expect(readSettlementInput(kept, own, "AZN")).toEqual({ input, problems: [] })
    const { problems, sum, ...result } = settle(draft); void problems; void sum
    expect(readSettlementSaved(JSON.parse(JSON.stringify({ v: 1, currency: "AZN", draft: kept, from: draft, result })))?.result.net).toBe(result.net); expect(readSettlementSaved({ v: 2 })).toBeNull(); expect(readSettlementSaved("x")).toBeNull()
  })
})
