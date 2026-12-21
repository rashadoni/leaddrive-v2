// @vitest-environment jsdom
/**
 * «AI agent» — one page (owner 2026-12-07: «тут слишком усложненно обший со своими полями… и зачем это
 * если есть обучение», mock-up — «Давай»). The real screen on real React: who answers is one choice,
 * the agent's words stand in the channel's lists marked shared or own, and every button sends the
 * write the server already understands — nothing new is stored but the «all channels» mark.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/az.json")
  const translators = new Map<string, unknown>()
  return {
    ...actual,
    useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) {
        translators.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }))
      }
      return translators.get(namespace)
    },
  }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { AiTrainingScreen } from "@/components/inbox-learning/ai-training-screen"
import { TooltipProvider } from "@/components/ui/tooltip"

const channel = {
  id: "c1", channelType: "instagram", name: "@leaddrive.az", mode: "learning", startedAt: "2026-11-20T00:00:00Z",
  readiness: { compared: 14, percent: 62, topicPercent: 50, topicsKnown: 3, topicsTotal: 6 }, waiting: 0, knowledge: 2,
}
const item = (id: string, kind: "knowledge" | "trait", type: string, allChannels = false) => ({
  id, kind, type, title: `Qeyd ${id}`, body: "Mətn", status: "active", alternatives: [], source: "manual",
  seenCount: 1, lastSeenAt: "2026-11-23T10:00:00Z", edited: false, approvedAt: null, from: null, allChannels,
})
const detail = {
  channel,
  readiness: { compared: 14, same: 8, almost: 3, different: 2, handoff: 1, percent: 62, trend: [], topics: [], topicsKnown: 3, topicPercent: 50 },
  progress: { since: null, answersTotal: 4, answersRead: 4, conversationsTotal: 2, conversationsRead: 2, compared: 14, minQuestions: 10, lastRunAt: null, stopped: null, state: "listening" },
  differences: [], conversations: 2,
  items: [item("t1", "trait", "tone"), item("k1", "knowledge", "qa", true), item("k2", "knowledge", "place")],
}
const common = { systemPrompt: "Qısa və mehriban yaz.", knowledgeBase: "Bakıda ofisimiz var.", greeting: "", replyLanguage: null }

type Sent = { method: string; url: string; body: Record<string, unknown> | null }
let sent: Sent[]
let pageAgent: typeof common | null
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sent = []
  pageAgent = null
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
    if (method !== "GET") sent.push({ method, url, body })
    if (method === "PUT" && url.endsWith("/inbox-page-agents/c1") && body && "agent" in body) pageAgent = body.agent
    let data: unknown = {}
    if (url.endsWith("/inbox-learning")) data = { channels: [channel] }
    else if (url.includes("/inbox-learning/c1") && method === "GET") data = detail
    else if (url.endsWith("/inbox-page-agents")) {
      data = {
        pages: [{ channelConfigId: "c1", aiSchedule: "always", replyHeld: false, agent: pageAgent, hours: null }],
        commonAgent: common, defaultTimezone: "Asia/Baku",
      }
    } else if (url.endsWith("/channel-reply") && method === "GET") {
      data = { channels: [{ id: "c1", reply: { telegramDrafts: false, aiRolloutPercent: 30, aiThreshold: null } }] }
    } else if (url.includes("/items") && method === "POST") data = { item: item("k3", "knowledge", "qa", true) }
    return new Response(JSON.stringify({ data }), { status: 200 })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 5)) }) }

async function render() {
  await act(async () => { root.render(createElement(TooltipProvider, null, createElement(AiTrainingScreen))) })
  for (let turn = 0; turn < 30 && !container.querySelector('[data-testid="agent-words-rules"] .whitespace-pre-wrap'); turn += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  }
  await settle()
}

const button = (scope: ParentNode, label: string) => {
  const found = [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label))
  if (!found) throw new Error(`no button «${label}»: ${[...scope.querySelectorAll("button")].map((b) => b.textContent?.trim()).join(" | ")}`)
  return found
}
const click = async (el: HTMLElement) => { await act(async () => { el.click() }); await settle() }
const type = async (el: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value)
    el.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("«AI agent» on one page", () => {
  it("says who answers now, and «Əməkdaşlar» is the channel's one setting", async () => {
    await render()
    const chooser = container.querySelector<HTMLElement>('[data-testid="mode-chooser"]')!
    expect(chooser.querySelector('[aria-checked="true"]')?.getAttribute("data-mode")).toBe("learning")
    expect(chooser.querySelector('[data-testid="mode-now"]')?.textContent).toBe("İndi: AI öyrənir. Müştərilərə əməkdaşlar cavab verir.")

    await click(chooser.querySelector<HTMLElement>('[data-mode="agent"]')!)
    expect(sent).toEqual([{ method: "PATCH", url: "/api/v1/settings/channel-reply", body: { configId: "c1", mode: "agent", draftMode: false } }])
  })

  it("«AI cavab verir» asks first — draft or straight to customers — and changes nothing until then", async () => {
    await render()
    await click(container.querySelector<HTMLElement>('[data-mode="ai"]')!)
    expect(sent).toEqual([])
    expect(document.body.textContent).toContain("@leaddrive.az")
    // Readiness 62% is below the target, so the window starts on «draft».
    await click(button(document.body, "Ötür"))
    expect(sent).toEqual([{ method: "PATCH", url: "/api/v1/settings/channel-reply", body: { configId: "c1", mode: "ai", draftMode: true } }])
  })

  it("the shared rules are a row marked «bütün kanallar», and saving them writes only that text", async () => {
    await render()
    const card = container.querySelector<HTMLElement>('[data-testid="agent-words-rules"]')!
    expect(card.textContent).toContain("Qısa və mehriban yaz.")
    expect(card.textContent).toContain("bütün kanallar")

    await click(button(card, "Dəyiş"))
    await type(card.querySelector("textarea")!, "Qısa yaz. Qiymət soruşanda paketləri sadala.")
    await click(button(card, "Yadda saxla"))
    expect(sent).toEqual([{
      method: "POST", url: "/api/v1/ai-configs",
      body: { configName: "Inbox AI Agent", agentType: "inbox", isActive: true, systemPrompt: "Qısa yaz. Qiymət soruşanda paketləri sadala." },
    }])
  })

  it("«Bu kanal üçün ayrıca yaz» copies the shared words to the channel; «Ümumi mətnə qayıt» removes them", async () => {
    await render()
    let card = container.querySelector<HTMLElement>('[data-testid="agent-words-knowledge"]')!
    await click(button(card, "Bu kanal üçün ayrıca yaz"))
    expect(sent).toEqual([{ method: "PUT", url: "/api/v1/settings/inbox-page-agents/c1", body: { agent: common } }])
    card = container.querySelector<HTMLElement>('[data-testid="agent-words-knowledge"]')!
    expect(card.textContent).toContain("yalnız bu kanal")

    await click(button(card, "Ümumi mətnə qayıt"))
    await click(button(document.body.querySelector('[role="dialog"]') ?? document.body, "Ümumi mətnə qayıt"))
    expect(sent.at(-1)).toEqual({ method: "PUT", url: "/api/v1/settings/inbox-page-agents/c1", body: { agent: null } })
  })

  it("knowledge used on every channel says so, and a new one can be", async () => {
    await render()
    const shared = container.querySelector<HTMLElement>("#learned-k1")!
    expect(shared.textContent).toContain("bütün kanallar")
    expect(container.querySelector<HTMLElement>("#learned-k2")!.textContent).not.toContain("bütün kanallar")

    await click(button(container, "Bilik əlavə et"))
    await type(container.querySelector<HTMLInputElement>("#new-learned-title")!, "Çatdırılma")
    await type(container.querySelector<HTMLTextAreaElement>("#new-learned-body")!, "Bakı daxili pulsuz")
    await click(container.querySelector<HTMLInputElement>("#new-learned-all")!)
    await click(button(container, "Əlavə et"))
    const post = sent.find((s) => s.method === "POST" && s.url.endsWith("/inbox-learning/c1/items"))
    expect(post?.body).toEqual({ type: "qa", title: "Çatdırılma", body: "Bakı daxili pulsuz", allChannels: true })
  })

  it("an old share-of-conversations limit is shown, not hidden, and can be cleared", async () => {
    await render()
    const extras = container.querySelector<HTMLElement>('[data-testid="channel-extras"]')!
    await click(extras.querySelector<HTMLElement>("button[aria-expanded]")!)
    const limits = extras.querySelector<HTMLElement>('[data-testid="channel-limits"]')!
    expect(limits.textContent).toContain("30%")
    await click(button(limits, "Hamısına cavab versin"))
    expect(sent.at(-1)).toEqual({ method: "PATCH", url: "/api/v1/settings/channel-reply", body: { configId: "c1", aiRolloutPercent: null, aiThreshold: null } })
  })
})
