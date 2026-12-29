// @vitest-environment jsdom
/**
 * Goods kept for a customer (ERP card 047f; the owner's drawing docs/mockups/erp-reserve): a deal shows what is on the shelf and keeps it by one press, the list says for whom
 * and until when, a sale of another's goods says whose they are and what can be done, and a customer who thinks gets the goods kept instead of a sale.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse", useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { KeepGoods } from "@/components/erp/keep-goods"
import { KeptOfItem } from "@/components/erp/kept-of-item"
import { ReservedPage } from "@/components/erp/reserved"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { SupplyPage } from "@/components/erp/supply"
import { commandsOf } from "@/lib/erp/documents"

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
const WAREHOUSES = [{ id: "main", name: "Əsas anbar", responsible: null }]
const line = (itemId: string, name: string, needed: string, stock: string, others: string, free: string, mine = "0.000") => ({ itemId, name, unit: "ədəd", needed, stock, others, free, mine })
/** The deal of the drawing: coffee and tea are enough, of five sets of cups four are free. */
const FREE = [line("coffee", "Qəhvə dənələri", "10.000", "24.000", "6.000", "18.000"), line("tea", "Qara çay", "40.000", "84.000", "0.000", "84.000"), line("cups", "Fincan dəsti", "5.000", "6.000", "2.000", "4.000")]
const MINE = [line("coffee", "Qəhvə dənələri", "10.000", "24.000", "6.000", "18.000", "10.000"), line("tea", "Qara çay", "40.000", "84.000", "0.000", "84.000", "40.000"), line("cups", "Fincan dəsti", "5.000", "6.000", "2.000", "4.000", "4.000")]
let kept: null | { id: string; until: string; author: string }
const sheet = (more: Record<string, unknown> = {}) => ({ source: { kind: "deal", id: "d1", label: "Yeni kafe", paid: false }, counterpartyId: "ce", counterparty: "Çay evi MMC", place: { legalEntityId: "ld", warehouseId: "main" }, entities: ENTITIES, warehouses: WAREHOUSES, today: TODAY, days: 14, reservation: kept, mayKeep: true, mayAsk: true, lines: kept ? MINE : FREE, ...more })
/** The deal as the books keep it: what was promised stands there on the next reading. */
const deal = (more: Record<string, unknown> = {}) => (call: Call): Answer => {
  const path = new URL(call.url, "http://x").pathname.slice(API.length)
  if (path === "/reserved/sheet") return ok(sheet(more))
  if (path === "/reserved" && call.method === "POST") { kept = { id: "r1", until: call.body.until, author: "Aysel" }; return ok({ id: "r1" }, 201) }
  if (path === "/reserved/r1" && call.method === "PUT") { kept = { ...kept!, until: call.body.until }; return ok({}) }
  if (path === "/reserved/r1" && call.method === "DELETE") { kept = null; return ok({}) }
  return null
}
const row = (id: string, counterparty: string, until: string, lines: [string, string, string][], more: Record<string, unknown> = {}) => ({ id, counterpartyId: id, counterparty, author: "Aysel", authorId: "a", until, paid: false, source: null, warehouse: "", lines: lines.map(([itemId, quantity, there]) => ({ itemId, name: { coffee: "Qəhvə dənələri", cups: "Fincan dəsti" }[itemId], unit: "ədəd", quantity, kept: there })), ...more })
let rows: ReturnType<typeof row>[]
let settings: { days: number; paid: boolean }
const list = (more: Record<string, unknown> = {}) => (call: Call): Answer => {
  const url = new URL(call.url, "http://x"), path = url.pathname.slice(API.length), id = path.split("/")[2]
  if (path === "/reserved/settings") { settings = call.body; return ok(settings) }
  if (path === "/reserved") return ok({ rows, more: false, counts: { all: rows.length, soon: 1, paid: 1, waits: 0 }, customers: rows.length, total: { quantity: "18.000", unit: "ədəd" }, today: TODAY, settings, mayWrite: true, maySet: true, invoices: true, ...more })
  if (call.method === "DELETE") { rows = rows.filter((one) => one.id !== id); return ok({}) }
  if (call.method === "PUT") { rows = rows.map((one) => (one.id === id ? { ...one, until: call.body.until } : one)); return ok({}) }
  return null
}
const REFUSAL = { code: "KEPT_FOR_OTHERS", itemId: "coffee", item: "Qəhvə dənələri", unit: "ədəd", warehouse: "Əsas anbar", asked: "12.000", stock: "24.000", free: "8.000", line: 1, kept: [{ id: "r1", quantity: "10.000", until: "2027-01-05", counterparty: "Çay evi MMC", author: "Aysel" }, { id: "r2", quantity: "6.000", until: "2026-12-30", counterparty: "Bakı Kofe Evi", author: "" }] }
const SOLD = { id: "s1", kind: "sale", legalEntityId: "ld", legalEntityName: ENTITIES[0].name, number: "NT00-000001", date: "2026-12-29T09:08:00", state: "posted", priceMode: "on_top", comment: "", authorName: "admin", totals: { amount: "0.00", vat: "0.00", total: "0.00" }, operation: "goods", counterpartyId: "gm", counterpartyName: "Gözəl Market MMC", warehouseId: "main", warehouseName: "Əsas anbar", toWarehouseId: null, toWarehouseName: "", incomingNumber: "", incomingDate: null, lines: [], commands: commandsOf("posted", "sale"), basedOn: [], updatedAt: "2026-12-29T07:08:00.000Z" }
/** A new sale of twelve kilos of coffee to somebody else; the books refuse it while more is promised than is left. */
let refuse: boolean
const sale = (call: Call): Answer => {
  const url = new URL(call.url, "http://x"), path = url.pathname.slice(API.length)
  if (path === "/warehouses") return ok({ warehouses: WAREHOUSES, mainId: "main", mayWrite: true })
  if (path === "/contracts") return ok({ contracts: [{ id: "none", kind: "customer", legalEntityId: "ld", counterpartyId: "gm", counterpartyName: "", number: "", date: null, name: "Müqaviləsiz", validTo: null, closed: false, signed: false, without: true, updatedAt: "" }], mayWrite: true })
  if (path === "/documents/sale/new") return ok({ document: { legalEntityId: "ld", date: "2026-12-29T09:08:00", priceMode: "on_top", warehouseId: "main", operation: "goods", counterpartyId: "gm", counterpartyName: "Gözəl Market MMC", commands: commandsOf(null), lines: [{ itemId: "coffee", itemName: "Qəhvə dənələri", unit: "ədəd", quantity: "12.000", price: "26.90", vatRate: "18" }] }, legalEntities: ENTITIES })
  if (path === "/documents/sale/advances") return ok({ advances: [] })
  if (path === "/documents/sale/goods") return ok({ items: [{ id: "coffee", name: "Qəhvə dənələri", unit: "ədəd", vatRate: "18", price: "26.90", stock: "24.000", free: "8.000", usual: true }, { id: "tea", name: "Qara çay", unit: "ədəd", vatRate: "18", price: "3.50", stock: "84.000", usual: true }], total: 2, held: {}, lastPrices: {}, guarded: true })
  if (path === "/documents/sale" && call.method === "POST") return refuse ? { status: 409, body: REFUSAL } : ok({ document: SOLD }, 201)
  if (path === "/reserved/r1" && call.method === "DELETE") return ok({})
  if (path === "/reserved" && call.method === "GET") return ok({ rows: [], more: false, counts: {}, customers: 0, total: null, today: TODAY, settings: { days: 14, paid: false } })
  if (path === "/reserved" && call.method === "POST") return ok({ id: "r9" }, 201)
  return null
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.query = ""
  kept = null
  settings = { days: 14, paid: false }
  refuse = true
  rows = [row("r2", "Bakı Kofe Evi", "2026-12-30", [["coffee", "6.000", "6.000"]], { source: { kind: "quote", id: "q1", label: "KP-2026-018" } }), row("r3", "Ofis Servis MMC", "2027-01-02", [["cups", "5.000", "4.000"]], { paid: true, source: { kind: "invoice", id: "i1", label: "INV-00214" } })]
  nav.pushed = []
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true, procurement: true, crm: true } }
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
const tags = () => [...container.querySelectorAll("[data-testid=keep-lines] > li")].map((one) => one.querySelector("[data-testid=kept-bar]")!.textContent)

