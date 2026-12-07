import { describe, expect, it } from "vitest"

import { geminiTranscriptReader, parseTranscriptOrder, recoveredOrderLines, TRANSCRIPT_LINE_MARK, TRANSCRIPT_MODEL,
  transcriptOrderRequest, transcriptRecoveryNeeded } from "@/lib/voice-agent/pharmacy/zeytun-transcript-recovery"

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
