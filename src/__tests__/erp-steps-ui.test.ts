// @vitest-environment jsdom
/**
 * The warehouse as its people see it (the owner's mock-up docs/mockups/erp-ux): the panel with what waits for a person, a
 * document in three steps, the same document as text and as the accountant's sheet. The rules of a document are proved
 * on the sheet (erp-receipts-ui, erp-sales-ui) and on Postgres; here — that the simple look asks, says and sends the same.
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

import { AccountingPanel } from "@/components/erp/accounting-panel"
import { PartnersPage, PlacesPage } from "@/components/erp/directory-cards"
import { DocumentsPage } from "@/components/erp/documents-feed"
import { EqaimePage } from "@/components/erp/eqaime-queue"
import { GUIDES } from "@/components/erp/screen-guide"
import { StockPage } from "@/components/erp/stock-cards"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { WarehousePanel } from "@/components/erp/warehouse-panel"
import { commandsOf, type DocumentKind } from "@/lib/erp/documents"
import { afterLine, hueOf, initialsOf, movesByDay, plainQuantity, weekOf, type DayCount } from "@/lib/erp/warehouse-work"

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
const ENTITIES = [{ id: "ld", name: "LD TEST MMC" }]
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

describe("a receipt in three steps", () => {
  it("from whom and where, the goods pressed, is it right — and what is sent is the document itself", async () => {
    respond = (call) => (call.method === "POST" && call.url === `${API}/documents/receipt` ? ok({ document: card("posted") }, 201) : around("receipt")(call))
    await show(page("new"))
    // The person's main warehouse is chosen; the supplier is asked, and said at its place only after the press.
    expect(at("warehouse-main").getAttribute("aria-pressed")).toBe("true")
    expect(text("party-supplier")).toContain("Son dəfə: 20 dekabr, 3 mal")
    expect(find("problem-counterpartyId-0")).toBeNull()
    await press("step-next")
    expect(text("problem-counterpartyId-0")).toBe("Kontragenti seçin")
    await press("party-supplier")
    await press("step-next")

    expect(new URL(`http://x${calls.filter((one) => one.url.includes("/goods?")).at(-1)!.url}`).searchParams.get("counterparty")).toBe("supplier")
    expect(text("goods-bean")).toContain("14,20 ₼")
    await press("goods-bean")
    expect(at("goods-bean").getAttribute("aria-pressed")).toBe("true")
    expect([at<HTMLInputElement>("line-quantity-1").value, at<HTMLInputElement>("line-price-1").value]).toEqual(["1", "14,20"])
    await press("line-quantity-1-more")
    expect(at<HTMLInputElement>("line-quantity-1").value).toBe("2")
    await type("line-quantity-1", "20")
    // The sheet beside and the warehouse after it follow what is pressed.
    expect(text("document-paper")).toContain("Kofe İdxal MMC")
    expect(text("paper-totals")).toBe("ƏDV-siz284,00ƏDV51,12Cəmi335,12 ₼")
    expect(text("stock-change")).toContain("75 → 95")
    // An item whose card has no purchase price waits for the person.
    await press("goods-tea")
    await press("step-next")
    expect(text("problem-price-2")).toBe("Qiyməti yazın: sıfırdan az olmayan rəqəm")
    await press("line-remove-2")
    await press("step-next")

    expect(text("fact-counterparty")).toContain("Kofe İdxal MMC")
    expect(text("fact-contract")).toContain("Müqaviləsiz")
    expect(text("fact-goods")).toContain("Qəhvə dənəli 1 kq, 20 ədəd")
    expect(text("step-post")).toContain("Keçir · 335,12 ₼")
    await press("step-post")
    const sent = calls.find((one) => one.method === "POST")!.body as Record<string, unknown>
    expect(sent).toMatchObject({ post: true, legalEntityId: "ld", counterpartyId: "supplier", contractId: "none", warehouseId: "main", operation: "goods", priceMode: "on_top", incomingNumber: "", lines: [{ itemId: "bean", quantity: "20", price: "14,20", vatRate: "18" }] })
    expect(nav.replaced).toEqual(["/warehouse/receipts/d1"])
    // Its own page says it is done.
    expect(text("document-done")).toContain("Mal anbardadır")
  })

  it("nothing is posted without goods; «Qaralama saxla» writes the document and leads to the panel", async () => {
    respond = (call) => (call.method === "POST" ? ok({ document: card("draft") }, 201) : around("receipt")(call))
    await show(page("new"))
    await press("party-supplier")
    await press("step-next")
    await press("step-next")
    expect(text("problem-goods")).toBe("Heç olmasa bir mala və ya xidmətə basın")
    await press("goods-bean")
    await press("step-next")
    await press("step-draft")
    expect(calls.find((one) => one.method === "POST")!.body).not.toHaveProperty("post")
    expect(nav.pushed).toEqual(["/warehouse"])
  })

  it("what only the accountant needs stands in one line; the number of the e-qaimə is checked where it is asked", async () => {
    respond = around("receipt")
    await show(page("new"))
    await press("party-supplier")
    await press("step-next")
    await press("goods-bean")
    await press("step-next")
    expect(find("document-date")).toBeNull()
    await press("for-accountant")
    expect(at<HTMLInputElement>("document-date").value).toBe("2026-12-23T11:08")
    for (const id of ["document-number", "document-organization", "document-comment", "document-original"]) expect(find(id), id).toBeTruthy()
    await act(async () => at("fact-eqaime").querySelector("button")!.click())
    await type("document-incoming-number", "MT12")
    await press("step-post")
    expect(text("problem-incomingNumber-0")).toBe("«MT» və on iki rəqəm, ya da boş saxlayın")
    expect(calls.some((one) => one.method === "POST")).toBe(false)
  })

  it("the quantity reached by Tab is chosen whole, so what is typed takes its place and is not added to it", async () => {
    respond = (call) => call.url === `${API}/documents/receipt/d1` ? ok({ document: card("draft", "receipt", { lines: [{ ...LINE, quantity: "100.500" }] }), legalEntities: ENTITIES }) : around("receipt")(call)
    await show(page("d1"))
    if (!find("line-quantity-1")) await press("step-goods")
    const field = at<HTMLInputElement>("line-quantity-1")
    expect(field.value).toBe("100,5")
    await act(async () => field.focus())
    expect(field.value).toBe("100,500")
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length])
  })

  it("the sheet of the accountant holds what was pressed in the steps, and is remembered", async () => {
    respond = around("receipt")
    await show(page("new"))
    await press("party-supplier")
    await press("step-next")
    await press("goods-bean")
    await press("look-sheet")
    expect(at<HTMLInputElement>("document-counterparty").value).toBe("Kofe İdxal MMC")
    expect(at<HTMLInputElement>("line-quantity-1").value).toBe("1")
    expect(find("command-postAndClose")).toBeTruthy()
    expect(window.localStorage.getItem("ld-erp-look")).toBe("sheet")
    // Back — to the step that was left, with what was pressed there.
    await press("look-simple")
    expect(at("step-goods").getAttribute("aria-current")).toBe("step")
    expect(at("goods-bean").getAttribute("aria-pressed")).toBe("true")
  })
})

describe("a sale in three steps", () => {
  it("does not let out more than there is, says how much is missing and offers what is there", async () => {
    respond = (call) => (call.method === "POST" ? ok({ document: card("posted", "sale") }, 201) : around("sale")(call))
    await show(page("new", "sale"))
    expect(text("party-supplier")).toContain("383,50 ₼")
    await press("party-supplier")
    await press("step-next")
    expect(text("goods-bean")).toContain("anbarda 75 ədəd")
    expect(text("goods-tea")).toContain("anbarda yoxdur")
    await press("goods-bean")
    await type("line-quantity-1", "500")
    expect(text("line-short-1")).toContain("Anbarda 75 ədəd var, 425 çatmır.")
    await press("step-next")
    expect(find("goods-cards")).toBeTruthy()
    await press("line-take-there-1")
    expect(find("line-short-1")).toBeNull()
    expect(text("stock-change")).toContain("75 → 0")
    await press("step-next")
    await press("step-post")
    expect(calls.find((one) => one.method === "POST")!.body).toMatchObject({ post: true, lines: [{ itemId: "bean", quantity: "75" }] })
  })

  it("a posted sale being corrected may take what it already took: its own goods are counted back", async () => {
    respond = (call) => (call.url === `${API}/documents/sale/d1` ? ok({ document: card("posted", "sale"), legalEntities: ENTITIES, mayWrite: true }) : around("sale")(call))
    await show(page("d1", "sale"))
    await press("document-edit")
    await press("step-goods")
    // 75 are left after this sale of 20: up to 95 may go.
    await type("line-quantity-1", "95")
    expect(find("line-short-1")).toBeNull()
    await type("line-quantity-1", "96")
    expect(text("line-short-1")).toContain("Anbarda 95 ədəd var, 1 çatmır.")
    // A posted document has no draft.
    await press("line-take-there-1")
    await press("step-next")
    expect(find("step-draft")).toBeNull()
  })

  it("made from a CRM invoice it opens filled, on the last step, with what the two totals differ by", async () => {
    nav.query = "invoice=inv1"
    const invoice = { id: "inv1", number: "INV-1", date: "2026-12-20", total: "400.00", currency: "AZN", counterpartyId: "supplier", counterpartyName: "Kofe İdxal MMC" }
    respond = (call) => (call.url === `${API}/documents/sale/new?invoice=inv1`
      ? ok({ document: { ...FRESH, counterpartyId: "supplier", counterpartyName: "Kofe İdxal MMC", invoice, lines: [{ itemId: "bean", itemName: "Qəhvə dənəli 1 kq", unit: "ədəd", quantity: "20.000", price: "14.20", vatRate: "18" }], left: [] }, legalEntities: ENTITIES, invoicesOpen: true })
      : around("sale")(call))
    await show(page("new", "sale"))
    expect(at("step-check").getAttribute("aria-current")).toBe("step")
    expect(text("fact-goods")).toContain("Qəhvə dənəli 1 kq, 20 ədəd")
    expect(text("invoice-difference")).toContain("64,88")
  })

  it("the server's refusal is said on the step, and the document stays as pressed", async () => {
    respond = (call) => (call.method === "POST"
      ? { status: 409, body: { code: "NEGATIVE_STOCK", item: "Qəhvə dənəli 1 kq", warehouse: "Əsas anbar", at: "2026-12-23T11:08:00", missing: "5.000" } }
      : around("sale")(call))
    await show(page("new", "sale"))
    await press("party-supplier")
    await press("step-next")
    await press("goods-bean")
    await press("step-next")
    await press("step-post")
    expect(text("document-failed")).toContain("Qəhvə dənəli 1 kq")
    expect(text("fact-goods")).toContain("Qəhvə dənəli 1 kq, 1 ədəd")
  })
})

/** A document of a kind without a counterparty, as the server answers it. */
const own = (kind: DocumentKind, state: "draft" | "posted", more: Record<string, unknown> = {}) => ({ ...card(state), kind, operation: null, counterpartyId: null, counterpartyName: "", commands: commandsOf(state, kind), basedOn: [], basis: "", ...more })
const sent = (method = "POST") => calls.filter((one) => one.method === method).at(-1)?.body

