// @vitest-environment jsdom
// The e-qaimə tab's «Analysis» and «Tax risks», and «Make a bill» on an invoice — the real tab in jsdom, in Azerbaijani.
// The figures are lib-e-qaime-analysis.test.ts, the routes e-qaime-postgres.test.ts.
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { analyseEQaime } from "@/lib/finance/e-qaime-analysis"
import { eQaimeRisks, type RiskInvoice } from "@/lib/finance/e-qaime-risks"
import type { StoredTaxCheck } from "@/lib/clm/counterparty-check-store"

const state = vi.hoisted(() => ({ role: "manager", query: "tab=e-qaime" }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/az.json")
  const kept = new Map<string, unknown>()
  return {
    ...actual, useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!kept.has(namespace)) kept.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }))
      return kept.get(namespace)
    },
  }
})
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.query) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role } }, status: "authenticated" }) }))
const said = vi.hoisted(() => ({ list: [] as string[] }))
vi.mock("sonner", () => ({ toast: { success: (text: string) => said.list.push(text), error: (text: string) => said.list.push(text) } }))
import { EQaimeDashboard } from "@/components/finance/e-qaime-dashboard"

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const line = (voen: string, name: string, net: string, over: object = {}) => ({ direction: "inbox", kind: "defaultInvoice", status: "approved", day: "2026-12-05", counterpartyVoen: voen, counterpartyName: name, net, vat: "0", ...over })
const LINES: RiskInvoice[] = Array.from({ length: 12 }, (_, i) => line(String(1000000001 + i), `Şirkət ${i + 1}`, String(1200 - i * 100)))
const checkOf = (voen: string, listed = false): StoredTaxCheck => ({ voen, checkedAt: new Date().toISOString(), questions: 0, checkedBy: null, facts: { voen, card: { active: true, vatPayer: true, director: "Əli" } as StoredTaxCheck["facts"]["card"], risky: { listed, since: null }, changes: [], debt: { amount: 0, asOf: "2026-12-20" } } })
const row = (over: object = {}) => ({ id: "q-1", direction: "inbox", serialNumber: "MT1", kind: "defaultInvoice", docType: null, status: "approved", issuedAt: "2026-12-05T08:00:00Z", ownVoen: "1400000000", ownName: "Bizim", counterpartyVoen: "1000000001", counterpartyName: "Şirkət 1", company: null, netAmount: "100", vatAmount: "18", exciseAmount: "0", roadTaxAmount: "0", totalAmount: "118", sourceSerials: [], hasPdf: true, bill: null, portalSyncedAt: "2026-12-05T08:00:00Z", ...over })

let checks: Map<string, StoredTaxCheck>
let list: unknown[]
let sent: Array<{ url: string; body: Record<string, unknown> }>
let answer: (url: string, body: Record<string, unknown>) => Response
let box: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(state, { role: "manager", query: "tab=e-qaime" })
  said.list = []; sent = []; checks = new Map(); list = [row()]
  answer = (_url, body) => { checks.set(String(body.voen), checkOf(String(body.voen), body.voen === "1000000001")); return json({ data: { asked: true } }) }
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === "POST") { const body = JSON.parse(String(init.body)); sent.push({ url, body }); return answer(url, body) }
    if (url.includes("/risks")) return json({ data: { ...eQaimeRisks(LINES, [{ voen: "1400000000", name: "Bizim" }], checks, new Date()), capped: false } })
    if (url.includes("/analysis")) return json({ data: { ...analyseEQaime([
      { id: "1", serialNumber: "1", ...line("1000000001", "Şirkət 1", "100", { day: "2026-11-02" }), items: [{ name: "Sement", unit: "kq", quantity: "10", cost: "100" }] },
      { id: "2", serialNumber: "2", ...line("1000000001", "Şirkət 1", "150"), items: [{ name: "Sement", unit: "kq", quantity: "10", cost: "150" }] },
    ], "thisMonth", "2026-12-24"), capped: false } })
    return json({ data: list, page: 1, pageSize: 50, total: list.length, tiles: { inbox: { count: 1, liveCount: 1, total: "118", vat: "18" }, outbox: { count: 0, liveCount: 0, total: "0", vat: "0" } }, companies: [], lastSync: null })
  }))
  box = document.body.appendChild(document.createElement("div"))
  root = createRoot(box)
})
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals() })
const settle = (ms = 40) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const show = async (query?: string) => {
  if (query) state.query = query
  await act(async () => root.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, createElement(EQaimeDashboard))))
  await settle()
}
const at = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const click = async (element: HTMLElement | null, ms?: number) => { expect(element).toBeTruthy(); await act(async () => element!.click()); await settle(ms) }

