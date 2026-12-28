/**
 * The count of what the output of a month cost (ERP card 047b), without a database: the figures are the ones the program itself wrote on a test firm — 485,50
 * of costs over a plan of 90,00 and 10,00 — and random months, whose every sum has to agree to the kopeck.
 */
import { describe, expect, it } from "vitest"
import { calculationOf, divide, outputCost, shareOfGone, type OutputBatch } from "@/lib/erp/output-cost"

const account = "202.03.1"
const batch = (layerId: string, itemId: string, pieces: number, plan: bigint, itemGroupId = "g"): OutputBatch => ({ layerId, itemId, quantity: BigInt(pieces) * 1000n, plan, itemGroupId, account })
const JANUARY = {
  batches: [batch("d1", "shelf", 3, 9000n), batch("d2", "hook", 1, 1000n)], costs: [{ account, itemGroupId: "g", cost: 48550n }], named: [], unfinished: [],
  gone: [{ key: "sale", layerId: "d1", itemId: "shelf", quantity: 1000n, into: null }],
}
const over = (result: ReturnType<typeof outputCost>) => result.batches.map((one) => one.own + one.common - one.plan)
const all = (sums: readonly bigint[]) => sums.reduce((total, one) => total + one, 0n)

describe("what the output of a month cost", () => {
  it("u2-B-511, u2-B-512: the costs over the planned sum, and a third of it with the one piece of three that was sold", () => {
    const result = outputCost(JANUARY)
    expect([over(result), result.gone, result.stays, result.settled]).toEqual([[34695n, 3855n], [11565n], [], true])
  })

  it("u2-B-513: what stays in work is taken off first; more than was spent is said, and nothing is left", () => {
    const some = outputCost({ ...JANUARY, unfinished: [{ account, itemGroupId: "g", amount: 10000n }] })
    expect([over(some), some.gone, all(some.stays.map((one) => one.cost))]).toEqual([[25695n, 2855n], [8565n], 10000n])
    expect(outputCost({ ...JANUARY, unfinished: [{ account, itemGroupId: "g", amount: 48551n }] }).wrong).toEqual([{ account, itemGroupId: "g", code: "UNFINISHED_OVER" }])
  })

  it("u2-B-511a: a material that names a product is that product's", () => {
    // 360,00 of the 485,50 are the hook's; the rest, 125,50, goes nine to one.
    expect(outputCost({ ...JANUARY, named: [{ account, itemGroupId: "g", itemId: "hook", amount: 36000n }] }).batches.map((one) => one.own)).toEqual([11295n, 37255n])
  })

  it("u2-B-514, u2-B-515: a group nothing was made of keeps its costs; the costs of no group go to everything", () => {
    const result = outputCost({ ...JANUARY, costs: [...JANUARY.costs, { account, itemGroupId: "doors", cost: 777n }, { account, itemGroupId: "", cost: 1001n }] })
    expect(result.stays).toEqual([{ account, itemGroupId: "doors", cost: 777n, why: "noOutput" }])
    expect(result.batches.map((one) => one.common)).toEqual([901n, 100n])
  })

  it("u2-B-517: a product that went into another takes its difference there; two that go into one another without end are named", () => {
    const into = { account, itemGroupId: "g", madeItemId: "table" }
    const batches = [batch("d1", "leg", 4, 400n), batch("d2", "table", 1, 1000n)]
    const through = outputCost({ batches, costs: [{ account, itemGroupId: "g", cost: 2800n }], named: [], unfinished: [], gone: [{ key: "legs", layerId: "d1", itemId: "leg", quantity: 4000n, into }] })
    expect(through.settled).toBe(true)
    // All of the legs' difference is in the table now, and nothing of the costs is lost or counted twice.
    expect(through.gone[0]).toBe(over(through)[0])
    expect(all(over(through))).toBe(2800n - 1400n + through.gone[0])
    const each = (madeItemId: string) => ({ account, itemGroupId: "g", madeItemId })
    const endless = outputCost({
      batches: [batch("d1", "a", 1, 100n), batch("d2", "b", 1, 100n)], costs: [{ account, itemGroupId: "g", cost: 1000n }], named: [], unfinished: [],
      gone: [{ key: "1", layerId: "d1", itemId: "a", quantity: 1000n, into: each("b") }, { key: "2", layerId: "d2", itemId: "b", quantity: 1000n, into: each("a") }],
    })
    expect([endless.settled, [...endless.restless].sort()]).toEqual([false, ["a", "b"]])
  })

  it("a sum is divided to the kopeck: the last part takes the rest, and nothing to weigh by is equal parts", () => {
    expect([divide(100n, [1n, 1n, 1n]), divide(-100n, [2n, 1n, 0n]), divide(5n, [0n, 0n]), shareOfGone(100n, 3000n, [1000n, 1000n, 1000n])]).toEqual([[33n, 33n, 34n], [-67n, -33n, 0n], [3n, 2n], [33n, 34n, 33n]])
  })

  it("two hundred months of random costs: what was gathered is in the products or on the account, and the calculation of each product is its cost", () => {
    let seed = 47
    const next = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below }
    for (let month = 0; month < 200; month += 1) {
      const groups = ["g", "h", "i"].slice(0, 1 + next(3))
      const batches = Array.from({ length: 1 + next(6) }, (_, index) => batch(`d${index}`, `item${next(4)}`, 1 + next(9), BigInt(next(5000)), groups[next(groups.length)]))
      const lines = Array.from({ length: 1 + next(8) }, (_, index) => {
        const itemGroupId = [...groups, ""][next(groups.length + 1)], made = batches.filter((one) => one.itemGroupId === itemGroupId)
        return { key: `line${index}`, sort: "material" as const, account, itemGroupId, madeItemId: made.length && next(3) === 0 ? made[next(made.length)].itemId : "", quantity: BigInt(next(9000)), amount: BigInt(1 + next(90000)) }
      })
      const pools = [...new Set(lines.map((one) => one.itemGroupId))]
      const costs = pools.map((itemGroupId) => ({ account, itemGroupId, cost: all(lines.filter((one) => one.itemGroupId === itemGroupId).map((one) => one.amount)) }))
      const named = lines.filter((one) => one.madeItemId).map((one) => ({ account, itemGroupId: one.itemGroupId, itemId: one.madeItemId, amount: one.amount }))
      const unfinished = costs.filter((one) => one.itemGroupId && next(4) === 0).map((one) => ({ account, itemGroupId: one.itemGroupId, amount: BigInt(next(Number(one.cost))) }))
      const result = outputCost({ batches, costs, named, unfinished, gone: [] })
      expect(result.wrong).toEqual([])
      expect(all(result.batches.map((one) => one.own + one.common)) + all(result.stays.map((one) => one.cost))).toBe(all(costs.map((one) => one.cost)))
      const calculated = calculationOf(result, lines)
      for (const itemId of new Set(batches.map((one) => one.itemId))) {
        const cost = all(result.batches.filter((one) => one.itemId === itemId).map((one) => one.own + one.common))
        expect(all((calculated.get(itemId) ?? []).map((one) => one.amount))).toBe(cost)
      }
    }
  })
})
