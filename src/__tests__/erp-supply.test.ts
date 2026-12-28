/**
 * How the stock of an item is kept (ERP card 047c), without a database: the figures of the owner's drawing docs/mockups/erp-low-stock, the edges a warehouse
 * meets, and random items, for which what is offered always brings the shelf up to the most.
 */
import { describe, expect, it } from "vitest"
import { packsIn, supplyOf, supplyProblem, toPacks, usualDays, type SupplyFacts } from "@/lib/erp/supply"

const facts = (more: Partial<SupplyFacts> = {}): SupplyFacts => ({ held: "14", used: "98", days: 28, coming: "0", leadDays: 7, keepDays: 30, own: null, pack: "12", ...more })

describe("the stock an item is kept at", () => {
  it("u2-B-602, u2-B-603: the least is what leaves on the road, the most — on the road and for the days it is kept", () => {
    expect(supplyOf(facts())).toEqual({ group: "now", daily: "3.500", lasts: 4, least: "25.000", most: "130.000", order: "120.000", empty: 3, left: 0 })
    // A new item is counted by the days it has been here, though never by fewer than a week.
    expect(supplyOf(facts({ days: 14 }))?.daily).toBe("7.000")
    expect(supplyOf(facts({ used: "14", days: 1 }))?.daily).toBe("2.000")
  })

  it("u2-B-605: today, this week, on its way, enough", () => {
    const group = (more: Partial<SupplyFacts>) => { const found = supplyOf(facts(more)); return found && [found.group, found.left, found.order] }
    expect(group({ held: "25" })).toEqual(["now", 0, "108.000"])
    expect(group({ held: "28" })).toEqual(["soon", 0, "108.000"])
    expect(group({ held: "49.5" })).toEqual(["soon", 7, "84.000"])
    expect(group({ held: "53" })).toEqual(["enough", 8, "0.000"])
    expect(group({ coming: "116" })).toEqual(["coming", 30, "0.000"])
    // Too little is on its way: more has to be ordered, less what comes. The shelf is not called empty: something is coming.
    expect(supplyOf(facts({ coming: "10" }))).toMatchObject({ group: "now", order: "108.000", empty: 0 })
    // Nothing leaves, nobody named its limits, nothing comes: it is not on the list at all. Coming by itself is.
    expect([group({ used: "0" }), group({ used: "-3" }), group({ used: "0", coming: "5" })?.[0]]).toEqual([null, null, "coming"])
  })

  it("u2-B-601: limits named by hand are kept instead of the count, for an item that does not leave as well", () => {
    expect(supplyOf(facts({ own: { least: "10", most: "20" } }))).toMatchObject({ group: "soon", left: 1, least: "10.000", most: "20.000", order: "12.000" })
    expect(supplyOf(facts({ used: "0", held: "3", pack: "0", own: { least: "5", most: "8" } }))).toMatchObject({ group: "now", lasts: null, order: "5.000", empty: 0 })
    expect(supplyOf(facts({ used: "0", held: "6", own: { least: "5", most: "8" } }))?.group).toBe("enough")
  })

  it("u2-B-602: a stock below nothing in the books lasts no days, and what is missing is ordered as well", () => {
    expect(supplyOf(facts({ held: "-6" }))).toMatchObject({ group: "now", lasts: 0, empty: 7, order: "144.000" })
  })

  it("u2-B-606: whole packs, never below one", () => {
    expect([toPacks("100", "12"), toPacks("0", "12"), toPacks("108", "12"), toPacks("2.4", "0"), toPacks("0", "0")]).toEqual(["108.000", "12.000", "108.000", "3.000", "1.000"])
    expect([packsIn("120", "12"), packsIn("100", "12"), packsIn("7", "1"), packsIn("7", "0")]).toEqual([10, null, null, null])
  })

  it("u2-B-603, u2-B-606: whatever the item, what is ordered fills the shelf to the most and by no more than one pack over", () => {
    let seed = 47
    const any = (top: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % top }
    for (let turn = 0; turn < 600; turn += 1) {
      const pack = any(3) ? any(24) : 0, held = any(400), coming = any(4) ? 0 : any(100)
      const found = supplyOf({ held: String(held), used: String(1 + any(900)), days: 7 + any(60), coming: String(coming), leadDays: any(40), keepDays: 1 + any(90), own: null, pack: String(pack) })!
      const [least, most, order] = [found.least, found.most, found.order].map(Number)
      expect(least).toBeLessThanOrEqual(most)
      expect(found.group === "now").toBe(held + coming <= least)
      if (found.group !== "now" && found.group !== "soon") { expect(order).toBe(0); continue }
      expect(order % (pack || 1)).toBe(0)
      expect(held + coming + order).toBeGreaterThanOrEqual(most)
      if (order > 0) expect(held + coming + order - (pack || 1)).toBeLessThan(most)
    }
  })

  it("u2-B-604: the middle of the last roads, so that one late lorry does not decide", () => {
    expect([usualDays([6, 20, 9]), usualDays([7]), usualDays([])]).toEqual([9, 7, null])
  })

  it("u2-B-608: what a person may write", () => {
    const rules = { keepDays: null, leadDays: null, pack: null, own: null }
    expect([supplyProblem(rules), supplyProblem({ ...rules, leadDays: 0 }), supplyProblem({ ...rules, keepDays: 365, pack: "0.5", own: { least: "0", most: "1" } })]).toEqual([null, null, null])
    expect([supplyProblem({ ...rules, keepDays: 0 }), supplyProblem({ ...rules, leadDays: 1.5 }), supplyProblem({ ...rules, pack: "0" }), supplyProblem({ ...rules, own: { least: "", most: "5" } }), supplyProblem({ ...rules, own: { least: "6", most: "5" } })])
      .toEqual([{ field: "keepDays", problem: "days" }, { field: "leadDays", problem: "days" }, { field: "pack", problem: "quantity" }, { field: "least", problem: "quantity" }, { field: "most", problem: "below" }])
  })
})
