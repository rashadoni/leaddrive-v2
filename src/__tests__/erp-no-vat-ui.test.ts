// @vitest-environment jsdom
/**
 * A company that pays no VAT, as its people see it (ERP card 047m, rules A-13, A-13a): a receipt says that the VAT of the supplier stays in the price, and says it aloud when a changed day has
 * taken it out; a sale has none; a return asks for no account of it; the month has nothing to count. How it is posted is proved in erp-no-vat-postgres.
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
/** Till the end of 2025 the company paid VAT, from January 2026 it does not. */
const ENTITIES = [{ id: "ld", name: "LD TEST MMC", vat: [{ validFrom: "2025-01", exempt: false }, { validFrom: "2026-01", exempt: true }] }, { id: "payer", name: "Nümunə Ticarət MMC" }]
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
/** What every document asks beside itself. `guarded` — the books refuse to take more than there is. */
const around = (kind: DocumentKind) => (call: Call) => {
  if (call.url === `${API}/warehouses`) return ok({ warehouses: WAREHOUSES, mainId: "main", mayWrite: true })
  if (call.url.startsWith(`${API}/contracts?`)) return ok({ contracts: CONTRACTS, mayWrite: true })
  if (call.url === `${API}/documents/${kind}/parties`) return ok({ parties: PARTIES })
  if (call.url === `${API}/documents/${kind}/new`) return ok({ document: FRESH, legalEntities: ENTITIES })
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

const sent = () => calls.find((one) => one.method !== "GET")!.body as { vatInCost?: boolean; date: string; lines: { vatRate: string }[] }
async function date(value: string) {
  const el = at<HTMLInputElement>("document-date")
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })) })
  await settle(5)
}
/** A document of the kind with one of the goods in it, on its last step. */
const last = async (kind: DocumentKind, legalEntityId = "ld") => {
  respond = (call) => (call.url === `${API}/documents/${kind}/new` ? ok({ document: { ...FRESH, legalEntityId }, legalEntities: ENTITIES }) : call.method === "POST" && call.url === `${API}/documents/${kind}` ? ok({ document: card("posted", kind as "receipt" | "sale") }, 201) : around(kind)(call))
  await show(page("new", kind), "ru")
  await press("party-supplier"); await press("step-next"); await press("goods-bean")
  if (!at<HTMLInputElement>("line-price-1").value) await type("line-price-1", "14,20")
  await press("step-next")
}

describe("a company that pays no VAT", () => {
  it("u1-A-13: a receipt starts with the VAT in the price and says why; the person may put it apart", async () => {
    await last("receipt")
    expect([at("vat-in-cost-true").getAttribute("aria-pressed"), at("vat-in-cost-false").getAttribute("aria-pressed"), text("vat-in-cost-means")]).toEqual(["true", "false", "Ваша компания НДС не платит, поэтому НДС поставщика остаётся в цене товара."])
    await press("vat-in-cost-false")
    expect(text("vat-in-cost-means")).toContain("бюджет его не вернёт")
    await press("vat-in-cost-true"); await press("step-post")
    expect([sent().vatInCost, sent().lines[0].vatRate]).toEqual([true, "18"])
  })

  it("u1-A-13a: another day takes the VAT out of the price, as the program does — and here it is said, with the way back", async () => {
    await last("receipt")
    await press("for-accountant")
    expect(find("vat-left")).toBeNull()
    await date("2026-12-20T09:00")
    expect([at("vat-in-cost-true").getAttribute("aria-pressed"), text("vat-left")]).toEqual(["false", "День документа изменился, и НДС снова стоит отдельно от товара. Проверьте, так ли нужно.Вернуть в цену"])
    // Left so, the document is sent with it apart: the program does not put it back by itself.
    await press("vat-back")
    expect([at("vat-in-cost-true").getAttribute("aria-pressed"), find("vat-left")]).toEqual(["true", null])
    await date("2026-12-21T09:00"); await press("step-post")
    expect([sent().vatInCost, sent().date.slice(0, 10)]).toEqual([false, "2026-12-21"])
  })

  it("u1-A-13: a sale stands without VAT, whatever the card of the item says; of a company that pays, nothing of this is seen", async () => {
    await last("sale")
    expect([text("sale-without-vat"), find("price-mode-on_top"), text("paper-totals")]).toEqual(["Ваша компания НДС не платит: в накладной покупателю его нет.", null, "Итого14,20 ₼"])
    await press("step-post")
    expect([sent().vatInCost, sent().lines[0].vatRate]).toEqual([undefined, "none"])
    await act(async () => root.unmount()); root = createRoot(container); calls = []
    await last("receipt", "payer")
    expect([find("vat-in-cost"), find("vat-in-cost-means")]).toEqual([null, null])
    await press("step-post")
    expect("vatInCost" in sent()).toBe(false)
  })

  it("the table has the tick of the program, for any company, and the column of the account of VAT goes with it", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = (call) => (call.url === `${API}/documents/receipt/d1` && call.method === "GET" ? ok({ document: card("draft", "receipt", { vatInCost: true }), legalEntities: ENTITIES, mayWrite: true }) : call.method === "PATCH" ? ok({ document: card("draft", "receipt", { vatInCost: false }) }) : around("receipt")(call))
    await show(page("d1"), "ru")
    const heads = () => [...container.querySelectorAll("th")].map((one) => one.textContent)
    expect([at<HTMLInputElement>("sheet-vat-in-cost").checked, heads().some((one) => one === "Счет НДС")]).toEqual([true, false])
    await press("sheet-vat-in-cost")
    expect([at<HTMLInputElement>("sheet-vat-in-cost").checked, heads().some((one) => one === "Счет НДС")]).toEqual([false, true])
  })
})
