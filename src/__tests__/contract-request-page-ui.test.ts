// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const who = vi.hoisted(() => ({ role: "manager" }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u-me", role: who.role, organizationId: "org-1" } }, status: "authenticated" }),
}))
const translate = vi.hoisted(() => (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key))
vi.mock("next-intl", () => ({ useLocale: () => "ru", useTranslations: () => translate }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import ContractRequestPage from "@/app/(dashboard)/contracts/request/page"

/**
 * «Запрос договора» (audit 2026-12-05). Real React in jsdom, the server stood in by `fetch`.
 *
 *  - A kind of contract reads by its name, not its code; a request's status reads in words; its day is
 *    written the way the app's language writes days.
 *  - Forms and the queue that could not be read say so with «Повторить» — that is not «no forms».
 *  - A refusal reads in our words; a required answer left empty is named before anything is sent.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let formsAnswer: { status: number; body: unknown }
let queueAnswer: { status: number; body: unknown }
let submitAnswer: { status: number; body: unknown }

const forms = [
  { id: "f-1", name: "Xidmət sorğusu", description: null, contractType: "service_agreement", questions: [{ id: "q1", label: "Müştəri", type: "text", required: true }, { id: "q2", label: "Qeyd", type: "textarea", required: false }], mapping: {}, defaultStages: [], isActive: true },
]
const submissions = [
  { id: "s-1", status: "contract_created", submittedAt: "2026-12-03T09:30:00.000Z", form: { id: "f-1", name: "Xidmət sorğusu", contractType: "service_agreement" }, contract: { id: "c-1", contractNumber: "XS-1", title: "Xidmət", status: "draft" }, submittedBy: "Leyla" },
  { id: "s-2", status: "pending", submittedAt: "2026-12-04T10:00:00.000Z", form: { id: "f-1", name: "NDA sorğusu", contractType: "nda" }, contract: null },
  { id: "s-3", status: "some_new_code", submittedAt: "2026-12-05T10:00:00.000Z", form: { id: "f-1", name: "Başqa", contractType: null }, contract: null },
]
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body), json: async () => body }) as Response

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  who.role = "manager"
  formsAnswer = { status: 200, body: { success: true, data: forms } }
  queueAnswer = { status: 200, body: { success: true, data: { submissions } } }
  submitAnswer = { status: 201, body: { success: true, data: { submissionId: "s-9", contractId: "c-9", contractStatus: "draft", autoRouted: false, stagesCreated: 0 } } }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null })
      if (method === "GET" && url.startsWith("/api/v1/contract-intake-forms")) return json(formsAnswer.body, formsAnswer.status)
      if (method === "GET" && url.startsWith("/api/v1/contract-intake-submissions")) return json(queueAnswer.body, queueAnswer.status)
      if (method === "POST" && url.endsWith("/submit")) return json(submitAnswer.body, submitAnswer.status)
      return json({ success: false, error: "Not found" }, 404)
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (id: string) => document.body.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (el: Element | null | undefined) => {
  if (!el) throw new Error("nothing to click")
  await act(async () => (el as HTMLElement).click())
  await flush()
}
const button = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) ?? null
const mount = async () => {
  await act(async () => root.render(createElement(ContractRequestPage)))
  await flush()
}
const pickForm = async () => {
  const select = document.body.querySelector("select") as HTMLSelectElement
  await act(async () => { select.value = "f-1"; select.dispatchEvent(new Event("change", { bubbles: true })) })
  await flush()
}
const type = async (value: string) => {
  const field = document.body.querySelector('input[type="text"]') as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
}

describe("the form", () => {
  it("names the kind of contract in words, not by its code", async () => {
    await mount()
    const options = [...document.body.querySelectorAll("option")].map((o) => o.textContent)
    expect(options).toContain("Xidmət sorğusu (typeService)")
    expect(options.join(" ")).not.toContain("service_agreement")
  })

  it("forms that could not be read say so with «Повторить» — not «no forms, ask the administrator»", async () => {
    formsAnswer = { status: 500, body: { error: "Internal server error" } }
    await mount()
    expect(q("request-forms-error")?.textContent).toContain("loadError")
    expect(document.body.textContent).not.toContain("noActiveForms")
    expect(document.body.textContent).not.toContain("Internal server error")
    formsAnswer = { status: 200, body: { success: true, data: forms } }
    await click(q("request-forms-retry"))
    expect(q("request-forms-error")).toBeNull()
    expect(document.body.querySelector("select")).not.toBeNull()
  })

  it("a required answer left empty is named before anything is sent", async () => {
    await mount()
    await pickForm()
    await click(button("submit"))
    expect(q("request-error")?.textContent).toBe('requiredMissing{"label":"Müştəri"}')
    expect(sent.some((s) => s.method === "POST")).toBe(false)
  })

  it("a refusal of the server reads in our words", async () => {
    await mount()
    await pickForm()
    await type("«Nümunə» MMC")
    submitAnswer = { status: 400, body: { error: 'Company "x" not found in your organization.' } }
    await click(button("submit"))
    expect(sent.find((s) => s.method === "POST")?.body).toEqual({ responses: { q1: "«Nümunə» MMC" } })
    expect(q("request-error")?.textContent).toBe("submitError")
    expect(document.body.textContent).not.toContain("not found in your organization")
  })
})

describe("the queue of requests", () => {
  const openQueue = async () => {
    await mount()
    await click([...document.body.querySelectorAll("button")].find((b) => b.textContent?.includes("tabSubmissionsQueue")))
  }

  it("says each request's status and kind in words, and its day in the app's language", async () => {
    await openQueue()
    expect(q("request-status-s-1")?.textContent).toBe("status_contract_created")
    expect(q("request-status-s-2")?.textContent).toBe("status_pending")
    // a status this screen does not know is not printed as a code
    expect(q("request-status-s-3")).toBeNull()
    expect(document.body.textContent).not.toContain("some_new_code")
    expect(document.body.textContent).toContain("(typeService)")
    expect(document.body.textContent).toContain("(typeNda)")
    // «03.12.2026, …» — day first, as Russian writes it — whatever the machine's own language is
    expect(document.body.textContent).toMatch(/03\.12\.2026/)
  })

  it("a queue that could not be read says so with «Повторить»", async () => {
    queueAnswer = { status: 500, body: { error: "Internal server error" } }
    await openQueue()
    expect(q("request-queue-error")?.textContent).toContain("queueLoadError")
    expect(document.body.textContent).not.toContain("Internal server error")
    queueAnswer = { status: 200, body: { success: true, data: { submissions } } }
    await click(q("request-queue-retry"))
    expect(q("request-queue-error")).toBeNull()
    expect(q("request-status-s-2")).not.toBeNull()
  })
})