describe("the documents of the company's own accord", () => {
  it("a transfer asks from where and to where; with two warehouses the second is said at once; no prices anywhere", async () => {
    respond = (call) => (call.method === "POST" ? ok({ document: own("transfer", "posted", { toWarehouseId: "shop", toWarehouseName: "Mağaza anbarı" }) }, 201) : around("transfer")(call))
    await show(page("new", "transfer"))
    expect(at("step-who").getAttribute("aria-current")).toBe("step")
    expect(find("usual-parties")).toBeNull()
    expect([...container.querySelectorAll('[data-testid^="to-warehouse-"][aria-pressed]')].map((one) => [one.getAttribute("data-testid"), one.getAttribute("aria-pressed")])).toEqual([["to-warehouse-shop", "true"]])
    // The goods cannot go to the warehouse they leave.
    await press("warehouse-shop")
    expect(at("to-warehouse-main").getAttribute("aria-pressed")).toBe("true")
    await press("warehouse-main")
    await press("step-next")
    expect(text("goods-bean")).toContain("anbarda 75 ədəd")
    await press("goods-bean")
    expect(find("line-price-1")).toBeNull()
    expect(text("document-paper")).toContain("Əsas anbar → Mağaza anbarı")
    expect(find("paper-totals")).toBeNull()
    await press("step-next")
    expect(text("fact-way")).toContain("Əsas anbar → Mağaza anbarı")
    expect([find("fact-eqaime"), find("price-mode-on_top")]).toEqual([null, null])
    expect(text("step-post").trim()).toBe("Keçir")
    await press("step-post")
    expect(sent()).toMatchObject({ warehouseId: "main", toWarehouseId: "shop", post: true, lines: [{ itemId: "bean", quantity: "1" }] })
    expect(Object.keys((sent() as { lines: object[] }).lines[0])).toEqual(["itemId", "quantity"])
  })

  it("a write-off starts from where and why, though the warehouse is known; the word goes to «Əsas», and may stay empty", async () => {
    respond = (call) => (call.method === "POST" ? ok({ document: own("writeoff", "posted", { basis: "Sınıb" }) }, 201) : around("writeoff")(call))
    await show(page("new", "writeoff"))
    expect(at("step-who").getAttribute("aria-current")).toBe("step")
    await press("reason-one")
    expect(at<HTMLInputElement>("own-reason").value).toBe("Xarab olub")
    await press("reason-one")
    expect(at<HTMLInputElement>("own-reason").value).toBe("")
    await type("own-reason", "Sınıb")
    expect(at("reason-three").getAttribute("aria-pressed")).toBe("true")
    await press("step-next")
    await press("goods-bean")
    await type("line-quantity-1", "80")
    expect(text("line-short-1")).toContain("5 çatmır")
    await press("line-take-there-1")
    await press("step-next")
    expect(text("fact-reason")).toContain("Sınıb")
    await press("step-post")
    expect(sent()).toMatchObject({ basis: "Sınıb", comment: "", post: true })
    expect(text("document-basis")).toContain("Sınıb")
    expect(text("document-goods")).toContain("−20 ədəd")
  })

  it("«Özümüzə götür» has no «Əsas»: what the goods are for is its comment", async () => {
    respond = (call) => (call.method === "POST" ? ok({ document: own("requisition", "posted", { comment: "Ofis üçün" }) }, 201) : around("requisition")(call))
    await show(page("new", "requisition"))
    await press("reason-one")
    await press("step-next")
    await press("goods-bean")
    await press("step-next")
    await press("for-accountant")
    // Asked once: the comment does not stand a second time among the accountant's fields.
    expect(find("document-comment")).toBeNull()
    expect(find("document-cost-accounts")).toBeTruthy()
    await press("step-post")
    expect(sent()).toMatchObject({ comment: "Ofis üçün", post: true })
    expect(sent()).not.toHaveProperty("basis")
  })

  it("a surplus may have a price and does without it", async () => {
    respond = (call) => (call.method === "POST" ? ok({ document: own("surplus", "posted") }, 201) : around("surplus")(call))
    await show(page("new", "surplus"))
    await press("step-next")
    await press("goods-tea")
    expect(at<HTMLInputElement>("line-price-1").value).toBe("")
    await press("step-next")
    expect(at("step-check").getAttribute("aria-current")).toBe("step")
    await press("step-post")
    expect(sent()).toMatchObject({ post: true, lines: [{ itemId: "tea", quantity: "1" }] })
  })
})

