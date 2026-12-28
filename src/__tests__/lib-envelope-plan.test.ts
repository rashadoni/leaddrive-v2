/**
 * The rules of «Ayrılmış pul» (owner 2026-12-28, docs/mockups/funds): when an envelope is needed next, whether it fills up
 * by its day, what would make it, which envelope a payment is of, and how the screen's figures stay honest.
 */
import { describe, expect, it } from "vitest"
import { addedBy, envelopeFor, forecastPoints, fullOn, kindOfName, monthlyToReach, neediest, nextDue, paint, shareToReach, standing, stateOf, type EnvelopeAim, type EnvelopeOf } from "@/lib/finance/envelopes/plan"

const TODAY = "2026-12-28"
const share = (percent: number, active = true) => ({ share: percent / 100, monthly: null, active })
const monthly = (sum: number, active = true) => ({ share: null, monthly: sum, active })
const aim = (over: Partial<EnvelopeAim> = {}): EnvelopeAim => ({ sum: 0, goal: 1000, due: null, rules: [], ...over })

describe("the day it is needed", () => {
  it("of a monthly one is the next that comes; a short month takes its last day; one day stays what it is", () => {
    expect(nextDue("2026-12-20", true, TODAY)).toBe("2027-01-20")
    expect(nextDue("2026-12-28", true, TODAY)).toBe("2026-12-28")
    expect(nextDue("2026-12-31", true, "2027-02-03")).toBe("2027-02-28")
    expect(nextDue("2027-05-20", true, TODAY)).toBe("2027-05-20")
    expect(nextDue("2026-12-20", false, TODAY)).toBe("2026-12-20")
    expect(nextDue(null, true, TODAY)).toBeNull()
  })
})

describe("what is bought is not saved for again", () => {
  const plan = (over: Partial<Parameters<typeof standing>[0]> = {}) => ({ kind: "salary" as const, goal: 4200, dueOn: "2026-12-05", repeats: true, ...over })
  const paid = (on: string, amount: number) => ({ on, amount })

  it("a salary paid before its day sends the envelope to the next month; one paid late is of the month behind", () => {
    expect(standing(plan(), [], TODAY)).toEqual({ due: "2027-01-05", paid: 0 })
    expect(standing(plan(), [paid("2027-01-03", 4150)], "2027-01-03")).toEqual({ due: "2027-02-05", paid: 0 })
    expect(standing(plan(), [paid("2027-01-05", 4200)], "2027-01-05")).toEqual({ due: "2027-02-05", paid: 0 })
    expect(standing(plan(), [paid("2027-01-08", 4200)], "2027-01-09")).toEqual({ due: "2027-02-05", paid: 0 })
    expect(standing(plan({ dueOn: "2026-12-31" }), [paid("2027-02-26", 4200)], "2027-02-26")).toEqual({ due: "2027-03-31", paid: 0 })
  })

  it("an advance is a part of the sum; once more than half is paid the month is behind", () => {
    expect(standing(plan(), [paid("2026-12-24", 1500)], TODAY)).toEqual({ due: "2027-01-05", paid: 1500 })
    expect(standing(plan(), [paid("2026-12-24", 1500), paid("2027-01-04", 2700)], "2027-01-04")).toEqual({ due: "2027-02-05", paid: 0 })
    expect(stateOf(aim({ goal: 4200, sum: 2700, paid: 1500, due: "2027-01-05" }), 0, TODAY)).toMatchObject({ id: "full", missing: 0 })
  })

  it("a purchase counts what was paid, whenever; a reserve and an envelope with no day are filled again", () => {
    const once = { repeats: false, goal: 1416, dueOn: "2027-01-07" }
    expect(standing(plan({ ...once, kind: "purchase" }), [paid("2026-12-28", 1416)], TODAY)).toEqual({ due: "2027-01-07", paid: 1416 })
    expect(standing(plan({ ...once, kind: "purchase", dueOn: null }), [paid("2026-12-28", 900)], TODAY)).toEqual({ due: null, paid: 900 })
    expect(standing(plan({ ...once, kind: "reserve" }), [paid("2026-12-28", 900)], TODAY)).toEqual({ due: "2027-01-07", paid: 0 })
    expect(standing(plan({ ...once, kind: "tax", dueOn: null }), [paid("2026-12-28", 900)], TODAY)).toEqual({ due: null, paid: 0 })
  })

  it("paid, it says so and asks for nothing — on its day and after it; half paid, only the rest is missing", () => {
    const bought = aim({ goal: 1416, paid: 1416, due: "2027-01-07" })
    expect(stateOf(bought, 0, TODAY)).toMatchObject({ id: "paid", tone: "good", missing: 0, lack: 0 })
    expect(stateOf(bought, 0, "2027-02-01").id).toBe("paid")
    expect(neediest([bought], () => 0, TODAY)).toBeNull()
    expect(stateOf(aim({ goal: 3000, paid: 1800, sum: 200, due: "2027-01-07" }), 0, TODAY)).toMatchObject({ id: "short", missing: 1000, lack: 1000 })
    expect(fullOn(aim({ goal: 3000, paid: 2000, rules: [share(10)] }), 1000, TODAY)).toBe("2027-01-07")
  })
})

