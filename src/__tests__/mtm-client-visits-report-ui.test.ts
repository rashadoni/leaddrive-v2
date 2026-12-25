// @vitest-environment jsdom
/**
 * «Müştəri üzrə vizitlər» on the real /mtm/reports page (mockup
 * docs/mockups/mtm-client-visits-report, approved 2026-12-25): the report is
 * first in «Müştərilər» and the old «Müştəri vizitləri» is named the visit log;
 * a row tells each agent's count, opens on its visits, and the client's own
 * filters go to the server and into the Excel file. The answer is built by the
 * report's own arithmetic, the network is a stub.
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { organizationId: "org-1", role: "admin" } } }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("recharts", async () => {
  const { createElement: h } = await import("react")
  const Box = ({ children }: { children?: unknown }) => h("div", null, children as never)
  return { AreaChart: Box, Area: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null, CartesianGrid: () => null, ResponsiveContainer: Box }
})

import MtmReportsPage from "@/app/(dashboard)/mtm/reports/page"
import { TooltipProvider } from "@/components/ui/tooltip"
import { buildClientVisits, clientKey, type ClientVisitFact } from "@/lib/mtm/client-visits-report-model"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const words = az.mtmReports.clientVisits

const visit = (id: string, agentId: string, agentName: string, day: number, joint: string[] = []): ClientVisitFact => ({
  id, checkInAt: new Date(Date.UTC(2026, 11, day, 7)), status: "CHECKED_OUT", duration: 20, agentId, agentName, customerId: "clinic", customerName: "6 saylı poliklinika",
  contactId: "aysel", zone: "in", distanceMeters: 32, joint,
})
const built = buildClientVisits({
  visits: [visit("v1", "elnur", "Elnur", 3), visit("v2", "elnur", "Elnur", 10, ["Rəşad"]), visit("v3", "nigar", "Nigar", 17)],
  clients: new Map([[clientKey("contact", "aysel"), { kind: "contact", id: "aysel", name: "Aysel Məmmədova", specialty: "Kardioloq", category: "VIP", district: "Yasamal", place: "6 saylı poliklinika" }]]),
  unvisited: new Map(), lastVisit: new Map(), norms: new Map(),
  filters: { categories: [], district: null, specialty: null, q: null, withoutVisits: false, sort: "attention" },
  now: new Date("2026-12-25T10:00:00Z"), timezone: "Asia/Baku",
})

let container: HTMLDivElement
let root: Root
let asked: URL[]

async function settle() {
  for (let turn = 0; turn < 20; turn += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

beforeEach(() => {
  asked = []
  window.localStorage.setItem("leaddrive:mtm:reports:type", "client_visits")
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost:3000")
    asked.push(url)
    if (url.pathname === "/api/v1/mtm/client-visits-report" && url.searchParams.get("type") === "client_visits") {
      return new Response(JSON.stringify({ success: true, data: { ...built, total: built.rows.length, capped: false, normMonth: null, hasNorms: false, timezone: "Asia/Baku" } }))
    }
    return new Response(JSON.stringify({ success: true, data: { counts: { client_visits: 1 }, agents: [] } }))
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

async function mount() {
  const intl: ComponentProps<typeof NextIntlClientProvider> = { locale: "az", timeZone: "Asia/Baku", messages: az, onError: () => {}, children: null }
  await act(async () => root.render(createElement(NextIntlClientProvider, intl, createElement(TooltipProvider, null, createElement(MtmReportsPage)))))
  await settle()
}

describe("«Müştəri üzrə vizitlər» on /mtm/reports", () => {
  it("is first among the client reports, and the visit log is called so", async () => {
    await mount()
    const group = container.querySelector('[data-testid="mtm-report-group-clients"]')!
    const names = [...group.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent ?? "")
    expect(names[0]).toContain(az.mtmReports.type_client_visits)
    expect(names.some((name) => name.includes("Vizitlər jurnalı"))).toBe(true)
    expect(names.some((name) => name.includes("Müştəri vizitləri"))).toBe(false)
  })

  it("tells each agent's count and the days, and opens on the visits", async () => {
    await mount()
    expect(container.querySelector('[data-testid="mtm-report-title"]')!.textContent).toBe(az.mtmReports.type_client_visits)
    const row = container.querySelector('[data-testid="mtm-client-visits-row"]') as HTMLTableRowElement
    expect([...row.querySelectorAll('[data-testid="mtm-client-visits-agent"]')].map((chip) => chip.textContent)).toEqual(["Elnur ×2", "Nigar ×1"])
    expect(row.textContent).toContain("Aysel Məmmədova")
    expect(row.textContent).toContain("Kardioloq · Yasamal · 6 saylı poliklinika")
    expect(container.querySelector('[data-testid="mtm-client-visits-lines"]')).toBeNull()
    await act(async () => { row.click() })
    const lines = container.querySelector('[data-testid="mtm-client-visits-lines"]')!
    expect(lines.querySelector("table")!.querySelectorAll(":scope > tbody > tr")).toHaveLength(3)
    expect(lines.textContent).toContain("Rəşad")
    expect(lines.textContent).toContain(words.zone.in)
    // The page's own export of the generic table is not drawn over this report; the report has its own.
    expect(container.querySelector('[data-testid="mtm-report-export"]')).toBeNull()
    expect(container.querySelector('[data-testid="mtm-client-visits-norm-note"]')!.textContent).toBe(words.normNotMonth)
  })

  it("sends the client's filters to the server and to the file", async () => {
    await mount()
    await act(async () => { (container.querySelector('[data-testid="mtm-client-visits-category-VIP"]') as HTMLButtonElement).click() })
    await settle()
    const last = asked.filter((url) => url.searchParams.get("type") === "client_visits").at(-1)!
    expect(last.searchParams.get("category")).toBe("VIP")
    const clicked: string[] = []
    const original = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) { clicked.push(this.href) }
    try {
      await act(async () => { (container.querySelector('[data-testid="mtm-client-visits-export"]') as HTMLButtonElement).click() })
    } finally { HTMLAnchorElement.prototype.click = original }
    const file = new URL(clicked[0])
    expect([file.searchParams.get("format"), file.searchParams.get("category"), file.searchParams.get("lang")]).toEqual(["xlsx", "VIP", "az"])
  })
})
