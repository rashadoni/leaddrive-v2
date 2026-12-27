// @vitest-environment jsdom
/**
 * «Uçotda nə yazıldı» (ERP card 026): the entries of a document as words and as the program's table, the way to them from
 * the document, and the account a document names itself — on the real components. The API is `fetch`; what the books hold
 * is proved on Postgres (erp-entries-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.pushed.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting", useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
const session = vi.hoisted(() => ({ user: { id: "u1", role: "admin", erpProfile: "", modules: { warehouse: true, accounting: true } } }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { DocumentEntriesPage } from "@/components/erp/document-entries"
import { NotReflectedPage } from "@/components/erp/not-reflected"
import { SaleList, StockDocumentPage } from "@/components/erp/stock-documents"
import { WITHOUT_CONTRACT } from "@/lib/erp/contracts"
import { commandsOf, type BookKind, type DocumentKind } from "@/lib/erp/documents"
import type { Analytic, DebtMove, EntrySide, MovementEntry, Movements, SaleVatRow, VatMove } from "@/lib/erp/movements-store"
import { navItems } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: Record<string, unknown> | null }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const BOOKS = "/api/v1/accounting"
const STOCK = "/api/v1/warehouse"
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.query = ""
  nav.pushed = []
  session.user = { id: "u1", role: "admin", erpProfile: "", modules: { warehouse: true, accounting: true } }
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
  // Not one word of the screen is missing in the language it was shown in.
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
const text = (id: string) => at(id).textContent ?? ""
const pressOn = async (el: Element) => { await act(async () => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
const press = (id: string) => pressOn(at(id))
/** An account taken from the list with a search: the list stands at the end of the page. */
async function choose(id: string, code: string) {
  await pressOn(document.getElementById(id)!)
  await pressOn([...document.body.querySelectorAll("button")].filter((one) => !container.contains(one)).find((one) => one.textContent!.startsWith(`${code} `))!)
}
const sent = () => calls.filter((one) => one.method !== "GET").at(-1)

const NBSP = "\u00a0"
const FIRM = { id: "nt", name: "Nümunə Ticarət MMC", bankAccount: "" }
const DAY = "2026-12-24T11:08:00"
const glance = (id: string, kind: BookKind, number: string, date: string) => ({ id, kind, number, date })
const NAMES: Record<string, string> = { "211.01": "Alıcılar", "601.01.1": "Gəlir", "217.АВ": "Avans ƏDV", "521.02": "ƏDV", "701.01": "Maya", "205.01": "Mallar", "731.09": "Əvəzsiz", "611.10": "Digər gəlir",
  "223.01": "Hesablaşma hesabları", "543.01": "Alınmış avanslar", "221.01": "Kassa" }
const side = (code: string | null, role: EntrySide["role"], about: Analytic[] = [], quantity: string | null = null, unit = ""): EntrySide => ({ code, name: code ? NAMES[code] : "", role, about, quantity, unit })
const entry = (kind: MovementEntry["kind"], debit: EntrySide, credit: EntrySide, amount: string): MovementEntry => ({ kind, date: DAY, debit, credit, amount })
const goods = (name: string): Analytic => ({ kind: "items", text: name })

