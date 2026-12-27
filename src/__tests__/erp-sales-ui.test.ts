// @vitest-environment jsdom
/**
 * ERP card 016: «Realizasiya (aktlar, qaimələr)» as a person sees it — the list, the head, the lines, «Doldurmaq» by the
 * customer's invoice, the difference of the two totals, the refusal that names the goods, «Əlaqəli sənədlər» — and the
 * CRM invoice with «Yükləmə» and «Əsasında yaratmaq».
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "" }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
const session = vi.hoisted(() => ({ user: { id: "u1", role: "admin", plan: "enterprise", addons: [] as string[], modules: { finance: true, warehouse: true } as Record<string, boolean> } }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse/sales", useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { SaleList, StockDocumentPage } from "@/components/erp/stock-documents"
import { InvoiceShipment, ShipmentBadge, useShippedInvoices } from "@/components/invoices/invoice-shipment"
import { commandsOf } from "@/lib/erp/documents"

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
const SALE = "/api/v1/warehouse/documents/sale"
const ENTITIES = [{ id: "ld", name: "LD TEST MMC", bankAccount: "AZ00TEST, Test Bank ASC" }, { id: "ld2", name: "LD TEST2 MMC", bankAccount: "" }]
const WAREHOUSES = [{ id: "main", name: "Əsas anbar", code: "00-000001", kind: "wholesale", comment: "", responsible: null }]
const INVOICE = { id: "inv1", number: "INV-00007", date: "2026-05-05", total: "236.00", currency: "AZN", counterpartyId: "buyer", counterpartyName: "Alıcı MMC" }
const FILLED = [{ itemId: "item-a", itemName: "Un", unit: "ədəd", quantity: "2.000", price: "100.00", vatRate: "18" }]
const LINE = { lineNo: 1, ...FILLED[0], amount: "200.00", vat: "36.0000", total: "236.00" }
const CARD = {
  id: "s1", kind: "sale", legalEntityId: "ld", legalEntityName: "LD TEST MMC", number: "LD00-000001", date: "2026-05-10T10:00:00",
  state: "draft", priceMode: "on_top", comment: "", authorName: "admin", totals: { amount: "200.00", vat: "36.00", total: "236.00" },
  operation: "goods", counterpartyId: "buyer", counterpartyName: "Alıcı MMC", warehouseId: "main", warehouseName: "Əsas anbar", incomingNumber: "", incomingDate: null,
  invoiceId: "inv1", invoice: INVOICE, bankAccount: "AZ00TEST, Test Bank ASC", dueDate: "2026-05-10", dueByHand: false, dueDays: 0, lines: [LINE], commands: commandsOf("draft", "sale"), basedOn: [], updatedAt: "2026-12-22T10:00:00.000Z",
}
const opened = (document: object = {}) => ok({ document: { ...CARD, ...document }, legalEntities: ENTITIES, mayWrite: true, invoicesOpen: true })
/** «Без договора» stands by itself in every document: the question of contracts has its own tests (erp-contracts-debt-ui.test.ts). */
const CONTRACTS = [{ id: "none", kind: "customer", legalEntityId: "ld", legalEntityName: "LD TEST MMC", counterpartyId: "buyer", counterpartyName: "", number: "", date: null, name: "Müqaviləsiz", validTo: null, closed: false, signed: false, without: true, updatedAt: "2026-12-22T10:00:00.000Z" }]
const common = (call: Call) => (call.url === "/api/v1/warehouse/warehouses" ? ok({ warehouses: WAREHOUSES, mainId: "main", mayWrite: true }) : call.url.startsWith("/api/v1/warehouse/contracts?") ? ok({ contracts: CONTRACTS, mayWrite: true }) : null)

