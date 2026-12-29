// @vitest-environment jsdom
/** ERP card 014: the frame of a document and its list, and «Способ расчёта НДС», as a person sees them. */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[] }))
const router = vi.hoisted(() => ({ push: () => {}, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse", useSearchParams: () => new URLSearchParams() }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
// Nobody here writes payments: «Əsasında yaratmaq» offers the documents of the warehouse only.
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1" } }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { DocumentForm, DocumentList } from "@/components/erp/document-frame"
import { VatCalculationForm } from "@/components/erp/vat-calculation"
import { documentTotals, formatFigure, lineFigures, type LineFigures } from "@/lib/erp/document-math"
import { commandsOf, documentDateText, documentNumber } from "@/lib/erp/documents"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } = () => ({ status: 404, body: { code: "NOT_FOUND" } })
let container: HTMLDivElement
let root: Root
const onError = vi.fn()

beforeEach(() => {
  calls = []
  nav.replaced = []
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    const call = { method: init?.method ?? "GET", url, body }
    calls.push(call)
    const answer = respond(call)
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
const ok = (data: unknown) => ({ body: { success: true, data } })
const buttons = () => [...container.querySelectorAll('[data-testid="document-commands"] button')].map((button) => button.textContent?.trim())

const ENTITIES = [{ id: "ld", name: "LD TEST MMC" }]
const LINE = { lineNo: 1, itemId: "item-a", itemName: "Un", unit: "ədəd", quantity: "850.000", price: "199.99", amount: "169991.50", vatRate: "18", vat: "30598.4700", total: "200589.97" }
const CARD = {
  id: "d1", kind: "receipt", legalEntityId: "ld", legalEntityName: "LD TEST MMC", number: "LD00-000001", date: "2024-09-20T12:00:00",
  state: "draft", priceMode: "on_top", comment: "", authorName: "admin", totals: { amount: "169991.50", vat: "30598.47", total: "200589.97" },
  lines: [LINE], commands: ["write", "mark"], updatedAt: "2026-12-22T10:00:00.000Z",
}
const form = (id: string | null) => createElement(DocumentForm, { kind: "receipt", id, title: "Mədaxil", back: { href: "/warehouse", label: "Anbar" }, pathOf: (one: string) => `/warehouse/receipts/${one}` })

describe("the numbers of a document", () => {
  it("u3-K-01#014: 850 × 199,99 = 169 991,50 and 18 % of it = 30 598,47, in an entry to the kopeck", () => {
    const line = lineFigures({ quantity: "850", price: "199,99", vatRate: "18" }, "on_top") as LineFigures
    expect([line.amount, line.vatEntry]).toEqual(["169991.50", "30598.47"])
    expect([formatFigure(line.amount, 2), formatFigure(line.vatEntry, 2)]).toEqual(["169 991,50", "30 598,47"])
  })

  it("u1-A-70: 15,254237 becomes 15,25; VAT 2,7450 has four places, «Cəmi» 18,00 two — half a kopeck up", () => {
    expect(lineFigures({ quantity: "1", price: "15,254237", vatRate: "18" }, "on_top")).toMatchObject({ price: "15.25", amount: "15.25", vat: "2.7450", total: "18.00" })
  })

  it("u1-A-69: three places for a quantity, two for money, a space between the thousands, a comma before the fraction", () => {
    expect(formatFigure("1234567.8915", 3)).toBe("1 234 567,892")
    expect(formatFigure("1000", 2)).toBe("1 000,00")
    expect(lineFigures({ quantity: "1 200,5", price: "1.234,567", vatRate: "0" }, "on_top")).toMatchObject({ quantity: "1200.500", price: "1234.57", amount: "1482101.29" })
    expect(lineFigures({ quantity: "bir", price: "1", vatRate: "18" }, "on_top")).toEqual({ problem: "quantity" })
    // Two numbers run into one («100,500» and «90.5») are no number, not ten million.
    expect(lineFigures({ quantity: "100,50090.5", price: "1", vatRate: "18" }, "on_top")).toEqual({ problem: "quantity" })
    expect(lineFigures({ quantity: "1,234,567.5", price: "1", vatRate: "0" }, "on_top")).toMatchObject({ quantity: "1234567.500" })
  })

  it("u3-N-09: «НДС в сумме» finds the VAT inside the amount; «Без НДС» carries none", () => {
    expect(lineFigures({ quantity: "1", price: "118", vatRate: "18" }, "in_sum")).toMatchObject({ amount: "118.00", vat: "18.0000", total: "118.00" })
    expect(lineFigures({ quantity: "1", price: "118", vatRate: "none" }, "on_top")).toMatchObject({ vat: "0.0000", total: "118.00" })
    expect(documentTotals([{ amount: "15.25", vatEntry: "2.75", total: "18.00" }, { amount: "118.00", vatEntry: "18.00", total: "118.00" }])).toEqual({ amount: "133.25", vat: "20.75", total: "136.00" })
  })

  it("u1-A-68#014: the prefix, «00-» and six digits; without a prefix the places are zeros", () => {
    expect([documentNumber("LD", 1), documentNumber("L2", 1), documentNumber("", 18)]).toEqual(["LD00-000001", "L200-000001", "0000-000018"])
  })
})

describe("the form of a document", () => {
  it("u4-D-1.1#014: a new document offers «Yaz» (and, since card 015, «Keçir»); the number comes when it is written", async () => {
    respond = (call) => {
      if (call.url.endsWith("/documents/receipt/new")) return ok({ document: { legalEntityId: "ld", date: "2026-12-22T10:15:30", priceMode: "on_top", commands: commandsOf(null) }, legalEntities: ENTITIES })
      if (call.method === "POST") return { status: 201, body: { success: true, data: { document: { ...CARD, lines: [], totals: { amount: "0.00", vat: "0.00", total: "0.00" } } } } }
      return ok({})
    }
    await show(form(null))
    expect(buttons()).toEqual(["Keçir və bağla", "Yaz", "Keçir"])
    for (const missing of ["Çap", "ДтКт", "Əsasında yaratmaq"]) expect(container.textContent).not.toContain(missing)
    expect(at<HTMLInputElement>('[data-testid="document-number"]').placeholder).toBe("Yazılanda veriləcək")
    // A browser shows the seconds; jsdom adds the milliseconds to the value.
    expect(at<HTMLInputElement>('[data-testid="document-date"]').value.slice(0, 19)).toBe("2026-12-22T10:15:30")
    await press(at('[data-testid="command-write"]'))
    expect(calls.find((one) => one.method === "POST")).toMatchObject({ url: "/api/v1/warehouse/documents/receipt", body: { legalEntityId: "ld", date: "2026-12-22T10:15:30", priceMode: "on_top", lines: [] } })
    expect(nav.replaced).toEqual(["/warehouse/receipts/d1"])
  })

  it("u1-A-14: the lines have «ƏDV %», «ƏDV» and «Cəmi»; the head has no field «Status»", async () => {
    respond = () => ok({ document: CARD, legalEntities: ENTITIES })
    await show(form("d1"))
    expect([...container.querySelectorAll('[data-testid="document-lines"] thead th')].map((th) => th.textContent).slice(0, 8))
      .toEqual(["N", "Nomenklatura", "Miqdar", "Qiymət", "Məbləğ", "ƏDV %", "ƏDV", "Cəmi"])
    expect(text('[data-testid="line-amount-1"]')).toBe("169 991,50")
    expect(text('[data-testid="line-vat-1"]')).toBe("30 598,4700")
    expect(text('[data-testid="line-total-1"]')).toBe("200 589,97")
    expect(text('[data-testid="total-vat"]')).toBe("30 598,47")
    expect(at<HTMLInputElement>('[data-testid="document-number"]').value).toBe("LD00-000001")
    const head = [...container.querySelectorAll('[data-testid="document-head"] label')].map((label) => label.textContent)
    expect(head).toEqual(["Nömrə", "Tarix", "Təşkilat"])
  })

  it("u1-A-70: a price typed with six places is shown with two, and the line counts from it", async () => {
    respond = () => ok({ document: { ...CARD, lines: [{ ...LINE, quantity: "1.000", price: "1.00", amount: "1.00", vat: "0.1800", total: "1.18" }] }, legalEntities: ENTITIES })
    await show(form("d1"))
    await type(at<HTMLInputElement>('[data-testid="line-price-1"]'), "15,254237")
    expect(at<HTMLInputElement>('[data-testid="line-price-1"]').value).toBe("15,25")
    expect(text('[data-testid="line-vat-1"]')).toBe("2,7450")
    expect(text('[data-testid="line-total-1"]')).toBe("18,00")
  })

  it("u1-A-69: a quantity typed «1200,5» is shown «1 200,500», a sum with a space between the thousands", async () => {
    respond = () => ok({ document: { ...CARD, lines: [{ ...LINE, quantity: "1.000", price: "2.00", amount: "2.00", vat: "0.3600", total: "2.36" }] }, legalEntities: ENTITIES })
    await show(form("d1"))
    await type(at<HTMLInputElement>('[data-testid="line-quantity-1"]'), "1200,5")
    expect(at<HTMLInputElement>('[data-testid="line-quantity-1"]').value).toBe("1 200,500")
    expect(text('[data-testid="line-amount-1"]')).toBe("2 401,00")
    await type(at<HTMLInputElement>('[data-testid="line-quantity-1"]'), "-1")
    await press(at('[data-testid="command-write"]'))
    expect(at('[data-testid="problem-quantity-1"]').textContent).toBe("Miqdarı yazın: sıfırdan az olmayan rəqəm")
    expect(calls.some((one) => one.method === "PATCH")).toBe(false)
  })

  it("u3-N-09: «Qiymətlər və valyuta» switches «Əlavə ƏDV» and «ƏDV cəmi», and the lines count again", async () => {
    respond = () => ok({ document: { ...CARD, lines: [{ ...LINE, quantity: "1.000", price: "118.00", amount: "118.00", vat: "21.2400", total: "139.24" }] }, legalEntities: ENTITIES })
    await show(form("d1"))
    expect(at('[data-testid="document-prices"] legend').textContent).toBe("Qiymətlər və valyuta")
    expect([...container.querySelectorAll('[data-testid="document-prices"] label')].map((label) => label.textContent)).toEqual(["Əlavə ƏDV", "ƏDV cəmi", "ƏDV qiymətə daxil et"])
    await press(at('[data-testid="price-mode-in_sum"]'))
    expect([text('[data-testid="line-vat-1"]'), text('[data-testid="line-total-1"]')]).toEqual(["18,0000", "118,00"])
    await press(at('[data-testid="command-write"]'))
    expect(calls.find((one) => one.method === "PATCH")).toMatchObject({ url: "/api/v1/warehouse/documents/receipt/d1", body: { priceMode: "in_sum", updatedAt: CARD.updatedAt, lines: [{ itemId: "item-a", quantity: "1,000", price: "118,00", vatRate: "18" }] } })
  })

  it("u4-D-1.5#014: «Silinmə üçün işarələ» strikes the document through, «İşarəni götür» brings it back", async () => {
    let state = "draft"
    respond = (call) => {
      if (call.method === "POST" && call.url.endsWith("/mark")) state = "marked"
      if (call.method === "POST" && call.url.endsWith("/unmark")) state = "draft"
      return ok({ document: { ...CARD, state, commands: commandsOf(state as "draft" | "marked") }, legalEntities: ENTITIES })
    }
    await show(form("d1"))
    expect(buttons()).toEqual(["Keçir və bağla", "Yaz", "Keçir", "Əsasında yaratmaq", "Əlaqəli sənədlər", "Çap", "Silinmə üçün işarələ"])
    await press(at('[data-testid="command-mark"]'))
    expect(calls.some((one) => one.method === "POST" && one.url === "/api/v1/warehouse/documents/receipt/d1/mark")).toBe(true)
    expect(buttons()).toEqual(["Yaz", "Əlaqəli sənədlər", "İşarəni götür"])
    expect(at("h1 span").className).toContain("line-through")
    expect(container.querySelector('[data-testid="document-marked"]')).toBeTruthy()
    await press(at('[data-testid="command-unmark"]'))
    expect(buttons()).toEqual(["Keçir və bağla", "Yaz", "Keçir", "Əsasında yaratmaq", "Əlaqəli sənədlər", "Çap", "Silinmə üçün işarələ"])
  })

  it("u2-B-302#014: the list shows a document not posted and one marked struck through — no column «Status»", async () => {
    respond = () => ok({
      documents: [
        { ...CARD, id: "d2", number: "LD00-000002", state: "marked", date: "2024-09-21T09:30:00" },
        { ...CARD, id: "d1" },
      ],
      more: false, mayWrite: true,
    })
    await show(createElement(DocumentList, { kind: "receipt", title: "Mədaxil", back: { href: "/warehouse", label: "Anbar" }, pathOf: (one: string) => `/warehouse/receipts/${one}` }))
    const rows = [...container.querySelectorAll("[data-document]")]
    expect(rows.map((row) => [row.getAttribute("data-document"), row.getAttribute("data-state")])).toEqual([["LD00-000002", "marked"], ["LD00-000001", "draft"]])
    expect(rows[0].className).toContain("line-through")
    expect(rows[1].className).not.toContain("line-through")
    expect([...container.querySelectorAll("thead th")].map((th) => th.textContent)).not.toContain("Status")
    expect(at('a[data-testid="document-create"], [data-testid="document-create"] a').getAttribute("href")).toBe("/warehouse/receipts/new")
  })

  it("u2-B-304: the date is shown with the time, «20.09.2024 12:00:00»", async () => {
    expect(documentDateText("2024-09-20T12:00:00")).toBe("20.09.2024 12:00:00")
    respond = () => ok({ documents: [CARD], more: false, mayWrite: false })
    await show(createElement(DocumentList, { kind: "receipt", title: "Mədaxil", back: { href: "/warehouse", label: "Anbar" }, pathOf: (one: string) => `/warehouse/receipts/${one}` }))
    expect(at('[data-document="LD00-000001"]').textContent).toContain("20.09.2024 12:00:00")
    expect(container.querySelector('[data-testid="document-create"]')).toBeNull()
  })
})

describe("«Способ расчёта НДС»", () => {
  it("u3-N-09a: «Əlavə ƏDV» until changed; the choice is saved for the whole company", async () => {
    let saved = "on_top"
    respond = (call) => {
      if (call.method === "PUT") saved = (call.body as { vatCalculation: string }).vatCalculation
      return ok({ vatCalculation: saved, mayWrite: true })
    }
    await show(createElement(VatCalculationForm))
    expect(at<HTMLInputElement>('[data-testid="vat-calculation-on_top"]').checked).toBe(true)
    expect(at("legend").textContent).toBe("ƏDV hesablanma üsulu")
    await press(at('[data-testid="vat-calculation-in_sum"]'))
    await press(at('[data-testid="vat-calculation-save"]'))
    expect(calls.find((one) => one.method === "PUT")).toMatchObject({ url: "/api/v1/accounting/parameters", body: { vatCalculation: "in_sum" } })
    expect(saved).toBe("in_sum")
  })

  it("u3-N-09a: a reader sees the setting and cannot change it", async () => {
    respond = () => ok({ vatCalculation: "in_sum", mayWrite: false })
    await show(createElement(VatCalculationForm), "ru")
    expect(at<HTMLInputElement>('[data-testid="vat-calculation-in_sum"]').checked).toBe(true)
    expect(at<HTMLInputElement>('[data-testid="vat-calculation-on_top"]').disabled).toBe(true)
    expect(container.querySelector('[data-testid="vat-calculation-save"]')).toBeNull()
  })
})
