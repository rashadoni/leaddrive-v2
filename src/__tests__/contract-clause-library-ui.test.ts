// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const who = vi.hoisted(() => ({ role: "admin" }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u-me", role: who.role, organizationId: "org-1" } }, status: "authenticated" }),
}))
// one translate for every render, as next-intl gives: the page reads its clauses again whenever it changes
const translate = vi.hoisted(() => (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key))
vi.mock("next-intl", () => ({ useLocale: () => "ru", useTranslations: () => translate }))
const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m), info: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => undefined }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
// the list of templates has its own tests (contract-template-library-ui.test.ts)
vi.mock("@/components/contracts/template-library-list", () => ({ TemplateLibraryList: () => null }))

import ContractTemplatesPage from "@/app/(dashboard)/contracts/templates/page"

/**
 * The clause library on «Шаблоны» (audit 2026-12-05). Real React in jsdom, the server stood in by `fetch`.
 *
 *  - Approving and retiring a clause is the administrator's — the server refuses anyone else — so only an
 *    administrator is shown the two buttons and the status list; others read the status as text, and saving
 *    their edit does not send the status back (that was a 403 on every approved clause).
 *  - A refusal reads in our words: never the server's English sentence, never the word «Error».
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let overrides: Record<string, { status: number; body: unknown }> = {}

const clauses = [
  { id: "cl-1", title: "Məxfilik", body: "Tərəflər məlumatı gizli saxlayır.", category: "NDA", riskLevel: "standard", status: "approved", version: 3, createdAt: "2026-12-01T09:00:00Z" },
  { id: "cl-2", title: "Cərimə", body: "Gecikməyə görə 0,1 %.", category: null, riskLevel: "high_risk", status: "draft", version: 1, createdAt: "2026-12-02T09:00:00Z" },
]
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  toastSuccess.mockReset()
  toastError.mockReset()
  who.role = "admin"
  overrides = {}
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const path = url.split("?")[0]
      sent.push({ url, method, body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null })
      const forced = overrides[`${method} ${path}`]
      if (forced) return json(forced.body, forced.status)
      if (method === "GET" && path === "/api/v1/contract-clauses") return json({ success: true, data: { clauses, total: clauses.length } })
      if (method === "GET" && path === "/api/v1/contracts/people") return json({ success: true, data: [] })
      return json({ success: true, data: {} }, method === "POST" ? 201 : 200)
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
const openClauses = async () => {
  await act(async () => root.render(createElement(ContractTemplatesPage)))
  await flush()
  const tab = [...document.body.querySelectorAll('[role="tab"]')].find((el) => el.textContent?.includes("tabClauses"))!
  // the tabs switch on the press itself
  await act(async () => { tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })) })
  await flush()
}
const saves = () => sent.filter((s) => s.method === "PUT" || s.method === "POST")

describe("approving and retiring a clause is the administrator's", () => {
  it("an administrator has the buttons and the status list", async () => {
    await openClauses()
    expect(q("clause-retire-cl-1")).not.toBeNull()
    expect(q("clause-approve-cl-2")).not.toBeNull()
    await click(q("clause-edit-cl-2"))
    const status = q("clause-status-select") as HTMLSelectElement
    await act(async () => { status.value = "approved"; status.dispatchEvent(new Event("change", { bubbles: true })) })
    await click(button("save"))
    expect(saves()[0]).toMatchObject({ url: "/api/v1/contract-clauses/cl-2", method: "PUT", body: { status: "approved" } })
  })

  it("a manager reads the status as text, and saving the text of an approved clause does not send its status back", async () => {
    who.role = "manager"
    await openClauses()
    expect(q("clause-retire-cl-1")).toBeNull()
    expect(q("clause-approve-cl-2")).toBeNull()
    // deleting is not a manager's either
    expect(q("clause-delete-cl-1")).toBeNull()
    await click(q("clause-edit-cl-1"))
    expect(q("clause-status-select")).toBeNull()
    expect(q("clause-status-text")?.textContent).toContain("statusApproved")
    expect(q("clause-status-text")?.textContent).toContain("clauseStatusAdminOnly")
    await click(button("save"))
    expect(saves()).toHaveLength(1)
    expect(saves()[0].body).not.toHaveProperty("status")
    expect(saves()[0].body).toMatchObject({ title: "Məxfilik" })
    expect(toastSuccess).toHaveBeenCalledWith("clauseUpdated")
  })

  it("a manager's new clause is a draft", async () => {
    who.role = "manager"
    await openClauses()
    await click(q("clause-new"))
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    const areaSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!
    const dialog = document.body.querySelector("[data-crm-dialog]") ?? document.body
    const title = dialog.querySelector("input") as HTMLInputElement
    const body = dialog.querySelector("textarea") as HTMLTextAreaElement
    await act(async () => { setter.call(title, "Fors-major"); title.dispatchEvent(new Event("input", { bubbles: true })) })
    await act(async () => { areaSetter.call(body, "Tərəflər məsuliyyət daşımır."); body.dispatchEvent(new Event("input", { bubbles: true })) })
    await click(button("save"))
    expect(saves()[0]).toMatchObject({ url: "/api/v1/contract-clauses", method: "POST", body: { title: "Fors-major", status: "draft" } })
  })

  it("someone who only reads sees the clauses and nothing to change them with", async () => {
    who.role = "viewer"
    await openClauses()
    expect(document.body.textContent).toContain("Məxfilik")
    expect(q("clause-new")).toBeNull()
    expect(q("clause-edit-cl-1")).toBeNull()
    expect(q("clause-delete-cl-1")).toBeNull()
    expect(q("ct-template-from-word")).toBeNull()
  })
})

describe("a refusal reads in our words", () => {
  it("a clause somebody else changed meanwhile: «обновите и повторите», not the server's sentence", async () => {
    await openClauses()
    overrides["PUT /api/v1/contract-clauses/cl-2"] = { status: 409, body: { error: "Version conflict — reload and retry" } }
    await click(q("clause-approve-cl-2"))
    expect(toastError).toHaveBeenCalledWith("clauseSaveConflict")
    await click(q("clause-edit-cl-2"))
    await click(button("save"))
    expect(toastError).toHaveBeenLastCalledWith("clauseSaveConflict")
    expect(toastError.mock.calls.flat().join(" ")).not.toMatch(/Version conflict|Error/)
  })

  it("a save the server could not make — and one that got no answer — is «не удалось сохранить», never «Error»", async () => {
    await openClauses()
    await click(q("clause-edit-cl-2"))
    // a 500 with a body that is not JSON at all
    overrides["PUT /api/v1/contract-clauses/cl-2"] = { status: 500, body: null }
    await click(button("save"))
    expect(toastError).toHaveBeenLastCalledWith("clauseSaveError")
    expect(toastSuccess).not.toHaveBeenCalled()
    // the window stays open with what was typed
    expect(q("clause-status-select")).not.toBeNull()
  })
})
