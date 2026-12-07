// @vitest-environment jsdom
/**
 * Grouping and the filter in a column's header on the deals list (owner 2026-12-07, mock «Шаги этапа
 * и группировка», «Давай»). The real page, view bar and filter popover on real React with the Russian
 * copy; the server is `fetch`, answering the list, its groups and a group's deals as the route does.
 *
 * Checked is what the screen asks the server and what it shows: groups with their counts and sums by
 * currency, a group's deals under it, a filter set from a column's header and removed from its chip,
 * and «Сохранить в этот вид» writing the grouping and the filters into the view.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const lf = ru.listFilters as Record<string, string>
const viewsCopy = ru.savedViews as Record<string, string>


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
import { monthKey } from "@/lib/deals/list-filters"
import type { SavedView } from "@/components/saved-view-bar"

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
let asked: URL[]
let sent: Array<{ method: string; url: string; body: Record<string, unknown> }>
let views: SavedView[]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const flush = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve() }) }
const render = async (element: ReturnType<typeof createElement>) => { await act(async () => { root.render(element) }); await flush() }
const button = (text: string, within: ParentNode = document) =>
  Array.from(within.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.replace(/\s+/g, " ").trim() === text)
const click = async (element: Element | null | undefined) => {
  expect(element, "the control to click is on the screen").toBeTruthy()
  await act(async () => { (element as HTMLElement).click() })
  await flush()
}
const choose = async (select: HTMLSelectElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value)
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
  await flush()
}
const typeInto = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const openList = async () => {
  await render(createElement(DealsPage))
  await click(Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === common.list))
}
const lastList = () => [...asked].reverse().find((u) => u.pathname === "/api/v1/deals" && !u.searchParams.has("groupBy") && !u.searchParams.has("inGroup"))!
const rowsText = () => Array.from(document.querySelectorAll<HTMLTableRowElement>("[data-deals-table] tbody tr")).map((tr) =>
  tr.dataset.groupRow !== undefined ? `# ${words(tr.querySelector("button")!)}` : tr.querySelectorAll("td")[1]?.textContent?.trim())
/** What a person reads in an element: its parts with spaces between them. */
const words = (el: Element) => Array.from(el.children).map((c) => c.textContent?.replace(/\s+/g, " ").trim()).filter(Boolean).join(" ")

const OWNER = (d: (typeof DEALS)[number]) => d.assignedTo ?? ""
/** Close dates the grouping by month reads; the list itself does not need them. */
let closes: Record<string, string> = {}
/** While set, the answer to «group by close month» waits for it — the moment the screen is between two groupings. */
let monthGroupsHeld: Promise<void> | null = null
const keyOf = (groupBy: string, d: (typeof DEALS)[number]) =>
  groupBy === "owner" ? OWNER(d)
    : groupBy === "expectedClose" ? monthKey(closes[d.id] ?? null)
      : String((d.customFields as Record<string, unknown>).project_type ?? "")
