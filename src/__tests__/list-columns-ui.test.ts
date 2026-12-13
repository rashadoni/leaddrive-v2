// @vitest-environment jsdom
/**
 * «Столбцы» of the deals list as a person meets them (owner 2026-12-05, mock «Столбцы в списках»,
 * «Да, начинай»): which columns the table draws, the chooser that changes them, and the saved view
 * that keeps the choice. The real page, view bar, chooser and inline cells on real React with the
 * Russian copy; the server is `fetch`.
 *
 * What is checked is what the screen does and what it sends: the table's header after a view is
 * applied, after a column is added, moved and removed; that an own field is a column like any
 * other and is edited in its cell by whoever may change it; and that «Сохранить в этот вид» writes
 * the columns into the view without touching its filters.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const copy = ru.listColumns as Record<string, string>
const views = ru.savedViews as Record<string, string>
const own = ru.ownFields as Record<string, string>
const deals = ru.deals as Record<string, string>
const common = ru.common as Record<string, string>

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u-1", role: "sales", organizationId: "org-1" } }, status: "authenticated" },
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translate = (namespace: string) => actual.createTranslator({ locale: "ru", messages: ru as never, namespace: (namespace || undefined) as never, onError: () => {} })
  const translators = new Map<string, ReturnType<typeof translate>>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, translate(namespace))
      return translators.get(namespace)!
    },
    useLocale: () => "ru",
  }
})
vi.mock("sonner", () => ({ toast: stable.toast }))
vi.mock("@/lib/status-labels", () => ({ useStageLabel: () => (name: string, display?: string) => display || name }))
// The rest of the deals screen — the board, the charts, the form — is not what is under test.
vi.mock("@/components/deals/kanban-board", () => ({ KanbanBoard: () => null }))
vi.mock("@/components/deals/deals-analytics", () => ({ DealsAnalytics: () => null }))
vi.mock("@/components/deal-form", () => ({ DealForm: () => null }))
vi.mock("@/components/user-picker", () => ({ UserPicker: () => null }))
vi.mock("@/components/entity-bulk-bar", () => ({ EntityBulkBar: () => null }))
vi.mock("@/components/delete-confirm-dialog", () => ({ DeleteConfirmDialog: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
vi.mock("@/components/info-hint", () => ({ InfoHint: () => null }))

import DealsPage from "@/app/(dashboard)/deals/page"
import { SavedViewBar, type SavedView } from "@/components/saved-view-bar"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const FIELDS = [
  { id: "f1", fieldName: "project_type", fieldLabel: "Тип проекта", fieldType: "select", options: ["Внедрение", "Поддержка"], isRequired: true, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 1 },
  { id: "f2", fieldName: "has_tender", fieldLabel: "Тендер", fieldType: "boolean", options: [], isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 2 },
  { id: "f3", fieldName: "erp_code", fieldLabel: "Код в учётной системе", fieldType: "text", options: [], isRequired: false, isRecommended: false, adminOnly: true, defaultValue: null, sortOrder: 3 },
]
const DEALS = [
  {
    id: "d1", name: "Внедрение CRM", valueAmount: 12000, currency: "AZN", stage: "LEAD", pipelineId: "p1", assignedTo: "u-7", assignedToName: "Лейла Мамедова",
    probability: 40, notes: null, expectedClose: null, createdAt: "2026-11-20T08:00:00.000Z", stageChangedAt: "2026-11-25T08:00:00.000Z",
    company: { id: "c1", name: "Nümunə MMC" }, customFields: { project_type: "Внедрение", erp_code: "ERP-17" }, _count: { offers: 0 },
  },
  {
    id: "d2", name: "Поддержка на год", valueAmount: 3000, currency: "AZN", stage: "LEAD", pipelineId: "p1", assignedTo: null,
    probability: 70, notes: null, expectedClose: null, createdAt: "2026-11-28T08:00:00.000Z", stageChangedAt: null,
    company: null, customFields: {}, _count: { offers: 0 },
  },
]
const view = (extra: Partial<SavedView> = {}): SavedView => ({
  id: "v1", name: "Проекты", entityType: "deals", userId: "u-1", isDefault: true, isShared: false,
  filters: { tab: "list", sortBy: "name", stageFilter: "all", columns: ["company", "own:project_type", "value"] },
  ...extra,
} as SavedView)

let container: HTMLDivElement
let root: Root
let sent: Array<{ method: string; url: string; body: Record<string, unknown> }>
let server: {
  views: SavedView[]
  ownFields: { fields: typeof FIELDS; editable: boolean; mayChangeLocked: boolean; mayDefine: boolean }
  dealPatch: { status: number; body: Record<string, unknown> }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve() }) }
const render = async (element: ReturnType<typeof createElement>) => { await act(async () => { root.render(element) }); await flush() }
const button = (text: string, within: ParentNode = document) =>
  Array.from(within.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.replace(/\s+/g, " ").trim() === text)
const click = async (element: Element | null | undefined) => {
  expect(element, "the control to click is on the screen").toBeTruthy()
  await act(async () => { (element as HTMLElement).click() })
  await flush()
}
async function type(element: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(element, value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
/** The deals screen opens on the board; the view bar and the table live on «Список». */
const openList = async () => {
  await render(createElement(DealsPage))
  await click(Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === common.list))
}
const header = () => Array.from(document.querySelectorAll<HTMLElement>("[data-deals-table] thead th[data-list-column]")).map((th) => th.textContent?.trim())
const row = (dealName: string) => Array.from(document.querySelectorAll<HTMLTableRowElement>("[data-deals-table] tbody tr")).find((tr) => tr.textContent?.includes(dealName))!
const cells = (dealName: string) => Array.from(row(dealName).querySelectorAll("td")).slice(2, -1).map((td) => td.textContent?.replace(/\s+/g, " ").trim())
const shown = () => Array.from(document.querySelectorAll<HTMLElement>("[data-shown-column]")).map((li) => li.dataset.shownColumn)
const addable = () => Array.from(document.querySelectorAll<HTMLElement>("[data-addable-column]")).map((li) => li.dataset.addableColumn)
const changedRow = () => document.querySelector<HTMLElement>("[data-view-changed]")
const columnsButton = () => document.querySelector<HTMLButtonElement>("[data-column-chooser-button]")!

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent = []
  server = {
    views: [view()],
    ownFields: { fields: FIELDS, editable: true, mayChangeLocked: false, mayDefine: false },
    dealPatch: { status: 200, body: { success: true, data: {} } },
  }
  stable.toast.error.mockClear()
  stable.toast.success.mockClear()
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method || "GET").toUpperCase()
    if (method !== "GET") sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : {} })
    if (url.startsWith("/api/v1/pipelines")) {
      return json({ success: true, data: [{ id: "p1", name: "Продажи", isDefault: true, stages: [{ name: "LEAD", displayName: "Новая", color: "#888888" }] }] })
    }
    if (url.startsWith("/api/v1/deals/own-fields")) return json({ success: true, data: server.ownFields })
    if (url.startsWith("/api/v1/deals/") && method === "PATCH") return json(server.dealPatch.body, server.dealPatch.status)
    if (url.startsWith("/api/v1/deals?")) return json({ success: true, data: { deals: DEALS, total: DEALS.length, page: 1, limit: 200 } })
    if (url.startsWith("/api/v1/saved-views") && method === "GET") return json({ success: true, data: server.views })
    if (url.startsWith("/api/v1/saved-views/") && method === "PATCH") {
      const id = url.split("/").pop()!
      const body = JSON.parse(String(init!.body)) as Partial<SavedView>
      server.views = server.views.map((v) => (v.id === id ? { ...v, ...body } as SavedView : v))
      return json({ success: true, data: server.views.find((v) => v.id === id) })
    }
    if (url === "/api/v1/saved-views" && method === "POST") {
      const body = JSON.parse(String(init!.body)) as Partial<SavedView>
      const created = { id: "v-new", userId: "u-1", entityType: "deals", isDefault: false, isShared: false, ...body } as SavedView
      server.views = [...server.views, created]
      return json({ success: true, data: created }, 201)
    }
    if (url === "/api/v1/custom-fields" && method === "POST") {
      const body = JSON.parse(String(init!.body)) as { fieldName: string; fieldLabel: string; fieldType: string }
      server.ownFields = {
        ...server.ownFields,
        fields: [...server.ownFields.fields, { id: "f-new", options: [], isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 9, ...body }],
      }
      return json({ success: true, data: { id: "f-new" } }, 201)
    }
    return json({ success: true, data: [] })
  }))
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("the deals list draws the columns the person chose", () => {
  it("a list nobody chose columns for shows what it always showed", async () => {
    server.views = [view({ filters: { tab: "list" } })]
    await openList()

    expect(header()).toEqual([deals.company, deals.dealValue, common.status, deals.winProbability, "MEDDPICC", deals.offers, deals.expectedClose])
    // The name is counted on the button: it is a column the person sees.
    expect(columnsButton().textContent).toContain("8")
    expect(changedRow()).toBeNull()
  })

  it("the default view's columns are the table: own fields among the standard ones, in the saved order", async () => {
    await openList()

    expect(header()).toEqual([deals.company, "Тип проекта", deals.dealValue])
    expect(cells("Внедрение CRM")).toEqual(["Nümunə MMC", "Внедрение", expect.stringContaining("12000")])
    // A deal that has no value in the field still has its cell.
    expect(cells("Поддержка на год")).toHaveLength(3)
    expect(changedRow()).toBeNull()
    // On a phone the card keeps its layout and gains what the person added to the table.
    expect(document.querySelector("[data-card-columns]")?.textContent).toBe("Тип проекта: Внедрение")
  })

  it("adds a column, moves it and takes one away — the table follows each step", async () => {
    await openList()
    await click(columnsButton())

    expect(shown()).toEqual(["company", "own:project_type", "value"])
    expect(addable()).toEqual(["stage", "probability", "meddpicc", "offers", "expectedClose", "owner", "createdAt", "stageChangedAt", "code", "own:has_tender", "own:erp_code"])

    await click(button(copy.add, document.querySelector('[data-addable-column="owner"]')!))
    expect(header()[3]).toBe(copy.colOwner)
    expect(cells("Внедрение CRM")[3]).toBe("Лейла Мамедова")
    expect(cells("Поддержка на год")[3]).toBe("—")

    await click(document.querySelector<HTMLButtonElement>(`[data-shown-column="owner"] button[aria-label="${copy.moveUp.replace("{label}", copy.colOwner)}"]`))
    expect(shown()).toEqual(["company", "own:project_type", "owner", "value"])
    expect(header()[2]).toBe(copy.colOwner)

    await click(button(copy.remove, document.querySelector('[data-shown-column="company"]')!))
    expect(header()).toEqual(["Тип проекта", copy.colOwner, deals.dealValue])
    expect(addable()).toContain("company")

    // The search narrows what can be added; what it does not find is said in words.
    await type(document.querySelector<HTMLInputElement>(`[data-columns-addable] input[aria-label="${copy.search}"]`)!, "тенд")
    expect(addable()).toEqual(["own:has_tender"])
    await type(document.querySelector<HTMLInputElement>(`[data-columns-addable] input[aria-label="${copy.search}"]`)!, "бюджет")
    expect(addable()).toEqual([])
    expect(document.querySelector("[data-columns-addable]")?.textContent).toContain(copy.nothingFound)

    await click(button(copy.done))
    expect(document.querySelector("[data-column-chooser]")).toBeNull()
    expect(header()).toHaveLength(3)
  })

  it("«Сохранить в этот вид» writes the columns into the view and leaves its filters alone", async () => {
    await openList()
    await click(columnsButton())
    await click(button(copy.add, document.querySelector('[data-addable-column="owner"]')!))

    expect(changedRow()?.textContent).toContain(views.changedIn.replace("{name}", "Проекты"))
    await click(button(views.saveInto))

    expect(sent).toEqual([{
      method: "PATCH",
      url: "/api/v1/saved-views/v1",
      body: { filters: { tab: "list", sortBy: "name", stageFilter: "all", columns: ["company", "own:project_type", "value", "owner"] } },
    }])
    expect(changedRow()).toBeNull()
    expect(header()).toHaveLength(4)
    expect(stable.toast.success).toHaveBeenCalledWith(views.updatedToast)
  })

  it("«Вернуть как было» puts the view's columns back and sends nothing", async () => {
    await openList()
    await click(columnsButton())
    await click(button(copy.remove, document.querySelector('[data-shown-column="value"]')!))
    expect(header()).toEqual([deals.company, "Тип проекта"])

    await click(button(views.revert))
    expect(header()).toEqual([deals.company, "Тип проекта", deals.dealValue])
    expect(changedRow()).toBeNull()
    expect(sent).toEqual([])
  })

  it("«Сохранить как новый вид» makes a view that holds the columns on the screen", async () => {
    server.views = []
    await openList()
    await click(columnsButton())
    await click(button(copy.add, document.querySelector('[data-addable-column="own:has_tender"]')!))

    // No view is applied: there is nothing to save into, only a new view to make.
    expect(changedRow()?.textContent).toContain(views.changed)
    expect(button(views.saveInto)).toBeUndefined()
    await click(button(views.saveAsNew))
    const name = document.querySelector<HTMLInputElement>(`input[placeholder="${views.namePlaceholder}"]`)!
    await type(name, "С тендером")
    await act(async () => { name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
    await flush()

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: "POST", url: "/api/v1/saved-views", body: { entityType: "deals", name: "С тендером" } })
    expect((sent[0].body.filters as { columns: string[] }).columns).toEqual(["company", "value", "stage", "probability", "meddpicc", "offers", "expectedClose", "own:has_tender"])
    expect(changedRow()).toBeNull()
  })
})

