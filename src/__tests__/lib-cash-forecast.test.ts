import { describe, expect, it } from "vitest"
import {
  addDays, expectedBeyond, forecastOf, habitOf, isStale, monthDays, monthlyHabit, NOTHING_TRIED, readReserve, runWeeks, stepsFor, weekOf, weeksFrom,
  type ForecastFacts, type ForecastItem,
} from "@/lib/finance/forecast/weeks"
import { loanPayment, monthsLater, planCases, planStarts, type PlanInput } from "@/lib/finance/forecast/what-if"

const item = (on: string, amount: number, more: Partial<ForecastItem> = {}): ForecastItem => ({ id: `${on}:${amount}`, on, amount, who: "A", what: "1", source: amount > 0 ? "invoice" : "bill", basis: "document", href: null, ...more })
const facts = (more: Partial<ForecastFacts> = {}): ForecastFacts => ({ today: "2026-12-30", currency: "AZN", currencies: ["AZN"], cash: 1000, on: "2026-12-29", unknown: [], items: [], debts: [], late: { count: 0, amount: 0 }, undated: { count: 0, amount: 0 }, reserve: 0, ...more })

describe("the weeks of the forecast", () => {
  it("are thirteen: this one from today to its Sunday, then whole ones", () => {
    const weeks = weeksFrom("2026-12-30")
    expect(weeks).toHaveLength(13)
    expect(weeks.slice(0, 2)).toEqual([{ from: "2026-12-30", to: "2027-01-03" }, { from: "2027-01-04", to: "2027-01-10" }])
    expect(weeks[12]).toEqual({ from: "2027-03-22", to: "2027-03-28" })
    // On a Sunday the week is that one day.
    expect(weeksFrom("2027-01-03")[0]).toEqual({ from: "2027-01-03", to: "2027-01-03" })
  })

  it("hold what is late in this week and leave out what is after the last", () => {
    const weeks = weeksFrom("2026-12-30")
    expect(["2026-11-01", "2027-01-03", "2027-01-04", "2027-03-28", "2027-03-29"].map((day) => weekOf(day, weeks))).toEqual([0, 0, 1, 12, -1])
  })

  it("begin where the one before ended, to the cent", () => {
    const run = runWeeks(100.1, [item("2026-12-31", 0.2), item("2027-01-05", -100.4), item("2027-04-20", 999)], weeksFrom("2026-12-30"))
    expect(run.slice(0, 3).map(({ start, in: came, out, end }) => [start, came, out, end])).toEqual([[100.1, 0.2, 0, 100.3], [100.3, 0, -100.4, -0.1], [-0.1, 0, 0, -0.1]])
  })
})

