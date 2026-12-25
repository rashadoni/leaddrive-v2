// @vitest-environment jsdom
/**
 * Debts that close one another, the act both sides sign, the package for the portal, a supplier's service and the invoice of the CRM as their people
 * see them (ERP card 036; the owner's pictures docs/mockups/erp-crm-invoices). What the server keeps is proved in erp-debt-adjustment-postgres and
 * erp-crm-invoices-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "", params: {} as Record<string, string> }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/adjustments", useParams: () => nav.params, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true, finance: true } } }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { AdjustmentPage, AdjustmentsPage } from "@/components/erp/adjustments"
import { EqaimePackagePage } from "@/components/erp/eqaime-package"
import { InvoiceBooks, useInvoiceWork } from "@/components/erp/invoice-books"
import { ReconciliationPage, ReconciliationsPage } from "@/components/erp/reconciliations"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { actLines, actTotals } from "@/lib/erp/reconciliation"
import type { BookKind } from "@/lib/erp/documents"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const API = "/api/v1/accounting"
const STOCK = "/api/v1/warehouse"
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })

const LD = { id: "ld", name: "LD TEST MMC" }
const CHART = [{ code: "731.09", name: "Sair əməliyyat xərcləri" }, { code: "721.01", name: "İnzibati xərclər" }]
const START = { now: "2026-12-25T14:20:05", legalEntities: [LD], costItems: [], chart: CHART }
const PARTIES = { parties: [{ id: "nar", name: "Kafe Nar MMC", debt: "8260.00", due: "2026-12-24", advance: "7080.00" }], total: "8260.00", owed: 1 }
const paper = (id: string, kind: string, number: string, date: string, dueDate: string | null = null) => ({ id, kind, number: `LD00-0000${number}`, date: `${date}T10:00:00`, incomingNumber: "", dueDate })
const row = (doc: ReturnType<typeof paper>, contractId: string, left: string) => ({ documentId: doc.id, contractId, date: `${doc.date}|${doc.number}`, left, document: doc, contractName: contractId, vat: "0.00" })
const ACCOUNTS = { supplier: "531.01", advanceOut: "243.01", customer: "211.01", advanceIn: "543.01" }
const ADVANCES = { taken: [row(paper("a40", "bank_in", "40", "2026-12-05"), "3", "5900.00"), row(paper("a44", "bank_in", "44", "2026-12-18"), "3", "1180.00")], closed: [row(paper("s14", "sale", "14", "2026-12-10", "2026-12-24"), "14", "4720.00"), row(paper("s19", "sale", "19", "2026-12-19", "2027-01-19"), "14", "3540.00")], accounts: ACCOUNTS }
const OLD = { taken: [], closed: [row(paper("s05", "sale", "05", "2026-03-10", "2026-04-10"), "14", "354.00"), row(paper("s06", "sale", "06", "2026-04-02", "2026-05-02"), "14", "118.00")], accounts: ACCOUNTS }
type Written = { operation: string; post?: boolean; costAccount: string | null; lines: { part: string; settlementDocumentId: string; amount: string }[] } & Record<string, unknown>
const card = (body: Written, more: object = {}) => ({
  id: "k6", number: "LD00-000006", date: "2026-12-25T14:20:05", state: body.post ? "posted" : "draft", operation: body.operation, legalEntityId: "ld", legalEntityName: LD.name, counterpartyId: "nar", counterpartyName: "Kafe Nar MMC", amount: "7080.00",
  costAccount: body.costAccount ?? "", costAccountName: "", costItemId: "", comment: "", authorName: "Nigar", updatedAt: "x", commands: ["write", "post", "unpost", "mark"],
  lines: body.lines.map((line) => ({ ...line, document: [...ADVANCES.taken, ...ADVANCES.closed, ...OLD.closed].find((one) => one.documentId === line.settlementDocumentId)?.document ?? null, contractName: "14" })), ...more,
})
const MOVES = ([["s9", "sale", "2026-10-06", "11800.00"], ["b1", "bank_in", "2026-10-20", "-11800.00"], ["s11", "sale", "2026-11-04", "8260.00"]] as [string, BookKind, string, string][]).map(([documentId, kind, day, amount]) => ({ documentId, kind, day, amount }))
const LINES = actLines(MOVES)
const signed = (more: object = {}, theirs: string | null = null) => ({
  id: "t1", number: "LD00-000011", date: "2026-12-25T10:00:00", state: "draft", legalEntityId: "ld", legalEntityName: LD.name, counterpartyId: "nar", counterpartyName: "Kafe Nar MMC", dateFrom: "2026-10-01", dateTo: "2026-12-25", agreed: false,
  totals: actTotals({ opening: "590.00", theirs, lines: LINES }), contractId: null, contractName: "", side: null, opening: "590.00", theirs, comment: "", authorName: "Nigar", lines: LINES, updatedAt: "x", ...more,
})
/** The server of these pages: `saved` — the document that is opened. */
const books = (open: object = ADVANCES, saved: object | null = null) => (call: Call) => {
  const url = call.url.replace(API, "")
  if (url.startsWith("/payments/new")) return ok(START)
  if (url.startsWith("/payments/parties")) return ok(PARTIES)
  if (url.startsWith("/adjustments/open")) return ok(open)
  if (url.startsWith("/adjustments") && call.method !== "GET") return ok({ adjustment: card(call.body as Written) }, 201)
  if (url.startsWith("/reconciliations/fill")) return ok({ opening: "590.00", lines: LINES, contracts: [] })
  if (url.startsWith("/reconciliations") && call.method !== "GET") return ok({ act: signed({}, (call.body as { theirs: string | null }).theirs) }, 201)
  return saved ? ok(saved) : null
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = ""
  nav.params = { id: "new" }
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
  await act(async () => { Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
  await settle(5)
}
const sent = (method = "POST") => calls.filter((one) => one.method === method).at(-1)
const plain = (id: string) => text(id)!.replace(/\s/g, " ")
const body = <T = Written>() => sent()!.body as T
const sheet = () => window.localStorage.setItem("ld-erp-look", "sheet")
const hrefs = () => [...container.querySelectorAll("a")].map((one) => one.getAttribute("href"))

describe("debts that close one another", () => {
  it("u3-R-05: the page asks what to do, and tells what was done with the sum of each", async () => {
    respond = (call) => (call.url === `${API}/adjustments` ? ok({ documents: [card({ operation: "debts", post: true, costAccount: null, lines: [] }), card({ operation: "writeoff", costAccount: null, lines: [] }, { id: "k7", amount: "118.00" })], more: false, mayWrite: true }) : null)
    await show(createElement(AdjustmentsPage))
    expect(hrefs()).toEqual(expect.arrayContaining(["/accounting/contracts", "/accounting/adjustments/new?operation=customer_advances", "/accounting/adjustments/new?operation=debts", "/accounting/adjustments/new?operation=writeoff"]))
    const page = plain("adjustments-page")
    expect(page).toContain("Qarşılıqlı borc bağlanıb: Kafe Nar MMC")
    expect([page.includes("7 080,00 ₼"), page.includes("118,00 ₼")]).toEqual([true, true])
  })

  it("u3-R-06: an advance is set against a debt by a press on each side; the two sums are made equal by the program itself", async () => {
    respond = books()
    nav.query = "operation=customer_advances"
    await show(createElement(AdjustmentPage))
    await press("party-nar")
    // What can be closed is pressed already: 7 080 of the advances and as much of the debts, from the oldest.
    expect([at("taken-a40"), at("taken-a44"), at("closed-s14"), at("closed-s19")].map((one) => one.getAttribute("aria-pressed"))).toEqual(["true", "true", "true", "true"])
    expect([plain("closed-s19").includes("2 360,00"), plain("closed-s14").includes("24 dekabr"), plain("adjustment-post")]).toEqual([true, true, expect.stringContaining("7 080,00 ₼")])
    await press("taken-a44")
    expect([plain("adjustment-post"), plain("closed-s19").includes("1 180,00")]).toEqual([expect.stringContaining("5 900,00 ₼"), true])
    await press("adjustment-post")
    expect(body()).toMatchObject({ operation: "customer_advances", counterpartyId: "nar", legalEntityId: "ld", post: true, lines: [
      { part: "taken", settlementDocumentId: "a40", amount: "5900.00" }, { part: "closed", settlementDocumentId: "s14", amount: "4720.00" }, { part: "closed", settlementDocumentId: "s19", amount: "1180.00" },
    ] })
    expect(nav.replaced.at(-1)).toBe("/accounting/adjustments/k6?posted=1")
  })

  it("u3-R-06a: unequal sides are told with the difference, and the account of a write-off is asked, never put", async () => {
    respond = books()
    nav.query = "operation=customer_advances&counterparty=nar&name=Kafe"
    await show(createElement(AdjustmentPage))
    await press("closed-s14")
    await press("closed-s19")
    await press("adjustment-post")
    // With nothing on the other side the advance stands whole.
    expect([plain("problem-lines").includes("5 900,00"), calls.some((one) => one.method === "POST")]).toEqual([true, false])
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = books(OLD)
    nav.query = "operation=writeoff&counterparty=nar&name=Kafe"
    await show(createElement(AdjustmentPage))
    expect([at("closed-s05").getAttribute("aria-pressed"), plain("adjustment-post"), find("adjustment-fill"), plain("writeoff-vat").length > 0]).toEqual(["false", expect.not.stringContaining("₼"), null, true])
    await press("closed-s05")
    await press("adjustment-post")
    expect([find("problem-costAccount") !== null, calls.filter((one) => one.method === "POST").length]).toEqual([true, 0])
  })

  it("u3-R-06: the accountant's form has the fields of the program and both tabs with their accounts", async () => {
    sheet()
    const lines = [{ part: "taken", contractId: "3", settlementDocumentId: "a40", amount: "4720.00" }, { part: "closed", contractId: "14", settlementDocumentId: "s14", amount: "4720.00" }]
    respond = books(ADVANCES, { adjustment: card({ operation: "customer_advances", post: true, costAccount: null, lines }, { amount: "4720.00" }), mayWrite: true })
    nav.params = { id: "k6" }
    await show(createElement(AdjustmentPage))
    const labels = [...at("adjustment-sheet").querySelectorAll("label")].map((one) => one.textContent)
    expect(labels).toEqual(expect.arrayContaining(["Əməliyyatın növü", "Tarix", "Təşkilat", "Alıcı (kreditor)", "Şərh"]))
    expect([...at("sheet-operation").querySelectorAll("option")]).toHaveLength(4)
    expect([...container.querySelectorAll("th")].map((one) => one.textContent)).toEqual(expect.arrayContaining(["№", "Müqavilə", "Hesablaşmalar sənədi", "Məbləğ", "Uçot hesabı"]))
    expect([container.textContent!.includes("543.01"), container.textContent!.includes("211.01"), plain("sheet-totals").includes("4 720,00")]).toEqual([true, true, true])
    expect(hrefs()).toContain("/accounting/entries?document=k6")
  })

  it("u3-R-05: a posted correction is read as a text, with the offset act to print; a write-off has none", async () => {
    const lines = [{ part: "closed", contractId: "14", settlementDocumentId: "s05", amount: "354.00" }]
    respond = books(OLD, { adjustment: card({ operation: "debts", post: true, costAccount: null, lines: [{ ...lines[0], part: "taken" }, lines[0]] }), mayWrite: true })
    nav.params = { id: "k6" }
    await show(createElement(AdjustmentPage))
    expect([find("adjustment-text") !== null, find("adjustment-act") !== null]).toEqual([true, true])
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = books(OLD, { adjustment: card({ operation: "writeoff", post: true, costAccount: "731.09", lines }), mayWrite: true })
    await show(createElement(AdjustmentPage))
    expect([plain("adjustment-text").includes("731.09"), find("adjustment-act")]).toEqual([true, null])
  })
})

describe("the act both sides sign", () => {
  it("u3-R-07: chosen a company, the act is filled already; the list says who owes and what differs", async () => {
    respond = books()
    await show(createElement(ReconciliationPage))
    await press("party-nar")
    await settle(20)
    expect([plain("act-flow").includes("590,00"), plain("act-flow").includes("8 850,00"), calls.some((one) => one.url.includes("/reconciliations/fill") && one.url.includes("from=2026-10-01") && one.url.includes("to=2026-12-25"))]).toEqual([true, true, true])
    await press("act-save")
    expect(body<{ counterpartyId: string; lines: unknown[]; opening: string }>()).toMatchObject({ counterpartyId: "nar", opening: "590.00", lines: LINES })
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = (call) => (call.url === `${API}/reconciliations` ? ok({ documents: [signed({}, "8750.00"), signed({ id: "t2", agreed: true })], mayWrite: true }) : null)
    await show(createElement(ReconciliationsPage))
    expect([plain("acts-page").includes("Fərq 100,00 ₼"), plain("acts-page").includes("Razılaşdırılıb"), plain("acts-page").includes("bizə borcludur")]).toEqual([true, true, true])
  })

  it("u3-R-08: our half and its mirror stand on the sheet; their figure shows the difference at once; three papers to print", async () => {
    respond = books(ADVANCES, { act: signed(), mayWrite: true })
    nav.params = { id: "t1" }
    await show(createElement(ReconciliationPage))
    const sheetText = plain("act-paper")
    for (const said of ["Qarşılıqlı Üzləşmə Aktı", "Продажа (06.10.2026)", "Приход (06.10.2026)", "Dövrün əvvəlinə qalıq", "Dövr üzrə dövriyyə", "Dövrün sonuna qalıq", "8 850,00"]) expect(sheetText).toContain(said)
    await type("act-theirs", "8750")
    expect(plain("act-difference")).toContain("100,00")
    await type("act-theirs", "8850")
    expect(find("act-equal")).not.toBeNull()
    await press("act-more")
    expect(["print-stamped", "print-plain", "print-envelope"].map((id) => find(id) !== null)).toEqual([true, true, true])
    await act(async () => root.unmount())
    root = createRoot(container)
    sheet()
    respond = books(ADVANCES, { act: signed(), mayWrite: true })
    await show(createElement(ReconciliationPage))
    expect([...at("act-sheet").querySelectorAll("label")].map((one) => one.textContent)).toEqual(expect.arrayContaining(["Kontragent", "Müqavilə", "Təşkilat", "Dövr: başlanğıc", "Dövr: son", "Yoxlanış valyutası"]))
    expect([plain("sheet-opening"), plain("sheet-closing")]).toEqual([expect.stringContaining("590,00"), expect.stringContaining("8 850,00")])
  })
})

describe("the package for the portal", () => {
  const sale = (id: string, gaps: object[] = []) => ({ id, number: `LD00-0000${id}`, date: "2026-12-20T10:00:00", counterpartyId: "nar", counterpartyName: "Kafe Nar MMC", total: "118.00", vat: "18.00", gaps })
  const answer = (sales: object[]) => (call: Call) => (call.url.startsWith(`${API}/eqaime/package`) ? ok({ sales, numbered: 3, more: false, from: "2026-12-01", to: "2026-12-25", today: "2026-12-25", legalEntityId: "ld", legalEntities: [{ ...LD, voen: "1234567891" }] }) : null)

  it("u3-E-10: every ready sale is chosen; one is taken off by a press, and the figures follow", async () => {
    respond = answer([sale("24"), sale("25")])
    await show(createElement(EqaimePackagePage))
    expect([plain("package-make"), find("package-unchecked") !== null, plain("package-numbered").includes("3")]).toEqual([expect.stringMatching(/2 qaimə.*236,00 ₼.*36,00 ₼/), true, true])
    await press("sale-25")
    expect([plain("package-make"), at("sale-25").getAttribute("aria-checked"), at<HTMLInputElement>("package-only").checked]).toEqual([expect.stringMatching(/1 qaimə.*118,00 ₼/), "false", true])
  })

  it("u3-E-11: what a sale lacks is named once with the place to write it, and such a sale is not among the ready", async () => {
    const code = { kind: "code", id: "bean", name: "Qəhvə" }
    respond = answer([sale("24"), sale("25", [code]), sale("26", [code, { kind: "voen", id: "nar", name: "Kafe Nar MMC" }])])
    await show(createElement(EqaimePackagePage))
    expect(hrefs()).toEqual(expect.arrayContaining(["/warehouse/nomenclature/bean", "/warehouse/counterparties/nar"]))
    expect([hrefs().filter((one) => one === "/warehouse/nomenclature/bean").length, find("sale-24") !== null, find("sale-25")]).toEqual([1, true, null])
  })
})

describe("a supplier's service", () => {
  const BILL = { id: "bl1", number: "İC-118", title: "Ofis icarəsi, dekabr", date: "2026-12-01", dueDate: "2026-12-28", total: "2360.00", counterpartyId: "rent", counterpartyName: "Ofis Mərkəzi MMC" }
  const fresh = (bill: typeof BILL | null) => ({ document: { legalEntityId: "ld", date: "2026-12-25T10:00:00", priceMode: "on_top", warehouseId: null, operation: "services", commands: ["write", "post"], counterpartyId: bill?.counterpartyId ?? null, counterpartyName: bill?.counterpartyName ?? "", invoice: null, lines: [], left: [], incomingNumber: "", incomingDate: null, responsible: "", costFrom: null, dueDays: 0, bill }, legalEntities: [LD], mayWrite: true })
  const server = (bill: typeof BILL | null) => (call: Call) => {
    const url = call.url.replace(STOCK, "")
    if (url === "/bills") return ok({ bills: [BILL] })
    if (url.startsWith("/documents/receipt/new")) return ok(fresh(bill))
    if (url.startsWith("/documents/receipt/parties")) return ok({ parties: [] })
    if (url.startsWith("/nomenclature") && call.method === "GET") return ok({ items: [{ id: "v1", name: "Ofis icarəsi", unit: "ay", vatRate: "18" }], mayWrite: true })
    if (url.startsWith("/contracts")) return ok({ contracts: CONTRACTS, mayWrite: true })
    if (url.startsWith("/warehouses")) return ok({ warehouses: [], mainId: null, mayWrite: true })
    if (call.url.startsWith(`${API}/document-accounts`)) return ok({ kinds: {}, settlement: ACCOUNTS, names: {}, items: {}, costs: { accounts: CHART.map((one) => ({ ...one, byItem: false })), items: [], usual: { account: "721.01", itemId: "" } } })
    return null
  }

  let CONTRACTS: object[] = []
  beforeEach(() => { CONTRACTS = [{ id: "c8", number: "8", name: "Müqavilə 8", kind: "supplier", without: false, date: null, validTo: null, counterpartyId: "rent", counterpartyName: BILL.counterpartyName, legalEntityId: "ld", legalEntityName: LD.name, currency: "AZN", comment: "", signed: false, closed: false }] })

  it("u3-CH-09: the bills that wait are pressed; from a bill the supplier, the sum and its day stand already, and no warehouse is asked", async () => {
    respond = server(null)
    nav.query = "operation=services"
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "new" }))
    expect([find("service-steps") !== null, at("bill-bl1").getAttribute("href"), plain("service-steps").includes("Xidməti kim göstərib?")]).toEqual([true, expect.stringContaining("operation=services&bill=bl1"), true])
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = server(BILL)
    nav.query = "operation=services&bill=bl1"
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "new" }))
    expect(plain("of-bill")).toContain("İC-118")
    // «Ofis icarəsi» is the rent: the usual one of that kind is not offered beside it.
    expect([find("usual-rent"), find("usual-internet") !== null]).toEqual([null, true])
    await press("service-v1")
    expect(plain("service-changes")).toMatch(/2 360,00 ₼.*721\.01.*2 000,00 ₼.*360,00 ₼/)
    expect(plain("paper-due")).toContain("28.12.2026")
    await press("step-next")
    await press("step-post")
    expect(body<Record<string, unknown>>()).toMatchObject({ operation: "services", billId: "bl1", counterpartyId: "rent", post: true, dueDate: "2026-12-28", priceMode: "in_sum", lines: [{ itemId: "v1", quantity: "1" }] })
    expect(body<Record<string, unknown>>()).not.toHaveProperty("warehouseId", expect.any(String))
    await act(async () => root.unmount())
    root = createRoot(container)
    sheet()
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "new" }))
    expect(plain("document-operation")).toBe("Xidmətlər (akt)")
  })
})

