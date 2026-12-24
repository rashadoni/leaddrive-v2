/**
 * «Sifariş qaydaları» (owner, 2026-12-24): each of the three rules is «off»,
 * «ask» or «required». «ask» lets the order go and marks it; «required» stops
 * it. A fact that cannot be checked does not keep the rule.
 */
import { describe, expect, it } from "vitest"
import {
  anyOrderRule, coerceOrderRuleLevel, judgeAgentOrder, orderInsideVisit, orderRulesOf, readOrderFieldCheck,
  type OrderFieldFacts, type OrderRules,
} from "@/lib/mtm/agent-order-rules"

const ALL_OFF: OrderRules = { atClient: "off", routeDay: "off", shelfPhoto: "off" }
const GOOD: OrderFieldFacts = { place: "at_client", distanceMeters: 14, radiusMeters: 100, onRoute: true, photos: 2 }

describe("the order rules", () => {
  it("read a stored value that is none of the three as «off»", () => {
    expect(coerceOrderRuleLevel("required")).toBe("required")
    expect(coerceOrderRuleLevel("always")).toBe("off")
    expect(coerceOrderRuleLevel(true)).toBe("off")
    expect(orderRulesOf({ agentOrderAtClient: "ask", agentOrderShelfPhoto: "required" })).toEqual({ atClient: "ask", routeDay: "off", shelfPhoto: "required" })
    expect(anyOrderRule(ALL_OFF)).toBe(false)
  })

  it("let an order go when nothing is set, whatever was found", () => {
    expect(judgeAgentOrder(ALL_OFF, { place: "no_visit", distanceMeters: null, radiusMeters: null, onRoute: null, photos: 0 })).toEqual({ refusal: null, missed: [] })
  })

  it("mark what «ask» was not given, and let the order go", () => {
    const rules: OrderRules = { atClient: "ask", routeDay: "ask", shelfPhoto: "ask" }
    expect(judgeAgentOrder(rules, GOOD)).toEqual({ refusal: null, missed: [] })
    expect(judgeAgentOrder(rules, { ...GOOD, place: "outside", photos: 0 })).toEqual({ refusal: null, missed: ["atClient", "shelfPhoto"] })
  })

  it("stop the order at the first «required» it does not meet; a place that could not be measured does not keep it", () => {
    const rules: OrderRules = { atClient: "required", routeDay: "ask", shelfPhoto: "required" }
    expect(judgeAgentOrder(rules, { ...GOOD, place: "unknown" }).refusal).toBe("NOT_AT_CLIENT")
    expect(judgeAgentOrder(rules, { ...GOOD, photos: 0 }).refusal).toBe("SHELF_PHOTO_REQUIRED")
    expect(judgeAgentOrder({ ...ALL_OFF, routeDay: "required" }, { ...GOOD, onRoute: null }).refusal).toBe("NOT_ON_ROUTE")
    expect(judgeAgentOrder(rules, { ...GOOD, onRoute: false })).toEqual({ refusal: null, missed: ["routeDay"] })
  })

  it("count an order as the visit's from shortly before its check-in to a while after its check-out", () => {
    const checkInAt = new Date("2026-12-24T09:00:00Z")
    const visit = { checkInAt, checkOutAt: new Date("2026-12-24T09:30:00Z") }
    expect(orderInsideVisit(new Date("2026-12-24T08:56:00Z"), visit)).toBe(true)
    expect(orderInsideVisit(new Date("2026-12-24T08:50:00Z"), visit)).toBe(false)
    expect(orderInsideVisit(new Date("2026-12-24T09:55:00Z"), visit)).toBe(true)
    expect(orderInsideVisit(new Date("2026-12-24T10:05:00Z"), visit)).toBe(false)
    expect(orderInsideVisit(new Date("2026-12-24T15:00:00Z"), { checkInAt, checkOutAt: null })).toBe(true)
  })

  it("read back what an order kept, and nothing from a value that is not one", () => {
    const kept = { ...GOOD, rules: { atClient: "ask", routeDay: "off", shelfPhoto: "required" }, missed: ["atClient", "nonsense"] }
    expect(readOrderFieldCheck(kept)).toEqual({ ...GOOD, rules: { atClient: "ask", routeDay: "off", shelfPhoto: "required" }, missed: ["atClient"] })
    expect(readOrderFieldCheck({ place: "somewhere" })).toBeNull()
    expect(readOrderFieldCheck(null)).toBeNull()
  })
})