/** What a sale of two goods wrote: the VAT split off, kept for the budget at once, or waiting for its account. */
const sold = (vat: "split" | "budget" | "none" = "split", contract = "3, 01.02.2026"): Movements => {
  const me = glance("d", "sale", "NT00-000014", DAY)
  const party: Analytic[] = [{ kind: "counterparties", text: "Mağaza Şərq MMC" }, { kind: "contracts", text: contract }, { kind: "settlementDocuments", text: me.number, document: me }]
  const revenue = (name: string, quantity: string, unit: string, amount: string) => entry("sale.revenue", side("211.01", "customer", party), side("601.01.1", "income", [{ kind: "vatRates", text: "18" }, goods(name)], quantity, unit), amount)
  const cost = (name: string, quantity: string, unit: string, amount: string, from: ReturnType<typeof glance>) => entry("sale.cost", side("701.01", "expense"), side("205.01", "stock", [goods(name), { kind: "batches", text: from.number, document: from }], quantity, unit), amount)
  const about = { party: "Mağaza Şərq MMC", contract }
  return {
    document: { ...me, legalEntityName: FIRM.name, counterpartyName: "Mağaza Şərq MMC", reversed: null },
    entries: [
      cost("Qəhvə", "80.000", "ədəd", "960.00", glance("r1", "receipt", "NT00-000001", "2026-01-05T10:00:00")), cost("Şəkər", "90.000", "kq", "108.00", glance("o1", "opening", "NT00-000001", "2025-12-31T23:59:59")),
      revenue("Qəhvə", "80.000", "ədəd", vat === "budget" ? "2301.00" : "1950.00"), revenue("Şəkər", "90.000", "kq", vat === "budget" ? "177.00" : "150.00"),
      entry("sale.vat", side("211.01", "customer", party), vat === "budget" ? side("521.02", "splitVat") : vat === "none" ? side(null, "splitVat") : side("217.АВ", "splitVat", [party[0], { kind: "issuedInvoices", text: me.number, document: me }]), "378.00"),
    ],
    owed: [], vatOffsets: [], vatPresented: [],
    due: [{ ...about, document: me, net: "2100.00", vat: "378.00", byRate: [{ rate: "18", net: "2100.00" }] } satisfies DebtMove],
    saleVat: [{ ...about, itemKind: "goods", rate: "18", date: DAY, net: "1722.00", vat: "378.00" } satisfies SaleVatRow],
    saleSettlements: [{ ...about, document: me, charged: "2100.00", chargedVat: "378.00", paid: "0.00", paidVat: "0.00" } satisfies VatMove],
  }
}
/** What was found, its income account not chosen yet. */
const found = (): Movements => {
  const me = glance("d", "surplus", "NT00-000002", DAY)
  return { ...sold(), document: { ...me, legalEntityName: FIRM.name, counterpartyName: "", reversed: null }, entries: [entry("surplus.goods", side("205.01", "stock", [goods("Bal"), { kind: "batches", text: me.number, document: me }], "2.000", "kq"), side(null, "ownIncome"), "23.00")], due: [], saleVat: [], saleSettlements: [] }
}
/** Money of a buyer that closed a sale, with the rest ahead and the VAT charged the same day. */
const came = (kind: BookKind = "bank_in"): Movements => {
  const me = glance("d", kind, "NT00-000048", DAY), sale = glance("s14", "sale", "NT00-000014", "2026-12-10T10:00:00")
  const party: Analytic[] = [{ kind: "counterparties", text: "Mağaza Şərq MMC" }, { kind: "contracts", text: "14" }]
  const place = side("223.01", "money", [{ kind: "bankAccounts", text: "AZ77, Kapital Bank" }, { kind: "cashFlowItems", text: "Alıcılardan ödəniş" }])
  const under = (paper: typeof me): Analytic[] => [...party, { kind: "settlementDocuments", text: paper.number, document: paper }]
  const vat = (paper: typeof me): Analytic[] => [party[0], { kind: "issuedInvoices", text: paper.number, document: paper }]
  return {
    ...sold(), document: { ...me, legalEntityName: FIRM.name, counterpartyName: "Mağaza Şərq MMC", reversed: null }, due: [], saleVat: [], saleSettlements: [],
    entries: [
      entry("receipt.customer", place, side("211.01", "customer", under(sale)), "23600.00"), entry("receipt.customerAdvance", place, side("543.01", "advanceIn", under(me)), "1400.00"),
      entry("vat.due", side("217.АВ", "splitVat", vat(sale)), side("521.02", "budgetVat"), "3600.00"), entry("vat.due", side("217.АВ", "splitVat", vat(me)), side("521.02", "budgetVat"), "213.56"),
    ],
  }
}
const books = (movements: Movements) => (call: Call) => (call.url === `${BOOKS}/movements?document=d` ? ok({ movements }) : null)