const SHELF = [["bean", "Qəhvə dənəli 1 kq", "ədəd", "6.000"], ["sugar", "Şəkər tozu", "kq", "45.500"], ["honey", "Bal", "kq", "3.000"]].map(([itemId, itemName, unit, quantity]) => ({ itemId, itemName, unit, quantity }))
const counted = (itemId: string, quantity: string, accounted: string, itemName = SHELF.find((one) => one.itemId === itemId)?.itemName ?? itemId) => ({ ...LINE, itemId, itemName, unit: "ədəd", quantity, accounted, price: "0.00", amount: "0.00", vat: "0.0000", total: "0.00" })
const count = (state: "draft" | "posted", more: Record<string, unknown> = {}) => own("stocktaking", state, { warehouseId: "shop", warehouseName: "Mağaza anbarı", responsible: "Nigar Səfərova", basedOn: ["surplus", "writeoff"], lines: [], ...more })
const atShelf = (call: Call) => (call.url.startsWith(`${API}/documents/stocktaking/fill?`) ? ok({ lines: SHELF }) : null)

describe("the shelf counted", () => {
  it("the warehouse is chosen and the draft is written at once; the goods wait as cards", async () => {
    respond = (call) => (call.method === "POST" ? ok({ document: count("draft") }, 201) : atShelf(call) ?? around("stocktaking")(call))
    await show(page("new", "stocktaking"))
    await press("warehouse-main")
    expect(at<HTMLInputElement>("document-responsible").value).toBe("Nigar Səfərova")
    await press("count-begin")
    expect(sent()).toMatchObject({ warehouseId: "main", responsible: "Nigar Səfərova", lines: [] })
    expect(sent()).not.toHaveProperty("post")
    expect(at("count-ring").getAttribute("aria-label")).toBe("0 / 3")
    expect(text("shelf-bean")).toContain("Proqramda: 6 ədəd")
    // Nothing is counted yet: there is nothing to finish.
    expect([find("count-finish"), find("count-finish-part"), find("count-rest")]).toEqual([null, null, null])
  })

  it("«Düz gəlir» in one press, a number otherwise; put off, it is kept with what is counted alone", async () => {
    respond = (call) => (call.method === "PATCH" ? ok({ document: count("draft", { updatedAt: "2026-12-23T08:00:00.000Z" }) }) : call.url === `${API}/documents/stocktaking/d1` ? ok({ document: count("draft"), legalEntities: ENTITIES }) : atShelf(call) ?? around("stocktaking")(call))
    await show(page("d1", "stocktaking"))
    await press("shelf-same-bean")
    await press("shelf-quantity-sugar-less")
    expect(at<HTMLInputElement>("shelf-quantity-sugar").value).toBe("44,5")
    expect(text("shelf-bean")).toContain("düz gəlir")
    expect(text("shelf-sugar")).toContain("1 kq çatmır")
    // The counted stay where they were: nothing moves under the finger.
    expect([...at("count-cards").querySelectorAll("article")].map((one) => one.getAttribute("data-testid"))).toEqual(["shelf-bean", "shelf-sugar", "shelf-honey"])
    expect([text("count-view-todo"), text("count-view-different"), text("count-view-all")]).toEqual(["Sayılmayıb · 1", "Fərqli · 1", "Hamısı · 3"])
    await press("count-view-todo")
    expect([...at("count-cards").querySelectorAll("article")].map((one) => one.getAttribute("data-testid"))).toEqual(["shelf-honey"])
    await press("count-later")
    expect(sent("PATCH")).toMatchObject({ updatedAt: "2026-12-23T07:08:00.000Z", lines: [{ itemId: "bean", quantity: "6", accounted: "6.000" }, { itemId: "sugar", quantity: "44,5", accounted: "45.500" }] })
    expect(sent("PATCH")).not.toHaveProperty("post")
    expect(nav.pushed).toEqual(["/warehouse"])
  })

  it("a count goes on from where it was put off; the rest is right in two presses, and the whole of it is posted", async () => {
    respond = (call) => (call.method === "PATCH" ? ok({ document: count("posted", { lines: [counted("bean", "4.000", "6.000")] }) })
      : call.url === `${API}/documents/stocktaking/d1` ? ok({ document: count("draft", { lines: [counted("bean", "4.000", "6.000")] }), legalEntities: ENTITIES })
        : call.url === `${API}/documents/stocktaking/d1/linked` ? ok({ linked: [] }) : atShelf(call) ?? around("stocktaking")(call))
    await show(page("d1", "stocktaking"))
    expect(at("count-ring").getAttribute("aria-label")).toBe("1 / 3")
    await press("count-rest")
    expect(text("count-rest-sure")).toContain("Sayılmamış 2 mal")
    await press("count-rest-yes")
    expect(text("count-said")).toContain("Hamısı sayılıb: düz 2, çatmır 1, artıq 0")
    // Finished far down a long shelf: the page comes back to its top, where «Fərqi bağlayaq» stands.
    const brought: string[] = []
    const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: -900 } as DOMRect)
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { brought.push(this.dataset.testid ?? "") }
    await press("count-finish")
    measured.mockRestore(); delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
    expect(brought).toContain("document-text")
    expect(sent("PATCH")).toMatchObject({ post: true, lines: [{ itemId: "bean", quantity: "4,000" }, { itemId: "sugar", quantity: "45,5" }, { itemId: "honey", quantity: "3" }] })
    // Written, it is not kept once more by the page that is left.
    expect(calls.filter((one) => one.method === "PATCH")).toHaveLength(1)
    expect(text("document-done")).toContain("Sayım bitdi")
  })

  it("a number that cannot be read is said and nothing is sent; what the books do not have there is found by its name", async () => {
    respond = (call) => (call.url === `${API}/documents/stocktaking/d1` && call.method === "GET" ? ok({ document: count("draft"), legalEntities: ENTITIES })
      : atShelf(call) ?? (call.url.startsWith(`${API}/documents/stocktaking/goods?`) ? ok({ items: [{ ...GOODS[1] }, { ...GOODS[0] }], total: 2, held: {}, guarded: false }) : around("stocktaking")(call)))
    await show(page("d1", "stocktaking"))
    await type("shelf-quantity-bean", "altı")
    await press("count-later")
    expect(text("count-unread")).toContain("Qəhvə dənəli 1 kq")
    expect([calls.filter((one) => one.method === "PATCH").length, nav.pushed]).toEqual([0, []])
    await type("shelf-quantity-bean", "")
    await type("count-search", "çay")
    await settle(300)
    await settle(5)
    // «Qəhvə» of the answer is on the shelf already: only the tea is offered.
    expect([...at("count-others").querySelectorAll("button")].map((one) => one.getAttribute("data-testid"))).toEqual(["count-other-tea"])
    await press("count-other-tea")
    expect(text("shelf-tea")).toContain("Proqramda: 0 ədəd")
    expect(text("shelf-tea")).toContain("1 ədəd artıq")
  })

  it("the written count says the difference and closes each side once", async () => {
    const lines = [counted("honey", "3.000", "3.000"), counted("bean", "4.000", "6.000"), counted("sugar", "46.000", "45.500")]
    respond = (call) => (call.method === "POST" ? ok({ document: { ...own("writeoff", "draft"), id: "w1" } }, 201)
      : call.url === `${API}/documents/stocktaking/d1` ? ok({ document: count("posted", { lines }), legalEntities: ENTITIES })
        : call.url === `${API}/documents/stocktaking/d1/linked` ? ok({ linked: [{ kind: "surplus", id: "s1", number: "LD00-000002", date: "2026-12-23T12:00:00", state: "posted", total: "0.00", currency: "AZN", depth: 1, current: false }] }) : null)
    await show(page("d1", "stocktaking"))
    expect(text("close-writeoff")).toContain("Çatmır: Qəhvə dənəli 1 kq, 2 ədəd")
    expect(text("close-surplus")).toContain("LD00-000002")
    expect(find("make-surplus")).toBeNull()
    // What differs stands first.
    expect([...at("document-goods").querySelectorAll("li")].map((one) => /çatmır|artıq|düz gəlir/.exec(one.textContent ?? "")?.[0])).toEqual(["çatmır", "artıq", "düz gəlir"])
    await press("make-writeoff")
    expect([calls.at(-1)?.url, sent()]).toEqual([`${API}/documents/stocktaking/d1/based-on`, { kind: "writeoff" }])
    expect(nav.pushed).toEqual(["/warehouse/write-offs/w1"])
  })
})