describe("a deal and its goods on the shelf", () => {
  it("u2-B-622, u2-B-623: says what is short, keeps the whole of the deal until a day by one press, and then says so", async () => {
    respond = deal()
    await show(createElement(KeepGoods, { kind: "deal", id: "d1" }), "ru")
    expect(text("keep-open")).toBe("Не хватает: 1 из 3 товаровСколько есть на складе")
    await press("keep-ask")
    expect(tags()).toEqual(["другим 6 ədədсвободно 18 ədəd", "свободно 84 ədəd", "другим 2 ədədсвободно 4 ədəd"])
    expect([at("keep-7").getAttribute("aria-pressed"), find("keep-30"), text("keep-confirm"), find("keep-ask")]).toEqual(["true", null, "Отложить 54 ədəd", null])
    // Longer than the company allows: said at the field, and nothing goes.
    await type("keep-until", "2027-02-20")
    expect([text("problem-until"), at<HTMLButtonElement>("keep-confirm").disabled]).toEqual(["В компании откладывают не больше чем на 14 дней.", true])
    await press("keep-3")
    await press("keep-confirm")
    // All five sets are promised, though four are there: the fifth stands behind the customer when it comes.
    expect(sent("POST")).toEqual([["/reserved", { source: { kind: "deal", id: "d1" }, legalEntityId: "ld", warehouseId: "main", until: "2027-01-01", items: [{ itemId: "coffee", quantity: "10.000" }, { itemId: "tea", quantity: "40.000" }, { itemId: "cups", quantity: "5.000" }] }]])
    expect([text("keep-open"), text("keep-short")]).toEqual(["Отложено 54 ədəd до 1 январяСвернуть", "Чего не хватает, встанет за этим клиентом само, когда придёт. Заказать"])
    expect(tags()[2]).toBe("этому клиенту 4 ədədдругим 2 ədədсвободно 0 ədəd")
  })

  it("u2-B-625, u2-B-626: from what is kept a sale is made, the day is moved, and the goods are let go", async () => {
    kept = { id: "r1", until: "2027-01-01", author: "Aysel" }
    respond = deal()
    await show(createElement(KeepGoods, { kind: "deal", id: "d1" }))
    expect(at("keep-sell").getAttribute("href")).toBe("/warehouse/sales/new?reservation=r1")
    await press("keep-longer")
    await press("keep-14")
    expect(text("keep-confirm")).toBe("12 yanvar gününə qədər uzat")
    await press("keep-confirm")
    expect(sent("PUT")).toEqual([["/reserved/r1", { until: "2027-01-12" }]])
    await press("keep-free")
    expect([sent("DELETE").length, at("keep-goods").dataset.kept, Boolean(find("keep-ask"))]).toEqual([1, "false", true])
  })

  it("u2-B-622: without a customer it asks for one; whoever only looks has no presses; without «Склад» or goods nothing is drawn", async () => {
    respond = deal({ counterpartyId: null, counterparty: "" })
    await show(createElement(KeepGoods, { kind: "deal", id: "d1" }), "ru")
    await press("keep-ask")
    expect([text("keep-no-customer"), find("keep-confirm")]).toEqual(["Сначала выберите компанию клиента: кому откладываем?", null])
    respond = deal({ mayKeep: false })
    await show(createElement(KeepGoods, { key: "looks", kind: "quote", id: "q1" }))
    expect([Boolean(find("keep-goods")), find("keep-ask")]).toEqual([true, null])
    respond = deal({ lines: [] })
    await show(createElement(KeepGoods, { key: "none", kind: "deal", id: "d2" }))
    expect(find("keep-goods")).toBeNull()
    session.user = { ...session.user, role: "admin", modules: { crm: true } }
    calls = []
    respond = deal()
    await show(createElement(KeepGoods, { key: "crm", kind: "deal", id: "d3" }))
    expect([find("keep-goods"), calls.length]).toEqual([null, 0])
  })
})

