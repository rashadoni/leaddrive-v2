import { describe, expect, it } from "vitest"
import { reasonText, systemReason, timeAgo } from "@/lib/loyalty/display-text"

describe("a movement's reason, as a person reads it", () => {
  it("what the system wrote is said in the reader's language", () => {
    expect(reasonText("POS purchase", "az")).toBe("Kassada alış")
    expect(reasonText("POS award", "ru")).toBe("Начислено на кассе")
    expect(reasonText("Redeemed: Pulsuz qəhvə", "az")).toBe("Mükafat alındı: Pulsuz qəhvə")
    expect(reasonText("Redeemed: Free coffee", "en")).toBe("Reward taken: Free coffee")
  })

  it("what a person typed stays as typed, and nothing stays nothing", () => {
    expect(reasonText("Kassa səhvi düzəldildi", "az")).toBe("Kassa səhvi düzəldildi")
    expect(reasonText("  ", "az")).toBe("")
    expect(reasonText(null, "ru")).toBe("")
    expect(systemReason("POS purchase of a friend")).toBeNull()
  })
})

describe("how long ago", () => {
  const now = Date.parse("2026-12-06T12:00:00Z")
  const ago = (ms: number) => new Date(now - ms).toISOString()
  const MIN = 60_000

  it("Azerbaijani has its own words — the browser has none and answered in English", () => {
    expect(timeAgo(ago(20_000), "az", now)).toBe("indicə")
    expect(timeAgo(ago(5 * MIN), "az", now)).toBe("5 dəq əvvəl")
    expect(timeAgo(ago(3 * 60 * MIN), "az", now)).toBe("3 saat əvvəl")
    expect(timeAgo(ago(26 * 60 * MIN), "az", now)).toBe("dünən")
    expect(timeAgo(ago(5 * 24 * 60 * MIN), "az", now)).toBe("5 gün əvvəl")
    expect(timeAgo(ago(70 * 24 * 60 * MIN), "az", now)).toBe("2 ay əvvəl")
  })

  it("Russian and English, and a clock that runs ahead", () => {
    expect(timeAgo(ago(5 * MIN), "ru", now)).toBe("5 мин назад")
    expect(timeAgo(ago(26 * 60 * MIN), "en", now)).toBe("yesterday")
    expect(timeAgo(new Date(now + 90_000).toISOString(), "az", now)).toBe("indicə")
    expect(timeAgo(null, "az", now)).toBe("—")
    expect(timeAgo("not a date", "az", now)).toBe("—")
  })
})
