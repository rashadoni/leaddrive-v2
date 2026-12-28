/**
 * The rules of «Hər ay» (owner 2026-12-28, docs/mockups/invoice-monthly): a day passed over is not a day of the schedule, a
 * price holds from its month on, a raise is a sum people write, a schedule moved in the middle of a month does not bill it
 * twice, and the form of a new one sends what it draws. What the database makes of them — invoice-monthly-postgres.test.ts.
 */
import { describe, expect, it } from "vitest"
import { barsOf, cardHref } from "@/lib/invoices/monthly"
import { priceLetter } from "@/lib/invoices/price-letter"
import { comingRuns, isoOf, itemsOn, nextAfterChange, nextScheduleDay, owedDays, priceMonths, pricesFor, raisedTotal, readNextPrices, totalOf, type RunRule } from "@/lib/invoices/schedule"
import { daysAhead, emptyMonthly, firstDays, formOfRule, linesChanged, monthlyBodyOf, monthlyProblems, type StoredRule } from "@/components/invoices/monthly/form-model"

const at = (day: string) => new Date(`${day}T00:00:00.000Z`)
const rule = (over: Partial<RunRule> = {}): RunRule => ({ startDate: at("2026-01-05"), frequency: "monthly", intervalCount: 1, dayOfMonth: 5, endDate: null, skippedDays: [], isActive: true, nextRunDate: at("2027-01-05"), maxOccurrences: null, totalGenerated: 12, ...over })
const days = (list: Date[]) => list.map(isoOf)

describe("the days ahead", () => {
  it("passes over the days named, and the next one is found behind all of them", () => {
    expect(days(comingRuns(rule({ skippedDays: ["2027-01-05", "2027-03-05"] }), 3))).toEqual(["2027-02-05", "2027-04-05", "2027-05-05"])
    expect(isoOf(nextScheduleDay(rule({ skippedDays: ["2027-02-05", "2027-03-05", "2027-04-05"] }), at("2027-01-05"))!)).toBe("2027-05-05")
    // The finance job owes nothing for a day passed over, and goes on from the one after it.
    const owed = owedDays(rule({ skippedDays: ["2027-02-05"] }), at("2027-01-05"), at("2027-02-20"), null)
    expect([days(owed.due), isoOf(owed.next!)]).toEqual([["2027-01-05"], "2027-03-05"])
  })

  it("ends with its last day and with its number, and a stopped one has none", () => {
    expect(days(comingRuns(rule({ endDate: at("2027-02-28") }), 5))).toEqual(["2027-01-05", "2027-02-05"])
    expect(comingRuns(rule({ maxOccurrences: 13 }), 5)).toHaveLength(1)
    expect(comingRuns(rule({ isActive: false }), 5)).toEqual([])
    expect(days(comingRuns(rule({ frequency: "yearly", dayOfMonth: 31, startDate: at("2024-02-29"), nextRunDate: at("2027-02-28"), totalGenerated: 3 }), 2))).toEqual(["2027-02-28", "2028-02-29"])
  })

  it.each([
    ["moved from the 5th to the 15th on the 10th: this month has its invoice", { dayOfMonth: 15 }, "2026-12-05", "2026-12-10", "2027-01-15"],
    ["turned on again on the very day it was made for", { dayOfMonth: 25 }, "2026-12-25", "2026-12-25", "2027-01-25"],
    ["turned on months later: what came while it stood is not owed", { dayOfMonth: 5 }, "2026-09-05", "2026-12-28", "2027-01-05"],
    ["one of weeks goes on from the next week", { frequency: "weekly", startDate: at("2026-12-07"), dayOfMonth: null }, "2026-12-21", "2026-12-22", "2026-12-28"],
  ])("%s", (_name, over, last, today, next) => {
    expect(isoOf(nextAfterChange(rule(over as Partial<RunRule>), at(last), at(today))!)).toBe(next)
  })

  it("offers the months of the nearest three invoices for a new price", () => {
    expect(priceMonths([at("2027-01-05"), at("2027-02-05"), at("2027-03-05")])).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"])
    expect(priceMonths([at("2026-12-30"), at("2027-01-06"), at("2027-01-13")])).toEqual(["2026-12-01", "2027-01-01"])
  })
})