const line = (lineNo: number, itemId: string, itemName: string, unit: string, quantity: string, price: string, amount: string) => ({
  lineNo, itemId, itemName, unit, quantity, price, amount, vatRate: "18", vat: "0.0000", total: amount, warehouseId: null, warehouseName: "", accounted: null, account: "", costAccount: "", costItemId: "", costItemName: "",
})
const COSTS: Record<string, object> = {
  writeoff: { accounts: [{ code: "731.09", name: "Əvəzsiz", byItem: false }, { code: "731.10", name: "Digər xərc", byItem: false }], items: [], usual: { account: "731.09", itemId: "" } },
  1: { accounts: [{ code: "721.05", name: "İnzibati", byItem: true }, { code: "731.09", name: "Əvəzsiz", byItem: false }], items: [{ id: "off", name: "Materialların silinməsi" }, { id: "ofis", name: "Ofis" }], usual: { account: "721.05", itemId: "off" } },
  surplus: { accounts: [{ code: "601.01.1", name: "Gəlir", byItem: false }, { code: "611.10", name: "Digər gəlir", byItem: true }], items: [], usual: { account: "611.10", itemId: "" } },
}
/** The document and what its screen asks for; `more` — what the server says of it. */
const paper = (kind: DocumentKind, more: object = {}, choice?: object) => {
  const card = {
    id: "d", kind, legalEntityId: "nt", legalEntityName: FIRM.name, number: "NT00-000014", date: DAY, state: "draft", priceMode: "on_top", comment: "", authorName: "Aysel", totals: { amount: "48.20", vat: "0.00", total: "48.20" },
    operation: "goods", counterpartyId: kind === "sale" ? "c" : null, counterpartyName: kind === "sale" ? "Mağaza Şərq MMC" : "", contractId: null, contract: null, warehouseId: "m", warehouseName: "Əsas anbar", toWarehouseId: null, toWarehouseName: "",
    incomingNumber: "", incomingDate: null, invoiceId: null, basis: "", costAccountsInLines: false, costAccount: "", costItemId: "", costItemName: "", responsible: "", signed: false, originalReceived: false,
    lines: [line(1, "ground", "Qəhvə üyüdülmüş", "ədəd", "6.000", "4.20", "25.20"), line(2, "honey", "Bal", "kq", "2.000", "11.50", "23.00")],
    commands: commandsOf("draft", kind), basedOn: [], invoice: null, stocktaking: null, bankAccount: "", eqaimeEntry: null, eqaime: null, cost: null, costFrom: "2026-01-01", updatedAt: "2026-12-24T07:08:00.000Z", accountsOpen: true, sums: true, ...more,
  }
  return (call: Call) => {
    if (call.url === `${STOCK}/documents/${kind}/d` && call.method === "GET") return ok({ document: card, legalEntities: [FIRM], mayWrite: true })
    if (call.url.startsWith(`${STOCK}/documents/${kind}/d`)) return ok({ document: { ...card, ...(call.body?.post ? { state: "posted", commands: commandsOf("posted", kind) } : {}) } })
    if (call.url.startsWith(`${BOOKS}/document-accounts?`)) {
      const costs = new URL(call.url, "http://x").searchParams.get("costs")
      const kinds = { stock: "205.01", inputVat: "241.03", income: "601.01.1", expense: "701.01", saleVat: "701.05.1" }
      return ok({ kinds: { goods: kinds, materials: kinds, services: kinds }, settlement: { supplier: "531.01", customer: "211.01", advanceIn: "543.01", advanceOut: "243.01" }, names: NAMES, items: { ground: "goods", honey: "goods" }, costs: costs ? choice ?? COSTS[costs] : null })
    }
    if (call.url.includes("/goods")) return ok({ items: [], total: 0, held: { ground: "160.000", honey: "38.000" }, lastPrices: {}, guarded: false })
    if (call.url.startsWith(`${STOCK}/warehouses`)) return ok({ warehouses: [{ id: "m", name: "Əsas anbar", responsible: null }], mainId: "m", mayWrite: true })
    return books(sold())(call)
  }
}
const open = (kind: DocumentKind, locale = "az") => show(createElement(StockDocumentPage, { kind, id: "d" }), locale)
const again = () => act(async () => root.render(null))
const POSTED = (kind: DocumentKind) => ({ state: "posted", commands: commandsOf("posted", kind) })
const cells = (table: string) => [...at(table).querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent))
const heads = (table: string) => [...at(table).querySelectorAll("th")].map((cell) => cell.textContent)

