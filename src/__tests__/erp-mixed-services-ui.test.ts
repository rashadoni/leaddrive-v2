// @vitest-environment jsdom
/**
 * Goods and services in one document on the screen (ERP card 047p, rules B-905–B-908; docs/mockups/erp-services): the steps, the sheet beside them and
 * the tabs of the table ask, say and send the same. What the posting writes is proved on Postgres (erp-mixed-services-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "" }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse", useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "superadmin" } }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { StockDocumentPage } from "@/components/erp/stock-documents"
import { commandsOf, type DocumentKind } from "@/lib/erp/documents"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const API = "/api/v1/warehouse"

const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })
const ENTITIES = [{ id: "ld", name: "LD TEST MMC" }]
const WAREHOUSES = [{ id: "main", name: "Əsas anbar", responsible: "Nigar Səfərova" }, { id: "shop", name: "Mağaza anbarı", responsible: null }]
const PARTIES = [{ id: "supplier", name: "Kofe İdxal MMC", last: { date: "2026-12-20T11:00:00", count: 3, total: "383.50" } }]
const GOODS = [
  { id: "bean", name: "Qəhvə dənəli 1 kq", unit: "ədəd", vatRate: "18", price: "14.20", stock: "75.000", usual: true },
  { id: "tea", name: "Qara çay 100 q", unit: "ədəd", vatRate: "18", price: "", stock: "0.000", usual: false },
]
const FRESH = { legalEntityId: "ld", date: "2026-12-23T11:08:00", priceMode: "on_top", warehouseId: "main", operation: "goods", commands: commandsOf(null) }
const LINE = { lineNo: 1, itemId: "bean", itemName: "Qəhvə dənəli 1 kq", unit: "ədəd", quantity: "20.000", price: "14.20", amount: "284.00", vatRate: "18", vat: "51.1200", total: "335.12" }
const card = (state: "draft" | "posted" | "marked", kind: "receipt" | "sale" = "receipt", more: Record<string, unknown> = {}) => ({
  id: "d1", kind, legalEntityId: "ld", legalEntityName: "LD TEST MMC", number: "LD00-000037", date: "2026-12-23T11:08:00", state, priceMode: "on_top", comment: "", authorName: "admin",
  totals: { amount: "284.00", vat: "51.12", total: "335.12" }, operation: "goods", counterpartyId: "supplier", counterpartyName: "Kofe İdxal MMC", warehouseId: "main", warehouseName: "Əsas anbar",
  toWarehouseId: null, toWarehouseName: "", incomingNumber: "", incomingDate: null, lines: [LINE], commands: commandsOf(state, kind), basedOn: kind === "receipt" ? ["transfer", "sale"] : [], updatedAt: "2026-12-23T07:08:00.000Z", ...more,
})
/** «Без договора» stands by itself in every document: the question of contracts has its own tests (erp-contracts-debt-ui.test.ts). */
const CONTRACTS = [{ id: "none", kind: "supplier", legalEntityId: "ld", legalEntityName: "LD TEST MMC", counterpartyId: "supplier", counterpartyName: "", number: "", date: null, name: "Müqaviləsiz", validTo: null, closed: false, signed: false, without: true, updatedAt: "2026-12-22T10:00:00.000Z" }]
const SERVICES = [{ id: "ship", name: "Çatdırılma", unit: "ədəd", vatRate: "18", price: "25.00", erpKind: "services" }, { id: "fit", name: "Quraşdırma", unit: "ədəd", vatRate: "18", price: "", erpKind: "services" }]
const COSTS = { usual: { account: "721.05", itemId: "" }, items: [], accounts: [["711.05", "Sair satış xərcləri"], ["721.05", "Sair inzibati xərclər"], ["202.03.1", "İstehsal xərcləri"], ["731.10", "Digər xərclər"]].map(([code, name]) => ({ code, name, byItem: false })) }
/** What every document asks beside itself. `guarded` — the books refuse to take more than there is. */
const around = (kind: DocumentKind) => (call: Call) => {
  if (call.url === `${API}/warehouses`) return ok({ warehouses: WAREHOUSES, mainId: "main", mayWrite: true })
  if (call.url.startsWith(`${API}/contracts?`)) return ok({ contracts: CONTRACTS, mayWrite: true })
  if (call.url === `${API}/documents/${kind}/parties`) return ok({ parties: PARTIES })
  if (call.url === `${API}/documents/${kind}/new`) return ok({ document: FRESH, legalEntities: ENTITIES })
  if (call.url.startsWith(`${API}/nomenclature?kind=services`)) return ok({ items: SERVICES, mayWrite: true })
  if (call.method === "POST" && call.url === `${API}/nomenclature`) return ok({ id: "made" }, 201)
  if (call.url.startsWith("/api/v1/accounting/document-accounts")) return ok({ kinds: {}, settlement: {}, names: {}, items: { bean: "goods", ship: "services", fit: "services" }, costs: COSTS })
  if (call.url.startsWith(`${API}/documents/${kind}/goods?`)) return ok({ items: GOODS, total: 9, held: { bean: "75.000" }, guarded: kind !== "receipt" && kind !== "surplus" })
  return null
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = ""
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = respond(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  expect(onError).not.toHaveBeenCalled()
})

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  for (let turn = 0; turn < 4; turn += 1) await settle(5)
}
const find = <T extends Element = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const at = <T extends Element = HTMLElement>(id: string): T => {
  const found = find<T>(id)
  if (!found) throw new Error(`nothing on the screen for ${id}`)
  return found
}
const text = (id: string) => at(id).textContent
const press = async (id: string) => { await act(async () => at(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
async function type(id: string, value: string) {
  const el = at<HTMLInputElement>(id)
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
  await settle(5)
}
const page = (id: string, kind: DocumentKind = "receipt") => createElement(StockDocumentPage, { kind, id })

const sent = () => calls.find((one) => one.method === "POST" && one.url.includes("/documents/"))!.body as { warehouseId: unknown; lines: Record<string, unknown>[] }

describe("services beside the goods", () => {
  it("u2-B-905: a sale takes both on one step; the sheet has two parts, the stock moves for the goods alone", async () => {
    respond = (call) => (call.method === "POST" && call.url.endsWith("/documents/sale") ? ok({ document: card("posted", "sale") }, 201) : around("sale")(call))
    await show(page("new", "sale"))
    await press("party-supplier")
    await press("step-next")
    await press("goods-bean")
    await press("service-ship")
    expect([at<HTMLInputElement>("line-price-2").value, at("service-ship").getAttribute("aria-pressed"), find("service-where-2")]).toEqual(["25,00", "true", null])
    expect([text("paper-goods"), text("paper-services")]).toEqual(["Mallar", "Xidmətlər"])
    expect([text("stock-change")!.includes("Çatdırılma"), text("service-change")]).toEqual([false, "Xidmət nəyi dəyişəcəkÇatdırılmaAnbar dəyişmir, gəlir artır25,00 ₼"])
    expect([text("mixed-goods"), text("mixed-services"), text("mixed-total")]).toEqual(["Mallar14,20 ₼", "Xidmətlər25,00 ₼", "Cəmi46,26 ₼"])
    await press("step-next")
    expect([text("fact-goods"), text("fact-services")]).toEqual([expect.stringContaining("Qəhvə dənəli"), expect.stringContaining("Çatdırılma, 1 ədəd")])
    await press("step-post")
    expect(sent().lines.map((line) => [line.itemId, line.price, "intoPrice" in line])).toEqual([["bean", "14,20", false], ["ship", "25,00", false]])
  })

  it("u2-B-905: services alone need no warehouse; a new one is written on the spot with its price", async () => {
    respond = (call) => (call.method === "POST" && call.url.endsWith("/documents/sale") ? ok({ document: card("posted", "sale", { warehouseId: null, warehouseName: "", lines: [{ ...LINE, itemId: "made", itemName: "Təlim", service: true }] }) }, 201) : around("sale")(call))
    await show(page("new", "sale"))
    await press("party-supplier")
    await press("without-warehouse")
    expect([at("without-warehouse").getAttribute("aria-pressed"), at("warehouse-main").getAttribute("aria-pressed"), text("paper-no-warehouse")]).toEqual(["true", "false", "Anbar: lazım deyil"])
    await press("step-next")
    expect(find("goods-cards")).toBeNull()
    await press("service-new")
    await type("service-new-name", "Təlim")
    await type("service-new-price", "200")
    await act(async () => at("service-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    await settle(5)
    expect(calls.find((one) => one.method === "POST")).toMatchObject({ url: `${API}/nomenclature`, body: { erpKind: "services", name: "Təlim", price: 200 } })
    await press("step-next")
    expect(text("fact-warehouse")).toContain("lazım deyil")
    await press("step-post")
    expect(sent()).toMatchObject({ warehouseId: null, lines: [{ itemId: "made", price: "200,00" }] })
    expect(text("document-done")).toContain("Xidmət satıldı")
  })

  it("u2-B-906, u2-B-907: a receipt asks where each service goes; into the price — it says who gets how much", async () => {
    respond = (call) => (call.method === "POST" && call.url.endsWith("/documents/receipt") ? ok({ document: card("posted") }, 201) : around("receipt")(call))
    await show(page("new"))
    await press("party-supplier")
    await press("step-next")
    await press("goods-bean")
    await press("service-ship")
    await type("line-price-2", "60")
    await press("step-next")
    // Not said: the step stays, and the question says so.
    expect(text("problem-costAccount-2")).toBe("Seçin: xidmət hara yazılsın")
    await press("where-2-sales")
    expect(text("where-says-2")).toBe("Bu ayın xərci olacaq: 711.05 Sair satış xərcləri. Malın qiyməti dəyişmir.")
    await press("where-2-goods")
    expect([text("where-says-2"), at("where-2-sales").getAttribute("aria-pressed")]).toEqual(["60,00 ₼ mallar arasında bölünəcək: Qəhvə dənəli 1 kq 60,00 ₼", "false"])
    await press("step-next")
    expect(text("fact-services")).toContain("malın qiymətinə")
    await press("step-post")
    expect(sent().lines).toMatchObject([{ itemId: "bean" }, { itemId: "ship", price: "60,00", intoPrice: true }])
    expect(sent().lines[0]).not.toHaveProperty("intoPrice")
  })

  it("the table keeps goods and services on two tabs, with the place of each service in its row", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    const both = [LINE, { ...LINE, lineNo: 2, itemId: "ship", itemName: "Çatdırılma", quantity: "1.000", price: "60.00", amount: "60.00", vat: "10.8000", total: "70.80", service: true, intoPrice: false, costAccount: "", costItemId: "" }]
    respond = (call) => (call.url === `${API}/documents/receipt/d1` ? ok({ document: card("draft", "receipt", { lines: both }), legalEntities: ENTITIES }) : around("receipt")(call))
    await show(page("d1"))
    expect([text("tab-goods"), text("tab-services"), find("line-quantity-1") !== null, find("line-quantity-2")]).toEqual(["Mallar · 1", "Xidmətlər · 1", true, null])
    // Pressed to post, it opens the tab where the answer is missing.
    await press("command-post")
    expect([at("tab-services").getAttribute("aria-selected"), text("problem-costAccount-2")]).toEqual(["true", "Seçin: xidmət hara yazılsın"])
    const place = at<HTMLSelectElement>("line-place-2")
    await act(async () => { place.value = "goods"; place.dispatchEvent(new Event("change", { bubbles: true })) })
    await press("line-add")
    expect([text("tab-services"), text("tab-goods")]).toEqual(["Xidmətlər · 2", "Mallar · 1"])
    await press("line-remove-3")
    await press("command-post")
    expect(calls.find((one) => one.method === "PATCH")!.body).toMatchObject({ lines: [{ itemId: "bean" }, { itemId: "ship", intoPrice: true }] })
  })

  it("the written document names each service with where it went, in every language", async () => {
    const both = [LINE, { ...LINE, lineNo: 2, itemId: "ship", itemName: "Çatdırılma", quantity: "1.000", service: true, intoPrice: true }, { ...LINE, lineNo: 3, itemId: "fit", itemName: "Quraşdırma", quantity: "1.000", service: true, intoPrice: false, costAccount: "711.05" }]
    for (const [locale, place] of [["az", "Malın qiymətinə"], ["ru", "В цену товара"], ["en", "Into the price of the goods"]] as const) {
      respond = (call) => (call.url === `${API}/documents/receipt/d1` ? ok({ document: card("posted", "receipt", { lines: both }), legalEntities: ENTITIES }) : around("receipt")(call))
      await act(async () => root.unmount())
      root = createRoot(container)
      await show(page("d1"), locale)
      const goods = text("document-goods")!
      expect([goods.includes(place), goods.includes("711.05"), goods.includes("+20"), goods.includes("+1")], locale).toEqual([true, true, true, false])
    }
  })
})