describe("whether it fills up", () => {
  it("counts a share by the days and a monthly sum by the 1sts; a rule turned off gives nothing", () => {
    expect(addedBy([share(10)], 300, TODAY, "2027-01-07")).toBe(300)
    expect(addedBy([monthly(500)], 0, TODAY, "2027-01-31")).toBe(500)
    expect(addedBy([monthly(500)], 0, TODAY, "2027-02-01")).toBe(1000)
    expect(addedBy([share(10, false), monthly(500, false)], 300, TODAY, "2027-02-01")).toBe(0)
    expect(addedBy([share(10)], 300, TODAY, TODAY)).toBe(0)
  })

  it("says the first day the money is there, and nothing of what never comes", () => {
    expect(fullOn(aim({ rules: [share(10)] }), 1000, TODAY)).toBe("2027-01-07")
    expect(fullOn(aim({ rules: [monthly(400)] }), 0, TODAY)).toBe("2027-03-01")
    expect(fullOn(aim({ sum: 1000 }), 0, TODAY)).toBe(TODAY)
    expect(fullOn(aim(), 1000, TODAY)).toBeNull()
    expect(fullOn(aim({ goal: 1_000_000, rules: [monthly(10)] }), 0, TODAY)).toBeNull()
  })

  it("tells the seven states apart, and names what will be missing on the day", () => {
    expect(stateOf(aim({ goal: null }), 0, TODAY).id).toBe("aimless")
    expect(stateOf(aim({ sum: 1000.004 }), 0, TODAY)).toMatchObject({ id: "full", missing: 0 })
    expect(stateOf(aim({ rules: [share(10)], due: "2027-01-07" }), 1000, TODAY)).toMatchObject({ id: "intime", on: "2027-01-07", missing: 1000 })
    expect(stateOf(aim({ rules: [share(10)], due: "2027-01-02" }), 1000, TODAY)).toMatchObject({ id: "short", tone: "wait", lack: 500, missing: 1000 })
    expect(stateOf(aim({ rules: [monthly(400)] }), 0, TODAY)).toMatchObject({ id: "someday", on: "2027-03-01" })
    expect(stateOf(aim(), 1000, TODAY)).toMatchObject({ id: "never", on: null, missing: 1000 })
    expect(stateOf(aim({ sum: 300, due: "2026-12-20" }), 1000, TODAY)).toMatchObject({ id: "past", lack: 700 })
  })

  it("the one that needs a hand is the short one with the nearest day", () => {
    const list = [
      { id: "a", ...aim({ due: "2027-03-01" }) }, { id: "b", ...aim({ due: "2027-01-20", sum: 400 }) }, { id: "c", ...aim({ sum: 1000, due: "2027-01-01" }) }, { id: "d", ...aim() },
    ]
    expect(neediest(list, () => 0, TODAY)).toMatchObject({ envelope: { id: "b" }, lack: 600 })
    expect(neediest([list[2], list[3]], () => 0, TODAY)).toBeNull()
  })
})

