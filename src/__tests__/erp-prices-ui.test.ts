// @vitest-environment jsdom
/**
 * «Цены» (ERP card 047g; the owner's drawing docs/mockups/erp-prices): what each item costs and what stays of it, goods bought dearer get a new price by one press, many are
 * changed after they were seen, a customer is put to a price of their own, and a sale takes it — or says that it is cheaper than the purchase.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.pushed.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse", useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { PriceChangePage } from "@/components/erp/price-change"
import { PriceItemPage } from "@/components/erp/price-item"
import { PriceKindPage } from "@/components/erp/price-kind"
import { PriceRisePage } from "@/components/erp/price-rise"
import { PricesPage } from "@/components/erp/prices"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { commandsOf } from "@/lib/erp/documents"
import { byRule, changedBy, inPriceGroup, keepShare, PRICE_GROUPS, stays, type PriceGroup, type PriceKind } from "@/lib/erp/prices"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any
type Answer = { status?: number; body: unknown } | null
let calls: Call[] = []
let respond: (call: Call) => Answer = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const API = "/api/v1/warehouse"
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })

const TODAY = "2026-12-29"
const ENTITIES = [{ id: "ld", name: "Nümunə Ticarət MMC" }]
/** The goods of the drawing: coffee, cups and chocolate were bought dearer, tea was not. */
const GOODS = [
  { id: "coffee", name: "Qəhvə dənələri", unit: "kq", price: "26.90", before: "18.40", purchase: "20.10" }, { id: "cups", name: "Fincan dəsti", unit: "ədəd", price: "24.00", before: "14.00", purchase: "15.20" },
  { id: "tea", name: "Qara çay", unit: "ədəd", price: "3.50", before: null, purchase: "2.10" }, { id: "salt", name: "Duz", unit: "ədəd", price: "0.50", before: null, purchase: "0.70" },
]
const RETAIL_KIND: PriceKind = { id: "retail", name: "", basis: "hand", percent: "0", step: "0.10" }
const WHOLE: PriceKind = { id: "whole", name: "Topdan", basis: "retail", percent: "12", step: "0.10" }
/** The books behind the screens: what is written stands there on the next reading. */
const fresh = () => ({
  prices: Object.fromEntries(GOODS.map((one) => [one.id, one.price])) as Record<string, string>, looked: new Set<string>(), kinds: [RETAIL_KIND, WHOLE] as PriceKind[], customers: [{ id: "ce", name: "Çay evi MMC", lastSale: "2026-12-20" }] as { id: string; name: string; lastSale: string | null }[],
  own: {} as Record<string, string>, ahead: [] as { id: string; kindId: string; from: string; count: number }[], guard: false, mayWrite: true, seesCost: true, buys: "whole",
})
let state: ReturnType<typeof fresh>
const priceOf = (kindId: string, id: string) => (kindId === "retail" ? state.prices[id] : state.own[id] ?? byRule(state.kinds.find((one) => one.id === kindId)!, { retail: state.prices[id], purchase: null, rate: "18", mode: "on_top" }))
const rowsOf = (kindId: string) => GOODS.map((one) => {
  const price = priceOf(kindId, one.id)
  return { id: one.id, name: one.name, unit: one.unit, price, own: kindId === "retail" || one.id in state.own, byOffer: false, rate: "18", purchase: state.seesCost ? one.purchase : null, before: kindId === "retail" && !state.looked.has(one.id) ? one.before : null, stays: state.seesCost ? stays(price, one.purchase, "18", "on_top") : null, next: null }
})
const may = () => ({ seesCost: state.seesCost, mayWrite: state.mayWrite, maySet: state.mayWrite })
const books = (call: Call): Answer => {
  const url = new URL(call.url, "http://x"), path = url.pathname.slice(API.length), ask = url.searchParams
  if (path === "/prices" && call.method === "GET") {
    const kindId = ask.get("kind") || "retail", all = rowsOf(kindId), group = (ask.get("group") || "all") as PriceGroup, words = (ask.get("search") ?? "").toLowerCase()
    return ok({ rows: all.filter((row) => inPriceGroup(row, group) && row.name.toLowerCase().includes(words)), more: false, counts: Object.fromEntries(PRICE_GROUPS.map((one) => [one, all.filter((row) => inPriceGroup(row, one)).length])), kinds: state.kinds.map((one) => ({ ...one, customers: one.id === "whole" ? state.customers.length : 0 })), kindId, mode: "on_top", today: TODAY, ahead: state.ahead, guard: state.guard, ...may() })
  }
  if (path === "/prices" && call.method === "POST") {
    const now = call.body.from === TODAY, list = call.body.prices as { itemId: string; price: string | null }[]
    if (now) for (const one of list) { if (call.body.kindId === "retail") { state.prices[one.itemId] = one.price!; state.looked.add(one.itemId) } else if (one.price) state.own[one.itemId] = one.price; else delete state.own[one.itemId] }
    else state.ahead = [{ id: "c1", kindId: call.body.kindId, from: call.body.from, count: list.length }]
    return ok({ id: "c1", count: list.length, from: call.body.from, now, itemIds: list.map((one) => one.itemId) }, 201)
  }
  if (path === "/prices/dearer") return state.mayWrite ? ok({ mode: "on_top", step: "0.10", today: TODAY, rows: rowsOf("retail").filter((row) => row.before).map((row) => ({ id: row.id, name: row.name, unit: row.unit, price: row.price, before: row.before, purchase: row.purchase, stoodStays: stays(row.price, row.before, "18", "on_top"), stays: row.stays, offer: keepShare(row.price!, row.before!, row.purchase!, "0.10"), rate: "18" })) }) : { status: 403, body: { code: "FORBIDDEN" } }
  if (path === "/prices/keep") { for (const id of call.body.itemIds) state.looked.add(id); return ok({ count: call.body.itemIds.length }) }
  if (path === "/prices/preview") return ok({ rows: rowsOf(call.body.kindId).filter((row) => call.body.of.what === "all" || call.body.of.itemIds?.includes(row.id)).map((row) => { const price = changedBy(row.price!, call.body.percent, call.body.step); return { id: row.id, name: row.name, unit: row.unit, was: row.price, price, purchase: row.purchase, stays: stays(price, row.purchase, "18", "on_top") } }) })
  if (path === "/prices/settings") { state.guard = call.body.guard; return ok({ guard: state.guard }) }
  if (path === "/prices/kinds" && call.method === "POST") return call.body.name === "Topdan" ? { status: 409, body: { code: "NAME_TAKEN" } } : ok({ id: "k2" }, 201)
  if (path === "/prices/kinds/whole" && call.method === "PUT") { state.kinds = [RETAIL_KIND, { ...WHOLE, ...call.body }]; return ok({}) }
  if (path === "/prices/kinds/whole" && call.method === "DELETE") return ok({})
  if (path === "/prices/changes/c1") { state.ahead = []; return ok({}) }
  if (path === "/prices/customers" && call.method === "GET") return ask.get("kind") ? ok({ customers: state.customers }) : ok({ kindId: state.buys, kinds: state.kinds })
  if (path === "/prices/customers" && call.method === "PUT") { state.customers = call.body.kindId === "retail" ? state.customers.filter((one) => one.id !== call.body.counterpartyId) : [...state.customers, { id: call.body.counterpartyId, name: "Ofis Servis MMC", lastSale: null }]; return ok({ kindId: call.body.kindId }) }
  if (path === "/counterparties") return ok({ counterparties: [{ id: "os", name: "Ofis Servis MMC", voen: "" }], folders: [] })
  if (path === "/nomenclature/folders") return ok({ folders: [{ id: "f1", name: "Kofe və çay", parentId: null }] })
  if (path === "/documents/receipt") return ok({ documents: [] })
  if (path === "/nomenclature") return ok({ items: GOODS.filter((one) => one.name.toLowerCase().includes((ask.get("search") ?? "").toLowerCase())).map(({ id, name, unit }) => ({ id, name, unit })) })
  if (path === "/prices/items/coffee") return ok({ id: "coffee", name: GOODS[0].name, unit: "kq", byOffer: false, mode: "on_top", today: TODAY, rate: "18", purchase: state.seesCost ? "20.10" : null, stays: state.seesCost ? stays(state.prices.coffee, "20.10", "18", "on_top") : null, kinds: state.kinds.map((one) => { const price = priceOf(one.id, "coffee"); return { ...one, price, own: one.id === "retail" || "coffee" in state.own, stays: state.seesCost ? stays(price, "20.10", "18", "on_top") : null } }), sold: [{ from: "2026-03-01", price: "25.90" }, { from: "2026-08-01", price: "26.90" }], paid: state.seesCost ? [{ from: "2026-02-01", price: "18.40" }, { from: "2026-12-15", price: "20.10" }] : [], ...may() })
  // A new sale to the customer of the drawing.
  if (path === "/warehouses") return ok({ warehouses: [{ id: "main", name: "Əsas anbar", responsible: null }], mainId: "main", mayWrite: true })
  if (path === "/contracts") return ok({ contracts: [{ id: "none", kind: "customer", legalEntityId: "ld", counterpartyId: "ce", counterpartyName: "", number: "", date: null, name: "Müqaviləsiz", validTo: null, closed: false, signed: false, without: true, currency: "AZN" }], mayWrite: true })
  if (path === "/documents/sale/new") return ok({ document: { legalEntityId: "ld", date: "2026-12-29T09:08:00", priceMode: "on_top", warehouseId: "main", operation: "goods", counterpartyId: "ce", counterpartyName: "Çay evi MMC", commands: commandsOf(null), lines: SOLD.map(([itemId, quantity, price]) => ({ itemId, itemName: GOODS.find((one) => one.id === itemId)!.name, unit: "ədəd", quantity, price, vatRate: "18" })) }, legalEntities: ENTITIES })
  if (path === "/documents/sale/advances") return ok({ advances: [] })
  if (path === "/documents/sale/goods") {
    const kindId = ask.get("priceKind") || state.buys, own = (ask.get("own") ?? "").split(",").filter(Boolean)
    return ok({ items: GOODS.map((one) => ({ id: one.id, name: one.name, unit: one.unit, vatRate: "18", price: priceOf(kindId, one.id), stock: "50.000", usual: true })), ...(state.seesCost ? { bought: Object.fromEntries(GOODS.map((one) => [one.id, one.purchase])) } : {}), ownPrices: Object.fromEntries(own.map((id) => [id, priceOf(kindId, id)])), total: 4, lastPrices: {}, held: Object.fromEntries(own.map((id) => [id, "50.000"])), guarded: true })
  }
  if (path === "/documents/sale" && call.method === "POST") return { status: 409, body: { code: "SALE_AT_LOSS", line: 2, lines: [2] } }
  return null
}
let SOLD: [string, string, string][] = []

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.query = ""
  state = fresh()
  nav.pushed = []
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true } }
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
const at = <T extends Element = HTMLElement>(id: string): T => { const found = find<T>(id); if (!found) throw new Error(`nothing on the screen for ${id}`); return found }
const text = (id: string) => at(id).textContent!.replace(/\s+/g, " ").trim()
const press = async (id: string) => { await act(async () => at(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
const set = (field: HTMLInputElement, typed: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, typed); field.dispatchEvent(new Event("input", { bubbles: true })) }
const type = async (id: string, typed: string) => { await act(async () => set(at<HTMLInputElement>(id), typed)); await settle(5) }
const sent = (method: string) => calls.filter((one) => one.method === method).map((one) => [one.url.slice(API.length), one.body])
const labels = (id: string) => [...container.querySelectorAll(`[data-testid="${id}"]`)].map((one) => one.textContent!.replace(/\s+/g, " ").trim())

describe("the prices of the company", () => {
  it("u2-B-631, u2-B-635, u2-B-636: what an item costs and what stays of it; what was bought dearer leads to its price; what is sold at a loss is red", async () => {
    respond = books
    await show(createElement(PricesPage), "ru")
    expect([text("prices-title"), at("prices-rise").getAttribute("href"), text("price-kind-retail"), text("price-kind-whole")]).toEqual(["2 товара подорожали в закупке, а цена прежняя", "/warehouse/prices/rise", "Розничнаяу каждого товара своякасса, этикетки, сделки", "Topdanна 12 % ниже розничной1 клиент"])
    expect(text("price-coffee")).toBe("QDQəhvə dənələriзакупка 18,40 → 20,10закупка 20,10+6,8026,90 ₼")
    expect([text("price-salt"), labels("price-loss").length]).toEqual(["DDuzдешевле закупкизакупка 0,70−0,200,50 ₼", 1])
    await press("prices-group-loss")
    expect(labels("price-rows")).toEqual(["DDuzдешевле закупкизакупка 0,70−0,200,50 ₼"])
    // Another kind — other prices of the same goods, and nothing about what is dearer.
    await press("price-kind-whole")
    expect([text("prices-title"), text("price-coffee").endsWith("23,70 ₼"), at("prices-pdf").getAttribute("href"), at("prices-change").getAttribute("href")]).toEqual(["Цены", true, "/api/v1/warehouse/prices/list?kind=whole&lang=ru", "/warehouse/prices/change?kind=whole"])
  })

  it("u2-B-636: a seller sees the prices and neither the purchase nor the presses", async () => {
    respond = books
    Object.assign(state, { mayWrite: false, seesCost: false })
    await show(createElement(PricesPage))
    expect([text("price-coffee"), find("prices-change"), find("prices-rise"), find("price-kind-new"), find("prices-guard"), find("prices-group-loss")]).toEqual(["QDQəhvə dənələri26,90 ₼", null, null, null, null, null])
  })

  it("u2-B-632: prices typed one under another go in together from a day, a wrong one is said, and what waits can be taken back", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = books
    await show(createElement(PricesPage), "ru")
    await type("sheet-price-tea", "3,9")
    await type("sheet-price-salt", "abc")
    expect([text("sheet-wrong"), at<HTMLButtonElement>("sheet-write").disabled]).toEqual(["Цена пишется цифрами, например 12,50. Неверных: 1", true])
    await type("sheet-price-salt", "0.90")
    await press("from-month")
    expect(text("sheet-write")).toBe("Поставить 2 цены с 1 января")
    await press("sheet-write")
    expect(sent("POST")).toEqual([["/prices", { kindId: "retail", from: "2027-01-01", prices: [{ itemId: "tea", price: "3.90" }, { itemId: "salt", price: "0.90" }] }]])
    expect([text("prices-written"), text("prices-ahead")]).toEqual(["Новые цены 2 товаров начнут действовать с 1 январяДо этого дня остаётся прежняя цена.Закрыть", "У 2 товаров новая цена с 1 января · РозничнаяОтменить"])
    await press("ahead-c1")
    await press("ahead-yes")
    expect([sent("DELETE").map(([url]) => url), find("prices-ahead")]).toEqual([["/prices/changes/c1"], null])
  })

  it("u2-B-637: «Не продавать дешевле закупки» is turned on by one press", async () => {
    respond = books
    await show(createElement(PricesPage), "ru")
    await press("guard-switch")
    expect([sent("PUT"), text("prices-guard").includes("в убыток не продаст")]).toEqual([[["/prices/settings", { guard: true }]], true])
  })
})

describe("what was bought dearer", () => {
  it("u2-B-635: was, is and will be; one price is moved, another stays, and one press writes both answers", async () => {
    respond = books
    await show(createElement(PriceRisePage), "ru")
    // 26.90 × 20.10 / 18.40 = 29.385 → 29.40; what stayed 8.50 is 9.30 now.
    expect([labels("rise-was"), labels("rise-is"), labels("rise-will")]).toEqual([["закупка 18,40+8,50", "закупка 14,00+10,00"], ["закупка 20,10+6,80", "закупка 15,20+8,80"], ["закупка 20,10+9,30", "закупка 15,20+10,90"]])
    await press("rise-price-coffee-less")
    await press("rise-keep-cups")
    expect([at<HTMLInputElement>("rise-price-coffee").value, text("rise-stands"), text("rise-write")]).toEqual(["29,30", "Цена остаётся 24,00", "Поставить 1 цену с сегодня"])
    await press("rise-write")
    expect(sent("POST")).toEqual([["/prices", { kindId: "retail", from: TODAY, prices: [{ itemId: "coffee", price: "29.30" }] }], ["/prices/keep", { itemIds: ["cups"] }]])
    // The label on the shelf is old now; nothing else is dearer.
    expect([text("rise-title"), at("written-labels").getAttribute("href")]).toEqual(["Ничего не подорожало", "/warehouse/labels?items=coffee"])
  })
})

describe("a change of many", () => {
  it("u2-B-633: seen before it is written; a loss is named, one is left out, and exactly what stood there is sent", async () => {
    respond = books
    await show(createElement(PriceChangePage), "ru")
    await settle(260)
    expect([text("change-row-coffee"), text("change-write")]).toEqual(["QDQəhvə dənələri26,90 → 28,20закупка 20,10+8,10", "Поставить 4 цены с сегодня"])
    expect(text("change-loss")).toBe("1 товар станет дешевле закупки: каждая продажа в убыток.")
    await press("change-leave-salt")
    expect([find("change-loss"), text("change-write")]).toEqual([null, "Поставить 3 цены с сегодня"])
    await type("percent-value", "-10")
    await act(async () => at("percent-value").dispatchEvent(new FocusEvent("focusout", { bubbles: true })))
    await settle(260)
    await press("from-tomorrow")
    await press("change-write")
    expect(sent("POST").at(-1)).toEqual(["/prices", { kindId: "retail", from: "2026-12-30", prices: [{ itemId: "coffee", price: "24.20" }, { itemId: "cups", price: "21.60" }, { itemId: "tea", price: "3.20" }] }])
    expect(find("written-labels")).toBeNull()
  })

  it("u2-B-633: nothing is chosen yet — it says what to do and sends nothing", async () => {
    respond = books
    await show(createElement(PriceChangePage), "ru")
    await press("change-items")
    expect([text("change-nothing"), find("change-write")]).toEqual(["Выберите товары — результат появится здесь.", null])
    await type("change-goods-input", "çay")
    await settle(260)
    await press("change-goods-tea")
    await settle(260)
    expect([text("change-picked"), labels("change-row-tea").length, find("change-row-coffee")]).toEqual(["Qara çay", 1, null])
  })
})

describe("one kind of price", () => {
  it("u2-B-631: a new one is shown on the company's own goods; without a name it is not made; a name that is taken is said", async () => {
    respond = books
    await show(createElement(PriceKindPage, { id: "new" }), "ru")
    expect([text("kind-example-price"), find("kind-customers")]).toEqual(["24,20 ₼", null])
    await press("kind-save")
    expect([text("kind-name-problem"), sent("POST")]).toEqual(["Напишите название.", []])
    await press("percent-more")
    await press("step-1.00")
    expect(text("kind-example-price")).toBe("24,00 ₼")
    await type("kind-name", "Topdan")
    await press("kind-save")
    expect(text("kind-failed")).toBe("Такое название уже есть.")
    await type("kind-name", "Diler")
    await press("basis-hand")
    expect([find("percent"), text("kind-by-hand").startsWith("Цены впишете потом")]).toEqual([null, true])
    await press("kind-save")
    expect([sent("POST").at(-1), nav.pushed]).toEqual([["/prices/kinds", { name: "Diler", basis: "hand", percent: "0", step: "1.00" }], ["/warehouse/prices/kinds/k2"]])
  })

  it("u2-B-634: a customer is found and put to the price, taken off by one press; the kind is closed after a question", async () => {
    respond = books
    await show(createElement(PriceKindPage, { id: "whole" }), "ru")
    expect([text("kind-title"), text("customer-ce")]).toEqual(["Topdan", "ÇEÇay evi MMCпоследняя покупка 20 декабря Убрать"])
    await type("customer-search", "Ofis")
    await settle(260)
    await press("customer-add-os")
    expect([sent("PUT").at(-1), text("customer-os")]).toEqual([["/prices/customers", { counterpartyId: "os", kindId: "whole" }], "OSOfis Servis MMCещё не покупал Убрать"])
    await press("customer-remove-ce")
    expect([sent("PUT").at(-1), find("customer-ce")]).toEqual([["/prices/customers", { counterpartyId: "ce", kindId: "retail" }], null])
    await press("kind-close")
    expect(sent("DELETE")).toEqual([])
    await press("kind-close-yes")
    expect([sent("DELETE").map(([url]) => url), nav.pushed]).toEqual([["/prices/kinds/whole"], ["/warehouse/prices"]])
  })
})

describe("one item", () => {
  it("u2-B-638: the year is drawn, each kind says what stays, and a new price is set in place", async () => {
    respond = books
    await show(createElement(PriceItemPage, { id: "coffee" }), "ru")
    expect([text("item-stays"), text("item-kind-whole"), at("story").querySelector("svg")!.getAttribute("aria-label")]).toEqual(["С каждой продажи (kq) вам остаётся 6,80 ₼.", "Topdanна 12 % ниже розничной23,70 ₼Изменитьзакупка 20,10+3,60", "Цена продажи: 25,90 (1 марта), 26,90 (1 августа). Закупка: 18,40 (1 февраля), 20,10 (15 декабря)."])
    await press("item-change-whole")
    await type("item-price", "22")
    await act(async () => at("item-price").dispatchEvent(new FocusEvent("focusout", { bubbles: true })))
    await press("item-write")
    expect(sent("POST")).toEqual([["/prices", { kindId: "whole", from: TODAY, prices: [{ itemId: "coffee", price: "22.00" }] }]])
    expect([text("item-kind-whole").startsWith("Topdanсвоя цена22,00 ₼"), find("written-labels")]).toEqual([true, null])
    // Its own price goes, and the rule counts again.
    await press("item-change-whole")
    await press("item-rule")
    expect([sent("POST").at(-1), text("item-kind-whole").includes("23,70")]).toEqual([["/prices", { kindId: "whole", from: TODAY, prices: [{ itemId: "coffee", price: null }] }], true])
  })
})

describe("a sale", () => {
  const sale = () => createElement(StockDocumentPage, { kind: "sale" })
  it("u2-B-634: says at which price the customer buys; a line of another price is offered it, and another kind reprices what stands there", async () => {
    respond = books
    SOLD = [["coffee", "12.000", "26.90"], ["tea", "40.000", "3.10"]]
    await show(sale(), "ru")
    await press("step-goods")
    await settle(20)
    expect([text("sale-kind-name"), text("sale-kind-differs")]).toEqual(["Цена этого клиента: Topdan", "В 1 строке другая цена.Поставить: Topdan"])
    await press("sale-kind-put")
    expect([at<HTMLInputElement>("line-price-1").value, find("sale-kind-differs")]).toEqual(["23,70", null])
    await press("sale-kind-other")
    await press("sale-kind-retail")
    expect([at<HTMLInputElement>("line-price-1").value, at<HTMLInputElement>("line-price-2").value, text("sale-kind-name")]).toEqual(["26,90", "3,50", "Цена этого клиента: Розничная"])
  })

  it("u2-B-637: a line below the purchase says so and offers the customer's price; whoever does not see the purchase is stopped by the books with the line named", async () => {
    respond = books
    SOLD = [["coffee", "12.000", "23.70"], ["cups", "3.000", "15.00"]]
    await show(sale(), "ru")
    await press("step-goods")
    await settle(20)
    expect([find("line-loss-1"), text("line-loss-2")]).toEqual([null, "Дешевле закупки: купили по 15,20 ₼ без НДС.Поставить 21,10"])
    await press("line-loss-put-2")
    expect([at<HTMLInputElement>("line-price-2").value, find("line-loss-2")]).toEqual(["21,10", null])
    await press("step-next")
    await press("step-post")
    expect(container.textContent).toContain("Цена ниже закупки, строка: 2.")
  })

  it("u2-B-634: with the retail price alone there is nothing to choose, and nothing is shown", async () => {
    respond = books
    state.kinds = [RETAIL_KIND]
    state.buys = "retail"
    SOLD = [["coffee", "12.000", "26.90"]]
    await show(sale(), "ru")
    await press("step-goods")
    await settle(20)
    expect([find("sale-kind"), at<HTMLInputElement>("line-price-1").value]).toEqual([null, "26,90"])
  })
})
