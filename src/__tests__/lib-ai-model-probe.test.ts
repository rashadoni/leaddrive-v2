import { afterEach, describe, expect, it, vi } from "vitest"

const create = vi.hoisted(() => vi.fn())
vi.mock("@/lib/ai/gateway", () => ({ platformAnthropic: () => ({ messages: { create } }) }))

import { PROBES, ROUTES, runModelProbe, WRITERS } from "@/lib/ai/model-probe"

afterEach(() => { vi.unstubAllGlobals(); delete process.env.TYPESAFE_API_KEY; create.mockReset() })

describe("the Da Vinci model probe (made-up data only)", () => {
  it("asks twenty questions in three languages, each with a route Jev may choose", () => {
    expect(PROBES).toHaveLength(20)
    expect(new Set(PROBES.map((probe) => probe.locale))).toEqual(new Set(["az", "ru", "en"]))
    for (const probe of PROBES) expect(Object.keys(ROUTES)).toContain(probe.route)
  })

  it("scores Jev's routes and each writer's answers by the chat's own checks", async () => {
    process.env.TYPESAFE_API_KEY = "test-only"
    let asked = 0
    vi.stubGlobal("fetch", vi.fn(async () => {
      const probe = PROBES[asked++ % PROBES.length]
      return new Response(JSON.stringify({ answers: { route: { choice: asked === 1 ? "other" : probe.route, confidence: 0.95 } } }), { status: 200 })
    }))
    // Sonnet repeats the figure; Haiku invents one. Both answer in Azerbaijani.
    create.mockImplementation(async ({ model }: { model: string }) => ({
      content: [{ type: "thinking", thinking: "" }, { type: "text", text: model === "claude-haiku-5-5" ? "Cəmi 99 999 ₼ var." : "Açıq 7 sövdələşmə, cəmi 48 250 ₼." }],
      usage: { input_tokens: 300, output_tokens: 40 },
    }))
    const result = await runModelProbe()
    expect(result.summary.jev).toMatchObject({ right: 19, sure: 20, rightWhenSure: 19 })
    const [sonnet, haiku] = result.summary.writers
    expect(sonnet.model).toBe(WRITERS[0])
    expect(sonnet.answered).toBe(20)
    expect(haiku.withUncheckedNumbers).toBe(20)
    expect(result.rows[0].answers.find((answer) => answer.model === "claude-sonnet-4-6")?.unchecked).toEqual([])
    expect(sonnet.costUsd).toBeGreaterThan(0)
  })
})
