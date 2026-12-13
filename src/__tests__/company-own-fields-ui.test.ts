// @vitest-environment jsdom
/**
 * The organisation's own fields of a company as a person meets them (owner 2026-12-13, mock «Свои
 * поля у компаний» — «Давай»): the companies list as a table of chosen columns, the company's card and
 * its form. The real pages, table, chooser, panel and form on real React with the Azerbaijani copy;
 * the server is `fetch`.
 *
 * What is checked is what the screen does and what it sends: cards stay what the list opens with; the
 * table starts with the own fields; a header sorts and filters on the server; groups are the server's;
 * a cell saves that one field; a view keeps columns, filter, order and the table itself; a form names a
 * missing required field without a request and asks once about a recommended one.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages
const copy = az.listColumns as Record<string, string>
const filters = az.listFilters as Record<string, string>
const views = az.savedViews as Record<string, string>
const own = az.ownFields as Record<string, string>
const companiesCopy = az.companies as Record<string, string>
const common = az.common as Record<string, string>

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u-1", role: "sales" as string, organizationId: "org-1" } }, status: "authenticated" },
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translate = (namespace: string) => actual.createTranslator({ locale: "az", messages: az as never, namespace: (namespace || undefined) as never, onError: () => {} })
  const translators = new Map<string, ReturnType<typeof translate>>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, translate(namespace))
      return translators.get(namespace)!
    },
    useLocale: () => "az",
  }
})
vi.mock("sonner", () => ({ toast: stable.toast }))
vi.mock("@/lib/status-labels", () => ({ useStageLabel: () => (name: string, display?: string) => display || name }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
vi.mock("@/components/info-hint", () => ({ InfoHint: () => null }))
vi.mock("@/components/excel-import-dialog", () => ({ ExcelImportDialog: () => null }))
vi.mock("@/components/companies/voen-field", () => ({ VoenField: () => null }))

import CompaniesPage from "@/app/(dashboard)/companies/page"
import { CompanyForm } from "@/components/company-form"
import { OwnFieldsPanel } from "@/components/custom-fields/own-fields-panel"
import type { SavedView } from "@/components/saved-view-bar"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const field = (id: string, fieldName: string, fieldLabel: string, fieldType: string, extra: Record<string, unknown> = {}) => ({
  id, fieldName, fieldLabel, fieldType, options: [] as string[], isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 1, ...extra,
})
const FIELDS = [
  field("f1", "district", "Rayon", "select", { options: ["Yasamal", "Nizami"], isRequired: true }),
  field("f2", "licence_until", "Lisenziya", "date", { isRecommended: true, description: "Bitəndə satış dayanır." }),
  field("f3", "branches", "Filial sayı", "number"),
  field("f4", "erp_code", "Uçot kodu", "text", { adminOnly: true }),
]
const company = (id: string, name: string, customFields: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id, name, industry: null, status: "active", category: "client", city: "Bakı", country: null, website: null, phone: "+994501112233", email: null, voen: null,
  createdAt: "2026-11-20T08:00:00.000Z", leadStatus: "", leadScore: 0, userCount: 0, customFields, _count: { contacts: 2, deals: 1 }, ...extra,
})
const ROWS = [
  company("c1", "Alfa MMC", { district: "Nizami", licence_until: "2027-03-01", branches: 12, erp_code: "A-1" }),
  company("c2", "Beta MMC", {}, { city: "" }),
]

let container: HTMLDivElement
let root: Root
let sent: Array<{ method: string; url: string; body: Record<string, unknown> }>
let asked: URLSearchParams[]
let server: {
  views: SavedView[]
  ownFields: { fields: typeof FIELDS; editable: boolean; mayChangeLocked: boolean; mayDefine: boolean }
  write: { status: number; body: Record<string, unknown> }
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
const flush = async () => { for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve() }) }
const render = async (element: ReturnType<typeof createElement>) => { await act(async () => { root.render(element) }); await flush() }
const text = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, " ").trim()
const button = (label: string, within: ParentNode = document) =>
  Array.from(within.querySelectorAll<HTMLButtonElement>("button")).find((one) => text(one) === label)
const click = async (element: Element | null | undefined) => {
  expect(element, "the control to click is on the screen").toBeTruthy()
  await act(async () => { (element as HTMLElement).click() })
  await flush()
}
async function type(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
  await flush()
}
const openTable = async () => {
  await render(createElement(CompaniesPage))
  await click(button(copy.viewTable))
}
const head = () => Array.from(document.querySelectorAll<HTMLElement>("[data-list-table] th[data-list-column]")).map((th) => text(th))
const row = (id: string) => document.querySelector<HTMLTableRowElement>(`[data-list-table] tr[data-list-row="${id}"]`)!
const cell = (id: string, column: string) => row(id).querySelector<HTMLElement>(`[data-cell="${column}"]`)!
const changed = () => document.querySelector<HTMLElement>("[data-view-changed]")
/** The last plain read of the list (not of its groups). */
const lastRead = () => asked.filter((q) => !q.has("groupBy") && !q.has("inGroup")).at(-1)!

