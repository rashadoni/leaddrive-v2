// @vitest-environment jsdom
/** ERP card 015: «Поступление (акты, накладные)» as a person sees it — the list, the head, the lines, «Seçmə», the commands. */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[] }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse/receipts", useSearchParams: () => new URLSearchParams() }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
// Nobody here writes payments: «Əsasında yaratmaq» offers the documents of the warehouse only.
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1" } }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { ReceiptList, StockDocumentPage } from "@/components/erp/stock-documents"
import { commandsOf, incomingNumberOf } from "@/lib/erp/documents"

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
const ENTITIES = [{ id: "ld", name: "LD TEST MMC" }]
const WAREHOUSES = [{ id: "main", name: "Əsas anbar", code: "00-000001", kind: "wholesale", comment: "", responsible: null }, { id: "second", name: "İkinci anbar", code: "00-000002", kind: "wholesale", comment: "", responsible: null }]
const LINE = { lineNo: 1, itemId: "item-a", itemName: "Un", unit: "ədəd", quantity: "2.000", price: "100.00", amount: "200.00", vatRate: "18", vat: "36.0000", total: "236.00" }
const CARD = {
  id: "r1", kind: "receipt", legalEntityId: "ld", legalEntityName: "LD TEST MMC", number: "LD00-000001", date: "2026-05-10T10:00:00",
  state: "draft", priceMode: "on_top", comment: "", authorName: "admin", totals: { amount: "200.00", vat: "36.00", total: "236.00" },
  operation: "goods", counterpartyId: "supplier", counterpartyName: "Təchizatçı MMC", warehouseId: "second", warehouseName: "İkinci anbar",
  incomingNumber: "", incomingDate: null, lines: [LINE], commands: commandsOf("draft"), basedOn: ["transfer", "sale"], updatedAt: "2026-12-22T10:00:00.000Z",
}
/** The answers every page asks besides its own: the warehouses for the head. */
/** «Без договора» stands by itself in every document: the question of contracts has its own tests (erp-contracts-debt-ui.test.ts). */
const CONTRACTS = [{ id: "none", kind: "supplier", legalEntityId: "ld", legalEntityName: "LD TEST MMC", counterpartyId: "supplier", counterpartyName: "", number: "", date: null, name: "Müqaviləsiz", validTo: null, closed: false, signed: false, without: true, updatedAt: "2026-12-22T10:00:00.000Z" }]
const common = (call: Call) => (call.url === "/api/v1/warehouse/warehouses" ? ok({ warehouses: WAREHOUSES, mainId: "main", mayWrite: true }) : call.url.startsWith("/api/v1/warehouse/contracts?") ? ok({ contracts: CONTRACTS, mayWrite: true }) : null)

