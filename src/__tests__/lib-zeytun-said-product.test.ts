import { describe, expect, it } from "vitest"

import { productsAsSaid, productsAsWorded, strengthCountedLines, unaskedLines, uncountedLines } from "@/lib/voice-agent/pharmacy/zeytun-said-product"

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

// Pharmacy 443, call 5a000669 (TS-1026, 2026-12-22): her complaint, three mistakes of one order. Names are the
// catalog's own and the lookups are the call's, in its order; ids synthetic.
const CARBOCON = { externalId: "k1", name: "Карбокон № 20 (Таблетки) (<>) (Италия)", nameAz: "Carbocon № 20 (Həb) (Via Luigi Razza) (İtaliya)" }
const KARSIL = { externalId: "k2", name: "Карсил  22,5 мг № 80 (Таблетки) (Sopharma ) (Болгария)", nameAz: "Karsil 225 mq № 80 (Həb) (Sopharma ) (Bolqarıstan)" }
const KARSIL_FORTE = { externalId: "k3", name: "Карсил форте  90 мг № 30 (Капсулы) (Sopharma ) (Болгария)", nameAz: "Karsil forte 90 mq № 30 (Kapsul) (Sopharma ) (Bolqarıstan)" }
const KARTIL = { externalId: "k4", name: "Картил МС супер форте № 30 (Капсулы) (<>) (Индия)", nameAz: "Kartil super forte № 30 (Kapsul) (<>) (Hindistan)" }
const VASIRIVA_15 = { externalId: "v1", name: "Васирива 15 мг № 30 (Таблетки) (HETERO LABS LTD) (Индия)" }
const VASIRIVA_20 = { externalId: "v2", name: "Васирива 20 мг № 30 (Таблетки) (HETERO LABS LTD) (Индия)" }
const BLEMAREN = { externalId: "m1", name: "Блемарен № 80 (Шипучие таблетки) (LABORATORİOS MEDİCAMENTOS İNTERNACİONALES S.A.) (Испания)" }
const VENODIOL = { externalId: "n1", name: "Венодиол-ультра 50 гр (Гель) (VÖRLD MEDİSİN İLAÇ SAN VE TİC AŞ) (Турция)" }
const ADEFA = { externalId: "f1", name: "Адефа № 20 (Таблетки) (<>) (Турция)", nameAz: "Adefa № 20 (Həb)" }
const CALL_LOOKUPS = [
  { query: "Vasiriva", candidates: [VASIRIVA_20, VASIRIVA_15] },
  { query: "Blemaren", candidates: [BLEMAREN] },
  { query: "Lugana", candidates: [CARBOCON] },
  { query: "Karsil tabletka", candidates: [KARSIL, KARSIL_FORTE, KARTIL] },
  { query: "Enalapril ultra gel", candidates: [VENODIOL] },
]
const CALL_AGENT = [
  "Hmm... bir saniyə. Vasiriva 15 mq, 15 qutu. Daha?",
  "Anlamadım, nə əlavə edək?",
  "Blemaren N80 fışıldayan tablet var, neçə qutu istəyirsiniz?",
  "Lüqana hazırda yoxdur, başqa nə əlavə edək?",
  "Blemaren, 1 qutu. Daha?",
  "Carbocon № 20 qeyd etdim. Başqa nə əlavə edək?Carbocon № 20 qeyd etdim. Başqa nə əlavə edək?",
  "Karsil 22.5 mq № 80 tablet var, neçə qutu istəyirsiniz?",
  "Karsil, 1 qutu. Başqa nə əlavə edək?",
  "Venadiol ultra gel nəzərdə tutursunuz, yoxsa başqa bir şey?",
  "Venadiol ultra gel, 1 qutu. Başqa nə əlavə edək?",
]
const worded = (externalId: string | null, spoken: string, quantity = 1) => ({ externalId, spoken, quantity })