describe("an own field is edited in its cell by whoever may change it", () => {
  beforeEach(() => {
    server.views = [view({ filters: { tab: "list", columns: ["own:has_tender", "own:erp_code"] } })]
  })

  it("a tick in the cell saves that one field of that one deal", async () => {
    await openList()
    await click(row("Внедрение CRM").querySelector('[data-own-cell="has_tender"] button'))

    expect(sent).toEqual([{ method: "PATCH", url: "/api/v1/deals/d1", body: { customFields: { has_tender: true } } }])
  })

  it("a field only an administrator changes is read, with a lock in the header — and has no control", async () => {
    await openList()

    const locked = document.querySelector<HTMLElement>('th[data-list-column="own:erp_code"]')!
    expect(locked.textContent).toContain("Код в учётной системе")
    expect(locked.querySelector(`[title="${copy.lockedCell}"]`)).not.toBeNull()
    const cell = row("Внедрение CRM").querySelector('[data-own-cell="erp_code"]')!
    expect(cell.textContent).toBe("ERP-17")
    expect(cell.querySelector("button, input")).toBeNull()
  })

  it("an administrator gets the control in the same cell", async () => {
    server.ownFields = { ...server.ownFields, mayChangeLocked: true }
    await openList()

    expect(document.querySelector(`th[data-list-column="own:erp_code"] [title="${copy.lockedCell}"]`)).toBeNull()
    expect(row("Внедрение CRM").querySelector('[data-own-cell="erp_code"] button, [data-own-cell="erp_code"] [role="button"]')).not.toBeNull()
  })

  it("a role that may not edit the block reads every own field", async () => {
    server.ownFields = { ...server.ownFields, editable: false }
    await openList()

    expect(row("Внедрение CRM").querySelector('[data-own-cell="has_tender"] button')).toBeNull()
    expect(row("Внедрение CRM").querySelector('[data-own-cell="has_tender"]')?.textContent).toBe("—")
  })

  it("a refusal about an own field is said in the reader's language", async () => {
    server.dealPatch = { status: 403, body: { error: "This field is locked", ownField: { code: "FIELD_LOCKED", field: "has_tender", label: "Тендер" } } }
    await openList()
    await click(row("Внедрение CRM").querySelector('[data-own-cell="has_tender"] button'))

    expect(stable.toast.error).toHaveBeenCalledWith(own.problemLocked.replace("{label}", "Тендер"))
  })
})

