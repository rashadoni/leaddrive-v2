// @vitest-environment jsdom
/**
 * «Qaimə ilə mal qəbulu» as a person sees it (ERP card 024a), on the real components: the list of the loaded invoices,
 * «Bu, sizdə hansı maldır?» one at a time, how much came, on the shelf; the receipt and the panels that speak of the
 * invoice afterwards. The API is `fetch`, its answers are counted by the rules the server uses; what the books hold is
 * proved on Postgres (erp-eqaime-receipt-postgres).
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
const session = vi.hoisted(() => ({ user: { id: "u1", role: "admin", erpProfile: "", modules: { warehouse: true, accounting: true, finance: true } } }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { AccountingPanel } from "@/components/erp/accounting-panel"
import { EqaimeAcceptPage } from "@/components/erp/eqaime-accept"
import { EqaimeList } from "@/components/erp/eqaime-list"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { EQaimeReceiptCell } from "@/components/finance/e-qaime-receipt-cell"
import { documentTotals, fromUnits, lineFigures, toUnits, type LineFigures } from "@/lib/erp/document-math"
import { commandsOf } from "@/lib/erp/documents"
import { differences, expectedLines, invoiceTotal, likelyItems, linesOfInvoice, outsideLines, receiptRefusalOf, type IncomingCard, type IncomingRow } from "@/lib/erp/eqaime-receipt"
import type { EQaimeRow } from "@/lib/finance/e-qaime-board-store"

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
  session.user = { id: "u1", role: "admin", erpProfile: "", modules: { warehouse: true, accounting: true, finance: true } }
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

const FIRM = { id: "ld", name: "Nümunə Ticarət MMC" }
const ITEMS = [["bean", "Qəhvə dənəli 1 kq", "ədəd", "55.000"], ["ground", "Qəhvə üyüdülmüş 250 q", "ədəd", "160.000"], ["sugar", "Şəkər tozu", "kq", "415.500"]].map(([id, name, unit, stock]) => ({ id, name, unit, stock }))
const RAW = [
  { name: "Lavazza Crema e Aroma dənəli qəhvə 1kq", unit: "yeşik", quantity: "4", cost: "696", vat18: "696", productType: "good" },
  { name: "Şəkər ağ, kisədə", unit: "kisə", quantity: "2", cost: "115", vat18: "115", productType: "good" },
  { name: "Çatdırılma xidməti", unit: "xidmət", quantity: "1", cost: "40", vat18: "40", productType: "service" },
]
const LINES = linesOfInvoice(RAW), TOTAL = 851 * 1.18
const CONTRACT = { id: "c1", kind: "supplier", legalEntityId: "ld", counterpartyId: "kofe", number: "12", date: "2026-01-10", name: "12, 10.01.2026", validTo: null, closed: false, signed: true, without: false, updatedAt: "" }

/** The server of one invoice: what is said of its lines is kept, a document is counted as the books count it. */
function server(more: Partial<IncomingCard> = {}, asked: { sums?: boolean; mayWrite?: boolean; known?: Record<number, { itemId: string | null; factor: string }> } = {}) {
  const said: Record<number, { itemId: string | null; factor: string }> = { ...asked.known }
  const items = [...ITEMS]
  let supplier = more.supplier?.companyId === null ? null : "kofe"
  const answers = () => Object.entries(said).map(([line, one]) => ({ line: Number(line), ...one }))
  const nameOf = (id: string) => items.find((one) => one.id === id)!
  const sums = asked.sums !== false
  const invoice = (): IncomingCard => ({
    id: "q1", serial: "MT261200004518", day: "2026-12-24", refusal: null, net: "851.00", vat: "153.18", total: invoiceTotal(TOTAL), receipt: null, similar: null, billed: false,
    lines: LINES.map((line) => {
      const one = said[line.line]
      return { ...line, answer: one ? { itemId: one.itemId, itemName: one.itemId ? nameOf(one.itemId).name : "", itemUnit: one.itemId ? nameOf(one.itemId).unit : "", factor: one.factor } : null, likely: line.service ? [] : likelyItems(line.name, items) }
    }),
    outside: outsideLines({ items: RAW, totalAmount: TOTAL }, LINES, answers()), ...more, supplier: { name: "Kofe İdxal MMC", voen: "1402233441", companyId: supplier },
  })
  return (call: Call): { status?: number; body: unknown } | null => {
    const path = call.url.replace(STOCK, "")
    if (path === "/eqaime/q1/lines") { said[call.body!.line as number] = { itemId: call.body!.itemId as string | null, factor: String(call.body!.factor) }; return ok({ invoice: invoice() }) }
    if (path === "/eqaime/q1/supplier") { supplier = "kofe"; return ok({ supplier: { id: "kofe", name: "Kofe İdxal MMC" } }, 201) }
    if (path === "/eqaime/q1/tie") return ok({ documentId: call.body!.documentId })
    if (path === "/eqaime/q1") return ok({ invoice: invoice(), sums, mayWrite: asked.mayWrite !== false, mayAddSupplier: true, mayAddItem: true })
    if (path === "/warehouses") return ok({ warehouses: [{ id: "main", name: "Əsas anbar", responsible: null }], mainId: "main", mayWrite: true })
    if (path === "/units") return ok({ units: [{ name: "ədəd" }, { name: "kq" }] })
    if (path === "/nomenclature" && call.method === "POST") { items.push({ id: "made", name: String(call.body!.name), unit: String(call.body!.unit), stock: "0.000" }); return ok({ id: "made" }, 201) }
    if (path.startsWith("/contracts?")) return ok({ contracts: [CONTRACT], mayWrite: true })
    if (path === "/documents/receipt/new?eqaime=q1") return ok({ sums, legalEntities: [FIRM], document: {
      legalEntityId: "ld", date: "2026-12-24T11:20:00", priceMode: "on_top", warehouseId: "main", operation: "goods", commands: commandsOf(null, "receipt"), counterpartyId: supplier, counterpartyName: supplier ? "Kofe İdxal MMC" : "",
      incomingNumber: "MT261200004518", incomingDate: "2026-12-24", invoice: null, left: [], responsible: "",
      lines: expectedLines(LINES, answers()).map((one) => ({ itemId: one.itemId, itemName: nameOf(one.itemId).name, unit: nameOf(one.itemId).unit, quantity: one.quantity, vatRate: one.vatRate, amount: sums ? one.amount : "0.00", price: "0.00" })),
    } })
    if (path.startsWith("/documents/receipt/goods?")) return ok({ items: [], held: Object.fromEntries(items.map((one) => [one.id, one.stock])), guarded: false, total: 0 })
    if (path === "/documents/receipt" && call.method === "POST") {
      const lines = (call.body!.lines as { itemId: string; quantity: string; price: string; amount?: string; vatRate: "18" }[]).map((line, index) => ({
        lineNo: index + 1, itemId: line.itemId, itemName: nameOf(line.itemId).name, unit: nameOf(line.itemId).unit, ...(lineFigures(line, "on_top") as LineFigures), warehouseId: null, warehouseName: "", accounted: null, account: "", costAccount: "", costItemId: "", costItemName: "",
      }))
      const expected = expectedLines(LINES, answers()), totals = documentTotals(lines)
      return ok({ document: {
        id: "d1", kind: "receipt", legalEntityId: "ld", legalEntityName: FIRM.name, number: "NT00-000003", date: "2026-12-24T11:20:00", state: call.body!.post ? "posted" : "draft", priceMode: "on_top", comment: "", authorName: "Rauf", totals,
        operation: "goods", counterpartyId: "kofe", counterpartyName: "Kofe İdxal MMC", contractId: "c1", contract: CONTRACT, warehouseId: "main", warehouseName: "Əsas anbar", toWarehouseId: null, toWarehouseName: "", incomingNumber: "MT261200004518", incomingDate: "2026-12-24",
        invoiceId: null, invoice: null, basedOnId: null, basis: "", costAccountsInLines: false, costAccount: "", costItemId: "", costItemName: "", responsible: "", stocktaking: null, bankAccount: "", signed: false, originalReceived: false, lines,
        commands: commandsOf(call.body!.post ? "posted" : "draft", "receipt"), basedOn: [], eqaimeEntry: null, updatedAt: "2026-12-24T08:00:00.000Z",
        eqaime: { id: "q1", serial: "MT261200004518", day: "2026-12-24", cancelled: false, total: invoiceTotal(TOTAL), outside: outsideLines({ items: RAW, totalAmount: TOTAL }, LINES, answers()), short: differences(expected, lines).map((one) => ({ ...one, itemName: nameOf(one.itemId).name, unit: nameOf(one.itemId).unit })), difference: fromUnits(expected.reduce((sum, one) => sum + toUnits(one.total, 2), 0n) - toUnits(totals.total, 2), 2), billed: false },
      } }, 201)
    }
    return null
  }
}
const KNOWN = { 1: { itemId: "bean", factor: "12" }, 2: { itemId: "sugar", factor: "50" } }
const accept = () => createElement(EqaimeAcceptPage, { id: "q1" })
const said = () => calls.filter((one) => one.url.endsWith("/lines")).map((one) => one.body)
const written = () => calls.find((one) => one.method === "POST" && one.url === `${STOCK}/documents/receipt`)?.body

