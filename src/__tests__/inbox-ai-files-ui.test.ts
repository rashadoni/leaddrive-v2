// @vitest-environment jsdom

/**
 * The card «AI fayl göndərir» on «AI agent» (components/inbox-learning/ai-files-card) and the files of an AI draft in
 * the inbox (components/inbox/ai-draft-panel), on real React in jsdom with the real texts. Only `fetch` is stood in.
 *
 * The switch saves at the press; the example under it answers by the rules of the live reply — on the company's own
 * materials, per channel — and sends nothing.
 */
import { act, createElement, type ComponentProps, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"
import { AiFilesCard } from "@/components/inbox-learning/ai-files-card"
import { AiDraftPanel } from "@/components/inbox/ai-draft-panel"

const MB = 1024 * 1024
const material = (id: string, name: string, whenToSend: string, over: Record<string, unknown> = {}) => ({
  id, name, whenToSend, kind: "image", mimeType: "image/jpeg", sizeBytes: MB, language: "any", videoCodec: null, fileUrl: `/uploads/inbox/o/${id}.jpg`, thumbUrl: null, linkUrl: null, originalName: null, ...over,
})
const LIBRARY = [
  material("plan3", "3 otaqlı mənzilin planı", "3 otaqlı mənzil soruşulanda"),
  material("plan2", "2 otaqlı mənzilin planı", "2 otaqlı mənzil soruşulanda"),
  material("catalogue", "Layihənin kataloqu", "Kataloq istəyəndə", { kind: "document", mimeType: "application/pdf", sizeBytes: 38 * MB }),
]

let container: HTMLDivElement
let root: Root
let enabled: boolean
let access: "admin" | "reader" | "none"
let library: unknown[]
let calls: Array<{ method: string; url: string; body: Record<string, unknown> }>
const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } })

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  enabled = false
  access = "admin"
  library = LIBRARY
  calls = []
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, url, body })
    if (url === "/api/v1/inbox/materials") return json(200, { data: { materials: library, mayEdit: access === "admin" } })
    if (url === "/api/v1/settings/inbox-ai-files") {
      if (access === "none" || (method === "PUT" && access !== "admin")) return json(403, { error: "Forbidden" })
      if (method === "PUT") enabled = body.enabled === true
      return json(200, { data: { enabled } })
    }
    if (url === "/api/v1/inbox/conversations/c1") return json(200, { data: { metadata: { aiDraft: { text: "Buyurun, plan.", reason: "draft_mode", channel: "whatsapp", createdAt: "2026-12-23T10:00:00.000Z", files: [{ id: "plan3", name: "3 otaqlı mənzilin planı" }] } } } })
    if (url === "/api/v1/inbox/conversations/c1/ai-draft") return json(200, { success: true })
    return json(404, {})
  }))
})
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals() })

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function show(node: ReactNode, locale: "az" | "ru" = "az") {
  await act(async () => {
    const props = { locale, timeZone: "UTC", messages: locale === "az" ? az : ru } as unknown as ComponentProps<typeof NextIntlClientProvider>
    root.render(createElement(NextIntlClientProvider, props, node))
  })
  await settle()
}
const find = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const text = (testId: string) => find(testId)?.textContent?.replace(/\s+/g, " ").trim() ?? null
const press = async (element: Element | null | undefined) => { await act(async () => { (element as HTMLElement).click() }); await settle() }
const button = (label: string) => [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === label)
const toggle = () => container.querySelector("#ai-files-switch")
const ask = async (value: string) => {
  const input = find("ai-files-own") as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await press(find("ai-files-ask"))
}
const states = () => Object.fromEntries([...container.querySelectorAll<HTMLElement>("[data-testid='ai-files-seen'] li")].map((row) => [row.querySelector(".font-medium")!.textContent, row.dataset.state]))

