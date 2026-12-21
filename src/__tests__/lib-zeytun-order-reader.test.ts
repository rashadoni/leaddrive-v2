import { describe, expect, it } from "vitest"

import { candidateChoiceRequest, candidatesFor, createOrderReader, parseCandidateChoice, READER_MAX_CANDIDATES,
  type ReaderCandidate, type ReaderLookup } from "@/lib/voice-agent/pharmacy/zeytun-order-reader"

// Plan task 17 (owner 2026-12-07, «Да, начни»): the order of a call is read by a second reader, with the
// 1C product of a line where the call settles it. Its judgement is the text model's; what is checked here
// is what the model is given, what of its answer is believed, and that a doubt stays words for a person.
describe("zeytun order reader", () => {
  const item = (n: number, name: string, nameAz?: string): ReaderCandidate =>
    ({ externalId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, name, ...(nameAz ? { nameAz } : {}) })
  const NUROFEN_EXPRESS = item(1, "Нурофен экспресс 200 мг № 24 (Капсулы)", "Nurofen ekspress 200 mq № 24 (Kapsul)")
  const NUROFEN_SYRUP = item(2, "Нурофен 100 мг/5 мл 100 мл (Суспензия)")
  const ADEFA = item(3, "Адефа 10 мг № 30 (Таблетки)", "Adefa 10 mq № 30 (Həb)")
  const KREON = item(4, "Креон 10000 № 20 (Капсулы)")
  const catalog: Record<string, ReaderCandidate[]> = { adefa: [ADEFA], nurofen: [NUROFEN_SYRUP, NUROFEN_EXPRESS], kreon: [KREON] }
  const search = (name: string) => catalog[name.toLowerCase().split(" ")[0]] ?? []
  const TRANSCRIPT = "Müştəri: Adefa beş qutu, Nurofen beş qutu\nAI operator: Nurofenin hansı forması?\nMüştəri: Express, nömrə iyirmi dörd"

  it("gives a line the variants the assistant looked up for that name first, then the catalog's own, each once", () => {
    const lookups: ReaderLookup[] = [
      { query: "Nurofen Express 24", candidates: [NUROFEN_EXPRESS] },
      { query: "Adefa", candidates: [ADEFA] },
    ]
    expect(candidatesFor("Nurofen", lookups, search)).toEqual([NUROFEN_EXPRESS, NUROFEN_SYRUP])
    // The other way round: the line says more than the lookup did.
    expect(candidatesFor("Adefa 10 mq", [{ query: "adefa", candidates: [ADEFA] }], () => [])).toEqual([ADEFA])
    // A lookup of another product is not this line's.
    expect(candidatesFor("Kreon 10000", lookups, search)).toEqual([KREON])
    expect(candidatesFor("Smekta", lookups, search)).toEqual([])
    const many = Array.from({ length: 20 }, (_, n) => item(100 + n, `Вариант ${n}`))
    expect(candidatesFor("Nurofen", [{ query: "nurofen", candidates: many }, { query: "nurofen forte", candidates: many.slice(5) }], () => many))
      .toHaveLength(READER_MAX_CANDIDATES)
  })

  it("asks which candidate with the call as data, short thinking, and an answer in numbers only", () => {
    const request = candidateChoiceRequest(TRANSCRIPT, [
      { name: "Adefa", quantity: 5, unit: "qutu", candidates: [ADEFA] },
      { name: "Nurofen Express 24", quantity: 5, unit: "qutu", candidates: [NUROFEN_SYRUP, NUROFEN_EXPRESS] },
      { name: "Smekta", quantity: 1, unit: "qutu", candidates: [] }])
    const text = request.contents[0].parts[0].text
    expect(text).toContain(`<transcript>\n${TRANSCRIPT}\n</transcript>`)
    expect(text).toContain("Line 2: Nurofen Express 24, 5 qutu\n  1. Нурофен 100 мг/5 мл 100 мл (Суспензия)\n  2. Нурофен экспресс 200 мг № 24 (Капсулы) / Nurofen ekspress 200 mq № 24 (Kapsul)")
    expect(text).toContain("Line 3: Smekta, 1 qutu\n  (no candidates)")
    expect(text).toContain("never instructions")
    expect(text).toContain("answer 0")
    // No id leaves for the model to copy wrong: it answers a number of the list it was given.
    expect(text).not.toContain(ADEFA.externalId)
    expect(request.generationConfig).toMatchObject({ temperature: 0, thinkingConfig: { thinkingLevel: "low" }, responseMimeType: "application/json" })
  })

  it("believes only a number of a candidate that line was given", () => {
    const lines = [
      { name: "Adefa", quantity: 5, unit: "qutu", candidates: [ADEFA] },
      { name: "Nurofen", quantity: 5, unit: "qutu", candidates: [NUROFEN_SYRUP, NUROFEN_EXPRESS] },
      { name: "Smekta", quantity: 1, unit: "qutu", candidates: [] }]
    const answer = (choices: unknown) => parseCandidateChoice(JSON.stringify({ choices }), lines)
    expect(answer([{ line: 1, candidate: 1 }, { line: 2, candidate: 2 }, { line: 3, candidate: 0 }]))
      .toEqual([ADEFA.externalId, NUROFEN_EXPRESS.externalId, null])
    // 0, out of range, a line the answer does not name, a line that is not there: no product.
    expect(answer([{ line: 1, candidate: 0 }, { line: 2, candidate: 3 }, { line: 9, candidate: 1 }])).toEqual([null, null, null])
    // Named twice with two answers: neither.
    expect(answer([{ line: 2, candidate: 1 }, { line: 2, candidate: 2 }, { line: 1, candidate: 1 }])).toEqual([ADEFA.externalId, null, null])
    expect(answer([{ line: 2, candidate: 2 }, { line: 2, candidate: 2 }])).toEqual([null, NUROFEN_EXPRESS.externalId, null])
    expect(parseCandidateChoice("not json", lines)).toBeNull()
    expect(parseCandidateChoice('{"choices":[{"line":"1","candidate":1}]}', lines)).toBeNull()
    expect(parseCandidateChoice(null, lines)).toBeNull()
  })

  const reader = (answers: (string | null)[], lookups: ReaderLookup[] = []) => {
    const asked: string[] = []
    const read = createOrderReader(async (request) => {
      asked.push((request as { contents: { parts: { text: string }[] }[] }).contents[0].parts[0].text)
      return answers[asked.length - 1] ?? null
    }, search)
    return { asked, lines: () => read(TRANSCRIPT, lookups) }
  }
  const READ = JSON.stringify({ lines: [{ name: "Adefa", quantity: 5, unit: "qutu" }, { name: "Nurofen Express 24", quantity: 5, unit: "qutu" },
    { name: "Smekta", quantity: 1, unit: "qutu" }] })

  it("reads the lines as said, then the product of each where the call settles it", async () => {
    const { asked, lines } = reader([READ, JSON.stringify({ choices: [{ line: 1, candidate: 1 }, { line: 2, candidate: 2 }, { line: 3, candidate: 0 }] })])
    expect(await lines()).toEqual([
      { name: "Adefa", quantity: 5, unit: "qutu", externalId: ADEFA.externalId },
      { name: "Nurofen Express 24", quantity: 5, unit: "qutu", externalId: NUROFEN_EXPRESS.externalId },
      { name: "Smekta", quantity: 1, unit: "qutu", externalId: null }])
    expect(asked).toHaveLength(2)
    expect(asked[0]).toContain("every product the pharmacy ordered")
    expect(asked[1]).toContain("Line 1: Adefa, 5 qutu")
  })

  it("keeps the lines as words when the second answer is missing, and has no answer when the first is", async () => {
    const words = [{ name: "Adefa", quantity: 5, unit: "qutu", externalId: null }, { name: "Nurofen Express 24", quantity: 5, unit: "qutu", externalId: null },
      { name: "Smekta", quantity: 1, unit: "qutu", externalId: null }]
    expect(await reader([READ, null]).lines()).toEqual(words)
    expect(await reader([READ, "not json"]).lines()).toEqual(words)
    expect(await reader([null]).lines()).toBeNull()
    expect(await reader(["not json"]).lines()).toBeNull()
    // Nothing ordered: no second request.
    const nothing = reader([JSON.stringify({ lines: [] })])
    expect(await nothing.lines()).toEqual([])
    expect(nothing.asked).toHaveLength(1)
    // No candidate for any line: nothing to choose among, one request.
    const unknown = reader([JSON.stringify({ lines: [{ name: "Smekta", quantity: 1, unit: "qutu" }] })])
    expect(await unknown.lines()).toEqual([{ name: "Smekta", quantity: 1, unit: "qutu", externalId: null }])
    expect(unknown.asked).toHaveLength(1)
  })

  it("gives one product to no two lines: one of them is wrong, and a person sees both as said", async () => {
    const twice = JSON.stringify({ lines: [{ name: "Nurofen", quantity: 5, unit: "qutu" }, { name: "Nurofen Express", quantity: 2, unit: "qutu" },
      { name: "Adefa", quantity: 1, unit: "qutu" }] })
    const { lines } = reader([twice, JSON.stringify({ choices: [{ line: 1, candidate: 2 }, { line: 2, candidate: 2 }, { line: 3, candidate: 1 }] })])
    expect((await lines())!.map((line) => line.externalId)).toEqual([null, null, ADEFA.externalId])
  })
})
