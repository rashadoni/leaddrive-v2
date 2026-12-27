// @vitest-environment jsdom
// The four finance screens as the owner asked for them on 2026-12-14: one currency at a time with a switch where there
// are two, money received and paid out instead of «revenue» and «profit», the sales plan beside the money and never in
// its place, what has no payment day said in words, and no «cash balance» — CRM knows none.
// What the figures are is proved on a real Postgres: finance-open-items-postgres.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import type { FinanceDashboardData, PayablesStats, ReceivablesData } from "@/lib/finance/types"

const overviewIn = (currency: string, changed: Partial<FinanceDashboardData> = {}): FinanceDashboardData => ({
  currency, currencies: ["AZN", "USD"], year: 2026, dateFrom: null, dateTo: null,
  kpis: {
    received: { plan: 1000, fact: 800, variance: -200, variancePct: -20 }, paid: { fact: 300 }, net: { fact: 500 },
    arTotal: { amount: 400, overdueAmount: 0, overdueCount: 0 }, apTotal: { amount: 100, overdueAmount: 0, overdueCount: 0 },
  },
  undated: { received: { amount: 0, count: 0 }, paid: { amount: 0, count: 0 } },
  trend: [{ year: 2026, month: 2, received: 0, paid: 0, net: 0, plan: 1000 }, { year: 2026, month: 3, received: 800, paid: 300, net: 500, plan: null }],
  expenseBreakdown: [], arAging: [], alerts: [], cash: null, ...changed,
})
const aging = [0, 1, 2, 3, 4].map((i) => ({ label: ["Current", "1-30 days", "31-60 days", "61-90 days", "90+"][i], amount: i === 0 ? 70 : 0, count: 0 }))

const state = vi.hoisted(() => ({
  locale: "az" as "az" | "ru",
  asked: [] as Array<string | null | undefined>,
  overview: null as unknown,
  registryRows: [] as unknown[],
}))

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const messages = { az: (await import("../../messages/az.json")).default, ru: (await import("../../messages/ru.json")).default }
  const translators = new Map<string, unknown>()
  return {
    ...actual,
    useLocale: () => state.locale,
    useTranslations: (namespace: string) => {
      const key = `${state.locale}:${namespace}`
      if (!translators.has(key)) {
        translators.set(key, actual.createTranslator({ locale: state.locale, messages: messages[state.locale] as never, namespace: namespace as never }))
      }
      return translators.get(key)
    },
  }
})
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => "/finance" }))
vi.mock("@/lib/finance/hooks", () => {
  const asking = (data: (currency: string) => unknown) => (...args: unknown[]) => {
    const currency = args[args.length - 1] as string | null
    state.asked.push(currency)
    return { isLoading: false, error: null, data: data(currency ?? "AZN") }
  }
  const idle = () => ({ mutate: vi.fn(), isPending: false })
  return {
    useFinanceDashboard: asking((currency) => state.overview ?? overviewIn(currency)),
    useReceivables: asking((currency): ReceivablesData => ({ currency, currencies: ["AZN", "USD"], total: 70, overdueTotal: 0, overdueCount: 0, aging, topDebtors: [], overdueInvoices: [] })),
    usePayablesStats: asking((currency): PayablesStats => ({ currency, currencies: ["AZN", "USD"], total: 70, overdueTotal: 0, overdueCount: 0, aging, topVendors: [{ vendorName: "Hosting", amount: 70, billCount: 1 }] })),
    usePayables: () => ({ isLoading: false, data: [
      { id: "b-1", billNumber: "B-1", vendorName: "Hosting", title: "Hosting", status: "pending", totalAmount: 70, balanceDue: 70, currency: "USD", dueDate: null, issueDate: "2026-03-01T00:00:00.000Z" },
    ] }),
    useFunds: () => ({ isLoading: false, data: [
      { id: "f-1", name: "Tax", currency: "AZN", currentBalance: 30000, isActive: true, createdAt: "" },
      { id: "f-2", name: "Travel", currency: "USD", currentBalance: 500, isActive: true, createdAt: "" },
    ] }),
    usePaymentRegistry: () => ({ isLoading: false, data: { data: state.registryRows, total: state.registryRows.length, page: 1, limit: 50, stats: { pendingOrdersCount: 0, byCurrency: [
      { currency: "AZN", incoming: 111, outgoing: 11, net: 100 }, { currency: "USD", incoming: 222, outgoing: 22, net: 200 },
    ] } } }),
    usePaymentOrders: () => ({ isLoading: false, data: [] }),
    useFinanceAccess: () => ({ canWrite: true, canDelete: true, canApprove: true }),
    useFundBalanceSource: () => ({ data: { available: false, source: "crm" } }),
    useSetFundBalanceSource: idle, useCreateFund: idle, useDeleteFund: idle, useCreateFundTransaction: idle, useCreateFundRule: idle, useDeleteFundRule: idle,
    useFundTransactions: () => ({ data: [] }), useFundRules: () => ({ data: [] }),
    useCreateBill: idle, useUpdateBill: idle, useDeleteBill: idle, useCreateBillPayment: idle, useRemoveBillPayment: idle, useChangePaymentOrder: idle, FinanceApiError: class extends Error {}, useBankAccounts: () => ({ data: [] }),
    useCreatePaymentOrder: idle, useDeletePaymentOrder: idle, useSubmitPaymentOrder: idle, useApprovePaymentOrder: idle, useRejectPaymentOrder: idle, useExecutePaymentOrder: idle, useUpdatePaymentOrder: idle,
  }
})
vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<object>()
  const Box = ({ children }: { children?: unknown }) => createElement("div", null, children as never)
  return { ...actual, ResponsiveContainer: Box }
})
// The organisation's currency comes from the server, as in the browser: the
// session names the organisation, /api/v1/organization/default-currency answers.
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { organizationId: "org-1", role: "admin" } }, status: "authenticated" }) }))

