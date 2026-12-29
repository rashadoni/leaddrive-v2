// @vitest-environment jsdom
/** Stage 7 of docs/module-plans/procurement-merge.md on the screen: «Panel» of «Təchizat» and the two lists as tiles. The real components and words; the server is `fetch`. */
import { act } from "react"
import { NextIntlClientProvider } from "next-intl"
import { cleanup, fireEvent, render } from "./helpers/dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import OrdersPage from "@/app/(dashboard)/procurement/orders/page"
import RequestsPage from "@/app/(dashboard)/procurement/requests/page"
import { ProcurementPanel } from "@/components/procurement/panel/panel"
import type { PanelView } from "@/lib/procurement/panel/rules"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "procurement" } } }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const get = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
const press = async (id: string) => { fireEvent.click(get(id)); await settle() }
const show = async (node: React.ReactNode, locale: "az" | "ru" | "en" = "az") => { render(<NextIntlClientProvider locale={locale} messages={{ az, ru, en }[locale] as never} timeZone="Asia/Baku" onError={(error) => { throw error }}>{node}</NextIntlClientProvider>); await settle() }
let data: (url: string) => unknown, asked: string[]
beforeEach(() => { asked = []; window.history.replaceState(null, "", "/procurement"); vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(url); const body = data(url); return new Response(JSON.stringify({ data: body }), { status: body === undefined ? 500 : 200 }) })) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const KINDS = ["approve", "late", "answer", "sale", "changed", "take", "choose", "rejected", "send", "papers", "draft"] as const
const panel = (over: Partial<PanelView> = {}): PanelView => ({
  name: "Aynur", today: "2027-01-20", mayWrite: true, mayAsk: true, begun: { supplier: true, request: true, order: true }, doing: { requests: 7, asked: 2, sales: 1, onWay: 4 },
  waits: [{ kind: "approve", count: 2, href: "/procurement/orders?tab=pending_approval", names: ["Alfa MMC", "Beta MMC"] }, { kind: "late", count: 1, href: "/procurement/orders/o1", names: ["Qamma MMC"] }, { kind: "choose", count: 5, href: "/procurement/requests", names: ["Ofis mebeli", "Kağız"] }],
  coming: [{ id: "o1", number: "PO-0001", supplier: "Qamma MMC", day: "2027-01-17", late: true }, { id: "o2", number: "PO-0002", supplier: "Alfa MMC", day: "2027-01-23", late: false }],
  money: { days: 90, currency: "AZN", spent: 48200, before: 40000, orders: 18, other: [{ currency: "USD", total: 1200 }], months: ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01"].map((month, index) => ({ month, total: [9000, 0, 14200, 11000, 21000, 16200][index] })), suppliers: [{ id: "a", name: "Alfa MMC", total: 21000 }, { id: "b", name: "Beta MMC", total: 9000 }], categories: [{ name: "Ofis", total: 15000 }, { name: "", total: 8000 }], saved: { sum: 3150.5, orders: 11 }, budgets: [{ id: "x", name: "Ofis", category: "", usedPct: 112, free: -400, state: "over" }, { id: "y", name: "İstehsal", category: "Xammal", usedPct: 62, free: 3800, state: "ok" }] },
  ...over,
})

describe("the panel", () => {
  it("puts one thing first, the others in tiles, and says how much waits", async () => {
    data = () => panel(); await show(<ProcurementPanel />)
    expect(get("panel-says").textContent).toBe("Sizi 8 iş gözləyir"); expect(get("panel-first").getAttribute("href")).toBe("/procurement/orders?tab=pending_approval")
    expect(get("panel-wait-approve")).toBeNull(); expect(get("panel-wait-choose").textContent).toContain("və daha 3"); expect(get("panel-spent").textContent).toContain("21%"); expect(get("panel-saved").textContent).toMatch(/3\s150,50/); expect(get("panel-categories").textContent).toContain("Növü yazılmayıb")
    await press("panel-days-365"); expect(asked.at(-1)).toBe("/api/v1/procurement/panel?days=365")
  })
  it("has words for everything that may wait, in the three languages", async () => {
    for (const locale of ["az", "ru", "en"] as const) for (const kind of KINDS) for (const count of [1, 3, 11]) { data = () => panel({ waits: [{ kind, count, href: "/x", names: [] }], money: null, coming: [] }); await show(<ProcurementPanel />, locale); expect(get("panel-first").textContent).toBeTruthy(); expect(get("panel-hero").textContent).not.toMatch(/procurement\.|\{|#/); cleanup() }
  })
  it("leads a new company by the hand and is calm when nothing waits", async () => {
    data = () => panel({ waits: [], coming: [], begun: { supplier: true, request: false, order: false }, money: { ...panel().money!, spent: 0, before: 0, orders: 0, other: [], months: [{ month: "2027-01", total: 0 }], suppliers: [], categories: [], saved: null, budgets: [] } }); await show(<ProcurementPanel />)
    expect(get("panel-says").textContent).toBe("Hər şey qaydasındadır"); expect(get("panel-start-request").querySelector("a")!.getAttribute("href")).toBe("/procurement/requests?new=1"); expect(get("panel-start-order").querySelector("a")).toBeNull(); expect(get("panel-money")).toBeNull()
  })
  it("says when it could not open", async () => { data = () => undefined; await show(<ProcurementPanel />); expect(get("panel-failed")).toBeTruthy() })
})

describe("the lists", () => {
  const row = { id: "o1", number: "PO-0001", status: "sent", currency: "AZN", totalAmount: "1250.5", expectedDeliveryAt: "2027-01-17T00:00:00Z", late: true, dealChangedAt: null, supplier: { id: "a", name: "Alfa MMC" }, deal: null, request: { id: "r", number: "PR-0007" } }
  it("opens at the shelf the panel counted", async () => {
    window.history.replaceState(null, "", "/procurement/orders?tab=late"); data = () => ({ orders: [row] }); await show(<OrdersPage />)
    expect(asked).toContain("/api/v1/procurement/orders?late=1"); expect(get("tab-late").getAttribute("aria-pressed")).toBe("true"); expect(get("order-o1").textContent).toContain("Alfa MMC"); await press("tab-all"); expect(asked.at(-1)).toBe("/api/v1/procurement/orders?")
  })
  it("offers the first request on an empty list, and opens its window from the panel", async () => {
    window.history.replaceState(null, "", "/procurement/requests?new=1"); data = () => ({ requests: [], departments: [], categories: [] }); await show(<RequestsPage />)
    expect(get("list-empty").querySelector('[data-testid="request-new"]')).toBeTruthy(); expect(document.querySelector('[role="dialog"]')).toBeTruthy(); expect(window.location.search).toBe("")
  })
})
