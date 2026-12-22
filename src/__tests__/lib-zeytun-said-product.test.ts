import { describe, expect, it } from "vitest"

import { productsAsSaid, productsNamedOver, unaskedLines, uncountedLines } from "@/lib/voice-agent/pharmacy/zeytun-said-product"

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

// Pharmacy 443, call 5a000669 (TS-1026, 2026-12-22). Names are the catalog's own and the lookups are the call's, in
// its order; ids synthetic. (The strength written as the count and the line saved under another product's id are
// lib-zeytun-dose-and-named.test.ts.)
const CARBOCON = { externalId: "k1", name: "Карбокон № 20 (Таблетки) (<>) (Италия)", nameAz: "Carbocon № 20 (Həb) (Via Luigi Razza) (İtaliya)" }
const KARSIL = { externalId: "k2", name: "Карсил  22,5 мг № 80 (Таблетки) (Sopharma ) (Болгария)", nameAz: "Karsil 225 mq № 80 (Həb) (Sopharma ) (Bolqarıstan)" }
const KARSIL_FORTE = { externalId: "k3", name: "Карсил форте  90 мг № 30 (Капсулы) (Sopharma ) (Болгария)", nameAz: "Karsil forte 90 mq № 30 (Kapsul) (Sopharma ) (Bolqarıstan)" }
const KARTIL = { externalId: "k4", name: "Картил МС супер форте № 30 (Капсулы) (<>) (Индия)", nameAz: "Kartil super forte № 30 (Kapsul) (<>) (Hindistan)" }
const VASIRIVA_15 = { externalId: "v1", name: "Васирива 15 мг № 30 (Таблетки) (HETERO LABS LTD) (Индия)" }
const VASIRIVA_20 = { externalId: "v2", name: "Васирива 20 мг № 30 (Таблетки) (HETERO LABS LTD) (Индия)" }
const BLEMAREN = { externalId: "m1", name: "Блемарен № 80 (Шипучие таблетки) (LABORATORİOS MEDİCAMENTOS İNTERNACİONALES S.A.) (Испания)" }
const VENODIOL = { externalId: "n1", name: "Венодиол-ультра 50 гр (Гель) (VÖRLD MEDİSİN İLAÇ SAN VE TİC AŞ) (Турция)" }
const CALL_LOOKUPS = [
  { query: "Vasiriva", candidates: [VASIRIVA_20, VASIRIVA_15] },
  { query: "Blemaren", candidates: [BLEMAREN] },
  { query: "Lugana", candidates: [CARBOCON] },
  { query: "Karsil tabletka", candidates: [KARSIL, KARSIL_FORTE, KARTIL] },
  { query: "Enalapril ultra gel", candidates: [VENODIOL] },
]
const turnsOf = (...said: string[]) => said.map((turn) => ({ agent: turn.startsWith("A: "), text: turn.slice(3) }))

