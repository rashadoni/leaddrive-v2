/**
 * What a piece of a recorded call is sent to the recogniser as, and what is written of its cost.
 *
 * The request is the one that was checked against the real provider on 2026-10-20 (gemini-speech.ts); this
 * proves a call's piece goes out in that shape, with the key the AI gateway chose for the organization, and
 * that the spend is journaled by the seconds that were recognised. It does not prove how well the provider
 * hears a telephone line — only a real call can.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))
const gateway = vi.hoisted(() => ({
  access: null as null | { apiKey: string; keySource: string; journal: ReturnType<typeof vi.fn> },
  refusal: null as null | Error,
  asked: [] as Array<[string, string, string]>,
}))
vi.mock("@/lib/ai/gateway", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ai/gateway")>()
  return {
    ...real,
    aiKeyOrRefusal: async (organizationId: string, provider: string, feature: string) => {
      gateway.asked.push([organizationId, provider, feature])
      return gateway.refusal ?? gateway.access
    },
  }
})

import { AiUnavailableError, UNIT_PRICING } from "@/lib/ai/gateway"
import { GEMINI_TRANSCRIBE_MODEL, pcm16Wav, readWav } from "@/lib/ai/gemini-speech"
import { SpeechNotHeardError, hearWithGemini, transcriptOf } from "@/lib/calls/track-transcription"

const piece = pcm16Wav(Buffer.alloc(16_000 * 2 * 3), 16_000)

describe("a piece of a recorded call, to the recogniser", () => {
  let sent: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }>
  let answer: () => Response

  beforeEach(() => {
    sent = []
    gateway.access = { apiKey: "key-of-the-organization", keySource: "own", journal: vi.fn() }
    gateway.refusal = null
    gateway.asked.length = 0
    answer = () => new Response(JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "text", text: "  Salam,  sifarişim   gəlməyib. " }] }] }), { status: 200 })
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { headers: Record<string, string>; body: string }) => {
      sent.push({ url, headers: init.headers, body: JSON.parse(init.body) })
      return answer()
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it("goes out as the request that was checked live — a 16 kHz WAV, three languages — on the organization's key", async () => {
    const hearing = await hearWithGemini("org-1")
    expect(gateway.asked).toEqual([["org-1", "gemini", "call-transcription"]])
    expect(await hearing.hear(piece)).toBe("Salam, sifarişim gəlməyib.")

    expect(sent).toHaveLength(1)
    expect(sent[0].url).toMatch(/\/interactions$/)
    expect(sent[0].headers["x-goog-api-key"]).toBe("key-of-the-organization")
    const body = sent[0].body as { model: string; store: boolean; input: Array<{ type: string; mime_type: string; data: string }>; generation_config: { transcription_config: { language_codes: string[]; custom_vocabulary: string[] } } }
    expect(body.model).toBe(GEMINI_TRANSCRIBE_MODEL)
    // Nothing of a customer's call is kept at the provider.
    expect(body.store).toBe(false)
    expect(body.input).toHaveLength(1)
    expect(body.input[0]).toMatchObject({ type: "audio", mime_type: "audio/wav" })
    const wav = readWav(Buffer.from(body.input[0].data, "base64"))!
    expect([wav.format, wav.channels, wav.sampleRate, wav.bitsPerSample]).toEqual([1, 1, 16_000, 16])
    expect(wav.seconds).toBeCloseTo(3, 5)
    expect(body.generation_config.transcription_config.language_codes).toEqual(["az-AZ", "ru-RU", "en-US"])
    // A company's call is not nudged towards the CRM's own product names.
    expect(body.generation_config.transcription_config.custom_vocabulary).toEqual(["WhatsApp", "Instagram", "Telegram", "CRM"])
  })

  it("the spend is written once for the call, by the seconds that were recognised", async () => {
    const hearing = await hearWithGemini("org-1")
    await hearing.hear(piece)
    await hearing.hear(piece)
    expect(gateway.access!.journal).not.toHaveBeenCalled()
    hearing.heard(150)
    expect(gateway.access!.journal).toHaveBeenCalledTimes(1)
    const entry = gateway.access!.journal.mock.calls[0][0] as { model: string; costUsd: number }
    expect(entry.model).toBe(GEMINI_TRANSCRIBE_MODEL)
    expect(entry.costUsd).toBeCloseTo(2.5 * UNIT_PRICING.geminiTranscribeMinute, 10)
    // A call in which nothing was recognised cost nothing, and nothing is written of it.
    const silent = await hearWithGemini("org-1")
    silent.heard(0)
    expect(gateway.access!.journal).toHaveBeenCalledTimes(1)
  })

  it("a provider that did not read the piece says so with its status, and an organization with no AI is refused before anything is sent", async () => {
    answer = () => new Response("{}", { status: 429 })
    const hearing = await hearWithGemini("org-1")
    await expect(hearing.hear(piece)).rejects.toMatchObject({ name: "SpeechNotHeardError", reason: "http", status: 429 })
    expect(new SpeechNotHeardError("network").message).toBe("speech_network")

    gateway.refusal = new AiUnavailableError("budget_exceeded")
    sent.length = 0
    await expect(hearWithGemini("org-2")).rejects.toBeInstanceOf(AiUnavailableError)
    expect(sent).toEqual([])
  })
})

describe("the transcript as the CRM reads it", () => {
  it("is a line a turn, the speaker first — the form the conversation analysis already reads", () => {
    expect(transcriptOf([
      { speaker: "customer", from: 0, to: 1000, text: "Salam,\n sifarişim   gəlməyib." },
      { speaker: "operator", from: 1500, to: 3000, text: "Bir dəqiqə." },
    ])).toBe("Müştəri: Salam, sifarişim gəlməyib.\nOperator: Bir dəqiqə.")
  })
})
