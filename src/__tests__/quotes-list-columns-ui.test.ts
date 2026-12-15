// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ru from "../../messages/ru.json"

/** The quotes list names its products and lets a person choose the columns (owner 2026-12-14). The real page; the server is `fetch`. */
const stable = vi.hoisted(() => ({ router: { push: () => undefined }, session: { data: { user: { id: "u1", role: "admin", organizationId: "org-1" } }, status: "authenticated" } }))
vi.mock("next/navigation", () => ({ useRouter: () => stable.router }))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/cpq/quote-create-dialog", () => ({ QuoteCreateDialog: () => null }))
import QuotesPage from "@/app/(dashboard)/quotes/page"
import { quoteProducts } from "@/lib/cpq/list-columns"

let container: HTMLDivElement
let root: Root
let views: Record<string, unknown>[]
let saved: Record<string, unknown>[]
const quote = (id: string, over: Record<string, unknown>) => ({
  id, quoteNumber: id, version: 1, status: "draft", currency: "AZN", subtotal: "100", totalAmount: "118", validUntil: null, notes: null,
  createdAt: "2026-12-14T08:00:00.000Z", deal: null, creator: { id: "u1", name: "Aysel" }, _count: { lineItems: 1 }, lineItems: [], ...over,
})
beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  views = []
  saved = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response
    if (url.startsWith("/api/v1/saved-views")) {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body))
        saved.push(body)
        return json({ success: true, data: { id: "v-new", userId: "u1", ...body } })
      }
      return json({ success: true, data: views })
    }
    return json({ quotes: [
      quote("KP-1", { deal: { id: "d1", name: "Numune", company: { name: "Numune" } }, lineItems: [{ productName: "CRM" }, { productName: "Təlim" }, { productName: "Kamera" }] }),
      quote("KP-2", { company: { id: "c2", name: "Nümunə 2" }, lineItems: [{ productName: "Visitor Analytics" }] }),
    ] })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
const open = async () => {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "ru", messages: ru as never, timeZone: "UTC" } as never, createElement(QuotesPage))))
  await flush()
}
const heads = () => [...container.querySelectorAll("thead th")].map((th) => th.textContent)
const row = (number: string) => [...container.querySelectorAll("tbody tr")].find((tr) => tr.textContent?.includes(number))
const cellOf = (number: string, head: string) => row(number)!.querySelectorAll("td")[heads().indexOf(head)].textContent
const press = async (target: Element | null | undefined) => { expect(target).toBeTruthy(); await act(async () => { (target as HTMLElement).click() }); await flush() }
const col = ru.quotes.col

describe("the quotes list", () => {
  it("says the customer, the deal and the products each in a column of their own", async () => {
    await open()
    expect(heads()).toEqual([col.number, col.customer, col.deal, col.products, col.status, col.total, col.validUntil, col.created])
    expect(cellOf("KP-1", col.customer)).toBe("Numune")
    expect(cellOf("KP-1", col.deal)).toBe("Numune")
    expect(cellOf("KP-1", col.products)).toBe(`CRM${"Təlim"}и ещё 1`)
    expect(cellOf("KP-2", col.deal)).toBe("—")
    expect(cellOf("KP-2", col.products)).toBe("Visitor Analytics")
  })

  it("is found by a product", async () => {
    await open()
    const input = container.querySelector(`input[placeholder="${ru.quotes.searchPlaceholder}"]`) as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "kamera")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(row("KP-1")).toBeTruthy()
    expect(row("KP-2")).toBeUndefined()
  })

  it("a column is removed in the chooser; a default view brings the chosen columns and the status back", async () => {
    await open()
    await press(container.querySelector("[data-column-chooser-button]"))
    const remove = [...container.querySelectorAll("#list-column-chooser button")].filter((b) => b.textContent?.trim() === ru.listColumns.remove)
    await press(remove[1])
    expect(heads()).not.toContain(col.deal)

    await act(async () => root.unmount())
    root = createRoot(container)
    views = [{ id: "v1", userId: "u1", name: "Товары", isDefault: true, isShared: false, filters: { status: "sent", columns: ["products", "creator"] } }]
    await open()
    expect(heads()).toEqual([col.number, col.products, col.creator])
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("status=sent"))).toBe(true)
  })

  it("a product sold in two lines is named once", () => {
    expect(quoteProducts([{ productName: "CRM" }, { productName: "CRM " }, { productName: "" }])).toEqual({ all: ["CRM"], shown: ["CRM"], more: 0 })
    expect(quoteProducts(undefined).all).toEqual([])
  })
})