describe("one incoming e-qaimə received", () => {
  it("u3-E-12a: what a line is is asked one at a time; a likely item is offered and not chosen; how many of ours are in one of theirs is said once", async () => {
    respond = server()
    await show(accept())
    expect([text("question-number"), text("supplier-words")]).toEqual(["Sual 1 / 2", "Lavazza Crema e Aroma dənəli qəhvə 1kq"])
    expect(at("item-bean").getAttribute("aria-pressed")).toBe("false")
    // Nothing is taken for the person: neither the item nor the number.
    await press("line-save")
    expect(text("problem-item")).toBe("Malı seçin")
    await press("item-bean")
    expect(text("brings")).toBe("Rəqəmi yazın")
    await press("line-save")
    expect(text("problem-factor")).toBe("Sıfırdan böyük rəqəm yazın")
    expect(said()).toEqual([])
    await type("factor", "12")
    expect(text("brings")).toBe("4 yeşik × 12 = 48 ədəd")
    await press("line-save")
    expect(said()).toEqual([{ line: 1, itemId: "bean", factor: "12" }])
    expect([text("question-number"), text("supplier-words")]).toEqual(["Sual 2 / 2", "Şəkər ağ, kisədə"])
    // One step back the answer stands as it was said.
    await press("line-back")
    expect([at("item-bean").getAttribute("aria-pressed"), at<HTMLInputElement>("factor").value]).toEqual(["true", "12"])
    await press("line-save")
    await press("item-sugar")
    await type("factor", "50")
    await press("line-save")
    expect([...container.querySelectorAll("[data-came]")].map((row) => row.getAttribute("data-came"))).toEqual(["bean", "sugar"])
  })

  it("u3-E-12a: an item we do not have is added without leaving the invoice, with the supplier's words and unit", async () => {
    respond = server({}, { known: { 2: KNOWN[2] } })
    await show(accept(), "ru")
    await press("add-new")
    expect(at<HTMLInputElement>("new-item-name").value).toBe("Lavazza Crema e Aroma dənəli qəhvə 1kq")
    await type("new-item-name", "Lavazza 1 kq")
    await press("new-item-make")
    expect(calls.find((one) => one.method === "POST")).toMatchObject({ url: `${STOCK}/nomenclature`, body: { name: "Lavazza 1 kq", unit: "ədəd", erpKind: "goods" } })
    expect(at("item-made").getAttribute("aria-pressed")).toBe("true")
    await type("factor", "12")
    await press("line-save")
    expect(said()).toEqual([{ line: 1, itemId: "made", factor: "12" }])
  })

  it("u3-E-12: known, the invoice opens at the count; what came is corrected and accepted in one press, for the invoice's own sums", async () => {
    respond = server({}, { known: KNOWN })
    await show(accept())
    expect(find("question-number")).toBeNull()
    expect([at<HTMLInputElement>("came-bean").value, text("off-bean"), text("accept").trim()]).toEqual(["48", "düz gəlir", "Hamısı düzdür, qəbul et"])
    await type("came-bean", "46")
    expect([text("off-bean"), text("accept").trim()]).toEqual(["2 ədəd çatmır", "Gələn qədər qəbul et"])
    expect(text("difference-note")).toContain("Anbara və borca gələn qədər yazılacaq")
    await press("accept")
    expect(written()).toMatchObject({ eqaimeId: "q1", counterpartyId: "kofe", contractId: "c1", warehouseId: "main", incomingNumber: "MT261200004518", incomingDate: "2026-12-24", post: true })
    expect((written()!.lines as { itemId: string; quantity: string; amount: string }[]).map(({ itemId, quantity, amount }) => [itemId, Number(quantity.replace(",", ".")), amount])).toEqual([["bean", 46, "667.00"], ["sugar", 100, "115.00"]])
    // On the shelf: what was there and is now, one debt — of what came.
    expect(at("eqaime-done").querySelector('[data-shelf="bean"]')!.textContent).toContain("55 idi, 101 oldu")
    expect(text("debt-row")).toContain("Gəlməyən mal üçün 34,22 ₼ borca yazılmayıb")
    expect(text("debt-row")).toContain("922,76 ₼")
    expect(text("remembered")).toContain("1 yeşik = 12 ədəd")
  })

  it("u3-E-12: a supplier the CRM does not know is added by one press, and without it nothing is accepted", async () => {
    respond = server({ supplier: { name: "", voen: "", companyId: null } }, { known: KNOWN })
    await show(accept(), "ru")
    await press("accept")
    expect(find("problem-counterpartyId-0")).toBeTruthy()
    expect(written()).toBeUndefined()
    await press("make-supplier")
    expect(find("no-supplier-card")).toBeNull()
    await press("accept")
    expect(written()).toMatchObject({ counterpartyId: "kofe", post: true })
  })

  it("u3-E-12b: a service is not asked about, «not goods» is one press, and both are named beside the goods with their sums", async () => {
    respond = server({}, { known: { 1: KNOWN[1] } })
    await show(accept())
    expect(text("question-number")).toBe("Sual 1 / 1")
    await press("not-goods")
    expect(said()).toEqual([{ line: 2, itemId: null, factor: "1" }])
    expect([...container.querySelectorAll("[data-came]")].map((row) => row.getAttribute("data-came"))).toEqual(["bean"])
    expect([text("outside-2"), text("outside-3")].map((one) => one.replace(/\s+/g, " "))).toEqual([expect.stringContaining("135,70"), expect.stringContaining("47,20")])
    await press("accept")
    expect((written()!.lines as { itemId: string }[]).map((line) => line.itemId)).toEqual(["bean"])
  })

  it("u3-E-12v: received already, the document is opened instead of a second one; what is not received says why", async () => {
    respond = server({ receipt: { id: "d9", number: "NT00-000002", date: "2026-12-22T12:00:00", state: "posted", authorName: "Rauf Qasımov" } })
    await show(accept())
    expect(text("eqaime-received")).toContain("Bu qaimə artıq anbardadır")
    expect(at("open-receipt").getAttribute("href")).toBe("/warehouse/receipts/d9")
    expect([find("accept"), find("line-save")]).toEqual([null, null])
    for (const refusal of ["cancelled", "advance", "return", "outgoing"] as const) {
      await act(async () => root.unmount())
      root = createRoot(container)
      respond = server({ refusal })
      await show(accept())
      expect(text("eqaime-refusal"), refusal).toContain(words("az").erpWork.incoming.reasons[refusal])
      expect(find("accept")).toBeNull()
    }
  })

  it("u3-E-12g: a receipt typed by hand with this number is tied to the invoice; no second one is offered", async () => {
    respond = server({ similar: { id: "typed", number: "NT00-000007", date: "2026-12-23T10:00:00" } }, { known: KNOWN })
    await show(accept())
    expect(text("eqaime-similar")).toContain("NT00-000007")
    expect(find("accept")).toBeNull()
    await press("tie-receipt")
    expect(sent()).toMatchObject({ url: `${STOCK}/eqaime/q1/tie`, body: { documentId: "typed" } })
  })

  it("the storekeeper sees no sums and sends none; who only looks has nothing to press", async () => {
    respond = server({}, { known: KNOWN, sums: false })
    await show(accept())
    expect(container.textContent).not.toContain("₼")
    await press("accept")
    expect((written()!.lines as { price?: string; amount?: string }[]).every((line) => !/[1-9]/.test(`${line.price ?? ""}${line.amount ?? ""}`))).toBe(true)
    expect(find("debt-row")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = server({}, { mayWrite: false })
    await show(accept())
    expect(find("eqaime-only-look")).toBeTruthy()
  })
})

describe("the loaded invoices", () => {
  const row = (id: string, more: Partial<IncomingRow> = {}): IncomingRow => ({ id, serial: `MT26120000${id}`, day: "2026-12-24", supplier: `Təchizatçı ${id}`, goods: ["Qəhvə", "Çay"], more: 1, total: "1400.66", asks: 0, receipt: null, refusal: null, ...more })
  const receipt = { id: "d9", number: "NT00-000002", date: "2026-12-22T12:00:00", state: "posted" as const, authorName: "Rauf" }
  const page = (more: object = {}) => ok({ rows: [row("4518", { asks: 2 }), row("4377")], counts: { waiting: 2, accepted: 14, outside: 3 }, refused: [row("3990", { refusal: "cancelled", receipt }), row("3700", { refusal: "advance" })], loaded: true, mayWrite: true, ...more })

  it("u3-E-12: those that wait for their goods open to be received; those that cannot be received say why; the others are one press away", async () => {
    respond = (call) => (call.url === `${STOCK}/eqaime?view=accepted` ? page({ rows: [row("4101", { receipt })] }) : call.url.startsWith(`${STOCK}/eqaime?`) ? page() : null)
    await show(createElement(EqaimeList, {}))
    expect(at("receive-4518").getAttribute("href")).toBe("/warehouse/eqaime/4518")
    expect([text("eqaime-4518"), text("eqaime-4377")]).toEqual([expect.stringContaining("2 malı tanıtmaq lazımdır"), expect.stringContaining("mallar tanışdır")])
    expect(text("refused-3990")).toContain("Mal anbardadır, amma qaimə artıq etibarsızdır")
    expect(text("refused-3700")).toContain("avans qaiməsidir")
    await press("view-accepted")
    expect(at("open-4101").getAttribute("href")).toBe("/warehouse/receipts/d9")
    await press("eqaime-older")
    expect(calls.at(-1)!.url).toBe(`${STOCK}/eqaime?view=accepted&all=1`)
  })

  it("with nothing loaded it says where the invoices come from, and a new receipt offers the loaded ones", async () => {
    respond = (call) => (call.url.startsWith(`${STOCK}/eqaime?`) ? page({ rows: [], counts: { waiting: 0, accepted: 0, outside: 0 }, refused: [], loaded: false }) : null)
    await show(createElement(EqaimeList, {}), "ru")
    expect(find("eqaime-none-loaded")).toBeTruthy()
    await act(async () => root.unmount())
    root = createRoot(container)
    const other = server()
    respond = (call) => (call.url === `${STOCK}/eqaime` ? page() : call.url === `${STOCK}/documents/receipt/new` ? ok({ legalEntities: [FIRM], document: { legalEntityId: "ld", date: "2026-12-24T11:20:00", priceMode: "on_top", warehouseId: "main", operation: "goods", commands: commandsOf(null, "receipt") } }) : call.url.endsWith("/parties") ? ok({ parties: [] }) : other(call))
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "new" }))
    expect(text("loaded-invoices")).toContain("2 qaimə malını gözləyir")
    expect(at("loaded-invoices").querySelector("a")!.getAttribute("href")).toBe("/warehouse/eqaime")
  })

  it("u3-E-12v: taken back by the supplier after the goods came, the invoice is a warning at the document and at the accountant", async () => {
    const answer = server({}, { known: KNOWN })
    const made = (answer({ method: "POST", url: `${STOCK}/documents/receipt`, body: { post: true, lines: [{ itemId: "bean", quantity: "46", price: "14.5", amount: "667", vatRate: "18" }, { itemId: "sugar", quantity: "100", price: "1.15", amount: "115", vatRate: "18" }] } })!.body as { data: { document: { eqaime: object } } }).data.document
    respond = (call) => (call.url === `${STOCK}/documents/receipt/d1` ? ok({ document: { ...made, eqaime: { ...made.eqaime, cancelled: true } }, legalEntities: [FIRM], mayWrite: true }) : answer(call))
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "d1" }))
    expect(text("eqaime-cancelled")).toContain("Sənəd dəyişməyib")
    expect(text("eqaime-difference")).toContain("Qəhvə dənəli 1 kq: qaimədə 48, gəldi 46 ədəd")
    expect(text("eqaime-outside")).toContain("Çatdırılma xidməti")
    await act(async () => root.unmount())
    root = createRoot(container)
    const summary = {
      today: "2026-12-24", eqaime: { missing: 0, late: 0, withNumber: 3 }, money: { bank: "0.00", cash: "0.00" }, month: { bought: "0.00", sold: "0.00", vat: "0.00", documents: 0 }, debt: { total: "0.00", invoices: 0 }, waiting: 0,
      cancelled: { count: 1, first: [{ documentId: "d1", number: "NT00-000003", serial: "MT261200004518", supplier: "Kofe İdxal MMC" }] },
      rules: { organization: { count: 1, name: "NT", ready: true }, valuation: "fifo", vatPayer: true, accounts: 5, opening: true, costFrom: "2026-01-01" },
    }
    respond = (call) => (call.url.startsWith(`${BOOKS}/summary`) ? ok({ summary }) : null)
    await show(createElement(AccountingPanel, {}))
    expect(text("panel-cancelled")).toContain("1 qaimə ləğv edilib, malı isə anbardadır")
    expect(at("panel-cancelled").querySelector("a")!.getAttribute("href")).toBe("/warehouse/receipts/d1")
  })

  it("u3-E-12: in «Maliyyə» an incoming invoice with goods is received by one press, and a received one opens its document", async () => {
    const shown = (more: object) => createElement(EQaimeReceiptCell, { row: { id: "q1", direction: "inbox", kind: "defaultInvoice", status: "approved", receipt: null, goods: true, ...more } as unknown as EQaimeRow & { goods: boolean } })
    await show(shown({}))
    expect(at("receipt-make").getAttribute("href")).toBe("/warehouse/eqaime/q1")
    for (const more of [{ goods: false }, { status: "cancelled" }, { kind: "advanceInvoice" }, { direction: "outbox" }]) {
      await show(shown(more))
      expect(find("receipt-make"), JSON.stringify(more)).toBeNull()
    }
    await show(shown({ receipt: { id: "d1", number: "NT00-000003" } }))
    expect([at("receipt-open").getAttribute("href"), text("receipt-open")]).toEqual(["/warehouse/receipts/d1", "Anbarda: NT00-000003"])
  })
})