describe("what a document wrote, as a person reads it", () => {
  beforeEach(() => { nav.query = "document=d"; respond = books(sold()) })

  it.each(["az", "ru", "en"])("the page says in words what the sale wrote, in %s: the money, the VAT and the cost are three sums, and an entry says from where to where", async (locale) => {
    await show(createElement(DocumentEntriesPage), locale)
    const said = words(locale).erpWork.entries
    expect(text("entries-title")).toBe(said.asks.sale)
    expect(["group-sale.revenue", "group-sale.vat", "group-sale.cost"].map((id) => /[\d ]+,\d\d/.exec(text(id).replaceAll(NBSP, " "))?.[0].trim())).toEqual(["2 100,00", "378,00", "1 068,00"])
    expect(text("entry-sale.vat-1-dt")).toContain(`${said.dt} 211.01`)
    expect(text("entry-sale.vat-1-ct")).toContain(`${said.ct} 217.АВ`)
    expect(find("entries-wait")).toBeNull()
  })

  it("a sum pressed leaves its own entries; the goods say which purchase they came from, the customer — by which contract", async () => {
    await show(createElement(DocumentEntriesPage), "ru")
    expect(text("entry-sale.cost-1-ct")).toContain("80 ədəd из прихода 5 января")
    expect(text("entry-sale.cost-2-ct")).toContain("90 kq из начальных остатков, 31 декабря 2025")
    expect(text("entry-sale.revenue-1-dt")).toContain("Договор 3, 01.02.2026")
    await press("group-sale.cost")
    expect([Boolean(find("entries-sale.cost")), find("entries-sale.revenue"), find("entries-sale.vat")]).toEqual([true, null, null])
    await press("group-sale.cost")
    expect(find("entries-sale.revenue")).toBeTruthy()
  })

  it("u1-A-22#026: not split off, the page says the VAT went to the budget at once and the revenue stands with it", async () => {
    respond = books(sold("budget", WITHOUT_CONTRACT))
    await show(createElement(DocumentEntriesPage), "ru")
    expect(text("group-sale.vat")).toContain("сразу записан в бюджет")
    expect(text("group-sale.revenue")).toContain("сумма вместе с НДС")
    expect(text("entry-sale.vat-1-ct")).toContain("Кт 521.02")
    expect(text("entry-sale.revenue-1-dt")).toContain("Без договора")
  })

  it("an entry without an account waits, and the button leads to where the account is set", async () => {
    respond = books(sold("none"))
    await show(createElement(DocumentEntriesPage), "ru")
    expect(text("entry-sale.vat-1-ct")).toBe("счёта нетсчёт НДС: поставьте его в учётной политике")
    expect(at("entries-wait").querySelector("a")!.getAttribute("href")).toBe("/accounting/not-reflected")
    // The income account of what was found stands in the document itself (rule B-444a).
    respond = books(found())
    await again()
    await show(createElement(DocumentEntriesPage), "ru")
    expect(text("group-surplus.goods")).toContain("ждёт счёта")
    expect(at("entries-wait").querySelector("a")!.getAttribute("href")).toBe("/warehouse/surpluses/d")
    expect(text("entries-wait")).toContain("Открыть документ")
  })

  it("u4-D-2.1: «Движения документа» names the document with its number and its day, is only read, and leads back", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    await show(createElement(DocumentEntriesPage), "ru")
    expect(text("entries-title")).toBe("Движения документа: Реализация (акт, накладная) NT00-000014 от 24.12.2026 11:08:00")
    expect(at("entries-back").getAttribute("href")).toBe("/warehouse/sales/d")
    expect(container.querySelectorAll('[data-testid="movements"] input, [data-testid="movements"] select')).toHaveLength(0)
    expect(calls.map((one) => one.method)).toEqual(["GET"])
  })

  it("u4-D-4.5a: a storno's sums and quantities stand with a minus and in their own colour, in words and in the table; nothing else does", async () => {
    const minus = (text: string | null) => (text === null ? null : `-${text}`)
    const whole = sold()
    respond = books({
      ...whole, document: { ...whole.document, kind: "operation", reversed: glance("s", "sale", "NT00-000014", DAY) } as Movements["document"],
      entries: whole.entries.map((one) => ({ ...one, amount: `-${one.amount}`, credit: { ...one.credit, quantity: minus(one.credit.quantity) } })),
      saleVat: whole.saleVat.map((one) => ({ ...one, net: `-${one.net}`, vat: `-${one.vat}` })),
    })
    await show(createElement(DocumentEntriesPage), "ru")
    const inColour = (el: Element) => /text-orange-800/.test(el.className)
    expect([...at("entry-sale.vat-1").querySelectorAll("b > span")].map((one) => [one.textContent!.replaceAll(NBSP, " "), inColour(one)])).toEqual([["-378,00 ₼", true]])
    window.localStorage.setItem("ld-erp-look", "sheet")
    await again()
    await show(createElement(DocumentEntriesPage), "ru")
    const row = [...at("movements-entries").querySelectorAll("tbody tr")][0]
    const said = (key: string) => { const cell = row.querySelector(`[data-cell="${key}"]`)!; return [cell.textContent!.replaceAll(NBSP, " "), inColour(cell)] }
    expect([said("quantity"), said("amount"), said("content")[1]]).toEqual([["-80,000", true], ["-960,00", true], false])
    await press("tab-saleVat")
    expect([...at("movements-saleVat").querySelectorAll('[data-cell="net"], [data-cell="vatOnly"]')].map((one) => [one.textContent!.replaceAll(NBSP, " "), inColour(one)])).toEqual([["-1 722,00", true], ["-378,00", true]])
    respond = books(sold())
    await again()
    await show(createElement(DocumentEntriesPage), "ru")
    expect([...at("movements-entries").querySelectorAll('[data-cell="amount"]')].some(inColour)).toBe(false)
  })

  it("u4-D-2.4: a tab has the program's name and the number of its lines, and its columns stand in the program's order", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    await show(createElement(DocumentEntriesPage), "ru")
    expect(["entries", "due", "saleVat", "saleSettlements"].map((one) => text(`tab-${one}`))).toEqual(["Бухгалтерский учет (5)", "Задолженность дебиторов (1)", "НДС Продажи (1)", "НДС Разделенные взаиморасчеты с покупателями (1)"])
    // A sale owes nobody and takes no VAT back: those tabs are not there.
    expect([find("tab-owed"), find("tab-vatOffsets")]).toEqual([null, null])
    expect(heads("movements-entries")).toEqual(["Дата", "Дебет", "Кредит", "Кол.", "Сумма", "Содержание"])
    expect(cells("movements-entries")[0]).toEqual(["24.12.2026 11:08:00", "701.01", "205.01QəhvəПоступление (акты, накладные) NT00-000001 от 05.01.2026 10:00:00", "80,000", "960,00", "Реализация товаров"])
    expect(cells("movements-entries")[2][2]).toBe("601.01.118%Qəhvə")
    await press("tab-due")
    expect(heads("movements-due")).toEqual(["N", "Вид движения", "Покупатель", "Договор контрагента", "Документ расчетов", "Сумма с НДС 18%", "Сумма НДС"])
    expect(cells("movements-due")[0].slice(-2).map((one) => one!.replaceAll(NBSP, " "))).toEqual(["2 100,00", "378,00"])
    await press("all-columns")
    expect(heads("movements-due")).toEqual(["N", "Вид движения", "Покупатель", "Договор контрагента", "Документ расчетов", "Сумма со ставкой без НДС", "Сумма с НДС 0%", "Сумма с НДС 18%", "Сумма с НДС 20%", "Упрощенный", "Сумма НДС"])
    await press("tab-saleVat")
    expect(heads("movements-saleVat")).toEqual([
      "N", "Покупатель", "Счет-фактура", "Вид ценности", "Ставка НДС", "Дата оплаты", "Документ оплаты", "Событие", "Дата события", "Запись дополнительного листа", "Корректируемый период", "Сторнирующая запись доп. листа",
      "Договор контрагента", "Исправленный счет-фактура", "Сумма без НДС", "НДС", "Номер документа оплаты", "Дата документа оплаты", "Код вида операции",
    ])
    await press("tab-saleSettlements")
    expect(heads("movements-saleSettlements")).toEqual(["N", "Вид движения", "Покупатель", "Договор контрагента", "Документ расчетов", "Сумма без НДС", "Сумма НДС"])
  })

  it("the page opened without a document sends a person to the documents, and is not in the menu", async () => {
    nav.query = ""
    await show(createElement(DocumentEntriesPage))
    expect(at("entries-none").querySelector("a")!.getAttribute("href")).toBe("/warehouse/documents")
    expect(calls).toEqual([])
    expect(navItems.find((one) => one.href === "/accounting/entries")).toMatchObject({ module: "accounting", tKey: "accountingEntries", partOf: "/accounting" })
  })
})