function answer(url: URL) {
  const cf = url.searchParams.get("cf") ? JSON.parse(url.searchParams.get("cf")!) as Record<string, { values?: string[]; min?: string }> : {}
  let list = DEALS.filter((d) => {
    if (cf.owner?.values && !cf.owner.values.includes(OWNER(d))) return false
    if (cf["own:project_type"]?.values && !cf["own:project_type"].values.includes(String((d.customFields as Record<string, unknown>).project_type ?? ""))) return false
    if (cf.value?.min && d.valueAmount < Number(cf.value.min)) return false
    return true
  })
  const groupBy = url.searchParams.get("groupBy")
  if (groupBy) {
    const keys = [...new Set(list.map((d) => keyOf(groupBy, d)))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    return json({ success: true, data: { groupBy, total: list.length, capped: false, groups: keys.map((key) => {
      const mine = list.filter((d) => keyOf(groupBy, d) === key)
      return { key, label: groupBy === "owner" && key ? "Лейла Мамедова" : null, count: mine.length, sums: [{ currency: "AZN", amount: mine.reduce((n, d) => n + d.valueAmount, 0) }] }
    }) } })
  }
  const inGroup = url.searchParams.get("inGroup")
  if (inGroup) list = list.filter((d) => keyOf(inGroup, d) === url.searchParams.get("groupKey"))
  return json({ success: true, data: { deals: list, total: list.length, page: 1, limit: 50 } })
}

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  asked = []
  sent = []
  views = [view()]
  closes = {}
  monthGroupsHeld = null
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method || "GET").toUpperCase()
    if (method !== "GET") sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : {} })
    if (url.startsWith("/api/v1/pipelines")) {
      return json({ success: true, data: [{ id: "p1", name: "Продажи", isDefault: true, stages: [{ name: "LEAD", displayName: "Новая", color: "#888888" }] }] })
    }
    if (url.startsWith("/api/v1/deals/own-fields")) return json({ success: true, data: { fields: FIELDS, editable: true, mayChangeLocked: false, mayDefine: false } })
    if (url.startsWith("/api/v1/deals?")) {
      const parsed = new URL(url, "http://localhost")
      asked.push(parsed)
      if (parsed.searchParams.get("groupBy") === "expectedClose" && monthGroupsHeld) await monthGroupsHeld
      return answer(parsed)
    }
    if (url.startsWith("/api/v1/saved-views") && method === "GET") return json({ success: true, data: views })
    if (url.startsWith("/api/v1/saved-views/") && method === "PATCH") {
      const id = url.split("/").pop()!
      const patch = JSON.parse(String(init!.body)) as Partial<SavedView>
      views = views.map((v) => (v.id === id ? { ...v, ...patch } as SavedView : v))
      return json({ success: true, data: views.find((v) => v.id === id) })
    }
    return json({ success: true, data: [] })
  }))
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("the deals list grouped and filtered by column", () => {
  it("groups by owner: the server counts, each group shows its deals, a group closes", async () => {
    await openList()
    await choose(document.querySelector<HTMLSelectElement>("#deals-group-by")!, "owner")
    const groupAsk = asked.find((u) => u.searchParams.get("groupBy") === "owner")!
    expect(groupAsk.searchParams.get("view")).toBe("list")
    // Two groups, both open: each read with the group's own value.
    expect(asked.filter((u) => u.searchParams.get("inGroup") === "owner").map((u) => u.searchParams.get("groupKey")).sort()).toEqual(["", "u-7"])
    expect(rowsText()).toEqual([
      "# Лейла Мамедова 1 сделка 12 000 AZN",
      "Внедрение CRM",
      `# ${lf.noOwner} 1 сделка 3 000 AZN`,
      "Поддержка на год",
    ])
    await click(document.querySelector('[data-group-row=""] button'))
    expect(rowsText()).toEqual(["# Лейла Мамедова 1 сделка 12 000 AZN", "Внедрение CRM", `# ${lf.noOwner} 1 сделка 3 000 AZN`])
    // No «show more» for the whole list while it is grouped.
    expect(button(common.loadMore)).toBeUndefined()
  })

  it("a column's header filters it: values with their counts, a chip that takes it off", async () => {
    await openList()
    await click(document.querySelector('[data-column-filter="own:project_type"]'))
    const popover = document.querySelector<HTMLElement>("[data-column-filter-popover]")!
    expect(asked.some((u) => u.searchParams.get("groupBy") === "own:project_type")).toBe(true)
    const options = Array.from(popover.querySelectorAll<HTMLElement>("[data-filter-option]")).map(words)
    expect(options).toEqual(["Внедрение 1", `${lf.notSet} 1`])
    await click(popover.querySelector('[data-filter-option=""] input'))
    await click(popover.querySelector("[data-filter-apply]"))
    expect(JSON.parse(lastList().searchParams.get("cf")!)).toEqual({ "own:project_type": { values: ["Внедрение"] } })
    expect(document.querySelector("[data-filter-chip]")?.textContent).toBe("Тип проекта: Внедрение")
    expect(rowsText()).toEqual(["Внедрение CRM"])

    await click(document.querySelector('[data-filter-chip] button'))
    expect(lastList().searchParams.get("cf")).toBeNull()
    expect(rowsText()).toEqual(["Внедрение CRM", "Поддержка на год"])
  })

  it("an amount is filtered from–to, in the deal's own currency", async () => {
    await openList()
    await click(document.querySelector('[data-column-filter="value"]'))
    const popover = document.querySelector<HTMLElement>("[data-column-filter-popover]")!
    expect(popover.textContent).toContain(lf.noConversion)
    await typeInto(popover.querySelector<HTMLInputElement>("[data-filter-min]")!, "5 000")
    await click(popover.querySelector("[data-filter-apply]"))
    expect(JSON.parse(lastList().searchParams.get("cf")!)).toEqual({ value: { min: "5000" } })
    expect(document.querySelector("[data-filter-chip]")?.textContent?.replace(/\s+/g, " ")).toBe("Стоимость сделки: от 5 000")
  })

  it("«Сохранить в этот вид» writes the grouping and the filters, the columns stay as saved", async () => {
    await openList()
    await choose(document.querySelector<HTMLSelectElement>("#deals-group-by")!, "owner")
    await click(document.querySelector('[data-column-filter="value"]'))
    await typeInto(document.querySelector<HTMLInputElement>("[data-filter-min]")!, "100")
    await click(document.querySelector("[data-filter-apply]"))
    expect(document.querySelector("[data-view-changed]")).not.toBeNull()
    await click(button(viewsCopy.saveInto))
    const patch = sent.find((s) => s.method === "PATCH")!
    expect(patch.body.filters).toEqual({ ...view().filters, groupBy: "owner", columnFilters: { value: { min: "100" } } })
    expect(document.querySelector("[data-view-changed]")).toBeNull()
  })

  /**
   * 2026-12-07, error.log: «RangeError: Invalid time value» on /deals, the page replaced by «Xəta baş verdi».
   * The choice of grouping changes at once and its groups arrive later; in between the owners' groups were
   * drawn under «Месяц закрытия», and an owner's id was read as a month.
   */
  it("switching to the close month while the owners' groups are on screen keeps the page", async () => {
    closes = { d1: "2027-03-15T00:00:00.000Z" }
    const thrown: unknown[] = []
    const onError = (event: ErrorEvent) => { thrown.push(event.error); event.preventDefault() }
    window.addEventListener("error", onError)
    try {
      await openList()
      await choose(document.querySelector<HTMLSelectElement>("#deals-group-by")!, "owner")
      expect(rowsText()[0]).toBe("# Лейла Мамедова 1 сделка 12 000 AZN")

      let release!: () => void
      monthGroupsHeld = new Promise<void>((resolve) => { release = resolve })
      await choose(document.querySelector<HTMLSelectElement>("#deals-group-by")!, "expectedClose")
      // Between the two groupings: the page is there, and no owner is passed off as a month.
      expect(thrown).toEqual([])
      expect(document.querySelector("#deals-group-by")).not.toBeNull()
      expect(rowsText()).toEqual([])

      await act(async () => { release() })
      await flush()
      expect(rowsText()).toEqual([
        "# март 2027 г. 1 сделка 12 000 AZN",
        "Внедрение CRM",
        `# ${lf.noDate} 1 сделка 3 000 AZN`,
        "Поддержка на год",
      ])
      expect(thrown).toEqual([])
    } finally {
      window.removeEventListener("error", onError)
    }
  })

  it("a close month that is not YYYY-MM is named as it is, not a broken page", async () => {
    // A year past 9999 (a typo in the date) is what the server's monthKey turns into «+020270».
    closes = { d1: "+020270-03-15T00:00:00.000Z" }
    expect(monthKey(closes.d1)).toBe("+020270")
    await openList()
    await choose(document.querySelector<HTMLSelectElement>("#deals-group-by")!, "expectedClose")
    expect(rowsText()).toEqual([
      "# +020270 1 сделка 12 000 AZN",
      "Внедрение CRM",
      `# ${lf.noDate} 1 сделка 3 000 AZN`,
      "Поддержка на год",
    ])
  })

  it("a view with a grouping and filters opens grouped and filtered", async () => {
    views = [view({ filters: { tab: "list", groupBy: "owner", columnFilters: { owner: { values: ["u-7"] } } } })]
    await openList()
    const ask = asked.find((u) => u.searchParams.get("groupBy") === "owner")!
    expect(JSON.parse(ask.searchParams.get("cf")!)).toEqual({ owner: { values: ["u-7"] } })
    expect(rowsText()).toEqual(["# Лейла Мамедова 1 сделка 12 000 AZN", "Внедрение CRM"])
  })
})