beforeEach(() => {
  // The accountant's sheet: every field and column of the program at once. The steps are in erp-steps-ui.test.ts.
  window.localStorage.setItem("ld-erp-look", "sheet")
  calls = []
  nav.replaced = []
  nav.pushed = []
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    const call = { method: init?.method ?? "GET", url, body }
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
const buttons = () => [...container.querySelectorAll('[data-testid="document-commands"] > button, [data-testid="document-commands"] > div > button')].map((button) => button.textContent?.trim())
const labels = () => [...container.querySelectorAll('[data-testid="document-head"] label, [data-testid="document-head"] > div > span')].map((one) => one.textContent)
const page = (id: string, kind: "receipt" | "sale" | "transfer" = "receipt") => createElement(StockDocumentPage, { kind, id })

describe("the list of «Daxil olma»", () => {
  it("u2-B-401: the columns of the program — date, number, counterparty, the three sums, warehouse, operation, organization, the supplier's date and number, comment", async () => {
    respond = () => ok({
      documents: [{ ...CARD, state: "posted", incomingNumber: "MT000000000777", incomingDate: "2026-05-08", comment: "ilk partiya" }],
      more: false, mayWrite: true,
    })
    await show(createElement(ReceiptList), "ru")
    expect([...container.querySelectorAll("thead th[data-column]")].map((th) => th.textContent)).toEqual([
      "Дата", "Номер", "Контрагент", "Сумма", "Сумма НДС", "Сумма без НДС", "Склад", "Вид операции", "Организация", "Дата вх.", "Номер вх.", "Комментарий",
    ])
    const cells = Object.fromEntries([...container.querySelectorAll("[data-cell]")].map((cell) => [cell.getAttribute("data-cell"), cell.textContent]))
    expect(cells).toEqual({
      date: "10.05.2026 10:00:00", number: "LD00-000001", counterparty: "Təchizatçı MMC", total: "236,00", vat: "36,00", net: "200,00",
      warehouse: "İkinci anbar", operation: "Товары (накладная)", organization: "LD TEST MMC", incomingDate: "08.05.2026", incomingNumber: "MT000000000777", comment: "ilk partiya",
    })
    expect(at('[data-document="LD00-000001"]').getAttribute("data-state")).toBe("posted")
    expect(at('[data-testid="document-create"] a, a[data-testid="document-create"]').getAttribute("href")).toBe("/warehouse/receipts/new")
  })

  it("u3-E-02: an empty incoming number is shown as «Yoxdur» / «Отсутствует»", async () => {
    respond = () => ok({ documents: [CARD], more: false, mayWrite: false })
    await show(createElement(ReceiptList))
    expect(text('[data-cell="incomingNumber"]')).toBe("Yoxdur")
    expect(text('[data-column="incomingNumber"]')).toBe("Məd. nömrə")
    expect(text('[data-column="incomingDate"]')).toBe("Məd.tarixi")
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(ReceiptList), "ru")
    expect(text('[data-cell="incomingNumber"]')).toBe("Отсутствует")
  })
})

describe("the form of «Daxil olma»", () => {
  it("u2-B-401: a new one opens with «Mallar (qaimə)», the organization and the person's main warehouse", async () => {
    respond = (call) => (call.url === "/api/v1/warehouse/documents/receipt/new"
      ? ok({ document: { legalEntityId: "ld", date: "2026-12-22T10:15:30", priceMode: "on_top", warehouseId: "main", operation: "goods", commands: commandsOf(null) }, legalEntities: ENTITIES })
      : null)
    await show(page("new"))
    expect(text('[data-testid="document-operation"]')).toBe("Mallar (qaimə)")
    expect(at<HTMLSelectElement>('[data-testid="document-warehouse"]').value).toBe("main")
    expect(at<HTMLSelectElement>('[data-testid="document-organization"]').value).toBe("ld")
  })

  it("u2-B-402: the head — «Qaimə N:» and «Tarix:», number and date, counterparty, contract, organization, warehouse; the price mode", async () => {
    respond = (call) => (call.url === "/api/v1/warehouse/documents/receipt/r1" ? ok({ document: CARD, legalEntities: ENTITIES, mayWrite: true }) : null)
    await show(page("r1"))
    expect(labels()).toEqual(["Əməliyyat növü", "Qaimə N:", "Tarix:", "Nömrə", "Tarix", "Təşkilat", "Kontragent", "Müqavilə", "Anbar"])
    expect(at<HTMLInputElement>('[data-testid="document-counterparty"]').value).toBe("Təchizatçı MMC")
    expect(at<HTMLSelectElement>('[data-testid="document-warehouse"]').value).toBe("second")
    // The only contract of this counterparty stands there by itself (card 024).
    expect(at<HTMLSelectElement>('[data-testid="document-contract"]').selectedOptions[0].textContent).toBe("Müqaviləsiz")
    expect(at('[data-testid="document-prices"]')).toBeTruthy()
    await show(page("r1"), "ru")
    expect(labels()).toEqual(["Вид операции", "Накладная №", "от", "Номер", "Дата", "Организация", "Контрагент", "Договор", "Склад"])
  })

  it("u3-E-01: «Qaimə N:» takes «MT» and twelve digits, spaces dropped; anything else is said at the field and not sent", async () => {
    expect([incomingNumberOf("mt 0000 1234 5678"), incomingNumberOf(""), incomingNumberOf("MT123")]).toEqual(["MT000012345678", "", null])
    respond = (call) => {
      if (call.url === "/api/v1/warehouse/documents/receipt/r1" && call.method === "GET") return ok({ document: CARD, legalEntities: ENTITIES, mayWrite: true })
      if (call.method === "PATCH") return ok({ document: { ...CARD, incomingNumber: "MT000012345678", incomingDate: "2026-05-09" } })
      return null
    }
    await show(page("r1"))
    await type(at<HTMLInputElement>('[data-testid="document-incoming-number"]'), "MT12")
    await press(at('[data-testid="command-write"]'))
    expect(text('[data-testid="problem-incomingNumber-0"]')).toBe("«MT» və on iki rəqəm, ya da boş saxlayın")
    expect(calls.some((one) => one.method === "PATCH")).toBe(false)
    await type(at<HTMLInputElement>('[data-testid="document-incoming-number"]'), "mt 0000 1234 5678")
    expect(at<HTMLInputElement>('[data-testid="document-incoming-number"]').value).toBe("MT000012345678")
    const date = at<HTMLInputElement>('[data-testid="document-incoming-date"]')
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(date, "2026-05-09"); date.dispatchEvent(new Event("input", { bubbles: true })) })
    await press(at('[data-testid="command-write"]'))
    expect(calls.find((one) => one.method === "PATCH")?.body).toMatchObject({ incomingNumber: "MT000012345678", incomingDate: "2026-05-09", counterpartyId: "supplier", warehouseId: "second", operation: "goods" })
  })

  it("u2-B-403: the lines of «Mallar» — N, item, quantity, price, sum, ƏDV %, ƏDV, Cəmi, the two accounts left empty; the foot «Cəmi», «ƏDV (o cümlədən)», the comment", async () => {
    respond = (call) => (call.url === "/api/v1/warehouse/documents/receipt/r1" ? ok({ document: CARD, legalEntities: ENTITIES, mayWrite: true }) : null)
    await show(page("r1"), "ru")
    expect([...container.querySelectorAll('[data-testid="document-lines"] thead th')].map((th) => th.textContent).slice(0, 10))
      .toEqual(["N", "Номенклатура", "Количество", "Цена (Qiymət)", "Сумма", "% НДС", "НДС", "Всего (Cəmi)", "Счет учета", "Счет НДС"])
    // The accounts come with the slice of value: empty, not made up.
    expect([text('[data-testid="line-account-1"]'), text('[data-testid="line-vat-account-1"]')]).toEqual(["", ""])
    expect([...container.querySelectorAll('[data-testid="document-totals"] dt')].map((dt) => dt.textContent)).toEqual(["НДС (в т.ч.)", "Всего"])
    expect([text('[data-testid="total-vat"]'), text('[data-testid="total-total"]')]).toEqual(["36,00", "236,00"])
    expect(at('label[for="document-comment"]').textContent).toBe("Комментарий")
  })

  it("u2-B-306: «Sətir əlavə et» adds a line, «Seçmə» shows what is on the warehouse at the document's date and moves the chosen into the document", async () => {
    respond = (call) => {
      if (call.url === "/api/v1/warehouse/documents/receipt/r1") return ok({ document: { ...CARD, lines: [] }, legalEntities: ENTITIES, mayWrite: true })
      if (call.url.startsWith("/api/v1/warehouse/documents/receipt/pick?")) {
        return ok({ items: [{ id: "item-a", name: "Un", unit: "ədəd", vatRate: "18", stock: "12.000" }, { id: "item-b", name: "Şəkər", unit: "kq", vatRate: null, stock: "0.000" }] })
      }
      return null
    }
    await show(page("r1"))
    await press(at('[data-testid="line-add"]'))
    expect(container.querySelectorAll('[data-testid="document-lines"] tbody tr[data-line]')).toHaveLength(1)
    await press(at('[data-testid="line-remove-1"]'))
    await press(at('[data-testid="line-pick"]'))
    await settle(250)
    const asked = new URL(`http://x${calls.find((one) => one.url.includes("/pick?"))!.url}`).searchParams
    expect(Object.fromEntries(asked)).toMatchObject({ organization: "ld", warehouse: "second", at: "2026-05-10T10:00:00" })
    expect(text('[data-testid="pick-stock-item-a"]')).toBe("12,000")
    expect(text('[data-testid="pick-stock-item-b"]')).toBe("0,000")
    expect(at<HTMLButtonElement>('[data-testid="pick-take"]').disabled).toBe(true)
    await type(at<HTMLInputElement>('[data-testid="pick-quantity-item-a"]'), "3")
    await press(at('[data-testid="pick-take"]'))
    expect(container.querySelector('[data-testid="pick-window"]')).toBeNull()
    expect(at<HTMLInputElement>('[data-testid="line-quantity-1"]').value).toBe("3")
    expect(at<HTMLInputElement>('tr[data-line="1"] input').value).toBe("Un")
  })

  it("a line takes the price of the item's card; without one it waits for the person, and another item's price does not stay", async () => {
    const found = [{ id: "item-a", name: "Un", unit: "ədəd", vatRate: "18", price: "0.86" }, { id: "item-b", name: "Şəkər", unit: "kq", vatRate: "18", price: "" }]
    respond = (call) => {
      if (call.url === "/api/v1/warehouse/documents/receipt/r1") return ok({ document: { ...CARD, lines: [] }, legalEntities: ENTITIES, mayWrite: true })
      if (call.url.startsWith("/api/v1/warehouse/nomenclature?")) return ok({ items: found.filter((one) => one.name.startsWith(new URL(`http://x${call.url}`).searchParams.get("search")!)) })
      if (call.url.startsWith("/api/v1/warehouse/documents/receipt/pick?")) return ok({ items: found.map((one) => ({ ...one, stock: "5.000" })) })
      return null
    }
    await show(page("r1"))
    await press(at('[data-testid="line-add"]'))
    const choose = async (name: string) => { await type(at<HTMLInputElement>('tr[data-line="1"] input'), name); await settle(300); await press(at('[data-testid="item-results"] button')) }
    const price = (no: number) => at<HTMLInputElement>(`[data-testid="line-price-${no}"]`).value
    await choose("Un")
    expect(calls.filter((one) => one.url.includes("/nomenclature?")).at(-1)!.url).toContain("document=receipt")
    expect(price(1)).toBe("0,86")
    await choose("Şəkər")
    expect(price(1)).toBe("")
    // «Seçmə» brings it the same way.
    await press(at('[data-testid="line-pick"]'))
    await settle(250)
    await type(at<HTMLInputElement>('[data-testid="pick-quantity-item-a"]'), "3")
    await press(at('[data-testid="pick-take"]'))
    expect([price(2), at<HTMLInputElement>('[data-testid="line-quantity-2"]').value]).toEqual(["0,86", "3"])
  })

  it("u2-B-306: without the warehouse «Seçmə» waits and says why", async () => {
    respond = (call) => (call.url === "/api/v1/warehouse/documents/receipt/r1" ? ok({ document: { ...CARD, warehouseId: null, warehouseName: "" }, legalEntities: ENTITIES, mayWrite: true }) : null)
    await show(page("r1"))
    expect(at<HTMLButtonElement>('[data-testid="line-pick"]').disabled).toBe(true)
    expect(container.textContent).toContain("Əvvəlcə təşkilatı və anbarı seçin")
  })

  it("u4-D-1.1#015: «Keçir və bağla», «Yaz», «Keçir», «Keçirilməni ləğv et», «Əsasında yaratmaq» — as the state offers them", async () => {
    let state = "draft"
    respond = (call) => {
      if (call.url.endsWith("/post") || (call.method === "PATCH" && (call.body as { post?: boolean }).post)) state = "posted"
      if (call.url.endsWith("/unpost")) state = "draft"
      if (call.url.startsWith("/api/v1/warehouse/documents/receipt/r1")) return ok({ document: { ...CARD, state, commands: commandsOf(state as "draft" | "posted") }, legalEntities: ENTITIES, mayWrite: true })
      return null
    }
    await show(page("r1"))
    expect(buttons()).toEqual(["Keçir və bağla", "Yaz", "Keçir", "Əsasında yaratmaq", "Əlaqəli sənədlər", "Silinmə üçün işarələ"])
    await press(at('[data-testid="command-post"]'))
    const sent = calls.find((one) => one.method === "PATCH")!
    expect(sent.body).toMatchObject({ post: true, counterpartyId: "supplier", warehouseId: "second" })
    expect(String((sent.body as { key: string }).key).length).toBeGreaterThanOrEqual(8)
    expect(buttons()).toEqual(["Keçir və bağla", "Yaz", "Keçir", "Keçirilməni ləğv et", "Əsasında yaratmaq", "Əlaqəli sənədlər", "Silinmə üçün işarələ"])
    expect(text('[data-testid="document-posted"]')).toContain("Sənəd keçirilib")
    await press(at('[data-testid="command-unpost"]'))
    expect(calls.some((one) => one.method === "POST" && one.url === "/api/v1/warehouse/documents/receipt/r1/unpost")).toBe(true)
    expect(container.querySelector('[data-testid="document-posted"]')).toBeNull()
    // «Keçir və bağla» posts and goes back to the list.
    await press(at('[data-testid="command-postAndClose"]'))
    expect(nav.pushed).toEqual(["/warehouse/receipts"])
  })

  it("u4-D-1.1#015: posting without the counterparty is stopped at its field", async () => {
    respond = (call) => (call.url === "/api/v1/warehouse/documents/receipt/r1" ? ok({ document: { ...CARD, counterpartyId: null, counterpartyName: "" }, legalEntities: ENTITIES, mayWrite: true }) : null)
    await show(page("r1"))
    await press(at('[data-testid="command-post"]'))
    expect(text('[data-testid="problem-counterpartyId-0"]')).toBe("Kontragenti seçin")
    expect(calls.some((one) => one.method === "PATCH")).toBe(false)
    // «Yaz» writes it without one: the program checks the filling on posting.
    respond = (call) => (call.method === "PATCH" ? ok({ document: { ...CARD, counterpartyId: null, counterpartyName: "" } }) : null)
    await press(at('[data-testid="command-write"]'))
    expect(calls.find((one) => one.method === "PATCH")?.body).toMatchObject({ counterpartyId: null })
  })

  it("u2-B-405#015: «Əsasında yaratmaq» offers «Malların yerdəyişməsi» and «Realizasiya (akt, qaimə)» and opens the new document", async () => {
    respond = (call) => {
      if (call.url === "/api/v1/warehouse/documents/receipt/r1") return ok({ document: { ...CARD, state: "posted", commands: commandsOf("posted") }, legalEntities: ENTITIES, mayWrite: true })
      if (call.url === "/api/v1/warehouse/documents/receipt/r1/based-on") return ok({ document: { ...CARD, id: "t1", kind: "transfer", state: "draft" } }, 201)
      return null
    }
    await show(page("r1"))
    await press(at('[data-testid="command-basedOn"]'))
    expect([...container.querySelectorAll('[data-testid="based-on-menu"] button')].map((one) => one.textContent)).toEqual(["Malların yerdəyişməsi", "Realizasiya (akt, qaimə)"])
    await press(at('[data-testid="based-on-transfer"]'))
    expect(calls.find((one) => one.url.endsWith("/based-on"))?.body).toEqual({ kind: "transfer" })
    expect(nav.pushed).toEqual(["/warehouse/transfers/t1"])
  })

  it("u2-B-405#040: it leads to «Tədarükçüyə malların qaytarılması» and «Daxil olmanın düzəlişi», each made from this receipt", async () => {
    respond = (call) => (call.url === "/api/v1/warehouse/documents/receipt/r1" ? ok({ document: { ...CARD, state: "posted", commands: commandsOf("posted") }, legalEntities: ENTITIES, mayWrite: true }) : null)
    await show(page("r1"))
    await press(at('[data-testid="command-basedOn"]'))
    expect(["supplier_return", "receipt_correction"].map((kind) => [text(`[data-testid="based-on-${kind}"]`), at(`[data-testid="based-on-${kind}"]`).getAttribute("href")])).toEqual([
      ["Tədarükçüyə malların qaytarılması", "/warehouse/returns/supplier_return/new?source=r1"], ["Daxil olmanın düzəlişi", "/warehouse/returns/receipt_correction/new?source=r1"],
    ])
  })

  it("u2-B-405#015: the transfer made on its basis is a document of its own section", async () => {
    respond = (call) => (call.url === "/api/v1/warehouse/documents/transfer/t1"
      ? ok({ document: { ...CARD, id: "t1", kind: "transfer", counterpartyId: null, counterpartyName: "", operation: null, commands: commandsOf("draft", "transfer"), basedOn: ["requisition"] }, legalEntities: ENTITIES, mayWrite: true })
      : null)
    await show(page("t1", "transfer"))
    expect(buttons()).toEqual(["Keçir və bağla", "Yaz", "Keçir", "Əsasında yaratmaq", "Əlaqəli sənədlər", "Silinmə üçün işarələ"])
    expect(labels()).toEqual(["Nömrə", "Tarix", "Təşkilat", "Göndərən", "Alan"])
  })
})
