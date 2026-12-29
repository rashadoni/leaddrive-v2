// @vitest-environment jsdom
/**
 * The «Finance» panel on the real screen with the real Azerbaijani words (owner 2026-12-27, docs/mockups/finance-bank —
 * «Давай, строй»): how much there is and what will be left, what waits today — a row a kind — the months with what each
 * went on, every figure opening its payments, the sections, and the addresses the former tabs lead to. What the figures
 * are is finance-panel-postgres.test.ts.
 */
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import az from "../../messages/az.json"
import type { FinancePanel as PanelData } from "@/lib/finance/panel-types"
import type { MoneyYearAnswer } from "@/lib/finance/money/store"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return {
    ...actual, useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
const session = { data: { user: { id: "u-1", organizationId: "org-1", role: "admin", modules: {} as Record<string, boolean>, orgModules: { finance: true, vat_declaration: true } } }, status: "authenticated" }
vi.mock("next-auth/react", () => ({ useSession: () => session }))
const place = vi.hoisted(() => ({ search: "", pushed: [] as string[], replaced: [] as string[] }))
vi.mock("next/navigation", () => {
  const router = { push: (to: string) => { place.pushed.push(to) }, replace: (to: string) => { place.replaced.push(to) } }
  return { useRouter: () => router, usePathname: () => "/finance", useSearchParams: () => new URLSearchParams(place.search) }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {}, useTour: () => ({}) }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
vi.mock("@/components/setup-helper/setup-helper-invite", () => ({ SetupHelperInvite: () => null }))
vi.mock("@/components/finance/vat-dashboard", () => ({ VatDashboard: () => createElement("i", { "data-testid": "vat" }) }))

import FinancePage from "@/app/(dashboard)/finance/page"
import { FinancePanel } from "@/components/finance/panel/finance-panel"

const w = az.finance.panel
const panel = (over: Partial<PanelData> = {}): PanelData => ({
  today: "2026-12-28", currency: "AZN", figures: { currency: "AZN", cash: 14060, owed: { total: 20206.5, late: 16116.5 }, owe: { total: 11983, late: 1416 } },
  others: [{ currency: "USD", cash: 3400, owed: { total: 200, late: 0 }, owe: { total: 0, late: 0 } }], free: null, statement: { on: "2026-12-28", unknown: 0, desk: true },
  todo: [
    { kind: "bank", count: 214, sure: 6 }, { kind: "late", count: 4, sums: [{ currency: "AZN", amount: 16116.5 }, { currency: "USD", amount: 200 }], top: "Xəzər MMC" },
    { kind: "pay", count: 3, late: 1, sums: [{ currency: "AZN", amount: 1416 }], top: "Çap MMC" }, { kind: "agree", count: 1, sums: [{ currency: "AZN", amount: 5900 }], top: "Texno MMC" }, { kind: "vat", count: 3, month: "2026-12", days: 23 },
  ],
  books: null,
  tiles: {
    receivables: { open: 6 }, recurring: { count: 4 }, payables: { open: 0 }, monthly: { count: 0 }, bank: { accounts: 2, desk: true }, funds: { count: 3, sums: [{ currency: "AZN", amount: 12400 }] },
    eqaime: { count: 80, unchecked: 2, readAt: "2026-12-27T10:00:00.000Z" }, vat: { month: "2026-12", sum: 0, state: "questions", questions: 3, due: "2027-01-20", setUp: true },
  }, empty: false, ...over,
})
const months = (over: Record<number, { came: number; went: number; plan?: number; noDay?: number }>): MoneyYearAnswer["months"] => Array.from({ length: 12 }, (_, index) => ({ came: 0, went: 0, plan: null, noDay: 0, ...over[index + 1] }))
const twelve = (month: number, amount: number, also: Record<number, number> = {}) => Array.from({ length: 12 }, (_, index) => (index + 1 === month ? amount : also[index + 1] ?? 0))
const year = (over: Partial<MoneyYearAnswer> = {}): MoneyYearAnswer => ({
  year: 2026, currency: "AZN", months: months({ 11: { came: 500, went: 700 }, 12: { came: 19946.5, went: 12050, plan: 15000, noDay: 1 } }),
  went: [{ category: "bank:salary", months: twelve(12, 7100, { 11: 700 }) }, { category: "İcarə", months: twelve(12, 2400) }, { category: "bank:new", months: twelve(12, 2486) }, { category: null, months: twelve(12, 64) }],
  currencies: ["AZN", "USD"], years: [2025, 2026], thisMonth: 11, ...over,
})

let container: HTMLDivElement
let root: Root
let answers: Record<string, unknown>
let asked: string[]
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  place.search = ""; place.pushed.length = 0; place.replaced.length = 0; asked = []; session.data.user.role = "admin"; session.data.user.modules = {}
  answers = { "/api/finance/panel": panel(), "/api/finance/money/year": year() }
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => { const url = new URL(String(input), "http://localhost"); asked.push(url.pathname + url.search); const data = answers[url.pathname]; return new Response(JSON.stringify({ data: data ?? null }), { status: data === undefined ? 500 : 200 }) }))
  container = document.createElement("div")
  document.body.appendChild(container)
})
afterEach(async () => { await act(async () => { root.unmount() }); container.remove(); vi.unstubAllGlobals() })

