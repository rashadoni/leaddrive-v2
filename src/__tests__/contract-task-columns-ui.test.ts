// @vitest-environment jsdom
/**
 * «Столбцы» at contracts and tasks (owner 2026-12-13, docs/module-plans/own-fields.md): the real pages,
 * saved views and tables in jsdom, the server stood in by `fetch`.
 *
 *  - Nobody chose — the table everybody knew; the choice is remembered by a saved view.
 *  - Contracts: no button in the simple view; the number and the name cannot be removed.
 *  - Tasks: what a person hid in their browser before stays hidden, and without a view a change goes on
 *    living there; with a view applied it is the view's, and the browser's choice is left alone.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const who = vi.hoisted(() => ({ simple: false }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const cache = new Map<string | undefined, unknown>()
  return {
    useLocale: () => "ru",
    useTranslations: (namespace?: string) => {
      if (!cache.has(namespace)) cache.set(namespace, actual.createTranslator({ locale: "ru", messages: ru as never, namespace: namespace as never }))
      return cache.get(namespace)
    },
  }
})
const router = vi.hoisted(() => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, prefetch: () => undefined }))
const params = vi.hoisted(() => new URLSearchParams("view=list"))
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => params, usePathname: () => "/" }))
const session = vi.hoisted(() => ({ data: { user: { id: "u1", role: "admin", organizationId: "org-1", modules: { contracts: true, crm: true, boards: true } } }, status: "authenticated" }))
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => undefined }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
vi.mock("@/components/task-form", () => ({ TaskForm: () => null }))
vi.mock("@/lib/clm/use-contracts-simple-view", () => ({ useContractsSimpleView: () => ({ simple: who.simple, ready: true, canEdit: false, save: async () => true }) }))

import ContractsPage from "@/app/(dashboard)/contracts/page"
import TasksPage from "@/app/(dashboard)/tasks/page"
import { TooltipProvider } from "@/components/ui/tooltip"

let container: HTMLDivElement
let root: Root
let views: Record<string, unknown>[]
const sent: { method: string; path: string; body: Record<string, unknown> }[] = []
const view = (over: Record<string, unknown>) => ({ id: "v1", userId: "u1", name: "Vid", filters: {}, isDefault: false, isShared: false, ...over })

const settle = async () => { for (let i = 0; i < 12; i += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)) }) }
const open = async (page: () => unknown) => {
  root = createRoot(container)
  await act(async () => { root.render(createElement(TooltipProvider, null, createElement(page as never))) })
  await settle()
}
const reopen = async (page: () => unknown) => { act(() => root.unmount()); await open(page) }
const heads = () => [...container.querySelectorAll("thead th")].map((th) => th.textContent?.trim() ?? "").filter(Boolean)
const press = async (text: string) => {
  const button = [...container.querySelectorAll("button")].find((one) => one.textContent?.trim().startsWith(text) || one.getAttribute("aria-label") === text)
  if (!button) throw new Error(`no button «${text}»: ${[...container.querySelectorAll("button")].map((one) => one.getAttribute("aria-label") ?? one.textContent).join(" | ")}`)
  await act(async () => { button.click() })
  await settle()
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  window.localStorage.clear()
  who.simple = false
  views = []
  sent.length = 0
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const at = new URL(url, "http://crm.test")
    const method = init?.method ?? "GET"
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {}
    if (method !== "GET") sent.push({ method, path: at.pathname, body })
    const answer = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 })
    if (at.pathname === "/api/v1/contracts") {
      return answer({ total: 1, contracts: [{
        id: "c1", contractNumber: "2026-001", title: "Xidmət müqaviləsi", status: "active", type: "service_agreement", currency: "AZN", valueAmount: 100,
        createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-01T09:00:00.000Z", signedAt: "2026-12-03T00:00:00.000Z", deviationFlags: [], tags: [{ id: "t1", name: "Prioritet", color: null }],
      }] })
    }
    if (at.pathname === "/api/v1/tasks") {
      return answer({ total: 1, tasks: [{ id: "t1", title: "Otağı hazırla", status: "todo", priority: "medium", dueDate: null, assignedTo: null, relatedType: null, completedAt: null, createdAt: "2026-12-01T09:00:00.000Z", customFields: { room: "205" } }] })
    }
    if (at.pathname === "/api/v1/custom-fields") {
      return answer([{ id: "f1", fieldName: "room", fieldLabel: "Otaq", fieldType: "text", options: [], isRequired: false, defaultValue: null, sortOrder: 0, isActive: true }])
    }
    if (at.pathname === "/api/v1/saved-views" && method === "POST") {
      views.push(view({ ...body, id: `v${views.length + 1}` }))
      return answer(views.at(-1))
    }
    if (at.pathname.startsWith("/api/v1/saved-views/") && method === "PATCH") {
      views = views.map((one) => (at.pathname.endsWith(`/${one.id}`) ? { ...one, ...body } : one))
      return answer({})
    }
    if (at.pathname === "/api/v1/saved-views") return answer(views)
    return answer([])
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

/** «Убрать» / «Добавить» in the row of one column of the open panel; an arrow by its name. */
const inRow = async (column: string, button: string) => {
  const row = container.querySelector(`[data-column-chooser] [data-shown-column="${column}"], [data-column-chooser] [data-addable-column="${column}"]`)
  const found = [...(row?.querySelectorAll("button") ?? [])].find((one) => one.textContent?.trim() === button || one.getAttribute("aria-label")?.startsWith(button))
  if (!found) throw new Error(`no «${button}» at ${column}: ${container.querySelector("[data-column-chooser]")?.textContent}`)
  await act(async () => { (found as HTMLButtonElement).click() })
  await settle()
}
const saveAs = async (name: string) => {
  await press("Сохранить как новый вид")
  const input = container.querySelector<HTMLInputElement>("input[placeholder][class*='w-32']")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
  await settle()
}