describe("a field made from the chooser", () => {
  it("is offered only to who may define fields, and arrives as a column at once", async () => {
    await openList()
    await click(columnsButton())
    expect(button(copy.createOwn)).toBeUndefined()

    await act(async () => { root.unmount() })
    root = createRoot(container)
    server.ownFields = { ...server.ownFields, mayDefine: true }
    await openList()
    await click(columnsButton())
    await click(button(copy.createOwn))
    await type(document.querySelector<HTMLInputElement>("#new-own-field-label")!, "Срок поставки")
    await click(button(copy.createSubmit))

    expect(sent).toEqual([{ method: "POST", url: "/api/v1/custom-fields", body: { entityType: "deal", fieldName: "srok_postavki", fieldLabel: "Срок поставки", fieldType: "text" } }])
    expect(header()).toEqual([deals.company, "Тип проекта", deals.dealValue, "Срок поставки"])
    expect(shown()).toContain("own:srok_postavki")
    expect(document.querySelector("[data-create-own-field]")).toBeNull()
  })
})

describe("the view bar on a list that passes no columns", () => {
  it("is the bar it always was: no «изменено» row, the default view applied once", async () => {
    const applied: string[] = []
    const element = () => createElement(SavedViewBar, {
      entityType: "deals", currentFilters: { search: "" },
      onApply: (v: SavedView) => applied.push(`apply:${v.id}`),
      onDefaultLoad: (v: SavedView) => applied.push(`default:${v.id}`),
    })
    await render(element())
    expect(applied).toEqual(["default:v1"])
    expect(changedRow()).toBeNull()

    // A colleague's shared view is applied, never saved into.
    server.views = [view({ id: "v9", name: "Команда", userId: "u-2", isShared: true, isDefault: false })]
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await render(createElement(SavedViewBar, {
      entityType: "deals", currentFilters: {}, onApply: () => {}, pendingChange: { columns: ["owner"] }, onRevert: () => {},
    }))
    await click(Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.includes("Команда")))
    expect(changedRow()?.textContent).toContain(views.changed)
    expect(button(views.saveInto)).toBeUndefined()
    expect(button(views.saveAsNew)).toBeDefined()
  })
})