describe("the switch", () => {
  it("is off, says so, and saves at the press", async () => {
    await show(createElement(AiFilesCard))
    expect(text("ai-files-now")).toContain("İndi: AI yalnız mətn yazır. Faylı əməkdaş göndərir.")
    expect(find("ai-files-seen")).toBeNull()
    await press(toggle())
    expect(calls.at(-1)).toEqual({ method: "PUT", url: "/api/v1/settings/inbox-ai-files", body: { enabled: true } })
    expect(text("ai-files-now")).toContain("İndi: AI 3 materialdan seçir.")
    expect(text("ai-files-saved")).toBe("Yadda saxlandı")
  })

  it("goes back when the server refuses, and is not drawn for somebody it does not answer to", async () => {
    access = "reader"
    await show(createElement(AiFilesCard), "ru")
    await press(toggle())
    expect(text("ai-files-saved")).toBe("Не сохранено. Это меняет администратор.")
    expect(text("ai-files-now")).toContain("Сейчас: ИИ пишет только текст.")
    access = "none"
    await act(async () => { root.render(null) })
    await show(createElement(AiFilesCard))
    expect(find("ai-files-card")).toBeNull()
  })

  it("on with an empty library says there is nothing to send, and leads to it", async () => {
    enabled = true
    library = []
    await show(createElement(AiFilesCard))
    expect(text("ai-files-now")).toContain("hələ bir material da yoxdur")
    expect(find("ai-files-now")!.querySelector("a")!.getAttribute("href")).toBe("/inbox/materials")
    expect(text("ai-files-phone")).toContain("Müştəri fayl istəyir, materiallarda yoxdur.")
  })
})

describe("the customer's phone", () => {
  beforeEach(async () => { enabled = true; await show(createElement(AiFilesCard)) })

  it("shows the file a customer asks for, and which of the materials it was", async () => {
    expect(text("ai-files-phone")).toContain("3 otaqlı mənzilin planı var?")
    expect(text("ai-files-phone")).toContain("Buyurun: «3 otaqlı mənzilin planı».")
    expect(find("ai-files-phone")!.querySelector("svg")).not.toBeNull()
    expect(states()).toEqual({ "3 otaqlı mənzilin planı": "sent", "2 otaqlı mənzilin planı": "other", "Layihənin kataloqu": "other" })
  })

  it("asks first when the customer did not, and goes on at «yes»", async () => {
    await ask("2 otaqlı mənzil var?")
    expect(text("ai-files-phone")).toContain("«2 otaqlı mənzilin planı» — göndərim?")
    expect(states()["2 otaqlı mənzilin planı"]).toBe("offered")
    await press(find("ai-files-accept"))
    expect(find("ai-files-accept")).toBeNull()
    expect(text("ai-files-phone")).toContain("Buyurun: «2 otaqlı mənzilin planı».")
    expect(states()["2 otaqlı mənzilin planı"]).toBe("sent")
  })

  it("does not promise what the channel refuses, what is not there, or what failed", async () => {
    await ask("Kataloqu göndərin")
    expect(states()["Layihənin kataloqu"]).toBe("sent")
    await press(button("Instagram"))
    expect(states()["Layihənin kataloqu"]).toBe("not_here")
    expect(text("ai-files-team")).toContain("«Layihənin kataloqu» Instagram kanalına getmir. Başqa yolla göndərin.")
    await ask("Hava proqnozunu göndərin")
    expect(text("ai-files-team")).toContain("materiallarda yoxdur")
    await press(button("WhatsApp"))
    await ask("3 otaqlının planını göndərin")
    expect(find("ai-files-team")).toBeNull()
    await act(async () => { (find("ai-files-refused") as HTMLInputElement).click() })
    expect(text("ai-files-team")).toContain("«3 otaqlı mənzilin planı» göndərilmədi. Faylı əl ilə göndərin.")
    expect(states()["3 otaqlı mənzilin planı"]).toBe("failed")
  })

  it("asks nobody and sends nothing", () => {
    expect(calls.every((call) => call.method === "GET")).toBe(true)
  })
})

describe("the files of a draft", () => {
  const panel = () => createElement(AiDraftPanel, { scid: "c1", headers: {} })
  it("are named before the reply goes, and can be left out", async () => {
    await show(panel())
    expect(text("ai-draft-files")).toBe("Cavabla birlikdə gedəcək: «3 otaqlı mənzilin planı» Faylsız göndər".replace("» F", "»F"))
    await press(button("Faylsız göndər"))
    expect(text("ai-draft-files")).toContain("Yalnız mətn gedəcək.")
    await press(button("Göndər"))
    expect(calls.at(-1)!.body).toEqual({ action: "send", text: "Buyurun, plan.", withoutFiles: true })
  })
})
