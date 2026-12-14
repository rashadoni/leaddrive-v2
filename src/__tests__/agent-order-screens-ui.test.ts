// @vitest-environment jsdom
/**
 * The office's side of an order a field agent took (owner, 2026-12-14): the
 * same list with a third source, a card without a call that never was, and the
 * two switches on the agent's card. Real components with the Azerbaijani copy;
 * only the network is stubbed.
 */
import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"

const sections = vi.hoisted(() => ({ planograms: true, orders: true }))
vi.mock("@/hooks/use-agent-sections", () => ({ useAgentSections: () => ({ ...sections }) }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))

import { MtmAgentForm } from "@/components/mtm/agent-form"
import { PhoneOrderCard } from "@/components/pharmacy-orders/phone-order-card"
import { PhoneOrderList } from "@/components/pharmacy-orders/phone-order-list"

let root: Root
let container: HTMLDivElement
const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let answer: (url: string) => unknown = () => ({ data: [] })

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(sections, { planograms: true, orders: true })
  calls.length = 0
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null })
    return new Response(JSON.stringify(answer(String(url))), { status: 200 })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function show(element: ReactElement) {
  await act(async () => root.render(createElement(NextIntlClientProvider as never, { locale: "az", messages: az as never, timeZone: "Asia/Baku", onError: (error: unknown) => { throw error } }, element)))
  await settle()
}
const text = () => document.body.textContent ?? ""
const button = (label: string) => [...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === label) as HTMLButtonElement

const ORDER = {
  id: "o-1", label: "TS-1043", status: "pending_review", revision: 1, createdAt: "2026-12-14T08:00:10Z", callStartedAt: "2026-12-14T08:00:00Z",
  source: "agent", agentName: "Elvin Quliyev", storeName: "Market «Ulduz»", conversationId: null, callerPhone: "", callerPhoneMasked: "",
  pharmacy: { identification: "agent_selected", guid: "g-1", name: "92 Yasamal", address: null, company: { id: "c-1", name: "92 Yasamal", address: null, city: null } },
  catalog: { version: "v", observedAt: "2026-12-14T06:00:00Z", from1c: true }, total: "49.00", currency: "AZN",
  confirmedAt: null, confirmedBy: null, rejectedAt: null, rejectedBy: null, rejectReason: null, managerNotice: null, pharmacyReceipt: null, pharmacyNotice: null,
  erp: { connection: "off", state: null, attemptAt: null, document: null, errors: [], differences: [] }, edits: 0, call: null,
  lines: [
    { id: "l-1", position: 1, status: "resolved", externalId: "e-1", itemCode: "1", productName: "C vitamini № 20", spokenText: "—", quantity: 4, unit: "qutu", unitPrice: "3.40", lineTotal: "13.60" },
    { id: "l-2", position: 2, status: "not_found", externalId: null, itemCode: null, productName: null, spokenText: "Uşaq kremi 75 ml", quantity: 2, unit: "qutu", unitPrice: null, lineTotal: null },
  ],
}

describe("an agent's order in the office", () => {
  it("stands in the one list under «Agent», with his name", async () => {
    answer = (url) => /pharmacy-orders(\?|$)/.test(url) ? { data: [{ id: "o-1", label: "TS-1043", status: "pending_review", createdAt: ORDER.createdAt, callStartedAt: ORDER.callStartedAt,
      pharmacyName: "92 Yasamal", pharmacyIdentification: "agent_selected", total: "49.00", currency: "AZN", lineCount: 2, notFoundCount: 1, source: "agent", agentName: "Elvin Quliyev" }] } : { data: undefined }
    await show(createElement(PhoneOrderList))
    expect(text()).toContain("Sifarişlər")
    expect(document.querySelector('[data-testid="order-source-agent"]')?.getAttribute("aria-label")).toBe("Agent")
    expect(text()).toContain("Elvin Quliyev")
    await act(async () => (document.querySelector('[data-testid="orders-source-agent"]') as HTMLButtonElement).click())
    await settle()
    expect(calls.at(-1)?.url).toContain("source=agent")
  })

  it("opens without a caller, a call or words «said on the call»", async () => {
    answer = (url) => url === "/api/v1/pharmacy-orders/o-1" ? { data: ORDER } : { data: { spoken: null, byPhone: false, candidates: [] } }
    await show(createElement(PhoneOrderCard, { orderId: "o-1" }))
    expect(text()).toContain("qəbul edib: Elvin Quliyev")
    expect(text()).toContain("Elvin Quliyev sifarişi ziyarətdə yazdı: Market «Ulduz»")
    // What the agent wrote for a product that has left the catalog.
    expect(text()).toContain("Agent yazıb: Uşaq kremi 75 ml")
    expect(document.querySelector('a[href^="tel:"]')).toBeNull()
    expect(text()).not.toMatch(/Zəngdə deyilən|Aptekə zəng et|AI operator|«—»/)
  })

  it("says «Təsdiqlə» and no 1C where the organization has none", async () => {
    answer = (url) => url === "/api/v1/pharmacy-orders/o-1" ? { data: { ...ORDER, catalog: { ...ORDER.catalog, from1c: false }, lines: [ORDER.lines[0]],
      pharmacyNotice: null } } : { data: { spoken: null, byPhone: false, candidates: [] } }
    await show(createElement(PhoneOrderCard, { orderId: "o-1" }))
    expect(button("Təsdiqlə").disabled).toBe(false)
  })
})

describe("«Planoqram» and «Sifariş» on the agent's card", () => {
  const card = { id: "agent-1", name: "Elvin", email: "", phone: "+994501234567", externalCode: "", role: "AGENT", status: "ACTIVE", canPlanOwnRoutes: true, canSelfPublishRoutes: false, managerId: null }
  const open = (over: Record<string, unknown> = {}) => show(createElement(MtmAgentForm, { open: true, onOpenChange: () => undefined, onSaved: () => undefined, initialData: { ...card, ...over } as never }))
  const box = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)
  const saved = () => calls.findLast((call) => call.method === "PUT")?.body ?? {}

  it("sends only the switch that was pressed", async () => {
    answer = () => ({ success: true, data: { agents: [], id: "agent-1" } })
    await open({ canUsePlanograms: true, canTakeOrders: false })
    expect([box("canUsePlanograms")?.checked, box("canTakeOrders")?.checked]).toEqual([true, false])
    await act(async () => box("canTakeOrders")!.click())
    await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    await settle()
    expect(saved()).toMatchObject({ canTakeOrders: true })
    expect(saved()).not.toHaveProperty("canUsePlanograms")
  })

  it("is not there for a section the company does not have", async () => {
    Object.assign(sections, { planograms: false, orders: false })
    await open()
    expect([box("canUsePlanograms"), box("canTakeOrders")]).toEqual([null, null])
    expect(box("canPlanOwnRoutes")).not.toBeNull()
  })
})
