// @vitest-environment jsdom
/**
 * ERP card 018 as a person sees it: «Malların yerdəyişməsi» with its sender and recipient, «Malların inventarizasiyası»
 * with the counted and the accounted quantity, its two fillings, and the documents made on its basis.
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

import { StockDocumentPage, StocktakingList, TransferList } from "@/components/erp/stock-documents"
import { commandsOf, type DocumentKind } from "@/lib/erp/documents"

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
const WAREHOUSES = [{ id: "main", name: "Əsas anbar", responsible: "Aynur Quliyeva" }, { id: "second", name: "İkinci anbar", responsible: "Nigar Səfərova" }]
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
const buttons = () => [...container.querySelectorAll('[data-testid="document-commands"] > button, [data-testid="document-commands"] > div > button')].map((one) => one.textContent?.trim())
const lastBody = (method = "POST") => calls.filter((one) => one.method === method).at(-1)?.body as Record<string, unknown> & { lines: Record<string, unknown>[] }
const choose = async (selector: string, value: string) => {
  const select = at<HTMLSelectElement>(selector)
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })) })
  await settle()
}

describe("«Malların yerdəyişməsi» and «Malların inventarizasiyası»", () => {
  it("u2-B-421: the sender and the recipient in the head, no price in the lines, the two accounts empty; the list", async () => {
    respond = server("transfer")
    await show(page("transfer", "d1"))
    expect(labels()).toEqual(["Nömrə", "Tarix", "Təşkilat", "Göndərən", "Alan"])
    expect(headers()).toEqual(["N", "Nomenklatura", "Miqdar", "Göndərənin hesabı", "Alanın hesabı"])
    expect([maybe('[data-testid="document-totals"]'), maybe('[data-testid="document-prices"]')]).toEqual([null, null])
    respond = () => ok({ documents: [card("transfer", { toWarehouseId: "second", toWarehouseName: "İkinci anbar" })], more: false, mayWrite: true })
    await show(createElement(TransferList))
    expect(listHeaders()).toEqual(["Tarix", "Nömrə", "Göndərən", "Alan", "Təşkilat", "Şərh"])
    expect([text('[data-cell="sender"]'), text('[data-cell="recipient"]')]).toEqual(["Əsas anbar", "İkinci anbar"])
  })

  it("u2-B-422: without the recipient it is not posted and says so at its place; there is no «sent» and «accepted»", async () => {
    respond = server("transfer")
    await show(page("transfer", "d1"))
    await press(at('[data-testid="command-post"]'))
    expect(text('[data-testid="problem-toWarehouseId-0"]')).toBe("Alan anbarı seçin")
    expect(calls.some((one) => one.method !== "GET")).toBe(false)
    await choose('[data-testid="document-to-warehouse"]', "second")
    await press(at('[data-testid="command-post"]'))
    expect(lastBody("PATCH")).toMatchObject({ post: true, warehouseId: "main", toWarehouseId: "second", lines: [{ itemId: "item-a", quantity: "3,000" }] })
    expect(buttons()).toEqual(["Keçir və bağla", "Yaz", "Keçir", "Əsasında yaratmaq", "Əlaqəli sənədlər", "Silinmə üçün işarələ"])
  })

  it("u2-B-425: «Əsasında yaratmaq» of a transfer offers «Tələbnamə qaiməsi»", async () => {
    respond = server("transfer", { basedOn: ["requisition"] })
    await show(page("transfer", "d1"))
    await press(at('[data-testid="command-basedOn"]'))
    expect([...container.querySelectorAll('[data-testid="based-on-menu"] button')].map((one) => one.textContent)).toEqual(["Tələbnamə qaiməsi"])
  })

  it("u2-B-431: the head and the list of a stocktaking; it has no tabs", async () => {
    respond = server("stocktaking")
    await show(page("stocktaking", "new"))
    expect(labels()).toEqual(["Nömrə", "Tarix", "Təşkilat", "Anbar", "Məsul şəxs"])
    expect(at<HTMLInputElement>('[data-testid="document-responsible"]').value).toBe("Aynur Quliyeva")
    expect(maybe('[data-testid="document-tab"]')).toBeNull()
    respond = () => ok({ documents: [card("stocktaking", { responsible: "Aynur Quliyeva" })], more: false, mayWrite: true })
    await show(createElement(StocktakingList))
    expect(listHeaders()).toEqual(["Tarix", "Nömrə", "Anbar", "Məsul şəxs", "Təşkilat", "Şərh"])
  })

  it("«Məsul şəxs» of a stocktaking follows the chosen warehouse; a name written by hand stays", async () => {
    respond = server("stocktaking")
    await show(page("stocktaking", "new"))
    const person = () => at<HTMLInputElement>('[data-testid="document-responsible"]')
    await choose('[data-testid="document-warehouse"]', "second")
    expect(person().value).toBe("Nigar Səfərova")
    await type(person(), "Elçin Məmmədov")
    await choose('[data-testid="document-warehouse"]', "main")
    expect(person().value).toBe("Elçin Məmmədov")
  })

  it("u2-B-432: the counted quantity beside the accounted one, and what they differ by; without a price its sums are empty", async () => {
    respond = server("stocktaking", { lines: [{ ...LINE, quantity: "4999.000", accounted: "5000.000" }] })
    await show(page("stocktaking", "d1"))
    expect(headers()).toEqual(["N", "Nomenklatura", "Fakt say", "Uçot sayı", "Yayınma", "Qiymət", "Fakt məbləğ", "Uçot məbləği", "Uçot hesabı"])
    expect([text('[data-testid="line-accounted-1"]'), text('[data-testid="line-deviation-1"]')]).toEqual(["5 000,000", "-1,000"])
    expect([at<HTMLInputElement>('[data-testid="line-count-price-1"]').value, text('[data-testid="line-fact-amount-1"]'), text('[data-testid="line-accounted-amount-1"]')]).toEqual(["", "—", "—"])
    expect(text('[data-testid="count-totals"]')).toBe("Məbləğ0,00Uçot üzrə məbləğ0,00")
    await type(at<HTMLInputElement>('[data-testid="line-quantity-1"]'), "5001")
    expect(text('[data-testid="line-deviation-1"]')).toBe("1,000")
    await press(at('[data-testid="command-write"]'))
    expect(lastBody("PATCH").lines).toEqual([{ itemId: "item-a", quantity: "5 001,000", accounted: "5000.000" }])
    // «Əlavə et», «Doldurmaq» and «Seçmə» stand under the lines.
    expect([maybe('[data-testid="line-add"]'), maybe('[data-testid="line-fill"]'), maybe('[data-testid="line-pick"]')].every(Boolean)).toBe(true)
  })

  it("u2-B-435a: «Doldurmaq» puts the price of each line; the two sums are the price by what was counted and by what the books hold", async () => {
    const held = [{ itemId: "item-a", itemName: "Un", unit: "ədəd", quantity: "97.000", price: "100.00" }, { itemId: "item-b", itemName: "Şəkər", unit: "kq", quantity: "-3.000", price: "" }]
    respond = (call) => (call.url.startsWith(`${URL_OF("stocktaking")}/fill?`) ? ok({ lines: held }) : server("stocktaking")(call))
    await show(page("stocktaking", "new"))
    await press(at('[data-testid="line-fill"]'))
    await press(at('[data-testid="fill-by-stock"]'))
    const sums = (no: number) => [at<HTMLInputElement>(`[data-testid="line-count-price-${no}"]`).value, text(`[data-testid="line-fact-amount-${no}"]`), text(`[data-testid="line-accounted-amount-${no}"]`), text(`[data-testid="line-deviation-${no}"]`)]
    expect(sums(1)).toEqual(["100,00", "9 700,00", "9 700,00", "0,000"])
    // Sold before they came, the goods stand below nothing in the books; on the shelf there are none.
    expect([at<HTMLInputElement>('[data-testid="line-quantity-2"]').value, ...sums(2)]).toEqual(["0,000", "", "—", "—", "3,000"])
    await type(at<HTMLInputElement>('[data-testid="line-quantity-1"]'), "99")
    expect(sums(1)).toEqual(["100,00", "9 900,00", "9 700,00", "2,000"])
    expect(text('[data-testid="count-totals"]')).toBe("Məbləğ9 900,00Uçot üzrə məbləğ9 700,00")
    await type(at<HTMLInputElement>('[data-testid="line-count-price-1"]'), "90")
    await press(at('[data-testid="command-write"]'))
    expect(lastBody().lines).toEqual([{ itemId: "item-a", quantity: "99,000", accounted: "97.000", price: "90,00" }, { itemId: "item-b", quantity: "0,000", accounted: "-3.000" }])
  })

  it("whoever sees no costs counts without the price and the sums", async () => {
    respond = server("stocktaking", { sums: false, lines: [{ ...LINE, quantity: "5.000", accounted: "5.000" }] })
    await show(page("stocktaking", "d1"))
    expect(headers()).toEqual(["N", "Nomenklatura", "Fakt say", "Uçot sayı", "Yayınma", "Uçot hesabı"])
    expect(maybe('[data-testid="count-totals"]')).toBeNull()
    await press(at('[data-testid="command-write"]'))
    expect(lastBody("PATCH").lines).toEqual([{ itemId: "item-a", quantity: "5,000", accounted: "5.000" }])
  })

  it("u2-B-433: a posted stocktaking says that it only records the count; it has no entries to show", async () => {
    respond = server("stocktaking", { state: "posted", commands: commandsOf("posted", "stocktaking"), basedOn: ["surplus", "writeoff"] })
    await show(page("stocktaking", "d1"))
    expect(text('[data-testid="document-posted"]')).toContain("Qalıq dəyişmir")
    expect(buttons().join(" ")).not.toMatch(/Dt|Kt/)
  })

  it("u2-B-434: «Əsasında yaratmaq» makes the surplus and the shortage documents; when there is nothing of a kind it says so", async () => {
    respond = (call) => {
      if (call.url.endsWith("/based-on")) {
        return (call.body as { kind: string }).kind === "surplus" ? ok({ document: card("surplus", { id: "s1" }) }, 201) : { status: 409, body: { code: "NO_SHORTAGE" } }
      }
      return server("stocktaking", { state: "posted", commands: commandsOf("posted", "stocktaking"), basedOn: ["surplus", "writeoff"] })(call)
    }
    await show(page("stocktaking", "d1"))
    await press(at('[data-testid="command-basedOn"]'))
    expect([...container.querySelectorAll('[data-testid="based-on-menu"] button')].map((one) => one.textContent)).toEqual(["Malların mədaxilə yazılması", "Malların silinməsi"])
    await press(at('[data-testid="based-on-writeoff"]'))
    expect(text('[data-testid="document-failed"]')).toBe("Bu inventarlaşdırmada çatışmayan mal yoxdur.")
    await press(at('[data-testid="command-basedOn"]'))
    await press(at('[data-testid="based-on-surplus"]'))
    expect(nav.pushed).toEqual(["/warehouse/surpluses/s1"])
  })

  it("u2-B-435#018: two items of «Doldurmaq» — by the warehouse's stock at the document's date, and the accounted quantities read again without touching the counted ones", async () => {
    let held = [{ itemId: "item-a", itemName: "Un", unit: "ədəd", quantity: "5.000" }, { itemId: "item-b", itemName: "Şəkər", unit: "kq", quantity: "2.500" }]
    respond = (call) => (call.url.startsWith(`${URL_OF("stocktaking")}/fill?`) ? ok({ lines: held }) : server("stocktaking")(call))
    await show(page("stocktaking", "new"))
    await press(at('[data-testid="line-fill"]'))
    expect([...container.querySelectorAll('[data-testid="fill-menu"] button')].map((one) => one.textContent)).toEqual(["Anbarda qalıqlar üzrə doldurmaq", "Uçot saylarını yeniləmək"])
    await press(at('[data-testid="fill-by-stock"]'))
    const asked = new URL(calls.find((one) => one.url.includes("/fill?"))!.url, "http://x").searchParams
    expect([asked.get("organization"), asked.get("warehouse"), asked.get("at")]).toEqual(["ld", "main", "2026-05-10T10:00:00"])
    const row = (no: number) => [at<HTMLInputElement>(`[data-testid="line-quantity-${no}"]`).value, text(`[data-testid="line-accounted-${no}"]`), text(`[data-testid="line-deviation-${no}"]`)]
    expect([row(1), row(2)]).toEqual([["5,000", "5,000", "0,000"], ["2,500", "2,500", "0,000"]])
    await type(at<HTMLInputElement>('[data-testid="line-quantity-1"]'), "6")
    held = [{ itemId: "item-a", itemName: "Un", unit: "ədəd", quantity: "4.000" }]
    await press(at('[data-testid="line-fill"]'))
    await press(at('[data-testid="fill-accounted"]'))
    expect([row(1), row(2)]).toEqual([["6,000", "4,000", "2,000"], ["2,500", "0,000", "2,500"]])
    // Filled again by the stock, the typed lines are lost: it asks first.
    await press(at('[data-testid="line-fill"]'))
    await press(at('[data-testid="fill-by-stock"]'))
    expect(text('[data-testid="fill-ask"]')).toContain("əvəz olunacaq")
    await press(at('[data-testid="fill-no"]'))
    expect(row(1)[0]).toBe("6,000")
  })

  it("an «Оприходование» names its stocktaking, chosen among those of its warehouse, and is filled by it", async () => {
    const [mine, other] = [card("stocktaking", { id: "k1", number: "LD00-000007", state: "posted" }), card("stocktaking", { id: "k2", number: "LD00-000008", warehouseId: "second" })]
    respond = (call) => {
      if (call.url.startsWith(`${URL_OF("stocktaking")}?`)) return ok({ documents: [mine, other], more: false, mayWrite: true })
      if (call.url === `${URL_OF("surplus")}/fill?stocktaking=k1`) return ok({ lines: [{ itemId: "item-a", itemName: "Un", unit: "ədəd", quantity: "2.000", price: "100.00" }] })
      return server("surplus")(call)
    }
    await show(page("surplus", "new"))
    const select = at<HTMLSelectElement>('[data-testid="document-inventory"]')
    expect([...select.options].map((one) => one.text)).toEqual(["İnventarlaşdırma yoxdur", "LD00-000007, 10.05.2026 10:00:00"])
    await press(at('[data-testid="line-fill"]'))
    expect(at<HTMLButtonElement>('[data-testid="fill-by-stocktaking"]').disabled).toBe(true)
    await press(at('[data-testid="line-fill"]'))
    await choose('[data-testid="document-inventory"]', "k1")
    expect(at('[data-testid="document-inventory-open"]').getAttribute("href")).toBe("/warehouse/stocktakings/k1")
    await press(at('[data-testid="line-fill"]'))
    await press(at('[data-testid="fill-by-stocktaking"]'))
    await press(at('[data-testid="command-write"]'))
    expect(lastBody()).toMatchObject({ stocktakingId: "k1", lines: [{ itemId: "item-a", quantity: "2,000" }] })
  })
})
