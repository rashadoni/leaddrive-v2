// @vitest-environment jsdom
/**
 * The contacts list as a table of chosen columns with the organisation's own fields, the contact's form
 * and its card (docs/module-plans/own-fields.md, 2026-12-13): the real page, table, form and card on real
 * React with the Azerbaijani copy; the server is `fetch`. What every such table does is pinned by
 * company-own-fields-ui.test.ts; here — that contacts keep the table they always had until someone
 * chooses, page by page, and that an edit from the list does not lose what the row does not show.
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
const contactsCopy = az.contacts as Record<string, string>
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
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
vi.mock("@/components/info-hint", () => ({ InfoHint: () => null }))
vi.mock("@/components/excel-import-dialog", () => ({ ExcelImportDialog: () => null }))
vi.mock("@/components/companies/company-picker", () => ({ CompanyPicker: () => null }))

import ContactsPage from "@/app/(dashboard)/contacts/page"
import { OwnFieldsCard, useOwnFieldsAccess } from "@/components/custom-fields/own-fields-card"
import type { SavedView } from "@/components/saved-view-bar"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const field = (id: string, fieldName: string, fieldLabel: string, fieldType: string, extra: Record<string, unknown> = {}) => ({
  id, fieldName, fieldLabel, fieldType, options: [] as string[], isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 1, ...extra,
})
const FIELDS = [
  field("f1", "speciality", "İxtisas", "select", { options: ["Terapevt", "Kardioloq"], isRequired: true }),
  field("f2", "visits", "Vizit sayı", "number"),
]
const contact = (id: string, fullName: string, customFields: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id, fullName, email: null, phone: "+994501112233", position: null, source: "referral", brand: null, category: "vip", companyId: "co", isActive: true,
  portalAccessEnabled: false, engagementScore: 10, createdAt: "2026-11-20T08:00:00.000Z", company: { id: "co", name: "Alfa MMC" }, customFields, ...extra,
})
const ROWS = [contact("p1", "Aygün Əliyeva", { speciality: "Kardioloq", visits: 4 }), contact("p2", "Bahar Quliyev", {})]
const stats = { total: 2, active: 2, withEmail: 0, withPhone: 2, hot: 0, warm: 0, cold: 2 }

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
const openList = () => render(createElement(ContactsPage))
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
    if (url === "/api/v1/contacts/own-fields") return json({ success: true, data: server.ownFields })
    if (url.startsWith("/api/v1/contacts") && method !== "GET") return json(server.write.body, server.write.status)
    if (url.startsWith("/api/v1/contacts?")) {
      const q = new URL(url, "http://x").searchParams
      asked.push(q)
      if (q.get("groupBy")) {
        return json({ success: true, data: { groups: [{ key: "co", label: "Alfa MMC", count: 2, sums: null }], total: 2, capped: false } })
      }
      return json({ success: true, data: { contacts: ROWS, total: 45, stats } })
    }
    if (/^\/api\/v1\/contacts\/p\d$/.test(url)) {
      return json({ success: true, data: { ...ROWS[0], portalAccessEnabled: true, preferredLanguage: "ru" } })
    }
    if (url.startsWith("/api/v1/saved-views")) {
      if (method === "GET") return json({ success: true, data: server.views })
      const body = JSON.parse(String(init!.body)) as Partial<SavedView>
      return json({ success: true, data: { id: "v-new", userId: "u-1", entityType: "contacts", isDefault: false, isShared: false, ...body } }, method === "POST" ? 201 : 200)
    }
    return json({ success: true, data: [] })
  }))
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("the contacts list", () => {
  it("shows the columns it always had; an own field is added by choice and changed in its cell", async () => {
    await openList()
    expect(head()).toEqual([
      contactsCopy.colCompany, contactsCopy.colEmail, contactsCopy.colPhone, contactsCopy.colSource, common.category, common.score, contactsCopy.colStatus, contactsCopy.colPortal,
    ])
    expect(changed()).toBeNull()

    await click(document.querySelector("[data-column-chooser-button]"))
    await click(button(copy.add, document.querySelector('[data-addable-column="own:speciality"]')!))
    expect(head().at(-1)).toBe("İxtisas")
    expect(changed()).not.toBeNull()
    await click(cell("p2", "own:speciality").querySelector("button"))
    await click(Array.from(document.querySelectorAll("button")).find((one) => text(one) === "Terapevt"))
    expect(sent).toEqual([{ method: "PATCH", url: "/api/v1/contacts/p2", body: { customFields: { speciality: "Terapevt" } } }])
  })

  it("turns pages on the server; another order or filter starts from the first; groups have no pages", async () => {
    await openList()
    await click(document.querySelector(`button[aria-label="${common.nextPage}"]`))
    expect(lastRead().get("page")).toBe("2")
    await click(document.querySelector('[data-list-column="score"] [data-sort-direction]'))
    expect([lastRead().get("sort"), lastRead().get("page")]).toEqual(["score_asc", "1"])

    await type(document.querySelector<HTMLSelectElement>("#contacts-group-by")!, "company")
    expect(Array.from(document.querySelectorAll<HTMLElement>("[data-group-row]")).map((one) => text(one))).toEqual(["Alfa MMC2 kontakt"])
    expect(document.querySelector(`button[aria-label="${common.nextPage}"]`)).toBeNull()
  })

  it("a saved view brings its columns, filter and order; the old kind of view still applies", async () => {
    server.views = [{ id: "v", name: "V", entityType: "contacts", userId: "u-1", isDefault: true, isShared: false, filters: { sortBy: "own:visits:desc", search: "", categoryFilter: "vip", columns: ["own:visits", "phone"], columnFilters: { status: { values: ["true"] } } } } as unknown as SavedView]
    await openList()
    expect(head()).toEqual(["Vizit sayı", contactsCopy.colPhone])
    expect([lastRead().get("sort"), lastRead().get("category"), lastRead().get("cf")]).toEqual(["own:visits:desc", "vip", JSON.stringify({ status: { values: ["true"] } })])
    expect(text(document.querySelector("[data-filter-chip]"))).toBe(`${contactsCopy.colStatus}: ${common.active}`)
    expect(changed()).toBeNull()
  })

  it("the form opened from the list keeps what the row does not show, and asks for the required field", async () => {
    await openList()
    await click(row("p2").querySelector(`button[title="${common.edit}"]`))
    const speciality = document.querySelector<HTMLSelectElement>("#contact-form-own-speciality")!
    await type(speciality, "")
    const submit = () => click(Array.from(document.querySelectorAll("button")).find((one) => one.getAttribute("type") === "submit"))
    await submit()
    expect(sent).toEqual([])
    expect(document.body.textContent).toContain(own.problemRequired.replace("{label}", "İxtisas"))
    await type(speciality, "Terapevt")
    await submit()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: "PUT", body: { portalAccessEnabled: true, preferredLanguage: "ru", customFields: { speciality: "Terapevt" } } })
  })
})

describe("the block on a contact's card", () => {
  const Card = ({ canWrite }: { canWrite: boolean }) => createElement(OwnFieldsCard, {
    access: useOwnFieldsAccess("/api/v1/contacts", undefined), record: "contact", api: "/api/v1/contacts", recordId: "p1",
    values: ROWS[0].customFields, canWrite, orgId: undefined, onSaved: vi.fn(),
  })

  it("is not drawn for who can neither see nor make a field, and tells the maker what it is for", async () => {
    server.ownFields = { ...server.ownFields, fields: [] }
    await render(createElement(Card, { canWrite: true }))
    expect(container.innerHTML).toBe("")
    await act(async () => { root.unmount() })
    root = createRoot(container)
    server.ownFields = { ...server.ownFields, mayDefine: true }
    await render(createElement(Card, { canWrite: true }))
    expect(container.textContent).toContain(own.emptyTitleContact)
  })

  it("saves the block by a PATCH of the contact; a reader only reads", async () => {
    await render(createElement(Card, { canWrite: true }))
    await click(button(own.edit))
    await type(document.querySelector<HTMLInputElement>("#contact-own-visits")!, "5")
    await click(button(own.save))
    expect(sent).toEqual([{ method: "PATCH", url: "/api/v1/contacts/p1", body: { customFields: { speciality: "Kardioloq", visits: "5" } } }])
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await render(createElement(Card, { canWrite: false }))
    expect(button(own.edit)).toBeUndefined()
  })
})
