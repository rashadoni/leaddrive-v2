// @vitest-environment jsdom

/**
 * «AI nəyi xatırlayır» in the inbox customer panel (components/inbox/customer-panel/ai-memory-card), on
 * real React in jsdom with the real Azerbaijani and Russian texts. Only `fetch` and the toast are stood
 * in — `fetch` by a server that keeps what the AI remembers of each conversation and refuses what the
 * real route refuses.
 *
 * What the employee reads: the very text of the summary, how many messages the AI reads, which CRM
 * facts it is given; that nothing is drawn for a company whose AI does not remember; that «Yaddaşı
 * sil» asks first, then erases for every conversation of the customer's feed and says so; that a
 * refusal stays on the screen; that who may not write in the inbox is offered no button.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"

const toasts = vi.hoisted(() => ({ success: [] as string[], error: [] as string[] }))
vi.mock("sonner", () => ({ toast: { success: (text: string) => { toasts.success.push(text) }, error: (text: string) => { toasts.error.push(text) } } }))

import { AiMemoryCard, readAiMemoryView } from "@/components/inbox/customer-panel/ai-memory-card"

type View = {
  enabled: boolean
  summary: { text: string; writtenAt: string | null } | null
  reads: { messages: number; all: boolean }
  card: { lead: boolean; deal: boolean; quote: boolean; meeting: boolean; task: boolean; channels: string[] }
  forgottenAt: string | null
  forgottenByName: string | null
  mayForget: boolean
}
const LONG: View = {
  enabled: true,
  summary: { text: "Müştəri iki otaqlı mənzil axtarır, yaza qədər köçmək istəyir.", writtenAt: "2027-01-05T08:00:00.000Z" },
  reads: { messages: 30, all: false },
  card: { lead: true, deal: true, quote: false, meeting: true, task: false, channels: ["whatsapp"] },
  forgottenAt: null,
  forgottenByName: null,
  mayForget: true,
}

let container: HTMLDivElement
let root: Root
let server: Record<string, View>
let refuse: Set<string>
let calls: Array<{ method: string; url: string }>
const HEADERS = { "x-organization-id": "org-1" }

const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } })

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  server = { "conv-ig": structuredClone(LONG) }
  refuse = new Set()
  calls = []
  toasts.success = []
  toasts.error = []
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    calls.push({ method, url })
    const id = /^\/api\/v1\/inbox\/conversations\/([^/]+)\/ai-memory$/.exec(url)?.[1]
    const view = id ? server[decodeURIComponent(id)] : undefined
    if (!view) return json(404, { error: "Not found" })
    if (method === "DELETE") {
      if (!view.mayForget) return json(403, { error: "Forbidden" })
      if (refuse.has(decodeURIComponent(id!))) return json(500, { error: "Internal server error" })
      view.summary = null
      view.reads = { messages: 0, all: true }
      view.forgottenAt = "2027-01-09T10:00:00.000Z"
      view.forgottenByName = "Aynur"
    }
    return json(200, { success: true, data: view })
  }))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function open(props: { conversationId: string | null; threadConversationIds?: string[] }, locale: "az" | "ru" = "az") {
  const messages = (locale === "az" ? az : ru) as typeof az
  await act(async () => {
    const provider = { locale, timeZone: "UTC", messages } as unknown as ComponentProps<typeof NextIntlClientProvider>
    root.render(createElement(NextIntlClientProvider, provider, createElement(AiMemoryCard, { ...props, headers: HEADERS })))
  })
  await settle()
}
const find = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const text = (testId: string) => find(testId)?.textContent?.replace(/\s+/g, " ").trim() ?? null
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label)
const click = async (label: string) => {
  const target = button(label)
  expect(target, `button «${label}»`).toBeTruthy()
  await act(async () => { target!.click() })
  await settle()
}
const deletes = () => calls.filter((call) => call.method === "DELETE").map((call) => call.url)

describe("«AI nəyi xatırlayır» in the customer panel", () => {
  it("shows the summary's own text, how many messages the AI reads and which CRM facts it is given", async () => {
    await open({ conversationId: "conv-ig" })
    expect(find("inbox-panel-ai-memory")!.querySelector("h4")?.textContent).toContain("AI nəyi xatırlayır")
    expect(text("ai-memory-summary")).toBe("Əvvəl nə olubMüştəri iki otaqlı mənzil axtarır, yaza qədər köçmək istəyir.05.01.2027 tarixində yazılıb")
    expect(text("ai-memory-reads")).toBe("AI bu yazışmanın son 30 mesajını oxuyur.")
    expect(text("ai-memory-crm")).toBe("CRM-dən də görür: lidin statusu, açıq sövdələşmə, təyin olunmuş görüş, WhatsApp yazışması.")
    expect(find("ai-memory-forgotten")).toBeNull()
    expect(button("Yaddaşı sil")).toBeTruthy()
  })

  it("says the same in Russian, with the count in its right form", async () => {
    await open({ conversationId: "conv-ig" }, "ru")
    expect(find("inbox-panel-ai-memory")!.querySelector("h4")?.textContent).toContain("Что ИИ помнит")
    expect(text("ai-memory-reads")).toBe("ИИ читает последние 30 сообщений этой переписки.")
    expect(text("ai-memory-crm")).toBe("Видит и из CRM: статус лида, открытую сделку, назначенную встречу, переписку в WhatsApp.")
  })

  it("says a short conversation is read whole, and that a long one's summary comes once it goes quiet", async () => {
    server["conv-short"] = { ...structuredClone(LONG), summary: null, reads: { messages: 7, all: true }, card: { lead: false, deal: false, quote: false, meeting: false, task: false, channels: [] } }
    await open({ conversationId: "conv-short" })
    expect(find("ai-memory-summary")).toBeNull()
    expect(text("ai-memory-reads")).toBe("AI bu yazışmanın bütün mesajlarını oxuyur (7).")
    expect(find("ai-memory-crm")).toBeNull()

    server["conv-waiting"] = { ...structuredClone(LONG), summary: null }
    await open({ conversationId: "conv-waiting" })
    expect(text("ai-memory-reads")).toBe("AI bu yazışmanın son 30 mesajını oxuyur. Əvvəlki mesajların xülasəsi yazışma sakitləşəndə yazılacaq.")
  })

  it("draws nothing for a company whose AI does not remember, for no conversation, and for an answer that does not read", async () => {
    server["conv-off"] = { ...structuredClone(LONG), enabled: false }
    await open({ conversationId: "conv-off" })
    expect(find("inbox-panel-ai-memory")).toBeNull()
    await open({ conversationId: null })
    expect(find("inbox-panel-ai-memory")).toBeNull()
    await open({ conversationId: "conv-unknown" })
    expect(find("inbox-panel-ai-memory")).toBeNull()
    expect(readAiMemoryView({ enabled: true })).toBeNull()
    expect(readAiMemoryView("<html>")).toBeNull()
  })

  it("«Yaddaşı sil» asks first, then erases for every conversation of the customer's feed and says so", async () => {
    server["conv-wa"] = structuredClone(LONG)
    await open({ conversationId: "conv-ig", threadConversationIds: ["conv-ig", "conv-wa"] })
    await click("Yaddaşı sil")
    // Nothing was erased by opening the question.
    expect(deletes()).toEqual([])
    expect(document.body.textContent).toContain("AI-ın yaddaşı silinsin?")
    expect(document.body.textContent).toContain("Yazışmanın özü və CRM-dəki məlumat qalır. Geri qaytarmaq olmur.")

    const confirm = [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === "Yaddaşı sil").at(-1)!
    await act(async () => { confirm.click() })
    await settle()
    expect(deletes().sort()).toEqual(["/api/v1/inbox/conversations/conv-ig/ai-memory", "/api/v1/inbox/conversations/conv-wa/ai-memory"])
    expect(toasts.success).toEqual(["AI-ın yaddaşı silindi"])
    expect(find("ai-memory-summary")).toBeNull()
    expect(text("ai-memory-reads")).toBe("AI bu yazışmadan hələ heç nə oxumur.")
    expect(text("ai-memory-forgotten")).toBe("Yaddaş 09.01.2027 tarixində silinib. AI ondan əvvəl yazılanları oxumur. Silən: Aynur.")
    // Nothing is left to erase: the button is gone until the customer writes again.
    expect(find("ai-memory-forget")).toBeNull()
    expect(document.body.textContent).not.toContain("AI-ın yaddaşı silinsin?")
  })

  it("keeps the refusal on the screen and claims nothing", async () => {
    refuse.add("conv-ig")
    await open({ conversationId: "conv-ig" })
    await click("Yaddaşı sil")
    const confirm = [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === "Yaddaşı sil").at(-1)!
    await act(async () => { confirm.click() })
    await settle()
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Yaddaşı silmək alınmadı. Bir az sonra yenidən cəhd edin.")
    expect(toasts.success).toEqual([])
    expect(text("ai-memory-summary")).toContain("Müştəri iki otaqlı mənzil axtarır")
  })

  it("offers no button to who may not write in the inbox", async () => {
    server["conv-ig"].mayForget = false
    await open({ conversationId: "conv-ig" })
    expect(text("ai-memory-summary")).toContain("Müştəri iki otaqlı mənzil axtarır")
    expect(find("ai-memory-forget")).toBeNull()
  })

  it("drops the answer of a conversation the person has already left", async () => {
    server["conv-next"] = { ...structuredClone(LONG), summary: { text: "Başqa müştərinin xülasəsi.", writtenAt: null } }
    await open({ conversationId: "conv-ig" })
    await open({ conversationId: "conv-next" })
    expect(text("ai-memory-summary")).toBe("Əvvəl nə olubBaşqa müştərinin xülasəsi.")
  })
})
