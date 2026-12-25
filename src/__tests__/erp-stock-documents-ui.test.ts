// @vitest-environment jsdom
/**
 * ERP card 017 as a person sees it: «Malların mədaxilə yazılması», «Malların silinməsi», «Tələbnamə qaiməsi» — their place
 * in the menu, the lists, the heads and the lines without what they do not have — and «Qalıqların daxil edilməsi» with a
 * warehouse in each line and the lines read from a table.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "" }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
const session = vi.hoisted(() => ({ user: { id: "u1", role: "admin", plan: "enterprise", addons: [] as string[], modules: { warehouse: true } as Record<string, boolean> } }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse", useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { OpeningList, RequisitionList, StockDocumentPage, SurplusList, WriteoffList } from "@/components/erp/stock-documents"
import { commandsOf, type DocumentKind } from "@/lib/erp/documents"
import { buildModuleWall } from "@/lib/module-wall"
import { isMenuEntry, navItems } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()

const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })
const URL_OF = (kind: DocumentKind) => `/api/v1/warehouse/documents/${kind}`
const ENTITIES = [{ id: "ld", name: "LD TEST MMC", bankAccount: "" }]
const WAREHOUSES = [{ id: "main", name: "Əsas anbar" }, { id: "second", name: "İkinci anbar" }]
const LINE = { lineNo: 1, itemId: "item-a", itemName: "Un", unit: "ədəd", quantity: "3.000", price: "0.00", amount: "0.00", vatRate: "none", vat: "0.0000", total: "0.00", warehouseId: null, warehouseName: "" }
const card = (kind: DocumentKind, more: object = {}) => ({
  id: "d1", kind, legalEntityId: "ld", legalEntityName: "LD TEST MMC", number: "LD00-000001", date: "2026-05-10T10:00:00", state: "draft", priceMode: "on_top", comment: "Qeyd",
  authorName: "admin", totals: { amount: "0.00", vat: "0.00", total: "0.00" }, operation: null, counterpartyId: null, counterpartyName: "", warehouseId: "main", warehouseName: "Əsas anbar",
  incomingNumber: "", incomingDate: null, invoiceId: null, invoice: null, bankAccount: "", basis: "", costAccountsInLines: false,
  lines: [LINE], commands: commandsOf("draft", kind), basedOn: [], updatedAt: "2026-12-23T10:00:00.000Z", ...more,
})
const fresh = (kind: DocumentKind) => ok({ document: {
  legalEntityId: "ld", date: "2026-05-10T10:00:00", priceMode: "on_top", warehouseId: "main", operation: null, commands: commandsOf(null, kind),
  counterpartyId: null, counterpartyName: "", invoice: null, lines: [], left: [],
}, legalEntities: ENTITIES, invoicesOpen: false })
/** The server for one kind: a new document, the written one, the item search. */
const server = (kind: DocumentKind, written: object = {}) => (call: Call) => {
  if (call.url === `${URL_OF(kind)}/new`) return fresh(kind)
  if (call.url.startsWith("/api/v1/warehouse/nomenclature?")) return ok({ items: [{ id: "item-a", name: "Un", unit: "ədəd", vatRate: "18" }] })
  if (call.method !== "GET") return ok({ document: card(kind, written) }, 201)
  return call.url === `${URL_OF(kind)}/d1` ? ok({ document: card(kind, written), legalEntities: ENTITIES, invoicesOpen: false }) : null
}
const common = (call: Call) => (call.url === "/api/v1/warehouse/warehouses" ? ok({ warehouses: WAREHOUSES, mainId: "main", mayWrite: true }) : null)

