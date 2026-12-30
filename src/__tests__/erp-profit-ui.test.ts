// @vitest-environment jsdom
/**
 * The screen of «Прибыль и налог» (ERP card 047l): what a month earned and what it is made of, the year, the tax and what is said of it. The company is invented; its figures are
 * what the counting itself made (how it counts is proved in erp-profit-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", params: {} as Record<string, string>, pushed: [] as string[] }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
const router = vi.hoisted(() => ({ push: (to: string) => { nav.pushed.push(to) }, replace: (to: string) => { nav.pushed.push(to) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/profit", useParams: () => nav.params, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))

import RAW from "./fixtures/erp-profit.json"
import { DocumentEntriesPage } from "@/components/erp/document-entries"
import { ProfitPage } from "@/components/erp/profit"
import { NO_SETTINGS } from "@/lib/erp/ledger-reports"
import { accessibleNavItems, isMenuEntry } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const SCENE = RAW as unknown as Record<string, Record<string, unknown>>
type Call = { method: string; url: string; body: unknown }
type Reply = { status?: number; body: unknown }
let calls: Call[] = []
let own: (call: Call) => Reply | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown): Reply => ({ body: { success: true, data } })
/** Which month of the scene is asked for; `said` — what is answered whatever is asked. */
let said: string | null = null
const books = (call: Call): Reply | null => {
  if (call.method !== "GET") return ok({})
  const url = new URL(call.url, "http://localhost")
  if (url.pathname !== "/api/v1/accounting/profit") return null
  return ok(SCENE[said ?? ({ "2026-11": "nov", "2026-08": "aug" } as Record<string, string>)[url.searchParams.get("month") ?? ""] ?? "dec"])
}

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem("ld-erp-look", "simple")
  calls = []; own = () => null; said = null; nav.query = ""; nav.params = {}; nav.pushed = []; onError.mockReset()
  window.history.replaceState(null, "", "/accounting/profit")
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true } }
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = own(call) ?? books(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); expect(onError).not.toHaveBeenCalled() })

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
const open = async (page: ReactNode, locale = "az") => {
  await act(async () => root.render(createElement(Provider, { locale, timeZone: "Asia/Baku", messages: JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")), onError }, page)))
  await settle()
  await settle()
}
const one = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => (one(id)?.textContent ?? "").replace(/\s+/g, " ").trim()
const press = async (id: string) => { expect(one(id), id).not.toBeNull(); await act(async () => one(id)!.click()); await settle(); await settle() }
const write = async (id: string, value: string) => {
  const field = one(id) as HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
  await settle()
}
const again = async () => { await act(async () => root.unmount()); root = createRoot(container) }
const choose = async (id: string, value: string) => { const field = one(id) as HTMLSelectElement; await act(async () => { field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })) }); await settle() }
const sent = () => calls.filter((call) => call.method !== "GET").map((call) => [call.method, new URL(call.url, "http://localhost").pathname.replace("/api/v1", ""), call.body])
const PROFIT = "/accounting/profit"
const show = (month: string, locale = "az") => { nav.query = month ? `month=${month}` : ""; return open(createElement(ProfitPage), locale) }
const steps = () => [...container.querySelectorAll('[data-testid^="step-"]')].map((step) => step.getAttribute("data-testid")!.replace("step-", ""))

describe("«Mənfəət və vergi»", () => {
  it("u4-D-15.1 u4-D-15.8: says what the month earned after the tax, and goes from the sales to it step by step", async () => {
    await show("2026-11", "ru")
    expect(text("profit-title")).toBe("Ноябрь: заработали 5 407,60 ₼")
    expect(steps()).toEqual(["sold", "cost", "markup", "selling", "office", "otherIn", "otherOut", "profit", "tax", "net"])
    expect([text("step-sold"), text("step-cost"), text("step-markup"), text("step-otherIn"), text("step-net")]).toEqual([
      "Продалибез НДС26 800,00 ₼", "Этот товар обошёлсязакупка, таможня, работа цеха− 15 900,00 ₼", "Осталось с продаж10 900,00 ₼", "Другие доходыкурс валюты, проценты, найденный товар+ 210,00 ₼", "Чистая прибыль5 407,60 ₼",
    ])
    // A step says what it is made of: the articles of the office, each a way into the report of its account and month.
    await act(async () => one("step-office")!.querySelector("button")!.click())
    expect(text("parts-office")).toBe("Əmək haqqı2 400,00 ₼İcarə900,00 ₼Rabitə və internet75,00 ₼")
    const link = new URL(one("parts-office")!.querySelector("a")!.getAttribute("href")!, "http://localhost")
    expect([link.pathname, link.searchParams.get("from"), link.searchParams.get("to"), JSON.parse(link.searchParams.get("settings")!)]).toEqual(["/accounting/reports/account", "2026-11-01", "2026-11-30", { account: "721.04", order: "sum", corrBySubaccounts: true }])
    expect(NO_SETTINGS.account).not.toBe("721.04")
    // The same since January, with the report of the whole time.
    await press("ladder-period-year")
    expect([text("step-profit"), text("step-tax")]).toEqual(["Прибыль до налога18 369,00 ₼", "Налог на прибыльсчитается с начала года− 3 743,80 ₼"])
    await act(async () => one("step-sold")!.querySelector("button")!.click())
    expect(one("parts-sold")!.querySelector("a")!.getAttribute("href")).toContain("from=2026-01-01&to=2026-11-30")
  })

  it("u4-D-15.8: the year is twelve columns, and each opens its month; a loss is said to be one", async () => {
    await show("2026-11")
    expect([...one("profit-year")!.querySelectorAll<HTMLButtonElement>('[data-testid^="profit-month-"]')].map((column) => column.disabled)).toEqual([true, true, true, true, false, false, false, false, false, false, false, false])
    expect([one("profit-month-2026-11")!.getAttribute("aria-pressed"), (one("year-earlier") as HTMLButtonElement).disabled]).toEqual(["true", true])
    await press("profit-month-2026-08")
    expect([calls.at(-1)!.url, window.location.search, text("profit-title")]).toEqual([`/api/v1${PROFIT}?month=2026-08`, "?month=2026-08", "Avqust: 625,60 ₼ zərər"])
    // The loss took back a part of the tax: it is an income of the month here.
    expect([text("step-tax"), text("profit-tax-says")]).toEqual(["Vergi geri qayıdıbil gözlənildiyindən zəif gedir+ 156,40 ₼", "Avqust: 156,40 ₼ geri qayıdıb, il zəif gedir"])
  })

  it("u4-D-15.3 u4-D-15.4: the tax line by line, what is left of it leads to the payment, and what does not lower it is said here", async () => {
    await show("2026-11", "ru")
    expect([text("profit-tax-says"), text("tax-profit"), text("tax-notDeducted"), text("tax-year"), one("tax-losses")]).toEqual(["За ноябрь: 1 439,40 ₼", "Прибыль с начала года18 369,00 ₼", "Расходы, которые налог не уменьшают+ 350,00 ₼", "20 % от 18 719,00 ₼3 743,80 ₼", null])
    expect(text("tax-left")).toBe("Осталось заплатить за закрытые месяцы1 104,40 ₼посчитано 2 304,40 ₼, заплачено 1 200,00 ₼Заплатить")
    expect(one("tax-pay")!.getAttribute("href")).toBe("/accounting/bank/out/new?operation=tax&against=521.04.1&sum=1104.40&organization=le1")
    await press("tax-change")
    expect([(one("note-notDeducted") as HTMLInputElement).value, (one("note-losses") as HTMLInputElement).value]).toEqual(["350,00", ""])
    await write("note-losses", "çox"); await press("note-save")
    expect([text("problem-note-losses"), sent()]).toEqual(["Впишите сумму числом, например 1 200,50", []])
    await write("note-notDeducted", ""); await write("note-losses", "1 200,5"); await press("note-save")
    expect(sent()).toEqual([["POST", PROFIT, { action: "note", legalEntityId: "le1", month: "2026-11", notDeducted: "0", losses: "1200.5" }]])
  })

  it("u4-D-15.2 u4-D-15.6 u4-D-15.7: whether the month stands in the books, and the one thing to do about it", async () => {
    await show("2026-11")
    expect([one("profit-standing")!.dataset.state, text("profit-close"), one("profit-close")!.getAttribute("href"), one("profit-year-end")]).toEqual(["none", "Noyabrı bağla", "/accounting/month?month=2026-11&organization=le1", null])
    await again(); said = "late"; await show("2026-10", "ru")
    expect([one("profit-standing")!.dataset.state, text("profit-close")]).toEqual(["repeat", "Закрыть октябрь заново"])
    await again(); said = "whole"; await show("2026-12", "ru")
    expect([one("profit-standing")!.dataset.state, one("profit-entries")!.getAttribute("href"), one("profit-close")]).toEqual(["done", "/accounting/entries?document=doc1", null])
    expect(text("profit-year-end")).toBe("Конец годаПрибыль 2026 года перешла на счёт 342. 2027 год начинается с нуля.")
    // December itself is still going on: nobody is hurried to close it.
    await again(); said = null; await show("2026-12", "en")
    expect([text("profit-standing").slice(0, 26), one("profit-close")]).toEqual(["December is still going on", null])
  })

  it("u4-D-15.1 u4-D-15.5: the chief accountant begins the counting; a year begun in another program says what it had there", async () => {
    said = "off"; await show("2026-12", "ru")
    // What was earned is shown before anything is turned on; the tax is not.
    expect([text("profit-title"), one("profit-tax"), steps().at(-1)]).toEqual(["Декабрь: заработали 7 926,00 ₼", null, "profit"])
    expect(text("begin-earlier")).toContain("Впишите, что было с января до мая.")
    await write("begin-rate", "двадцать"); await press("begin-go")
    expect([text("problem-rate"), sent()]).toEqual(["Впишите ставку числом от 0 до 100", []])
    await write("begin-rate", "20"); await choose("begin-from", "2026-06"); await write("begin-earlierProfit", "-300,50"); await write("begin-earlierTax", "0"); await press("begin-go")
    expect(sent()).toEqual([["POST", PROFIT, { action: "begin", legalEntityId: "le1", month: "2026-06", rate: "20", retained: "343", earlierProfit: "-300.50", earlierTax: "0" }]])
    // Whoever only looks is told whose word it is; with every month closed for changes there is nothing to choose from.
    await again(); own = (call) => (call.method === "GET" ? ok({ ...SCENE.off, mayWrite: false }) : null); await show("2026-12", "ru")
    expect([text("begin-chief"), one("begin-go")]).toEqual(["Это включает главный бухгалтер.", null])
    await again(); own = () => ok({ ...SCENE.off, view: { ...(SCENE.off.view as object), mayBeginFrom: [] } }); await show("2026-12", "ru")
    expect([text("begin-closed"), one("begin-go")]).toEqual(["Все месяцы закрыты для изменений. Сначала откройте месяц.", null])
  })

  it("the settings change the rate and the account of December, and a refusal is said in words", async () => {
    await show("2026-11", "ru")
    await press("settings-open"); await write("settings-rate", "18,5"); await choose("settings-retained", "343"); await press("settings-save")
    expect(sent()).toEqual([["POST", PROFIT, { action: "change", legalEntityId: "le1", month: "2026-11", rate: "18.5", retained: "343" }]])
    own = (call) => (call.method === "POST" ? { status: 409, body: { success: false, code: "PROFIT_MONTHS_CLOSED" } } : null)
    await press("settings-stop")
    expect(text("settings-failed")).toBe("Сначала отмените закрытие месяцев, начиная с последнего: в них уже записаны прибыль и налог.")
  })

  it("u4-D-15.2 u4-D-15.6: the entries of the closing are told in groups: the month, its tax, the year", async () => {
    const side = (code: string, name: string, about: object[] = []) => ({ code, name, role: "manual", about, quantity: null, unit: "" }), result = [{ kind: "profitLoss", text: "Satışlardan mənfəət (zərər)" }]
    const entry = (kind: string, debit: object, credit: object, amount: string) => ({ kind, date: "2026-12-31T23:59:59", debit, credit, amount })
    own = (call) => (call.url.includes("/movements") ? ok({ movements: {
      document: { id: "doc1", kind: "month_operation", number: "NM00-000008", date: "2026-12-31T23:59:59", legalEntityName: "Nümunə Mebel MMC", counterpartyName: "", reversed: null }, owed: [], due: [], vatOffsets: [], saleVat: [], saleSettlements: [], vatPresented: [],
      entries: [entry("result.close", side("601.01.1", "Təşkilatın gəlirləri"), side("801", "Ümumi mənfəət (zərər)", result), "31200.00"), entry("result.close", side("801", "Ümumi mənfəət (zərər)", result), side("721.04", "İnzibati işçi heyəti üzrə xərclər", [{ kind: "costItems", text: "Əmək haqqı" }]), "2400.00"),
        entry("result.tax", side("901", "Cari mənfəət vergisi üzrə xərclər"), side("521.04.1", "Büdcə ilə hesablaşmalar"), "1585.20"), entry("result.year", side("801", "Ümumi mənfəət (zərər)"), side("342", "Mühasibat uçotu siyasəti"), "20966.00")],
    } }) : null)
    nav.query = "document=doc1"; await open(createElement(DocumentEntriesPage), "ru")
    const page = container.textContent!.replace(/\s+/g, " ")
    for (const word of ["Доходы и расходы сложились в прибыль", "Налог на прибыль", "Прибыль года"]) expect(page).toContain(word)
  })

  it("a company with no sale yet sees an example, and the page is in the menu of the accounting", async () => {
    for (const [locale, title] of [["az", "Mənfəət və vergi"], ["ru", "Прибыль и налог"], ["en", "Profit and tax"]]) {
      said = "empty"; await show("", locale)
      expect([text("profit-title"), steps(), one("profit-year")]).toEqual([title, ["sold", "cost", "markup", "office", "profit", "tax", "net"], null])
      await again()
    }
    const entries = (modules: Record<string, boolean>) => accessibleNavItems({ role: "admin", modules, plan: "enterprise", addons: [], hiddenModules: [] } as unknown as Parameters<typeof accessibleNavItems>[0]).filter(isMenuEntry).map((item) => item.href)
    expect(entries({ accounting: true })).toContain(PROFIT); expect(entries({ accounting: false, warehouse: true })).not.toContain(PROFIT)
  })
})