beforeEach(() => {
  window.localStorage.clear()
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent = []
  asked = []
  stable.session.data.user.role = "sales"
  server = {
    views: [],
    ownFields: { fields: FIELDS, editable: true, mayChangeLocked: false, mayDefine: false },
    write: { status: 200, body: { success: true, data: {} } },
  }
  stable.toast.error.mockClear()
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method || "GET").toUpperCase()
    if (method !== "GET") sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : {} })
    if (url === "/api/v1/companies/own-fields") return json({ success: true, data: server.ownFields })
    if (url.startsWith("/api/v1/companies") && method !== "GET") return json(server.write.body, server.write.status)
    if (url.startsWith("/api/v1/companies?")) {
      const q = new URL(url, "http://x").searchParams
      asked.push(q)
      if (q.get("groupBy")) {
        const groups = q.get("groupBy") === "own:district"
          ? [{ key: "Nizami", label: null, count: 1, sums: null }, { key: "", label: null, count: 1, sums: null }]
          : [{ key: "active", label: null, count: 2, sums: null }]
        return json({ success: true, data: { groupBy: q.get("groupBy"), groups, total: 2, capped: false } })
      }
      const companies = q.has("inGroup") ? ROWS.filter((one) => ((one.customFields.district as string) ?? "") === q.get("groupKey")) : ROWS
      return json({ success: true, data: { companies, total: companies.length, statusCounts: { active: 2 }, allCount: 2, categoryCounts: { client: 2 } } })
    }
    if (url.startsWith("/api/v1/saved-views")) {
      if (method === "GET") return json({ success: true, data: server.views })
      const body = JSON.parse(String(init!.body)) as Partial<SavedView>
      return json({ success: true, data: { id: "v-new", userId: "u-1", entityType: "companies", isDefault: false, isShared: false, ...body } }, method === "POST" ? 201 : 200)
    }
    return json({ success: true, data: [] })
  }))
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("the companies list as a table of chosen columns", () => {
  it("opens as cards, says the own fields under a card, and remembers that the table was chosen", async () => {
    server.views = [{ id: "v1", name: "Köhnə", entityType: "companies", userId: "u-1", isDefault: true, isShared: false, filters: { activeFilter: "active", sortBy: "name_desc", category: "client" } } as unknown as SavedView]
    await render(createElement(CompaniesPage))
    expect(document.querySelector("[data-list-table]")).toBeNull()
    expect(document.querySelectorAll('[data-testid="company-card"]')).toHaveLength(2)
    expect(text(document.querySelector("[data-card-columns]"))).toContain("Rayon: Nizami")
    // A view saved before the table: applied as it was, and nothing asks to be saved.
    expect(lastRead().get("sort")).toBe("name_desc")
    expect(changed()).toBeNull()

    await click(button(copy.viewTable))
    expect(document.querySelector("[data-list-table]")).not.toBeNull()
    await act(async () => { root.unmount() })
    root = createRoot(container)
    server.views = []
    await render(createElement(CompaniesPage))
    expect(document.querySelector("[data-list-table]")).not.toBeNull()
  })

  it("starts with the own fields, then who the company is; a row opens the company's page", async () => {
    await openTable()
    expect(head()).toEqual(["Rayon", "Lisenziya", "Filial sayı", common.status, common.city, common.phone, companiesCopy.tabContacts, companiesCopy.colDeals])
    expect(changed()).toBeNull()
    expect(row("c1").querySelector("a")!.getAttribute("href")).toBe("/companies/c1")
    expect(text(cell("c1", "own:district"))).toBe("Nizami")
    expect(text(cell("c1", "city"))).toBe("Bakı")
    expect(text(cell("c2", "city"))).toBe("—")
    // A day years away names its year; a number nobody entered is not a zero.
    expect(text(cell("c1", "own:licence_until"))).toBe("01.03.2027")
    expect(text(cell("c2", "own:branches"))).toBe("—")
  })

  it("a header sorts on the server, again — the other way, and the list above names that order", async () => {
    await openTable()
    const sortBranches = () => document.querySelector('[data-list-column="own:branches"] [data-sort-direction]')
    await click(sortBranches())
    expect(lastRead().get("sort")).toBe("own:branches:asc")
    await click(sortBranches())
    expect(lastRead().get("sort")).toBe("own:branches:desc")
    const choice = Array.from(document.querySelectorAll<HTMLSelectElement>("select")).find((one) => one.value === "own:branches:desc")!
    expect(choice.selectedOptions[0].textContent).toBe("Filial sayı ↓")
    // Put back: the order and the question both go.
    expect(changed()).not.toBeNull()
    await click(button(views.revert))
    expect(lastRead().get("sort")).toBe("name_asc")
    expect(changed()).toBeNull()
  })

  it("a header filters by the values the server counts; the chip says it and takes it off", async () => {
    await openTable()
    await click(document.querySelector('[data-column-filter="own:district"]'))
    expect(asked.at(-1)!.get("groupBy")).toBe("own:district")
    const options = Array.from(document.querySelectorAll<HTMLElement>("[data-filter-option]"))
    expect(options.map((one) => text(one))).toEqual(["Nizami1", `${filters.notSet}1`])
    await act(async () => { options[1].querySelector("input")!.click() })
    await click(document.querySelector("[data-filter-apply]"))
    expect(JSON.parse(lastRead().get("cf")!)).toEqual({ "own:district": { values: ["Nizami"] } })
    expect(text(document.querySelector("[data-filter-chip]"))).toBe("Rayon: Nizami")

    // The cards are not narrowed by the table's filters.
    await click(button(copy.viewCards))
    expect(lastRead().has("cf")).toBe(false)
    await click(button(copy.viewTable))
    expect(lastRead().has("cf")).toBe(true)
    await click(document.querySelector("[data-filter-chip] button"))
    expect(lastRead().has("cf")).toBe(false)
  })

  it("groups are read from the server with their companies; «not set» is said in words", async () => {
    await openTable()
    await type(document.querySelector<HTMLSelectElement>("#companies-group-by")!, "own:district")
    const groups = Array.from(document.querySelectorAll<HTMLElement>("[data-group-row]")).map((one) => text(one))
    expect(groups).toEqual(["Nizami1 şirkət", `${filters.notSet}1 şirkət`])
    expect(asked.filter((q) => q.has("inGroup")).map((q) => q.get("groupKey"))).toEqual(["Nizami", ""])
    expect(row("c2")).not.toBeNull()
  })

  it("a cell saves that one field of that one company; a locked one is only read", async () => {
    await openTable()
    await click(document.querySelector("[data-column-chooser-button]"))
    await click(button(copy.add, document.querySelector('[data-addable-column="own:erp_code"]')!))
    expect(text(cell("c1", "own:erp_code"))).toBe("A-1")
    expect(cell("c1", "own:erp_code").querySelector("button, input")).toBeNull()
    expect(document.querySelector(`th[data-list-column="own:erp_code"] [title="${copy.lockedCell}"]`)).not.toBeNull()

    await click(cell("c1", "own:district").querySelector("button"))
    await click(Array.from(document.querySelectorAll("button")).find((one) => text(one) === "Yasamal"))
    expect(sent).toEqual([{ method: "PATCH", url: "/api/v1/companies/c1", body: { customFields: { district: "Yasamal" } } }])

    // The server's refusal is said in the reader's language.
    server.write = { status: 400, body: { error: "x", ownField: { code: "REQUIRED_FIELD", field: "district", label: "Rayon" } } }
    await click(cell("c1", "own:district").querySelector("button"))
    await click(Array.from(document.querySelectorAll("button")).find((one) => text(one) === "Yasamal"))
    expect(stable.toast.error).toHaveBeenCalledWith(own.problemRequired.replace("{label}", "Rayon"))
  })

  it("a role that only reads companies gets no control in the table", async () => {
    stable.session.data.user.role = "viewer"
    await openTable()
    expect(row("c1").querySelectorAll("td button")).toHaveLength(1) // the row's own tick
    expect(text(cell("c1", "own:district"))).toBe("Nizami")
  })

  it("a new view keeps the columns, the filter, the order and that it is a table; applying one brings them back", async () => {
    await openTable()
    await click(document.querySelector('[data-list-column="city"] [data-sort-direction]'))
    await click(document.querySelector("[data-column-chooser-button]"))
    await click(button(copy.remove, document.querySelector('[data-shown-column="own:licence_until"]')!))
    await click(button(views.saveAsNew, changed()!))
    await type(document.querySelector<HTMLInputElement>(`input[placeholder="${views.namePlaceholder}"]`)!, "Rayonlar")
    await click(document.querySelector(`input[placeholder="${views.namePlaceholder}"]`)!.parentElement!.querySelector("button"))
    expect(changed()).toBeNull()
    const saved = sent.find((one) => one.url === "/api/v1/saved-views")!.body as { name: string; filters: Record<string, unknown> }
    expect(saved).toMatchObject({
      name: "Rayonlar",
      filters: { mode: "table", sortBy: "city_asc", category: "client", columns: ["own:district", "own:branches", "status", "city", "phone", "contacts", "deals"] },
    })

    await act(async () => { root.unmount() })
    root = createRoot(container)
    window.localStorage.clear()
    server.views = [{ ...saved, id: "v2", entityType: "companies", userId: "u-1", isDefault: true, isShared: false, filters: { ...saved.filters, columnFilters: { "own:branches": { min: "5" } } } } as unknown as SavedView]
    await render(createElement(CompaniesPage))
    expect(head()).toEqual(["Rayon", "Filial sayı", common.status, common.city, common.phone, companiesCopy.tabContacts, companiesCopy.colDeals])
    expect(lastRead().get("sort")).toBe("city_asc")
    expect(JSON.parse(lastRead().get("cf")!)).toEqual({ "own:branches": { min: "5" } })
    expect(changed()).toBeNull()
  })
})

