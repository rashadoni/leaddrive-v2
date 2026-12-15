import { afterEach, describe, expect, it, vi } from "vitest"
import { davinciRoundModel, DAVINCI_MODEL, refusesRequestShape } from "@/lib/ai/davinci-model"
import { jevRoute, toolsForRoute } from "@/lib/ai/jev-router"

afterEach(() => vi.unstubAllGlobals())

const TOOLS = ["list_deals", "list_activities", "count_records", "record_history", "find_record", "get_pipeline_by_stage", "get_crm_period_report", "explain_crm_section"].map((name) => ({ name }))
const names = (tools: Array<{ name: string }>) => tools.map((tool) => tool.name)

describe("Da Vinci on Haiku 5.5", () => {
  it("asks Haiku without temperature and with thinking off, the fallback as before", () => {
    expect(davinciRoundModel(DAVINCI_MODEL)).toEqual({ model: "claude-haiku-5-5", thinking: { type: "disabled" } })
    expect(davinciRoundModel("claude-sonnet-4-6")).toEqual({ model: "claude-sonnet-4-6", temperature: 0.2 })
    expect(refusesRequestShape({ status: 400 })).toBe(true)
    expect(refusesRequestShape({ status: 529 })).toBe(false)
  })
})

describe("Jev as the router", () => {
  it("narrows only when sure, and keeps the lists, the counter and the finder", () => {
    expect(names(toolsForRoute(TOOLS, { route: "record_history", confidence: 0.95 }))).toEqual(["list_deals", "list_activities", "count_records", "record_history", "find_record", "explain_crm_section"])
    expect(toolsForRoute(TOOLS, { route: "record_history", confidence: 0.6 })).toBe(TOOLS)
    expect(toolsForRoute(TOOLS, { route: "period_report", confidence: 0.99 })).toBe(TOOLS)
    expect(toolsForRoute(TOOLS, null)).toBe(TOOLS)
  })

  it("sends the question masked, and gives up quietly", async () => {
    let sent = ""
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
      sent = init.body
      return new Response(JSON.stringify({ answers: { route: { choice: "count_records", confidence: 0.97 } } }), { status: 200 })
    }))
    expect(await jevRoute("Aynur aynur@example.az +994 50 123 45 67 neçə sövdələşmə?", "key")).toEqual({ route: "count_records", confidence: 0.97 })
    expect(sent).not.toContain("aynur@example.az")
    expect(sent).not.toContain("123 45 67")
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 529 })))
    expect(await jevRoute("Neçə?", "key")).toBeNull()
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ answers: { route: { choice: "drop_tables", confidence: 1 } } }), { status: 200 })))
    expect(await jevRoute("Neçə?", "key")).toBeNull()
    expect(await jevRoute("Neçə?", undefined)).toBeNull()
  })
})
