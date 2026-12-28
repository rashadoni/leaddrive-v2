/** What a report of production counts before anything is written (ERP card 047a): pure, read by the screen and the server alike. */
import { describe, expect, it } from "vitest"
import { leftOfOrder, normOf, overNorm, piecesEnough, plannedByComposition, plannedFigures, postingStop, productionCommands, quantityOf, shortOf } from "@/lib/erp/production"

describe("the figures of a report of production", () => {
  it("the sum a person wrote stands and gives the price; a price alone gives the sum", () => {
    expect(plannedFigures({ quantity: "3", amount: "100" })).toEqual({ quantity: "3.000", price: "33.333333", amount: "100.00" })
    expect(plannedFigures({ quantity: "3", price: "30" })).toMatchObject({ quantity: "3.000", amount: "90.00" })
    expect(plannedFigures({ quantity: "2" })).toMatchObject({ amount: "0.00" })
    expect(plannedFigures({ quantity: "x", price: "1" })).toEqual({ problem: "quantity" })
  })

  it("the composition of an order is divided by its own pieces, so thirds do not gather a mistake", () => {
    const line = { total: "10.0000", of: "3.000" }
    expect([normOf(line, "1"), normOf(line, "2"), normOf(line, "3")]).toEqual(["3.333", "6.667", "10.000"])
    expect(normOf({ total: "1.0000", of: "0" }, "5")).toBe("0.000")
    expect([overNorm("12", "10.5"), overNorm("9", "10.5"), overNorm("9", null)]).toEqual(["1.500", "-1.500", null])
  })

  it("what is short is summed over the lines of one material, and says for how many whole pieces the rest suffices", () => {
    const asked = [{ itemId: "steel", quantity: "30" }, { itemId: "bolt", quantity: "8" }, { itemId: "steel", quantity: "6" }], stock = new Map([["steel", "24.000"], ["bolt", "100.000"]])
    expect(shortOf(asked, stock)).toEqual([{ itemId: "steel", needed: "36.000", stock: "24.000", missing: "12.000" }])
    expect(piecesEnough("4", asked, stock)).toBe("2.000")
    expect(piecesEnough("4", asked, new Map())).toBe("0.000")
    // An order that is not of whole pieces is divided as it is.
    expect(piecesEnough("4.5", asked, stock)).toBe("3.000")
    expect(piecesEnough("2.5", asked, stock)).toBe("1.666")
  })

  it("what does not let it be posted, and what can be pressed in every state", () => {
    expect([postingStop([]), postingStop([{ amount: "1.00" }, { amount: "0.00" }]), postingStop([{ amount: "1.00" }])]).toEqual([{ code: "PRODUCTION_EMPTY" }, { code: "PLAN_SUM_REQUIRED", line: 2 }, null])
    expect([productionCommands(null), productionCommands("draft"), productionCommands("posted"), productionCommands("marked")]).toEqual([["write", "post"], ["write", "post", "mark"], ["write", "post", "unpost", "mark"], ["unmark"]])
  })

  it("the plan of a piece: the materials at the warehouse's cost and the work at its rate; a cost nobody knows — no plan", () => {
    expect(plannedByComposition([{ norm: "10.500", unitCost: "12.00" }, { norm: "8.000", unitCost: "0.25" }], { minutes: 90, hourlyRate: 12 })).toMatch(/^146\.00/)
    expect(plannedByComposition([{ norm: "1.000", unitCost: null }], { minutes: 90, hourlyRate: 12 })).toBeNull()
    expect(plannedByComposition([{ norm: "2.000", unitCost: "3.00" }], { minutes: 90, hourlyRate: null })).toMatch(/^6\.00/)
  })

  it("an order never has less than nothing left; a quantity is read as people write it", () => {
    expect([leftOfOrder("6", "4"), leftOfOrder("6", "7")]).toEqual(["2.000", "0.000"])
    expect([quantityOf("19,2"), quantityOf(3), quantityOf("-1"), quantityOf("çox")]).toEqual(["19.200", "3.000", null, null])
  })
})