describe("the price", () => {
  const one = [{ id: "a", quantity: 1, unitPrice: 200, discount: 0 }]

  it.each([[236, 10, 260], [1180, 10, 1298], [354, 5, 372], [45, 10, 49.5], [5, 5, 5.25], [0.05, 5, 0.06]])("%d raised by %d %% is %d", (total, percent, raised) => {
    expect(raisedTotal(total, percent)).toBe(raised)
  })

  it("moves every line in the same proportion, and the invoice comes to the sum that was named", () => {
    const made = pricesFor(one, 260, 0.18, true)!
    expect([made.prices.a, made.total]).toEqual([220.34, 260])
    const many = [{ id: "a", quantity: 1, unitPrice: 100, discount: 0 }, { id: "b", quantity: 300, unitPrice: 0.5, discount: 10 }]
    const moved = pricesFor(many, 259, 0, false)!
    expect(moved.total).toBe(259)
    expect(moved.prices.a / 100).toBeCloseTo(moved.prices.b / 0.5, 1)
    expect(pricesFor([{ id: "a", quantity: 1, unitPrice: 0, discount: 0 }], 10, 0, false)).toBeNull()
  })

  it("holds from its month on, and not a day before", () => {
    const change = { from: "2027-02-01", prices: { a: 220.34 } }
    expect(["2027-01-31", "2027-02-01", "2027-06-05"].map((day) => totalOf(itemsOn(one, change, day), 0.18, true))).toEqual([236, 260, 260])
    // A rate kept as 18 is the same 18 %.
    expect(totalOf(one, 18, true)).toBe(236)
  })

  it("a change that cannot be read is no change", () => {
    expect(readNextPrices(null)).toBeNull()
    expect(readNextPrices({ from: "fevral", prices: { a: 1 } })).toBeNull()
    expect(readNextPrices({ from: "2027-02-01", prices: { a: "1", b: 2, c: -4 }, told: { at: 5 } })).toEqual({ from: "2027-02-01", prices: { b: 2 } })
  })

  it("the letter says what for, how much, instead of what and from which day — in the company's language", () => {
    const news = { company: "«Nümunə» MMC", what: "Dəstək <b>", from: "2027-02-01", before: 236, after: 260, currency: "AZN" }
    const az = priceLetter(news, "az", { color: null })
    for (const word of ["Dəstək <b>", "260,00\u00a0₼", "236,00\u00a0₼", "1 fevral 2027"]) expect(az.text).toContain(word)
    expect(az.html).toContain("Dəstək &lt;b&gt;")
    expect(az.html).not.toContain("Hesab-faktura")
    const ru = priceLetter(news, "ru", { color: null })
    expect(ru.text).toContain("Действует с 1 февраля 2027")
    for (const word of ["260,00\u00a0₼", "236,00\u00a0₼", "1 февраля 2027"]) expect(ru.html).toContain(word)
    expect(priceLetter(news, "de", { color: null }).subject).toBe("Yeni qiymət — «Nümunə» MMC")
  })
})

describe("the band", () => {
  const day = (number: number, count = 1) => ({ day: `2027-01-${String(number).padStart(2, "0")}`, amount: 10.1 * count, count, made: 0 })
  it("draws a column a day while there are few, and weeks of the month when there are many", () => {
    expect(barsOf([day(15), day(1, 2)]).map((bar) => [bar.from, bar.count])).toEqual([["2027-01-01", 2], ["2027-01-15", 1]])
    const many = barsOf(Array.from({ length: 31 }, (_, index) => day(index + 1)))
    expect(many.map((bar) => [bar.from.slice(8), bar.to.slice(8), bar.count, bar.amount])).toEqual([["01", "07", 7, 70.7], ["08", "14", 7, 70.7], ["15", "21", 7, 70.7], ["22", "31", 10, 101]])
  })
  it("opens a schedule and a contract each at its own address", () => {
    expect([cardHref({ kind: "schedule", id: "x" }), cardHref({ kind: "contract", id: "y" })]).toEqual(["/invoices/recurring/x", "/invoices/recurring/c-y"])
  })
})

