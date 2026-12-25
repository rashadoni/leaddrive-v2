// @vitest-environment jsdom
/**
 * ERP card 019 as a person sees it: the three reports of «Anbar → Hesabatlar» — not formed until asked, their columns, the
 * choice, the print — «E-qaimələrin mövcudluğu» with its term and the count of the late ones, who gave a document its
 * number, and the two marks.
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

import AccountingPage from "@/app/(dashboard)/accounting/page"
import { EqaimeReportPage } from "@/components/erp/eqaime-report"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { StockReportPage } from "@/components/erp/stock-reports"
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
const LINE = { lineNo: 1, itemId: "item-a", itemName: "Un", unit: "ədəd", quantity: "3.000", price: "0.00", amount: "0.00", vatRate: "none", vat: "0.0000", total: "0.00", warehouseId: null, warehouseName: "", accounted: null as string | null }
const card = (kind: DocumentKind, more: object = {}) => ({
  id: "d1", kind, legalEntityId: "ld", legalEntityName: "LD TEST MMC", number: "LD00-000001", date: "2026-05-10T10:00:00", state: "draft", priceMode: "on_top", comment: "Qeyd",
  authorName: "admin", totals: { amount: "0.00", vat: "0.00", total: "0.00" }, operation: null, counterpartyId: null, counterpartyName: "", warehouseId: "main", warehouseName: "Əsas anbar",
  incomingNumber: "", incomingDate: null, invoiceId: null, invoice: null, bankAccount: "", basis: "", costAccountsInLines: false, toWarehouseId: null, toWarehouseName: "", responsible: "", stocktaking: null,
  lines: [LINE], commands: commandsOf("draft", kind), basedOn: [], updatedAt: "2026-12-23T10:00:00.000Z", ...more,
})
const fresh = (kind: DocumentKind) => ok({ document: {
  legalEntityId: "ld", date: "2026-05-10T10:00:00", priceMode: "on_top", warehouseId: "main", operation: null, commands: commandsOf(null, kind),
  counterpartyId: null, counterpartyName: "", invoice: null, lines: [], left: [], responsible: kind === "stocktaking" ? "Aynur Quliyeva" : "",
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

const REPORTS = "/api/v1/warehouse/reports"
const PERIOD = { stock: { from: null, to: "2026-12-23" }, turnover: { from: "2026-12-21", to: "2026-12-27" }, negative: { from: "2026-12-01", to: "2026-12-31" } }
const ALL = { organization: "", warehouse: "", item: "" }
const figures = (opening: string, income: string, expense: string, closing: string) => ({ opening, income, expense, closing })
const UN = { itemId: "item-a", itemName: "Un", unit: "kq" }
/** The server for one report: the period it opens with, and the report itself once it is asked for. */
const reporting = (report: keyof typeof PERIOD, data: object) => (call: Call) => {
  if (call.url === `${REPORTS}/${report}`) return ok({ period: PERIOD[report] })
  if (call.url.startsWith(`${REPORTS}/${report}?`)) {
    const asked = new URL(call.url, "http://x").searchParams
    return ok({ report: { report, period: { from: asked.get("from"), to: asked.get("to") ?? asked.get("date") }, chosen: ALL, detail: asked.get("detail") === "1", warehouses: [], items: [], ...data } })
  }
  if (call.url.startsWith("/api/v1/warehouse/nomenclature?")) return ok({ items: [{ id: "item-a", name: "Un" }] })
  return null
}
const STOCK = { warehouses: [
  { warehouseId: "main", warehouseName: "Əsas anbar", ...figures("7.500", "0.000", "0.000", "7.500"), items: [{ ...UN, ...figures("9.500", "0.000", "0.000", "9.500"), documents: [] }, { itemId: "item-b", itemName: "Şəkər", unit: "kq", ...figures("-2.000", "0.000", "0.000", "-2.000"), documents: [] }] },
  { warehouseId: "second", warehouseName: "İkinci anbar", ...figures("1200.000", "0.000", "0.000", "1200.000"), items: [{ ...UN, ...figures("1200.000", "0.000", "0.000", "1200.000"), documents: [] }] },
] }
const columns = () => [...container.querySelectorAll('[data-testid="report-table"] thead th')].map((th) => th.textContent)
const rows = () => [...container.querySelectorAll('[data-testid="report-table"] tbody tr[data-row]')].map((row) => [...row.querySelectorAll("td")].map((td) => td.textContent))
const form = () => press(at('[data-testid="report-form"]'))
const asked = (report: string) => new URL(calls.filter((one) => one.url.startsWith(`${REPORTS}/${report}?`)).at(-1)!.url, "http://x").searchParams
const choose = async (selector: string, value: string) => {
  const select = at<HTMLSelectElement>(selector)
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })) })
  await settle()
}
const page = (report: "stock" | "turnover" | "negative") => createElement(StockReportPage, { report })

