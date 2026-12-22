// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "admin" } }, status: "authenticated" }) }))

import { DealLineItems } from "@/components/deals/deal-line-items"

/**
 * «Товары» on a deal with a product paid every month (owner 2026-12-05, «Продукты и КП с подпиской»): the line says
 * how it is paid, the amount counts it over twelve months as the server does (src/lib/deals/line-items.ts
 * `dealAmount`), and a price by quantity follows the quantity until someone types one. Real React in jsdom with the
 * real Russian texts; the server is `fetch`.
 */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8"))
const d = ru.dealLines as Record<string, string>
const CAMERA = [{ from: 1, price: 25 }, { from: 6, price: 20 }, { from: 21, price: 15 }]

const SAVED = {
  currency: "AZN",
  total: 2070,
  lines: [
    { id: "l1", productId: "p-cam", name: "Visitor Analytics", sku: null, quantity: 8, unitPrice: 20, discountPct: 0, billingPeriod: "month", unit: "камера", priceTiers: CAMERA },
    { id: "l2", productId: "p-setup", name: "Установка", sku: null, quantity: 1, unitPrice: 150, discountPct: 0, billingPeriod: "once", unit: "филиал", priceTiers: null },
  ],
}

let container: HTMLDivElement
let root: Root

const tidy = (text: string | null | undefined) => (text ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim()
const byTestId = (id: string) => container.querySelector(`[data-testid="${id}"]`)
async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) })
}
const inputsOfRow = (index: number) => [...container.querySelectorAll("tbody tr")][index].querySelectorAll<HTMLInputElement>("input")

beforeEach(async () => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: SAVED }), { status: 200 })))
  const intl = { locale: "ru", timeZone: "Asia/Baku", messages: ru } as Parameters<typeof NextIntlClientProvider>[0]
  await act(async () => root.render(createElement(NextIntlClientProvider, intl, createElement(DealLineItems, { dealId: "deal-1" }))))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("a product the catalog does not have (owner 2026-12-14)", () => {
  it("is made from the search with its price and how it is paid, in the deal's currency, and becomes a line", async () => {
    const sent: Array<Record<string, unknown>> = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body))
        sent.push({ url, ...body })
        return new Response(JSON.stringify({ success: true, data: { id: "p-new", sku: null, productType: "subscription", isActive: true, ...body } }), { status: 201 })
      }
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 })
    }))
    const press = async (element: Element | null | undefined) => {
      expect(element, "the control is on the page").toBeTruthy()
      await act(async () => { (element as HTMLElement).click() })
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    }
    const button = (label: string) => [...container.querySelectorAll("button")].find((b) => tidy(b.textContent) === label)
    await press(button(d.addProduct))
    const search = container.querySelector<HTMLInputElement>(`input[placeholder="${d.searchProduct}"]`)!
    await act(async () => search.focus())
    await type(search, "Route and Field")
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    await press(byTestId("product-create"))

    const po = ru.productOffer
    await press(byTestId("product-quick-save"))
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(po.quickCreate.priceNeeded)
    await type(container.querySelector<HTMLInputElement>("#quick-product-price")!, "1 250,50")
    await press(button(po.billing.month))
    await press(byTestId("product-quick-save"))
    expect(sent).toEqual([{ url: "/api/v1/products", name: "Route and Field", currency: "AZN", priceMode: "fixed", price: 1250.5, billingPeriod: "month", unit: null }])
    expect(container.querySelectorAll("tbody tr")).toHaveLength(3)
    expect(inputsOfRow(2)[1].value).toBe("1250.5")
    expect(byTestId("product-quick-create")).toBeNull()
  })
})

describe("the product list inside a deal (2026-12-22)", () => {
  it("stands in the section's own flow — its frame cuts whatever lies over it — and has no block of options", async () => {
    // On a live deal the list, lying over the section, showed three rows of nineteen: the section is `overflow-hidden`.
    const catalog = [
      { id: "p-crm", name: "CRM", sku: null, productType: "subscription", price: 45, currency: "AZN", billingPeriod: "month", unit: "пользователь", priceMode: "fixed", isActive: true },
      { id: "p-ai", name: "ИИ-ответы", sku: null, productType: "subscription", price: 90, currency: "AZN", billingPeriod: "month", unit: "пакет", priceMode: "fixed", optionalInQuote: true, isActive: true },
    ]
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify({ success: true, data: String(url).startsWith("/api/v1/products") ? catalog : SAVED }), { status: 200 })))
    const add = [...container.querySelectorAll("button")].find((b) => tidy(b.textContent) === d.addProduct)!
    await act(async () => { add.click() })
    const search = container.querySelector<HTMLInputElement>(`input[placeholder="${d.searchProduct}"]`)!
    await act(async () => search.focus())
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

    const list = byTestId("product-picker")!
    expect(list.className).not.toMatch(/(^|\s)absolute(\s|$)/)
    // In a deal an option is a line like any other: it stands with what is paid the same way.
    expect(byTestId("product-block-optional")).toBeNull()
    expect(byTestId("product-group-optional")).toBeNull()
    expect(list.querySelectorAll("[data-product-option]")).toHaveLength(2)
  })
})

describe("a deal's product lines paid every month", () => {
  it("the monthly line says so, and the amount is the subscription over twelve months plus the one-time part", () => {
    expect(tidy(byTestId("deal-line-period")?.textContent)).toBe(`${d.paidMonthly} · ${d.priceByQuantity}`)
    const rows = [...(byTestId("deal-lines-by-period")?.querySelectorAll("div") ?? [])].map((row) => [...row.children].map((cell) => tidy(cell.textContent)))
    expect(rows).toEqual([[d.sumMonthly, "160 AZN"], [d.sumOnce, "150 AZN"]])
    expect(tidy(byTestId("deal-lines-total")?.textContent)).toBe("2 070 AZN")
    expect(tidy(container.textContent)).toContain(d.totalNoteRecurring.replace("{months}", "12"))
  })

  it("more cameras reach the next step of the price; a typed price stays when the quantity changes", async () => {
    const [qty, price] = inputsOfRow(0)
    await type(qty, "21")
    expect(price.value).toBe("15")
    // 21 × 15 = 315 a month × 12 + 150
    expect(tidy(byTestId("deal-lines-total")?.textContent)).toBe("3 930 AZN")

    await type(price, "14")
    await type(qty, "5")
    expect(price.value).toBe("14")
    expect(tidy(byTestId("deal-lines-total")?.textContent)).toBe("990 AZN")
  })
})
