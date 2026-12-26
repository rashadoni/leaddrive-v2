import { describe, expect, it } from "vitest"
import { choosePace, daysNeeded, portionDay, qualityStop, readLimit, readPace, stopReasonOf, suggestedPerDay, withPace } from "@/lib/campaigns/whatsapp-pace"

const green = (limit: number | "unlimited" | null) => ({ quality: "GREEN" as const, limit })

describe("the pace of a WhatsApp campaign", () => {
  it("reads Meta's tiers, and an unknown word is «not known»", () => {
    expect(["TIER_250", "TIER_2K", "TIER_100K", "TIER_UNLIMITED", "TIER_NOT_SET", null].map(readLimit)).toEqual([250, 2000, 100_000, "unlimited", null, null])
  })
  it("leaves room in the limit, and half of it on a marked-down number", () => {
    expect(suggestedPerDay(green(250))).toBe(200)
    expect(suggestedPerDay({ quality: "YELLOW", limit: 2000 })).toBe(800)
    expect(suggestedPerDay(green(null))).toBeNull()
    expect(suggestedPerDay({ quality: "YELLOW", limit: null })).toBe(200)
  })
  it("a send nobody asked about is split only when it does not fit", () => {
    expect(choosePace({ people: 150, used: 0, health: green(250) })).toEqual({ perDay: null })
    expect(choosePace({ people: 150, used: 100, health: green(250) })).toEqual({ perDay: 200 })
    expect(choosePace({ people: 9000, used: 0, health: green(null) })).toEqual({ perDay: null })
  })
  it("«all at once» goes up to the limit and not over it", () => {
    expect(choosePace({ requested: null, people: 250, used: 0, health: green(250) })).toEqual({ perDay: null })
    expect(choosePace({ requested: null, people: 250, used: 1, health: green(250) })).toMatchObject({ refusal: { code: "WHATSAPP_OVER_LIMIT", limit: 250 } })
  })
  it("portions fill today's rest first", () => {
    expect([0, 1, 2, 3, 4].map((i) => portionDay(i, 2, 0))).toEqual([0, 0, 1, 1, 2])
    expect([0, 1, 2].map((i) => portionDay(i, 2, 1))).toEqual([0, 1, 1])
    expect(portionDay(0, 2, 99)).toBe(1)
    expect(daysNeeded(1000, 200, 0)).toBe(5)
  })
  it("only a fall stops it, never a silence", () => {
    expect(qualityStop("GREEN", "YELLOW")).toBe("quality_dropped")
    expect(qualityStop(null, "YELLOW")).toBe("quality_dropped")
    expect(qualityStop("YELLOW", "YELLOW")).toBeNull()
    expect(qualityStop("YELLOW", "RED")).toBe("quality_red")
    expect(qualityStop("GREEN", null)).toBeNull()
  })
  it("knows which refusals are about the number, and which about one person", () => {
    expect(stopReasonOf(131048)).toBe("spam_limit")
    expect(stopReasonOf("132015")).toBe("template_paused")
    expect(stopReasonOf(131026)).toBeNull()
    expect(stopReasonOf(undefined)).toBeNull()
  })
  it("keeps the rest of the campaign's settings", () => {
    const flow = withPace({ whatsappTemplate: { name: "promo" } }, { perDay: 5, quality: "GREEN" })
    expect(flow.whatsappTemplate).toEqual({ name: "promo" })
    expect(readPace(flow)).toMatchObject({ perDay: 5, quality: "GREEN", reason: null })
    expect(readPace({})).toBeNull()
  })
})
