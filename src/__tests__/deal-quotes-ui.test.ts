// @vitest-environment jsdom

import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextIntlClientProvider } from "next-intl"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1" } }, status: "authenticated" }) }))

import { DealQuotes } from "@/components/deals/deal-quotes"

/**
 * A deal's КП on the deal page, on real React in jsdom with the real Russian words.
 *
 * Owner 2026-12-07: «где тут КП которое я создал» — KP-2026-001 belonged to the deal, and the deal said
 * «предложения: 0»: it listed only the old offers. The deal now lists its КП, and «Новое КП» makes one
 * already tied to the deal.
 */
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Record<string, unknown>

const KP = {
  id: "q-1", quoteNumber: "KP-2026-001", version: 1, status: "draft", currency: "AZN", totalAmount: "38232",
  termMonths: null, validUntil: "2027-01-10T00:00:00.000Z", createdAt: "2026-12-06T22:05:56.969Z", _count: { lineItems: 3 },
}

const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let quotes: unknown[] = [KP]
let container: HTMLDivElement
let root: Root

const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function render(props: Partial<Parameters<typeof DealQuotes>[0]> = {}) {
  await act(async () => {
    const quotesPart = createElement(DealQuotes, { dealId: "d-1", dealName: "Oyuncaq mağazası — Visitor Analytics", companyName: "Oyuncaq mağazası", currency: "AZN", canCreate: true, ...props })
    root.render(createElement(NextIntlClientProvider, { locale: "ru", timeZone: "Asia/Baku", messages: ru } as never, quotesPart))
  })
  await tick()
  await tick()
}
const text = () => container.textContent ?? ""

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  push.mockReset()
  quotes = [KP]
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } })
    if (url.startsWith("/api/v1/quotes?")) return json({ quotes, total: quotes.length, page: 1, limit: 50 })
    if (url === "/api/v1/quotes" && method === "POST") return json({ quote: { id: "q-new" } }, 201)
    if (url === "/api/v1/organization/default-currency") return json({ success: true, data: { defaultCurrency: "USD" } })
    return json({ success: true, data: {} })
  }))
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("the deal's КП", () => {
  it("lists the deal's КП — number, status, total, validity — each opening the КП", async () => {
    const counts: number[] = []
    await render({ onCountChange: (count) => counts.push(count) })
    expect(sent.some((request) => request.url === "/api/v1/quotes?dealId=d-1&limit=50")).toBe(true)
    const row = container.querySelector<HTMLAnchorElement>('[data-testid="deal-quote-row"]')!
    expect(row.getAttribute("href")).toBe("/quotes/q-1")
    expect(row.textContent).toContain("KP-2026-001")
    expect(row.textContent).toContain("Черновик")
    expect(row.textContent?.replace(/\s/g, " ")).toMatch(/38\s232,00 AZN/)
    expect(row.textContent).toContain("действует до")
    expect(counts.at(-1)).toBe(1)
  })

  it("«Новое КП» opens the window on this deal and makes a КП tied to it, in the deal's currency", async () => {
    quotes = []
    await render()
    expect(text()).toContain("По этой сделке КП пока нет")
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="deal-quotes-new"]')!.click() })
    await tick()
    // The window shows the deal as the customer before anything is typed.
    expect(document.body.textContent).toContain("Oyuncaq mağazası — Visitor Analytics")
    const create = Array.from(document.querySelectorAll("button")).find((button) => button.textContent?.trim() === (ru.quotes as { dialog: { createDraft: string } }).dialog.createDraft)!
    await act(async () => { create.click() })
    await tick()
    await tick()
    const made = sent.find((request) => request.method === "POST")!
    expect(made.url).toBe("/api/v1/quotes")
    expect(made.body).toMatchObject({ dealId: "d-1", companyId: null, contactId: null, currency: "AZN" })
    expect(push).toHaveBeenCalledWith("/quotes/q-new")
  })

  it("a reader who cannot write КП gets no «Новое КП»", async () => {
    quotes = []
    await render({ canCreate: false })
    expect(container.querySelector('[data-testid="deal-quotes-new"]')).toBeNull()
    expect(text()).toContain("По этой сделке КП пока нет.")
  })
})
