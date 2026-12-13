// @vitest-environment jsdom
/**
 * The leads table of chosen columns with the organisation's own fields, and the lead's form
 * (docs/module-plans/own-fields.md, 2026-12-13): the real page, table and form on real React with the
 * Azerbaijani copy; the server is `fetch`. What every such table does is pinned by
 * company-own-fields-ui.test.ts; here — that the board stays as it was, the table keeps its columns until
 * someone chooses and is read page by page, a selection outlives its page, and an edit from a row does not
 * lose what the row does not show.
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
const leadsCopy = az.leads as Record<string, string>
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
vi.mock("@/components/leads/leads-analytics", () => ({ LeadsAnalytics: () => null }))
vi.mock("@/components/leads/late-callbacks-panel", () => ({ LateCallbacksPanel: () => null }))
vi.mock("@/components/leads/lead-browser-call-action", () => ({ LeadBrowserCallAction: () => null }))
vi.mock("@/components/voice-call-queues/voice-call-queue-preview", () => ({ VoiceCallQueuePreview: () => null }))
vi.mock("@/components/lead-convert-dialog", () => ({ LeadConvertDialog: () => null }))
vi.mock("@/components/companies/company-picker", () => ({ CompanyPicker: () => null }))

import LeadsPage from "@/app/(dashboard)/leads/page"
import type { SavedView } from "@/components/saved-view-bar"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const field = (id: string, fieldName: string, fieldLabel: string, fieldType: string, extra: Record<string, unknown> = {}) => ({
  id, fieldName, fieldLabel, fieldType, options: [] as string[], isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 1, ...extra,
})
const FIELDS = [
  field("f1", "object", "Obyekt", "select", { options: ["Mənzil", "Ofis"], isRequired: true }),
  field("f2", "area", "Sahə", "number"),
]
const lead = (id: string, contactName: string, customFields: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id, contactName, companyName: "Alfa MMC", companyId: null, company: null, email: null, phone: "+994501112233", source: "referral", brand: null, category: "vip",
  status: "new", priority: "high", score: 64, scoreDetails: {}, estimatedValue: 1200, pipelineId: null, assignedTo: "u-1", assignedToName: "Sevda",
  createdAt: "2026-11-20T08:00:00.000Z", customFields, ...extra,
})
const ROWS = [lead("l1", "Aygün Əliyeva", { object: "Ofis", area: 4 }), lead("l2", "Bahar Quliyev", {})]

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
/** The page opens on the board; the table is the other view. */
const openList = async () => {
  await render(createElement(LeadsPage))
  expect(asked).toEqual([])
  await click(document.querySelector(`button[title="${common.list}"]`))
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
    if (url === "/api/v1/leads/own-fields") return json({ success: true, data: server.ownFields })
    if (url.startsWith("/api/v1/leads") && method !== "GET") return json(server.write.body, server.write.status)
    if (url.startsWith("/api/v1/leads?")) {
      const q = new URL(url, "http://x").searchParams
      // The board and the counters read the loaded leads, as they always did.
      if (q.get("view") !== "list") return json({ success: true, data: { leads: ROWS, total: 2 } })
      asked.push(q)
      if (q.get("groupBy")) {
        return json({ success: true, data: { groups: [{ key: "u-1", label: "Sevda", count: 2, sums: null }], total: 2, capped: false } })
      }
      return json({ success: true, data: { leads: ROWS, total: 120 } })
    }
    if (/^\/api\/v1\/leads\/l\d$/.test(url)) {
      return json({ success: true, data: { ...ROWS[0], notes: "Zəng axşam", interest: "Ofis sahəsi" } })
    }
    if (url.startsWith("/api/v1/saved-views")) {
      if (method === "GET") return json({ success: true, data: server.views })
      const body = JSON.parse(String(init!.body)) as Partial<SavedView>
      return json({ success: true, data: { id: "v-new", userId: "u-1", entityType: "leads", isDefault: false, isShared: false, ...body } }, method === "POST" ? 201 : 200)
    }
    return json({ success: true, data: [] })
  }))
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("the leads table", () => {
  it("shows the columns it always had; an own field is added by choice and changed in its cell", async () => {
    await openList()
    expect(head()).toEqual([
      leadsCopy.ldmGrade, leadsCopy.colCompany, leadsCopy.colContacts, leadsCopy.colConversion, leadsCopy.colSource, leadsCopy.colCategory, leadsCopy.colStatus,
    ])
    expect(changed()).toBeNull()
    // The e-mail and the phone in one cell, and a number few leads have, offer no filter.
    expect(Array.from(document.querySelectorAll("[data-column-filter]")).map((one) => one.getAttribute("data-column-filter"))).toEqual(["score", "company", "source", "category", "status"])

    await click(document.querySelector("[data-column-chooser-button]"))
    await click(button(copy.add, document.querySelector('[data-addable-column="own:object"]')!))
    expect(head().at(-1)).toBe("Obyekt")
    expect(changed()).not.toBeNull()
    await click(cell("l2", "own:object").querySelector("button"))
    await click(Array.from(document.querySelectorAll("button")).find((one) => text(one) === "Mənzil"))
    expect(sent).toEqual([{ method: "PATCH", url: "/api/v1/leads/l2", body: { customFields: { object: "Mənzil" } } }])
  })

  it("the pills, the source and the order go to the server; another one starts from the first page", async () => {
    await openList()
    expect([lastRead().get("sort"), lastRead().get("page"), lastRead().get("status")]).toEqual(["newest", "1", null])
    await click(document.querySelector(`button[aria-label="${common.nextPage}"]`))
    expect(lastRead().get("page")).toBe("2")
    await click(Array.from(document.querySelectorAll("button")).find((one) => text(one) === `${leadsCopy.statusNew} (2)`))
    expect([lastRead().get("status"), lastRead().get("page")]).toEqual(["new", "1"])
    await type(document.querySelector<HTMLSelectElement>(`select[aria-label="${leadsCopy.filterBySource}"]`)!, "referral")
    await click(document.querySelector('[data-list-column="score"] [data-sort-direction]'))
    expect([lastRead().get("source"), lastRead().get("sort")]).toEqual(["referral", "score_asc"])

    await type(document.querySelector<HTMLSelectElement>("#leads-group-by")!, "assignee")
    expect(Array.from(document.querySelectorAll<HTMLElement>("[data-group-row]")).map((one) => text(one))).toEqual(["Sevda2 lid"])
  })

  it("a bulk action takes everything chosen, in portions the server accepts", async () => {
    const many = Array.from({ length: 130 }, (_, i) => lead(`m${i}`, `Lid ${i}`, {}))
    ROWS.push(...many)
    try {
      await openList()
      await click(document.querySelector(`[data-list-table] thead button[aria-label="${common.selectAllRows}"]`))
      await type(document.querySelector<HTMLSelectElement>(`select[aria-label="${leadsCopy.bulkSetStatus}"]`)!, "contacted")
      expect(sent.map((one) => (one.body.ids as string[]).length)).toEqual([100, 32])
      expect(sent[0]).toMatchObject({ url: "/api/v1/leads/bulk", body: { action: "update_status", value: "contacted" } })
    } finally { ROWS.splice(2) }
  })

  it("a saved view of the old kind applies, a new one brings its columns and filters", async () => {
    const view = (id: string, isDefault: boolean, filtersOf: Record<string, unknown>) => ({ id, name: id, entityType: "leads", userId: "u-1", isDefault, isShared: false, filters: filtersOf }) as unknown as SavedView
    server.views = [view("Köhnə", true, { sortBy: "score_desc", search: "", statusFilter: "new", categoryFilter: "", sourceFilter: "", viewMode: "table", tab: "workspace" }), view("Yeni", false, { sortBy: "own:area:desc", columns: ["own:area", "assignee"], columnFilters: { priority: { values: ["high"] } } })]
    await openList()
    expect([lastRead().get("sort"), lastRead().get("status"), head().length]).toEqual(["score_desc", "new", 7])
    expect(changed()).toBeNull()
    await click(button("Yeni"))
    expect(head()).toEqual(["Sahə", common.assignee])
    expect([lastRead().get("sort"), lastRead().get("cf")]).toEqual(["own:area:desc", JSON.stringify({ priority: { values: ["high"] } })])
    expect(text(document.querySelector("[data-filter-chip]"))).toBe(`${common.priority}: ${leadsCopy.priorityHigh}`)
  })

  it("the form opened from a row keeps what the row does not show, and asks for the required field", async () => {
    await openList()
    await click(row("l2").querySelector(`button[title="${common.edit}"]`))
    const object = document.querySelector<HTMLSelectElement>("#lead-form-own-object")!
    await type(object, "")
    const submit = () => click(document.querySelector('button[type="submit"]'))
    await submit()
    expect(sent).toEqual([])
    expect(document.body.textContent).toContain(own.problemRequired.replace("{label}", "Obyekt"))
    await type(object, "Mənzil")
    await submit()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: "PUT", body: { notes: "Zəng axşam", interest: "Ofis sahəsi", customFields: { object: "Mənzil" } } })
  })
})
