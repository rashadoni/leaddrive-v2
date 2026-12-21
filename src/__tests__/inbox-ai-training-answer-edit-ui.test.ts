// @vitest-environment jsdom
/**
 * «Обучение ИИ» → «AI indi necə cavab verərdi» → «Cavabı düzəlt» (owner 2026-12-04: «функция
 * изменения ответа через проверку знаний, и чтоб максимально придерживался изменению»).
 *
 * Through the real screen: the person asks, the AI answers, the person corrects the answer and saves
 * it. What is checked is what reaches the server — the question that was ASKED, not what the field
 * holds after — what the screen then shows, and that the knowledge list is read again so the answer
 * appears in it.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"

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
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { AiTrainingScreen } from "@/components/inbox-learning/ai-training-screen"
import { TooltipProvider } from "@/components/ui/tooltip"

const t = az.aiTraining
const channel = {
  id: "c1", channelType: "instagram", name: "@leaddrive.az", mode: "learning", startedAt: "2026-11-20T00:00:00Z",
  readiness: { compared: 14, percent: 62, topicPercent: 50, topicsKnown: 3, topicsTotal: 6 }, waiting: 0, knowledge: 1,
}
const detail = {
  channel,
  readiness: { compared: 14, same: 8, almost: 3, different: 2, handoff: 1, percent: 62, trend: [], topics: [], topicsKnown: 3, topicPercent: 50 },
  progress: { since: null, answersTotal: 4, answersRead: 4, conversationsTotal: 2, conversationsRead: 2, compared: 14, minQuestions: 10, lastRunAt: null, stopped: null, state: "listening" },
  differences: [], conversations: 2, items: [],
}
const QUESTION = "görüş modulu haqda məlumat"
const AI_REPLY = "Salam! Görüş modulundan bəhs etdiyiniz üçün təşəkkür edirik. Paketlər: Start 180 AZN…"
const CORRECTED = "*LeadDrive Görüşlər – paketlər*\n\nStart – 180 AZN/ay\n1 000 bot mesajı (≈ 350 yazılış)"

let container: HTMLDivElement
let root: Root
let requests: Array<{ url: string; method: string; body: unknown }>

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  requests = []
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const body = init?.body ? JSON.parse(String(init.body)) : null
    requests.push({ url, method: init?.method ?? "GET", body })
    const json = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status })
    if (url.endsWith("/inbox-learning")) return json({ channels: [channel] })
    if (url.endsWith("/c1/try")) return json({ reply: AI_REPLY, handedOff: true, skipped: null })
    if (url.endsWith("/c1/answers")) {
      return json({ item: {
        id: "a1", kind: "knowledge", type: "answer", title: body.question, body: body.answer, status: "active", alternatives: [],
        source: "manual", seenCount: 0, lastSeenAt: "2026-12-04T10:00:00Z", edited: true, approvedAt: "2026-12-04T10:00:00Z", from: null,
      } }, 201)
    }
    return json(detail)
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

async function settle() {
  for (let turn = 0; turn < 6; turn += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
}

function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value)
  element.dispatchEvent(new Event("input", { bubbles: true }))
}

const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)

async function askTheAi() {
  await act(async () => { root.render(createElement(TooltipProvider, null, createElement(AiTrainingScreen))) })
  for (let turn = 0; turn < 20 && !container.querySelector("#try-c1-c"); turn += 1) await settle()
  const field = container.querySelector<HTMLInputElement>("#try-c1-c")!
  expect(field).not.toBeNull()
  await act(async () => type(field, QUESTION))
  await act(async () => button(t.tryButton)!.click())
  await settle()
  return field
}

describe("«Cavabı düzəlt» under «AI indi necə cavab verərdi»", () => {
  it("saves the corrected answer for the question that was asked, and shows it as the approved one", async () => {
    const field = await askTheAi()
    expect(container.querySelector('[data-testid="try-reply"]')?.textContent).toBe(AI_REPLY)
    expect(container.textContent).toContain(t.tryHandedOff)

    await act(async () => button(t.tryEdit)!.click())
    const editor = container.querySelector<HTMLTextAreaElement>("#try-answer-c1-c")!
    // The AI's own words to start from.
    expect(editor.value).toBe(AI_REPLY)
    // The question field changing after the answer does not move the correction to another question.
    await act(async () => type(field, "başqa sual"))
    await act(async () => type(editor, CORRECTED))
    const readsBefore = requests.filter((r) => r.url.endsWith("/inbox-learning/c1") && r.method === "GET").length
    await act(async () => button(t.tryEditSave)!.click())
    await settle()

    const saves = requests.filter((r) => r.url.endsWith("/c1/answers"))
    expect(saves).toEqual([{ url: "/api/v1/settings/inbox-learning/c1/answers", method: "POST", body: { question: QUESTION, answer: CORRECTED } }])
    // The bubble is the saved text now, line breaks and all, marked as the company's own.
    expect(container.querySelector('[data-testid="try-reply"]')?.textContent).toBe(CORRECTED)
    expect(container.textContent).toContain(t.tryApproved)
    expect(container.textContent).not.toContain(t.tryHandedOff)
    expect(container.querySelector("#try-answer-c1-c")).toBeNull()
    expect(toast.success).toHaveBeenCalledWith(t.tryAnswerSaved)
    // The knowledge list is read again, so the answer shows among «Biliklər».
    expect(requests.filter((r) => r.url.endsWith("/inbox-learning/c1") && r.method === "GET").length).toBeGreaterThan(readsBefore)

    // «Yenidən yoxla» asks the same question again.
    await act(async () => button(t.tryAgain)!.click())
    await settle()
    expect(requests.filter((r) => r.url.endsWith("/c1/try")).map((r) => r.body)).toEqual([{ question: QUESTION }, { question: QUESTION }])
  })

  it("sends nothing on «Ləğv et», and keeps the AI's answer", async () => {
    await askTheAi()
    await act(async () => button(t.tryEdit)!.click())
    await act(async () => type(container.querySelector<HTMLTextAreaElement>("#try-answer-c1-c")!, CORRECTED))
    await act(async () => button(t.cancel)!.click())
    expect(requests.filter((r) => r.url.endsWith("/c1/answers"))).toEqual([])
    expect(container.querySelector('[data-testid="try-reply"]')?.textContent).toBe(AI_REPLY)
  })

  it("says so when the server does not save it, and keeps the correction open", async () => {
    await askTheAi()
    vi.mocked(fetch).mockImplementationOnce(async () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }))
    await act(async () => button(t.tryEdit)!.click())
    await act(async () => type(container.querySelector<HTMLTextAreaElement>("#try-answer-c1-c")!, CORRECTED))
    await act(async () => button(t.tryEditSave)!.click())
    await settle()
    expect(toast.error).toHaveBeenCalledWith(t.saveFailed)
    expect(container.querySelector<HTMLTextAreaElement>("#try-answer-c1-c")?.value).toBe(CORRECTED)
    expect(container.textContent).not.toContain(t.tryApproved)
  })
})
