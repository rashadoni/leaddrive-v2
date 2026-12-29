// @vitest-environment jsdom
/**
 * A scanner on the warehouse (ERP card 047e; the owner's drawing docs/mockups/erp-barcodes): the code goes into the document
 * from any place of the page, a code nobody has is asked about once, a shelf is counted by scanning, an item keeps its
 * codes, labels are printed as many as came. The scanner here is what it is to a browser: keys pressed very fast.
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
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "superadmin" } }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { ItemBarcodes } from "@/components/erp/item-barcodes"
import { LabelsPage } from "@/components/erp/labels"
import { NomenclatureCard } from "@/components/erp/nomenclature-card"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { commandsOf, type DocumentKind } from "@/lib/erp/documents"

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

const ENTITIES = [{ id: "ld", name: "Nümunə Ticarət MMC" }]
const WAREHOUSES = [{ id: "main", name: "Əsas anbar", responsible: null }]
const COFFEE = { id: "coffee", name: "Qəhvə dənələri, 1 kq", unit: "ədəd", vatRate: "18", price: "18.40", stock: "24.000", usual: true }
const CUPS = { id: "cups", name: "Fincan dəsti", unit: "ədəd", vatRate: "18", price: "14.00", stock: "6.000", usual: true }
const CONTRACT = { id: "none", kind: "supplier", legalEntityId: "ld", counterpartyId: "supplier", counterpartyName: "", number: "", date: null, name: "Müqaviləsiz", validTo: null, closed: false, signed: false, without: true, updatedAt: "" }
const card = (kind: DocumentKind, state: "draft" | "posted", more: Record<string, unknown> = {}) => ({
  id: "d1", kind, legalEntityId: "ld", legalEntityName: ENTITIES[0].name, number: "NT00-000037", date: "2026-12-29T09:08:00", state, priceMode: "on_top", comment: "", authorName: "admin",
  totals: { amount: "0.00", vat: "0.00", total: "0.00" }, operation: "goods", counterpartyId: "supplier", counterpartyName: "Nümunə İdxal MMC", warehouseId: "main", warehouseName: "Əsas anbar",
  toWarehouseId: null, toWarehouseName: "", incomingNumber: "", incomingDate: null, lines: [], commands: commandsOf(state, kind), basedOn: [], updatedAt: "2026-12-29T07:08:00.000Z", ...more,
})
/** Whose code is whose; what is given while the page is open is remembered, as the books do. */
let codes: Record<string, string>
let mayTeach: boolean
const around = (kind: DocumentKind) => (call: Call): Answer => {
  const url = new URL(call.url, "http://x"), path = url.pathname.slice(API.length), query = url.searchParams
  if (path === "/warehouses") return ok({ warehouses: WAREHOUSES, mainId: "main", mayWrite: true })
  if (path === "/contracts") return ok({ contracts: [CONTRACT], mayWrite: true })
  if (path === `/documents/${kind}/parties`) return ok({ parties: [{ id: "supplier", name: "Nümunə İdxal MMC", last: { date: "2026-12-20T11:00:00", count: 3, total: "383.50" } }] })
  if (path === `/documents/${kind}/new`) return ok({ document: { legalEntityId: "ld", date: "2026-12-29T09:08:00", priceMode: "on_top", warehouseId: "main", operation: "goods", counterpartyId: "supplier", counterpartyName: "Nümunə İdxal MMC", commands: commandsOf(null), lines: [] }, legalEntities: ENTITIES })
  if (path === `/documents/${kind}/advances`) return ok({ advances: [] })
  if (path === `/documents/${kind}/goods`) return ok({ items: [COFFEE, CUPS].filter((one) => one.name.toLowerCase().includes((query.get("search") ?? "").toLowerCase())), total: 2, held: {}, lastPrices: {}, guarded: false })
  if (path === `/documents/${kind}/fill`) return ok({ lines: [COFFEE, CUPS].map((one) => ({ itemId: one.id, itemName: one.name, unit: one.unit, quantity: one.stock })) })
  if (path === `/documents/${kind}/d1`) return call.method === "GET" ? ok({ document: card(kind, "draft"), legalEntities: ENTITIES }) : ok({ document: card(kind, "draft") })
  if (path === `/documents/${kind}/scan`) {
    const code = query.get("code")!
    if (codes[code] === "rent") return { status: 409, body: { code: "CODE_NOT_GOODS", name: "Ofis icarəsi" } }
    return ok({ item: [COFFEE, CUPS].find((one) => one.id === codes[code]) ?? null, offered: codes[code] ? [] : [CUPS], mayTeach })
  }
  if (path === "/barcodes" && call.method === "POST" && call.body.code) {
    if (codes[call.body.code] && codes[call.body.code] !== call.body.itemId) return { status: 409, body: { code: "CODE_TAKEN", name: COFFEE.name } }
    codes[call.body.code] = call.body.itemId
    return ok({ codes: [], mayWrite: true })
  }
  return null
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.query = ""
  nav.pushed = []
  codes = { "4760001100128": "coffee" }
  mayTeach = true
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = respond(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return answer.body instanceof Blob ? new Response(answer.body) : new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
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
const text = (id: string) => at(id).textContent
const value = (id: string) => at<HTMLInputElement>(id).value
const press = async (id: string) => { await act(async () => at(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
const set = (field: HTMLInputElement, typed: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, typed); field.dispatchEvent(new Event("input", { bubbles: true })) }
/** The keys of a scanner; into a field with the focus they fall as any keys do. */
async function scan(code: string) {
  await act(async () => {
    const to = (document.activeElement ?? document.body) as HTMLElement
    for (const sign of code) {
      to.dispatchEvent(new KeyboardEvent("keydown", { key: sign, code: `Digit${sign}`, bubbles: true, cancelable: true }))
      if (to instanceof HTMLInputElement) set(to, to.value + sign)
    }
    to.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }))
  })
  for (let turn = 0; turn < 4; turn += 1) await settle(5)
}
const scans = () => calls.filter((one) => one.url.includes("/scan?")).length
const taught = () => calls.filter((one) => one.method === "POST" && one.url === `${API}/barcodes`).map((one) => one.body)
const receipt = () => createElement(StockDocumentPage, { kind: "receipt" as const, id: "new" })

describe("a code read into a document", () => {
  it("u2-B-612 the line stands by itself, the same item adds one, and the field that had the focus keeps its own number", async () => {
    respond = around("receipt")
    await show(receipt())
    // Before the goods are on the screen: the code finds its place all the same, and the person is told.
    await scan("4760001100128")
    expect(text("scan-said")).toContain("Qəhvə dənələri, 1 kqSənəddə indi 1 ədəd")
    await press("step-next")
    expect([value("line-quantity-1"), value("line-price-1")]).toEqual(["1", "18,40"])
    await act(async () => at<HTMLInputElement>("line-quantity-1").focus())
    await scan("4760001100128")
    expect(value("line-quantity-1")).toBe("2")
    await act(async () => at<HTMLInputElement>("line-price-1").focus())
    await scan("4760001100128")
    expect([value("line-quantity-1"), value("line-price-1"), text("scan-said")]).toEqual(["3", "18,40", expect.stringContaining("Sənəddə indi 3 ədəd")])
    // The books are asked once: the second box of the same goods waits for no answer.
    expect([scans(), new URL(calls.find((one) => one.url.includes("/scan?"))!.url, "http://x").searchParams.get("counterparty")]).toEqual([1, "supplier"])
  })

  it("u2-B-612 the same in the accountant's sheet, where an empty line is filled first; a code can be typed", async () => {
    respond = around("receipt")
    window.localStorage.setItem("ld-erp-look", "sheet")
    await show(receipt(), "ru")
    await press("line-add")
    await scan("4760001100128")
    expect([container.querySelectorAll("[data-line]").length, value("line-quantity-1")]).toEqual([1, "1"])
    await press("scan-typed")
    await act(async () => set(at<HTMLInputElement>("scan-code"), "4760001100128"))
    await act(async () => at("scan-take").closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    await settle(5)
    expect([value("line-quantity-1"), text("scan-said")]).toEqual(["2", expect.stringContaining("В документе уже 2 ədəd")])
    // What is not a code, and what the warehouse does not keep, is said and goes nowhere.
    codes["4760009900113"] = "rent"
    await scan("4760009900113")
    expect([text("scan-said"), at("scan-said").getAttribute("data-good"), container.querySelectorAll("[data-line]").length]).toEqual([expect.stringContaining("Этот код у товара, который на складе не ведётся: Ofis icarəsi"), "false", 1])
  })

  it("u2-B-612 a posted document is only read: a scan changes nothing in it", async () => {
    respond = (call) => (call.url === `${API}/documents/receipt/d1` ? ok({ document: card("receipt", "posted", { commands: [] }), legalEntities: ENTITIES }) : around("receipt")(call))
    await show(createElement(StockDocumentPage, { kind: "receipt" as const, id: "d1" }))
    await scan("4760001100128")
    expect([find("scan-strip"), find("scan-said"), scans()]).toEqual([null, null, 0])
  })

  it("u2-B-613 a code nobody has is asked about once: the answer is remembered, and every box read meanwhile is counted", async () => {
    respond = around("receipt")
    await show(receipt())
    await scan("8690004400313")
    // Asked where the goods are, whatever step the person was on.
    expect([text("whose-code"), find("goods-cards") !== null]).toEqual([expect.stringContaining("Bu hansı maldır?"), true])
    await scan("8690004400313")
    expect(text("whose-code")).toContain("2 dəfə oxundu.")
    // Known goods go on being scanned while it waits.
    await scan("4760001100128")
    await press("whose-cups")
    expect(taught()).toEqual([{ itemId: "cups", code: "8690004400313" }])
    expect([find("whose-code"), value("line-quantity-1"), value("line-quantity-2")]).toEqual([null, "1", "2"])
    await scan("8690004400313")
    expect([value("line-quantity-2"), scans()]).toEqual(["3", 2])
  })

  it("u2-B-613 any other item is found by name, a new one is made with the code in its hand; a code of another item is refused by name", async () => {
    respond = around("receipt")
    await show(receipt())
    await scan("8690004400313")
    await act(async () => set(at<HTMLInputElement>("whose-search"), "qəhvə"))
    await settle(280)
    expect([find("whose-cups"), find("whose-coffee") !== null, at("whose-new").getAttribute("href")]).toEqual([null, true, "/warehouse/nomenclature/new?barcode=8690004400313"])
    // While the person was looking, somebody gave the code away.
    codes["8690004400313"] = "cups"
    await press("whose-coffee")
    expect([text("scan-said"), find("line-quantity-1")]).toEqual([expect.stringContaining("Bu kod artıq başqa malındır"), null])
    await press("whose-not-now")
    expect(find("whose-code")).toBeNull()
  })

  it("u2-B-618 whoever only sells puts the item into the document, and the code is not remembered", async () => {
    mayTeach = false
    respond = around("sale")
    await show(createElement(StockDocumentPage, { kind: "sale" as const, id: "new" }), "ru")
    await scan("8690004400313")
    expect([text("whose-code"), find("whose-new")]).toEqual([expect.stringContaining("Запоминает код тот, кто пишет документы склада"), null])
    await press("whose-cups")
    expect([taught(), value("line-quantity-1")]).toEqual([[], "1"])
  })

  it("u2-B-614 at the shelf each scan is one more of the item: what the books say is not counted instead of the hands", async () => {
    respond = around("stocktaking")
    await show(createElement(StockDocumentPage, { kind: "stocktaking" as const, id: "d1" }))
    for (let turn = 0; turn < 3; turn += 1) await scan("4760001100128")
    expect([value("shelf-quantity-coffee"), at("shelf-coffee").getAttribute("data-counted"), text("shelf-coffee")]).toEqual(["3", "true", expect.stringContaining("21 ədəd")])
    expect([value("shelf-quantity-cups"), at("shelf-cups").getAttribute("data-counted")]).toEqual(["", "false"])
    // Many of them: the number is typed, and the next box is added to it.
    await act(async () => set(at<HTMLInputElement>("shelf-quantity-coffee"), "20"))
    await scan("4760001100128")
    expect(value("shelf-quantity-coffee")).toBe("21")
  })
})

describe("the codes of an item", () => {
  it("u2-B-611 a code is added by the scanner, one of another item is refused by its name, any can be taken off", async () => {
    let own = [{ code: "8690005500173", since: "2026-12-27", own: false }]
    respond = (call) => {
      if (!call.url.startsWith(`${API}/barcodes`)) return null
      if (call.method === "POST" && call.body.code === "4760001100128") return { status: 409, body: { code: "CODE_TAKEN", name: COFFEE.name } }
      if (call.method === "POST") own = [...own, call.body.own ? { code: "2000000000145", since: "2026-12-29", own: true } : { code: call.body.code, since: "2026-12-29", own: false }]
      if (call.method === "DELETE") own = own.filter((one) => one.code !== new URL(call.url, "http://x").searchParams.get("code"))
      return ok({ codes: own, mayWrite: true })
    }
    await show(createElement(ItemBarcodes, { itemId: "cups" }), "ru")
    expect(text("code-8690005500173")).toContain("Код завода")
    await scan("8690004400313")
    expect(find("code-8690004400313")).not.toBeNull()
    await scan("4760001100128")
    expect([text("code-failed"), find("code-4760001100128")]).toEqual(["Этот код уже у другого товара: Qəhvə dənələri, 1 kq", null])
    await press("code-remove-8690005500173")
    expect(find("code-8690005500173")).toBeNull()
    // u2-B-615: one of the company's own, once.
    await press("code-own")
    expect([text("code-2000000000145"), find("code-own"), at("code-label").getAttribute("href")]).toEqual([expect.stringContaining("Наш код"), null, "/warehouse/labels?items=cups"])
  })

  it("u2-B-613 an item made from an unknown code gets it when it is saved", async () => {
    nav.query = "barcode=8690004400313"
    respond = (call) => call.url === `${API}/units` ? ok({ units: [{ id: "1", code: "796", name: "ədəd", fullName: "", supplied: true }], mayWrite: true, seesCost: true })
      : call.url === `${API}/nomenclature-groups` ? ok({ groups: [] }) : call.url === `${API}/nomenclature/folders` ? ok({ folders: [] })
        : call.method === "POST" && call.url === `${API}/nomenclature` ? ok({ id: "syrup" }, 201) : call.url === `${API}/barcodes` ? ok({ codes: [], mayWrite: true }) : null
    await show(createElement(NomenclatureCard, { id: null }), "ru")
    expect(text("item-with-code")).toContain("8690004400313")
    await act(async () => set(container.querySelector<HTMLInputElement>("#item-name")!, "Сироп ванильный"))
    await press("item-save")
    expect([taught(), nav.pushed]).toEqual([[{ itemId: "syrup", code: "8690004400313" }], ["/warehouse/nomenclature/syrup"]])
  })
})

describe("labels", () => {
  const ROWS = [
    { itemId: "coffee", name: COFFEE.name, unit: "ədəd", code: "4760001100128", price: "26.90", count: 12 }, { itemId: "cups", name: CUPS.name, unit: "ədəd", code: null, price: "24.00", count: 6 },
  ]
  const opened = { location: { href: "" }, close: vi.fn() }
  beforeEach(() => { opened.location.href = ""; vi.stubGlobal("open", vi.fn(() => opened)); URL.createObjectURL = vi.fn(() => "blob:labels") })

  it("u2-B-616 from a receipt as many as came; the number, the paper, the name and the price are the person's; a code is made where there was none", async () => {
    nav.query = "document=d1"
    let printed = false
    respond = (call) => {
      if (call.method === "POST") { printed = true; return { body: new Blob(["%PDF"], { type: "application/pdf" }) } }
      return call.url.startsWith(`${API}/labels?`) ? ok({ rows: call.url.includes("document=") ? ROWS : ROWS.map((row) => ({ ...row, count: 1, code: row.code ?? (printed ? "2000000000145" : null) })), prices: true, mayPrint: true }) : null
    }
    await show(createElement(LabelsPage), "ru")
    expect([text("labels-title"), text("labels-print"), text("label-coffee"), text("label-cups")]).toEqual(["18 этикеток готово", expect.stringContaining("Напечатать 18 этикеток"), expect.stringContaining("26,90"), expect.stringContaining("Кода нет, появится при печати")])
    await act(async () => set(at<HTMLInputElement>("labels-count-cups"), "x"))
    expect([at<HTMLButtonElement>("labels-print").disabled, find("labels-wrong") !== null]).toEqual([true, true])
    await act(async () => set(at<HTMLInputElement>("labels-count-cups"), "2"))
    await press("paper-a4")
    await press("labels-price")
    expect(text("label-coffee")).not.toContain("26,90")
    await press("labels-print")
    expect(calls.find((one) => one.method === "POST")!.body).toEqual({ paper: "a4", name: true, price: false, items: [{ itemId: "coffee", count: 12 }, { itemId: "cups", count: 2 }] })
    expect([opened.location.href, find("labels-printed") !== null, text("labels-rows")]).toEqual(["blob:labels", true, expect.stringContaining("2000000000145")])
    // The number typed stays; the paper is remembered by this browser.
    expect([value("labels-count-cups"), window.localStorage.getItem("ld-erp-label-paper")]).toEqual(["2", "a4"])
  })

  it("u2-B-618 whoever sees no sale prices prints none; whoever does not write the stock prints nothing", async () => {
    nav.query = "items=coffee"
    respond = (call) => (call.url.startsWith(`${API}/labels?`) ? ok({ rows: [{ ...ROWS[0], price: null, count: 1 }], prices: false, mayPrint: false }) : null)
    await show(createElement(LabelsPage))
    expect([find("labels-price"), find("labels-print"), text("labels-may-not")]).toEqual([null, null, "Etiketi anbar sənədlərini yazan çap edir."])
  })

  it("u2-B-616 without a receipt goods are added by the scanner: once more — one more label; an unknown code is said", async () => {
    respond = (call) => {
      const query = new URL(call.url, "http://x").searchParams
      if (call.url.startsWith(`${API}/barcodes?code=`)) return ok({ item: query.get("code") === "4760001100128" ? { id: "coffee", name: COFFEE.name } : null })
      if (call.url === `${API}/documents/receipt`) return ok({ documents: [card("receipt", "posted")], more: false, legalEntities: ENTITIES })
      return call.url.startsWith(`${API}/labels?`) ? ok({ rows: query.get("items") ? [{ ...ROWS[0], count: 1 }] : [], prices: true, mayPrint: true }) : null
    }
    await show(createElement(LabelsPage), "ru")
    expect(at("labels-receipt-d1").getAttribute("href")).toBe("/warehouse/labels?document=d1")
    await scan("4760001100128")
    await scan("4760001100128")
    expect(value("labels-count-coffee")).toBe("2")
    await scan("8690004400313")
    expect(text("labels-failed")).toBe("Код 8690004400313 пока ничей.")
  })
})
