// @vitest-environment jsdom

/**
 * The card «AI müştərini xatırlayır» on «AI agent» (components/inbox-learning/ai-memory-card), on real
 * React in jsdom with the real Azerbaijani and Russian texts. Only `fetch` is stood in — by a server
 * that keeps the switch and refuses what the real route refuses.
 *
 * What a person reads with the switch off and on, that a press saves at once and says so, that a
 * refusal puts the switch back and says who may change it, and that the small thread shows exactly the
 * lines the AI is given in each state.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"
import { AiMemoryCard } from "@/components/inbox-learning/ai-memory-card"

let container: HTMLDivElement
let root: Root
let enabled: boolean
let access: "admin" | "reader" | "none"
let failNext: boolean
let calls: Array<{ method: string; url: string; body: unknown }>

const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } })

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  enabled = false
  access = "admin"
  failNext = false
  calls = []
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, url, body })
    if (url !== "/api/v1/settings/inbox-ai-memory") return json(404, {})
    if (access === "none") return json(403, { error: "Forbidden" })
    if (method === "PUT") {
      if (access !== "admin") return json(403, { error: "Forbidden" })
      if (failNext) { failNext = false; throw new Error("network down") }
      if (typeof (body as { enabled?: unknown })?.enabled !== "boolean") return json(400, { error: "Invalid setting", code: "INVALID", field: "enabled" })
      enabled = (body as { enabled: boolean }).enabled
    }
    return json(200, { data: { enabled } })
  }))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function open(locale: "az" | "ru" = "az") {
  const messages = (locale === "az" ? az : ru) as typeof az
  await act(async () => {
    // The provider's props type wants `children`; they are passed as the element's children.
    const props = { locale, timeZone: "UTC", messages } as unknown as ComponentProps<typeof NextIntlClientProvider>
    root.render(createElement(NextIntlClientProvider, props, createElement(AiMemoryCard)))
  })
  await settle()
}
const find = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const text = (testId: string) => find(testId)?.textContent?.replace(/\s+/g, " ").trim() ?? null
const toggle = () => container.querySelector<HTMLButtonElement>("#ai-memory-switch")!
const press = async () => {
  await act(async () => { toggle().click() })
  await settle()
}
/** The sample thread: which of its three lines the AI is given. */
const seen = () => [...find("ai-memory-example")!.querySelectorAll("li")].map((line) => line.getAttribute("data-seen"))
const puts = () => calls.filter((call) => call.method === "PUT")

describe("«AI müştərini xatırlayır» on the AI agent page", () => {
  it("says, for a company that never chose, that the AI sees the last hour and only its own replies", async () => {
    await open()
    expect(container.querySelector("h2")?.textContent).toContain("AI müştərini xatırlayır")
    expect(container.querySelector("h2")?.textContent).toContain("bütün kanallar")
    expect(toggle().getAttribute("aria-checked")).toBe("false")
    expect(text("ai-memory-state")).toBe("Söndürülüb")
    expect(text("ai-memory-now")).toBe("İndi: AI yalnız son bir saatın söhbətini və yalnız öz cavablarını görür. Əməkdaşın nə yazdığını bilmir.")
    // The week-old question and the employee's answer are not the AI's to read; today's message is.
    expect(seen()).toEqual(["no", "no", "yes"])
    expect(find("ai-memory-example")!.textContent).toContain("AI görmür")
    expect(text("ai-memory-example-sum")).toBe("AI yalnız son mesajı görür: hansı qiymətdən söhbət getdiyini bilmir.")
    expect(puts()).toEqual([])
  })

  it("saves at the press, says so, and shows the whole thread as read", async () => {
    await open()
    await press()
    expect(puts()).toEqual([{ method: "PUT", url: "/api/v1/settings/inbox-ai-memory", body: { enabled: true } }])
    expect(enabled).toBe(true)
    expect(toggle().getAttribute("aria-checked")).toBe("true")
    expect(text("ai-memory-state")).toBe("Yandırılıb")
    expect(text("ai-memory-saved")).toBe("Yadda saxlanıldı")
    expect(text("ai-memory-now")).toBe("İndi: AI bu müştəri ilə bütün yazışmanı oxuyur — əvvəlki günləri də, əməkdaşlarınızın yazdıqlarını da.")
    expect(seen()).toEqual(["yes", "yes", "yes"])
    expect(find("ai-memory-example")!.textContent).not.toContain("AI görmür")
    expect(text("ai-memory-example-sum")).toBe("AI üç mesajın hamısını oxuyur və hansı qiymətdən söhbət getdiyini bilir.")

    await press()
    expect(puts().at(-1)?.body).toEqual({ enabled: false })
    expect(enabled).toBe(false)
    expect(text("ai-memory-state")).toBe("Söndürülüb")
    expect(seen()).toEqual(["no", "no", "yes"])
  })

  it("opens switched on for a company that has it on", async () => {
    enabled = true
    await open()
    expect(toggle().getAttribute("aria-checked")).toBe("true")
    expect(text("ai-memory-state")).toBe("Yandırılıb")
    // Nothing was saved by merely opening the page, and nothing claims to have been.
    expect(puts()).toEqual([])
    expect(text("ai-memory-saved")).not.toBe("Yadda saxlanıldı")
  })

  it("puts the switch back and says who changes it when the server refuses", async () => {
    access = "reader"
    await open()
    await press()
    expect(puts()).toHaveLength(1)
    expect(enabled).toBe(false)
    expect(toggle().getAttribute("aria-checked")).toBe("false")
    expect(text("ai-memory-state")).toBe("Söndürülüb")
    expect(text("ai-memory-saved")).toBe("Yadda saxlanmadı. Bunu administrator dəyişir.")
    expect(seen()).toEqual(["no", "no", "yes"])
  })

  it("puts the switch back when the request never arrived", async () => {
    enabled = true
    await open()
    failNext = true
    await press()
    expect(enabled).toBe(true)
    expect(toggle().getAttribute("aria-checked")).toBe("true")
    expect(text("ai-memory-saved")).toBe("Yadda saxlanmadı. Bunu administrator dəyişir.")
    // The next press works and the refusal is gone.
    await press()
    expect(enabled).toBe(false)
    expect(text("ai-memory-saved")).toBe("Yadda saxlanıldı")
  })

  it("is not drawn for somebody the setting does not answer to", async () => {
    access = "none"
    await open()
    expect(find("ai-memory-card")).toBeNull()
    expect(container.textContent).toBe("")
  })

  it("reads in Russian for a Russian reader", async () => {
    await open("ru")
    expect(container.querySelector("h2")?.textContent).toContain("ИИ помнит клиента")
    expect(text("ai-memory-state")).toBe("Выключено")
    await press()
    expect(text("ai-memory-state")).toBe("Включено")
    expect(text("ai-memory-saved")).toBe("Сохранено")
    expect(text("ai-memory-example-sum")).toBe("ИИ читает все три сообщения и знает, о какой цене речь.")
  })
})