describe("«Anbar → Hesabatlar»", () => {
  it("u2-B-805: «Mənfi qalıqların nəzarəti» stands in «Hesabatlar» of the warehouse, beside the others", () => {
    const group = buildModuleWall(navItems.filter(isMenuEntry)).blocks.flatMap((block) => block.modules).find((one) => one.id === "warehouse")!.groups.find((one) => one.id === "reports")!
    expect(group.work.map((one) => one.item.href)).toEqual(["/warehouse/reports/stock", "/warehouse/reports/turnover", "/warehouse/reports/movement", "/warehouse/reports/negative", "/warehouse/reports/check"])
    const az = words("az")
    expect([az.moduleWall.groups.warehouse.reports, az.nav.warehouseNegativeReport, words("ru").nav.warehouseNegativeReport]).toEqual(["Hesabatlar", "Mənfi qalıqların nəzarəti", "Контроль отрицательных остатков"])
  })

  it("u2-B-801: the date or the period, «Formalaşdırmaq», «Tənzimləmələri göstər», «Çap»; nothing is formed until asked, and a changed choice says so", async () => {
    respond = reporting("stock", STOCK)
    await show(page("stock"))
    expect(at<HTMLInputElement>('[data-testid="report-date"]').value).toBe("2026-12-23")
    expect([...container.querySelectorAll('[data-testid="report-head"] button')].map((one) => one.textContent?.trim())).toEqual(["Formalaşdırmaq", "Tənzimləmələri göstər", "Çap", "Excel"])
    expect(text('[data-testid="report-not-formed"]')).toContain("Hesabat formalaşdırılmayıb")
    expect(at<HTMLButtonElement>('[data-testid="report-print"]').disabled).toBe(true)
    await form()
    expect(text('[data-testid="report-title"]')).toBe("Malların qalıqları, 23.12.2026 tarixinə")
    expect(at('[data-testid="report-file"]').getAttribute("href")).toBe(`${REPORTS}/stock/export?date=2026-12-23`)
    // The choice: a warehouse and an item; the sheet on the screen stays of the earlier one until it is formed again.
    expect(maybe('[data-testid="report-settings"]')).toBeNull()
    await press(at('[data-testid="report-settings-open"]'))
    await choose('[data-testid="report-warehouse"]', "second")
    await type(at<HTMLInputElement>('[data-testid="report-item"]'), "un")
    await settle(300)
    await press(at('[data-testid="report-items"] button'))
    expect(text('[data-testid="report-item-chosen"]')).toBe("Un")
    expect(text('[data-testid="report-stale"]')).toContain("Şərtlər dəyişib")
    expect(at('[data-testid="report-file"]').getAttribute("href")).toBe(`${REPORTS}/stock/export?date=2026-12-23`)
    await form()
    expect([asked("stock").get("date"), asked("stock").get("warehouse"), asked("stock").get("item")]).toEqual(["2026-12-23", "second", "item-a"])
    expect(maybe('[data-testid="report-stale"]')).toBeNull()
    // «Çap» holds the whole sheet.
    const sheet = { document: { title: "", body: { innerHTML: "" } }, focus: vi.fn(), print: vi.fn() }
    vi.stubGlobal("open", vi.fn(() => sheet))
    await press(at('[data-testid="report-print"]'))
    expect(sheet.print).toHaveBeenCalledOnce()
    expect(sheet.document.body.innerHTML).toContain("Şəkər")
    expect(sheet.document.body.innerHTML).toContain("1 200,000")
  })

  it("u2-B-802#019: «Malların qalıqları» — warehouse and item, the unit, the quantity; no sum yet; below zero in red", async () => {
    respond = reporting("stock", STOCK)
    await show(page("stock"))
    await form()
    expect(columns()).toEqual(["Anbar / Nomenklatura", "Vahid", "Miqdar"])
    expect(rows()).toEqual([["Əsas anbar", "", ""], ["Un", "kq", "9,500"], ["Şəkər", "kq", "-2,000"], ["İkinci anbar", "", ""], ["Un", "kq", "1 200,000"]])
    const red = [...container.querySelectorAll('[data-testid="report-table"] td.text-destructive')].map((td) => td.textContent)
    expect(red).toEqual(["-2,000"])
    respond = reporting("stock", { warehouses: [] })
    await form()
    expect(text('[data-testid="report-empty"]')).toBe("Bu şərtlərlə heç nə yoxdur.")
  })

  it("u2-B-803: «Anbarlarda mallar üzrə cədvəl» — a row of a document opens it and holds the stock before and after; the tick takes the documents away", async () => {
    const moved = figures("5.000", "20.000", "7.000", "18.000")
    respond = reporting("turnover", { warehouses: [{ warehouseId: "main", warehouseName: "Əsas anbar", ...moved, items: [{ ...UN, ...moved, documents: [
      { documentId: "r1", kind: "receipt", number: "LD00-000003", date: "2026-12-21T10:00:00", ...figures("5.000", "20.000", "0.000", "25.000") },
      { documentId: "s1", kind: "sale", number: "LD00-000009", date: "2026-12-22T11:30:00", ...figures("25.000", "0.000", "7.000", "18.000") },
    ] }] }] })
    await show(page("turnover"))
    expect([at<HTMLInputElement>('[data-testid="report-from"]').value, at<HTMLInputElement>('[data-testid="report-to"]').value]).toEqual(["2026-12-21", "2026-12-27"])
    await form()
    expect(asked("turnover").get("detail")).toBe("1")
    expect(columns()).toEqual(["Anbar / Nomenklatura / Sənəd", "Başlanğıc qalıq", "Mədaxil", "Məxaric", "Son qalıq"])
    expect(rows()).toEqual([
      ["Əsas anbar", "5,000", "20,000", "7,000", "18,000"], ["Un, kq", "5,000", "20,000", "7,000", "18,000"],
      ["Daxil olma LD00-000003, 21.12.2026 10:00:00", "5,000", "20,000", "", "25,000"], ["Realizasiya LD00-000009, 22.12.2026 11:30:00", "25,000", "", "7,000", "18,000"],
    ])
    expect([...container.querySelectorAll('[data-testid="report-table"] a')].map((one) => one.getAttribute("href"))).toEqual(["/warehouse/receipts/r1", "/warehouse/sales/s1"])
    await press(at('[data-testid="report-settings-open"]'))
    await press(at('[data-testid="report-detail"]'))
    await form()
    expect(asked("turnover").has("detail")).toBe(false)
  })

  it("u2-B-806#019: «Mənfi qalıqların nəzarəti» — the item, the opening stock, what left, the closing stock; no column of a warehouse or a date; the sheet is titled as the program titles it", async () => {
    respond = reporting("negative", { items: [{ ...UN, account: "205.01", opening: "2.000", expense: "8.000", closing: "-5.000" }] })
    await show(page("negative"))
    expect(text("h1")).toBe("Mənfi qalıqların nəzarəti")
    await form()
    expect([asked("negative").get("from"), asked("negative").get("to")]).toEqual(["2026-12-01", "2026-12-31"])
    expect(text('[data-testid="report-title"]')).toBe("Контроль отрицательных остатков dekabr 2026")
    expect(columns()).toEqual(["Nomenklatura", "Hesab", "Başlanğıc qalıq", "Məxaric", "Son qalıq"])
    expect(rows()).toEqual([["Un, kq", "205.01", "2,000", "8,000", "-5,000"]])
    await press(at('[data-testid="report-settings-open"]'))
    expect([maybe('[data-testid="report-warehouse"]'), maybe('[data-testid="report-item"]')].every(Boolean)).toBe(true)
    expect(maybe('[data-testid="report-detail"]')).toBeNull()
  })

  it("a long sheet is drawn by parts, a refusal is said in words", async () => {
    const many = Array.from({ length: 230 }, (_, index) => ({ itemId: `i${index}`, itemName: `Mal ${index}`, unit: "ədəd", ...figures("1.000", "0.000", "0.000", "1.000"), documents: [] }))
    respond = reporting("stock", { warehouses: [{ warehouseId: "main", warehouseName: "Əsas anbar", ...figures("230.000", "0.000", "0.000", "230.000"), items: many }] })
    await show(page("stock"))
    await form()
    expect(rows()).toHaveLength(200)
    await press(at('[data-testid="report-more"]'))
    expect(rows()).toHaveLength(231)
    respond = (call) => (call.url.includes("?") ? { status: 400, body: { code: "REPORT_PERIOD" } } : null)
    await form()
    expect(text('[data-testid="report-failed"]')).toContain("Dövrü yoxlayın")
  })
})

