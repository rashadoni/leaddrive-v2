// @vitest-environment jsdom
/**
 * «Məhsul üzrə qazanc» on the real screen with the real Azerbaijani words (owner 2026-12-27, docs/mockups/owner-money).
 * What the books say is erp-returns-postgres.test.ts; the rules — lib-product-profit.test.ts.
 */
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import { profitReport, type ProfitReport } from "@/lib/reports/product-profit"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return { ...actual, useLocale: () => "az", useTranslations: (namespace: string) => {
    if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }))
    return translators.get(namespace)
  } }
})
vi.mock("next/navigation", async () => {
  const { useEffect, useState } = await import("react")
  return { useRouter: () => ({}), usePathname: () => "/reports/products", useSearchParams: () => {
    const [query, setQuery] = useState(() => window.location.search)
    useEffect(() => { const read = () => setQuery(window.location.search); window.addEventListener("address", read); return () => window.removeEventListener("address", read) }, [])
    return new URLSearchParams(query)
  } }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { ProductProfitPage } from "@/components/reports/product-profit"

const row = (name: string, quantity: number, revenue: number, cost: number, costed = quantity) => ({ itemId: name, name, unit: "ədəd", quantity, revenue, cost, costed })
const report = (...rows: ReturnType<typeof row>[]) => profitReport(rows, { from: "2026-12-01", to: "2026-12-28" }, "AZN")
const CAFE = report(row("Dəst menyu", 412, 8240, 4120), row("Kofe", 1980, 5940, 3510), row("Səhər yeməyi", 864, 6048, 6688), row("Sifariş", 205, 2870, 3180), row("Limonad", 540, 2160, 0, 0))

let host: HTMLDivElement
let root: Root
let answer: { status: number; report: ProfitReport | null }
let asked: string[]
const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }); await act(async () => {}) }
const show = async (query = "") => { window.history.replaceState(null, "", `/reports/products${query}`); await act(async () => { root.render(createElement(ProductProfitPage)) }); await settle() }
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const words = (id: string) => at(id)?.textContent?.replace(/\u00a0/g, " ") ?? null
const names = () => [...host.querySelectorAll('[data-testid="profit-row"] b:first-child')].map((one) => one.textContent).filter((one) => /[a-zəı]/i.test(one ?? "") && !/₼/.test(one ?? ""))
const press = async (element: HTMLElement | null) => { await act(async () => { element!.click() }); await settle() }

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  asked = []
  answer = { status: 200, report: CAFE }
  const push = window.history.pushState.bind(window.history)
  vi.spyOn(window.history, "pushState").mockImplementation((...args) => { push(...args); window.dispatchEvent(new Event("address")) })
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(url); return new Response(JSON.stringify({ data: { report: answer.report } }), { status: answer.status }) }))
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
})
afterEach(async () => { await act(async () => { root.unmount() }); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("«Məhsul üzrə qazanc»", () => {
  it("names the worst loss, says why of the pressed one, and keeps what has no cost apart", async () => {
    await show()
    expect(words("profit-headline")).toBe("Səhər yeməyi zərər gətirir")
    expect(words("profit-hero")).toContain("Biri 7 ₼ qiymətə satılır, 7,74 ₼ başa gəlir.")
    expect(words("profit-total")).toBe("5 600 ₼")
    expect(names()).toEqual(["Dəst menyu", "Kofe", "Sifariş", "Səhər yeməyi"])
    await press([...host.querySelectorAll<HTMLElement>('[data-testid="profit-row"] button')].at(-1)!)
    expect(words("profit-why")).toContain("Zərərsiz olmaq üçün ƏDV-siz qiymət ən azı 7,75 ₼ olmalıdır.")
    expect(words("profit-unknown")).toContain("1 məhsulun maya dəyəri yoxdur")
    expect(words("profit-unknown")).toContain("Limonad")
    expect(at("profit-excel")?.getAttribute("href")).toBe("/api/v1/accounting/product-profit/export?period=month&lang=az")
  })

  it("the order and the period are changed by a press, the period lives in the address", async () => {
    await show()
    await press(at("order-losing"))
    expect(names()).toEqual(["Səhər yeməyi", "Sifariş"])
    await press(at("order-sold"))
    expect(names()[1]).toBe("Səhər yeməyi")
    await press(at("period-year"))
    expect([window.location.search, asked.at(-1)]).toEqual(["?period=year", "/api/v1/accounting/product-profit?period=year"])
  })

  it("an empty period, a closed report and a failure are said in words", async () => {
    answer.report = report()
    await show()
    expect([words("profit-headline"), at("profit-list"), at("profit-excel")]).toEqual(["Bu dövrdə hesablanası satış yoxdur", null, null])
    answer = { status: 403, report: null }
    await press(at("period-last"))
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Bu hesabatı malların maya dəyərini görən işçilər açır.")
    answer = { status: 500, report: null }
    await press(at("period-year"))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Hesabat açılmadı.")
  })
})
