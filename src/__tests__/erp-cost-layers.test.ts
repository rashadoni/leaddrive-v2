/** «По ФИФО» to the kopeck (ERP card 025): what a posting takes from the batches; the books themselves — erp-cost-postgres. */
import { describe, expect, it } from "vitest"
import { carriesCost, share, takeFromLayers, type Layer } from "@/lib/erp/cost-layers"

const layer = (layerId: string, quantity: bigint, amount: bigint): Layer => ({ layerId, quantity, amount })

describe("the batches a posting takes from", () => {
  it("takes the first whole and a share of the next", () => {
    expect(takeFromLayers([layer("a", 80_000n, 800_000n), layer("b", 50_000n, 700_000n)], 100_000n)).toEqual([
      { layerId: "a", quantity: 80_000n, amount: 800_000n }, { layerId: "b", quantity: 20_000n, amount: 280_000n },
    ])
  })

  it("the last part takes all that is left of the sum, and half a kopeck goes away from zero", () => {
    expect([share(1000n, 1000n, 3000n), share(667n, 1000n, 2000n), share(-667n, 1000n, 2000n)]).toEqual([333n, 334n, -334n])
    expect(takeFromLayers([layer("a", 1000n, 333n)], 1000n)).toEqual([{ layerId: "a", quantity: 1000n, amount: 333n }])
  })

  it("what no batch has leaves by quantity, and a batch taken below nothing is passed by", () => {
    expect(takeFromLayers([layer("a", -5000n, -100n), layer("b", 2000n, 40n)], 3000n)).toEqual([{ layerId: "b", quantity: 2000n, amount: 40n }, { layerId: "", quantity: 1000n, amount: 0n }])
    expect(takeFromLayers([], 0n)).toEqual([])
  })

  it("the cost is kept from the day on; the opening stock of the day before is what it begins with", () => {
    expect(carriesCost(null, "sale", "2026-05-01T10:00:00")).toBe(false)
    expect([carriesCost("2026-03-01", "sale", "2026-02-28T23:59:59"), carriesCost("2026-03-01", "sale", "2026-03-01T00:00:00")]).toEqual([false, true])
    expect([carriesCost("2026-03-01", "opening", "2026-02-28T23:59:59"), carriesCost("2026-03-01", "opening", "2026-02-27T23:59:59"), carriesCost("2026-03-01", "receipt", "2026-02-28T10:00:00")]).toEqual([true, false, false])
  })
})
