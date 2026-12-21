// @vitest-environment jsdom

/**
 * What an empty list shows a new company (owner 2026-12-21, mock `docs/mockups/menu-setup-davinci` — «Давай»):
 * what a record of the list is, one button that makes the first one, and example records marked as examples —
 * instead of four zeros and «nothing found». The examples are a drawing: nothing asks the server for them, and a
 * search that found nothing keeps its own words. The real component and the real contacts page on React in jsdom.
 */
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  session: { user: { id: "synthetic-user", organizationId: "synthetic-org", role: "admin" } },
  total: 0,
}))

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: state.session, status: "authenticated" }) }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
// one translator per namespace, the same on every render: the pages key their loading on it
const translators = vi.hoisted(() => new Map<string, (key: string, values?: Record<string, unknown>) => string>())
vi.mock("next-intl", () => ({
  useTranslations: (namespace = "") => {
    if (!translators.has(namespace)) {
      translators.set(namespace, (key, values) => `${namespace}.${key}${values ? `:${JSON.stringify(values)}` : ""}`)
    }
    return translators.get(namespace)!
  },
  useLocale: () => "en",
}))
vi.mock("@/lib/status-labels", () => ({ useCategoryLabel: () => (value: string) => value }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/components/excel-import-dialog", () => ({
  ExcelImportDialog: ({ open }: { open: boolean }) => (open ? createElement("div", { "data-testid": "import-open" }) : null),
}))
vi.mock("@/components/contact-form", () => ({
  ContactForm: ({ open }: { open: boolean }) => (open ? createElement("div", { "data-testid": "form-open" }) : null),
}))
vi.mock("@/components/delete-confirm-dialog", () => ({ DeleteConfirmDialog: () => null }))
vi.mock("@/components/tasks/inline-tasks-table", () => ({
  InlineTitleCell: ({ value }: { value: string }) => createElement("span", null, value),
  InlineTextCell: () => null,
  InlineSelectCell: () => null,
  InlineBooleanCell: () => null,
  InlineCustomFieldCell: () => null,
  InlineDateCell: () => null,
}))
vi.mock("@/components/entity-bulk-bar", () => ({ EntityBulkBar: () => null }))
vi.mock("@/components/saved-view-bar", () => ({ SavedViewBar: () => null }))
vi.mock("@/components/info-hint", () => ({ InfoHint: () => null }))
vi.mock("@/components/page-description", () => ({ PageDescription: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
vi.mock("@/components/color-stat-card", () => ({
  ColorStatCard: ({ label, value }: { label: string; value: ReactNode }) => createElement("div", { "data-testid": "stat" }, `${label}=${value}`),
}))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/page-header", () => ({
  PageHeader: ({ title, actions }: { title: ReactNode; actions?: ReactNode }) => createElement("header", null, title, actions),
}))

import ContactsPage from "@/app/(dashboard)/contacts/page"
import { ListFirstLook, type FirstLookExample } from "@/components/list-first-look"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const fetchMock = vi.fn<typeof fetch>()
let container: HTMLDivElement
let root: Root

function respond(url: string): Response {
  const u = new URL(url, "http://localhost")
  let body: unknown
  if (u.pathname === "/api/v1/contacts/own-fields") body = { success: true, data: { fields: [] } }
  else {
    // a search finds nothing; without one the organisation has `state.total` contacts
    const searched = Boolean(u.searchParams.get("search"))
    const rows = searched ? [] : Array.from({ length: state.total }, (_, index) => ({
      id: `c${index}`, fullName: `Synthetic ${index}`, email: null, phone: null, position: null, source: null, brand: null,
      category: null, companyId: null, isActive: true, portalAccessEnabled: false, company: null, engagementScore: 0,
    }))
    body = { success: true, data: { contacts: rows, total: rows.length, page: 1, limit: 20, stats: { total: state.total, active: 0, withEmail: 0, withPhone: 0, hot: 0, warm: 0, cold: 0 } } }
  }
  return { ok: true, status: 200, json: async () => body } as Response
}

const $ = (selector: string) => container.querySelector<HTMLElement>(selector)
const $$ = (selector: string) => [...container.querySelectorAll<HTMLElement>(selector)]
async function flush() {
  for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(400) })
}
function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