beforeEach(() => {
  // The accountant's sheet: every field and column of the program at once. The steps are in erp-steps-ui.test.ts.
  window.localStorage.setItem("ld-erp-look", "sheet")
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = ""
  session.user.modules = { finance: true, warehouse: true }
  session.user.role = "admin"
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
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
const labels = () => [...container.querySelectorAll('[data-testid="document-head"] label, [data-testid="document-head"] > div > span')].map((one) => one.textContent)
const page = (id: string) => createElement(StockDocumentPage, { kind: "sale", id })

describe("«Realizasiya»", () => {
  it("u2-B-411: made with «Mallar (qaimə)»; the list — date, number, counterparty, sum, VAT, sum without VAT, warehouse, kind of operation", async () => {
    respond = () => ok({ documents: [{ ...CARD, state: "posted" }], more: false, mayWrite: true })
    await show(createElement(SaleList), "ru")
    expect([...container.querySelectorAll("thead th[data-column]")].map((th) => th.textContent).slice(0, 8)).toEqual([
      "Дата", "Номер", "Контрагент", "Сумма", "Сумма НДС", "Сумма без НДС", "Склад", "Вид операции",
    ])
    expect(["date", "number", "counterparty", "total", "vat", "net", "warehouse", "operation"].map((one) => text(`[data-cell="${one}"]`))).toEqual([
      "10.05.2026 10:00:00", "LD00-000001", "Alıcı MMC", "236,00", "36,00", "200,00", "Əsas anbar", "Товары (накладная)",
    ])
    expect(container.textContent).toContain("Реализация (акты, накладные)")
    expect(at('[data-testid="document-create"] a, a[data-testid="document-create"]').getAttribute("href")).toBe("/warehouse/sales/new")
  })

  it("u2-B-415#040: a posted sale leads to «Возврат товаров от покупателя», a draft does not", async () => {
    respond = (call) => (call.url === `${SALE}/s1` ? ok({ document: { ...CARD, state: "posted", commands: commandsOf("posted", "sale") }, legalEntities: [{ id: "ld", name: "LD TEST MMC" }], mayWrite: true }) : null)
    await show(page("s1"), "ru")
    await press(at('[data-testid="command-basedOn"]'))
    expect([text('[data-testid="based-on-customer_return"]'), at('[data-testid="based-on-customer_return"]').getAttribute("href")]).toEqual(["Возврат товаров от покупателя", "/warehouse/returns/customer_return/new?source=s1"])
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = (call) => (call.url === `${SALE}/s1` ? opened() : null)
    await show(page("s1"), "ru")
    expect(maybe('[data-testid="command-basedOn"]')).toBeNull()
  })

  it("u2-B-412: the head — invoice number and day, number, counterparty, contract, «Счет на оплату», organization, warehouse, bank account, «Расчеты»", async () => {
    respond = (call) => (call.url === `${SALE}/s1` ? opened() : null)
    await show(page("s1"), "ru")
    expect([...labels()].sort()).toEqual(["Банковский счет", "Вид операции", "Дата", "Договор", "Контрагент", "Накладная №", "Номер", "Организация", "Расчеты", "Склад", "Счет на оплату", "от"].sort())
    expect(text('[data-testid="document-operation"]')).toBe("Товары (накладная)")
    expect(text('[data-testid="document-settlement"]')).toBe("Срок 10.05.2026, 211.01, 543.01, зачет аванса автоматически")
    expect(at<HTMLInputElement>('[data-testid="document-bank"]').value).toBe("AZ00TEST, Test Bank ASC")
    const chosen = at('[data-testid="document-invoice-chosen"]')
    expect(chosen.textContent).toContain("INV-00007 от 05.05.2026")
    expect(chosen.querySelector("a")?.getAttribute("href")).toBe("/invoices/inv1")
    // An organization without a bank account has no such field, as in the program.
    const organization = at<HTMLSelectElement>('[data-testid="document-organization"]')
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(organization, "ld2"); organization.dispatchEvent(new Event("change", { bubbles: true })) })
    expect(maybe('[data-testid="document-bank"]')).toBeNull()
    await show(page("s1"))
    expect(labels()).toEqual(expect.arrayContaining(["Qaimə N:", "Tarix:", "Hesab-faktura", "Hesablaşmalar"]))
  })

  it("u2-B-413: the lines — N, item, quantity, price, sum, % VAT, VAT, total, the account and the income account left empty", async () => {
    respond = (call) => (call.url === `${SALE}/s1` ? opened() : null)
    await show(page("s1"), "ru")
    expect([...container.querySelectorAll('[data-testid="document-lines"] thead th')].map((th) => th.textContent).slice(0, 10))
      .toEqual(["N", "Номенклатура", "Количество", "Цена (Qiymət)", "Сумма", "% НДС", "НДС", "Всего (Cəmi)", "Счет учета", "Счет доходов"])
    expect([text('[data-testid="line-account-1"]'), text('[data-testid="line-income-account-1"]')]).toEqual(["", ""])
    expect([text('[data-testid="line-amount-1"]'), text('[data-testid="line-vat-1"]'), text('[data-testid="line-total-1"]')]).toEqual(["200,00", "36,0000", "236,00"])
  })

  it("u3-CH-01#016: opened from the invoice it comes filled and not written; «Yaz» sends the invoice with the lines", async () => {
    nav.query = "invoice=inv1"
    respond = (call) => {
      if (call.url === `${SALE}/new?invoice=inv1`) {
        return ok({ document: {
          legalEntityId: "ld", date: "2026-12-22T10:15:30", priceMode: "on_top", warehouseId: "main", operation: "goods", commands: commandsOf(null, "sale"),
          counterpartyId: "buyer", counterpartyName: "Alıcı MMC", invoice: INVOICE, lines: FILLED, left: [{ name: "Çatdırılma", reason: "noItem" }],
        }, legalEntities: ENTITIES, invoicesOpen: true })
      }
      return call.method === "POST" && call.url === SALE ? ok({ document: CARD }, 201) : null
    }
    await show(page("new"))
    expect(at<HTMLInputElement>('[data-testid="document-counterparty"]').value).toBe("Alıcı MMC")
    expect(at<HTMLInputElement>('[data-testid="line-quantity-1"]').value).toBe("2,000")
    expect(text('[data-testid="invoice-difference"]')).toContain("Sənədə keçmədi: «Çatdırılma»")
    expect(calls.every((one) => one.method === "GET")).toBe(true)
    await press(at('[data-testid="command-write"]'))
    expect(calls.find((one) => one.method === "POST")?.body).toMatchObject({ invoiceId: "inv1", counterpartyId: "buyer", warehouseId: "main", lines: [{ itemId: "item-a", vatRate: "18" }] })
    expect(nav.replaced).toEqual(["/warehouse/sales/s1"])
  })

  it("u2-B-316: «Doldurmaq ▾» waits for «Hesab-faktura»; by the invoice it asks before the typed lines are replaced", async () => {
    respond = (call) => {
      if (call.url === `${SALE}/s1`) return opened({ invoiceId: null, invoice: null })
      if (call.url.startsWith("/api/v1/warehouse/invoices?")) return ok({ invoices: [INVOICE] })
      if (call.url === "/api/v1/warehouse/invoices/inv1?fill=1&without=s1") return ok({ fill: { invoice: INVOICE, priceMode: "on_top", lines: [{ ...FILLED[0], itemId: "item-b", itemName: "Şəkər", quantity: "5.000" }], left: [] } })
      return null
    }
    await show(page("s1"))
    await press(at('[data-testid="line-fill"]'))
    expect(at<HTMLButtonElement>('[data-testid="fill-by-invoice"]').disabled).toBe(true)
    expect(text('[data-testid="fill-menu"]')).toContain("Əvvəlcə «Hesab-faktura» seçin")
    // The customer is named, so only the customer's invoices are asked for.
    await act(async () => { at<HTMLInputElement>('[data-testid="document-invoice"]').dispatchEvent(new FocusEvent("focusin", { bubbles: true })) })
    await settle(250)
    expect(new URL(`http://x${calls.find((one) => one.url.includes("/invoices?"))!.url}`).searchParams.get("counterparty")).toBe("buyer")
    await press(at('[data-invoice="inv1"]'))
    if (!maybe('[data-testid="fill-menu"]')) await press(at('[data-testid="line-fill"]'))
    await press(at('[data-testid="fill-by-invoice"]'))
    expect(text('[data-testid="fill-ask"]')).toContain("Sənədin sətirləri hesabın sətirləri ilə əvəz olunacaq.")
    expect(at<HTMLInputElement>('[data-testid="line-quantity-1"]').value).toBe("2,000")
    await press(at('[data-testid="fill-yes"]'))
    expect(at<HTMLInputElement>('[data-testid="line-quantity-1"]').value).toBe("5,000")
    expect(at<HTMLInputElement>('tr[data-line="1"] input').value).toBe("Şəkər")
  })

  it("u3-CH-06: the difference with the invoice's total is on the screen before posting, follows what is typed, and goes when the two agree", async () => {
    respond = (call) => (call.url === `${SALE}/s1` ? opened({ invoice: { ...INVOICE, total: "235.99" } }) : null)
    await show(page("s1"))
    expect(text('[data-testid="invoice-difference"]')).toContain("Realizasiyanın cəmi 236,00, INV-00007 nömrəli hesabın cəmi 235,99: fərq 0,01. Hesab dəyişmir.")
    await type(at<HTMLInputElement>('[data-testid="line-quantity-1"]'), "1")
    // Less than the invoice is not a mistake: the rest leaves by the next sale (rule CH-07a).
    expect(text('[data-testid="invoice-difference"]')).toContain("Hesab INV-00007 üzrə 117,99 ₼-lıq mal hələ göndərilməyib")
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = (call) => (call.url === `${SALE}/s1` ? opened() : null)
    await show(page("s1"))
    expect(maybe('[data-testid="invoice-difference"]')).toBeNull()
  })

  it("u2-B-312, u2-B-313: a shortage is said in words — the line, the goods, the warehouse, the moment, what there is and what is missing; the form stays as typed", async () => {
    let line: object = { line: 1, stock: "95.000" }
    respond = (call) => {
      if (call.method === "PATCH") return { status: 409, body: { error: "NEGATIVE_STOCK", code: "NEGATIVE_STOCK", item: "Un", warehouse: "Əsas anbar", at: "2026-07-31T23:59:59", missing: "4905.500", ...line } }
      return call.url === `${SALE}/s1` ? opened() : null
    }
    await show(page("s1"), "ru")
    await press(at('[data-testid="command-post"]'))
    expect(text('[data-testid="document-failed"]')!.replaceAll("\u00a0", " ")).toBe("Строка 1: товара «Un» на складе «Əsas anbar» на 31.07.2026 23:59:59 осталось 95, не хватает 4 905,5. Документ не проведён.")
    // Of a document taken back no line is to blame.
    line = {}
    await press(at('[data-testid="command-post"]'))
    expect(text('[data-testid="document-failed"]')!.replaceAll("\u00a0", " ")).toBe("На складе «Əsas anbar» не хватает товара «Un»: на 31.07.2026 23:59:59 недостаёт 4 905,5. Документ не проведён.")
    expect(at<HTMLInputElement>('[data-testid="line-quantity-1"]').value).toBe("2,000")
    expect(maybe('[data-testid="document-posted"]')).toBeNull()
  })

  it("u4-D-1.1#016: «Əlaqəli sənədlər» stands on a written document, for a reader too, and shows the tree with links", async () => {
    respond = (call) => {
      if (call.url === `${SALE}/s1`) return ok({ document: { ...CARD, commands: [] }, legalEntities: ENTITIES, mayWrite: false, invoicesOpen: true })
      if (call.url === `${SALE}/s1/linked`) {
        return ok({ linked: [
          { kind: "invoice", id: "inv1", number: "INV-00007", date: "2026-05-05", state: null, total: "236.00", currency: "AZN", depth: 0, current: false },
          { kind: "sale", id: "s1", number: "LD00-000001", date: "2026-05-10T10:00:00", state: "posted", total: "236.00", currency: "AZN", depth: 1, current: true },
        ] })
      }
      return null
    }
    await show(page("s1"))
    await press(at('[data-testid="command-linked"]'))
    const rows = [...container.querySelectorAll('[data-testid="linked-documents"] li')]
    expect(rows.map((row) => [row.getAttribute("data-linked"), row.getAttribute("data-depth"), row.querySelector("a")?.getAttribute("href") ?? null])).toEqual([["inv1", "0", "/invoices/inv1"], ["s1", "1", null]])
    expect(rows[0].textContent).toContain("Alıcıya hesab INV-00007, 05.05.2026")
    expect(rows[1].querySelector('[aria-current="true"]')?.textContent).toBe("Realizasiya (akt, qaimə) LD00-000001, 10.05.2026 10:00:00")
    // A document not written yet has nothing to be linked to.
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = (call) => (call.url === `${SALE}/new` ? ok({ document: { legalEntityId: "ld", date: "2026-12-22T10:15:30", priceMode: "on_top", warehouseId: "main", operation: "goods", commands: commandsOf(null, "sale") }, legalEntities: ENTITIES, invoicesOpen: true }) : null)
    await show(page("new"))
    expect(maybe('[data-testid="command-linked"]')).toBeNull()
  })

  it("who does not see the CRM's invoices has no field «Hesab-faktura», and the sale keeps the one it names", async () => {
    respond = (call) => {
      if (call.method === "PATCH") return ok({ document: { ...CARD, invoice: null } })
      return call.url === `${SALE}/s1` ? ok({ document: { ...CARD, invoice: null }, legalEntities: ENTITIES, mayWrite: true, invoicesOpen: false }) : null
    }
    await show(page("s1"))
    expect(maybe('[data-testid="document-invoice"], [data-testid="document-invoice-chosen"], [data-testid="line-fill"]')).toBeNull()
    await press(at('[data-testid="command-write"]'))
    expect(calls.find((one) => one.method === "PATCH")?.body).toMatchObject({ invoiceId: "inv1" })
  })
})

