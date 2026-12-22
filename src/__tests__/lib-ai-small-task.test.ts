/**
 * The small text tasks on Claude Haiku 5.5. The model here behaves the way the real one does where
 * it differs from the models before it: it refuses a temperature with a 400, its answer comes after a thinking
 * block, and a limit with no room to think ends the reply before a word of it is written. A call
 * written for the old model fails each of these quietly — as «AI said nothing».
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

type ModelRequest = { model: string; max_tokens: number; output_config?: { effort?: string }; [key: string]: unknown }
const h = vi.hoisted(() => ({ requests: [] as ModelRequest[], answer: "" }))

vi.mock("@/lib/ai/anthropic-client", () => ({
  getAnthropicClient: () => ({
    messages: {
      create: async (request: ModelRequest) => {
        h.requests.push(request)
        if (request.model !== "claude-haiku-5-5") throw new Error(`unexpected model ${request.model}`)
        for (const refused of ["temperature", "top_p", "top_k"]) {
          if (refused in request) throw Object.assign(new Error(`400 ${refused} is not supported`), { status: 400 })
        }
        const thinking = { type: "thinking", thinking: "", signature: "s" }
        const cut = request.max_tokens < 2000
        return {
          model: request.model,
          content: cut ? [thinking] : [thinking, { type: "text", text: h.answer }],
          stop_reason: cut ? "max_tokens" : "end_turn",
          usage: { input_tokens: 1000, output_tokens: 200 },
        }
      },
    },
  }),
}))
vi.mock("@/lib/ai/gateway", async () => {
  const { getAnthropicClient } = await import("@/lib/ai/anthropic-client")
  return {
    anthropicFor: async () => getAnthropicClient(),
    anthropicAvailable: async () => true,
    isAiUnavailable: () => false,
  }
})
vi.mock("@/lib/ai/support-feature", () => ({ isSupportAiEnabled: async () => true, SUPPORT_AI_DISABLED_ERROR: "off" }))
const logged = vi.hoisted(() => ({ rows: [] as Array<{ model: string; costUsd: number }> }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    aiInteractionLog: { create: async ({ data }: { data: { model: string; costUsd: number } }) => { logged.rows.push(data); return {} } },
    organization: { findUnique: async () => ({ settings: {} }) },
    aiUsage: { aggregate: async () => ({ _sum: { costUsd: 0 } }) },
    ticket: { findFirst: async () => ({ id: "t1", ticketNumber: "T-1", subject: "Çek çıxmır", status: "open", priority: "high", category: "technical", description: "Kassa 2", comments: [] }) },
    $queryRaw: async () => [],
  },
}))
vi.mock("@/lib/with-rls", () => ({
  withRls: (handler: (req: Request, ctx: { orgId: string }) => unknown) => (req: Request) => handler(req, { orgId: "org-1" }),
}))

import { POST as categorizeTicket } from "@/app/api/v1/tickets/ai-categorize/route"
import { POST as ticketAi } from "@/app/api/v1/tickets/ai/route"
import { categorizeComplaint } from "@/lib/complaint-ai"
import { classifyTicketSentiment } from "@/lib/ai/sentiment"
import { generateTriageSuggestion } from "@/lib/ai/triage"
import { aiSentimentDetailed } from "@/lib/sentiment"
import { compareAnswers, extractCharacter, extractKnowledge } from "@/lib/inbox/learning/judge"
import { KNOWN_AI_MODELS, calculateAiCost } from "@/lib/ai/budget"
import { SMALL_TASK_MODEL, answerText, smallTask } from "@/lib/ai/small-task"
import { agentModel, modelRequest } from "@/lib/ai/agent-model"

const ticket = { id: "t1", organizationId: "org-1", subject: "Sistemə girə bilmirik", description: "Satış dayanıb" }

beforeEach(() => {
  h.requests.length = 0
  logged.rows.length = 0
})

describe("small text tasks on Haiku 5.5", () => {
  it("the mood of a message is one word read past the thinking", async () => {
    h.answer = "negative"
    expect(await aiSentimentDetailed("org-1", "bele xidmet olmaz")).toEqual({ sentiment: "negative", errorClass: null })
  })

  it("a ticket is sorted and its mood read, and the journal carries the model that answered at its price", async () => {
    h.answer = '{"category":"technical","priority":"urgent","tags":["login"],"reasoning":"down"}'
    expect(await generateTriageSuggestion(ticket)).toMatchObject({ category: "technical", priority: "urgent" })
    h.answer = '{"level":"negative_high","confidence":0.9,"reasoning":"angry","keyPhrases":[]}'
    expect(await classifyTicketSentiment(ticket)).toMatchObject({ level: "negative_high" })
    expect(logged.rows.map((row) => [row.model, row.costUsd])).toEqual([["claude-haiku-5-5", 0.0002], ["claude-haiku-5-5", 0.0002]])
  })

  it("a complaint gets its risk and department", async () => {
    h.answer = '{"riskLevel":"high","department":"Keyfiyyət nəzarət şöbəsi","complaintType":"complaint","confidence":0.9}'
    expect(await categorizeComplaint("org-1", { content: "Yoğurtdan plastik çıxdı" })).toMatchObject({ riskLevel: "high" })
  })

  it("the ticket form is pre-filled and the ticket summed up", async () => {
    const ask = (body: object) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }) as never
    h.answer = '{"category":"technical","priority":"critical","confidence":0.9}'
    expect(await (await categorizeTicket(ask({ subject: "Sistem dayanıb" }), undefined as never)).json())
      .toMatchObject({ data: { category: "technical", priority: "critical" } })
    h.answer = "Kassa 2 çek çıxarmır."
    expect(await (await ticketAi(ask({ action: "summary", ticketId: "t1", lang: "az" }), undefined as never)).json())
      .toMatchObject({ data: { text: "Kassa 2 çek çıxarmır." } })
    expect(h.requests).toHaveLength(2)
  })

  it("the inbox AI compares, learns and describes", async () => {
    h.answer = '{"verdict":"same","reason":null,"topic":"Pedikür"}'
    expect(await compareAnswers({ organizationId: "org-1", question: "Pedikür?", personAnswer: "30", aiAnswer: "30 AZN", aiHandedOff: false }))
      .toMatchObject({ verdict: "same" })
    h.answer = '{"knowledge":[{"type":"price","title":"Pedikür","body":"30 AZN","same_as":null,"message":1}]}'
    expect(await extractKnowledge({ organizationId: "org-1", lines: [{ who: "person", text: "Pedikür 30 AZN" }], known: [] }))
      .toMatchObject({ facts: [{ title: "Pedikür" }] })
    h.answer = '{"tone":"тёплый","address":"на вы","phrases":[],"avoid":null}'
    expect(await extractCharacter({ organizationId: "org-1", answers: ["Salam!"] })).toMatchObject({ tone: "тёплый" })
  })

  it("every call says how hard to think", async () => {
    h.answer = "neutral"
    await aiSentimentDetailed("org-1", "Salam")
    expect(h.requests[0].output_config).toEqual({ effort: "medium" })
  })
})

describe("the model around them", () => {
  it("is priced, dearer once the prompt is over 100,000 tokens, cached part included", () => {
    expect(calculateAiCost("claude-haiku-5-5", 100_000, 1_000_000)).toBeCloseTo(0.51)
    expect(calculateAiCost("claude-haiku-5-5", 100_001, 1_000_000)).toBeCloseTo(2.55, 3)
    expect(calculateAiCost("claude-haiku-5-5", 1, 0, { readTokens: 200_000 })).toBeCloseTo(0.01, 4)
  })

  it("is offered to agents, and called without the temperature it refuses", () => {
    expect(KNOWN_AI_MODELS).toContain(SMALL_TASK_MODEL)
    expect(modelRequest(SMALL_TASK_MODEL, 500, 0.7)).toEqual(smallTask(500))
    expect(modelRequest("claude-sonnet-4-6", 500, 0.7)).toEqual({ model: "claude-sonnet-4-6", max_tokens: 500, temperature: 0.7 })
  })

  it("answers for a stored model that is not offered any more", () => {
    const gone = ["claude-haiku", "4", "5", "20251001"].join("-")
    expect(KNOWN_AI_MODELS).not.toContain(gone)
    expect(agentModel(gone)).toBe(SMALL_TASK_MODEL)
    expect(agentModel(null)).toBe(SMALL_TASK_MODEL)
    expect(agentModel("claude-opus-4-8")).toBe("claude-opus-4-8")
  })

  it("an answer that never came is empty, not the thinking", () => {
    expect(answerText([{ type: "thinking", thinking: "…" }])).toBe("")
    expect(answerText(undefined)).toBe("")
  })
})