beforeEach(() => {
  vi.useFakeTimers()
  state.total = 0
  window.localStorage.clear()
  fetchMock.mockReset().mockImplementation(async (input) => respond(String(input)))
  vi.stubGlobal("fetch", fetchMock)
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const EXAMPLES: FirstLookExample[] = [
  { name: "«Example One» LLC", about: "what is sold", figure: "4 800 ₼", when: "12.01.2027", state: "Proposal", progress: 3 },
  { name: "Example Two", about: "another thing", figure: "1 200 ₼", state: "New", progress: 1 },
  { name: "Example Three", about: "a third thing" },
]

describe("the first look of an empty list", () => {
  async function show(props: Partial<Parameters<typeof ListFirstLook>[0]> = {}) {
    const added = vi.fn()
    await act(async () => root.render(createElement(ListFirstLook, {
      list: "things", title: "Your things will be here", text: "What a thing is.", primary: { label: "Add the first thing", onClick: added }, examples: EXAMPLES, ...props,
    })))
    return added
  }

  it("says what the list is, offers one way to start it and shows examples marked as examples", async () => {
    const added = await show()
    expect($("h2")!.textContent).toBe("Your things will be here")
    expect(container.textContent).toContain("What a thing is.")
    const rows = $$("[data-testid='first-look-examples'] li")
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("«Example One» LLC"), expect.stringContaining("Example Two"), expect.stringContaining("Example Three"),
    ])
    // every example row says it is one
    for (const row of rows) expect(row.textContent).toContain("firstLook.sample")
    expect(rows[0].textContent).toContain("4 800 ₼")
    // an example is not a record: it opens nothing
    expect($("[data-testid='list-first-look'] a")).toBeNull()
    expect($$("[data-testid='list-first-look'] button").map((button) => button.getAttribute("data-testid"))).toEqual(["first-look-add", "first-look-toggle"])
    await act(async () => $("[data-testid='first-look-add']")!.click())
    expect(added).toHaveBeenCalledTimes(1)
  })

  it("a person who may not create a record is told what the list is and offered nothing", async () => {
    await show({ primary: undefined })
    expect($("[data-testid='first-look-add']")).toBeNull()
    expect($("h2")!.textContent).toBe("Your things will be here")
  })

  it("the examples can be put away, and stay away for this list in this browser", async () => {
    await show()
    await act(async () => $("[data-testid='first-look-toggle']")!.click())
    expect($("[data-testid='first-look-examples']")).toBeNull()
    expect($("[data-testid='first-look-toggle']")!.textContent).toBe("firstLook.show")
    // the title and the button stay: only the examples go
    expect($("[data-testid='first-look-add']")).not.toBeNull()

    await act(async () => root.unmount())
    root = createRoot(container)
    await show()
    expect($("[data-testid='first-look-examples']")).toBeNull()
    // another list has its examples
    await act(async () => root.unmount())
    root = createRoot(container)
    await show({ list: "other-things" })
    expect($("[data-testid='first-look-examples']")).not.toBeNull()
  })
})

describe("the contacts list of a company with no contacts", () => {
  async function open() {
    await act(async () => root.render(createElement(ContactsPage)))
    await flush()
  }

  it("shows the first look instead of zeros and «nothing found», with the contact form and the import a press away", async () => {
    await open()
    const look = $("[data-testid='list-first-look']")!
    expect(look.getAttribute("data-list")).toBe("contacts")
    expect(look.textContent).toContain("firstLook.contacts.title")
    expect($$("[data-testid='first-look-examples'] li")).toHaveLength(3)
    // the four zero counters and the empty table are not drawn
    expect($$("[data-testid='stat']")).toHaveLength(0)
    expect(container.textContent).not.toContain("contacts.noContacts")
    expect($("table")).toBeNull()

    await act(async () => $("[data-testid='first-look-add']")!.click())
    expect($("[data-testid='form-open']")).not.toBeNull()
    await act(async () => $("[data-testid='first-look-second']")!.click())
    expect($("[data-testid='import-open']")).not.toBeNull()
    // the examples came from the screen: the server was asked for the list, never for examples
    const asked = fetchMock.mock.calls.map(([input]) => new URL(String(input), "http://localhost").pathname)
    expect(new Set(asked)).toEqual(new Set(["/api/v1/contacts", "/api/v1/contacts/own-fields"]))
  })

  it("a company that has contacts sees its list, and a search that finds nothing says so in its own words", async () => {
    state.total = 2
    await open()
    expect($("[data-testid='list-first-look']")).toBeNull()
    expect($$("[data-testid='stat']").length).toBeGreaterThan(0)
    expect(container.textContent).toContain("Synthetic 0")

    const search = $("input[type='search'], input[placeholder]") as HTMLInputElement
    await act(async () => typeInto(search, "nobody"))
    await flush()
    expect(container.textContent).not.toContain("Synthetic 0")
    expect($("[data-testid='list-first-look']")).toBeNull()
    expect(container.textContent).toContain("contacts.noResults")
  })
})