describe("what the last months say", () => {
  it("a customer's habit is the middle delay, never early and never more than two months", () => {
    expect([habitOf([8, 8]), habitOf([2, 8, 30]), habitOf([-5, -3, -1]), habitOf([4, 8, 9, 20]), habitOf([200, 210, 220])]).toEqual([0, 8, 0, 9, 60])
  })

  it("expects only what the documents do not already cover, and does not add it to a week a large one pays for", () => {
    expect(expectedBeyond(100, [0, 350, 0, 0, 0])).toEqual([100, 0, 0, 0, 50])
    expect(expectedBeyond(100, [500, 0, 0, 0])).toEqual([0, 0, 0, 0])
    expect(expectedBeyond(70, [0, 0], (week) => (week === 0 ? 2 / 7 : 1))).toEqual([20, 70])
  })

  it("a salary is monthly once two months had it, on the day of its largest part", () => {
    expect(monthlyHabit([{ on: "2026-10-05", amount: 500 }, { on: "2026-10-20", amount: 300 }])).toBeNull()
    expect(monthlyHabit([{ on: "2026-10-05", amount: 500 }, { on: "2026-10-20", amount: 300 }, { on: "2026-11-05", amount: 1000 }])).toEqual({ amount: 900, day: 5 })
  })

  it("takes the last day of a short month", () => {
    expect(monthDays(31, "2026-12-31", "2027-03-31")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"])
  })
})

describe("what the forecast says", () => {
  it("says nothing without a statement", () => {
    expect(forecastOf(facts({ cash: null, items: [item("2027-01-05", 10)] }))).toBeNull()
  })

  it("names the thinnest week and whether the reserve is touched", () => {
    const items = [item("2027-01-05", -800), item("2027-01-12", -300), item("2027-01-19", 900)]
    expect(forecastOf(facts({ items }))).toMatchObject({ lowest: 2, short: 2, state: "short" })
    expect(forecastOf(facts({ items: items.slice(0, 1), reserve: 500 }))).toMatchObject({ state: "low" })
    expect(forecastOf(facts({ items: items.slice(0, 1) }))).toMatchObject({ state: "enough" })
  })

  it("does not count a late debt until it is tried, and an expected sale only while it is on", () => {
    const debts = [{ id: "d", who: "B", number: "7", amount: 400, days: 18, href: "/invoices/d" }]
    const one = facts({ debts, items: [item("2027-01-06", 200, { source: "sales", basis: "expected" })] })
    const end = (tried = NOTHING_TRIED) => forecastOf(one, tried)!.weeks[12].end
    expect(end()).toBe(1200)
    expect(end({ ...NOTHING_TRIED, sales: false })).toBe(1000)
    expect(end({ ...NOTHING_TRIED, collected: ["d"] })).toBe(1600)
    // It comes in a week, not today.
    expect(forecastOf(one, { ...NOTHING_TRIED, sales: false, collected: ["d"] })!.weeks.slice(0, 2).map((week) => week.end)).toEqual([1000, 1400])
  })

  it("offers a debt to collect and a supplier to ask, never a salary or a tax", () => {
    const one = facts({
      debts: [{ id: "d", who: "B", number: "7", amount: 400, days: 18, href: "/invoices/d" }],
      items: [item("2027-01-05", -1500, { id: "s", source: "salary", basis: "expected" }), item("2027-01-06", -600, { id: "b" }), item("2027-02-02", 2000), item("2027-02-20", -900, { id: "later" })],
    })
    const steps = stepsFor(one)
    expect(steps.map((step) => [step.kind, step.id])).toEqual([["collect", "d"], ["move", "b"]])
    const before = forecastOf(one)!
    const after = forecastOf(one, { ...NOTHING_TRIED, moved: { b: steps[1].to! } })!
    expect(weekOf(steps[1].to!, before.weeks)).toBeGreaterThan(before.lowest)
    expect(after.weeks[before.lowest].end).toBe(before.weeks[before.lowest].end + 600)
    expect(after.weeks[12].end).toBe(before.weeks[12].end)
    expect(stepsFor(facts())).toEqual([])
    // The thinnest week is the last: a payment put off beyond it would only leave the picture.
    expect(stepsFor(facts({ items: [item("2027-03-24", -1500, { id: "end" })] }))).toEqual([])
  })

  it("an old statement is said to be old", () => {
    expect([isStale(facts({ on: "2026-12-23" })), isStale(facts({ on: "2026-12-22" })), isStale(facts({ on: null }))]).toEqual([false, true, false])
  })

  it("reads only a sensible reserve", () => {
    expect([undefined, {}, { cashForecast: { reserve: -1 } }, { cashForecast: { reserve: "5" } }, { cashForecast: { reserve: 3000 } }].map(readReserve)).toEqual([0, 0, 0, 0, 3000])
  })
})

describe("«Nə olar, əgər…»", () => {
  const weeks = runWeeks(20_000, [], weeksFrom("2026-12-28"))
  const plan = (more: Partial<PlanInput>): PlanInput => ({ kind: "branch", start: "2027-01-04", once: 12_000, monthly: 4_500, brings: 7_000, rate: 0, months: 0, ...more })

  it("a loan is paid in equal parts", () => {
    expect(loanPayment(20_000, 16, 24)).toBe(979.26)
    expect(loanPayment(1200, 0, 12)).toBe(100)
  })

  it("a branch spends first and brings from its second month", () => {
    const [good, usual, bad] = planCases(weeks, plan({}))
    expect(usual).toMatchObject({ net: 2500, back: 8, year: 11_000 })
    expect(good.back).toBe(6)
    expect(bad).toMatchObject({ net: -300, back: null, year: -19_800 })
    // 4 January −12 000; 4 February −4 500; 4 March −4 500 +7 000.
    expect([usual.ends[0], usual.ends[1], usual.ends[5], usual.ends[9]]).toEqual([20_000, 8_000, 3_500, 6_000])
    expect(usual).toMatchObject({ low: 3_500, shortWeek: -1 })
  })

  it("a loan brings its sum at once and is not «paid back» by itself", () => {
    const usual = planCases(weeks, plan({ kind: "loan", once: 20_000, brings: 1_500, rate: 16, months: 24 }))[1]
    expect(usual).toMatchObject({ net: 520.74, back: null, year: 6248.88 })
    expect(usual.ends[1]).toBe(40_000)
  })

  it("the end of a month stays the end of a month", () => {
    expect([monthsLater("2027-01-31", 1), monthsLater("2026-12-15", 2)]).toEqual(["2027-02-28", "2027-02-15"])
  })

  it("offers three days to begin on, none behind and no two together", () => {
    for (const today of ["2026-12-28", "2027-01-15", "2027-02-01", "2027-02-20"]) {
      const starts = planStarts(today)
      expect(new Set(starts).size).toBe(3)
      expect([...starts].sort()).toEqual(starts)
      expect(starts[0]).toBe(addDays(today, 7))
    }
  })
})
