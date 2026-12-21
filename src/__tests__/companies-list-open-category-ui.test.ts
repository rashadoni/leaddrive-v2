// @vitest-environment jsdom

import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-1", organizationId: "org-1", role: "admin" } }, status: "authenticated" }),
}))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
// Children with their own data loading; this test is about the cards and the category choice.
vi.mock("@/components/excel-import-dialog", () => ({ ExcelImportDialog: () => null }))
vi.mock("@/components/company-form", () => ({ CompanyForm: () => null }))
vi.mock("@/components/delete-confirm-dialog", () => ({ DeleteConfirmDialog: () => null }))
vi.mock("@/components/saved-view-bar", () => ({ SavedViewBar: () => null }))
vi.mock("@/components/tasks/inline-tasks-table", () => ({
  InlineSelectCell: () => createElement("button", { "data-testid": "status-cell" }, "status"),
}))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
vi.mock("@/components/page-description", () => ({ PageDescription: () => null }))
vi.mock("@/components/entity-bulk-bar", () => ({ EntityBulkBar: () => null }))
vi.mock("@/components/ui/motion", () => ({
  MotionList: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  MotionItem: ({ children }: { children: ReactNode }) => createElement("div", null, children),
}))

import CompaniesPage from "@/app/(dashboard)/companies/page"

/**
 * The companies list (owner 2026-12-06: «сама вкладка устарела»), the real page in jsdom:
 *  - a card opens the company's own page. It used to open the lead window of the first CRM — a
 *    company with a lead's funnel status, raw translation keys and an «Add contact» that led nowhere;
 *  - the status badge and the checkbox on a card still do not open anything;
 *  - the category choice asks the server for that category and shows how many companies each holds:
 *    a company moved to «Partner» by the bulk bar used to leave the page for good.
 */
const requested: string[] = []
let container: HTMLDivElement
let root: Root

const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const company = (id: string, name: string) => ({
  id, name, industry: null, city: null, website: null, status: "active", category: "client",
  leadStatus: "converted", leadScore: 0, userCount: 0, slaPolicy: null, _count: { contacts: 0, deals: 0 },
})

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  requested.length = 0
  push.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/own-fields")) return { ok: true, status: 200, json: async () => ({ success: true, data: { fields: [] } }) } as Response
      requested.push(url)
      const partner = new URL(url, "http://x").searchParams.get("category") === "partner"
      const companies = partner ? [company("co-partner", "Tərəfdaş MMC")] : [company("co-toys", "Oyuncaq mağazası")]
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            companies, total: companies.length, statusCounts: { active: companies.length }, allCount: companies.length,
            categoryCounts: { client: 1, partner: 1, prospect: 0, inactive: 0 },
          },
        }),
      } as Response
    }),
  )
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

async function render() {
  await act(async () => { root.render(createElement(CompaniesPage)) })
  await tick()
}

describe("the companies list", () => {
  it("opens the company's page from its card — and not from the status badge or the checkbox", async () => {
    await render()
    const card = document.querySelector<HTMLElement>('[data-testid="company-card"]')!
    expect(card.textContent).toContain("Oyuncaq mağazası")

    await act(async () => { document.querySelector<HTMLElement>('[data-testid="status-cell"]')!.click() })
    await act(async () => { card.querySelector<HTMLElement>('button[aria-label="selectRow"]')!.click() })
    expect(push).not.toHaveBeenCalled()

    await act(async () => { card.click() })
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith("/companies/co-toys")
    // No window opens over the list any more.
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it("lists the category that is chosen and shows how many companies each one holds", async () => {
    await render()
    expect(new URL(requested[0], "http://x").searchParams.get("category")).toBe("client")

    const choice = document.querySelector<HTMLSelectElement>('[data-testid="companies-category"]')!
    expect(Array.from(choice.options).map((option) => option.textContent)).toEqual([
      "categoryFilterClient (1)", "categoryFilterPartner (1)", "categoryFilterProspect (0)", "categoryFilterInactive (0)",
    ])

    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!
    await act(async () => {
      setter.call(choice, "partner")
      choice.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await tick()

    expect(new URL(requested[requested.length - 1], "http://x").searchParams.get("category")).toBe("partner")
    expect(document.querySelector('[data-testid="company-card"]')!.textContent).toContain("Tərəfdaş MMC")
    expect(document.body.textContent).not.toContain("Oyuncaq mağazası")
  })
})