describe("a product nobody named is not ordered", () => {
  const talk = turnsOf("C: Blemaren tabletka", "A: Blemaren N80 fışıldayan tablet var, neçə qutu istəyirsiniz?", "C: Lüqana.",
    "A: Lüqana hazırda yoxdur, başqa nə əlavə edək?", "C: Bir dənə, bir dənə. Blemaren bir dənə.", "A: Blemaren, 1 qutu. Daha?",
    "C: kapsul tabletka", "A: Carbocon № 20 qeyd etdim. Başqa nə əlavə edək?Carbocon № 20 qeyd etdim. Başqa nə əlavə edək?",
    "C: Karsil, Karsil, Karsil tabletka.", "A: Karsil 22.5 mq № 80 tablet var, neçə qutu istəyirsiniz?", "C: bir dənə",
    "A: Karsil, 1 qutu. Başqa nə əlavə edək?", "C: Enalapril ultra gel", "A: Venadiol ultra gel nəzərdə tutursunuz, yoxsa başqa bir şey?",
    "C: Bəli, bir dənə. Bəli, bir dənə.", "A: Venadiol ultra gel, 1 qutu. Başqa nə əlavə edək?")
  const order = [line("m1", 1), line("k1", 1), line("k2", 1), line("n1", 1)]

  it("the call itself: Carbocon came from a lookup of a misheard «bir dənə» and was only ever said to be written", () => {
    expect(unaskedLines(order, talk, CALL_LOOKUPS)).toEqual([1])
  })

  it("the order as it was saved: the line worded «Karsil tabletka» becomes Karsil first, and nothing is left to doubt", () => {
    // One line held Carbocon's id under the words «Karsil tabletka». Left as it is, it is a product nobody named; the
    // pilot corrects it by its words before this check (productsNamedOver), and Karsil was named and counted.
    const saved = [{ externalId: "m1", spoken: "Blemaren", quantity: 1 }, { externalId: "k1", spoken: "Karsil tabletka", quantity: 1 },
      { externalId: "n1", spoken: "Venadiol ultra gel", quantity: 1 }]
    expect(unaskedLines(saved, talk, CALL_LOOKUPS)).toEqual([1])
    const fixes = productsNamedOver(saved, talk.filter((turn) => turn.agent).map((turn) => turn.text), CALL_LOOKUPS)
    expect(fixes).toEqual([{ index: 1, from: "k1", to: "k2" }])
    const fixed = saved.map((entry, index) => ({ ...entry, externalId: fixes.find((fix) => fix.index === index)?.to ?? entry.externalId }))
    expect(unaskedLines(fixed, talk, CALL_LOOKUPS)).toEqual([])
  })

  it("named is as loose as the search is: a second word, a misheard brand, two words said as one", () => {
    // The control call on the stand, 2026-12-22: «Probiotik Kids 10 qutu», found and confirmed as «Probiocsin kids, 10 qutu.»
    // — and taken out of the order. The brand alone, at 0.2, called 14 right lines of 667 recorded ones unnamed.
    const said = (query: string, item: { externalId: string; name: string; nameAz?: string }, caller: string, agent: string) =>
      unaskedLines([line(item.externalId, 10)], turnsOf(`C: ${caller}`, `A: ${agent}`), [{ query, candidates: [item] }])
    const probiocsin = { externalId: "p1", name: "Пробиоксин кидс № 15 (Саше) (Gricar Chemical S.r.l.) (Италия)", nameAz: "Probiocsin kids № 15 (Saşe) (Novator Pharma) (Böyük Britaniya)" }
    expect(said("Probiotik Kids", probiocsin, "Enterol 10 paket 10 qutu. Probiotik Kids 10 qutu.", "Probiocsin kids, 10 qutu. Daha?")).toEqual([])
    expect(said("Vasilyeva 20", VASIRIVA_20, "Vasilyeva 20", "Vasiriva 20 mq, 2 qutu. Daha?")).toEqual([])
    const mezim = { externalId: "z1", name: "Мезим форте 3 500 ЕД № 20 (Таблетки) (Berlin-Chemie) (Германия)", nameAz: "Mezim forte 3 500 TV № 20 (PANCREATIN)" }
    expect(said("Mezinforte 3500", mezim, "Mezinforte 3500 beş qutu", "Mezim forte 3 500, 5 qutu. Daha?")).toEqual([])
    // A form word is not a name: «kapsul tabletka» does not name Carbocon tablets, and the maker's name does not either.
    expect(said("Lugana", CARBOCON, "kapsul tabletka", "Carbocon № 20 qeyd etdim. Başqa nə əlavə edək?")).toEqual([0])
    expect(said("Luigi", CARBOCON, "Luigi tabletka", "Carbocon № 20 qeyd etdim. Başqa nə əlavə edək?")).toEqual([0])
  })

  it("keeps a product the caller named, the lookup named, or the assistant asked about", () => {
    // Venodiol: neither her words nor the lookup's name it — the assistant asked, and she said yes.
    expect(unaskedLines([line("n1", 1)], talk, CALL_LOOKUPS)).toEqual([])
    // Named by the caller in another spelling; named by the lookup alone (Live wrote «kapsul tabletka»).
    expect(unaskedLines([line("k1", 1)], [...talk, { agent: false, text: "Karbakon bir dənə" }], CALL_LOOKUPS)).toEqual([])
    expect(unaskedLines([line("k2", 1)], talk.filter((turn) => !turn.text.startsWith("Karsil, Karsil")), CALL_LOOKUPS)).toEqual([])
    // Offered by a lookup of a mode of its own (promotions, the usual order): the caller answers the offer.
    expect(unaskedLines([line("k1", 1)], talk, [{ query: "promotions: Via Luigi", candidates: [CARBOCON] }])).toEqual([])
    // Not said aloud yet: written before its confirmation — the next save judges it.
    expect(unaskedLines([line("k1", 1)], talk.slice(0, 7), CALL_LOOKUPS)).toEqual([])
    // A line with no product, and one no lookup returned.
    expect(unaskedLines([line(null), line("zz")], talk, CALL_LOOKUPS)).toEqual([])
  })
})
