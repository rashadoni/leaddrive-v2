// @vitest-environment jsdom
/**
 * «Müqavilələr və borclar», the contract of a document, «Uçot üçün nə çatmır» and the question before an account is
 * changed, as a person sees them (ERP card 024), on the real components. The API is `fetch`; what the books hold is
 * proved on Postgres (erp-contracts-debt-postgres).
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

import { AccountRules } from "@/components/erp/account-rules"
import { changeBars } from "@/components/erp/account-change"
import { AccountingPanel } from "@/components/erp/accounting-panel"
import { ContractsAndDebts } from "@/components/erp/contracts-debts"
import { NotReflectedPage } from "@/components/erp/not-reflected"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { BEGINNING, SUPPLIED_RULES } from "@/lib/erp/account-rules"
import { parseSupply } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import { contractName, contractProblem, daysLeft, usualContract } from "@/lib/erp/contracts"
import { commandsOf } from "@/lib/erp/documents"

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
async function type(id: string, value: string) {
  const el = at<HTMLInputElement>(id)
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await settle(5)
}
const sent = () => calls.filter((one) => one.method !== "GET").at(-1)

const FIRM = { id: "ld", name: "LD TEST MMC" }
const contract = (id: string, party: [string, string], number: string, date: string | null, more: object = {}) => ({
  id, kind: "supplier", legalEntityId: "ld", legalEntityName: FIRM.name, counterpartyId: party[0], counterpartyName: party[1], number, date, name: contractName(number, date), validTo: null as string | null,
  closed: false, signed: true, without: false, updatedAt: "2026-12-24T08:00:00.000Z", ...more,
})
const COFFEE: [string, string] = ["coffee", "Kofe İdxal MMC"], PACK: [string, string] = ["pack", "Qablaşdırma Plus"]
const ONE = contract("one", COFFEE, "12", "2026-01-10", { validTo: "2027-12-31" })
const TWO = contract("two", COFFEE, "4/K", "2025-03-03", { validTo: "2026-12-31" })
const NONE = contract("none", PACK, "", null, { name: "Müqaviləsiz", without: true, signed: false })
const invoice = (id: string, number: string, incomingNumber: string, amount: string, charged: string, chargedVat: string) => ({ id, number, date: "2026-12-18T10:00:00", incomingNumber, amount, charged, chargedVat, paid: "0.00", paidVat: "0.00" })
const DEBTS = {
  side: "supplier", total: "4720.00", invoices: 3, ending: 1, uncounted: 0, legalEntities: [FIRM], today: "2026-12-24", mayWrite: true, mayCount: true,
  parties: [{ id: "coffee", name: COFFEE[1], debt: "3540.00", invoices: 2, contracts: 2, without: false }, { id: "pack", name: PACK[1], debt: "1180.00", invoices: 1, contracts: 1, without: true }],
}
const PARTY = { debt: "3540.00", contracts: [
  { ...ONE, debt: "2360.00", endsSoon: false, invoices: [invoice("i1", "LD00-000021", "MT261200000085", "2360.00", "2000.00", "360.00")] },
  { ...TWO, debt: "1180.00", endsSoon: true, invoices: [invoice("i2", "LD00-000012", "", "1180.00", "1000.00", "180.00")] },
] }
const debts = (more: object = {}) => (call: Call) => {
  if (call.url === `${STOCK}/contracts` && call.method === "POST") return ok({ contract: contract("new", COFFEE, String(call.body!.number), null) }, 201)
  if (call.url.startsWith(`${STOCK}/contracts/`)) return ok({ contract: { ...ONE, ...call.body } })
  if (!call.url.startsWith(`${BOOKS}/contracts`)) return null
  if (call.method === "POST") return ok({ done: 2, left: 0 })
  const query = new URL(call.url, "http://x").searchParams
  if (query.get("view")) return ok({ contracts: [{ ...ONE, debt: "2360.00" }, { ...TWO, debt: "1180.00" }, { ...NONE, debt: "1180.00" }] })
  if (query.get("party")) return ok(query.get("party") === "pack" ? { debt: "1180.00", contracts: [{ ...NONE, debt: "1180.00", endsSoon: false, invoices: [] }] } : PARTY)
  return ok(query.get("side") === "customer" ? { ...DEBTS, side: "customer", total: "0.00", invoices: 0, parties: [{ id: "cafe", name: "Kafe Oqtay", debt: "0.00", invoices: 0, contracts: 1, without: false }], ...more } : { ...DEBTS, ...more })
}

describe("«Müqavilələr və borclar»", () => {
  it.each(["az", "ru", "en"])("u3-R-01: whom we owe, by which contract and for which invoice, in %s", async (locale) => {
    respond = debts()
    await show(createElement(ContractsAndDebts), locale)
    expect(text("figure-total")).toContain("4 720,00 ₼")
    expect(text("debt-party-coffee")).toContain("3 540,00 ₼")
    // The first of the list is open: its contracts, and the invoices under each.
    expect(at("debt-party-coffee").getAttribute("aria-pressed")).toBe("true")
    expect(text("debt-contract-one")).toContain("MT261200000085")
    expect(text("debt-contract-two")).toContain("LD00-000012")
    expect(text("debt-contract-one")).not.toContain("LD00-000012")
    await press("debt-party-pack")
    expect(text("debt-party")).toContain("Qablaşdırma Plus")
    expect(text("debt-contract-none")).toContain(words(locale).erpWork.contract.none)
    // The buyers' debts are not counted yet, and no zero is shown in their place.
    await press("side-customer")
    expect(text("customers-later")).toBe(words(locale).erpWork.contracts.customersLater)
    expect(text("debt-party-cafe")).not.toContain("₼")
    expect(find("figure-total")).toBeNull()
  })

  it("u3-P-02#024: a press on an invoice shows its four numbers and leads to the receipt", async () => {
    respond = debts()
    await show(createElement(ContractsAndDebts), "ru")
    expect(find("invoice-numbers-i1")).toBeNull()
    await press("debt-invoice-i1")
    expect([...at("invoice-numbers-i1").querySelectorAll("dt, dd")].map((one) => one.textContent)).toEqual(["Сумма без НДС", "2 000,00", "НДС", "360,00", "Оплачено без НДС", "0,00", "Оплачено НДС", "0,00"])
    expect(at("invoice-numbers-i1").querySelector("a")?.getAttribute("href")).toBe("/warehouse/receipts/i1")
  })

  it("u1-A-58: the card of a contract — what is missing is said at its field, the name may be left empty; an old one is changed and closed in the same card", async () => {
    respond = debts()
    await show(createElement(ContractsAndDebts))
    await press("contract-add")
    expect(text("contract-party")).toContain("Kofe İdxal MMC")
    await press("contract-save")
    expect(text("problem-number")).toBe("Müqavilənin nömrəsini yazın")
    expect(sent()).toBeUndefined()
    await type("contract-number", "27")
    await type("contract-date", "2026-12-01")
    await type("contract-to", "2026-11-30")
    await press("contract-save")
    expect(text("problem-to")).toContain("Son gün")
    await type("contract-to", "2027-11-30")
    await press("contract-signed")
    await press("contract-save")
    expect(sent()).toMatchObject({ method: "POST", url: `${STOCK}/contracts`, body: { kind: "supplier", legalEntityId: "ld", counterpartyId: "coffee", number: "27", date: "2026-12-01", validTo: "2027-11-30", name: "", signed: true } })
    expect(find("contract-form")).toBeNull()
    await press("open-contract-one")
    expect([at<HTMLInputElement>("contract-number").value, at<HTMLInputElement>("contract-name").value]).toEqual(["12", ""])
    await press("contract-closed")
    await press("contract-save")
    expect(sent()).toMatchObject({ method: "PATCH", url: `${STOCK}/contracts/one`, body: { number: "12", closed: true, updatedAt: ONE.updatedAt } })
    // The table look is the program's directory with its own columns.
    await press("look-sheet")
    expect([...at("contracts-table").querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Ad", "Müqavilənin növü", "Nömrə", "Tarix", "Qüvvədə olma müddəti", "Kontragent", "Təşkilat", "İmzalanıb", "Bağlanıb", "Borcumuz"])
    expect([...at("contracts-table").querySelectorAll('[data-row="one"] td')].map((td) => td.textContent)).toEqual(["12, 10.01.2026", "Təchizatçı ilə", "12", "10.01.2026", "31.12.2027", "Kofe İdxal MMC", "LD TEST MMC", "bəli", "", "2 360,00"])
  })

  it("the receipts posted before debts were kept are counted in one press; who only looks has no buttons", async () => {
    respond = debts({ uncounted: 2 })
    await show(createElement(ContractsAndDebts), "ru")
    expect(text("debts-uncounted")).toContain("2 прихода записаны до того")
    await press("debts-recount")
    expect(sent()).toMatchObject({ method: "POST", url: `${BOOKS}/contracts` })
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = debts({ uncounted: 2, mayWrite: false, mayCount: false })
    await show(createElement(ContractsAndDebts), "ru")
    expect([find("debts-recount"), find("contract-new"), find("contract-add"), find("open-contract-one")]).toEqual([null, null, null, null])
  })

  it("the panel of «Бухгалтерия» leads to both pages with what they say", async () => {
    const said = { today: "2026-12-24", eqaime: { missing: 0, late: 0, withNumber: 3 }, money: { bank: "0.00", cash: "0.00" }, month: { bought: "0.00", sold: "0.00", vat: "0.00", documents: 0 }, debt: { total: "4720.00", invoices: 3 }, waiting: 4,
      rules: { organization: { count: 1, name: "LD", ready: true }, valuation: "fifo", vatPayer: true, accounts: 5, opening: true, costFrom: "2026-01-01" } }
    respond = (call) => (call.url.startsWith(`${BOOKS}/summary`) ? ok({ summary: said }) : null)
    await show(createElement(AccountingPanel), "ru")
    expect([text("panel-owe"), at("panel-owe").getAttribute("href")]).toEqual(["Мы должны поставщикам4 720,00 ₼, 3 накладные", "/accounting/contracts"])
    expect([text("panel-missing"), at("panel-missing").getAttribute("href")]).toEqual(["Чего не хватает для учёта4 документа ждут счёта", "/accounting/not-reflected"])
  })
})

describe("the contract of a document", () => {
  const FRESH = { legalEntityId: "ld", date: "2026-12-24T11:08:00", priceMode: "on_top", warehouseId: "main", operation: "goods", commands: commandsOf(null) }
  const LINE = { lineNo: 1, itemId: "bean", itemName: "Qəhvə", unit: "ədəd", quantity: "1.000", price: "14.20", amount: "14.20", vatRate: "18", vat: "2.5560", total: "16.76", warehouseId: null, warehouseName: "", accounted: null, account: "", costAccount: "", costItemId: "", costItemName: "" }
  const CARD = { id: "d1", kind: "receipt", legalEntityId: "ld", legalEntityName: FIRM.name, number: "LD00-000001", date: "2026-12-24T11:08:00", state: "posted", priceMode: "on_top", comment: "", authorName: "admin", totals: { amount: "14.20", vat: "2.56", total: "16.76" },
    operation: "goods", counterpartyId: "coffee", counterpartyName: COFFEE[1], contractId: "one", contract: ONE, warehouseId: "main", warehouseName: "Əsas anbar", toWarehouseId: null, toWarehouseName: "", incomingNumber: "", incomingDate: null, invoiceId: null, invoice: null, basis: "",
    costAccountsInLines: false, costAccount: "", costItemId: "", costItemName: "", responsible: "", stocktaking: null, bankAccount: "", signed: false, originalReceived: false, lines: [LINE], commands: commandsOf("posted"), basedOn: [], eqaimeEntry: null, updatedAt: "2026-12-24T11:08:00.000Z" }
  /** A receipt being written; `known` — the contracts of the supplier. */
  const writing = (known: object[]) => (call: Call) => {
    if (call.url.startsWith(`${STOCK}/contracts?`)) return ok({ contracts: known, mayWrite: true })
    if (call.url === `${STOCK}/contracts`) return ok({ contract: contract("made", COFFEE, String(call.body!.number ?? ""), (call.body!.date as string | undefined) ?? null, call.body!.without ? { without: true, name: "Müqaviləsiz" } : {}) }, 201)
    if (call.url === `${STOCK}/warehouses`) return ok({ warehouses: [{ id: "main", name: "Əsas anbar", responsible: null }], mainId: "main", mayWrite: true })
    if (call.url.endsWith("/parties")) return ok({ parties: [{ id: "coffee", name: COFFEE[1], last: { date: "2026-12-20T10:00:00", count: 1, total: "10.00" } }] })
    if (call.url.endsWith("/receipt/new")) return ok({ document: FRESH, legalEntities: [FIRM] })
    if (call.url.includes("/goods?")) return ok({ items: [{ id: "bean", name: "Qəhvə", unit: "ədəd", vatRate: "18", price: "14.20", stock: "5.000", usual: true }], total: 1, held: {}, guarded: false })
    if (call.method === "POST" && call.url === `${STOCK}/documents/receipt`) return ok({ document: CARD }, 201)
    return null
  }
  const page = () => createElement(StockDocumentPage, { kind: "receipt", id: "new" })
  const documentSent = () => calls.find((one) => one.method === "POST" && one.url === `${STOCK}/documents/receipt`)

  it("u1-A-59: with a new supplier it is asked once, said at its place, written when the person goes on, and the document takes it", async () => {
    respond = writing([])
    await show(page())
    expect(find("contract-question")).toBeNull()
    await press("party-coffee")
    expect(text("contract-question")).toContain("Onlarla müqavilə var?")
    expect(text("why-contract")).toContain("Müqaviləni niyə soruşuruq?")
    await press("step-next")
    expect(text("problem-contractId-0")).toContain("«Müqaviləsiz»")
    await press("contract-yes")
    await press("step-next")
    expect(text("problem-contractNumber-0")).toBe("Müqavilənin nömrəsini yazın")
    await type("contract-number", "27")
    await type("contract-date", "2026-12-01")
    // The sheet beside says it while it is typed; nothing is sent yet.
    expect(text("paper-contract")).toBe("Müqavilə: № 27, 01.12.2026")
    expect(sent()).toBeUndefined()
    await press("step-next")
    expect(sent()).toMatchObject({ url: `${STOCK}/contracts`, body: { kind: "supplier", legalEntityId: "ld", counterpartyId: "coffee", number: "27", date: "2026-12-01", validTo: null } })
    await press("goods-bean")
    await press("step-next")
    expect(text("fact-contract")).toContain("№ 27, 01.12.2026")
    await press("step-post")
    expect(documentSent()!.body).toMatchObject({ contractId: "made", post: true })
    expect(calls.filter((one) => one.method === "POST" && one.url === `${STOCK}/contracts`)).toHaveLength(1)
  })

  it("u1-A-59: «Müqaviləsiz» is one press; the only contract stands by itself; of two one is chosen", async () => {
    respond = writing([])
    await show(page(), "ru")
    await press("party-coffee")
    await press("contract-none")
    await press("step-next")
    expect(sent()).toMatchObject({ url: `${STOCK}/contracts`, body: { without: true, counterpartyId: "coffee" } })
    await act(async () => root.unmount())
    root = createRoot(container)
    calls = []
    respond = writing([ONE])
    await show(page(), "ru")
    await press("party-coffee")
    expect(at("contract-one").getAttribute("aria-pressed")).toBe("true")
    expect([text("paper-contract"), find("why-contract")]).toEqual(["Договор: № 12 от 10.01.2026", null])
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = writing([ONE, TWO, { ...ONE, id: "old", number: "1", name: "1", closed: true }])
    await show(page(), "ru")
    await press("party-coffee")
    // A closed one is not offered, and none of two is taken for the person.
    expect([at("contract-one").getAttribute("aria-pressed"), at("contract-two").getAttribute("aria-pressed"), find("contract-old")]).toEqual(["false", "false", null])
    await press("step-next")
    expect(find("problem-contractId-0")).toBeTruthy()
    await press("contract-two")
    await press("step-next")
    expect(find("problem-contractId-0")).toBeNull()
    expect(sent()).toBeUndefined()
  })

  it("u1-A-58: the accountant's sheet has the field with the same choice, and an existing document keeps its contract", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = (call) => (call.url === `${STOCK}/documents/receipt/d1` && call.method === "GET" ? ok({ document: { ...CARD, state: "draft", commands: commandsOf("draft"), contractId: "two", contract: TWO }, legalEntities: [FIRM] }) : call.method === "PATCH" ? ok({ document: CARD }) : writing([ONE, TWO])(call))
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "d1" }), "ru")
    const field = at<HTMLSelectElement>("document-contract")
    expect(field.value).toBe("two")
    expect([...field.options].map((option) => option.textContent)).toEqual(["Выберите договор", "№ 12 от 10.01.2026", "№ 4/K от 03.03.2025", "Без договора", "Новый договор…"])
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(field, "one"); field.dispatchEvent(new Event("change", { bubbles: true })) })
    await press("command-write")
    expect(sent()).toMatchObject({ method: "PATCH", body: { contractId: "one" } })
  })

  it("the name of a contract, the only open one, what is wrong and the days that are left", () => {
    expect([contractName("12", "2026-01-10"), contractName("12", null)]).toEqual(["12, 10.01.2026", "12"])
    expect([usualContract([ONE]), usualContract([ONE, TWO]), usualContract([{ ...ONE, closed: true }, TWO]), usualContract([])]).toEqual([ONE, null, TWO, null])
    const written = { number: "1", date: "2026-05-01", name: "", validTo: null }
    expect([contractProblem(written), contractProblem({ ...written, number: " " }), contractProblem({ ...written, validTo: "2026-04-30" }), contractProblem({ ...written, number: "", without: true })])
      .toEqual([null, { field: "number", problem: "required" }, { field: "validTo", problem: "beforeStart" }, null])
    expect([daysLeft("2026-12-31", "2026-12-24"), daysLeft("2026-12-23", "2026-12-24"), daysLeft(null, "2026-12-24")]).toEqual([7, -1, null])
  })
})

