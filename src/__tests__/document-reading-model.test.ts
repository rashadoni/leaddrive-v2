/**
 * Owner, 2026-12-24: photos of documents are read by OpenAI («там, где распознавание фото, давай будем использовать
 * OpenAI»), everything else stays where it was («там, где Sonnet, пусть Sonnet останется»). What goes to whom is held on
 * the requests themselves.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ create: vi.fn(), key: vi.fn(), journal: vi.fn() }))
vi.mock("@/lib/ai/gateway/anthropic", () => ({ anthropicFor: async () => ({ messages: { create: h.create } }) }))
vi.mock("@/lib/ai/gateway/access", () => ({ aiKeyFor: h.key }))

import { aiCallCostUsd } from "@/lib/ai/gateway/pricing"
import { PHOTO_READ_MODEL } from "@/lib/ai/photo-read"
import { readRequisites } from "@/lib/clm/requisites-read-server"
import { readBillFile } from "@/lib/finance/bill-read-server"
import { readReceipt } from "@/lib/loyalty/campaign/read"

const SONNET = "claude-sonnet-4-6"
const PHOTO = Buffer.from("a photo")
const OUR = { name: "Nümunə MMC", voen: null }
const THEIRS = { kind: "theirs", ourName: "Nümunə MMC", ourVoen: null } as const
// A valid account and the same one with a digit lost in small print.
const ACCOUNT = "AZ41NUMB38060068853860881126"
const MISREAD = "AZ41NUMB38060068053860881126"

const claudeSays = (name: string, input: unknown) => h.create.mockResolvedValue({ stop_reason: "tool_use", content: [{ type: "tool_use", name, input }] })
const fetchMock = vi.fn()
const openaiSays = (name: string, input: unknown, over: Record<string, unknown> = {}) => fetchMock.mockResolvedValue(new Response(JSON.stringify({
  status: "completed", model: PHOTO_READ_MODEL, usage: { input_tokens: 2000, output_tokens: 300 },
  output: [{ type: "reasoning" }, { type: "function_call", name, arguments: JSON.stringify(input) }], ...over,
})))
const sent = () => JSON.parse(fetchMock.mock.calls[0][1].body)

beforeEach(() => {
  vi.clearAllMocks()
  h.key.mockResolvedValue({ apiKey: "sk-test", keySource: "platform", journal: h.journal })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe("a photo goes to OpenAI, on the organization's own door", () => {
  it.each([
    ["a receipt", "receipt", "loyalty-receipts", { readable: true, handwritten: false, total: "4.90", items: [{ text: "ÇAY", quantity: 1, product: 0 }] },
      () => readReceipt("org", { bytes: PHOTO, type: "image/jpeg" }, [], "2026-12-24"), { total: "4.90" }],
    ["a supplier's bill", "bill", "finance-bills", { totalAmount: "2360.00" },
      () => readBillFile("org", { source: "image", bytes: PHOTO, mime: "image/jpeg" }, OUR, "2026-12-24"), { values: { totalAmount: "2360.00" } }],
    ["requisites", "requisites", "contracts", { voen: "1200000084", bankAccount: ACCOUNT },
      () => readRequisites("org", { source: "image", bytes: PHOTO, mime: "image/jpeg" }, THEIRS), { values: { voen: "1200000084", bankAccount: ACCOUNT } }],
  ] as const)("%s", async (_, tool, feature, input, read, expected) => {
    openaiSays(tool, input)
    expect(await read()).toMatchObject(expected)
    expect(h.key).toHaveBeenCalledWith("org", "openai", feature)
    expect(sent()).toMatchObject({ model: PHOTO_READ_MODEL, store: false, tool_choice: { type: "function", name: tool } })
    expect(sent().input[0].content[0].image_url).toBe(`data:image/jpeg;base64,${PHOTO.toString("base64")}`)
    expect(h.create).not.toHaveBeenCalled()
    expect(h.journal).toHaveBeenCalledWith({ model: PHOTO_READ_MODEL, inputTokens: 2000, outputTokens: 300 })
  })

  it("an account whose check digits do not agree is read again by Claude, and taken only when they do", async () => {
    const photo = () => readRequisites("org", { source: "image", bytes: PHOTO, mime: "image/jpeg" }, THEIRS)
    openaiSays("requisites", { name: "Alfa MMC", bankAccount: MISREAD })
    claudeSays("requisites", { name: "Beta MMC", bankAccount: ACCOUNT })
    expect((await photo()).values).toEqual({ name: "Alfa MMC", bankAccount: ACCOUNT })
    openaiSays("requisites", { bankAccount: MISREAD })
    claudeSays("requisites", { bankAccount: "AZ41NUMB38060068853860881127" })
    expect((await photo()).values).toEqual({ bankAccount: MISREAD })
    openaiSays("requisites", { bankAccount: MISREAD })
    h.create.mockRejectedValue(new Error("down"))
    expect((await photo()).values).toEqual({ bankAccount: MISREAD })
  })

  it("a cut-off or refused answer is no receipt: a person looks at it", async () => {
    const read = () => readReceipt("org", { bytes: PHOTO, type: "image/jpeg" }, [], "2026-12-24")
    openaiSays("receipt", { readable: true, items: [] }, { status: "incomplete" })
    await expect(read()).rejects.toThrow("no complete answer")
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: "secret words of the request" } }), { status: 400 }))
    await expect(read()).rejects.toThrow("photo not read (OpenAI HTTP 400)")
  })

  it("is priced as OpenAI prices it: a thousand receipts cost about four dollars", () => {
    expect(1000 * aiCallCostUsd(PHOTO_READ_MODEL, 2000, 300)).toBeCloseTo(3.5)
  })
})

describe("a PDF and a text stay with Sonnet", () => {
  it.each([
    ["a supplier's bill", "bill", { totalAmount: "2360.00" }, () => readBillFile("org", { source: "pdf", bytes: Buffer.from("x") }, OUR, "2026-12-24")],
    ["requisites in a letter", "requisites", { voen: "1200000084" }, () => readRequisites("org", { source: "text", text: "VÖEN: 1200000084" }, THEIRS)],
    ["requisites in a PDF", "requisites", { voen: "1200000084" }, () => readRequisites("org", { source: "pdf", bytes: Buffer.from("x") }, THEIRS)],
  ] as const)("%s", async (_, tool, input, read) => {
    claudeSays(tool, input)
    expect((await read()).values).toEqual(input)
    expect(h.create.mock.calls[0][0]).toMatchObject({ model: SONNET, tool_choice: { type: "tool", name: tool } })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