describe("the form", () => {
  const today = "2026-12-28"
  const line = { key: "l", productId: "p", name: "Dəstək", description: "", quantity: "1", price: "300", discount: "" }
  const filled = { ...emptyMonthly(today, "AZN"), company: { id: "c", name: "Nar" }, lines: [line], includeVat: true }
  const stored = (over: Partial<StoredRule> = {}): StoredRule => ({
    id: "r", title: "Dəstək", titleTemplate: "Dəstək — {month} {year}", companyId: "c", frequency: "monthly", intervalCount: 1, startDate: "2026-01-05T00:00:00.000Z", endDate: null, nextRunDate: "2027-01-05T00:00:00.000Z", lastRunDate: "2026-12-05T06:00:00.000Z", totalGenerated: 12, maxOccurrences: null, isActive: true,
    currency: "AZN", includeVat: true, taxRate: 0.18, voen: null, paymentTerms: "net15", notes: null, termsAndConditions: null, recipientEmail: "a@b.az", autoSend: false, dayOfMonth: 5, skippedDays: [], invoices: [{ recurringRunAt: "2026-12-05T00:00:00.000Z" }],
    items: [{ id: "i", productId: "p", name: "Dəstək", description: null, quantity: 1, unitPrice: 300, discount: 0, sortOrder: 0 }], ...over,
  })

  it("offers the nearest three days, the short months taking their last", () => {
    expect(firstDays({ frequency: "monthly", day: 31, weekday: 1 }, today)).toEqual(["2026-12-31", "2027-01-31", "2027-02-28"])
    expect(firstDays({ frequency: "monthly", day: 1, weekday: 1 }, today)).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"])
    // 28 December 2026 is a Monday.
    expect(firstDays({ frequency: "weekly", day: 1, weekday: 3 }, today)).toEqual(["2026-12-30", "2027-01-06", "2027-01-13"])
  })

  it("sends a new one named by its service, from the day it draws first", () => {
    expect(monthlyProblems(filled, today, null)).toEqual([])
    expect(daysAhead({ ...filled, frequency: "quarterly", day: 31 }, today, null)).toEqual(["2026-12-31", "2027-03-31", "2027-06-30", "2027-09-30"])
    expect(monthlyBodyOf(filled, today, null)).toMatchObject({ title: "Dəstək", titleTemplate: "Dəstək — {month} {year}", companyId: "c", frequency: "monthly", intervalCount: 1, startDate: "2027-01-01", dayOfMonth: 1, includeVat: true, taxRate: 0.18, autoSend: false, endDate: null, maxOccurrences: null, items: [{ name: "Dəstək", unitPrice: 300 }] })
  })

  it("names what is missing, in the order of the page", () => {
    expect(monthlyProblems({ ...emptyMonthly(today, "AZN"), day: 0, sends: true, until: "count" }, today, null).map((one) => one.field)).toEqual(["company", "lines", "day", "email", "until"])
    expect(monthlyProblems({ ...filled, until: "day", endDate: "2026-12-30" }, today, null).map((one) => one.code)).toEqual(["wrongDay"])
  })

  it("a correction sends the days only when they were changed, the lines only when they are others", () => {
    const form = formOfRule(stored(), "Nar")
    expect(Object.keys(monthlyBodyOf(form, today, stored()))).not.toEqual(expect.arrayContaining(["startDate"]))
    for (const key of ["frequency", "dayOfMonth", "items", "isActive"]) expect(monthlyBodyOf(form, today, stored())).not.toHaveProperty(key)
    expect(linesChanged(form, stored())).toBe(false)
    expect(monthlyBodyOf({ ...form, lines: [{ ...form.lines[0], price: "350" }] }, today, stored())).toMatchObject({ items: [{ unitPrice: 350 }] })
    // December has its invoice: moved to the 31st, it goes on from January.
    expect(daysAhead({ ...form, day: 31 }, today, stored(), 2)).toEqual(["2027-01-31", "2027-02-28"])
    expect(monthlyBodyOf({ ...form, day: 31 }, today, stored())).toMatchObject({ dayOfMonth: 31, frequency: "monthly" })
  })

  it("a pattern written by hand stays; one that follows the name follows the new name", () => {
    const form = { ...formOfRule(stored(), "Nar"), title: "Yeni ad" }
    expect(monthlyBodyOf(form, today, stored())).toMatchObject({ title: "Yeni ad", titleTemplate: "Yeni ad — {month} {year}" })
    expect(monthlyBodyOf(form, today, stored({ titleTemplate: "№{number}" }))).toMatchObject({ titleTemplate: "№{number}" })
  })

  it("one that has made its last invoice goes on when it is given more to do", () => {
    const over = stored({ isActive: false, nextRunDate: null, maxOccurrences: 12 })
    const form = formOfRule(over, "Nar")
    expect(monthlyBodyOf(form, today, over)).not.toHaveProperty("isActive")
    expect(monthlyBodyOf({ ...form, until: "always" }, today, over)).toMatchObject({ isActive: true, maxOccurrences: null })
    // A stopped one that is corrected stays stopped.
    expect(monthlyBodyOf(formOfRule(stored({ isActive: false }), "Nar"), today, stored({ isActive: false }))).not.toHaveProperty("isActive")
  })
})