describe("the line is the product its own words and the assistant name", () => {
  it("the call itself: «Karsil, 1 qutu» was said, and the line saved under the id of the product before it", () => {
    const saved = [worded("v1", "Vasiriva 15", 15), worded("m1", "Blemaren tabletka"), worded("k1", "Karsil tabletka")]
    expect(productsAsWorded(saved, CALL_AGENT, CALL_LOOKUPS)).toEqual([{ index: 2, from: "k1", to: "k2" }])
    // Already at the save made while its count was being asked: the question is about Karsil.
    expect(productsAsWorded(saved, CALL_AGENT.slice(0, 7), CALL_LOOKUPS)).toEqual([{ index: 2, from: "k1", to: "k2" }])
    // Saved as said: nothing to change.
    expect(productsAsWorded([worded("k2", "Karsil tabletka")], CALL_AGENT, CALL_LOOKUPS)).toEqual([])
  })

  it("changes nothing unless the words, the assistant and one candidate agree", () => {
    // The assistant's latest word on either product is the saved one's: «Carbocon qeyd etdim» was the last thing said.
    expect(productsAsWorded([worded("k1", "Karsil tabletka")], CALL_AGENT.slice(0, 6), CALL_LOOKUPS)).toEqual([])
    // The words name the saved product, however it is spelled; or name no product a lookup returned.
    expect(productsAsWorded([worded("k1", "Karbokon tabletka")], CALL_AGENT, CALL_LOOKUPS)).toEqual([])
    expect(productsAsWorded([worded("k1", "kapsul tabletka")], CALL_AGENT, CALL_LOOKUPS)).toEqual([])
    // Two candidates of the named brand and nothing said to tell them apart.
    expect(productsAsWorded([worded("k1", "Karsil")], [CALL_AGENT[5], "Karsil, 1 qutu. Daha?"], CALL_LOOKUPS)).toEqual([])
    // The order has that brand on another line already: which of the two this one is cannot be told.
    expect(productsAsWorded([worded("k1", "Karsil tabletka"), worded("k3", "Karsil forte")], CALL_AGENT, CALL_LOOKUPS)).toEqual([])
    // A substitute the caller agreed to keeps its place: the assistant confirmed it by its own name.
    expect(productsAsWorded([worded("f1", "Karsil tabletka", 2)], ["Karsil hazırda yoxdur, Adefa var, neçə qutu yazım?", "Adefa, 2 qutu. Daha?"],
      [...CALL_LOOKUPS, { query: "substitute: Karsil", candidates: [ADEFA] }])).toEqual([])
    // A line with no product, and one no lookup of the call returned.
    expect(productsAsWorded([worded(null, "Karsil tabletka"), worded("zz", "Karsil tabletka")], CALL_AGENT, CALL_LOOKUPS)).toEqual([])
  })
})

const turnsOf = (...lines: string[]) => lines.map((line) => ({ agent: line.startsWith("A: "), text: line.slice(3) }))

describe("a strength is not a count", () => {
  const vasiriva = [worded("v1", "Vasiriva 15", 15)]
  it("the call itself: «Vasiriva 15, Vasiriva 15.» was written as fifteen boxes of the 15 mg", () => {
    expect(strengthCountedLines(vasiriva, turnsOf("C: Vasiriva 15, Vasiriva 15.", "A: Hmm... bir saniyə. Vasiriva 15 mq, 15 qutu. Daha?",
      "C: bir dənə", "A: Anlamadım, nə əlavə edək?", "C: Vasiriva 15 milliqram tabletka", "A: Vasiriva tablet formasını qeyd etdim."), CALL_LOOKUPS)).toEqual([0])
  })

  it("a count the caller said clears it: with its unit, on its own, or by a yes to the assistant's count", () => {
    for (const said of ["Vasiriva 15, 15 qutu", "Vasiriva on beş milliqram, on beş qutu", "Vasiriva 15, 15", "Васирива 15, 15 упаковок"]) {
      expect(strengthCountedLines(vasiriva, turnsOf(`C: ${said}`), CALL_LOOKUPS), said).toEqual([])
    }
    expect(strengthCountedLines(vasiriva, turnsOf("C: Vasiriva 15", "A: Vasiriva 15 mq-dan neçə qutu?", "C: 15"), CALL_LOOKUPS)).toEqual([])
    expect(strengthCountedLines(vasiriva, turnsOf("C: Vasiriva 15", "A: Vasiriva 15 mq, 15 qutu, düzdür?", "C: Bəli"), CALL_LOOKUPS)).toEqual([])
    // Her strength, each time as a strength.
    for (const said of ["Vasiriva 15", "Vasiriva tabletka 15", "Vasiriva 15-ci", "Vasiriva on beş milliqram"]) {
      expect(strengthCountedLines(vasiriva, turnsOf(`C: ${said}`), CALL_LOOKUPS), said).toEqual([0])
    }
  })

  it("judges only a strength on the product's own label that the caller's words hold", () => {
    // Five boxes of a product whose label has no 5; one box; a number Live gave no words for; a product no lookup returned.
    expect(strengthCountedLines([worded("f1", "Adefa 5", 5)], turnsOf("C: Adefa 5"), [{ query: "Adefa", candidates: [ADEFA] }])).toEqual([])
    expect(strengthCountedLines([worded("v1", "Vasiriva 15", 1)], turnsOf("C: Vasiriva 15"), CALL_LOOKUPS)).toEqual([])
    expect(strengthCountedLines(vasiriva, turnsOf("C: Lüqana", "A: Vasiriva 15 mq, 15 qutu. Daha?"), CALL_LOOKUPS)).toEqual([])
    expect(strengthCountedLines([worded("zz", "Vasiriva 15", 15)], turnsOf("C: Vasiriva 15"), CALL_LOOKUPS)).toEqual([])
    // The pack on the label is not a strength: thirty boxes of «№ 30» are thirty boxes.
    expect(strengthCountedLines([worded("v1", "Vasiriva 15", 30)], turnsOf("C: Vasiriva 30"), CALL_LOOKUPS)).toEqual([])
  })
})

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
