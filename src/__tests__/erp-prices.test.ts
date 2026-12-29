/** The arithmetic of «Цены» (ERP card 047g): the rules of a kind, the rounding, what stays, and when a purchase counts as dearer. Every figure by hand. */
import { describe, expect, it } from "vitest"
import { byRule, changedBy, fromProblem, inPriceGroup, keepShare, kindProblem, net, PRICE_LIMITS, rose, roundTo, stays } from "@/lib/erp/prices"

const from = { retail: "26.90", purchase: "20.10", rate: "18", mode: "on_top" } as const

describe("prices", () => {
  it("u2-B-631: below retail, above the purchase, by hand; rounded to the nearest step, a half goes up, and never to nothing", () => {
    expect([byRule({ basis: "retail", percent: "12", step: "0.10" }, from), byRule({ basis: "retail", percent: "12", step: "0.01" }, from), byRule({ basis: "retail", percent: "12", step: "1.00" }, from)]).toEqual(["23.70", "23.67", "24.00"])
    expect([byRule({ basis: "purchase", percent: "15", step: "0.10" }, from), byRule({ basis: "purchase", percent: "7.5", step: "0.05" }, from), byRule({ basis: "hand", percent: "0", step: "0.10" }, from)]).toEqual(["23.10", "21.60", null])
    // With ƏDV inside the price the purchase, kept without it, is carried up first: 20.10 × 1.15 × 1.18 = 27.2757.
    expect([byRule({ basis: "purchase", percent: "15", step: "0.01" }, { ...from, mode: "in_sum" }), byRule({ basis: "purchase", percent: "15", step: "0.01" }, { ...from, mode: "in_sum", rate: "none" })]).toEqual(["27.28", "23.12"])
    expect([byRule({ basis: "purchase", percent: "15", step: "0.10" }, { ...from, purchase: null }), byRule({ basis: "retail", percent: "15", step: "0.10" }, { ...from, retail: "0" })]).toEqual([null, null])
    expect([roundTo("2.25", "0.50"), roundTo("2.24", "0.50"), roundTo("0.02", "1.00")]).toEqual(["2.50", "2.00", "1.00"])
  })
  it("u2-B-631: a kind without a name, with a percent that is no figure or too far, is not made", () => {
    expect([kindProblem({ name: " ", basis: "retail", percent: "5" }), kindProblem({ name: "x".repeat(PRICE_LIMITS.name + 1), basis: "retail", percent: "5" }), kindProblem({ name: "VIP", basis: "retail", percent: "5,5" }), kindProblem({ name: "VIP", basis: "retail", percent: "91" }), kindProblem({ name: "VIP", basis: "purchase", percent: "91" }), kindProblem({ name: "VIP", basis: "hand", percent: "" })])
      .toEqual(["NAME_EMPTY", "NAME_LONG", "PERCENT_WRONG", "PERCENT_FAR", null, null])
  })
  it("u2-B-632: from today, up to a year ahead, never from yesterday, and only from a day that is", () => {
    expect(["2026-12-29", "2027-12-30", "2026-12-28", "2028-01-10", "2027-02-29", "1.1.2027"].map((day) => fromProblem("2026-12-29", day))).toEqual([null, null, "FROM_PAST", "FROM_FAR", "FROM_WRONG", "FROM_WRONG"])
  })
  it("u2-B-633: a percent up or down, rounded", () => {
    expect([changedBy("26.90", "5", "0.10"), changedBy("26.90", "-10", "0.10"), changedBy("3.50", "5", "0.01"), changedBy("0.10", "-90", "0.10")]).toEqual(["28.20", "24.20", "3.68", "0.10"])
  })
  it("u2-B-635: a purchase that rose by a hundredth is dearer, kopecks of rounding are not; the offered price keeps the share", () => {
    expect([rose("18.40", "20.10"), rose("10.00", "10.10"), rose("10.00", "10.09"), rose("20.10", "18.40"), rose(null, "5.00")]).toEqual([true, true, false, false, false])
    expect([keepShare("26.90", "18.40", "20.10", "0.10"), keepShare("24.00", "14.00", "15.20", "0.01")]).toEqual(["29.40", "26.06"])
  })
  it("u2-B-636: what stays is the price without its ƏDV less the purchase; below nothing — a loss; without either there is nothing to say", () => {
    expect([stays("26.90", "20.10", "18", "on_top"), stays("26.90", "20.10", "18", "in_sum"), stays("26.90", "20.10", "none", "in_sum"), stays("0.50", "0.70", "18", "on_top"), stays(null, "0.70", "18", "on_top"), stays("5.00", null, "18", "on_top")]).toEqual(["6.80", "2.70", "6.80", "-0.20", null, null])
    expect(net("118.00", "18", "in_sum")).toBe("100.00")
    const row = (price: string | null, left: string | null, before: string | null = null) => ({ price, stays: left, before })
    expect([inPriceGroup(row("5.00", "0.00"), "loss"), inPriceGroup(row("5.00", "0.01"), "loss"), inPriceGroup(row(null, null), "none"), inPriceGroup(row("5.00", "1.00", "3.00"), "rose"), inPriceGroup(row(null, null), "all")]).toEqual([true, false, true, true, true])
  })
})