describe("the stock as cards", () => {
  const PLACES = [{ id: "main", name: "Əsas anbar" }, { id: "shop", name: "Mağaza anbarı" }]
  const LIST = {
    items: [{ id: "bean", name: "Qəhvə dənəli 1 kq", unit: "ədəd", total: "101.000", places: [{ warehouseId: "main", quantity: "95.000" }, { warehouseId: "shop", quantity: "6.000" }] }, { id: "sugar", name: "Şəkər tozu", unit: "kq", total: "-2.500", places: [{ warehouseId: "main", quantity: "-2.500" }] }],
    more: false, counts: { there: 2, negative: 1, gone: 4 }, folders: [{ id: "f1", name: "Qəhvə", count: 1 }], warehouses: PLACES, mayWrite: true,
  }
  const move = (documentId: string, kind: DocumentKind, change: string, more: object = {}) => ({ documentId, kind, number: "LD00-000001", date: "2026-12-20T11:40:00", counterpartyName: "", warehouseName: "Əsas anbar", toWarehouseName: "", change, moved: "0.000", ...more })
  const STORY = {
    id: "bean", name: "Qəhvə dənəli 1 kq", unit: "ədəd", article: "QH-001", places: LIST.items[0].places, salePrice: "19.90", purchasePrice: "", more: false,
    moves: [move("m1", "sale", "-8.000", { counterpartyName: "Dəniz Otel MMC" }), move("m2", "transfer", "0.000", { moved: "6.000", toWarehouseName: "Mağaza anbarı" }), move("m3", "receipt", "20.000", { counterpartyName: "Kofe İdxal MMC" })],
  }
  const answers = (call: Call) => (call.url.startsWith(`${API}/stock/list?`) ? ok(LIST) : call.url.startsWith(`${API}/stock/items/`) ? ok({ item: { ...STORY, id: call.url.split("/").at(-1)!.split("?")[0] } }) : null)

  it("each item with what every warehouse holds; the first tells its story beside", async () => {
    respond = answers
    await show(createElement(StockPage, { filter: createElement("i", { "data-testid": "the-filter" }) }))
    expect(find("the-filter")).toBeTruthy()
    expect(text("stock-bean")).toContain("101")
    expect(text("stock-bean")).toContain("Əsas anbar 95")
    expect(text("stock-sugar")).toContain("mənfidir")
    expect(["stock-all", "stock-folder-f1", "stock-negative", "stock-gone"].map(text)).toEqual(["Hamısı · 2", "Qəhvə · 1", "Mənfi · 1", "Bitib · 4"])
    expect([...at("story-moves").querySelectorAll("li")].map((one) => one.lastElementChild?.textContent)).toEqual(["−8", "6", "+20"])
    expect(text("story-moves")).toContain("Satıldı: Dəniz Otel MMC")
    expect(text("story-moves")).toContain("Əsas anbar → Mağaza anbarı")
    // A person who does not see purchase prices is not told that there is one.
    expect(text("story-prices")).toBe("QH-001satış 19,90 ₼")
    expect([...at("story-jobs").querySelectorAll("a")].map((one) => one.getAttribute("href"))).toEqual(["/warehouse/receipts/new?item=bean", "/warehouse/sales/new?item=bean", "/warehouse/transfers/new?item=bean"])
  })

  it("a folder, a warehouse and the organization narrow it; the program's report is the other look", async () => {
    nav.query = "organization=ld"
    respond = (call) => answers(call) ?? (call.url === `${API}/reports/stock` ? ok({ period: { from: null, to: "2026-12-23" } }) : call.url === `${API}/warehouses` ? ok({ warehouses: WAREHOUSES, mainId: "main", mayWrite: true }) : null)
    await show(createElement(StockPage))
    await press("stock-folder-f1")
    await press("stock-place-shop")
    const asked = (part: string) => new URL(`http://x${calls.filter((one) => one.url.includes(part)).at(-1)!.url}`).searchParams
    expect(Object.fromEntries(asked("/stock/list?"))).toEqual({ view: "there", folder: "f1", warehouse: "shop", organization: "ld" })
    expect(Object.fromEntries(asked("/stock/items/"))).toEqual({ warehouse: "shop", organization: "ld" })
    await press("stock-gone")
    expect(asked("/stock/list?").get("view")).toBe("gone")
    await press("stock-print")
    expect(find("report-form")).toBeTruthy()
    expect(window.localStorage.getItem("ld-erp-look")).toBe("sheet")
  })
})