beforeEach(() => {
  // The rules of the program are proved on the accountant's sheet; the simple look stands on the same form (erp-steps-ui).
  window.localStorage.setItem("ld-erp-look", "sheet")
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = ""
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const sent = init?.body
    const call = { method: init?.method ?? "GET", url, body: sent instanceof FormData ? sent : sent ? JSON.parse(String(sent)) : null }
    calls.push(call)
    const answer = common(call) ?? respond(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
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
  await settle()
  await settle()
}
const maybe = (selector: string) => container.querySelector(selector)
const at = <T extends Element = HTMLElement>(selector: string): T => {
  const found = container.querySelector<T>(selector)
  if (!found) throw new Error(`nothing on the screen for ${selector}`)
  return found
}
const text = (selector: string) => at(selector).textContent
const press = async (el: Element) => { await act(async () => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle() }
async function type(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
  await settle()
}
const labels = () => [...container.querySelectorAll('[data-testid="document-head"] label, [data-testid="document-head"] > div > span')].map((one) => one.textContent?.trim())
const headers = () => [...container.querySelectorAll('[data-testid="document-lines"] thead th')].map((th) => th.textContent).slice(0, -1)
const listHeaders = () => [...container.querySelectorAll("thead th[data-column]")].map((th) => th.textContent)
const page = (kind: DocumentKind, id: string) => createElement(StockDocumentPage, { kind, id })
/** The item of the first line, found and taken. */
const pickItem = async () => {
  await type(at<HTMLInputElement>('[data-testid^="line-item-"]'), "un")
  await settle(300)
  await press(at('[data-testid="item-results"] button'))
}
const lastBody = () => calls.filter((one) => one.method === "POST").at(-1)?.body as Record<string, unknown> & { lines: Record<string, unknown>[] }
const stocktaking = () => buildModuleWall(navItems.filter(isMenuEntry)).blocks.flatMap((block) => block.modules).find((one) => one.id === "warehouse")!.groups.find((one) => one.id === "stocktaking")!

describe("the stock documents without a counterparty", () => {
  it("u2-B-441: «Malların mədaxilə yazılması» stands under «İnventarlaşdırma» of the warehouse and is made by hand from its list", async () => {
    expect(stocktaking().work.map((one) => one.item.href)).toContain("/warehouse/surpluses")
    expect(words("az").moduleWall.groups.warehouse.stocktaking).toMatch(/^İnventarlaşdırma/)
    respond = () => ok({ documents: [card("surplus", { state: "posted", totals: { amount: "1800.00", vat: "0.00", total: "1800.00" } })], more: false, mayWrite: true })
    await show(createElement(SurplusList))
    expect(at('[data-testid="document-create"]').getAttribute("href")).toBe("/warehouse/surpluses/new")
    expect([text('[data-cell="number"]'), text('[data-cell="warehouse"]'), text('[data-cell="total"]')]).toEqual(["LD00-000001", "Əsas anbar", "1 800,00"])
  })

  it("u2-B-451: «Malların silinməsi» stands under «İnventarlaşdırma» too and is made by hand; its list has no sum", async () => {
    expect(stocktaking().work.map((one) => one.item.href)).toContain("/warehouse/write-offs")
    respond = () => ok({ documents: [card("writeoff")], more: false, mayWrite: true })
    await show(createElement(WriteoffList))
    expect(at('[data-testid="document-create"]').getAttribute("href")).toBe("/warehouse/write-offs/new")
    expect(listHeaders()).toEqual(["Tarix", "Nömrə", "Anbar", "Təşkilat", "Şərh"])
  })

  it("u2-B-444#017: the head and the lines of «Оприходование» — the stocktaking, the price kind, «Əsas»; the price and the sum, no VAT", async () => {
    respond = server("surplus")
    await show(page("surplus", "new"))
    expect(labels()).toEqual(["Nömrə", "Tarix", "Təşkilat", "Anbar", "İnventarlaşdırma", "Qiymətlərin növü"])
    expect(text('[data-testid="document-price-kind"]')).toBe("<yoxdur>")
    expect(text('[data-testid="document-tab"]')).toBe("Mallar")
    expect(headers()).toEqual(["N", "Nomenklatura", "Miqdar", "Qiymət", "Məbləğ", "Uçot hesabı"])
    expect([maybe('[data-testid="document-prices"]'), maybe('[data-testid="document-counterparty"]'), maybe('[data-testid="total-vat"]')]).toEqual([null, null, null])
    await type(at<HTMLInputElement>('[data-testid="document-basis"]'), "Sayım aktı")
    await press(at('[data-testid="line-add"]'))
    await pickItem()
    await type(at<HTMLInputElement>('[data-testid="line-quantity-1"]'), "2")
    await type(at<HTMLInputElement>('[data-testid="line-price-1"]'), "1800")
    expect([text('[data-testid="line-amount-1"]'), text('[data-testid="total-total"]')]).toEqual(["3 600,00", "3 600,00"])
    await press(at('[data-testid="command-write"]'))
    expect(lastBody()).toMatchObject({ warehouseId: "main", basis: "Sayım aktı", lines: [{ itemId: "item-a", quantity: "2,000", price: "1 800,00" }] })
    expect(lastBody()).not.toHaveProperty("counterpartyId")
  })

  it("u2-B-444a: a chosen item stands with the price of its last purchase in the document's organization; the price can be changed", async () => {
    respond = (call) => (call.url.startsWith("/api/v1/warehouse/nomenclature?")
      ? ok({ items: [{ id: "item-a", name: "Un", unit: "ədəd", vatRate: "18", price: "100.00" }, { id: "item-b", name: "Şəkər", unit: "kq", vatRate: "18", price: "" }] }) : server("surplus")(call))
    await show(page("surplus", "new"))
    await press(at('[data-testid="line-add"]'))
    await pickItem()
    expect(calls.filter((one) => one.url.includes("/nomenclature?")).at(-1)!.url).toContain("document=surplus&organization=ld")
    const price = () => at<HTMLInputElement>('[data-testid="line-price-1"]').value
    expect([price(), text('[data-testid="line-amount-1"]')]).toEqual(["100,00", "100,00"])
    await type(at<HTMLInputElement>('[data-testid="line-price-1"]'), "95")
    await press(at('[data-testid="command-write"]'))
    expect(lastBody().lines).toEqual([{ itemId: "item-a", quantity: "1", price: "95,00" }])
  })

  it("u2-B-442: without a price «Оприходование» is posted by quantity", async () => {
    respond = server("surplus", { state: "posted", commands: commandsOf("posted", "surplus") })
    await show(page("surplus", "new"))
    await press(at('[data-testid="line-add"]'))
    await pickItem()
    await press(at('[data-testid="command-post"]'))
    expect(maybe('[data-testid="problem-price-1"]')).toBeNull()
    expect(lastBody()).toMatchObject({ post: true, lines: [{ itemId: "item-a", quantity: "1" }] })
    expect(lastBody().lines[0]).not.toHaveProperty("price")
    // What was not given is shown empty, not as a price of nothing.
    expect(at<HTMLInputElement>('[data-testid="line-price-1"]').value).toBe("")
    expect(text('[data-testid="document-posted"]')).toContain("mal anbardadır")
  })

  it("u2-B-452: «Malların silinməsi» asks the item and the quantity alone", async () => {
    respond = server("writeoff")
    await show(page("writeoff", "d1"))
    expect(headers()).toEqual(["N", "Nomenklatura", "Miqdar", "Uçot hesabı"])
    expect([maybe('[data-testid="document-totals"]'), maybe('[data-testid="document-prices"]'), maybe('[data-testid="line-price-1"]')]).toEqual([null, null, null])
  })

  it("u2-B-454#017: the head of «Malların silinməsi» — the stocktaking and «Əsas», no price kind", async () => {
    respond = server("writeoff", { basis: "Çatışmır" })
    await show(page("writeoff", "d1"))
    expect(labels()).toEqual(["Nömrə", "Tarix", "Təşkilat", "Anbar", "İnventarlaşdırma"])
    expect(at<HTMLInputElement>('[data-testid="document-basis"]').value).toBe("Çatışmır")
  })

  it("u2-B-461: «Tələbnamə qaiməsi» — its head with the tick of the cost accounts, which opens their column; its list", async () => {
    respond = server("requisition")
    await show(page("requisition", "new"))
    expect(labels()).toEqual(["Nömrə", "Tarix", "Təşkilat", "Anbar", "«Materiallar» əlfəcinində xərclərin hesabları"])
    expect(text('[data-testid="document-tab"]')).toBe("Materiallar")
    expect([maybe('[data-testid="document-operation"]'), maybe('[data-testid="document-basis"]'), maybe('[data-testid="document-inventory"]')]).toEqual([null, null, null])
    expect(headers()).toEqual(["N", "Nomenklatura", "Miqdar", "Uçot hesabı"])
    await press(at('[data-testid="document-cost-accounts"]'))
    expect(headers()).toEqual(["N", "Nomenklatura", "Miqdar", "Uçot hesabı", "Xərclər hesabı"])
    await press(at('[data-testid="command-write"]'))
    expect(lastBody()).toMatchObject({ costAccountsInLines: true, lines: [] })
    respond = () => ok({ documents: [card("requisition")], more: false, mayWrite: true })
    await show(createElement(RequisitionList))
    expect(listHeaders()).toEqual(["Tarix", "Nömrə", "Anbar", "Təşkilat", "Şərh"])
  })

  it("u1-A-81#017: a line of «Qalıqların daxil edilməsi» — the account, the item, its own warehouse, the quantity, the value; without a warehouse it says so at its place", async () => {
    respond = server("opening")
    await show(page("opening", "new"))
    expect(headers()).toEqual(["N", "Hesab", "Nomenklatura", "Anbar", "Miqdar", "Dəyər"])
    expect(maybe('[data-testid="document-warehouse"]')).toBeNull()
    await press(at('[data-testid="line-add"]'))
    await pickItem()
    const place = at<HTMLSelectElement>('[data-testid="line-warehouse-1"]')
    expect(place.value).toBe("main")
    const choose = async (value: string) => { await act(async () => { place.value = value; place.dispatchEvent(new Event("change", { bubbles: true })) }); await settle() }
    await choose("")
    await press(at('[data-testid="command-write"]'))
    expect(text('[data-testid="problem-warehouseId-1"]')).toBe("Anbarı seçin")
    expect(calls.some((one) => one.method === "POST")).toBe(false)
    await choose("second")
    await type(at<HTMLInputElement>('[data-testid="line-cost-1"]'), "70,5")
    expect(text('[data-testid="total-total"]')).toBe("70,50")
    await press(at('[data-testid="command-write"]'))
    expect(lastBody().lines).toEqual([{ itemId: "item-a", quantity: "1", warehouseId: "second", cost: "70,50" }])
    respond = () => ok({ documents: [card("opening", { warehouseId: null, warehouseName: "" })], more: false, mayWrite: true })
    await show(createElement(OpeningList))
    expect(listHeaders()).not.toContain("Anbar")
  })

  it("u1-A-82: a table gives the lines; the rows that did not fit are named by their number and cause; a long table is drawn by parts", async () => {
    const lines = Array.from({ length: 130 }, (_, index) => ({ itemId: `i${index}`, itemName: `Mal ${index}`, unit: "ədəd", warehouseId: "second", warehouseName: "İkinci anbar", quantity: "2.000", cost: index ? "" : "10.00" }))
    respond = (call) => (call.url === `${URL_OF("opening")}/file`
      ? ok({ lines, bad: [{ row: 7, problems: [{ column: "Anbar", problem: "required" }] }, { row: 9, problems: [{ column: "Nomenklatura", problem: "unknownItem" }] }], ignored: ["Qeyd"] })
      : server("opening")(call))
    await show(page("opening", "new"))
    const input = at<HTMLInputElement>('[data-testid="opening-pick"]')
    const file = new File(["x"], "qaliqlar.xlsx")
    Object.defineProperty(input, "files", { value: [file], configurable: true })
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) })
    await settle()
    expect((calls.find((one) => one.url.endsWith("/file"))?.body as FormData).get("file")).toBeInstanceOf(File)
    expect(text('[data-testid="opening-read"]')).toContain("Sənədə 130 sətir keçdi")
    expect([...container.querySelectorAll('[data-testid="opening-bad"] tr')].map((row) => row.textContent)).toEqual(["Sətir 7AnbarBoşdur", "Sətir 9NomenklaturaNomenklaturada belə mal yoxdur"])
    expect(container.querySelectorAll("tr[data-line]")).toHaveLength(100)
    await press(at('[data-testid="lines-more"]'))
    expect(container.querySelectorAll("tr[data-line]")).toHaveLength(130)
    await press(at('[data-testid="command-write"]'))
    expect(lastBody().lines).toHaveLength(130)
    expect(lastBody().lines.slice(0, 2)).toEqual([{ itemId: "i0", quantity: "2,000", warehouseId: "second", cost: "10,00" }, { itemId: "i1", quantity: "2,000", warehouseId: "second" }])
  })
})
