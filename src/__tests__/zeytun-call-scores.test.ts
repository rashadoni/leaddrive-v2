import { describe, expect, it } from "vitest"

import { scoreCall } from "../../scripts/zeytun-line/call-scores.mjs"

// Owner, 2026-12-13: a bad call is found by the report, not by the owner listening to it. The turns are the shapes
// of calls that were studied by hand (TS-1009, TS-1010, TS-1012, TS-1013, TS-1016), product names replaced.
describe("the score of a line call", () => {
  const OPENING = "AI operator: Salam! Sifarişinizi deyin …"
  const BYE = "AI operator: Sifarişiniz qəbul edildi. Sağ olun, xoş günlər!"
  const line = (spoken: string, found = true) => ({ spoken, found })
  const call = (turns: string[], order: object | null) => scoreCall({ transcript: [OPENING, ...turns].join("\n"), order })
  const order = (over: object = {}) => ({ number: 1, finished: true, rejectReason: null, edits: null, lines: [line("Adefa 5 qutu")], ...over })

  it("leaves a clean call alone", () => {
    expect(call(["Müştəri: Adefa beş qutu", "AI operator: Adefa, 5 qutu. Daha?", "Müştəri: Bu qədər", BYE, "Müştəri: Sağ olun"], order()))
      .toMatchObject({ points: 0, verdict: "good" })
    // The caller's own cancellation and a call hung up after a word are no one's mistake.
    expect(call(["Müştəri: Ləğv edin"], order({ finished: false, rejectReason: "caller_cancelled" })).verdict).toBe("good")
    expect(call(["Müştəri: Alo"], null).verdict).toBe("good")
  })

  it("finds an order nobody ended, and a conversation that left none", () => {
    expect(call(["Müştəri: Adefa 5"], order({ finished: false }))).toMatchObject({ marks: { unfinished: 1 }, verdict: "check" })
    expect(call(["Müştəri: Salam, mənə Adefa beş qutu, Noşpa iki qutu lazımdır"], null)).toMatchObject({ marks: { no_order: 1 }, verdict: "check" })
  })

  it("counts what the reader added apart from what the assistant wrote without a product", () => {
    const lines = [line("Adefa 5 qutu"), line("Noşpa 2 qutu (transkriptdən)", false), line("Kreon (transkriptdən)"), line("Femi şam", false)]
    expect(call([], order({ lines })).marks).toMatchObject({ missed: 2, not_found: 1 })
  })

  it("hears the caller correct the assistant, and a call that went on after the goodbye", () => {
    const heard = call(["AI operator: Adefa 1 flakon qeyd etdim.", "Müştəri: Mən Adefanı demədim axı.", BYE, "Müştəri: Noşpanı niyə yazmadın?",
      "AI operator: Noşpa neçə qutu?", "Müştəri: iki", BYE], order())
    expect(heard).toMatchObject({ marks: { corrected: 2, reopened: 1 }, verdict: "check" })
  })

  it("adds up products not found and names asked for again", () => {
    const heard = call(["AI operator: «Femi» tapılmadı. Adını hecalayın?", "Müştəri: Femi", "AI operator: Femi tapılmadı. Adını hecalaya bilərsinizmi?"], order())
    expect(heard).toMatchObject({ marks: { not_heard: 2, repeats: 2 }, points: 2, verdict: "check" })
  })

  it("counts a manager's corrections of lines, not the choice of the pharmacy", () => {
    expect(call([], order({ edits: ["pick_product", "set_pharmacy", "remove_line"] })).marks.fixed).toBe(2)
  })
})