describe("«Uçot üçün nə çatmır» and the change of an account", () => {
  const document = (id: string, day: string, amount: string, more: object = {}) => ({ id, kind: "receipt", number: `LD00-${id}`, date: `${day}T10:00:00`, counterpartyName: `Firma ${id}`, amount, missing: [{ role: "stock", groupKey: "workwear" }], ...more })
  const MISSING = { count: 2, mayWrite: true, missing: [{ role: "stock", groupKey: "workwear", documents: 2, items: ["Önlük"] }, { role: "supplier", groupKey: "", documents: 1, items: [] }], documents: [document("w1", "2026-12-22", "84.00"), document("w2", "2026-12-20", "356.00", { missing: [{ role: "supplier", groupKey: "" }] })] }
  const ACCOUNTS = parseSupply(CHART_SUPPLY).map(({ area: _area, ...one }) => ({ ...one, id: one.code, supplied: true }))
  const EDITIONS = Object.entries(SUPPLIED_RULES).flatMap(([groupKey, rules]) => Object.entries(rules!).map(([role, accountCode]) => ({ id: `s-${groupKey}-${role}`, role, groupKey, legalEntityId: "", validFrom: BEGINNING, revision: 1, accountCode, supplied: true, reason: "", authorName: "", createdAt: "2026-12-01T10:00:00" })))
  const RULES = { editions: EDITIONS, accounts: ACCOUNTS, legalEntities: [FIRM], today: "2026-12-24", mayWrite: true }
  const TOUCHED = { count: 3, from: "2026-12-01", to: "2026-12-05", days: [{ day: "2026-12-01", count: 1 }, { day: "2026-12-05", count: 2 }], documents: [document("a", "2026-12-05", "2360.00"), document("b", "2026-12-05", "118.00"), document("c", "2026-12-01", "236.00")] }

  it.each(["az", "ru", "en"])("u4-D-3.3: which account, for which kind, which documents — and the press opens that very cell, in %s", async (locale) => {
    respond = (call) => (call.url === `${BOOKS}/not-reflected` ? ok(MISSING) : null)
    await show(createElement(NotReflectedPage), locale)
    const w = words(locale).erpWork
    expect(text("missing-stock-workwear")).toContain(`${w.rules.kinds.workwear.name}: ${w.missing.roles.stock}`)
    expect(text("missing-stock-workwear")).toContain("Önlük")
    expect(at("set-stock-workwear").getAttribute("href")).toBe("/accounting/settings/accounts?kind=workwear&role=stock")
    expect(at("set-supplier-").getAttribute("href")).toBe("/accounting/settings/accounts?table=settlements&role=supplier")
    expect([text("waiting-w1").includes("Firma w1"), text("waiting-w1").includes("84,00"), text("waiting-w1").includes(w.missing.roles.stock)]).toEqual([true, true, true])
    expect(text("missing-itself")).toBe(w.missing.itself)
  })

  it("u4-D-3.3: an account the document names itself opens the document, the one of the VAT split off — the policy; each document says what it is", async () => {
    const waits = { ...document("s1", "2026-12-22", "23.00"), kind: "surplus", counterpartyName: "", missing: [{ role: "ownIncome", groupKey: "" }] }
    const sale = { ...document("s2", "2026-12-23", "180.00"), kind: "sale", missing: [{ role: "splitVat", groupKey: "" }] }
    respond = () => ok({ count: 2, mayWrite: false, missing: [{ role: "ownIncome", groupKey: "", documents: 1, items: ["Bal"] }, { role: "splitVat", groupKey: "", documents: 1, items: [] }], documents: [sale, waits] })
    await show(createElement(NotReflectedPage), "ru")
    expect([text("missing-ownIncome-"), at("set-ownIncome-").getAttribute("href")]).toEqual([expect.stringContaining("Счёт дохода в самом документе"), "/warehouse/surpluses/s1"])
    expect(at("set-splitVat-").getAttribute("href")).toBe("/accounting/settings/policy")
    expect([text("waiting-s1").includes("найденный товар"), text("waiting-s2").includes("продажа")]).toEqual([true, true])
  })

  it("u4-D-3.3: who does not set accounts is told who does; with nothing missing the page says so", async () => {
    respond = () => ok({ ...MISSING, mayWrite: false })
    await show(createElement(NotReflectedPage), "ru")
    expect(find("set-stock-workwear")).toBeNull()
    expect(text("missing-itself")).toContain("главный бухгалтер")
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = () => ok({ count: 0, missing: [], documents: [], mayWrite: true })
    await show(createElement(NotReflectedPage), "ru")
    expect(text("nothing-missing")).toContain("Всё попало в учёт")
  })

  it("u4-D-3.3a: the cell opens by its address, from the beginning — the documents that wait are the earlier ones — and leads back", async () => {
    nav.query = "kind=semifinished&role=inputVat"
    respond = (call) => (call.url === `${BOOKS}/account-rules` ? ok(RULES, call.method === "POST" ? 201 : 200) : call.url.includes("/affected?") ? ok({ count: 0, from: null, to: null, days: [], documents: [] }) : null)
    await show(createElement(AccountRules))
    expect(text("rule-change")).toContain("Yarımfabrikatlar")
    expect(at("since-beginning").getAttribute("aria-pressed")).toBe("true")
    await type("rule-search", "241.03")
    await press("choice-241.03")
    await press("rule-save")
    expect(sent()!.body).toEqual({ role: "inputVat", groupKey: "semifinished", legalEntityId: "", validFrom: BEGINNING, accountCode: "241.03" })
    expect(nav.pushed).toEqual(["/accounting/not-reflected"])
  })

  it("u4-D-3.4: before the account is changed the person sees how many documents, of which days and which ones; «Dəyişmə» changes nothing", async () => {
    respond = (call) => (call.url === `${BOOKS}/account-rules` ? ok(RULES, call.method === "POST" ? 201 : 200) : call.url.includes("/affected?") ? ok(TOUCHED) : null)
    await show(createElement(AccountRules), "ru")
    await press("change-stock")
    await press("choice-205.02")
    await press("since-today")
    expect(text("rule-effect")).toContain("Счёт изменится у 3 документов")
    expect(new URL(calls.filter((one) => one.url.includes("/affected?")).at(-1)!.url, "http://x").searchParams.toString()).toBe("role=stock&legalEntityId=&groupKey=goods&validFrom=2026-12-24&accountCode=205.02")
    await press("rule-save")
    expect(sent()).toBeUndefined()
    expect(text("change-accounts")).toBe("205.01205.02с сегодняшнего дня")
    expect([text("change-count"), text("change-days")]).toEqual(["Изменятся 3 документа", "Документы с 1 декабря по 5 декабря. В учёте у них станет новый счёт. Суммы, остатки и долги останутся прежними."])
    expect(at("change-documents").querySelectorAll("li")).toHaveLength(3)
    expect(text("change-documents")).toContain("LD00-a · 5 декабря")
    await press("change-no")
    expect([find("change-confirm"), sent()]).toEqual([null, undefined])
    await press("rule-save")
    await press("change-yes")
    expect(sent()!.body).toEqual({ role: "stock", groupKey: "goods", legalEntityId: "", validFrom: "2026-12-24", accountCode: "205.02" })
    expect(find("change-confirm")).toBeNull()
  })

  it("the bars: a day each, and a month each when the stretch is long", () => {
    expect(changeBars(TOUCHED)).toEqual({ unit: "day", bars: [["2026-12-01", 1], ["2026-12-02", 0], ["2026-12-03", 0], ["2026-12-04", 0], ["2026-12-05", 2]].map(([key, count]) => ({ key, count })) })
    expect(changeBars({ from: "2026-11-30", to: "2027-02-01", days: [{ day: "2026-11-30", count: 1 }, { day: "2027-02-01", count: 4 }] }))
      .toEqual({ unit: "month", bars: [["2026-11", 1], ["2026-12", 0], ["2027-01", 0], ["2027-02", 4]].map(([key, count]) => ({ key, count })) })
    expect(changeBars({ from: null, to: null, days: [] }).bars).toEqual([])
  })
})