describe("for whom goods are kept", () => {
  it("u2-B-626, u2-B-627: a card for each customer with the day and the reason; what ends tomorrow is red, what is paid says «ship it»", async () => {
    respond = list()
    await show(createElement(ReservedPage), "ru")
    expect(text("reserved-title")).toBe("Для 2 клиентов отложено 18 ədəd")
    expect(["all", "soon", "paid", "waits"].map((one) => find(`reserved-${one}`)?.textContent ?? null)).toEqual(["2все", "1кончается сегодня или завтра", "1оплачено, можно отгружать", null])
    expect(text("kept-r2")).toContain("Aysel · предложение KP-2026-018кончается завтра")
    expect(text("kept-r3")).toContain("ещё 4 дняоплачено, отгрузитеFincan dəstiна складе пока 4 ədəd5 ədəd")
    // An invoice is shipped as an invoice, anything else — from the promise itself.
    expect([...container.querySelectorAll("[data-testid=kept-sell]")].map((one) => one.getAttribute("href"))).toEqual(["/warehouse/sales/new?reservation=r2", "/warehouse/sales/new?invoice=i1"])
    await press("reserved-soon")
    expect(new URL(calls.at(-1)!.url, "http://x").searchParams.get("group")).toBe("soon")
  })

  it("u2-B-626: a day is moved and the goods are let go on the card itself", async () => {
    respond = list()
    await show(createElement(ReservedPage))
    await press("kept-longer")
    await press("keep-14")
    await press("kept-confirm")
    expect(sent("PUT")).toEqual([["/reserved/r2", { until: "2027-01-12" }]])
    expect(text("kept-r2")).toContain("daha 14 gün")
    await press("kept-free")
    expect([sent("DELETE"), find("kept-r2")]).toEqual([[["/reserved/r2", null]], null])
  })

  it("u2-B-623, u2-B-627: the rule of the company: how many days, and a paid invoice kept by itself; whoever may not set it does not see it", async () => {
    respond = list()
    await show(createElement(ReservedPage), "ru")
    await type("rule-days", "0")
    expect([text("reserve-rules"), at<HTMLButtonElement>("rule-save").disabled]).toEqual([expect.stringContaining("Впишите от 1 до 365 дней."), true])
    await type("rule-days", "7")
    await press("rule-save")
    await press("rule-paid")
    expect(sent("PUT")).toEqual([["/reserved/settings", { days: 7, paid: false }], ["/reserved/settings", { days: 7, paid: true }]])
    respond = list({ maySet: false, mayWrite: false })
    await show(createElement(ReservedPage, { key: "looks" }), "ru")
    expect([find("reserve-rules"), find("kept-sell"), find("kept-free"), Boolean(find("kept-r2"))]).toEqual([null, null, null, true])
  })

  it("u2-B-622: while nothing is kept the page says where goods are kept from", async () => {
    rows = []
    respond = list({ total: null, counts: { all: 0, soon: 0, paid: 0, waits: 0 } })
    await show(createElement(ReservedPage), "ru")
    expect([text("reserved-title"), at("reserved-page").textContent]).toEqual(["Никому ничего не отложено", expect.stringContaining("Откройте сделку, предложение или счёт и нажмите «Отложить товар».")])
    expect([find("reserved-all"), Boolean(find("reserve-rules"))]).toEqual([null, true])
  })
})

