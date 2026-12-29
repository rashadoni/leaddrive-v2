// @vitest-environment jsdom
/**
 * ERP card 037 as a person sees it: who owes and since when, where the money went, the invoices nobody paid, the cash book and «Печать» — simply and
 * as the program's own reports (the owner's pictures docs/mockups/erp-debts-cash). The server answers with the calculations themselves, over a few
 * documents counted by hand; what it keeps is proved in erp-debt-cash-reports-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const session = vi.hoisted(() => ({ user: { id: "u1", role: "admin", organizationId: "org", plan: "enterprise", addons: [] as string[], modules: { warehouse: true, accounting: true, finance: true } as Record<string, boolean> } }))
// The address is the only state of a report: the hooks follow `history` as Next does.
vi.mock("next/navigation", async () => {
  const react = await import("react")
  const watch = (changed: () => void) => { window.addEventListener("address", changed); return () => window.removeEventListener("address", changed) }
  const router = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }
  return {
    useRouter: () => router, usePathname: () => window.location.pathname, useParams: () => ({}),
    useSearchParams: () => { const query = react.useSyncExternalStore(watch, () => window.location.search); return react.useMemo(() => new URLSearchParams(query), [query]) },
  }
})
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { CashBookPage } from "@/components/erp/cash-book"
import { DebtReportPage } from "@/components/erp/debt-report"
import { LedgerHome } from "@/components/erp/ledger-home"
import { MoneyJournalPage } from "@/components/erp/money-journal"
import { MoneyReportPage } from "@/components/erp/money-report"
import { PrintCommand } from "@/components/erp/print-parts"
import { UnpaidReportPage } from "@/components/erp/unpaid-report"
import { cashBookDays, cashSheet, type CashBookRow } from "@/lib/erp/cash-book"
import { moneyFlow, moneyStanding, type MoneyMove } from "@/lib/erp/cash-reports"
import { debtAges, debtTurnover, readDebtDays, unpaidInvoices, type DebtMove, type OpenDebt } from "@/lib/erp/debt-reports"
import { dayFigures } from "@/lib/erp/money-documents"
import { debtAsked, debtQuery, moneyAsked, moneyQuery, periodAsked } from "@/lib/erp/money-report-request"
import { printFormOf } from "@/lib/erp/print-forms"
import { numberInWords, sumInWords } from "@/lib/erp/sum-words"
import { isMenuEntry, navItems } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
const LOCALES = ["az", "ru", "en"]
const TODAY = "2026-12-25"

// The books: three sales, a payment, an advance; two receipts; what came and went.

type Move = Pick<DebtMove, "counterpartyId" | "settlementDocumentId" | "documentId" | "debtKind" | "amount"> & { day: string }
const PARTIES: Record<string, { name: string; phone: string }> = { nar: { name: "Kafe Nar MMC", phone: "+994 50 555 22 33" }, bravo: { name: "Market Bravo MMC", phone: "" }, kofe: { name: "Kofe İdxal MMC", phone: "+994 12 555 77 00" } }
const DOCUMENTS = {
  s9: { party: "nar", kind: "sale", number: "LD00-000009", day: "2026-11-09", due: "2026-11-19", total: "3540.00" }, s18: { party: "nar", kind: "sale", number: "LD00-000018", day: "2026-12-20", due: "2027-01-10", total: "12980.00" },
  s8: { party: "bravo", kind: "sale", number: "LD00-000008", day: "2026-12-10", due: "2026-12-20", total: "4130.00" }, r31: { party: "kofe", kind: "receipt", number: "LD00-000031", day: "2026-12-10", due: "2026-12-24", total: "8260.00" },
} as const
type Id = keyof typeof DOCUMENTS
const ofSide = (side: string) => (Object.keys(DOCUMENTS) as Id[]).filter((id) => (side === "customer") === (DOCUMENTS[id].kind === "sale"))
const papers = { ...Object.fromEntries((Object.keys(DOCUMENTS) as Id[]).map((id) => [id, { id, kind: DOCUMENTS[id].kind, number: DOCUMENTS[id].number, date: `${DOCUMENTS[id].day}T12:00:00` }])), b48: { id: "b48", kind: "bank_in", number: "LD00-000048", date: "2026-12-15T10:00:00" } }
const move = (one: Move, from: string): DebtMove => ({ counterpartyId: one.counterpartyId, contractId: "c1", settlementDocumentId: one.settlementDocumentId, debtKind: one.debtKind, documentId: one.documentId, baseId: one.documentId, baseKind: papers[one.documentId as Id]?.kind ?? "bank_in", reversal: false, before: one.day < from, amount: one.amount })
const MOVES: Move[] = [
  ...ofSide("customer").map((id): Move => ({ counterpartyId: DOCUMENTS[id].party, settlementDocumentId: id, documentId: id, debtKind: "debt", amount: DOCUMENTS[id].total, day: DOCUMENTS[id].day })),
  { counterpartyId: "nar", settlementDocumentId: "b48", documentId: "b48", debtKind: "advance", amount: "7080.00", day: "2026-12-15" },
]
const money = (documentId: string, way: "in" | "out", amount: string, itemId: string, operation: string, accountId = "kb"): MoneyMove => ({ documentId, accountId, way, amount, operation, itemId, parts: [] })
const CASHFLOW = [
  money("b48", "in", "7080.00", "buyers", "customer_payment"), money("c21", "in", "2360.00", "buyers", "customer_payment", ""), money("o33", "out", "5900.00", "goods", "supplier_payment"), money("o9", "out", "2000.00", "inside", "to_bank", ""), money("o9", "in", "2000.00", "inside", "to_bank"),
]
const ARTICLES = { buyers: { key: "customer_payment", name: "Alıcılardan ödəniş" }, goods: { key: "supplier_payment", name: "Tədarükçülərə ödəniş" }, inside: { key: "own_transfer", name: "Daxili hərəkət" } }
const cash = (day: string, documentId: string, number: string, way: "in" | "out", amount: string, party: string, account: string): { day: string; row: CashBookRow } => ({ day, row: { documentId, kind: way === "in" ? "cash_in" : "cash_out", number, way, party, amount, reversal: false, wages: false, accounts: [account] } })
const CASH = [cash("2026-12-12", "c19", "19", "in", "590.00", "Market Bravo MMC", "211.01"), cash("2026-12-25", "c21", "21", "in", "2360.00", "Kafe Nar MMC", "211.01"), cash("2026-12-25", "o9", "9", "out", "2000.00", "AZ77, Kapital Bank", "223.01")]
const INVOICES = [
  { id: "i118", number: "118", date: "2026-12-10", due: "2026-12-24", counterpartyId: "nar", counterpartyName: "Kafe Nar MMC", phone: "+994 50 555 22 33", email: "", total: "14160.00", paid: "9440.00", currency: "AZN" },
  { id: "i121", number: "121", date: "2026-12-16", due: "2026-12-30", counterpartyId: "bravo", counterpartyName: "Market Bravo MMC", phone: "", email: "hesab@bravo.example", total: "8260.00", paid: "0.00", currency: "AZN" },
]

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let organizations: { id: string; name: string }[]
let instead: (path: string, query: URLSearchParams) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown) => ({ status: 200, body: { success: true, data } })

function books(call: Call): { status?: number; body: unknown } | null {
  const url = new URL(call.url, "http://x"), query = url.searchParams, path = url.pathname.replace("/api/v1/accounting", "")
  const other = instead(path, query)
  if (other) return other
  if (path === "/reports") return ok({ today: TODAY, accounts: [], organizations, saved: [], costFrom: null, maySave: true })
  if (path === "/reports/debts") {
    const asked = debtAsked(query)
    if (!asked) return { status: 400, body: { code: "REPORT_PERIOD" } }
    const mine = <T extends { counterpartyId: string }>(list: T[]) => list.filter((one) => !asked.counterparty || one.counterpartyId === asked.counterparty)
    const head = { side: asked.side, organization: "", legalEntityId: asked.organization, counterpartyId: asked.counterparty, today: TODAY, companies: PARTIES, contracts: { c1: "Müqavilə 12" }, papers }
    const on = asked.on || TODAY
    if (asked.report === "ages") {
      const debts = mine(ofSide(asked.side).filter((id) => DOCUMENTS[id].day <= on).map((id): OpenDebt => ({ counterpartyId: DOCUMENTS[id].party, contractId: "c1", documentId: id, amount: DOCUMENTS[id].total, day: DOCUMENTS[id].day, due: DOCUMENTS[id].due })))
      return ok({ ages: { ...head, on, ages: debtAges(debts, on, asked.days), advances: asked.side === "customer" ? "7080.00" : "0.00" }, organizations })
    }
    const period = periodAsked(asked, TODAY)
    return ok({ turnover: { ...head, period, ...debtTurnover(asked.side === "customer" ? mine(MOVES).filter((one) => one.day <= period.to).map((one) => move(one, period.from)) : []) }, organizations })
  }
  if (path === "/reports/money") {
    const asked = moneyAsked(query)!, period = periodAsked(asked, TODAY)
    const place = (accountId: string, name: string, number: string, amount: string) => ({ legalEntityId: "ld", accountId, name, number, amount })
    const standing = { ...moneyStanding([place("", "LD TEST MMC", "", "360.00"), place("kb", "Kapital Bank", "AZ77AIIB38060019447300934417", "3180.00")]), organization: "", legalEntityId: "", today: TODAY, on: asked.report === "standing" ? asked.on || TODAY : period.to }
    if (asked.report === "standing") return ok({ standing, organizations })
    const flow = moneyFlow("0", CASHFLOW.filter((one) => !asked.place || one.accountId === (asked.place === "cash" ? "" : asked.place)))
    const items = asked.article ? flow.items.filter((one) => one.way === asked.article!.way && one.id === asked.article!.id) : flow.items.map((one) => ({ ...one, documents: [] }))
    return ok({ flow: { organization: "", legalEntityId: "", today: TODAY, period, place: asked.place, placeName: asked.place === "kb" ? "AZ77AIIB38060019447300934417, Kapital Bank" : "", flow: { ...flow, items }, articles: ARTICLES, article: asked.article, papers: { b48: { ...papers.b48, party: "Kafe Nar MMC" } } }, standing, organizations })
  }
  if (path === "/reports/unpaid") {
    const counterparty = query.get("counterparty") ?? ""
    return ok({ unpaid: { ...unpaidInvoices(INVOICES.filter((one) => !counterparty || one.counterpartyId === counterparty), TODAY), today: TODAY, counterpartyId: counterparty, counterpartyName: PARTIES[counterparty]?.name ?? "" }, mayPay: true })
  }
  if (path === "/cash-book") {
    const period = { from: query.get("from") ?? "2026-12-01", to: query.get("to") ?? TODAY }
    const days = cashBookDays("0", CASH.filter((one) => one.day >= period.from && one.day <= period.to))
    return ok({ book: { legalEntityId: query.get("organization") ?? "ld", organization: "LD TEST MMC", period, days, opening: "0.00", closing: days[days.length - 1]?.closing ?? "0.00", cashier: "Aytən Məmmədova", accountant: "Nigar Səfərova" }, today: TODAY, organizations })
  }
  if (path === "/print-forms") return ok({ forms: ["cashIn", "cashOut", "receipt", "sale"], last: { cashIn: { id: "c21", kind: "cash_in", number: "LD00-000021", date: "2026-12-25T12:00:00", party: "Kafe Nar MMC" }, sale: { id: "s18", kind: "sale", number: "LD00-000018", date: "2026-12-20T12:00:00", party: "" } } })
  if (path === "/money/cash") return ok({ journal: "cash", owed: { customer: { parties: [], total: "0.00", owed: 0 }, supplier: { parties: [], total: "0.00", owed: 0 } }, spent: [], accounts: [], legalEntities: organizations, parties: [], more: false, today: TODAY, total: "360.00", mayWrite: false, days: [dayFigures(TODAY, "0", "2360", "2000")], rows: [
    { id: "c21", kind: "cash_in", number: "LD00-000021", date: "2026-12-25T12:00:00", state: "posted", operation: "customer_payment", amount: "2360.00", purpose: "", counterpartyId: "nar", counterpartyName: "Kafe Nar MMC", paperNumber: "", paperDate: null, bankAccountId: null, otherBankAccountId: null, legalEntityName: "LD TEST MMC" },
  ] })
  return null
}

const own = { push: window.history.pushState, replace: window.history.replaceState }
beforeEach(() => {
  window.localStorage.clear()
  for (const [name, from] of [["pushState", own.push], ["replaceState", own.replace]] as const) window.history[name] = function (this: History, ...args: Parameters<History["pushState"]>) { from.apply(this, args); window.dispatchEvent(new Event("address")) }
  own.replace.call(window.history, null, "", "/accounting/reports")
  calls = []
  organizations = [{ id: "ld", name: "LD TEST MMC" }]
  instead = () => null
  session.user.modules = { warehouse: true, accounting: true, finance: true }
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = books(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  window.history.pushState = own.push
  window.history.replaceState = own.replace
  expect(onError).not.toHaveBeenCalled()
})

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function show(page: ReactNode, locale = "az", address = "/accounting/reports") {
  own.replace.call(window.history, null, "", address)
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, page))))
  for (let turn = 0; turn < 5; turn += 1) await settle(5)
}
const find = <T extends Element = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const at = <T extends Element = HTMLElement>(id: string): T => {
  const found = find<T>(id)
  if (!found) throw new Error(`nothing on the screen for ${id}`)
  return found
}
const plain = (element: Element | null) => (element?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim()
const text = (id: string) => plain(at(id))
const press = async (id: string) => { await act(async () => { at<HTMLElement>(id).click() }); for (let turn = 0; turn < 3; turn += 1) await settle(5) }
const fill = async (id: string, value: string) => {
  const field = at<HTMLInputElement | HTMLSelectElement>(id)
  await act(async () => {
    Object.getOwnPropertyDescriptor(field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(field, value)
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
}
const table = () => window.localStorage.setItem("ld-erp-look", "sheet")
const headings = () => [...container.querySelectorAll("[data-column]")].map(plain)
const over = () => [...container.querySelectorAll('[data-testid="report-headings"] th')].map(plain).filter(Boolean)
const row = (key: string) => [...container.querySelectorAll(`[data-row="${key}"] td`)].map(plain)
const asked = (part: string) => calls.filter((one) => one.url.includes(part)).map((one) => one.url.split("?")[1] ?? "")
const debts = createElement(DebtReportPage), flows = createElement(MoneyReportPage), unpaid = createElement(UnpaidReportPage)

describe("who owes whom", () => {
  it.each(LOCALES)("u3-T-03#037: how much is owed, how much of it is late and since when, whom to call, in %s", async (locale) => {
    await show(debts, locale)
    const said = words(locale).erpWork.debts
    expect(plain(container.querySelector("h1"))).toBe(said.titles.customer)
    expect([text("debts-whole"), text("debts-late"), text("debts-ahead")]).toEqual(["20 650,00", "7 670,00", "7 080,00"].map((sum) => expect.stringContaining(sum)))
    // 36 days late and 5 days late: each in its own column, and an empty column is not pressed.
    expect([0, 1, 2, 3, 4, 5].map((index) => text(`debts-age-${index}`))).toEqual(["4 130,00", "0,00", "0,00", "3 540,00", "0,00", "0,00"].map((sum) => expect.stringMatching(new RegExp(`^${sum}`))))
    expect(at<HTMLButtonElement>("debts-age-1").disabled).toBe(true)
    await press("debts-age-3")
    expect([Boolean(find("debts-party-nar")), find("debts-party-bravo")]).toEqual([true, null])
    await press("debts-all")
    expect([Boolean(find("debts-party-nar")), Boolean(find("debts-party-bravo"))]).toEqual([true, true])
    await press("debts-call")
    expect(at("debts-phone-nar").getAttribute("href")).toBe("tel:+994505552233")
    expect(text("debts-party-bravo")).toContain(said.noPhone)
  })

  it("u3-T-03#037: a press on a customer shows the invoices, the day each is to be paid and the payment to take", async () => {
    await show(debts, "ru")
    // The name itself is the button: the row opens under it.
    await act(async () => { at("debts-party-nar").querySelector("button")!.click() })
    const opened = text("debts-open-nar")
    for (const word of ["Реализация 9, 9 ноября", "Реализация 18, 20 декабря", "просрочено 36 дней", "3 540,00 ₼", "12 980,00 ₼"]) expect(opened).toContain(word)
    expect(at("debts-paper-s9").querySelector("a")!.getAttribute("href")).toBe("/warehouse/sales/s9")
    const pay = new URL(at("debts-pay-nar").getAttribute("href")!, "http://x")
    expect([pay.pathname, pay.searchParams.get("operation"), pay.searchParams.get("counterparty")]).toEqual(["/accounting/bank/in/new", "customer_payment", "nar"])
  })

  it("u3-T-03#037: the days of the intervals are this person's own and are remembered", async () => {
    await show(debts)
    await press("debts-days-open")
    await fill("debts-days-field", "30, 10")
    expect(at<HTMLButtonElement>("debts-days-keep").disabled).toBe(true)
    await fill("debts-days-field", "10, 40")
    await press("debts-days-keep")
    expect([Boolean(find("debts-age-2")), find("debts-age-3")]).toEqual([true, null])
    expect(asked("/reports/debts").at(-1)).toContain("days=10%2C40")
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(debts)
    expect(asked("/reports/debts").at(-1)).toContain("days=10%2C40")
    expect(["7,15", "", "5,5", "x", "1,2,3,4,5,6,7,8,9"].map(readDebtDays)).toEqual([[7, 15], [7, 15, 30, 60, 90], null, null, null])
  })

  it("u3-T-02#037: the other side is one press away, by its own words", async () => {
    await show(debts, "ru")
    await press("debts-side-supplier")
    expect([plain(container.querySelector("h1")), Boolean(find("debts-party-kofe")), find("debts-party-nar")]).toEqual(["Кредиторская задолженность", true, null])
    expect(text("debts-call")).toBe("Кому заплатить?")
    expect(new URLSearchParams(window.location.search).get("side")).toBe("supplier")
  })

  it("u3-T-01#037: how the debt changed over a period; an advance is never taken off a debt", async () => {
    await show(debts, "ru")
    await press("debts-period")
    expect(["openingDebt", "charged", "paid", "closingDebt"].map((key) => text(`debts-flow-${key}`))).toEqual(["3 540,00", "17 110,00", "0,00", "20 650,00"].map((sum) => expect.stringContaining(sum)))
    expect(["received", "closingAdvance"].map((key) => text(`debts-advance-${key}`))).toEqual([expect.stringContaining("7 080,00"), expect.stringContaining("7 080,00")])
    expect(text("debts-changed-of-nar")).toContain("заплатил вперёд: 7 080,00 ₼")
    await press("period-before")
    expect(new URLSearchParams(window.location.search).get("from")).toBe("2026-11-01")
    expect(text("debts-flow-closingDebt")).toContain("3 540,00")
  })
})

it("u3-T-01#037: a storno stands in the column of what it takes back, below zero", () => {
  const of = (more: Partial<DebtMove>): DebtMove => ({ counterpartyId: "nar", contractId: "c1", settlementDocumentId: "b48", debtKind: "advance", documentId: "b48", baseId: "b48", baseKind: "bank_in", reversal: false, before: false, amount: "7080.00", ...more })
  const { total } = debtTurnover([of({}), of({ documentId: "storno", reversal: true, amount: "-7080.00" })])
  expect([total.received, total.offset, total.closingAdvance]).toEqual(["0.00", "0.00", "0.00"])
  expect(debtTurnover([of({ before: true }), of({ documentId: "storno", reversal: true, amount: "-7080.00" })]).total).toMatchObject({ openingAdvance: "7080.00", received: "-7080.00", offset: "0.00", closingAdvance: "0.00" })
})

describe("the program's own reports", () => {
  beforeEach(table)

  it("u3-T-01#037: «Alıcıların borcu» with its eight columns in four groups", async () => {
    await show(debts, "ru", "/accounting/reports?report=turnover&side=customer&from=2026-12-01&to=2026-12-31&depth=document")
    expect(plain(container.querySelector("h1"))).toBe("Задолженность покупателей")
    expect(headings()).toEqual(["Покупатель", "Долг", "Аванс", "Продано", "Оплачено", "Поступило", "Зачтено", "Долг", "Аванс"])
    expect(over()).toEqual(["Расчеты на 01.12.2026", "Продажа", "Предоплата", "Расчеты на 31.12.2026"])
    expect(row("nar")).toEqual(["Kafe Nar MMC", "3 540,00", "", "12 980,00", "", "7 080,00", "", "16 520,00", "7 080,00"])
    expect(row("nar|c1|s18")).toEqual(["Реализация LD00-000018, 20.12.2026 12:00:00", "", "", "12 980,00", "", "", "", "12 980,00", ""])
    expect(row("total").at(-1)).toBe("7 080,00")
  })

  it("u3-T-02#037: «Задолженность поставщикам» speaks of a purchase and of advances paid", async () => {
    await show(debts, "ru", "/accounting/reports?report=turnover&side=supplier&from=2026-12-01&to=2026-12-31")
    expect([plain(container.querySelector("h1")), ...headings().slice(0, 7)]).toEqual(["Задолженность поставщикам", "Поставщик", "Долг", "Аванс", "Приобретено", "Оплачено", "Выплата аванса", "Зачет аванса"])
    expect(over()[1]).toBe("Покупка")
    await press("report-settings-open")
    expect([...at("report-depth").querySelectorAll("option")].map(plain)).toEqual(["Контрагент", "Контрагент → Договор", "Контрагент → Договор → Документ"])
  })

  it("u3-T-03#037: the ages wait for «Сформировать», say the program's intervals and take other days", async () => {
    await show(debts, "ru")
    expect([Boolean(find("report-not-formed")), asked("/reports/debts")]).toEqual([true, []])
    await fill("report-which", "customer|ages")
    await press("report-form")
    expect(headings()).toEqual(["Покупатель", "Дата отгрузки", "Дата ожидаемой оплаты", "Общая задолженность", "В т.ч. просроченная задолженность", "Срок просрочки (дней)", "До 7 дней", "От 8 до 15 дней", "От 16 до 30 дней", "От 31 до 60 дней", "От 61 до 90 дней", "Свыше 90 дней"])
    expect(row("nar")).toEqual(["Kafe Nar MMC", "09.11.2026", "19.11.2026", "16 520,00", "3 540,00", "36", "12 980,00", "", "", "3 540,00", "", ""])
    expect(text("report-sheet")).toContain("Просроченной считается любая задолженность, если срок не установлен.")
    await press("report-settings-open")
    await fill("report-days", "20, 50")
    expect(find("report-stale")).toBeTruthy()
    await press("report-form")
    expect(headings().slice(-3)).toEqual(["До 20 дней", "От 21 до 50 дней", "Свыше 50 дней"])
    // For suppliers the days of the invoice are not said, as in the program.
    await fill("report-which", "supplier|ages")
    await press("report-form")
    expect(headings().slice(0, 4)).toEqual(["Поставщик", "Общая задолженность", "В т.ч. просроченная задолженность", "До 20 дней"])
  })

  it("u3-T-07#037: a sum opens the same report told of its row", async () => {
    await show(debts, "ru", "/accounting/reports?report=turnover&side=customer&from=2026-12-01&to=2026-12-31")
    const sum = container.querySelector<HTMLAnchorElement>('[data-row="nar"] [data-testid="report-figure"]')!
    const next = new URL(sum.getAttribute("href")!, "http://x")
    expect([next.pathname, Object.fromEntries(next.searchParams)]).toEqual(["/accounting/reports/debts", { report: "turnover", side: "customer", from: "2026-12-01", to: "2026-12-31", counterparty: "nar", depth: "document" }])
    await show(debts, "ru", `/accounting/reports${next.search}`)
    await act(async () => { window.dispatchEvent(new Event("address")) })
    for (let turn = 0; turn < 3; turn += 1) await settle(5)
    expect([row("bravo"), row("nar").length, container.querySelector('[data-row="nar"] [data-testid="report-figure"]')]).toEqual([[], 9, null])
    expect(text("report-sheet")).toContain("Контрагент: Kafe Nar MMC")
  })

  it("u3-T-05#037: «Остатки денежных средств»: the cash desk, the accounts, and from a sum — into the movement of its place", async () => {
    await show(flows, "ru", "/accounting/reports?report=standing")
    expect(plain(container.querySelector("h1"))).toBe("Остатки денежных средств")
    expect(["cash", "bank", "total"].map((key) => row(key))).toEqual([["Деньги в кассе", "360,00"], ["Деньги на расчетных счетах", "3 180,00"], ["Итого", "3 540,00"]])
    const bank = container.querySelector<HTMLAnchorElement>('[data-row="ld|kb"] [data-testid="report-figure"]')!
    expect(Object.fromEntries(new URL(bank.getAttribute("href")!, "http://x").searchParams)).toEqual({ report: "flow", from: "2026-12-01", to: TODAY, place: "kb" })
  })

  it("u3-T-06#037: «Анализ движений денежных средств»: the articles of what came and went, the net flow, what is left", async () => {
    await show(flows, "ru", "/accounting/reports?report=flow")
    expect(plain(container.querySelector("h1"))).toBe("Анализ движений денежных средств")
    expect(["opening", "came", "in|buyers|false", "went", "out|goods|false", "net", "closing"].map((key) => row(key))).toEqual([
      ["Остаток на начало периода", "0,00"], ["Поступление", "11 440,00"], ["Alıcılardan ödəniş", "9 440,00"], ["Списание", "7 900,00"], ["Tədarükçülərə ödəniş", "5 900,00"], ["Чистый денежный поток", "3 540,00"], ["Остаток на конец периода", "3 540,00"],
    ])
    expect(at("report-file").getAttribute("href")).toBe("/api/v1/accounting/reports/money/export?report=flow&from=2026-12-01&to=2026-12-31")
  })

  it.each(LOCALES)("u3-T-04#037: «Alıcılar tərəfindən ödənilməmiş hesablar» with its nine columns, in %s", async (locale) => {
    await show(unpaid, locale)
    const said = words(locale).erpReports
    if (locale === "az") expect(plain(container.querySelector("h1"))).toBe("Alıcılar tərəfindən ödənilməmiş hesablar")
    if (locale === "ru") expect(headings()).toEqual(["Дата", "Номер", "Контрагент", "Срок оплаты", "Номер телефона", "Электронная почта", "Сумма счета", "Оплачено", "Ожидается оплата"])
    expect(plain(container.querySelector("h1"))).toBe(said.debts.names.unpaid)
    expect(row("i118").slice(3)).toEqual(["24.12.2026", "+994 50 555 22 33", "", "14 160,00", "9 440,00", "4 720,00"])
    expect(row("total|AZN").slice(-3)).toEqual(["22 420,00", "9 440,00", "12 980,00"])
  })
})

describe("where the money went", () => {
  it.each(LOCALES)("u3-T-06#037: what there was, came, went and is; a transfer of our own is neither, in %s", async (locale) => {
    await show(flows, locale)
    expect(["opening", "came", "went", "closing"].map((key) => text(`money-line-${key}`))).toEqual(["0,00", "9 440,00", "5 900,00", "3 540,00"].map((sum) => expect.stringContaining(sum)))
    expect(text("money-inside")).toContain("2 000,00")
    expect([Boolean(find("money-in-buyers")), Boolean(find("money-out-goods")), find("money-in-inside")]).toEqual([true, true, null])
  })

  it("u3-T-07#037: an article tells its documents, a place tells its own money", async () => {
    await show(flows, "ru")
    await press("money-in-buyers")
    expect([text("money-article"), new URLSearchParams(window.location.search).get("article")]).toEqual([expect.stringContaining("Kafe Nar MMC"), "buyers"])
    expect(at("money-paper-b48").querySelector("a")!.getAttribute("href")).toBe("/accounting/bank/in/b48")
    await press("money-article-all")
    await press("money-place-kb")
    // For the account alone the money from the cash desk did come.
    expect([text("money-told"), text("money-line-came"), Boolean(find("money-in-inside"))]).toEqual([expect.stringContaining("Kapital Bank"), expect.stringContaining("9 080,00"), true])
    await press("money-told-all")
    expect(find("money-told")).toBeNull()
  })

  it("u3-T-05#037: each place of money with what is in it", async () => {
    await show(flows, "ru")
    expect([text("money-place-cash"), text("money-place-kb")]).toEqual(["360,00 ₼Касса", "3 180,00 ₼Kapital Bank AZ··4417"])
  })
})

describe("the papers", () => {
  it.each(LOCALES)("u3-T-04#037: the invoices nobody paid: how much is waited for, who to remind, the payment to take, in %s", async (locale) => {
    await show(unpaid, locale)
    expect(text("unpaid-i118")).toContain("4 720,00 ₼")
    expect([at("unpaid-phone-i118").getAttribute("href"), at("unpaid-email-i121").getAttribute("href"), at("unpaid-pay-i118").getAttribute("href")]).toEqual(["tel:+994505552233", "mailto:hesab@bravo.example", "/accounting/bank/in/new?operation=customer_payment&crmInvoice=i118"])
    if (locale === "ru") expect([text("unpaid-i118"), text("unpaid-i121")]).toEqual([expect.stringContaining("просрочен 1 день"), expect.stringContaining("осталось 5 дней")])
  })

  it("u3-T-04#037: whoever does not see invoices in the CRM is told so, and the papers of the cash desk stay", async () => {
    instead = (path) => (path === "/reports/unpaid" ? { status: 403, body: { code: "INVOICES_CLOSED" } } : null)
    await show(unpaid)
    expect([text("unpaid-closed"), Boolean(find("cash-paper")), Boolean(find("print-tiles"))]).toEqual([words("az").erpWork.unpaid.closed, true, true])
  })

  it("u3-D-39#037: «Кассовая книга» stands in the journal of the cash desk, for a reader too, in both looks", async () => {
    const journal = createElement(MoneyJournalPage, { journal: "cash" })
    await show(journal, "ru")
    expect([at("money-cash-book").getAttribute("href"), find("new-in")]).toEqual(["/accounting/cash/book", null])
    await act(async () => root.unmount())
    root = createRoot(container)
    table()
    await show(journal, "ru")
    expect([at("sheet-cash-book").getAttribute("href"), text("sheet-cash-book")]).toEqual(["/accounting/cash/book", "Кассовая книга"])
  })

  it("u3-D-40#037: the sheet of a day as it is printed, the days one after another, the PDF of the period", async () => {
    await show(createElement(CashBookPage), "ru", "/accounting/cash/book")
    // The paper speaks its own language, not the one of the screen.
    expect(at("cash-paper").getAttribute("lang")).toBe("az")
    const paper = text("cash-paper")
    for (const word of ["25 dekabr 2026 üçün kassa", "Günün əvvəlinə qalıq", "590=00", "Qəbul olunub Kafe Nar MMC", "2 360=00", "Verilib AZ77, Kapital Bank", "2 000=00", "Günün sonuna qalıq", "950=00", "Aytən Məmmədova"]) expect(paper).toContain(word)
    await press("book-before")
    expect([at("cash-paper").getAttribute("data-day"), at<HTMLButtonElement>("book-before").disabled]).toEqual(["2026-12-12", true])
    await press("print-language-ru")
    expect(text("cash-paper")).toContain("Касса за 12 декабря 2026")
    const pdf = new URL(at("book-pdf").getAttribute("href")!, "http://x")
    expect([pdf.pathname, Object.fromEntries(pdf.searchParams)]).toEqual(["/api/v1/accounting/cash-book/export", { from: "2026-12-01", to: TODAY, lang: "ru", organization: "ld" }])
    await press("book-other")
    await fill("book-from", "2026-10-01")
    await fill("book-to", "2026-10-31")
    await press("book-show")
    expect([Boolean(find("book-empty")), find("book-pdf")]).toEqual([true, null])
  })

  it("u3-D-40#037: a day begins with what the one before it left; wages stand apart", () => {
    const [first, second] = cashBookDays("100", [CASH[0], { ...CASH[2], row: { ...CASH[2].row, wages: true } }])
    expect([first.opening, first.closing, second.opening, second.closing, second.wages]).toEqual(["100.00", "690.00", "690.00", "-1310.00", "2000.00"])
    const sheet = cashSheet({ organization: "LD", cashier: "", accountant: "" }, second, "az")
    expect(sheet.rows.at(-1)!.cells).toEqual(["", "O cümlədən əmək haqqı, sosial ödənişlər və təqaüdlər üçün", "", "", expect.stringMatching(/^2.000=00$/)])
    expect(sheet.checked).toBe("Kassa kitabında qeydləri və sənədləri sıfır mədaxil və bir məxaric sayda yoxladı")
  })

  it("u3-D-41#037: the newest order of the cash desk and the newest note print at once, the rest from their documents", async () => {
    await show(unpaid, "ru")
    expect(at("print-last-cashIn").getAttribute("href")).toBe("/api/v1/accounting/payments/cash_in/c21/print/export?lang=az")
    expect(at("print-last-sale").getAttribute("href")).toBe("/api/v1/warehouse/documents/sale/s18/print/export?lang=az")
    expect([find("print-last-cashOut"), text("print-tile-cashOut")]).toEqual([null, expect.stringContaining("Такого документа ещё нет")])
    expect(["cash_in", "cash_out", "bank_in", "bank_out"].map((kind) => printFormOf(kind as "cash_in"))).toEqual(["cashIn", "cashOut", null, null])
  })

  it("u3-D-42#037: the language of the paper is chosen once and kept, and does not follow the screen", async () => {
    await show(unpaid, "en")
    await press("print-language-ru")
    expect([at("print-last-cashIn").getAttribute("href"), text("cash-paper")]).toEqual(["/api/v1/accounting/payments/cash_in/c21/print/export?lang=ru", expect.stringContaining("Касса за 25 декабря 2026")])
    expect(window.localStorage.getItem("ld-erp-print-language")).toBe("ru")
    // A sum in words, in both languages of the papers; the currency keeps its own name.
    expect([sumInWords("2360.05", "az"), sumInWords("2360.05", "ru"), sumInWords("1001", "ru")]).toEqual(["İki min üç yüz altmış manat 05 qəpik", "Две тысячи триста шестьдесят manat 05 qəpik", "Одна тысяча один manat 00 qəpik"])
    expect([numberInWords(0n, "az"), numberInWords(11n, "ru")]).toEqual(["sıfır", "одиннадцать"])
  })

  it.each(LOCALES)("u4-D-1.1#037: «Çap» of a document and of a line of a list offers both languages; a document without a sheet has no such command, in %s", async (locale) => {
    const said = words(locale).erpWork.print
    await show(createElement(PrintCommand, { kind: "receipt", id: "r1", operation: "goods" }), locale)
    expect([text("command-print"), find("print-menu")]).toEqual([said.print, null])
    await press("command-print")
    expect(["az", "ru"].map((one) => [text(`print-${one}`), at(`print-${one}`).getAttribute("href")])).toEqual([[said.languages.az, "/api/v1/warehouse/documents/receipt/r1/print/export?lang=az"], [said.languages.ru, "/api/v1/warehouse/documents/receipt/r1/print/export?lang=ru"]])
    await show(createElement(PrintCommand, { kind: "receipt", id: "r2", operation: "services" }), locale)
    expect(find("command-print")).toBeNull()
    await show(createElement(PrintCommand, { kind: "transfer", id: "t1" }), locale)
    expect(find("command-print")).toBeNull()
  })

  it("u4-D-1.1#037: the journal of the cash desk prints its orders from their lines", async () => {
    table()
    await show(createElement(MoneyJournalPage, { journal: "cash" }), "ru")
    expect(text("print-of-c21")).toBe("Печать")
    await press("print-of-c21")
    expect(at("print-ru").getAttribute("href")).toBe("/api/v1/accounting/payments/cash_in/c21/print/export?lang=ru")
  })
})

describe("the way to them", () => {
  it.each(LOCALES)("the reports begin with the questions of debts and money, in %s", async (locale) => {
    await show(createElement(LedgerHome), locale)
    const said = words(locale)
    for (const [key, href] of [["debts", "/accounting/reports/debts"], ["money", "/accounting/reports/money"], ["unpaid", "/accounting/reports/unpaid"]]) {
      expect(at(`ask-${key}`).getAttribute("href")).toBe(href)
      expect(text(`ask-${key}`)).toContain(said.erpWork.ledger.asks[key].name)
      const item = navItems.find((one) => one.href === href)!
      expect([isMenuEntry(item), typeof said.nav[item.tKey]]).toEqual([false, "string"])
    }
    expect(find("ask-cashBook")).toBeNull()
  })

  it("a company without «Финансы» is offered the cash book instead of the invoices", async () => {
    session.user.modules = { warehouse: true, accounting: true, finance: false }
    await show(createElement(LedgerHome))
    expect([at("ask-cashBook").getAttribute("href"), find("ask-unpaid")]).toEqual(["/accounting/cash/book", null])
  })

  it("what an address asks is what it was made of; a wrong one is refused", () => {
    const of = debtAsked(new URLSearchParams("report=turnover&side=supplier&from=2026-01-01&to=2026-01-31&organization=ld&counterparty=k&depth=contract"))!
    expect(debtAsked(new URLSearchParams(debtQuery(of)))).toEqual(of)
    expect([debtAsked(new URLSearchParams("side=both")), debtAsked(new URLSearchParams("report=turnover&from=2026-02-01&to=2026-01-01")), debtAsked(new URLSearchParams("days=3,2"))]).toEqual([null, null, null])
    const money = moneyAsked(new URLSearchParams("from=2026-01-01&to=2026-01-31&place=kb&way=out&article=goods"))!
    expect(moneyAsked(new URLSearchParams(moneyQuery(money)))).toEqual(money)
    expect(periodAsked({ from: "", to: "" }, "2026-02-14")).toEqual({ from: "2026-02-01", to: "2026-02-28" })
  })
})
