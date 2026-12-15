import { describe, expect, it } from "vitest"

import { withoutRepeats } from "@/lib/voice-agent/pharmacy/zeytun-line-repeats"

// Call e92a3909 (TS-1019, 2026-12-15): the station's thirteen lines with products, then the model's thirteen in words.
const names: Record<string, string> = {
  "00000000-0000-4000-8000-000000000001": "Респеро Миртол форте 300 мг № 20 (Капсулы)",
  "00000000-0000-4000-8000-000000000012": "Konkor 5 mq № 50 (Həb) (NycoMed) (Almaniya)",
  "00000000-0000-4000-8000-000000000025": "Konkor 5 mq № 30 (BISOPROLOL) (NycoMed) (Almaniya)",
  "00000000-0000-4000-8000-000000000011": "Qidrokartizon 10 qr (Məlhəm) (Blmed) (Belarusiya)",
  "00000000-0000-4000-8000-000000000024": "Gidrokortizon 0,5% 5 qr (Məlhəm) (Синтез АКО ОАО) (Rusiya)",
}
const nameOf = (id: string) => names[id] ?? null
const line = (spoken: string, quantity: number, unit: string, id?: string) => ({ spoken, quantity, unit, ...(id ? { externalId: `00000000-0000-4000-8000-0000000000${id}` } : {}) })

describe("a wording the order already has", () => {
  it("is the same line, the one with its product", () => {
    const held = [line("Respero Mirtol forte, 2 qutu", 2, "qutu", "01"), line("Konkor 5 mq № 30, 2 qutu", 2, "qutu", "12"),
      line("Gidrokortizon göz məlhəmi, 10 ədəd", 10, "ədəd", "11")]
    const again = [line("Respero Mirtol forte, 2 qutu", 2, "qutu"), line("Konkor 5 mq № 30, 2 qutu", 2, "qutu", "25"),
      line("Gidrokortizon göz məlhəmi, 10 ədəd", 10, "ədəd", "24")]
    const kept = withoutRepeats([...held, ...again], nameOf)
    expect(kept.map((l) => [l.spoken, l.externalId?.slice(-2)])).toEqual([
      ["Respero Mirtol forte, 2 qutu", "01"],
      // The box the caller named, whichever line had it.
      ["Konkor 5 mq № 30, 2 qutu", "25"],
      // Nothing in the words tells the two apart: the one agreed on first stays.
      ["Gidrokortizon göz məlhəmi, 10 ədəd", "11"],
    ])
  })
  it("keeps lines that differ in quantity or unit, and leaves an order without repeats as it is", () => {
    const order = [line("Smekta", 10, "qutu"), line("Smekta", 5, "qutu"), line("Smekta", 10, "ədəd"), line("Nurofen", 3, "qutu")]
    expect(withoutRepeats(order, nameOf)).toEqual(order)
    expect(withoutRepeats([line("Smekta 10 qutu", 10, "qutu"), line("smekta  10 QUTU!", 10, " Qutu ")], nameOf)).toHaveLength(1)
  })
})