describe("the way to it from the document", () => {
  it("u4-D-1.1#026: «ДтКт» stands on a posted document and in the list, for whoever reads the books", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = paper("sale", POSTED("sale"))
    await open("sale", "ru")
    expect([text("command-entries").trim(), at("command-entries").getAttribute("href")]).toEqual(["ДтКт", "/accounting/entries?document=d"])
    // Not posted, or without the books: there is nothing to look at.
    for (const more of [{}, { ...POSTED("sale"), accountsOpen: false }]) {
      respond = paper("sale", more)
      await again()
      await open("sale", "ru")
      expect(find("document-head")).toBeTruthy()
      expect(find("command-entries")).toBeNull()
    }
    const row = (id: string, state: string) => ({ id, kind: "sale", number: `NT-${id}`, date: DAY, state, counterpartyName: "Mağaza", warehouseName: "Əsas anbar", toWarehouseName: "", legalEntityName: FIRM.name, comment: "", authorName: "Aysel", totals: { amount: "1.00", vat: "0.00", total: "1.00" }, signed: false, originalReceived: false, eqaimeEntry: null, invoice: null, incomingNumber: "" })
    const list = (accountsOpen: boolean) => (call: Call) => (call.url.startsWith(`${STOCK}/documents/sale`) ? ok({ documents: [row("a", "posted"), row("b", "draft")], more: false, mayWrite: true, sums: true, accountsOpen, legalEntities: [FIRM] }) : null)
    respond = list(true)
    await again()
    await show(createElement(SaleList), "ru")
    expect([at("entries-of-NT-a").getAttribute("href"), find("entries-of-NT-b")]).toEqual(["/accounting/entries?document=a", null])
    respond = list(false)
    await again()
    await show(createElement(SaleList), "ru")
    expect([Boolean(find("documents-table")), find("entries-of-NT-a")]).toEqual([true, null])
  })

  it("u4-D-1.1#026: the document written as text says what it wrote in a few sums; a storekeeper is not shown it", async () => {
    respond = paper("sale", POSTED("sale"))
    await open("sale", "ru")
    expect(at("document-entries").getAttribute("href")).toBe("/accounting/entries?document=d")
    expect(text("document-entries-sums").replaceAll(NBSP, " ")).toBe("доход 2 100,00 · НДС 378,00 · себестоимость 1 068,00")
    calls = []
    respond = paper("sale", { ...POSTED("sale"), accountsOpen: false })
    await again()
    await open("sale", "ru")
    expect(find("document-entries")).toBeNull()
    expect(calls.some((one) => one.url.includes("/movements"))).toBe(false)
  })
})