describe("the columns of the contracts table", () => {
  const KNOWN = ["Договор №", "Название", "Компания", "Вид", "Сумма", "Статус", "Дата окончания"]

  it("shows what it always showed; the choice is saved as a view and comes back with it", async () => {
    await open(ContractsPage)
    expect(heads()).toEqual(KNOWN)
    await press("Столбцы")
    await inRow("type", "Убрать")
    await inRow("tags", "Добавить")
    await inRow("signedAt", "Добавить")
    await inRow("signedAt", "Поднять")
    const chosen = ["Договор №", "Название", "Компания", "Сумма", "Статус", "Дата окончания", "Дата подписания", "Теги"]
    expect(heads()).toEqual(chosen)
    expect(container.querySelector("tbody tr")?.textContent).toContain("Prioritet")

    await saveAs("Imza")
    expect(sent.at(-1)?.body.filters).toMatchObject({ columns: ["company", "valueAmount", "status", "deviationFlags", "endDate", "signedAt", "tags"], status: "all" })
    await reopen(ContractsPage)
    expect(heads()).toEqual(KNOWN)
    await press("Imza")
    expect(heads()).toEqual(chosen)
  })

  it("the simple view keeps its table and offers no choice", async () => {
    who.simple = true
    await open(ContractsPage)
    expect(heads()).toEqual(KNOWN)
    expect(container.querySelector("[data-column-chooser-button]")).toBeNull()
  })
})

describe("the columns of the tasks table", () => {
  it("what a person hid before stays hidden, and without a view a change is remembered by the browser", async () => {
    window.localStorage.setItem("tasks-table-hidden-columns", JSON.stringify(["category", "type", "eventType", "project", "cf:f1"]))
    await open(TasksPage)
    expect(heads()).toEqual(["Задача", "Приоритет", "Статус", "Срок", "Исполнитель"])
    await press("Столбцы")
    await inRow("own:room", "Добавить")
    await inRow("priority", "Убрать")
    await inRow("own:room", "Поднять")
    const chosen = ["Задача", "Статус", "Срок", "Otaq", "Исполнитель"]
    expect(heads()).toEqual(chosen)
    expect(container.querySelector("tr[data-row]")?.textContent).toContain("205")
    // The boards' tables read the same note, in its old form.
    expect(new Set(JSON.parse(window.localStorage.getItem("tasks-table-hidden-columns")!))).toEqual(new Set(["category", "type", "eventType", "project", "priority"]))
    expect(container.textContent).not.toContain("Сохранить в этот вид")
    await reopen(TasksPage)
    expect(heads()).toEqual(chosen)
    expect(sent).toEqual([])
  })

  it("with a view applied the columns are the view's, and the browser's choice is left alone", async () => {
    window.localStorage.setItem("tasks-table-hidden-columns", JSON.stringify(["category", "type", "eventType", "project", "cf:f1"]))
    views = [view({ name: "Otaqlar", filters: { columns: ["own:room", "status"] } })]
    await open(TasksPage)
    await press("Otaqlar")
    expect(heads()).toEqual(["Задача", "Otaq", "Статус"])
    await press("Столбцы")
    await inRow("status", "Убрать")
    await press("Сохранить в этот вид")
    expect(sent.at(-1)).toMatchObject({ method: "PATCH", path: "/api/v1/saved-views/v1", body: { filters: { columns: ["own:room"] } } })
    await reopen(TasksPage)
    expect(heads()).toEqual(["Задача", "Приоритет", "Статус", "Срок", "Исполнитель"])
  })
})
