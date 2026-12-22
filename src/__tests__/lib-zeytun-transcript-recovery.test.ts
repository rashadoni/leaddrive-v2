import { describe, expect, it } from "vitest"

import { readFileSync } from "node:fs"
import { join } from "node:path"

import { geminiTranscriptReader, markPharmacyAnswers, orderedBeyondPharmacyAnswer, parseTranscriptOrder, PHARMACY_ANSWER_MARK, recoveredOrderLines,
  TRANSCRIPT_LINE_MARK, TRANSCRIPT_MODEL, transcriptOrderRequest, transcriptRecoveryNeeded,
  AFTER_CALL_READ_AGAIN_MS, geminiJsonText, readAfterCallAgainWhenSilent,
} from "@/lib/voice-agent/pharmacy/zeytun-transcript-recovery"
import { createOrderReader } from "@/lib/voice-agent/pharmacy/zeytun-order-reader"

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

  // Call 38331a33 (TS-1027, 2026-12-22): «Vona 20 milliqram tabletka, Vonabı», two boxes, on the order as Vonab.
  it("does not add a held product again under its misheard name in the same number", () => {
    const held = [{ spokenText: "Vonab 20 mq № 28", productName: "Вонаб 20 мг № 28 (Таблетки)", externalId: MEZIM, quantity: 2, unit: "qutu" }]
    expect(recoveredOrderLines(held, [{ name: "Vona 20 milliqram tabletka", quantity: 2, unit: "dənə" }], () => null)).toBeNull()
    // Another number, or a name that sounds different, is a line for the manager as before.
    expect(recoveredOrderLines(held, [{ name: "Vona", quantity: 5, unit: "qutu" }], () => null)).toHaveLength(2)
    expect(recoveredOrderLines(held, [{ name: "Venodiol", quantity: 2, unit: "qutu" }], () => null)).toHaveLength(2)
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

  describe("the reading after the call, when the model gives no answer (2026-12-19)", () => {
    // The model as it was on the demo line that afternoon: the request hangs until the reader's timeout.
    const hanging: typeof fetch = (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError")))
    })
    const answering = (lines: unknown[]): typeof fetch => async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ lines }) }] } }] }), { status: 200 })

    it("tells a model that did not answer from an answer that lists nothing", async () => {
      const read = (fetcher: typeof fetch) => createOrderReader(
        (request) => geminiJsonText(async () => ({ apiKey: "k" }), fetcher, 30)(request, "org-demo"), () => [])
      expect(await read(hanging)("Müştəri: 10 paçka Enterol")).toBeNull()
      expect(await read(answering([]))("Müştəri: salam")).toEqual([])
    })

    it("asks again two and ten minutes later while there is no answer, and keeps the answer it gets", async () => {
      const outcomes = [{ status: "no_answer" }, { status: "saved", added: 2 }]
      const waited: number[] = [], seen: [string, number][] = []
      const result = await readAfterCallAgainWhenSilent(async () => outcomes.shift()!, {
        wait: async (ms) => { waited.push(ms) }, onOutcome: (outcome, attempt) => seen.push([outcome.status, attempt]),
      })
      expect(result).toEqual({ status: "saved", added: 2 })
      expect(waited).toEqual([AFTER_CALL_READ_AGAIN_MS[0]])
      expect(seen).toEqual([["no_answer", 1], ["saved", 2]])
      expect(AFTER_CALL_READ_AGAIN_MS).toEqual([120_000, 600_000])
    })

    it("stops after the last delay, and never asks again what the reading itself decided", async () => {
      let calls = 0
      const waited: number[] = []
      const silent = await readAfterCallAgainWhenSilent(async () => { calls++; return { status: "no_answer" } },
        { wait: async (ms) => { waited.push(ms) } })
      expect([silent.status, calls, waited]).toEqual(["no_answer", 3, [120_000, 600_000]])
      for (const status of ["nothing_read", "nothing_new", "not_needed", "saved", "already_reviewed", "skipped"]) {
        let runs = 0
        await readAfterCallAgainWhenSilent(async () => { runs++; return { status } }, { wait: async () => { throw new Error("waited") } })
        expect([status, runs]).toEqual([status, 1])
      }
    })
  })
})
