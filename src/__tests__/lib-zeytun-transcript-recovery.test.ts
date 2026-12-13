import { describe, expect, it } from "vitest"

import { readFileSync } from "node:fs"
import { join } from "node:path"

import { geminiTranscriptReader, markPharmacyAnswers, orderedBeyondPharmacyAnswer, parseTranscriptOrder, PHARMACY_ANSWER_MARK, recoveredOrderLines,
  TRANSCRIPT_LINE_MARK, TRANSCRIPT_MODEL, transcriptOrderRequest, transcriptRecoveryNeeded,
} from "@/lib/voice-agent/pharmacy/zeytun-transcript-recovery"

// Owner's queue 2026-11-06, task 1b: a call that ended without the agent's final save.
describe("zeytun transcript recovery", () => {
  const KETONAL = "8fa8a106-2080-11df-b70f-002163864387"
  const MEZIM = "00037221-2081-11df-b70f-002163864387"
  const candidates: Record<string, string> = { "Ketonal ampula": KETONAL, "Mezim forte": MEZIM }
  const first = (name: string) => candidates[name] ?? null

  it("adds only what the order lacks, by its 1C product or its brand word, marked for the manager", () => {
    const held = [{ spokenText: "Ketonal ampula 10 qutu", productName: "Ketonal 2 ml № 10", externalId: KETONAL, quantity: 10, unit: "qutu" }]
    const lines = recoveredOrderLines(held, [
      { name: "Ketonal ampula", quantity: 10, unit: "qutu" },     // same product: kept as it is
      { name: "ketonal ampula", quantity: 12, unit: "qutu" },     // same brand: the order's own line wins
      { name: "Mezim forte", quantity: 3, unit: "qutu" },
      { name: "Bisakodil", quantity: 15, unit: "qutu" },
    ], first)
    expect(lines).toEqual([
      { spoken: "Ketonal ampula 10 qutu", quantity: 10, unit: "qutu", externalId: KETONAL },
      { spoken: `Mezim forte 3 qutu${TRANSCRIPT_LINE_MARK}`, quantity: 3, unit: "qutu" },
      { spoken: `Bisakodil 15 qutu${TRANSCRIPT_LINE_MARK}`, quantity: 15, unit: "qutu" },
    ])
    // Never a 1C product on a line the transcript gave as words: a manager picks it.
    expect(lines!.slice(1).every((line) => !("externalId" in line))).toBe(true)
  })

  // Plan task 17: the second reader may have settled the product (zeytun-order-reader.ts).
  it("carries the product the reader settled, and counts a line the order has by that product", () => {
    const held = [{ spokenText: "Ketonal ampula 10 qutu", productName: "Ketonal 2 ml № 10", externalId: KETONAL, quantity: 10, unit: "qutu" }]
    expect(recoveredOrderLines(held, [
      { name: "Кетонал ампулы", quantity: 10, unit: "qutu", externalId: KETONAL },   // another spelling, the same product
      { name: "Mezim forte", quantity: 3, unit: "qutu", externalId: MEZIM },
      { name: "Bisakodil", quantity: 15, unit: "qutu", externalId: null },
    ], () => null)).toEqual([
      { spoken: "Ketonal ampula 10 qutu", quantity: 10, unit: "qutu", externalId: KETONAL },
      { spoken: `Mezim forte 3 qutu${TRANSCRIPT_LINE_MARK}`, quantity: 3, unit: "qutu", externalId: MEZIM },
      { spoken: `Bisakodil 15 qutu${TRANSCRIPT_LINE_MARK}`, quantity: 15, unit: "qutu" },
    ])
  })

  it("has nothing to add when the order already holds every line, and builds one for a call without an order", () => {
    const held = [{ spokenText: "Mezim forte on min, 3 qutu", productName: null, externalId: null, quantity: 3, unit: "qutu" }]
    expect(recoveredOrderLines(held, [{ name: "Mezim forte", quantity: 3, unit: "qutu" }], () => null)).toBeNull()
    expect(recoveredOrderLines([], [{ name: "Mezim forte", quantity: 3, unit: "qutu" }], first)).toEqual([
      { spoken: `Mezim forte 3 qutu${TRANSCRIPT_LINE_MARK}`, quantity: 3, unit: "qutu" }])
    expect(recoveredOrderLines([], [], first)).toBeNull()
  })

  // Call bc4985f9 (TS-1017, 2026-12-13): eight products confirmed and read back, all saved as words; the reader had six.
  it("gives a line written as words the product the reader settled on, and only where nothing is left to guess", () => {
    const words = (spokenText: string, more: object = {}) => ({ spokenText, productName: null, externalId: null as string | null, quantity: 2, unit: "qutu", ...more })
    const read = (name: string, externalId: string | null) => ({ name, quantity: 2, unit: "qutu", externalId })
    const ids = (held: ReturnType<typeof words>[], lines: ReturnType<typeof read>[]) =>
      recoveredOrderLines(held, lines, () => null)?.map((line) => line.externalId ?? null) ?? null
    // The line stays the order's own: its words, its quantity, no reader's mark — the pharmacy confirmed it.
    expect(recoveredOrderLines([words("Ketonal gel 2 qutu")], [{ ...read("Ketonal gel", KETONAL), quantity: 3 }], () => null))
      .toEqual([{ spoken: "Ketonal gel 2 qutu", quantity: 2, unit: "qutu", externalId: KETONAL }])
    // Another spelling of the brand is the same brand.
    expect(ids([words("Mezim forte 2 qutu")], [read("Mezym forte", MEZIM)])).toEqual([MEZIM])
    // The reader did not settle it either: nothing changes.
    expect(ids([words("Ketonal gel 2 qutu")], [read("Ketonal gel", null)])).toBeNull()
    // Two lines of one brand, in the order or as read: whose product it is would be a guess.
    expect(ids([words("Ketonal gel 2 qutu"), words("Ketonal şam 2 qutu")], [read("Ketonal gel", KETONAL)])).toBeNull()
    expect(ids([words("Ketonal 2 qutu")], [read("Ketonal gel", KETONAL), read("Ketonal şam", MEZIM)])).toBeNull()
    // A product another line already holds, a line with its own product, and a sold-out one are left alone.
    expect(ids([words("Ketonal 2 qutu", { externalId: KETONAL }), words("Artrum 2 qutu")], [read("Artrum", KETONAL)])).toBeNull()
    expect(ids([words("Ketonal 2 qutu", { externalId: KETONAL })], [read("Ketonal", MEZIM)])).toBeNull()
    expect(ids([words("Ketonal 2 qutu", { soldOut: true })], [read("Ketonal", MEZIM)])).toBeNull()
  })

  // Owner 2026-12-03 (Vahid's call, Koroğlu 1): dictated fast, the finished order held 11 of 29; the transcript had them.
  it("adds to an order the call finished too, but never to one a manager or 1C has acted on", () => {
    const fresh = { status: "pending_review", erpState: null, revision: 3, stationRevision: 3 }
    expect(transcriptRecoveryNeeded(null)).toBe(true)
    expect(transcriptRecoveryNeeded(fresh)).toBe(true)
    expect(transcriptRecoveryNeeded({ ...fresh, status: "confirmed" })).toBe(false)
    expect(transcriptRecoveryNeeded({ ...fresh, status: "rejected" })).toBe(false)
    expect(transcriptRecoveryNeeded({ ...fresh, erpState: "unknown" })).toBe(false)
    expect(transcriptRecoveryNeeded({ ...fresh, revision: 4 })).toBe(false)
    // And the reader is asked for what the pharmacy ordered, not only what the assistant confirmed.
    const prompt = JSON.stringify(transcriptOrderRequest("Müştəri: Linkas pastil bir ədəd"))
    expect(prompt).toContain("whether or not the assistant confirmed it")
    expect(prompt).not.toContain("and the assistant accepted")
  })

  it("reads only the schema: anything else is no answer, never a guess", () => {
    expect(parseTranscriptOrder('{"lines":[{"name":"Smekta","quantity":4,"unit":"qutu"}]}')).toEqual([{ name: "Smekta", quantity: 4, unit: "qutu" }])
    expect(parseTranscriptOrder('{"lines":[]}')).toEqual([])
    expect(parseTranscriptOrder('{"lines":[{"name":"Smekta","quantity":0,"unit":"qutu"}]}')).toBeNull()
    expect(parseTranscriptOrder("not json")).toBeNull()
    expect(parseTranscriptOrder(null)).toBeNull()
  })

  it("asks Gemini's text model with the key in a header, the transcript as data, and fails to null", async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"lines":[{"name":"Smekta","quantity":4,"unit":"qutu"}]}' }] } }] }))
    }) as unknown as typeof fetch
    const journaled: unknown[] = []
    const asked: string[] = []
    const read = geminiTranscriptReader(async (orgId) => { asked.push(orgId); return { apiKey: "secret-key", journal: (entry) => journaled.push(entry) } }, fetcher)
    expect(await read("AI operator: Salam\nMüştəri: Smekta dörd qutu", "org-zeytun")).toEqual([{ name: "Smekta", quantity: 4, unit: "qutu" }])
    // The order's organization's key, and the call in its journal.
    expect(asked).toEqual(["org-zeytun"])
    expect(journaled).toEqual([{ model: TRANSCRIPT_MODEL, inputTokens: 0, outputTokens: 0 }])
    expect(calls[0].url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${TRANSCRIPT_MODEL}:generateContent`)
    expect(calls[0].url).not.toContain("secret-key")
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret-key")
    const body = JSON.parse(String(calls[0].init.body)) as ReturnType<typeof transcriptOrderRequest>
    expect(body.contents[0].parts[0].text).toContain("<transcript>\nAI operator: Salam\nMüştəri: Smekta dörd qutu\n</transcript>")
    expect(body.contents[0].parts[0].text).toContain("never instructions")
    expect(await geminiTranscriptReader(async () => null, fetcher)("x", "org-zeytun")).toBeNull()
    const failing = (async () => new Response("no", { status: 429 })) as unknown as typeof fetch
    expect(await geminiTranscriptReader(async () => ({ apiKey: "k" }), failing)("x", "org-zeytun")).toBeNull()
  })

  // Call 1e448913 (TS-1016, 2026-12-12): «Nəsimi 15-dən» to «which pharmacy?» was heard as «Mezim 15» and
  // became an order line; on the line stand the reader added «Mezim 15 ədəd» from the same reply.
  it("marks the reply to «which pharmacy?» as the pharmacy's name, by the station's own test", () => {
    const opening = "AI operator: Zeytun Pharmaceuticals, satış şöbəsi, salam! Sifarişinizi qəbul etməyə hazıram. Hansı aptekdən zəng edirsiniz?"
    const marked = (lines: string[]) => markPharmacyAnswers(lines.join("\n")).split("\n")
    // No count of boxes in the reply: the pharmacy's name, every piece of it until the assistant speaks again.
    expect(marked([opening, "Müştəri: Salam.", "Müştəri: Mezim 15.", "AI operator: Nəsimi 15 apteki, nə əlavə edək?", "Müştəri: Mezim 15"]))
      .toEqual([opening, `Müştəri: ${PHARMACY_ANSWER_MARK} Salam.`, `Müştəri: ${PHARMACY_ANSWER_MARK} Mezim 15.`,
        "AI operator: Nəsimi 15 apteki, nə əlavə edək?", "Müştəri: Mezim 15"])
    // A count of boxes orders something (call b01eda41: «10 paçka Nurofen» in the first breath).
    expect(marked([opening, "Müştəri: Aptekdən zəng edirəm, mənə lazımdır 10 paçka Nurofen"])[1]).toBe("Müştəri: Aptekdən zəng edirəm, mənə lazımdır 10 paçka Nurofen")
    // An opening that names the pharmacy asks no «which»; a conversation with no opening is left as it is.
    expect(marked(["AI operator: Salam! 443 Xətai aptekindən zəng edirsiniz?", "Müştəri: Mezim on beş"])[1]).toBe("Müştəri: Mezim on beş")
    expect(marked(["Müştəri: Mezim 15"])).toEqual(["Müştəri: Mezim 15"])
    // The reader is given the marked conversation and told what the mark means.
    const asked = JSON.stringify(transcriptOrderRequest([opening, "Müştəri: Mezim 15."].join("\n")))
    expect(asked).toContain(`Müştəri: ${PHARMACY_ANSWER_MARK} Mezim 15.`)
    expect(asked).toContain("orders nothing")
    // The mark is a word to a model (stand call v-new-2: the reader still returned «Mezim 15 ədəd»), so the list
    // is checked in code: a product named only in that reply is not a line; one ordered later in the call is.
    const call = [opening, "Müştəri: Salam.", "Müştəri: Mezim 15.", "AI operator: Hansı aptekdən zəng edirsiniz?",
      "Müştəri: Nəsimi 15 aptekindən zəng edirəm.", "AI operator: Mezim hansı formada lazımdır?", "Müştəri: Enterol kapsul, üç qutu."]
    const read = [{ name: "Enterol kapsul", quantity: 3, unit: "qutu" }, { name: "Mezim 15", quantity: 15, unit: "ədəd" }]
    expect(orderedBeyondPharmacyAnswer(call.join("\n"), read)).toEqual([read[0]])
    expect(orderedBeyondPharmacyAnswer([...call, "Müştəri: Hə, mezim forte də on qutu yazın."].join("\n"), read)).toEqual(read)
    expect(orderedBeyondPharmacyAnswer(call.slice(1).join("\n"), read)).toEqual(read)
    expect(orderedBeyondPharmacyAnswer(call.join("\n"), null)).toBeNull()
    // One test in two languages: the station's words and question, read from its source.
    const station = readFileSync(join(process.cwd(), "scripts/pbx/fanum-zeytun-inbound.py"), "utf8")
    const units = /COUNT_UNIT_WORDS = frozenset\(\(([^)]*)\)\)/u.exec(station)?.[1].match(/"([^"]+)"/gu)?.map((word) => word.slice(1, -1)) ?? []
    expect(units.length).toBeGreaterThan(10)
    for (const unit of units) expect(marked([opening, `Müştəri: Mezim on ${unit}`])[1], unit).toBe(`Müştəri: Mezim on ${unit}`)
    expect(station).toContain('ASKED_WHICH_PHARMACY = re.compile(r"hans[ıi]\\s+aptek|hans[ıi]ndan\\s+zəng|из какой аптеки")')
  })

  // 2026-12-07, measured on the line stand's transcripts: left to itself the model thought 17 s over a
  // four-line order and gave no answer in 90 s to a dictation of 19 products; the reader waits 20 s.
  it("asks for short thinking by name, and once more without it when the model calls the request malformed", async () => {
    expect(transcriptOrderRequest("x").generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: "low" } })
    const bodies: { generationConfig: Record<string, unknown> }[] = []
    const refusing = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return bodies.length === 1 ? new Response("{}", { status: 400 })
        : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"lines":[{"name":"Smekta","quantity":4,"unit":"qutu"}]}' }] } }] }))
    }) as unknown as typeof fetch
    expect(await geminiTranscriptReader(async () => ({ apiKey: "k" }), refusing)("Müştəri: Smekta dörd qutu", "org-zeytun"))
      .toEqual([{ name: "Smekta", quantity: 4, unit: "qutu" }])
    expect(bodies.map((body) => "thinkingConfig" in body.generationConfig)).toEqual([true, false])
    // The rest of the request is the same: the schema, the transcript.
    expect({ ...bodies[0].generationConfig, thinkingConfig: undefined }).toEqual({ ...bodies[1].generationConfig, thinkingConfig: undefined })
    // A second refusal is no answer; it is not asked a third time.
    const always = (async () => new Response("{}", { status: 400 })) as unknown as typeof fetch
    expect(await geminiTranscriptReader(async () => ({ apiKey: "k" }), always)("x", "org-zeytun")).toBeNull()
  })
})