describe("a written document", () => {
  const open = (state: "draft" | "posted" | "marked", kind: "receipt" | "sale" = "receipt", more: Record<string, unknown> = {}) => (call: Call) =>
    (call.url.startsWith(`${API}/documents/${kind}/d1`) ? ok({ document: card(state, kind, more), legalEntities: ENTITIES, mayWrite: true }) : around(kind)(call))

  it("is text: what happened, the goods, what is made on its basis; the other commands stand under «Daha çox»", async () => {
    respond = open("posted")
    await show(page("d1"))
    expect(text("document-said")).toBe("Kofe İdxal MMC: 1 mal gəldi")
    expect(text("document-state")).toBe("Keçirilib")
    expect(text("document-goods")).toContain("+20 ədəd")
    expect([text("based-on-transfer"), text("based-on-sale")].map((one) => one!.startsWith("Başqa anbara göndər") || one!.startsWith("Bu malı sat"))).toEqual([true, true])
    // The VAT of this receipt may be left out of the offsets: the decision is made from here (card 040a).
    expect(at("based-on-vat_writeoff").getAttribute("href")).toBe("/accounting/vat/writeoff/new?source=d1")
    expect(find("command-unpost")).toBeNull()
    await press("document-more")
    for (const command of ["unpost", "mark", "linked"]) expect(find(`command-${command}`), command).toBeTruthy()
    await press("command-unpost")
    expect(calls.some((one) => one.method === "POST" && one.url === `${API}/documents/receipt/d1/unpost`)).toBe(true)
  })

  it("asks for the number of the e-qaimə and sends it alone changed", async () => {
    respond = (call) => (call.method === "PATCH" ? ok({ document: card("posted", "sale", { incomingNumber: "MT261200000085" }) }) : open("posted", "sale")(call))
    await show(page("d1", "sale"))
    expect(text("document-said")).toBe("Kofe İdxal MMC: 1 mal satıldı")
    await press("write-eqaime")
    await press("eqaime-save")
    expect(text("problem-eqaime")).toBe("«MT» və on iki rəqəm, ya da boş saxlayın")
    expect(calls.some((one) => one.method === "PATCH")).toBe(false)
    await type("document-incoming-number", "mt 2612 0000 0085")
    await press("eqaime-save")
    expect(calls.find((one) => one.method === "PATCH")!.body).toMatchObject({ incomingNumber: "MT261200000085", counterpartyId: "supplier", lines: [{ itemId: "bean" }] })
    expect(find("needs-eqaime")).toBeNull()
  })

  it("a draft opens where it was left, a marked one is struck through, a reader has only the text", async () => {
    respond = open("draft")
    await show(page("d1"))
    expect(at("step-check").getAttribute("aria-current")).toBe("step")
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = open("marked")
    await show(page("d1"))
    expect(at("document-said").className).toContain("line-through")
    expect(find("document-edit")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = open("draft", "receipt", { commands: [] })
    await show(page("d1"))
    expect(find("document-by-steps")).toBeNull()
    expect(text("document-goods")).toContain("20 ədəd")
    expect(find("document-edit")).toBeNull()
  })
})

const GLANCE = { id: "d1", kind: "sale", number: "LD00-000036", date: "2026-12-22T16:20:00", state: "posted", counterpartyName: "Dəniz Otel MMC", warehouseName: "Əsas anbar", toWarehouseName: "", items: ["Qəhvə dənəli 1 kq"], count: 2, total: "279.90", needsEqaime: true }
const SUMMARY = {
  today: "2026-12-23", warehouses: [{ id: "main", name: "Əsas anbar", items: 10, negative: 0 }, { id: "shop", name: "Mağaza anbarı", items: 8, negative: 1 }], items: 10, negative: 1,
  days: [
    { day: "2026-12-23", kind: "receipt", warehouseId: "main", toWarehouseId: null, count: 2 }, { day: "2026-12-22", kind: "sale", warehouseId: "main", toWarehouseId: null, count: 1 },
    { day: "2026-12-22", kind: "transfer", warehouseId: "main", toWarehouseId: "shop", count: 1 },
  ],
  eqaime: { missing: 5, withNumber: 3, late: 2, lateNames: ["Dəniz Otel MMC"] }, start: null,
  drafts: { count: 1, first: [{ ...GLANCE, id: "d9", kind: "receipt", state: "draft", counterpartyName: "Ərzaq Baza MMC", count: 2, needsEqaime: false }] },
  recent: [GLANCE], mayWrite: true,
}

describe("the panel", () => {
  it("counts what is there and what moved, says what waits, and a warehouse narrows it", async () => {
    respond = (call) => (call.url === `${API}/summary` ? ok(SUMMARY) : call.url.startsWith(`${API}/documents?`) ? ok({ documents: [], counts: {}, more: false, mayWrite: true }) : null)
    await show(createElement(WarehousePanel))
    expect(text("figure-items")).toContain("10növ mal anbardadır")
    expect(text("figure-in")).toContain("2dəfə mal gəlib")
    // A transfer is not a leaving for the whole company.
    expect(text("figure-out")).toContain("1dəfə mal gedib")
    expect(text("figure-eqaime")).toContain("5sənəd e-qaimə nömrəsi gözləyir")
    expect(text("waiting-eqaime")).toContain("2 sənədin e-qaimə nömrəsi gecikir")
    expect(text("waiting-negative")).toContain("1 yerdə qalıq mənfidir")
    expect(text("waiting-draft-d9")).toContain("Qaralama. Ərzaq Baza MMC: 2 mal gəldi")
    expect(at("panel-receive").getAttribute("href")).toBe("/warehouse/receipts/new")
    expect(text("panel-latest")).toContain("Dəniz Otel MMC: 2 mal satıldı")
    await press("place-main")
    expect(text("figure-out")).toContain("2dəfə mal gedib")
    await press("place-shop")
    expect(text("figure-in")).toContain("1dəfə mal gəlib")
    await press("day-2026-12-22")
    expect(calls.at(-1)!.url).toBe(`${API}/documents?warehouse=shop&day=2026-12-22`)
    expect(text("latest-none")).toBe("Bu gün sənəd olmayıb.")
  })

  it("nothing waits — it says so; who only reads is led to the lists", async () => {
    respond = (call) => (call.url === `${API}/summary` ? ok({ ...SUMMARY, negative: 0, eqaime: { missing: 0, withNumber: 0, late: 0, lateNames: [] }, drafts: { count: 0, first: [] }, recent: [], mayWrite: false }) : null)
    await show(createElement(WarehousePanel), "ru")
    expect(text("waiting-none")).toBe("Всё в порядке")
    expect(["eqaime", "negative", "drafts"].every((one) => find(`fine-${one}`))).toBe(true)
    expect(at("panel-receive").getAttribute("href")).toBe("/warehouse/receipts")
    expect(text("latest-none")).toBe("Документов ещё нет. Первый — «Принять товар».")
  })

  it("finds an item and shows where it is", async () => {
    respond = (call) => (call.url === `${API}/summary` ? ok(SUMMARY) : call.url === `${API}/stock?search=q%C9%99hv%C9%99` ? ok({ items: [{ id: "bean", name: "Qəhvə dənəli 1 kq", unit: "ədəd", places: [{ warehouseId: "main", quantity: "95.000" }] }] }) : null)
    await show(createElement(WarehousePanel))
    await type("panel-search", "qəhvə")
    await settle(300)
    expect(text("panel-found")).toContain("Əsas anbar 95 ədəd")
    expect(at("panel-found").querySelector('a[href="/warehouse/sales/new?item=bean"]')).toBeTruthy()
  })
})

describe("all documents", () => {
  it("stand on shelves with their numbers; a day narrows the feed", async () => {
    nav.query = "shelf=eqaime&day=2026-12-22"
    respond = (call) => (call.url.startsWith(`${API}/documents?`) ? ok({ documents: [GLANCE], counts: { all: 13, in: 6, out: 7, eqaime: 2, draft: 1 }, more: false, mayWrite: true }) : null)
    await show(createElement(DocumentsPage))
    expect(calls[0].url).toBe(`${API}/documents?shelf=eqaime&day=2026-12-22`)
    expect(["all", "in", "out", "eqaime", "draft"].map((one) => text(`shelf-${one}`))).toEqual(["13Hamısı", "6Gəldi", "7Getdi", "2E-qaimə gözləyir", "1Qaralama"])
    expect(at("shelf-eqaime").getAttribute("aria-pressed")).toBe("true")
    expect(text("documents-feed")).toContain("e-qaimə yoxdur")
    await press("shelf-in")
    expect(nav.replaced).toEqual(["/warehouse/documents?shelf=in&day=2026-12-22"])
  })

  it("of one organization, when the filter over them has named it; the shelves and the day keep it", async () => {
    nav.query = "shelf=eqaime&day=2026-12-22&organization=ld"
    respond = (call) => (call.url.startsWith(`${API}/documents?`) ? ok({ documents: [GLANCE], counts: { all: 1, in: 0, out: 1, eqaime: 1, draft: 0 }, more: false, mayWrite: false }) : null)
    await show(createElement(DocumentsPage, { filter: createElement("i", { "data-testid": "the-filter" }) }))
    expect(find("the-filter")).toBeTruthy()
    expect(calls[0].url).toBe(`${API}/documents?shelf=eqaime&day=2026-12-22&organization=ld`)
    await press("shelf-all")
    await press("feed-day")
    expect(nav.replaced).toEqual(["/warehouse/documents?shelf=all&day=2026-12-22&organization=ld", "/warehouse/documents?shelf=eqaime&organization=ld"])
  })
})

const BOOKS = "/api/v1/accounting"
const links = (id: string) => [...at(id).querySelectorAll("a")].map((one) => one.getAttribute("href"))

describe("the warehouses as cards", () => {
  const PLACE = { id: "main", code: "00-000001", name: "Əsas anbar", comment: "Bakı, Nizami küç. 45", responsible: "Rauf Qasımov", since: "2026-09-04", items: 10, negative: 0, folders: [{ id: "f1", name: "Qəhvə", count: 7 }, { id: "", name: "", count: 3 }], counted: "2026-11-30", counting: null }
  const SHOP = { ...PLACE, id: "shop", code: "00-000002", name: "Mağaza anbarı", responsible: null, since: null, items: 8, negative: 2, counted: null, counting: "count-1" }
  const answers = (call: Call) => (call.url === `${API}/places` ? ok({ places: [PLACE, SHOP], mainId: "main", mayWrite: true }) : null)

  it("say who is in charge, what lies there and when it was counted; each leads to its count and its goods", async () => {
    respond = answers
    await show(createElement(PlacesPage))
    expect(text("place-card-main")).toContain("Rauf Qasımovcavabdehdir, 4 sentyabr tarixindən")
    expect(text("place-card-main")).toContain("10 malSayılıb: 30 noyabr")
    expect(text("place-card-main")).toContain("Qəhvə 7Qrupsuz 3")
    expect(text("place-mine")).toContain("mənim anbarım")
    expect(find("make-mine-main")).toBeNull()
    expect(links("place-card-main")).toEqual(["/warehouse/warehouses/main", "/warehouse/stocktakings/new?warehouse=main", "/warehouse/reports/stock?warehouse=main"])
    // A count under way is gone on with, not begun again.
    expect(text("place-card-shop")).toContain("Cavabdeh yoxdur")
    expect(text("place-card-shop")).toContain("Sayım gedir")
    expect(links("place-card-shop")).toEqual(["/warehouse/warehouses/shop", "/warehouse/reports/negative", "/warehouse/stocktakings/count-1", "/warehouse/reports/stock?warehouse=shop"])
  })

  it("the person in charge is changed on the card: only the name goes, over the version just read", async () => {
    respond = (call) => answers(call) ?? (call.url === `${API}/warehouses/shop` ? ok({ warehouse: { id: "shop", name: "Mağaza anbarı", updatedAt: "2026-12-23T07:08:00.000Z" } }) : call.url === `${API}/warehouses/shop/main` ? ok({}) : null)
    await show(createElement(PlacesPage))
    await press("change-person-shop")
    await type("person-shop", "Nigar Səfərova")
    await press("person-save-shop")
    expect(calls.filter((one) => one.method === "PATCH")).toEqual([{ method: "PATCH", url: `${API}/warehouses/shop`, body: { responsible: "Nigar Səfərova", updatedAt: "2026-12-23T07:08:00.000Z" } }])
    expect(find("person-shop")).toBeNull()
    await press("make-mine-shop")
    expect(calls.filter((one) => one.url === `${API}/places`)).toHaveLength(3)
  })

  it("who only reads is offered no change; the list of the program is the other look", async () => {
    respond = (call) => (call.url === `${API}/places` ? ok({ places: [PLACE], mainId: null, mayWrite: false }) : call.url === `${API}/warehouses` ? ok({ warehouses: [{ ...WAREHOUSES[0], code: "00-000001", kind: "wholesale", comment: "" }], mainId: null, mayWrite: false }) : null)
    await show(createElement(PlacesPage))
    expect([find("change-person-main"), find("count-main"), find("place-new")]).toEqual([null, null, null])
    await press("look-sheet")
    await settle(20)
    expect(find("place-cards")).toBeNull()
    expect(container.querySelector("table")).toBeTruthy()
  })
})

describe("the companies as cards", () => {
  const COFFEE = { id: "coffee", name: "Kofe İdxal MMC", voen: "1402233441", sells: true, buys: false, last: { kind: "receipt", id: "d1", date: "2026-12-23T11:08:00", count: 5, total: "383.50", items: ["Qəhvə dənəli 1 kq", "Yaşıl çay", "Bal"] } }
  const HOTEL = { id: "hotel", name: "Dəniz Otel MMC", voen: "", sells: false, buys: true, last: { kind: "sale", id: "d2", date: "2026-12-22T16:20:00", count: 1, total: "279.90", items: ["Bal"] } }
  const NEW = { id: "fresh", name: "Yeni MMC", voen: "", sells: false, buys: false, last: null }
  const answer = (more: object = {}) => ok({ partners: [COFFEE, HOTEL], counts: { dealt: 2, suppliers: 1, buyers: 1, all: 3 }, more: false, today: "2026-12-23", mayWrite: true, ...more })
  const asked = () => Object.fromEntries(new URL(`http://x${calls.filter((one) => one.url.startsWith(`${API}/partners?`)).at(-1)!.url}`).searchParams)

  it("say who sells and who buys, what the last time was, and go on with the same", async () => {
    respond = (call) => (call.url.startsWith(`${API}/partners?`) ? answer() : null)
    await show(createElement(PartnersPage))
    expect(asked()).toEqual({ view: "dealt" })
    expect(text("partner-coffee")).toContain("bizə satır")
    expect(text("partner-coffee")).toContain("Son dəfə: bu gün, 5 malQəhvə dənəli 1 kq, Yaşıl çay, Bal və daha 2")
    expect(text("partner-hotel")).toContain("Son dəfə: 22 dekabr, 279,90 ₼Bal")
    expect(text("partner-hotel")).toContain("VÖEN yazılmayıb")
    expect(links("partner-coffee")).toEqual(["/warehouse/counterparties/coffee", "/warehouse/receipts/d1", "/warehouse/receipts/new?counterparty=coffee"])
    expect(links("partner-hotel").at(-1)).toBe("/warehouse/sales/new?counterparty=hotel")
    await press("partners-buyers")
    expect(asked()).toEqual({ view: "buyers" })
    await type("partner-search", "kofe")
    await settle(300)
    expect(asked()).toEqual({ view: "buyers", search: "kofe" })
  })

  it("a company without a document yet shows all its companies at once, each ready for either", async () => {
    respond = (call) => (call.url.startsWith(`${API}/partners?`) ? answer({ partners: call.url.includes("view=all") ? [NEW] : [], counts: { dealt: 0, suppliers: 0, buyers: 0, all: 1 } }) : null)
    await show(createElement(PartnersPage))
    await settle(20)
    expect(asked()).toEqual({ view: "all" })
    expect(links("partner-fresh")).toEqual(["/warehouse/counterparties/fresh", "/warehouse/receipts/new?counterparty=fresh", "/warehouse/sales/new?counterparty=fresh"])
  })

  it("the new document opens with the company and the warehouse the card named", async () => {
    nav.query = "counterparty=hotel&warehouse=shop"
    respond = (call) => (call.url === `${API}/counterparties/hotel` ? ok({ counterparty: { id: "hotel", name: "Dəniz Otel MMC" } }) : around("sale")(call))
    await show(page("new", "sale"))
    expect(at("usual-parties").textContent).toContain("Dəniz Otel MMC")
    await press("step-next")
    const goods = new URL(`http://x${calls.filter((one) => one.url.includes("/goods?")).at(-1)!.url}`).searchParams
    expect([goods.get("counterparty"), goods.get("warehouse")]).toEqual(["hotel", "shop"])
  })
})

describe("the accountant's panel", () => {
  const SAID = {
    today: "2026-12-23", eqaime: { missing: 5, late: 2, withNumber: 9 }, money: { bank: "0.00", cash: "0.00" }, month: { bought: "3482.60", sold: "5214.90", vat: "795.49", documents: 17 },
    rules: { organization: { count: 1, name: "LD TEST MMC", ready: true }, valuation: "fifo", vatPayer: true, accounts: 0, opening: false, costFrom: null },
  }

  it("says what is late, the month so far, and how each rule is set; a press tells what the rule means", async () => {
    nav.query = "organization=ld"
    respond = (call) => (call.url.startsWith(`${BOOKS}/summary`) ? ok({ summary: SAID }) : null)
    await show(createElement(AccountingPanel, { filter: createElement("i", { "data-testid": "the-filter" }) }))
    expect(calls.map((one) => one.url)).toEqual([`${BOOKS}/summary?organization=ld`])
    expect(find("the-filter")).toBeTruthy()
    expect(text("panel-eqaime")).toContain("Gecikmiş e-qaimə: 2")
    expect(text("panel-eqaime")).toContain("nömrəsi var 9bu gün yazılmalıdır 3gecikib 2")
    expect(at("panel-write-numbers").getAttribute("href")).toBe("/accounting/eqaime?organization=ld")
    expect(["month-bought", "month-sold", "month-vat"].map(text)).toEqual(["Alınıb, ƏDV ilə3 482,60 ₼", "Satılıb, ƏDV ilə5 214,90 ₼", "Satışın ƏDV-siödəniləcək məbləğ deyil795,49 ₼"])
    expect(text("rules-ready")).toBe("5 qaydadan 3 hazırdır")
    expect(text("rule-opening")).toContain("Hələ yazılmayıb")
    await press("rule-cost")
    expect(text("cost-fifo")).toContain("sizdə belədir")
    // The other way is shown, not promised: it does not work in the first version.
    expect(text("cost-average")).toContain("sonra olacaq")
    expect([text("rule-cost"), text("rule-form")]).toEqual([expect.stringContaining("Hələ hesablanmır"), "Hansı aydan başlayaq?"])
    expect(at("rule-form").getAttribute("href")).toBe("/accounting/cost")
    await press("rule-opening")
    expect(at("rule-form").getAttribute("href")).toBe("/accounting/settings/opening")
  })

  it("nothing waits — it says so", async () => {
    respond = (call) => (call.url === `${BOOKS}/summary` ? ok({ summary: { ...SAID, eqaime: { missing: 0, late: 0, withNumber: 0 } } }) : null)
    await show(createElement(AccountingPanel))
    expect(text("panel-eqaime")).toContain("E-qaimələr qaydasındadır")
    expect(find("panel-late-eqaime")).toBeNull()
  })
})

describe("the numbers of the e-qaimə one after another", () => {
  const WAITS = [
    { id: "d1", kind: "sale", number: "LD00-000036", date: "2026-12-22T16:20:00", legalEntityName: "LD TEST MMC", counterpartyName: "Dəniz Otel MMC", total: "335.12", due: "2026-12-22", late: true },
    { id: "d2", kind: "receipt", number: "LD00-000037", date: "2026-12-23T11:08:00", legalEntityName: "LD TEST MMC", counterpartyName: "Kofe İdxal MMC", total: "335.12", due: "2026-12-23", late: false },
  ]
  const opened = (call: Call) => {
    const [, kind, id] = call.url.match(/documents\/(\w+)\/(d\d)$/) ?? []
    if (!id) return null
    const more = { id, counterpartyName: id === "d1" ? "Dəniz Otel MMC" : "Kofe İdxal MMC", ...(call.method === "PATCH" ? { incomingNumber: (call.body as { incomingNumber: string }).incomingNumber } : {}) }
    return ok({ document: card("posted", kind as "sale", more), legalEntities: ENTITIES, mayWrite: true })
  }
  const answers = (call: Call) => (call.url.startsWith(`${BOOKS}/eqaime`) ? ok({ list: { documents: WAITS, count: 2, late: 1, more: false } }) : opened(call) ?? around("sale")(call) ?? around("receipt")(call))

  it("the one that waits longest first; twelve digits, pasted with «MT» or typed; written, the next one stands", async () => {
    respond = answers
    await show(createElement(EqaimePage, { filter: createElement("i", { "data-testid": "the-filter" }) }))
    expect(find("the-filter")).toBeTruthy()
    expect(text("eqaime-one")).toContain("Dəniz Otel MMC")
    expect(["eqaime-all", "eqaime-sale", "eqaime-receipt"].map(text)).toEqual(["Hamısı · 2", "Satışlar · 1", "Alışlar · 1"])
    await type("eqaime-digits", "26120000")
    await press("eqaime-write")
    expect(text("eqaime-short")).toBe("Daha 4 rəqəm lazımdır")
    expect(sent("PATCH")).toBeUndefined()
    await type("eqaime-digits", "MT 2612 0000 0074")
    expect(at<HTMLInputElement>("eqaime-digits").value).toBe("261200000074")
    await press("eqaime-write")
    expect(calls.filter((one) => one.method === "PATCH").map((one) => one.url)).toEqual([`${API}/documents/sale/d1`])
    expect(sent("PATCH")).toMatchObject({ incomingNumber: "MT261200000074" })
    // The number alone: the document is not posted again.
    expect(sent("PATCH")).not.toHaveProperty("post")
    expect(text("eqaime-one")).toContain("Kofe İdxal MMC")
    expect(text("eqaime-written")).toContain("MT261200000074")
    expect(find("eqaime-later")).toBeNull()
    await type("eqaime-digits", "261200000075")
    await press("eqaime-write")
    expect(text("eqaime-done")).toContain("Hamısı yazılıb")
  })

  it("«Hələ yoxdur» puts one off behind the others; the report of the program is the other look", async () => {
    respond = answers
    await show(createElement(EqaimePage))
    await press("eqaime-later")
    expect(text("eqaime-one")).toContain("Kofe İdxal MMC")
    await press("turn-d1")
    expect(text("eqaime-one")).toContain("Dəniz Otel MMC")
    await press("look-sheet")
    await settle(20)
    expect(find("report-table")).toBeTruthy()
  })
})

describe("the hints of a person who is here for the first time", () => {
  const EMPTY = { ...SUMMARY, items: 0, negative: 0, days: [], recent: [], drafts: { count: 0, first: [] }, eqaime: { missing: 0, late: 0, lateNames: [], withNumber: 0 }, warehouses: [{ id: "main", name: "Əsas anbar", items: 0, negative: 0 }] }
  const summary = (more: object) => (call: Call) => (call.url === `${API}/summary` ? ok({ ...EMPTY, ...more }) : null)

  it("the panel explains itself once; the button brings the words back", async () => {
    respond = (call) => (call.url === `${API}/summary` ? ok(SUMMARY) : null)
    await show(createElement(WarehousePanel))
    expect(text("guide")).toContain("Mal gəldi")
    expect(text("guide")).toContain("Səhv yazmısınız? Sənədi açın, «Dəyiş» basın")
    await press("guide-close")
    expect(find("guide")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(WarehousePanel))
    expect(find("guide")).toBeNull()
    await press("guide-open")
    expect(text("guide")).toContain("Mal getdi")
  })

  it("a screen that is not a beginning waits to be asked", async () => {
    respond = (call) => (call.url.startsWith(`${API}/documents?`) ? ok({ documents: [], counts: { all: 0, in: 0, out: 0, eqaime: 0, draft: 0 }, more: false, mayWrite: true }) : null)
    await show(createElement(DocumentsPage, {}))
    expect(find("guide")).toBeNull()
    await press("guide-open")
    expect(text("guide")).toContain("Qaralama hələ heç nəyi dəyişməyib")
  })

  it("the first day: four things in their order, the next one to press; no row of zeros", async () => {
    respond = summary({ start: { organization: true, goods: 0, opening: false } })
    await show(createElement(WarehousePanel))
    expect(["organization", "goods", "opening", "first"].map((step) => at(`start-${step}`).dataset.done)).toEqual(["true", "false", "false", "false"])
    expect(links("start-goods")).toEqual(["/warehouse/file-load"])
    expect(links("start-first")).toEqual(["/warehouse/receipts/new"])
    expect([find("panel-figures"), find("panel-waiting"), find("panel-week"), find("panel-latest")]).toEqual([null, null, null, null])
  })

  it("who only reads is not told to begin; after the first goods the card is gone", async () => {
    respond = summary({ start: { organization: true, goods: 3, opening: false }, mayWrite: false })
    await show(createElement(WarehousePanel))
    expect(find("first-steps")).toBeNull()
    expect(find("panel-figures")).toBeTruthy()
  })

  it("numbers that are due today wait for the person: «hamısı yazılıb» is said only when none is missing", async () => {
    respond = summary({ start: null, eqaime: { missing: 6, late: 0, lateNames: [], withNumber: 3 } })
    await show(createElement(WarehousePanel))
    expect(text("waiting-eqaime")).toContain("6 sənəd e-qaimə nömrəsi gözləyir")
    expect(text("waiting-eqaime")).toContain("Nömrənin son günü bu gündür")
    expect(find("fine-eqaime")).toBeNull()
    expect(find("waiting-none")).toBeNull()
  })

  it("beside the button that posts it is said what it does; a new item is offered though the list is not empty", async () => {
    respond = around("receipt")
    await show(page("new"))
    expect(text("kind-means")).toContain("Təchizatçı mal gətirib")
    await press("party-supplier")
    await press("step-next")
    expect(text("goods-new")).toBe("Siyahıda yoxdur? Yeni mal əlavə et")
    // The item is made in another window: on coming back the list is read once more.
    const asked = () => calls.filter((one) => one.url.includes("/goods?")).length
    const before = asked()
    await act(async () => { window.dispatchEvent(new Event("focus")) })
    await settle(20)
    expect(asked()).toBe(before)
    await act(async () => { at("goods-new").querySelector("a")!.addEventListener("click", (event) => event.preventDefault()); at("goods-new").querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })) })
    await act(async () => { window.dispatchEvent(new Event("focus")) })
    await settle(20)
    expect(asked()).toBe(before + 1)
    await press("goods-bean")
    await press("step-next")
    expect(text("post-means")).toContain("Pul köçürülmür")
    expect(text("vat-means")).toContain("«Qiymətin içində»")
  })

  /** Every hint: the guides, the first day and the lines beside the buttons. */
  const HINT = /^(guide\.|start\.)|\.means$|^count\.(notListed|partMeans|closeText|closedText)$|^text\.(editMeans|editCount)$|^steps\.(postMeans|postAgainMeans|vatOf\w+|invoiceOptional|notInList)$/
  const flat = (node: Record<string, unknown>, at = ""): [string, string][] => Object.entries(node).flatMap(([key, value]) => (typeof value === "string" ? [[at + key, value] as [string, string]] : flat(value as Record<string, unknown>, `${at}${key}.`)))
  it.each(["az", "ru", "en"])("a hint names only buttons that are there, by the names they have, in %s", (locale) => {
    const all = words(locale)
    const said = flat(all.erpWork)
    const names = new Set([...said.filter(([key]) => !HINT.test(key)).map(([, value]) => value), ...Object.values(all.nav as Record<string, unknown>).filter((one) => typeof one === "string")])
    const hints = said.filter(([key]) => HINT.test(key))
    expect(hints.length).toBeGreaterThan(80)
    const unknown = hints.flatMap(([key, value]) => [...value.matchAll(/«([^»]+)»|“([^”]+)”/g)].map((found) => found[1] ?? found[2]).filter((name) => !names.has(name)).map((name) => `${key}: ${name}`))
    expect(unknown).toEqual([])
    for (const [id, pictures] of Object.entries(GUIDES)) {
      expect(Object.keys(all.erpWork.guide[id])).toEqual(["one", "two", "three", "trouble"])
      for (const picture of pictures) expect(readFileSync(`public/icons/${picture.includes("/") ? picture : `warehouse/${picture}`}.svg`, "utf8")).toContain("<svg")
    }
  })
})