const settle = async () => { for (let turn = 0; turn < 6; turn++) await act(async () => { await new Promise((done) => setTimeout(done, 0)) }) }
const show = async (screen: ComponentType = FinancePanel) => {
  root = createRoot(container)
  await act(async () => { root.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, createElement(screen))) })
  await settle()
}
const find = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`)
const press = async (target: Element | null) => { expect(target).toBeTruthy(); await act(async () => { (target as HTMLElement).click() }); await settle() }
const text = (id: string) => find(id)?.textContent?.replace(/\s+/g, " ") ?? ""

describe("the money now", () => {
  it("is in the bank and in cash, with what is owed both ways and what is left if everybody pays", async () => {
    await show()
    expect(text("money-today")).toContain(w.cash.both)
    expect(text("today-cash")).toBe("14 060,00 ₼")
    expect(text("today-owed")).toBe("Debitor borcları16 116,50 ₼ gecikir+20 206,50 ₼")
    expect(text("today-owe")).toContain("−11 983 ₼")
    expect(text("today-left")).toContain("22 283,50 ₼")
    expect([find("today-owed")!.getAttribute("href"), find("today-owe")!.getAttribute("href")]).toEqual(["/invoices?view=customers", "/finance/pay"])
    // dollars stand beside and are never added; a press asks for them
    expect(text("today-USD")).toBe("3 400,00 $")
    await press(find("today-USD"))
    expect(asked).toContain("/api/finance/panel?currency=USD")
  })

  it("is not known without a statement: said in words, and nothing is counted from a zero", async () => {
    answers["/api/finance/panel"] = panel({ figures: { currency: "AZN", cash: null, owed: { total: 0, late: 0 }, owe: { total: 100, late: 0 } }, statement: { on: null, unknown: 1, desk: false } })
    await show()
    expect(text("today-cash")).toBe(w.cash.none)
    expect(text("today-left")).toBe(`Qalacaq${w.leftUnknown}—`)
    expect(text("today-owed")).toContain(w.fine)
    expect(find("today-upload")!.getAttribute("href")).toBe("/finance/bank?job=bank-statement")
  })

  it("a debt larger than everything is a minus", async () => {
    answers["/api/finance/panel"] = panel({ figures: { currency: "AZN", cash: 100, owed: { total: 0, late: 0 }, owe: { total: 400, late: 0 } } })
    await show()
    expect(text("today-left")).toMatch(/[−-]300,00 ₼/)
  })
})

describe("what waits today", () => {
  it("is a row a kind and a button a row, however many there are, and each leads to its own work", async () => {
    await show()
    const rows = [...find("panel-todo")!.querySelectorAll("li")]
    expect(rows.map((one) => [one.dataset.testid, one.querySelector("a")!.textContent, one.querySelector("a")!.getAttribute("href")])).toEqual([
      ["todo-bank", w.todo.check, "/finance/bank?view=questions&check=1"], ["todo-late", w.todo.remind, "/invoices?group=late"], ["todo-pay", w.todo.pay, "/finance/pay?group=late"],
      ["todo-agree", w.todo.see, "/finance/pay?group=ask"], ["todo-vat", w.todo.answer, "/finance?tab=vat"],
    ])
    expect(text("todo-bank")).toContain("Bankda 214 yeni əməliyyat")
    expect(text("todo-late")).toContain("4 müştəri ödənişi gecikdirirCəmi 16 116,50 ₼ + 200,00 $, ən böyüyü Xəzər MMC")
    expect(text("todo-pay")).toContain("1 ödənişiniz gecikirÇap MMC, 1 416,00 ₼")
  })

  it("a reader is offered to look, not to do", async () => {
    session.data.user.role = "viewer"
    await show()
    expect([...find("panel-todo")!.querySelectorAll("a")].map((one) => one.textContent)).toEqual([w.todo.see, w.todo.see, w.todo.see, w.todo.open, w.todo.see])
    expect(find("todo-bank")!.querySelector("a")!.getAttribute("href")).toBe("/finance/bank?view=questions")
    expect(text("today-upload")).toBe(w.cash.openBank)
  })

  it("with nothing waiting says so", async () => {
    answers["/api/finance/panel"] = panel({ todo: [] })
    await show()
    expect(text("panel-calm")).toBe(`${w.todo.calm}${w.todo.calmText}`)
  })
})

describe("the months", () => {
  it("open on this one: what came, what went, what it went on — and every figure opens its payments", async () => {
    await show()
    expect(text("picked-month")).toBe("Dekabr")
    expect([text("month-came"), text("month-went"), text("month-left")]).toEqual(["Gəlib+19 946,50", "Gedib−12 050", "+7 896,50"])
    expect([...document.querySelectorAll<HTMLElement>('[data-testid="went-on"]')].map((one) => [one.dataset.category, one.textContent!.replace(/\s+/g, " ")])).toEqual([["bank:salary", "Əmək haqqı7 100"], ["İcarə", "İcarə2 400"], ["bank:new", "Hələ yoxlanmayıb2 486"]])
    expect(text("went-rest")).toBe("Qalanları: 64")
    expect(text("no-day")).toContain("1 ödənişin günü məlum deyil")
    await press(find("month-came"))
    await press(document.querySelector('[data-category="bank:new"]'))
    await press(find("month-payments"))
    expect(place.pushed).toEqual(["/finance/bank?view=money&period=2026-12&currency=AZN&side=in", "/finance/bank?view=money&period=2026-12&currency=AZN&side=out&category=bank%3Anew", "/finance/bank?view=money&period=2026-12&currency=AZN"])
  })

  it("another month and the whole year; an empty month is not pressed", async () => {
    await show()
    await press(find("month-11"))
    expect([text("picked-month"), text("month-left")]).toEqual(["Noyabr", "−200"])
    expect(find("no-day")).toBeNull()
    expect(find<HTMLButtonElement>("month-5")!.disabled).toBe(true)
    await press(find("whole-year"))
    expect([text("picked-month"), text("month-went")]).toEqual(["2026 ili", "Gedib−12 750"])
    await press(find("month-went"))
    expect(place.pushed).toEqual(["/finance/bank?view=money&period=2026&currency=AZN&side=out"])
  })

  it("another year and another currency are asked for, and the file is of the shown year", async () => {
    await show()
    expect(asked).toContain("/api/finance/money/year?currency=AZN")
    answers["/api/finance/money/year"] = year({ year: 2025, thisMonth: null, months: months({}), went: [] })
    await press(find("year-2025"))
    expect(asked.at(-1)).toBe("/api/finance/money/year?year=2025&currency=AZN")
    expect(text("months-empty")).toBe(w.months.nothingYear)
    expect(find("panel-excel")!.getAttribute("href")).toBe("/api/finance/dashboard/export?year=2025")
  })
})

describe("the sections", () => {
  it("say what is in each now; a role that does not read invoices has no invoices there", async () => {
    await show()
    const tile = (id: string) => [text(`panel-tile-${id}`), find(`panel-tile-${id}`)!.getAttribute("href")]
    expect(tile("invoices")).toEqual(["Hesab-fakturalar6 ödənilməyib", "/invoices"])
    expect(tile("pay")).toEqual(["Kreditor borclarıHamısı ödənilib", "/finance/pay"])
    expect(tile("monthly")[0]).toContain(w.wall.notYet)
    expect(tile("bank")).toEqual(["Bank2 hesab və kassa", "/finance/bank"])
    expect(tile("eqaime")[0]).toContain("2 qaimə yoxlanmayıb")
    expect(tile("vat")[0]).toContain("3 sual, 23 gün qalıb")
  })

  it("a company with nothing yet is told where to begin", async () => {
    answers["/api/finance/panel"] = panel({ empty: true, todo: [] })
    await show()
    expect(["first-bank", "first-invoice", "first-bill"].map((id) => find(id)?.getAttribute("href"))).toEqual(["/finance/bank?job=bank-statement", "/invoices/create", "/finance/pay/new"])
    expect(container.textContent).toContain(w.first.sample)
    expect(find("money-today")).toBeNull()
  })
})

describe("what of the money is free", () => {
  it("stands under the sum and leads to the money set aside; more set aside than there is — is said so; nothing known — nothing said", async () => {
    answers["/api/finance/panel"] = panel({ free: { setAside: 7860, left: 6200 } })
    await show()
    expect(text("today-free")).toBe("Bundan sərbəst6 200,00 ₼7 860 ₼ ayrılıb")
    expect(find("today-free")!.getAttribute("href")).toBe("/finance/funds")
    await act(async () => { root.unmount() })
    answers["/api/finance/panel"] = panel({ free: { setAside: 7860, left: -2800 } })
    await show()
    expect(text("today-free")).toBe("Bundan sərbəst−2 800,00 ₼ayrılan pul 2 800 ₼ çoxdur")
    await act(async () => { root.unmount() })
    answers["/api/finance/panel"] = panel({ free: null })
    await show()
    expect(find("today-free")).toBeNull()
  })
})

describe("the former addresses", () => {
  it("lead to the screens the tabs became; what stayed a tab stays", async () => {
    const goes = async (search: string) => { place.search = search; place.replaced.length = 0; await show(FinancePage); const to = place.replaced[0] ?? null; await act(async () => { root.unmount() }); return to }
    expect(await goes("tab=bank")).toBe("/finance/bank")
    expect(await goes("tab=bank&job=bank-statement")).toBe("/finance/bank?job=bank-statement")
    expect(await goes("tab=payments")).toBe("/finance/bank?view=money")
    expect(await goes("tab=payments&view=bank-accounts")).toBe("/finance/bank?view=accounts")
    expect(await goes("tab=payments&view=orders")).toBe("/finance/pay")
    expect(await goes("tab=payments&paymentOrderId=o1")).toBe("/finance/pay/order-o1")
    expect(await goes("tab=overview")).toBe("/finance")
    expect(await goes("tab=receivables")).toBe("/invoices?view=customers")
    expect(await goes("tab=payables&billId=b1")).toBe("/finance/pay/bill-b1")
    expect(await goes("tab=funds")).toBe("/finance/funds")
    expect(await goes("tab=vat")).toBeNull()
  })
})

describe("beside «Mühasibat»", () => {
  const b = az.financeBooks
  it("what waits in the books and the debts only they know of are said under the figures, never in them", async () => {
    session.data.user.modules = { accounting: true }
    answers["/api/finance/panel"] = panel({ books: { waiting: 3, owe: { count: 4, amount: 18430.6 }, owed: { count: 2, amount: 5200 } }, todo: [{ kind: "take", count: 2, year: "2026", sums: [{ currency: "AZN", amount: 1770 }], top: "Sahil MMC" }] })
    await show()
    expect(text("panel-books")).toContain("3 bank əməliyyatı cavab gözləyir. Burada hesabı olmayan qaimələr üzrə 18 430,60 ₼ borcunuz var. Belə qaimələr üzrə müştərilər sizə 5 200,00 ₼ borcludur. Bu borclar yuxarıdakı rəqəmlərə daxil deyil.")
    expect(find("panel-books-go")!.getAttribute("href")).toBe("/accounting/bank/statement")
    expect(text("today-owe")).toContain("−11 983 ₼")
    expect(find("todo-take")!.querySelector("a")!.getAttribute("href")).toBe("/finance/bank?view=money&side=take&period=2026")
    expect(text("todo-take")).toContain("Müştərilərin 2 ödənişi uçota düşməyibCəmi 1 770,00 ₼.")
  })

  it("with nothing waiting there, nothing is said; debts alone lead to the debts", async () => {
    session.data.user.modules = { accounting: true }
    answers["/api/finance/panel"] = panel({ books: { waiting: 0, owe: { count: 0, amount: 0 }, owed: { count: 0, amount: 0 } } })
    await show()
    expect(find("panel-books")).toBeNull()
    await act(async () => { root.unmount() })
    answers["/api/finance/panel"] = panel({ books: { waiting: 0, owe: { count: 1, amount: 118 }, owed: { count: 0, amount: 0 } } })
    await show()
    expect([find("panel-books-go")!.getAttribute("href"), find("panel-books-go")!.textContent]).toEqual(["/accounting/contracts", b.panel.act])
  })
})
