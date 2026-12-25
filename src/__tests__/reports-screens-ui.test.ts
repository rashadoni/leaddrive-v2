// @vitest-environment jsdom
// «Hesabatlar» and the report builder on screen (owner 2026-12-25, «Исправь»): each currency apart, a chart of real
// months, statuses under their own names; a saved report that is still there after a reload, opens as it was saved, and
// whose mailing can be switched off. The figures themselves — saved-reports-postgres.test.ts.
import { act, createElement, type ComponentType, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const messages = (await import("../../messages/az.json")).default
  const translators = new Map<string, unknown>()
  return {
    ...actual,
    useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u", organizationId: "org", role: "admin" } }, status: "authenticated" }) }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/reports" }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
vi.mock("@/components/info-hint", () => ({ InfoHint: () => null }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const months = (won: Record<string, number>, expected: Record<string, number>) =>
  Array.from({ length: 11 }, (_, index) => `2027-${String(index + 1).padStart(2, "0")}`).map((month) => ({ month, won: won[month] ?? 0, expected: expected[month] ?? 0 }))
const page = {
  overview: { companies: 2, contacts: 1, deals: 8, leads: 9, newLeads: 4, tasks: 5, tickets: 3, openTickets: 2, overdueTasks: 0 },
  sales: {
    currentMonth: "2027-06",
    byCurrency: [
      { currency: "AZN", won: { amount: 3570, count: 3, average: 1190 }, open: { amount: 1400, count: 2 }, months: months({ "2027-05": 3000 }, { "2027-07": 500 }), undatedWon: 1, unplacedOpen: 2 },
      { currency: "USD", won: { amount: 9000, count: 1, average: 9000 }, open: { amount: 200, count: 1 }, months: months({ "2027-06": 9000 }, {}), undatedWon: 0, unplacedOpen: 0 },
    ],
    topClients: [{ companyId: "c-nur", name: "Nur", currency: "AZN", amount: 3000 }],
    activeContracts: { count: 1, byCurrency: [{ currency: "AZN", amount: 1200 }] },
  },
  pipeline: { stages: [{ stage: "WON", count: 4, amounts: [{ currency: "AZN", amount: 3570 }, { currency: "USD", amount: 9000 }] }] },
  tasks: { total: 5, byStatus: [{ status: "done", count: 2 }], completionRate: 50, overdue: 0 },
  tickets: { total: 3, byStatus: [{ status: "open", count: 1 }, { status: "waiting", count: 1 }, { status: "closed", count: 1 }], resolutionRate: 33, open: 2 },
  leads: { total: 9, byStatus: [], conversionRate: 0 }, leadFunnel: [], contracts: { total: 2 },
}

const stored = {
  id: "r1", name: "İyun", createdAt: "2027-06-01T08:00:00.000Z", scheduleFreq: "daily", scheduleEmails: ["boss@example.test"], scheduleProblem: null, lastRunAt: null, mailing: "on",
  config: { entity: "leads", columns: ["contactName", "score"], filters: [{ id: "f", field: "source", operator: "eq", value: "web" }], groupBy: "", sortBy: "", sortOrder: "desc", chartType: "table" },
}

let root: Root
let host: HTMLElement
let calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }>
let refused = false
const text = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ")
const button = (label: string) => [...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === label || node.getAttribute("aria-label") === label)!
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(700) })
const press = async (node: HTMLElement) => { await act(async () => { node.click() }); await settle() }
async function open(component: ComponentType) {
  await act(async () => { root.render(createElement(component) as ReactNode) })
  await settle()
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  calls = []
  refused = false
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ url, method: init?.method ?? "GET", body })
    if (url === "/api/v1/reports") return Response.json({ success: true, data: page })
    if (url.includes("/preview")) {
      return refused ? Response.json({ code: "FIELD_HIDDEN", field: "score" }, { status: 403 })
        : Response.json({ columns: [{ key: "contactName", type: "string" }, { key: "score", type: "number" }], rows: [{ contactName: "Aysel", score: 70 }], total: 1, grouped: false })
    }
    if (url.includes("/sections")) return Response.json({ sections: [{ entity: "deals", hidden: ["probability"], own: [{ name: "own:city", label: "Şəhər", type: "string", values: ["Bakı", "Gəncə"], yesNo: false }] }, { entity: "leads", hidden: [], own: [] }, { entity: "invoices", hidden: [], own: [] }] })
    if (init?.method === "DELETE") return Response.json({ success: true })
    if (init?.method === "POST") return Response.json({ success: true, data: { ...stored, mailing: body.scheduleFreq ? "on" : "off", scheduleFreq: body.scheduleFreq } })
    return Response.json({ success: true, data: [stored] })
  }))
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  host.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("«Hesabatlar»", () => {
  it("shows each currency apart, real months and the statuses' own names", async () => {
    await open((await import("@/app/(dashboard)/reports/sales/page")).default)
    expect(text()).toContain("3,570 ₼")
    expect(text()).toContain("9,000 $")
    expect(text()).not.toContain("12,570")
    const bars = () => [...document.querySelectorAll<HTMLElement>("[data-month]")]
    expect(bars()).toHaveLength(11)
    expect(bars().find((bar) => bar.dataset.month === "2027-05")!.title).toContain("Qazanılıb: 3,000 ₼")
    expect(bars().find((bar) => bar.dataset.month === "2027-07")!.title).toContain("Gözlənilir: 500 ₼")
    expect(text()).toContain("Gözlənilir: 500 ₼")
    expect(text()).toContain("1 qazanılmış sövdələşmənin qazanılma tarixi yoxdur")
    expect(text()).toContain("2 açıq sövdələşmənin bağlanma tarixi yoxdur")
    await press(button("USD"))
    expect(bars().find((bar) => bar.dataset.month === "2027-06")!.title).toContain("9,000 $")
    expect(text()).toMatch(/Açıq1/)
    expect(text()).toMatch(/Gözləyir1/)
    expect(document.querySelector('a[href="/companies/c-nur"]')).not.toBeNull()
  })
})

