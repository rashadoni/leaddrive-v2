import { describe, expect, it } from "vitest"
import { approversFor, approvalRulesSchema, type ApprovalRule } from "@/lib/procurement/approval"
import { inLimitCurrency } from "@/lib/procurement/approval-sum"
import { holeOf, ladderOf, READY_LADDERS, rulerOf, rulesOf, samplesOf, stepOf, withApprover, withBorder, withOrder, withoutStep, withStep, type LadderPerson, type LadderStep } from "@/lib/procurement/approval-ladder"

/**
 * «Təsdiq limitləri» (owner 2026-12-29): the steps the screen draws decide exactly as the server does — for every sum the
 * approvers of the step are those `approversFor` gives the order.
 */
const M = { role: "manager" as const }, F = { role: "finance" as const }, A = { role: "admin" as const }
const rule = (minAmount: number, maxAmount: number | null, ...approvers: ApprovalRule["approvers"]): ApprovalRule => ({ minAmount, maxAmount, approvers })
const people: LadderPerson[] = [{ id: "u1", name: "Leyla", role: "admin" }, { id: "u2", name: "Murad", role: "manager" }, { id: "u4", name: "Kamran", role: "finance" }]
const TWO: LadderStep[] = [{ from: 0, who: [M] }, { from: 1000, who: [M, A] }]
const SUMS = [0, 1, 99, 499, 500, 999.99, 1000, 4999, 5000, 12_000, 1e6]

describe("the steps of the approval limits", () => {
  it("say for every sum what the server decides, gaps and all", () => {
    for (const rules of [
      [rule(0, 1000, M), rule(1000, null, M, A)],
      // Written by hand in the old form: nothing below 500, a gap, and an end.
      [rule(500, 1000, F), rule(5000, 12_000, M, F)],
      [rule(5000, null, A), rule(0, 5000, M)],
    ]) {
      const steps = ladderOf(rules)
      for (const sum of SUMS) expect(steps[stepOf(steps, sum)].who, `${sum}`).toEqual(approversFor(sum, rules))
      expect(approvalRulesSchema.safeParse(rulesOf(steps)).success).toBe(true)
      for (const sum of SUMS) expect(approversFor(sum, rulesOf(steps)), `saved, ${sum}`).toEqual(approversFor(sum, rules))
    }
    expect(ladderOf([])).toEqual([])
  })

  it("an order whose rate nobody knows takes the strictest step, on the screen and on the server", () => {
    const rules = rulesOf(TWO)
    expect(approversFor(null, rules)).toEqual([M, A])
    expect(TWO[stepOf(TWO, null)].who).toEqual([M, A])
    expect(approversFor(null, [])).toEqual([M])
    // 900 $ at 1.70 is 1 530 manats, not «900».
    expect(inLimitCurrency(900, 1.7)).toBe(1530)
    expect(inLimitCurrency(900, null)).toBeNull()
  })

  it("a border stays between its neighbours, so steps neither overlap nor leave a gap", () => {
    const three = withStep(TWO, people)
    expect(three.map((step) => step.from)).toEqual([0, 1000, 5000])
    expect(withBorder(three, 1, 5000)).toEqual({ problem: "high", limit: 5000 })
    expect(withBorder(three, 1, 0)).toEqual({ problem: "low", limit: 0 })
    expect(withBorder(three, 2, 1000)).toEqual({ problem: "low", limit: 1000 })
    expect((withBorder(three, 1, 2500) as LadderStep[]).map((step) => step.from)).toEqual([0, 2500, 5000])
    expect(withoutStep(three, 0).map((step) => step.from)).toEqual([0, 5000])
    expect(withoutStep(three, 1).map((step) => step.from)).toEqual([0, 5000])
  })

  it("a new step brings one more person — somebody who is there", () => {
    expect(withStep(TWO, people)[2].who).toEqual([M, A, F])
    expect(withStep(TWO, people.filter((one) => one.role !== "finance"))[2].who).toEqual([M, A])
    expect(withStep([{ from: 0, who: [M] }], people)[1]).toEqual({ from: 1000, who: [M, A] })
  })

  it("somebody always decides, and the order of them is the person's", () => {
    expect(withApprover(TWO, 0, M)).toEqual(TWO)
    expect(withApprover(TWO, 1, M)[1].who).toEqual([A])
    expect(withApprover(TWO, 1, { userId: "u4" })[1].who).toEqual([M, A, { userId: "u4" }])
    expect(withOrder(TWO, 1, 1, -1)[1].who).toEqual([A, M])
    expect(withOrder(TWO, 1, 0, -1)).toEqual(TWO)
  })

  it("finds the role nobody has and the person who can no longer decide", () => {
    expect(holeOf(TWO[1], people)).toBeNull()
    expect(holeOf({ from: 0, who: [M, F] }, people.filter((one) => one.role !== "finance"))).toEqual(F)
    expect(holeOf({ from: 0, who: [M, { userId: "gone" }] }, people)).toEqual({ userId: "gone" })
  })

  it("the ruler and its orders stand on the step they show", () => {
    for (const steps of [TWO, ...READY_LADDERS, withStep(withStep(TWO, people), people), [{ from: 0, who: [M] }, { from: 200_000, who: [A] }], [{ from: 0, who: [M] }, { from: 40, who: [A] }]]) {
      const ruler = rulerOf(steps)
      expect(ruler.widths.reduce((a, b) => a + b, 0)).toBeCloseTo(1)
      if (steps.length > 1) samplesOf(steps).forEach((sum, index) => expect(stepOf(steps, sum), `${sum}`).toBe(index))
      let start = 0
      ruler.widths.forEach((width, index) => {
        for (const part of [0.05, 0.5, 0.95]) expect(stepOf(steps, ruler.sumAt(start + width * part)), `step ${index}, ${part}`).toBe(index)
        start += width
      })
      let before = -1
      for (const sum of [100, 400, 1200, 6000, 25_000]) { const place = ruler.placeOf(sum); expect(place).toBeGreaterThanOrEqual(before); expect(place).toBeLessThanOrEqual(1); before = place }
    }
  })
})