const EQAIME = "/api/v1/accounting/eqaime"
const SUMMARY = {
  today: "2026-12-23", eqaime: { missing: 4, late: 3, withNumber: 9 }, money: { bank: "0.00", cash: "0.00" }, month: { bought: "106.20", sold: "1770.00", vat: "270.00", documents: 2 },
  rules: { organization: { count: 1, name: "LD TEST MMC", ready: true }, valuation: "fifo", vatPayer: true, accounts: 0, opening: true, costFrom: "2026-01-01" },
}
const MISSING = { documents: [
  { id: "r1", kind: "receipt", number: "LD00-000003", date: "2026-12-21T10:00:00", legalEntityName: "LD TEST MMC", counterpartyName: "Təchizatçı MMC", total: "106.20", due: "2026-12-21", late: true },
  { id: "s1", kind: "sale", number: "LD00-000009", date: "2026-12-23T11:30:00", legalEntityName: "LD TEST MMC", counterpartyName: "Alıcı MMC", total: "1770.00", due: "2026-12-23", late: false },
], count: 2, late: 1, more: false }

describe("«E-qaimələrin mövcudluğu»", () => {
  it("u3-E-03: the documents without a number, formed at once; each opens; the period narrows it", async () => {
    respond = (call) => (call.url.startsWith(EQAIME) ? ok({ list: MISSING }) : null)
    await show(createElement(EqaimeReportPage))
    expect(calls.map((one) => one.url)).toEqual([EQAIME])
    expect(text('[data-testid="report-title"]')).toBe("E-qaimələrin mövcudluğu, bütün dövr")
    expect(columns()).toEqual(["Sənəd", "Kontragent", "Təşkilat", "Məbləğ", "Müddət"])
    expect(rows()[0]).toEqual(["Daxil olma LD00-000003, 21.12.2026 10:00:00", "Təchizatçı MMC", "LD TEST MMC", "106,20", "21.12.2026, gecikib"])
    expect([...container.querySelectorAll('[data-testid="report-table"] a')].map((one) => one.getAttribute("href"))).toEqual(["/warehouse/receipts/r1", "/warehouse/sales/s1"])
    await type(at<HTMLInputElement>('[data-testid="report-from"]'), "2026-12-22")
    await form()
    expect(calls.at(-1)?.url).toBe(`${EQAIME}?from=2026-12-22`)
    expect(navItems.find((one) => one.href === "/accounting/eqaime")).toMatchObject({ module: "accounting", tKey: "accountingEqaime" })
    expect(words("ru").nav.accountingEqaime).toBe("Наличие e-qaimə")
  })

  it("u3-E-04#019: the term of each document and the count of the late ones, on the report and on the accountant's panel", async () => {
    respond = (call) => (call.url === "/api/v1/accounting/summary" ? ok({ summary: SUMMARY }) : call.url === "/api/v1/accounting/legal-entities" ? ok({ organizations: [] }) : call.url.startsWith(EQAIME) ? ok({ list: MISSING }) : null)
    await show(createElement(EqaimeReportPage))
    expect(rows().map((row) => row[4])).toEqual(["21.12.2026, gecikib", "23.12.2026"])
    expect(text('[data-testid="eqaime-late"]')).toBe("Gecikmiş e-qaimə: 1")
    await show(createElement(AccountingPage))
    expect(text('[data-testid="panel-late-eqaime"]')).toContain("Gecikmiş e-qaimə: 3")
    expect(at('[data-testid="panel-late-eqaime"]').getAttribute("href")).toBe("/accounting/eqaime")
  })

  // The accountant's part of a receipt and of a sale is on the sheet («Cədvəl»); the steps ask the number only.
  beforeEach(() => window.localStorage.setItem("ld-erp-look", "sheet"))
  afterEach(() => window.localStorage.clear())

  it("u3-E-06: a posted document takes «Qaimə N:» and «Tarix:» and is posted again; who gave the number, and when, stands under it", async () => {
    const written = { state: "posted", commands: commandsOf("posted", "receipt"), operation: "goods", counterpartyId: "p1", counterpartyName: "Təchizatçı MMC", lines: [{ ...LINE, price: "2.00", amount: "6.00", vatRate: "18", total: "7.08" }] }
    respond = (call) => (call.method === "PATCH"
      ? ok({ document: card("receipt", { ...written, incomingNumber: "MT261212345678", incomingDate: "2026-12-21", eqaimeEntry: { authorName: "Leyla Əliyeva", at: "2026-12-23T14:05:09" } }) })
      : server("receipt", { ...written, eqaimeEntry: null })(call))
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "d1" }))
    expect(maybe('[data-testid="document-eqaime-entry"]')).toBeNull()
    await type(at<HTMLInputElement>('[data-testid="document-incoming-number"]'), "mt261212345678")
    await type(at<HTMLInputElement>('[data-testid="document-incoming-date"]'), "2026-12-21")
    await press(at('[data-testid="command-post"]'))
    expect(calls.find((one) => one.method === "PATCH")?.body).toMatchObject({ post: true, incomingNumber: "MT261212345678", incomingDate: "2026-12-21" })
    expect(text('[data-testid="document-eqaime-entry"]')).toBe("Nömrəni Leyla Əliyeva yazıb, 23.12.2026 14:05")
  })

  it("u3-E-08: «İmzalanmışdır» on a sale, «Əsli alınıb» on a receipt, sent with the document; the others have neither", async () => {
    const written = { operation: "goods", counterpartyId: "p1", counterpartyName: "Alıcı MMC", lines: [{ ...LINE, price: "2.00", amount: "6.00", vatRate: "18", total: "7.08" }], eqaimeEntry: null }
    for (const [kind, mark, label, sent] of [["sale", "document-signed", "İmzalanmışdır", { signed: true }], ["receipt", "document-original", "Əsli alınıb", { originalReceived: true }]] as const) {
      respond = server(kind, written)
      await show(createElement(StockDocumentPage, { key: kind, kind, id: "d1" }))
      expect(at(`[data-testid="${mark}"]`).closest("label")?.textContent).toBe(label)
      await press(at(`[data-testid="${mark}"]`))
      await press(at('[data-testid="command-write"]'))
      expect(calls.filter((one) => one.method === "PATCH").at(-1)?.body).toMatchObject(sent)
    }
    respond = server("writeoff")
    await show(createElement(StockDocumentPage, { key: "writeoff", kind: "writeoff", id: "d1" }))
    expect([maybe('[data-testid="document-signed"]'), maybe('[data-testid="document-original"]')]).toEqual([null, null])
  })
})
