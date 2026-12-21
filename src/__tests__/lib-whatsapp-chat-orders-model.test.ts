import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { CHAT_ORDER_REQUEST_MS, geminiChatModel, type ChatModelRequest } from "@/lib/pharmacy-orders/whatsapp-orders/model"

/**
 * The order agent's model call (owner's trial, 2026-11-29: a round did not come back in 25 s and the
 * pharmacy heard nothing). What Google is sent and what happens when it does not answer; the fetch is
 * the only thing replaced.
 */
const request: ChatModelRequest = { system: "rules", contents: [{ role: "user", parts: [{ text: "nospa 10 qutu" }] }], tools: [] }
const parts = [{ text: "1. No-şpa — 10 qutu" }]
const answered = (usage = { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5 }) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts } }], usageMetadata: usage }), { status: 200 })
const refused = (status: number) => new Response(JSON.stringify({ error: { message: "no" } }), { status })
const late = () => Promise.reject(new DOMException("The operation timed out", "TimeoutError"))
const sent = (fetcher: ReturnType<typeof vi.fn>, call: number) => JSON.parse(String((fetcher.mock.calls[call][1] as RequestInit).body)) as {
  generationConfig: { thinkingConfig?: { thinkingLevel: string } } }

describe("the WhatsApp order agent's model call", () => {
  beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined) })
  afterEach(() => { vi.restoreAllMocks() })

  it("waits long enough for a round that writes out a long order", () => {
    expect(CHAT_ORDER_REQUEST_MS).toBeGreaterThanOrEqual(45_000)
  })

  it("asks with a short thought, the key in a header, and journals what Google counted", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(answered())
    const journal = vi.fn()
    expect(await geminiChatModel({ apiKey: "the-key", journal }, fetcher as unknown as typeof fetch, 1_000, 0)(request)).toEqual(parts)
    expect(sent(fetcher, 0).generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" })
    expect(String(fetcher.mock.calls[0][0])).not.toContain("the-key")
    expect((fetcher.mock.calls[0][1] as RequestInit).headers).toMatchObject({ "x-goog-api-key": "the-key" })
    // The thought is billed as output.
    expect(journal).toHaveBeenCalledExactlyOnceWith({ model: "gemini-3.8-flash", inputTokens: 100, outputTokens: 25 })
  })

  it.each([
    ["did not answer in time", late],
    ["was busy", () => Promise.resolve(refused(429))],
    ["failed", () => Promise.resolve(refused(503))],
    ["answered with nothing", () => Promise.resolve(new Response(JSON.stringify({ candidates: [{ finishReason: "MALFORMED_FUNCTION_CALL" }] }), { status: 200 }))],
  ])("asks once more when Google %s", async (_what, first) => {
    const fetcher = vi.fn().mockImplementationOnce(first).mockResolvedValueOnce(answered())
    expect(await geminiChatModel({ apiKey: "k" }, fetcher as unknown as typeof fetch, 1_000, 0)(request)).toEqual(parts)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it("gives no answer after the second miss, and asks no third time", async () => {
    const fetcher = vi.fn().mockImplementation(late)
    const journal = vi.fn()
    expect(await geminiChatModel({ apiKey: "k", journal }, fetcher as unknown as typeof fetch, 1_000, 0)(request)).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(journal).not.toHaveBeenCalled()
  })

  it("asks without the thinking level when Google calls the request malformed, and keeps asking so", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(refused(400)).mockResolvedValueOnce(answered()).mockResolvedValueOnce(answered())
    const model = geminiChatModel({ apiKey: "k" }, fetcher as unknown as typeof fetch, 1_000, 0)
    expect(await model(request)).toEqual(parts)
    expect(await model(request)).toEqual(parts)
    expect([0, 1, 2].map((call) => sent(fetcher, call).generationConfig.thinkingConfig)).toEqual([{ thinkingLevel: "low" }, undefined, undefined])
  })

  it("does not go on asking a request Google refuses either way", async () => {
    const fetcher = vi.fn().mockImplementation(() => Promise.resolve(refused(400)))
    expect(await geminiChatModel({ apiKey: "k" }, fetcher as unknown as typeof fetch, 1_000, 0)(request)).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it("does not repeat a request Google will not take: a key it rejects", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(refused(403))
    expect(await geminiChatModel({ apiKey: "k" }, fetcher as unknown as typeof fetch, 1_000, 0)(request)).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
