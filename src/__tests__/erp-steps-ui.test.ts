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
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { DocumentsPage } from "@/components/erp/documents-feed"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { WarehousePanel } from "@/components/erp/warehouse-panel"
import { commandsOf } from "@/lib/erp/documents"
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
/** What every document asks beside itself. `guarded` — the books refuse to take more than there is. */
const around = (kind: "receipt" | "sale") => (call: Call) => {
  if (call.url === `${API}/warehouses`) return ok({ warehouses: WAREHOUSES, mainId: "main", mayWrite: true })
  if (call.url === `${API}/documents/${kind}/parties`) return ok({ parties: PARTIES })
  if (call.url === `${API}/documents/${kind}/new`) return ok({ document: FRESH, legalEntities: ENTITIES })
  if (call.url.startsWith(`${API}/documents/${kind}/goods?`)) return ok({ items: GOODS, total: 9, held: { bean: "75.000" }, guarded: kind === "sale" })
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
const page = (id: string, kind: "receipt" | "sale" = "receipt") => createElement(StockDocumentPage, { kind, id })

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
    expect(text("fact-goods")).toContain("Qəhvə dənəli 1 kq, 20 ədəd")
    expect(text("step-post")).toContain("Keçir · 335,12 ₼")
    await press("step-post")
    const sent = calls.find((one) => one.method === "POST")!.body as Record<string, unknown>
    expect(sent).toMatchObject({ post: true, legalEntityId: "ld", counterpartyId: "supplier", warehouseId: "main", operation: "goods", priceMode: "on_top", incomingNumber: "", lines: [{ itemId: "bean", quantity: "20", price: "14,20", vatRate: "18" }] })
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
    expect(text("problem-goods")).toBe("Heç olmasa bir mala basın")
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
    for (const id of ["document-number", "document-organization", "document-contract", "document-comment", "document-original"]) expect(find(id), id).toBeTruthy()
    await act(async () => at("fact-eqaime").querySelector("button")!.click())
    await type("document-incoming-number", "MT12")
    await press("step-post")
    expect(text("problem-incomingNumber-0")).toBe("«MT» və on iki rəqəm, ya da boş saxlayın")
    expect(calls.some((one) => one.method === "POST")).toBe(false)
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
  eqaime: { sales: 5, withNumber: 3, late: 2, lateNames: ["Dəniz Otel MMC"] },
  drafts: { count: 1, first: [{ ...GLANCE, id: "d9", kind: "receipt", state: "draft", counterpartyName: "Ərzaq Baza MMC", count: 2, needsEqaime: false }] },
  recent: [GLANCE], mayWrite: true,
}

describe("the panel", () => {
  it("counts what is there and what moved, says what waits, and a warehouse narrows it", async () => {
    respond = (call) => (call.url === `${API}/summary` ? ok(SUMMARY) : call.url.startsWith(`${API}/documents?`) ? ok({ documents: [], counts: {}, more: false, mayWrite: true }) : null)
    await show(createElement(WarehousePanel))
    expect(text("figure-items")).toContain("10mal anbardadır")
    expect(text("figure-in")).toContain("2qəbul")
    // A transfer is not a leaving for the whole company.
    expect(text("figure-out")).toContain("1çıxış")
    expect(text("figure-eqaime")).toContain("3 / 5")
    expect(text("waiting-eqaime")).toContain("2 sənədin e-qaimə nömrəsi gecikir")
    expect(text("waiting-negative")).toContain("1 yerdə qalıq mənfidir")
    expect(text("waiting-draft-d9")).toContain("Qaralama. Ərzaq Baza MMC: 2 mal gəldi")
    expect(at("panel-receive").getAttribute("href")).toBe("/warehouse/receipts/new")
    expect(text("panel-latest")).toContain("Dəniz Otel MMC: 2 mal satıldı")
    await press("place-main")
    expect(text("figure-out")).toContain("2çıxış")
    await press("place-shop")
    expect(text("figure-in")).toContain("1qəbul")
    await press("day-2026-12-22")
    expect(calls.at(-1)!.url).toBe(`${API}/documents?warehouse=shop&day=2026-12-22`)
    expect(text("latest-none")).toBe("Bu gün sənəd olmayıb.")
  })

  it("nothing waits — it says so; who only reads is led to the lists", async () => {
    respond = (call) => (call.url === `${API}/summary` ? ok({ ...SUMMARY, negative: 0, eqaime: { sales: 0, withNumber: 0, late: 0, lateNames: [] }, drafts: { count: 0, first: [] }, recent: [], mayWrite: false }) : null)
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