describe("the company form asks for the organisation's own fields", () => {
  const onSaved = vi.fn()
  const openForm = (initialData?: Record<string, unknown>) =>
    render(createElement(CompanyForm, { open: true, onOpenChange: vi.fn(), onSaved, orgId: "org-1", initialData: initialData as never }))
  const submit = () => click(Array.from(document.querySelectorAll("button")).find((one) => one.getAttribute("type") === "submit"))
  const input = (name: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>(`#company-form-own-${name}`)!
  beforeEach(() => onSaved.mockClear())

  it("names a missing required field without a request, asks once about a recommended one, then sends both", async () => {
    await openForm()
    await type(document.querySelector<HTMLInputElement>("#name")!, "Yeni MMC")
    await submit()
    expect(sent).toEqual([])
    expect(document.body.textContent).toContain(own.problemRequired.replace("{label}", "Rayon"))

    await type(input("district"), "Yasamal")
    await submit()
    expect(sent).toEqual([])
    expect(text(document.querySelector("[data-own-worth-warning]"))).toContain("Bitəndə satış dayanır.")
    await click(document.querySelector("[data-own-worth-save]"))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: "POST", url: "/api/v1/companies", body: { name: "Yeni MMC", customFields: { district: "Yasamal", licence_until: null, branches: null } } })
    // A field only an administrator changes is not this person's to send.
    expect(sent[0].body.customFields).not.toHaveProperty("erp_code")
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it("the server's refusal about a field is said at the top, in the person's language", async () => {
    server.write = { status: 403, body: { error: "Forbidden", ownField: { code: "FIELD_LOCKED", field: "branches", label: "Filial sayı" } } }
    await openForm({ id: "c1", name: "Alfa MMC", customFields: ROWS[0].customFields })
    await submit()
    expect(sent[0]).toMatchObject({ method: "PUT", url: "/api/v1/companies/c1" })
    expect(document.body.textContent).toContain(own.problemLocked.replace("{label}", "Filial sayı"))
    expect(onSaved).not.toHaveBeenCalled()
  })

  it("an organisation without own fields gets the form it always had", async () => {
    server.ownFields = { ...server.ownFields, fields: [] }
    await openForm()
    expect(document.querySelector("[data-own-fields-form]")).toBeNull()
    await type(document.querySelector<HTMLInputElement>("#name")!, "Sadə MMC")
    await submit()
    expect(sent[0].body).not.toHaveProperty("customFields")
  })
})

describe("the block on a company's card", () => {
  it("without fields it says what they are for a company, and leads to where they are made", async () => {
    await render(createElement(OwnFieldsPanel, {
      record: "company", fields: [], editable: true, mayChangeLocked: true, mayDefine: true, values: {}, canWrite: true, idPrefix: "p", save: vi.fn(), onSaved: vi.fn(),
    }))
    expect(document.body.textContent).toContain(own.emptyTitleCompany)
    expect(document.querySelector("a")!.getAttribute("href")).toBe("/settings/custom-fields")
  })
})