describe("the report builder as a table", () => {
  const builder = async () => { const { BuilderTable } = await import("@/components/reports/builder-table"); return () => createElement(BuilderTable, { onBack: () => {} }) }

  it("lists saved reports, opens one as it was saved, and switches its mailing off", async () => {
    await open(await builder())
    expect(text()).toContain("E-poçtla göndərilir, ilk məktub səhər gedəcək")
    await press([...document.querySelectorAll("button")].find((node) => node.textContent?.includes("İyun"))!)
    expect(calls.filter((call) => call.url.includes("/preview")).at(-1)!.body).toMatchObject({ entity: "leads", columns: ["contactName", "score"], filters: [{ field: "source", value: "web" }] })
    expect(text()).toContain("Aysel")
    await press(button("Hesabatı saxla"))
    const frequency = document.querySelector<HTMLSelectElement>("#schedule-freq")!
    expect(frequency.value).toBe("daily")
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(frequency, "")
      frequency.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await press(button("Yenilə"))
    expect(calls.find((call) => call.method === "POST" && call.url === "/api/v1/reports/builder")!.body).toMatchObject({ id: "r1", scheduleFreq: null })
    expect(text()).not.toContain("E-poçtla göndərilir")
  })

  it("asks the server to group what a chart shows, and says why a report is refused", async () => {
    await open(await builder())
    refused = true
    await press(button("Sütun qrafik"))
    expect(calls.filter((call) => call.url.includes("/preview")).at(-1)!.body).toMatchObject({ groupBy: "name", sortBy: "valueAmount", sortOrder: "desc" })
    expect(text()).toContain("sahəsi rolunuz üçün gizlidir")
  })
})

describe("the builder's sections and the company's own fields", () => {
  const choose = async (node: Element, value: string) => {
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(node, value); node.dispatchEvent(new Event("change", { bubbles: true })) })
    await settle()
  }
  it("offers what is open, groups it, and filters by a choice instead of a typed code", async () => {
    const { BuilderTable } = await import("@/components/reports/builder-table")
    await open(() => createElement(BuilderTable, { onBack: () => {} }))
    const entity = document.querySelector("select")!
    expect([...entity.querySelectorAll("optgroup")].map((group) => [group.label, ...[...group.children].map((option) => option.textContent)])).toEqual([["Satış və müştərilər", "Sövdələşmələr", "Lidlər"], ["Pul", "İnvoyslar"]])
    expect(text()).toContain("Şirkətin öz sahələri")
    expect(button("Ehtimal")).toBeUndefined()
    await press(button("Şəhər"))
    expect((calls.filter((call) => call.url.includes("/preview")).at(-1)!.body as { columns: string[] }).columns).toContain("own:city")

    await press(button("Əlavə et"))
    const selects = () => [...document.querySelectorAll("select")]
    await choose(selects()[1], "own:city")
    await choose(document.querySelector('select[aria-label="Dəyər"]')!, "Bakı")
    expect((calls.filter((call) => call.url.includes("/preview")).at(-1)!.body as { filters: unknown[] }).filters).toEqual([expect.objectContaining({ field: "own:city", operator: "eq", value: "Bakı" })])

    await choose(entity, "invoices")
    await press(button("Əlavə et"))
    await choose(selects()[1], "status")
    expect([...document.querySelectorAll('select[aria-label="Dəyər"] option')].map((option) => option.textContent)).toContain("Qismən ödənilib")
  })
})
