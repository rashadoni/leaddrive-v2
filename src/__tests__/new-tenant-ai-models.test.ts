/**
 * Owner, 2026-12-23: «для всех новых тенантов чтоб был дефолт… даже если клиент будет подключать сам
 * свой ИИ, чтоб его перекидывало на те модели, которые настроены у нас». A company nobody has set
 * anything for starts on the cheap model, and its own key changes who pays, never what is called.
 */
import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  resolveAiKey: vi.fn(), create: vi.fn(), usage: vi.fn(), budget: vi.fn(), clients: [] as Array<{ apiKey?: string }>,
}))
vi.mock("@/lib/ai/gateway/access", () => ({
  resolveAiKey: h.resolveAiKey, assertAiBudget: h.budget, AiUnavailableError: class extends Error {},
  isAiUnavailable: () => false, aiUnavailableText: () => "",
}))
vi.mock("@/lib/ai/gateway/usage", () => ({ recordAiUsage: h.usage }))
vi.mock("@/lib/ai/anthropic-client", () => ({
  getAnthropicClient: (options: { apiKey?: string }) => {
    h.clients.push(options)
    return { messages: { create: h.create } }
  },
}))

import { DEFAULTS as NEW_INBOX_AGENT } from "@/components/settings/inbox-agent-editor"
import { agentModel, modelRequest } from "@/lib/ai/agent-model"
import { anthropicFor } from "@/lib/ai/gateway/anthropic"
import { calculateAiCost } from "@/lib/ai/budget"
import { SMALL_TASK_MODEL } from "@/lib/ai/small-task"
import { SOCIAL_AGENT_DEFAULTS } from "@/lib/ai/social-agent"

describe("the AI of a new company", () => {
  it("every agent it gets or creates starts on the cheap model", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8")
    const agent = schema.slice(schema.indexOf("model AiAgentConfig {"))
    expect(agent.match(/^\s+model\s+String\s+@default\("([^"]+)"\)/m)?.[1]).toBe(SMALL_TASK_MODEL)
    expect(NEW_INBOX_AGENT.model).toBe(SMALL_TASK_MODEL)
    expect(SOCIAL_AGENT_DEFAULTS.model).toBe(SMALL_TASK_MODEL)
    // No agent set up at all: the channels answer with this one.
    expect(agentModel(undefined)).toBe(SMALL_TASK_MODEL)
  })

  it("a thousand customer answers on it cost about a dollar, not seventeen", () => {
    expect(1000 * calculateAiCost(NEW_INBOX_AGENT.model, 5_400, 600)).toBeLessThan(1.5)
  })
})

describe("a company with its own Claude key", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.clients.length = 0
    h.create.mockImplementation(async (params: { model: string }) => ({
      model: params.model, content: [], usage: { input_tokens: 10, output_tokens: 5 },
    }))
  })

  it("is asked with the same model and the same limits as on the platform's key", async () => {
    const sent: unknown[] = []
    for (const key of [{ apiKey: "ours", keySource: "platform" }, { apiKey: "theirs", keySource: "tenant" }]) {
      h.resolveAiKey.mockResolvedValueOnce(key)
      const client = await anthropicFor("org", "inbox-reply")
      await client.messages.create({ ...modelRequest(agentModel(undefined), 600, 0.7), messages: [{ role: "user", content: "Salam" }] })
      sent.push(h.create.mock.calls.at(-1)?.[0])
    }
    expect(h.clients.map((client) => client.apiKey)).toEqual(["ours", "theirs"])
    expect(sent[1]).toEqual(sent[0])
    expect(sent[1]).toMatchObject({ model: SMALL_TASK_MODEL })
    expect(h.usage.mock.calls.map(([entry]) => [entry.keySource, entry.model]))
      .toEqual([["platform", SMALL_TASK_MODEL], ["tenant", SMALL_TASK_MODEL]])
  })
})
