/**
 * The rules of «Отложить для клиента» without a base (ERP card 047f, rules B-621–B-627): who gets what of a shelf, how much is free,
 * until which day it may be kept, and which cards stand in which group.
 */
import { describe, expect, it } from "vitest"
import { ASKED_KINDS, dayAfter, daysLeft, freeOf, inGroup, isDay, isReserveSource, share, untilProblem } from "@/lib/erp/reserve"

const T = "2026-12-29"

describe("goods kept for a customer", () => {
  it("u2-B-621: whoever was promised first gets first, the rest waits, and nobody gets more than was asked", () => {
    const wants = [{ id: "a", units: 6_000n }, { id: "b", units: 10_000n }, { id: "c", units: 5_000n }]
    expect([...share(24_000n, wants)]).toEqual([["a", 6_000n], ["b", 10_000n], ["c", 5_000n]])
    expect([...share(12_000n, wants)]).toEqual([["a", 6_000n], ["b", 6_000n], ["c", 0n]])
    // Books that show less than nothing on the shelf give nothing to anybody.
    expect([...share(-3_000n, wants)].map(([, kept]) => kept)).toEqual([0n, 0n, 0n])
  })

  it("u2-B-621: free is what is there less every promise, and never below zero", () => {
    expect([freeOf("24", ["10", "6"]), freeOf("6.000", ["5.000", "2.000"]), freeOf("0.300", ["0.100", "0.200"]), freeOf("-2", []), freeOf("7.5", [])]).toEqual(["8.000", "0.000", "0.000", "0.000", "7.500"])
  })

  it("u2-B-623: the last day is counted in, and a day before today or beyond the rule of the company is refused by its name", () => {
    expect([daysLeft(T, T), daysLeft(T, "2027-01-05"), daysLeft(T, "2026-12-28"), dayAfter(T, 7), dayAfter("2028-02-28", 1)]).toEqual([0, 7, -1, "2027-01-05", "2028-02-29"])
    expect([untilProblem(T, T, 14), untilProblem(T, "2027-01-12", 14), untilProblem(T, "2027-01-13", 14), untilProblem(T, "2026-12-28", 14), untilProblem(T, "", 14), untilProblem(T, "2027-02-30", 60), untilProblem(T, null, 14)]).toEqual([null, null, "UNTIL_FAR", "UNTIL_PAST", "UNTIL_WRONG", "UNTIL_WRONG", "UNTIL_WRONG"])
    expect([isDay("2026-12-29"), isDay("29.12.2026"), isDay("2026-13-01")]).toEqual([true, false, false])
  })

  it("u2-B-624: a document that takes goods by somebody's will is asked; a write-off and a correction say what was already", () => {
    expect(["sale", "transfer", "requisition", "production", "supplier_return"].every((kind) => ASKED_KINDS.includes(kind))).toBe(true)
    expect(["write_off", "receipt", "surplus", "stocktaking", "customer_return"].some((kind) => ASKED_KINDS.includes(kind))).toBe(false)
  })

  it("u2-B-626, u2-B-627: ends today or tomorrow, is paid, waits for goods — each group is told from the card itself", () => {
    const card = (until: string, paid: boolean, kept: string) => ({ until, paid, lines: [{ quantity: "5.000", kept }] })
    expect([T, "2026-12-30", "2026-12-31"].map((day) => inGroup(card(day, false, "5"), "soon", T))).toEqual([true, true, false])
    expect([inGroup(card(T, true, "5"), "paid", T), inGroup(card(T, false, "5"), "paid", T), inGroup(card(T, false, "4.000"), "waits", T), inGroup(card(T, false, "5"), "waits", T), inGroup(card(T, false, "5"), "all", T)]).toEqual([true, false, true, false, true])
  })

  it("u2-B-622: a promise is given for a deal, a quote or an invoice, and for nothing else of the CRM", () => {
    expect(["deal", "quote", "invoice", "contract", "", null].map(isReserveSource)).toEqual([true, true, true, false, false, false])
  })
})