import { APDashboard } from "@/components/finance/ap-dashboard"
import { ARDashboard } from "@/components/finance/ar-dashboard"
import { FinanceDashboard } from "@/components/finance/finance-dashboard"
import { FundManager } from "@/components/finance/fund-manager"
import { PaymentsDashboard } from "@/components/finance/payments-dashboard"

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    String(url).includes("/api/v1/organization/default-currency")
      ? new Response(JSON.stringify({ success: true, data: { defaultCurrency: "AZN" } }), { status: 200 })
      : new Response("{}", { status: 404 })))
  state.locale = "az"
  state.asked = []
  state.overview = null
  state.registryRows = []
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

async function show(screen: ComponentType): Promise<string> {
  await act(async () => { root.render(createElement(screen)) })
  await act(async () => {})
  return container.textContent ?? ""
}
const currencies = () => [...container.querySelectorAll<HTMLButtonElement>('[data-testid="currency-switch"] button')]
const press = async (code: string) => { await act(async () => { currencies().find((button) => button.textContent === code)!.click() }) }

describe("«İcmal»", () => {
  it("says what came in, what went out and the difference, with the plan beside it — and no cash balance made up", async () => {
    const text = await show(FinanceDashboard)
    for (const words of ["Daxil olub", "Ödənilib", "Fərq", "Satış planı", "Aylar üzrə pul"]) expect(text).toContain(words)
    expect(text).toContain("1,000 ₼")
    expect(text).not.toMatch(/Nağd qalıq|Xalis mənfəət|Gəlir/)
    // Nothing without a payment day: nothing said about it.
    expect(container.querySelector('[data-testid="undated-money"]')).toBeNull()
  })

  it("asks for dollars when dollars are pressed, and writes them as dollars", async () => {
    await show(FinanceDashboard)
    expect(currencies().map((button) => [button.textContent, button.getAttribute("aria-pressed")])).toEqual([["AZN", "true"], ["USD", "false"]])
    await press("USD")
    expect(state.asked.at(-1)).toBe("USD")
    expect(container.textContent).toContain("$")
    expect(container.textContent).not.toContain("₼")
  })

  it("has no switch and no plan where there is one currency and no forecast", async () => {
    const one = overviewIn("USD", { currencies: ["USD"], trend: [{ year: 2026, month: 3, received: 800, paid: 300, net: 500, plan: null }] })
    one.kpis.received = { plan: null, fact: 800, variance: null, variancePct: null }
    state.overview = one
    const text = await show(FinanceDashboard)
    expect(currencies()).toEqual([])
    expect(text).not.toContain("Satış planı")
    expect(text).not.toContain("₼")
  })

  it("says in words how much money has no payment day", async () => {
    state.locale = "ru"
    state.overview = overviewIn("AZN", { undated: { received: { amount: 600, count: 3 }, paid: { amount: 50, count: 1 } } })
    await show(FinanceDashboard)
    const said = container.querySelector('[data-testid="undated-money"]')?.textContent ?? ""
    expect(said).toContain("600 ₼ из «Получено» — без даты оплаты: 3 счёта отмечены оплаченными")
    expect(said).toContain("50 ₼ из «Оплачено» — без даты оплаты: 1 счёт отмечен оплаченным")
  })

  it("says the money on the accounts only from the bank's statement, and which account has none", async () => {
    state.locale = "ru"
    await show(FinanceDashboard)
    expect(container.querySelector('[data-testid="cash-line"]')!.textContent).toBe("Остаток на счетах CRM узнает из выписки банка.Открыть «Банк»")
    state.overview = overviewIn("AZN", { cash: {
      amount: 48250.4, on: "2026-12-12",
      accounts: [{ account: "Əsas hesab", amount: 45000, on: "2026-12-12" }, { account: "Kassa hesabı", amount: 3250.4, on: "2026-12-10" }],
      unknown: ["Depozit"],
    } })
    await show(FinanceDashboard)
    expect(container.querySelector('[data-testid="cash-line"]')!.textContent)
      .toBe("На счетах:48,250.40 ₼по выписке на 12.12.2026· Əsas hesab 45,000 ₼ · Kassa hesabı 3,250.40 ₼· нет выписки: DepozitОткрыть «Банк»")
    expect(container.querySelector('[data-testid="cash-line"] a')!.getAttribute("href")).toBe("/finance?tab=bank")
  })
})

