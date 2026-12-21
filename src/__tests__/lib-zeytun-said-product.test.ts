import { describe, expect, it } from "vitest"

import { productsAsSaid, uncountedLines } from "@/lib/voice-agent/pharmacy/zeytun-said-product"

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

// Call 7585d3b7 (TS-1024, 2026-12-21): «Dufalak 200» was heard as «Qepatrombin 100»; the pharmacy said Dufalak again,
// got it — and one box of Gepatrombin it never ordered, suppositories where the ointment had been named.
const OINTMENT = { externalId: "d1", name: "Гепатромбин Г 20 гр (Мазь) (Hemopharma) (Сербия)", nameAz: "Gepatrombin G 20 qr (Məlhəm) (Hemopharma) (Serbiya)" }
const SUPPOSITORY = { externalId: "d2", name: "Гепатромбин Г № 10 (Свечи) (Hemopharma) (Сербия)", nameAz: "Gepatrombin G № 10 (Şam) (Hemopharma) (Serbiya)" }
const DUFALAC = { externalId: "e1", name: "Дюфалак 667 мг/мл 200 мл (Сироп)", nameAz: "Düfalak 200 ml (Lactulose)" }
const SHOWN = [{ query: "Qepatrombin 100", candidates: [SUPPOSITORY, OINTMENT] }, { query: "Dufalac", candidates: [DUFALAC] }, ...LOOKUPS]
const turns = (...said: string[]) => said.map((text) => ({ agent: text.startsWith("AI: "), text: text.replace(/^(?:AI|M): /u, "") }))
const CALL = turns("M: Qepatrombin 100", "AI: Gepatrombinin məlhəm, yoxsa şam formasını istəyirsiniz?", "M: Zefalak 200-dür.",
  "AI: Gepatrombin G məlhəm, neçə qutu edək?", "M: Dufalak, Dufalak, Duphaston yox, Dufalak.", "M: Deflyu",
  "AI: Düfalak 200 ml neçə flakon edək?", "M: beş dənə", "AI: Düfalak 200 ml, 5 flakon. Daha?")

describe("a product asked «neçə qutu?» and answered with another one is not ordered", () => {
  it("the call itself: Gepatrombin was never counted, Düfalak was", () => {
    expect(uncountedLines([line("d2", 1), line("e1", 5)], CALL, SHOWN)).toEqual([0])
  })

  it("keeps the line when it was counted, agreed to, asked for again, written later, or not answered yet", () => {
    const after = (...said: string[]) => uncountedLines([line("d1", 1)], turns("AI: Gepatrombin G məlhəm, neçə qutu edək?", ...said), SHOWN)
    expect(after("M: iki dənə", "AI: Daha?")).toEqual([])
    expect(after("M: Yazın, zəhmət olmasa.", "AI: Daha?")).toEqual([])
    expect(after("M: Gepatrombin dedim", "AI: Daha?")).toEqual([])
    expect(after("M: Düfalak", "AI: Gepatrombin, 1 qutu. Daha?")).toEqual([])
    // The save comes before the assistant's next words: the answer may still be on its way.
    expect(after("M: Düfalak")).toEqual([])
    // Nothing was recognized after the question: no answer is known, the line stays.
    expect(after("AI: Daha?")).toEqual([])
    // It was counted in one phrase before the question.
    expect(uncountedLines([line("d1", 2)], turns("M: Gepatrombin iki qutu", "AI: Gepatrombin G məlhəm, neçə qutu edək?", "M: Düfalak", "AI: Daha?"), SHOWN)).toEqual([])
  })

  it("the question is about the product of its own sentence (TS-1010, TS-1020)", () => {
    expect(uncountedLines([line("b1", 1)], turns("AI: Enterol 1 qutu qeyd etdim. Bəs Sefekon-D neçə qutu edək?", "M: Deksametazon", "AI: Oldu."), SHOWN)).toEqual([])
    expect(uncountedLines([line("b1", 1)], turns("AI: Enterol qeyd edildi. Amoksiklav neçə qutu?", "M: Ehtiyac yoxdur", "AI: Oldu."), SHOWN)).toEqual([])
  })

  it("reads what the assistant said in the line's later wording, but not a question still waiting for its answer", () => {
    const saved = [line("d2", 1)]
    expect(productsAsSaid(saved, ["Gepatrombin G məlhəm, neçə qutu edək?", "Daha?"], SHOWN)).toEqual([{ index: 0, from: "d2", to: "d1" }])
    expect(productsAsSaid(saved, ["Gepatrombin G məlhəm, 2 qutu. Daha?"], SHOWN)).toEqual([{ index: 0, from: "d2", to: "d1" }])
    expect(productsAsSaid(saved, ["Gepatrombin G məlhəm, neçə qutu edək?"], SHOWN)).toEqual([])
  })
})