describe("the invoice of the CRM and the books", () => {
  const document = (id: string, kind: string) => ({ id, kind, number: "LD00-000041", date: "2026-12-10T12:00:00", state: "posted" })
  const work = (more: object = {}) => ({ total: "14160.00", paid: "9440.00", left: "4720.00", leftVat: "720.00", shipped: "9440.00", waits: { lines: 1, quantity: "20.000", unit: "ədəd" }, sales: [{ id: "s31", number: "LD00-000031", date: "2026-12-12T10:00:00", state: "posted", total: "9440.00", counterpartyName: "Kafe Nar MMC" }], payments: [{ id: "m1", amount: "9440.00", date: "2026-12-10", method: "bank_transfer", document: document("b9", "bank_in") }], inBooks: true, closed: null, ...more })
  function Invoice() { const books = useInvoiceWork("i1"); return books.data ? createElement(InvoiceBooks, { invoiceId: "i1", books: books.data, state: "sent", onChanged: () => {} }) : null }
  const open = async (more: object = {}) => { respond = (call) => (call.url === `${API}/crm-invoices/i1` ? ok({ work: work(more), mayPay: true, maySell: true }) : null); await show(createElement(Invoice)) }

  it("u3-CH-04, u3-CH-01#036: the next payment is one press, with the rest of the sum and of its VAT; the documents stand below", async () => {
    await open()
    expect([at("invoice-pay").getAttribute("href"), plain("invoice-pay"), at("invoice-ship").getAttribute("href")]).toEqual([
      "/accounting/bank/in/new?operation=customer_payment&crmInvoice=i1", expect.stringMatching(/4 720,00 ₼.*720,00 ₼/), "/warehouse/sales/new?invoice=i1",
    ])
    expect(hrefs()).toEqual(expect.arrayContaining(["/accounting/cash/in/new?operation=customer_payment&crmInvoice=i1", "/accounting/bank/in/b9", "/warehouse/sales/s31"]))
  })

  it("u3-CH-05: «Изменить статус» is there only while no sale names the invoice", async () => {
    await open()
    expect(find("invoice-state")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    await open({ inBooks: false, sales: [], shipped: "0.00", payments: [] })
    expect(find("invoice-state")).not.toBeNull()
  })

  it("u3-CH-08#036: a payment that is only in the CRM waits to be brought into the books", async () => {
    await open({ inBooks: false, sales: [], shipped: "0.00", paid: "5900.00", left: "8260.00", leftVat: "1260.00", payments: [{ id: "m1", amount: "5900.00", date: "2026-12-10", method: "bank_transfer", document: null }] })
    expect(hrefs()).toContain("/accounting/bank/in/new?operation=customer_payment&crmInvoice=i1&crmPayment=m1")
  })
})