describe("the account a document names itself", () => {
  it.each(["az", "ru", "en"])("u2-B-454#026: «Списание» stands on 731.09 by itself, shows the entry it will make and takes another account, in %s", async (locale) => {
    respond = paper("writeoff", { costAccount: "731.09" })
    await open("writeoff", locale)
    const said = words(locale).erpWork
    expect(text("own-account")).toContain(said.own.ask.writeoff)
    expect(["own-usual", "own-other"].map((id) => at(id).getAttribute("aria-pressed"))).toEqual(["true", "false"])
    expect(text("own-entry-dt")).toContain("731.09")
    expect(text("own-entry-ct")).toContain("205.01")
    // The goods stand under their account; the cost is known when the document is posted.
    expect(text("own-entry-ct")).toContain("Qəhvə üyüdülmüş, 6 ədəd")
    expect(text("own-entry")).toContain(said.own.byCost)
    await press("own-other")
    await choose("document-cost-account", "731.10")
    expect(text("own-entry-dt")).toContain("731.10")
    await press("step-post")
    expect(sent()!.body).toMatchObject({ costAccount: "731.10", costItemId: null })
  })

  it("u2-B-444#026, u2-B-444a: a new «Оприходование» stands with the income account 611.10, and shows its entry; another is one press away", async () => {
    respond = paper("surplus")
    await open("surplus", "ru")
    expect(["own-usual", "own-other"].map((id) => at(id).getAttribute("aria-pressed"))).toEqual(["true", "false"])
    expect(text("own-account")).toContain("Обычный счёт программа уже поставила сама")
    expect(find("own-none")).toBeNull()
    expect([text("own-entry-dt").slice(0, 9), text("own-entry-ct").slice(0, 9)]).toEqual(["Дт 205.01", "Кт 611.10"])
    expect(text("own-entry").replaceAll(NBSP, " ")).toContain("48,20 ₼")
    // Not touched, it is the server that puts it.
    await press("step-post")
    expect(sent()!.body).toMatchObject({ costAccount: null, costItemId: null })
    await again()
    await open("surplus", "ru")
    await press("own-other")
    await choose("document-cost-account", "601.01.1")
    expect(text("own-entry-ct").slice(0, 11)).toBe("Кт 601.01.1")
    await press("step-post")
    expect(sent()!.body).toMatchObject({ costAccount: "601.01.1", costItemId: null })
  })

  it("a chart without 611.10 leaves the income account of «Оприходование» to a person, and it may be posted without", async () => {
    respond = paper("surplus", {}, { ...COSTS.surplus, usual: { account: "", itemId: "" } })
    await open("surplus", "ru")
    expect([find("own-usual"), at("own-other").getAttribute("aria-pressed"), find("own-entry"), Boolean(find("step-post"))]).toEqual([null, "false", null, true])
    expect(text("own-none")).toContain("Счёт пока не выбран")
  })

  it("u2-B-463: «Требование-накладная» shows its cost item under 721.05; with the accounts line by line the question is not asked", async () => {
    respond = paper("requisition", { costAccount: "721.05", costItemId: "off", costItemName: "Materialların silinməsi" })
    await open("requisition", "ru")
    expect(text("own-entry-dt")).toContain("Materialların silinməsi")
    respond = paper("requisition", { costAccountsInLines: true })
    await again()
    await open("requisition", "ru")
    expect([Boolean(find("step-post")), find("own-account")]).toEqual([true, null])
  })

  it("a storekeeper is not asked and sends no account", async () => {
    respond = paper("writeoff", { accountsOpen: false })
    await open("writeoff", "ru")
    expect(find("own-account")).toBeNull()
    await press("step-post")
    expect(sent()!.body).not.toHaveProperty("costAccount")
  })

  it("u2-B-444#026: on the sheet the account is a tab beside «Товары»; the goods written on the other tab stay", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = paper("surplus")
    await open("surplus", "ru")
    expect(["document-tab", "document-tab-accounts"].map(text)).toEqual(["Товары", "Счёт доходов"])
    expect(find("document-own-account")).toBeNull()
    await press("document-tab-accounts")
    expect(text("document-own-account")).toContain("Счёт доходов")
    await choose("document-cost-account", "601.01.1")
    await press("document-tab")
    expect(find("document-own-account")).toBeNull()
    await press("command-write")
    expect(sent()!.body).toMatchObject({ costAccount: "601.01.1" })
    expect((sent()!.body!.lines as unknown[]).length).toBe(2)
    // Nothing of its own is named by a sale.
    respond = paper("sale")
    await again()
    await open("sale", "ru")
    expect([find("document-tab"), find("document-tab-accounts")]).toEqual([null, null])
  })
})