describe("what the panel and the steps count by", () => {
  it("the week ends today and crosses a month", () => {
    expect(weekOf("2027-01-03")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"])
  })
  it("a stocktaking moves nothing; an opening stock comes", () => {
    const one = (kind: DayCount["kind"]): DayCount => ({ day: "2026-12-23", kind, warehouseId: "main", toWarehouseId: null, count: 1 })
    expect(movesByDay(["2026-12-23"], [one("stocktaking"), one("opening"), one("writeoff"), one("requisition")], null)).toEqual([{ day: "2026-12-23", in: 1, out: 2 }])
  })
  it("a quantity is said without the zeros nobody counts; the whole number keeps its own", () => {
    expect(["20.000", "25.500", "100.000", "1200.050", "0.000"].map(plainQuantity)).toEqual(["20", "25,5", "100", "1 200,05", "0"])
  })
  it("the stock after a line, and what is missing", () => {
    expect(afterLine("out", "75.000", "80")).toEqual({ before: 75000n, after: -5000n, missing: 5000n })
    expect(afterLine("in", "-2.000", "5,5")).toEqual({ before: -2000n, after: 3500n, missing: 0n })
    expect(afterLine("out", "10.000", "abc")).toEqual({ before: 10000n, after: 10000n, missing: 0n })
  })
  it("the letters of a name leave out its legal form; the colour of a name is its own", () => {
    expect(["Kofe İdxal MMC", "«Nümunə» MMC", "Qara çay 100 q", "MMC"].map(initialsOf)).toEqual(["Kİ", "N", "QÇ", "M"])
    expect(hueOf("Kofe İdxal MMC", 6)).toBe(hueOf("Kofe İdxal MMC", 6))
  })
})