describe("a sale of what is promised to another", () => {
  const newSale = () => createElement(StockDocumentPage, { kind: "sale" as const, id: "new" })

  it("u2-B-624: says whose the goods are, and one press leaves what is free", async () => {
    respond = sale
    await show(newSale(), "ru")
    await press("step-post")
    expect(text("kept-for-others")).toContain("12 ədəd продать нельзя: 16 ədəd отложено другим клиентамQəhvə dənələri: на складе 24 ədəd, свободно 8 ədəd.")
    expect([...container.querySelectorAll<HTMLElement>("[data-kept]")].map((one) => one.textContent)).toEqual([expect.stringContaining("Çay evi MMC, до 5 январяОб этом узнает тот, кто отложил: Aysel.10 ədəd"), expect.stringContaining("Bakı Kofe Evi, до 30 декабря6 ədəd")])
    await press("take-free")
    expect(find("kept-for-others")).toBeNull()
    refuse = false
    await press("step-post")
    expect(sent("POST").map(([, body]) => body.lines[0].quantity)).toEqual(["12,000", "8"])
  })

  it("u2-B-624, u2-B-626: a promise is let go on the spot, and the sale goes with the same numbers", async () => {
    respond = sale
    await show(newSale())
    await press("step-post")
    await press("let-go-r1")
    // Eighteen are free now, twelve are asked for: nothing stands in the way.
    expect([sent("DELETE"), find("kept-for-others")]).toEqual([[["/reserved/r1", null]], null])
    refuse = false
    await press("step-post")
    expect(sent("POST").at(-1)![1].lines[0].quantity).toBe("12,000")
  })

  it("u2-B-621: the tile of an item says how much of it is free", async () => {
    respond = sale
    await show(newSale(), "ru")
    await press("step-goods")
    expect([text("goods-coffee"), text("goods-tea")]).toEqual([expect.stringContaining("свободно 8 из 24 ədəd"), expect.stringContaining("на складе 84 ədəd")])
  })

  it("u2-B-622: a customer who thinks — the goods are kept, and no sale is written", async () => {
    respond = sale
    await show(newSale(), "ru")
    await press("keep-instead-open")
    await press("keep-instead-confirm")
    expect(sent("POST")).toEqual([["/reserved", { counterpartyId: "gm", legalEntityId: "ld", warehouseId: "main", until: "2027-01-05", items: [{ itemId: "coffee", quantity: "12.000" }] }]])
    expect(nav.pushed).toEqual(["/warehouse/reserved"])
  })
})