describe("what a payment wrote", () => {
  it("u3-D-16a: in words — the debt paid, the advance and the VAT for the budget, each with what it is under", async () => {
    nav.query = "document=d"
    respond = books(came())
    await show(createElement(DocumentEntriesPage), "ru")
    const said = words("ru").erpWork.entries
    expect([text("entries-title"), text("entries-back").trim(), at("entries-back").getAttribute("href")]).toEqual([said.asks.bank_in, "Поступление в банк NT00-000048", "/accounting/bank/in/d"])
    expect([...at("entry-groups").children].map((one) => one.getAttribute("data-testid"))).toEqual(["group-receipt.customer", "group-receipt.customerAdvance", "group-vat.due"])
    expect(text("group-vat.due").replaceAll(NBSP, " ")).toContain("3 813,56 ₼")
    // The invoice that was paid is named; the payment is not named to itself, and the article of the cash flow is for the sheet.
    expect(text("entry-receipt.customer-1-ct")).toBe("Кт 211.01Долг покупателейMağaza Şərq MMCДоговор 14Продажа NT00-000014")
    expect([text("entry-receipt.customer-1-dt"), text("entry-receipt.customerAdvance-1-ct")]).toEqual(["Дт 223.01Деньги в банкеAZ77, Kapital Bank", "Кт 543.01Авансы покупателейMağaza Şərq MMCДоговор 14"])
    expect([text("entry-vat.due-1-dt"), text("entry-vat.due-2-dt")]).toEqual(["Дт 217.АВНДС: ждёт оплатыMağaza Şərq MMCПродажа NT00-000014", "Дт 217.АВНДС: ждёт оплатыMağaza Şərq MMC"])
  })

  it("u3-D-18: the sheet words the VAT as the program does — one way at the bank, another at the cash desk", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    nav.query = "document=d"
    for (const [kind, content] of [["bank_in", "Начисление НДС при поступлении денег"], ["cash_in", "Зачет НДС"]] as const) {
      respond = books(came(kind))
      await show(createElement(DocumentEntriesPage), "ru")
      const rows = [...at("movements-entries").querySelectorAll("tbody tr")].map((row) => row.lastElementChild!.textContent)
      expect(rows, kind).toEqual(["Оплата от покупателя", "Аванс от покупателя", content, content])
      expect(text("movements-entries")).toContain("Alıcılardan ödəniş")
      await act(async () => root.unmount())
      root = createRoot(container)
    }
  })

  it("u3-D-23a: the twin of a transfer says that its pair has written it", async () => {
    nav.query = "document=d"
    respond = books({ ...came("bank_out"), entries: [], twin: true })
    await show(createElement(DocumentEntriesPage), "az")
    expect([text("entries-empty"), find("entry-groups")]).toEqual([words("az").erpWork.entries.emptyTwin, null])
  })
})

describe("what the books still wait for", () => {
  it("u2-B-444#026: an account missing in a document leads to the document, one missing in the policy — to the policy", async () => {
    const waiting = (id: string, kind: DocumentKind, role: string) => ({ id, kind, number: `NT-${id}`, date: DAY, counterpartyName: "", amount: "23.00", missing: [{ role, groupKey: "" }] })
    respond = (call) => (call.url.startsWith(`${BOOKS}/not-reflected`) ? ok({
      count: 2, mayWrite: true, missing: [{ role: "ownIncome", groupKey: "", documents: 1, items: ["Bal"] }, { role: "splitVat", groupKey: "", documents: 1, items: [] }],
      documents: [waiting("s1", "surplus", "ownIncome"), waiting("s2", "sale", "splitVat")],
    }) : null)
    await show(createElement(NotReflectedPage), "ru")
    expect([...at("missing-accounts").querySelectorAll("a")].map((one) => one.getAttribute("href"))).toEqual(["/warehouse/surpluses/s1", "/accounting/settings/policy"])
    expect(text("missing-itself")).toBe("Поставьте счёт, и документы попадут в учёт сами.")
  })
})
