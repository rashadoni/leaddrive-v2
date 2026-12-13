import { describe, expect, it } from "vitest"

import { productsAsSaid } from "@/lib/voice-agent/pharmacy/zeytun-said-product"

// Call b01eda41 (TS-1015, 2026-12-12): «Nurofen 200 mq № 10-u qeyd etdim» was said, the suspension was saved.
// Names are the catalog's own, ids synthetic.
const SUSPENSION = { externalId: "a1", name: "Нурофен  (апельсин) NEW 100 мг/5 мл 150 мл (Суспензия) (Reckitt Benckiser Ltd) (Великобритания)" }
const TABLETS = { externalId: "a2", name: "Нурофен  200 мг № 10 (Таблетки) (Reckitt Benckiser Ltd) (Великобритания)", nameAz: "Nurofen 200 mq № 10 (IBUPROFEN) (Həb) (Reckitt Benckiser Ltd) (Böyük Britaniya)" }
const TABLETS_20 = { externalId: "a3", name: "Нурофен  200 мг № 20 (Таблетки) (Reckitt Benckiser Ltd) (Великобритания)" }
const EXPRESS = { externalId: "a4", name: "Нурофен экспресс 200 мг № 16 (Капсулы) (Reckitt Benckiser Ltd) (Великобритания)" }
const ENTEROL = { externalId: "b1", name: "Энтерол 250 мг № 10 (Капсулы) (Biocodex) (Франция)", nameAz: "Enterol 250 mq № 10 (Kapsul) (Biocodex) (Fransa)" }
const ENTEROL_SACHET = { externalId: "b2", name: "Энтерол 250 мг № 10 (Пакет) (Biocodex) (Франция)" }
const PARACETAMOL = { externalId: "c1", name: "Парацетамол 0,2 гр № 10 (Таблетки) (Борисовский  ЗМП) (Беларусия)" }
const PARACETAMOL_500 = { externalId: "c2", name: "Парацетамол 500 мг № 20 (Таблетки)" }
const LOOKUPS = [
  { query: "Nurofen", candidates: [SUSPENSION, TABLETS, TABLETS_20, EXPRESS] },
  { query: "Enterol", candidates: [ENTEROL, ENTEROL_SACHET] },
  { query: "Parasetamol 0,2 qr № 10", candidates: [PARACETAMOL, PARACETAMOL_500] },
]
const line = (externalId: string | null, quantity = 10) => ({ externalId, quantity })

describe("the order holds the product the assistant said it wrote", () => {
  it("the call itself: tablets were confirmed aloud, the suspension was saved — the line is the tablets", () => {
    const agent = [
      "Hmm, Nurofen və Paraferinin hansı formasını və ya dozasını istəyirsiniz?",
      "Nurofen üçün həb, suspenziya və ya express həb, Paraferin üçün isə kapsul və ya uşaq şərbəti var.",
      "0.2 qramlıq 10 həblik və 500 milliqramlıq 20 həblik qablaşdırma var.",
      "Başa düşdüm, Parasetamol qeyd olundu. Bəs Nurofenin hansı formasını əlavə edək?",
      "Nurofen 200 mq № 10-u qeyd etdim. Daha nə əlavə edək?",
    ]
    expect(productsAsSaid([line("a1"), line("b1", 3), line("c1", 2)], agent, LOOKUPS)).toEqual([{ index: 0, from: "a1", to: "a2" }])
    // Saved as said: nothing to change.
    expect(productsAsSaid([line("a2"), line("b1", 3), line("c1", 2)], agent, LOOKUPS)).toEqual([])
  })

  it("reads a form word alone, and a strength in grams as the label's milligrams", () => {
    expect(productsAsSaid([line("b2", 3)], ["Enterol kapsul, 3 qutu qeyd etdim. Daha?"], LOOKUPS)).toEqual([{ index: 0, from: "b2", to: "b1" }])
    expect(productsAsSaid([line("c2", 2)], ["Parasetamol 0,2 qr qeyd etdim."], LOOKUPS)).toEqual([{ index: 0, from: "c2", to: "c1" }])
    // One sentence about two products: each has its own part of it.
    expect(productsAsSaid([line("a1"), line("b2", 3)], ["Nurofen həb və Enterol kapsul qeyd etdim, başqa nə əlavə edək?"], [
      { query: "Nurofen", candidates: [SUSPENSION, TABLETS] }, LOOKUPS[1]]))
      .toEqual([{ index: 0, from: "a1", to: "a2" }, { index: 1, from: "b2", to: "b1" }])
  })

  it("the count is how many, never which: «10 qutu» does not make a № 10 pack", () => {
    expect(productsAsSaid([line("a3")], ["Nurofen 200 mq, 10 qutu qeyd etdim."], LOOKUPS)).toEqual([])
  })

  it("changes nothing without the assistant's own contradiction and a single candidate that fits", () => {
    const saved = [line("a1")]
    // No confirmation of this product at all; a confirmation that names no form or number; a question, not a claim.
    expect(productsAsSaid(saved, ["Enterol kapsul qeyd etdim."], LOOKUPS)).toEqual([])
    expect(productsAsSaid(saved, ["Nurofen, 10 qutu qeyd etdim. Daha?"], LOOKUPS)).toEqual([])
    expect(productsAsSaid(saved, ["Nurofen 200 mq həb olsun?"], LOOKUPS)).toEqual([])
    // «həb» fits two tablets of the lookup: which one is not said.
    expect(productsAsSaid(saved, ["Nurofen həb qeyd etdim."], LOOKUPS)).toEqual([])
    // The later confirmation is the one that counts: the caller corrected it back.
    expect(productsAsSaid(saved, ["Nurofen 200 mq № 10-u qeyd etdim.", "Bağışlayın, Nurofen suspenziya 150 ml qeyd etdim."], LOOKUPS)).toEqual([])
    // The candidate that fits was never shown beside the saved one: not this code's guess to make.
    expect(productsAsSaid(saved, ["Nurofen 200 mq № 10-u qeyd etdim."], [{ query: "Nurofen", candidates: [SUSPENSION] }, { query: "Nurofen həb", candidates: [TABLETS] }])).toEqual([])
    // Two lines of one brand: whose confirmation is whose cannot be told.
    expect(productsAsSaid([line("a1"), line("a4", 2)], ["Nurofen 200 mq № 10-u qeyd etdim."], LOOKUPS)).toEqual([])
    // A product no lookup of the call returned, and a line with none.
    expect(productsAsSaid([line("zz"), line(null)], ["Nurofen 200 mq № 10-u qeyd etdim."], LOOKUPS)).toEqual([])
  })
})
