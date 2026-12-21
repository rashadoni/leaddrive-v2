import { describe, expect, it } from "vitest"
import { earlierFigures, markUncheckedNumbers, readingsOf, uncheckedNumbers } from "@/lib/ai/number-check"

// What a tool returned this turn, as the chat route hands it to the model.
const EVIDENCE = [JSON.stringify({ success: true, data: { count: 2, amounts: [{ currency: "AZN", amount: 1500 }], groups: [{ key: "NEW", count: 12 }, { key: "WON", count: 3, amounts: [{ currency: "AZN", amount: 1249.6 }] }], due: "2026-12-15T09:00:00.000Z" } })]

describe("numbers in Da Vinci's answer that the CRM did not give", () => {
  it("reads a number every way its language may write it", () => {
    expect(readingsOf("1 250,50")).toEqual([1250.5])
    expect(readingsOf("1,250.50")).toEqual([1250.5])
    expect(readingsOf("1.250").sort((a, b) => a - b)).toEqual([1.25, 1250])
    expect(readingsOf("12")).toEqual([12])
  })

  it("lets through every figure a tool gave, however it is written or rounded", () => {
    const reply = "Açıq 2 sövdələşmə, cəmi 1 500 ₼. NEW mərhələsində 12, qazanılan 3 — təxminən 1 250 ₼. Son tarix 15.12.2026, saat 13:00."
    expect(uncheckedNumbers(reply, EVIDENCE, "Neçə sövdələşmə var?")).toEqual([])
  })

  it("names a sum the model added up itself and a number from nowhere", () => {
    const reply = "Hamısı birlikdə 2 749,6 ₼ edir; keçən ay 37 sövdələşmə idi."
    expect(uncheckedNumbers(reply, EVIDENCE, "Neçə sövdələşmə var?")).toEqual(["2 749,6", "37"])
  })

  it("does not read a record's name as a figure", () => {
    const reply = "Ən böyüyü [02.2027 — Restoran mebeli — 24 yer](/deals/cmx1): 1 500 AZN."
    expect(uncheckedNumbers(reply, EVIDENCE, "Ən böyük sövdələşmə?")).toEqual([])
  })

  it("trusts a figure an earlier answer of the conversation stood behind, never one it marked", () => {
    // The follow-up turn read nothing; the turn before read 6 840 and 4 300, and marked 37 as unchecked.
    const before = "Açıq sövdələşmələr: 6 840 AZN və 4 300 AZN; keçən ay 37 idi.\n\n" + markUncheckedNumbers("x", ["37"], "az").split("\n").at(-1)
    const earlier = earlierFigures([before])
    expect(uncheckedNumbers("Ən böyüyü 6 840 AZN, sonra 4 300 AZN; keçən ay 37.", [], "Ən böyük ikisi?", earlier)).toEqual(["37"])
    // A sum the model adds up now is still its own arithmetic.
    expect(uncheckedNumbers("İkisi birlikdə 11 140 AZN.", [], "Cəmi?", earlier)).toEqual(["11 140"])
    // Small numbers stay quiet when this turn read nothing, as before.
    expect(uncheckedNumbers("İki sövdələşmə, 2 nəfər.", [], "?", earlier)).toEqual([])
  })

  it("reads a short date as a date", () => {
    expect(uncheckedNumbers("Срок — 15.12, приоритет высокий.", EVIDENCE, "Создай задачу")).toEqual([])
  })

  it("does not read a table's row numbers as figures", () => {
    const reply = "| # | Sövdələşmə | Dəyər |\n|---|---|---|\n| 1 | Nümunə | 1 500 AZN |\n| 2 | Delta | 12 AZN |"
    expect(uncheckedNumbers(reply, EVIDENCE, "Sövdələşmələri göstər")).toEqual([])
  })

  it("does not read a phone number as figures", () => {
    expect(uncheckedNumbers("Direktora zəng edin: +994 50 123 45 67 və ya 050 123 45 67.", EVIDENCE, "Kimə zəng edim?")).toEqual([])
  })

  it("does not count the question's own numbers, link targets or list markers", () => {
    const reply = "1. [Aynur](/deals/c9x82kd1) — 2026-cı il üçün\n2. Son 30 gün"
    expect(uncheckedNumbers(reply, EVIDENCE, "Son 30 gündə nə oldu?")).toEqual([])
  })

  it("leaves the small numbers of ordinary prose alone when nothing was read, not a figure", () => {
    expect(uncheckedNumbers("Sizə 3 yolla kömək edə bilərəm.", [], "Salam")).toEqual([])
    expect(uncheckedNumbers("Bu ay 48 000 ₼ satış oldu.", [], "Satış necədir?")).toEqual(["48 000"])
  })

  it("says so in the reader's language, under the answer", () => {
    expect(markUncheckedNumbers("Cavab.", ["37"], "az")).toBe("Cavab.\n\n⚠️ Yoxlanılmayıb: 37 — bu rəqəmlər oxuduğum CRM məlumatında yoxdur, özünüz yoxlayın.")
    expect(markUncheckedNumbers("Ответ.", [], "ru")).toBe("Ответ.")
  })
})