describe("the analysis", () => {
  it("says the period it is compared with, the sums, and the price that went up", async () => {
    await show("tab=e-qaime&view=analysis")
    const text = at("eqaime-analysis")!.textContent!
    expect(text).toContain("01.12.2026 – 24.12.2026, müqayisə: 01.11.2026 – 24.11.2026")
    expect(at("analysis-bought")!.textContent).toContain("+50%")
    expect(at("price-change")!.textContent).toMatch(/Sement.*\+50%.*artıq/)
    expect(box.querySelector("table")).toBeNull()
  })
})

describe("tax risks", () => {
  it("asks nobody until pressed; one press asks ten, one by one, the biggest first", async () => {
    await show("tab=e-qaime&view=risks")
    expect(sent).toEqual([])
    expect(at("risk-1000000001")!.dataset.state).toBe("unchecked")
    await click(at("check-next"), 250)
    expect(sent.map((one) => one.body.voen)).toEqual(LINES.slice(0, 10).map((one) => one.counterpartyVoen))
    expect(at("risk-1000000001")!.dataset.state).toBe("bad")
    expect(at("risk-1000000001")!.textContent).toContain("riskli siyahıdadır")
    expect(at("risk-1000000011")!.dataset.state).toBe("unchecked")
    expect(at("check-next")!.textContent).toContain("2")
  })
  it("stops at the first silence of the registry and says so", async () => {
    answer = () => json({ code: "REGISTRY_UNAVAILABLE" }, 502)
    await show("tab=e-qaime&view=risks")
    await click(at("check-next"), 100)
    expect(sent).toHaveLength(1)
    expect(box.textContent).toContain("reyestri cavab vermir")
    expect(at("risk-1000000001")!.dataset.state).toBe("unchecked")
  })
  it("draws no button for a person the server would refuse", async () => {
    state.role = "viewer"
    await show("tab=e-qaime&view=risks")
    expect(at("check-next")).toBeNull()
  })
})

describe("a bill from an invoice", () => {
  it("makes it, and an invoice with a bill opens it", async () => {
    answer = () => { list = [row({ bill: { id: "b-1", number: "MT1", status: "draft" } })]; return json({ data: { billId: "b-1" } }, 201) }
    await show()
    await click(at("bill-make"))
    expect(sent).toEqual([{ url: "/api/finance/e-qaime/q-1/bill", body: {} }])
    expect(at("bill-open")!.getAttribute("href")).toBe("/finance?tab=payables&billId=b-1")
  })
  it("a likely bill is asked about; «this is it» ties it", async () => {
    answer = (_url, body) => body.billId ? json({ data: { billId: "b-9" } }) : json({ code: "SIMILAR_BILL", details: { bills: [{ id: "b-9", number: "15", title: "Kərpic", day: "2026-12-03T00:00:00Z" }] } }, 409)
    await show()
    await click(at("bill-make"))
    expect(document.body.textContent).toContain("Bu hesab artıq yazılıb?")
    await click(at("bill-tie"))
    expect(sent.at(-1)!.body).toEqual({ billId: "b-9" })
    expect(document.body.textContent).not.toContain("Bu hesab artıq yazılıb?")
  })
  it("a sale, an advance, a cancelled invoice and a reader have no such button", async () => {
    list = [row({ direction: "outbox" }), row({ id: "q-2", kind: "advanceInvoice" }), row({ id: "q-3", status: "canceled" })]
    await show()
    expect(at("bill-make")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(box); state.role = "viewer"; list = [row()]
    await show()
    expect(at("bill-make")).toBeNull()
  })
})