describe("the CRM invoice", () => {
  function List({ ids }: { ids: string[] }) {
    const shipped = useShippedInvoices()
    return createElement("ul", null, shipped ? ids.map((id) => createElement("li", { key: id, "data-row": id }, createElement(ShipmentBadge, { shipped: shipped.has(id) }))) : null)
  }

  it("u3-CH-03#016: «Yükləmə» says «Yüklənib» or «Yüklənməyib», only where the organization has «Anbar»", async () => {
    respond = (call) => (call.url === "/api/v1/warehouse/invoices/shipment" ? ok({ shipped: ["inv1"] }) : null)
    await show(createElement(List, { ids: ["inv1", "inv2"] }))
    expect([text('[data-row="inv1"]'), text('[data-row="inv2"]')]).toEqual(["Yüklənib", "Yüklənməyib"])
    await act(async () => root.unmount())
    root = createRoot(container)
    session.user.modules = { finance: true, warehouse: false }
    calls = []
    await show(createElement(List, { ids: ["inv1"] }))
    expect(maybe("[data-row]")).toBeNull()
    expect(calls).toEqual([])
  })

  it("u3-CH-01#016: «Əsasında yaratmaq» offers «Realizasiya (akt, qaimə)» and opens it with the invoice; the sales made stand beside", async () => {
    respond = (call) => (call.url === "/api/v1/warehouse/invoices/inv1"
      ? ok({ sales: [{ id: "s1", number: "LD00-000001", date: "2026-05-10T10:00:00", state: "posted" }], shipped: true, mayCreate: true }) : null)
    await show(createElement(InvoiceShipment, { invoiceId: "inv1" }))
    expect(text('[data-testid="invoice-shipped"]')).toBe("Yüklənib")
    expect(at('[data-sale="s1"]').getAttribute("href")).toBe("/warehouse/sales/s1")
    await press(at('[data-testid="invoice-based-on"]'))
    expect([...container.querySelectorAll('[data-testid="invoice-based-on-menu"] li')].map((one) => one.textContent)).toEqual(["Realizasiya (akt, qaimə)"])
    expect(at('[data-testid="invoice-based-on-sale"]').getAttribute("href")).toBe("/warehouse/sales/new?invoice=inv1")
    // An invoice of an organization without «Anbar» looks as it always did.
    await act(async () => root.unmount())
    root = createRoot(container)
    session.user.modules = { finance: true, warehouse: false }
    await show(createElement(InvoiceShipment, { invoiceId: "inv1" }))
    expect(container.textContent).toBe("")
  })
})