describe("«Debitor», «Kreditor», «Ödənişlər», «Fondlar»", () => {
  it.each([["Debitor", ARDashboard], ["Kreditor", APDashboard]] as const)("%s shows one currency and changes it", async (_name, screen) => {
    const text = await show(screen)
    expect(text).toContain("70 ₼")
    await press("USD")
    expect(state.asked.at(-1)).toBe("USD")
    expect(container.textContent).toContain("70 $")
  })

  it("a bill in dollars stands in the list in dollars, whatever is chosen above", async () => {
    await show(APDashboard)
    const row = [...container.querySelectorAll("tbody tr")].find((tr) => tr.textContent?.includes("B-1"))
    expect(row?.textContent).toContain("70 $")
    expect(row?.textContent).not.toContain("₼")
  })

  it("payments of two currencies are two sets of cards, never one sum", async () => {
    const text = await show(PaymentsDashboard)
    expect(text).toContain("111")
    expect(text).not.toContain("333")
    await press("USD")
    expect(container.textContent).toContain("222")
    expect(container.textContent).not.toContain("111")
  })

  it("the registry says who paid, from where and for what in words — no «invoice payment», no stored Russian", async () => {
    state.registryRows = [
      { id: "e-1", direction: "incoming", amount: 1200, currency: "AZN", counterpartyName: "Bakı Logistika MMC", sourceType: "invoice_payment", sourceId: "p-1", category: "revenue", paymentDate: "2026-12-15T09:00:00.000Z", description: "Оплата по инвойсу INV-2026-00014", about: { kind: "invoice", number: "INV-2026-00014" }, createdAt: "" },
      { id: "e-2", direction: "outgoing", amount: 2.5, currency: "AZN", counterpartyName: "Kapital Bank", sourceType: "bank_line", sourceId: "l-1", category: "bank:fee", paymentDate: "2026-12-15T09:00:00.000Z", description: "Xidmət haqqı", about: null, createdAt: "" },
    ]
    const { default: az } = await import("../../messages/az.json")
    await show(PaymentsDashboard)
    const tab = [...container.querySelectorAll<HTMLElement>("[role=tab]")].find((el) => el.textContent?.includes(az.finance.pod.registry))
    await act(async () => { tab!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); tab!.click() })
    const text = container.textContent ?? ""
    expect(text).toContain(az.finance.pod.registrySource.invoice_payment)
    expect(text).toContain("INV-2026-00014 hesabının ödənişi")
    expect(text).toContain(az.finance.bank.categories.fee)
    expect(text).not.toContain("Оплата по инвойсу")
    expect(text).not.toContain("invoice payment")
    expect(text).not.toContain("bank:fee")
    // a fee in kopecks keeps them: until 2026-12-15 2.50 read «−3»
    expect(text).toContain("−2.50 AZN")
    expect(text).toContain("+1,200 AZN")
    expect(text).not.toContain("−3 AZN")
  })

  it("the funds' total names each currency, and no warning about money CRM does not know", async () => {
    const text = await show(FundManager)
    expect(text).not.toContain("30,500")
    expect(text).toMatch(/30[,\s ]000[^+]*\+[^+]*500/)
    expect(text).not.toMatch(/\d+\s?%/)
  })
})