describe("where else it is seen", () => {
  it("u2-B-621: the story of an item names the customers and what is free; kept for nobody — nothing is drawn", async () => {
    rows = [row("r2", "Bakı Kofe Evi", "2026-12-30", [["coffee", "6.000", "6.000"]]), row("r1", "Çay evi MMC", "2027-01-05", [["coffee", "10.000", "10.000"]])]
    respond = list()
    const story = (key: string) => createElement(KeptOfItem, { key, itemId: "coffee", places: [{ quantity: "20.000" }, { quantity: "4.000" }], unit: "ədəd" })
    await show(story("some"), "ru")
    expect(text("kept-of-item")).toBe("ОтложеноСвободно: 8 ədədBakı Kofe Evi, до 30 декабря6 ədədÇay evi MMC, до 5 января10 ədəd")
    rows = []
    await show(story("none"), "ru")
    expect(find("kept-of-item")).toBeNull()
  })

  it("u2-B-628: «Что скоро закончится?» says how much of the stock is promised", async () => {
    const item = { id: "coffee", name: "Qəhvə dənələri", unit: "ədəd", held: "24.000", promised: "16.000", used: "98.000", usedDays: 28, leadDays: 7, leadFrom: "orders", keepDays: 21, pack: "12.000", own: false, daily: "3.500", days: 2, left: 0, least: "24.500", most: "98.000", order: "96.000", group: "now", empty: 5, coming: [], supplier: null, price: null }
    respond = (call) => (call.url.startsWith(`${API}/supply`) ? ok({ items: [item], counts: { now: 1, soon: 0, coming: 0, enough: 0 }, more: false, today: TODAY, legalEntities: ENTITIES, mayAsk: true, purchasing: true, prices: false }) : null)
    await show(createElement(SupplyPage), "ru")
    expect([text("supply-promised-coffee"), at("supply-promised-coffee").getAttribute("href")]).toEqual(["из них 16 ədəd отложено клиентам", "/warehouse/reserved"])
  })
})