describe("the live forecast", () => {
  it("draws the ends of the months and the day itself, six at most", () => {
    expect(forecastPoints(aim({ sum: 100, due: "2027-02-10", rules: [monthly(500)] }), 0, TODAY)).toEqual([{ on: "2026-12-31", sum: 100 }, { on: "2027-01-31", sum: 600 }, { on: "2027-02-10", sum: 1100 }])
    const year = forecastPoints(aim({ rules: [monthly(100)] }), 0, TODAY)
    expect(year.length).toBeLessThanOrEqual(6)
    expect(year.at(-1)).toEqual({ on: "2027-12-28", sum: 1200 })
  })

  it("what it offers is really enough: the state under the offered share and sum is «in time»", () => {
    const due = "2027-01-20"
    const percent = shareToReach(1700, 640, TODAY, due)!
    expect(stateOf(aim({ goal: 1700, due, rules: [share(percent)] }), 640, TODAY).id).toBe("intime")
    expect(stateOf(aim({ goal: 1700, due, rules: [share(percent - 1)] }), 640, TODAY).id).toBe("short")
    const sum = monthlyToReach(1700, TODAY, "2027-03-05")!
    expect(sum).toBe(570)
    expect(stateOf(aim({ goal: 1700, due: "2027-03-05", rules: [monthly(sum)] }), 0, TODAY).id).toBe("intime")
  })

  it("offers nothing it cannot keep: more than is allowed, nobody pays, no 1st left", () => {
    expect(shareToReach(50_000, 640, TODAY, "2027-01-20")).toBeNull()
    expect(shareToReach(1700, 640, TODAY, "2027-01-20", 10)).toBeNull()
    expect(shareToReach(1700, 0, TODAY, "2027-01-20")).toBeNull()
    expect(monthlyToReach(1700, TODAY, "2026-12-31")).toBeNull()
  })
})

describe("which envelope a payment is of", () => {
  const envelopes: EnvelopeOf[] = [
    { id: "tax", name: "Vergilər", kind: "tax", currency: "AZN", sum: 500, due: "2027-01-20" },
    { id: "pay", name: "Maaş", kind: "salary", currency: "AZN", sum: 900, due: null },
    { id: "bonus", name: "Mükafat", kind: "bonus", currency: "AZN", sum: 300, due: null },
    { id: "prn", name: "Yeni printer", kind: "purchase", currency: "AZN", sum: 2600, due: null },
    { id: "usd", name: "Tax", kind: "tax", currency: "USD", sum: 40, due: null },
  ]
  const of = (over: Partial<Parameters<typeof envelopeFor>[0]>) => envelopeFor({ currency: "AZN", ...over }, envelopes)?.id ?? null

  it("goes by the bank's word, by what the payment is called, and by the envelope's own name", () => {
    expect(of({ category: "tax", who: "Bakı şəhəri 3 saylı ərazi" })).toBe("tax")
    expect(of({ what: "ƏDV ödənişi, noyabr" })).toBe("tax")
    expect(of({ what: "НДС за ноябрь" })).toBe("tax")
    expect(of({ what: "Əmək haqqı, dekabr" })).toBe("pay")
    expect(of({ what: "Yeni ofis üçün printer" })).toBe("prn")
    expect(of({ category: "salary", what: "Maaş kartına mükafat" })).toBe("bonus")
    expect(of({ category: "tax", currency: "USD" })).toBe("usd")
  })

  it("a VAT named beside the price of goods is not a tax payment, and what nothing names is nobody's", () => {
    expect(of({ what: "Kağız A4, ƏDV daxil" })).toBeNull()
    expect(of({ what: "Ofis kirayəsi, yanvar", who: "«Mərkəz Plaza» MMC" })).toBeNull()
    expect(of({ what: "Yeni kreslo" })).toBeNull()
    expect(envelopeFor({ category: "tax", currency: "AZN" }, envelopes.map((one) => ({ ...one, sum: 0 })))).toBeNull()
  })

  it("an old fund is read by its name", () => {
    expect(["Tax Reserve", "Maaş fondu", "Ehtiyat", "Резерв", "Премии", "Məzuniyyət", "Kredit", "Yeni il"].map(kindOfName)).toEqual(["tax", "salary", "reserve", "reserve", "bonus", "leave", "loan", "other"])
  })
})

it("no two envelopes are of one colour while there are free ones", () => {
  const eight = ["tax", "tax", "tax", "salary", "reserve", "other", "loan", "bonus"].map((kind, index) => ({ id: String(index), kind: kind as EnvelopeOf["kind"] }))
  expect(new Set(paint(eight).values()).size).toBe(8)
  expect(paint(eight).get("0")).toBe(paint([{ id: "0", kind: "tax" }]).get("0"))
})