describe("the lines of an invoice as the books take them", () => {
  it("u3-E-12b: goods and what is named beside them are the invoice's total to the kopeck, whatever the portal's places are", () => {
    const odd = [
      { name: "A", quantity: "1000", cost: "222.711876", vat18: "222.711876" }, { name: "B", quantity: "7", cost: "33.333333", vat18: "33.333333", excise: "4.115" },
      { name: "C", quantity: "3", cost: "0.335", vatFree: "0.335", roadTax: "1.5" }, { name: "D", quantity: null, cost: "50", vat18: "50", productType: "service" },
    ]
    const total = 222.711876 * 1.18 + 33.333333 * 1.18 + 4.115 + 0.335 + 1.5 + 59
    const lines = linesOfInvoice(odd)
    for (const answers of [[], [{ line: 1, itemId: "a", factor: "1" }], [{ line: 1, itemId: "a", factor: "1" }, { line: 2, itemId: "b", factor: "0.7" }, { line: 3, itemId: null, factor: "1" }]]) {
      const cents = [...expectedLines(lines, answers), ...outsideLines({ items: odd, totalAmount: total }, lines, answers)].reduce((sum, one) => sum + toUnits(one.total, 2), 0n)
      expect(fromUnits(cents, 2)).toBe(invoiceTotal(total))
    }
    expect(lines[3]).toMatchObject({ service: true, quantity: "1.000", total: "59.00" })
  })

  it("u3-E-12v: which invoices are received at all", () => {
    const of = (more: object) => receiptRefusalOf({ direction: "inbox", kind: "defaultInvoice", status: "approved", ...more })
    expect([of({}), of({ status: "onApproval" }), of({ status: "cancelled" }), of({ kind: "advanceInvoice" }), of({ kind: "returnInvoice" }), of({ direction: "outbox" })]).toEqual([null, null, "cancelled", "advance", "return", "outgoing"])
  })
})
