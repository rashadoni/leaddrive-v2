// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ru from "../../messages/ru.json"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/lib/use-org-default-currency", async () => {
  const { useState } = await import("react")
  return { useCurrencyField: (start?: string | null) => { const [currency, setCurrency] = useState(start ?? "AZN"); return { currency, setCurrency, resetCurrency: () => undefined } } }
})
import { QuoteCreateDialog } from "@/components/cpq/quote-create-dialog"

/** «Создать КП» from a deal starts with the deal's own products (owner 2026-12-14). The real window; the server is `fetch`. */
let container: HTMLDivElement
let root: Root
let posted: Record<string, unknown>[] = []
let deal: { status: number; data: unknown }
const LINE = { id: "l1", productId: "p-crm", name: "CRM", sku: null, quantity: 20, unitPrice: 50, discountPct: 0, billingPeriod: "month", unit: "istifadəçi" }

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  posted = []
  deal = { status: 200, data: { currency: "AZN", lines: [LINE] } }
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body }) as Response
    if (url === "/api/v1/deals/d-1/line-items") return json(deal.status, { data: deal.data })
    if (url === "/api/v1/quotes" && init?.method === "POST") { posted.push(JSON.parse(String(init.body))); return json(201, { quote: { id: "q-new" } }) }
    return json(200, { data: { companies: [], people: [], deals: [] } })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) })
const onCreated = vi.fn()
async function show(currency = "AZN") {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "ru", messages: ru as never, timeZone: "UTC" } as never,
    createElement(QuoteCreateDialog, {
      open: true, onOpenChange: vi.fn(), onCreated, initialCurrency: currency,
      initialCustomer: { kind: "deal", id: "d-1", label: "Nümunə", detail: "Nümunə / CRM", companyId: "c-1" },
    }))))
  await flush()
}
const note = () => document.querySelector('[data-testid="quote-create-lines"]')!.textContent
const create = async () => {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === ru.quotes.dialog.createDraft)!
  await act(async () => button.click())
  await flush()
}

describe("a quote made from a deal", () => {
  it("says how many products come along, and sends them with the deal and the company's VAT", async () => {
    await show()
    expect(note()).toContain("(1)")
    await create()
    expect(posted[0]).toMatchObject({ dealId: "d-1", vatPct: 18, currency: "AZN", lineItems: [{ productId: "p-crm", productName: "CRM", quantity: 20, unitPrice: 50, billingPeriod: "month", unit: "istifadəçi" }] })
    expect(onCreated).toHaveBeenCalledWith("q-new")
  })
  it("products in another currency are not renamed into this one", async () => {
    await show("USD")
    expect(note()).toContain("AZN")
    await create()
    expect(posted[0]).not.toHaveProperty("lineItems")
  })
  it("a deal without products, or one that could not be read, gives an empty draft as before", async () => {
    deal = { status: 403, data: null }
    await show()
    expect(note()).toBe(ru.quotes.dialog.linesNext)
    await create()
    expect(posted[0]).toMatchObject({ dealId: "d-1" })
    expect(posted[0]).not.toHaveProperty("lineItems")
  })
})
