// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  tab: null as string | null,
  dealForm: null as null | { open: boolean; initialData?: Record<string, unknown>; onSaved: () => void },
}))

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "co-toys" }),
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => ({ get: (key: string) => (key === "tab" ? state.tab : null) }),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-1", organizationId: "org-1", role: "admin" } }, status: "authenticated" }),
}))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
// Blocks with their own data and tests; this one is about what links a company to its people and deals.
vi.mock("@/components/ai/advisor-record-widget", () => ({ AdvisorRecordWidget: () => null }))
vi.mock("@/components/social/company-monitoring-link", () => ({ CompanyMonitoringLink: () => null }))
vi.mock("@/components/pharmacy-orders/company-phone-orders", () => ({ CompanyPhoneOrders: () => null, PharmacySourceNote: () => null }))
vi.mock("@/components/contracts/company-contracts", () => ({
  CompanyContracts: () => null,
  useCompanyContracts: () => ({ rows: [], available: false }),
}))
vi.mock("@/components/company-form", () => ({ CompanyForm: () => null }))
vi.mock("@/components/deal-form", () => ({
  DealForm: (props: { open: boolean; initialData?: Record<string, unknown>; onSaved: () => void }) => {
    state.dealForm = props
    return null
  },
}))
vi.mock("@/components/call-widget", () => ({ ClickToCallButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/info-hint", () => ({ InfoHint: () => null }))
vi.mock("@/hooks/use-field-permissions", () => ({ useFieldPermissions: () => ({ isVisible: () => true, isEditable: () => true }) }))

import CompanyDetailPage from "@/app/(dashboard)/companies/[id]/page"

/**
 * A company's page links the company to its people and its deals (owner 2026-12-06: «раздел
 * компании устарел… нет связок»). The real page in jsdom, the server stood in by `fetch`:
 *  - the «Contacts» tab is the block that adds, links and removes contacts (it was a read-only list);
 *  - the «Deals» tab has «New deal», and the deal it opens is this company's;
 *  - the pipeline figure keeps currencies apart (it added them under a hard-coded ₼);
 *  - a deal's stage is said in the reader's words, not as the stored code.
 */
const requested: string[] = []
let container: HTMLDivElement
let root: Root

const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const COMPANY = {
  id: "co-toys", name: "Oyuncaq mağazası", industry: null, website: null, phone: null, email: null, address: null,
  city: null, country: null, status: "active", employeeCount: null, annualRevenue: null, description: null,
  voen: null, director: null, slaPolicyId: null, creditLimit: null, creditCurrency: null, category: "client",
  managerId: null, externalSource: null, externalSyncedAt: null, externalRemovedAt: null, createdAt: "2026-12-06T10:00:00.000Z",
  contacts: [{ id: "c-aynur", fullName: "Aynur Məmmədova", position: "Direktor", email: null, phone: "+994501112233" }],
  deals: [
    { id: "d-1", name: "Kassa", stage: "QUALIFIED", valueAmount: 1000, currency: "AZN", createdAt: "2026-12-01T10:00:00.000Z" },
    { id: "d-2", name: "Kamera", stage: "LEAD", valueAmount: 500, currency: "USD", createdAt: "2026-12-02T10:00:00.000Z" },
    { id: "d-3", name: "Köhnə", stage: "WON", valueAmount: 9000, currency: "AZN", createdAt: "2026-11-01T10:00:00.000Z" },
  ],
  activities: [],
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  requested.length = 0
  state.tab = null
  state.dealForm = null
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      requested.push(url)
      const json = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response
      if (url === "/api/v1/companies/co-toys") return json({ success: true, data: COMPANY })
      if (url.endsWith("/timeline")) return json({ success: true, data: { timeline: [] } })
      if (url.startsWith("/api/v1/pricing/profiles")) return json({ success: true, data: { profiles } })
      return json({ success: true, data: {} })
    }),
  )
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

/** The company's price profile, kept by one firm only: every other card had an empty tab for it. */
let profiles: unknown[] = []

async function render() {
  await act(async () => { root.render(createElement(CompanyDetailPage)) })
  await tick()
}

describe("a company's page", () => {
  it("«?tab=contacts» opens the block that adds, links and removes the company's contacts", async () => {
    state.tab = "contacts"
    await render()

    const people = document.querySelector<HTMLElement>('[data-testid="company-people"]')!
    expect(people.textContent).toContain("Aynur Məmmədova")
    expect(people.querySelector('[data-testid="company-people-add"]')).toBeTruthy()
    expect(people.querySelector('[data-testid="company-people-link"]')).toBeTruthy()
    expect(people.textContent).toContain("remove")
  })

  it("«New deal» on the deals tab opens a deal that is this company's, and the stage is said in words", async () => {
    state.tab = "deals"
    await render()

    expect(state.dealForm?.open).toBe(false)
    await act(async () => { document.querySelector<HTMLElement>('[data-testid="company-new-deal"]')!.click() })
    expect(state.dealForm?.open).toBe(true)
    expect(state.dealForm?.initialData).toMatchObject({ companyId: "co-toys" })
    // A new deal, not an edit of one: the form tells them apart by the id.
    expect(state.dealForm?.initialData).not.toHaveProperty("id")

    // The stage badge goes through the stage dictionary; the stored code alone is not on the screen.
    const badges = Array.from(document.querySelectorAll('[role="tabpanel"] .text-xs')).map((node) => node.textContent)
    expect(badges).not.toContain("QUALIFIED")

    // Saving the deal reads the company and its timeline again.
    requested.length = 0
    await act(async () => { state.dealForm!.onSaved() })
    await tick()
    expect(requested).toEqual(expect.arrayContaining(["/api/v1/companies/co-toys", "/api/v1/companies/co-toys/timeline"]))
  })

  it("has the price tab only where the company has a price profile", async () => {
    profiles = []
    await render()
    expect(document.querySelector('[data-testid="company-tab-pricing"]')).toBeNull()
    await act(async () => { root.unmount() })
    root = createRoot(container)
    profiles = [{ id: "pp-1", companyCode: "TOYS", monthlyTotal: 10, annualTotal: 120, categories: [] }]
    await render()
    profiles = []
    expect(document.querySelector('[data-testid="company-tab-pricing"]')).toBeTruthy()
  })

  it("keeps the currencies of open deals apart in the pipeline figure, and leaves closed deals out", async () => {
    await render()
    const kpi = document.querySelector<HTMLElement>('[data-tour-id="company-kpi"]')!
    expect(kpi.textContent).toContain(`${(1000).toLocaleString()} AZN · ${(500).toLocaleString()} USD`)
    expect(kpi.textContent).not.toContain("₼")
    expect(kpi.textContent).not.toContain((10000).toLocaleString())
  })
})
