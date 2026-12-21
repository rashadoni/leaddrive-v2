// @vitest-environment jsdom
// Stage 4 of «Финансы» on the real components (owner 2026-12-15): the fund's «Правила» window says what each rule has
// put in and refuses at the field; the recurring invoice form has «Отправлять клиенту сразу», off by default, and never
// lets it be ticked without the customer's e-mail.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"

const state = vi.hoisted(() => ({
  role: "admin",
  rules: [] as unknown[],
  create: vi.fn(),
  update: vi.fn(),
  openFund: vi.fn(),
  posted: [] as Array<Record<string, unknown>>,
  movements: [] as Array<Record<string, unknown>>,
  postAnswer: { status: 201, body: { success: true, data: { id: "rec-1" } } as Record<string, unknown> },
}))

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/ru.json")
  const translators = new Map<string, unknown>()
  const translator = (namespace: string) => {
    if (!translators.has(namespace)) {
      translators.set(namespace, actual.createTranslator({ locale: "ru", messages: messages as never, namespace: namespace as never }))
    }
    return translators.get(namespace)
  }
  return { ...actual, useLocale: () => "ru", useTranslations: translator }
})

vi.mock("@/lib/finance/hooks", () => {
  const idle = () => ({ mutate: vi.fn(), isPending: false })
  return {
    useFunds: () => ({ isLoading: false, data: [
      { id: "f-1", name: "Налоги", currency: "AZN", currentBalance: 1500, isActive: true, createdAt: "", balanceSource: "crm", _count: { transactions: 2, rules: 2 } },
    ] }),
    useFinanceAccess: () => ({ canWrite: true, canDelete: true }),
    useFundBalanceSource: () => ({ data: { available: false, source: "crm" } }),
    useSetFundBalanceSource: idle,
    useCreateFund: () => ({ mutate: state.openFund, isPending: false }), useDeleteFund: idle, useCreateFundTransaction: idle, useDeleteFundRule: idle,
    useCreateFundRule: () => ({ mutate: state.create, isPending: false }),
    useUpdateFundRule: () => ({ mutate: state.update, isPending: false }),
    useFundTransactions: () => ({ data: state.movements }),
    useFundRules: () => ({ data: state.rules, isLoading: false }),
  }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role } }, status: "authenticated" }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/invoices/recurring", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { FundManager } from "@/components/finance/fund-manager"
import RecurringInvoicesPage from "@/app/(dashboard)/invoices/recurring/page"

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  state.posted = []
  state.movements = []
  state.role = "admin"
  state.create.mockReset()
  state.update.mockReset()
  state.openFund.mockReset()
  state.postAnswer = { status: 201, body: { success: true, data: { id: "rec-1" } } }
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const address = String(url)
    if (address.includes("/api/v1/organization/default-currency")) return new Response(JSON.stringify({ success: true, data: { defaultCurrency: "AZN" } }), { status: 200 })
    if (address === "/api/v1/recurring-invoices" && init?.method === "POST") {
      state.posted.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(state.postAnswer.body), { status: state.postAnswer.status })
    }
    if (address === "/api/v1/recurring-invoices") {
      return new Response(JSON.stringify({ success: true, data: [
        { id: "r-1", title: "IT xidmətləri", frequency: "monthly", intervalCount: 1, currency: "AZN", total: 300, isActive: true, autoSend: true, nextRunDate: "2027-01-31", totalGenerated: 2, recipientEmail: "client@example.test", items: [] },
        { id: "r-2", title: "Abunə", frequency: "monthly", intervalCount: 1, currency: "AZN", total: 50, isActive: true, autoSend: false, nextRunDate: "2027-01-15", totalGenerated: 0, items: [] },
      ] }), { status: 200 })
    }
    if (address.startsWith("/api/v1/companies?")) return new Response(JSON.stringify({ success: true, data: { companies: [{ id: "c-1", name: "Bakı Logistika MMC" }] } }), { status: 200 })
    if (address === "/api/v1/companies/c-1") return new Response(JSON.stringify({ success: true, data: { id: "c-1", name: "Bakı Logistika MMC", email: "muhasibat@baki-logistika.az" } }), { status: 200 })
    return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 })
  }))
  vi.stubGlobal("confirm", () => true)
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }) }
const byText = (text: string, selector = "button") =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent?.trim().includes(text))
const press = async (el: HTMLElement | undefined | null) => {
  expect(el, "the element to press").toBeTruthy()
  await act(async () => { el!.click() })
  await flush()
}
const type = async (input: HTMLInputElement | null, value: string) => {
  expect(input, "the field").toBeTruthy()
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input!.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("a new fund", () => {
  it("starts in the company's currency and sends the one chosen", async () => {
    const { default: ru } = await import("../../messages/ru.json")
    await act(async () => { root.render(createElement(FundManager)) })
    await flush()
    await press(byText(ru.finance.funds.newFund))
    const currency = document.querySelector<HTMLSelectElement>("#fund-currency")
    expect(currency?.value).toBe("AZN")
    expect(document.body.textContent).toContain(ru.finance.funds.currencyHint)
    await type(document.querySelector<HTMLInputElement>(`input[placeholder="${ru.finance.funds.fundNamePlaceholder}"]`), "Vergi")
    await press(byText(ru.finance.funds.create))
    expect(state.openFund).toHaveBeenCalledWith(expect.objectContaining({ name: "Vergi", currency: "AZN" }), expect.anything())

    await act(async () => {
      currency!.value = "USD"
      currency!.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await press(byText(ru.finance.funds.create))
    expect(state.openFund).toHaveBeenLastCalledWith(expect.objectContaining({ currency: "USD" }), expect.anything())
  })
})

describe("a fund's operations", () => {
  // Until 2026-12-15 the list showed the stored code and a rule's deposit as a red minus (the film of the client's cycle).
  it("says each movement in words, and what a rule put in is a plus", async () => {
    const { default: ru } = await import("../../messages/ru.json")
    state.movements = [
      { id: "m-1", type: "auto_allocation", amount: 216, description: "18% оплаты счёта INV-2026-00014", createdAt: "2026-12-15T10:00:00Z" },
      { id: "m-2", type: "withdrawal", amount: 50, description: null, createdAt: "2026-12-14T10:00:00Z" },
      { id: "m-3", type: "deposit", amount: 1500, description: null, createdAt: "2026-12-01T10:00:00Z" },
    ]
    await act(async () => { root.render(createElement(FundManager)) })
    await flush()
    await press(byText(ru.finance.funds.deposit))
    const rows = [...document.querySelectorAll("[data-testid=fund-movement]")].map((row) => row.textContent ?? "")
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain(ru.finance.funds.txKinds.auto_allocation)
    expect(rows[0]).toContain("+216")
    expect(rows[1]).toContain(ru.finance.funds.txKinds.withdrawal)
    expect(rows[1]).toContain("−50")
    expect(rows[2]).toContain("+1")
    expect(document.body.textContent).not.toMatch(/auto_allocation|withdrawal|deposit/)
  })
})

describe("the fund's «Правила»", () => {
  const open = async () => {
    await act(async () => { root.render(createElement(FundManager)) })
    await flush()
    await press(byText("Правила"))
  }

  it("says what each rule does and what it has put in; the old «when paid» says it never ran", async () => {
    state.rules = [
      { id: "r-1", name: "Налог 10%", triggerType: "revenue_percentage", percentage: 0.1, fixedAmount: null, isActive: true, runs: true, legacy: false, startsOn: null,
        deposits: { count: 3, total: 450, lastAt: "2026-12-14T10:00:00.000Z", lastAmount: 150 } },
      { id: "r-2", name: "Аренда", triggerType: "fixed_monthly", percentage: null, fixedAmount: 500, isActive: true, runs: true, legacy: false, startsOn: "2027-01-01", deposits: null },
      { id: "r-3", name: "Старое", triggerType: "invoice_paid", percentage: null, fixedAmount: null, isActive: true, runs: false, legacy: true, startsOn: null, deposits: null },
    ]
    await open()
    const cards = [...document.querySelectorAll<HTMLElement>('[data-testid="fund-rule"]')].map((card) => card.textContent ?? "")
    expect(cards).toHaveLength(3)
    expect(cards[0]).toContain("10%")
    expect(cards[0]).toContain("450.00")
    expect(cards[1]).toContain("500.00")
    expect(cards[1]).toContain("01.01.2027")
    expect(cards[2]).toContain(JSON.parse(JSON.stringify((await import("../../messages/ru.json")).default.finance.funds.ruleLegacy)))
    // The rule that never ran has no «Выключить»: there is nothing to turn off.
    const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="fund-rule"]')]
    expect(rows[2].textContent).not.toContain("Выключить")
    await press([...rows[0].querySelectorAll("button")].find((button) => button.textContent?.includes("Выключить")))
    expect(state.update).toHaveBeenCalledWith({ id: "r-1", fundId: "f-1", isActive: false }, expect.anything())
  })

  it("refuses at the field, and writes the share as a fraction", async () => {
    state.rules = []
    await open()
    const add = () => byText("Добавить правило")
    await press(add())
    expect(document.querySelector('[data-testid="fund-rule-name-problem"]')?.textContent).toBeTruthy()
    await type(document.querySelector<HTMLInputElement>("#fund-rule-name"), "Налог")
    await type(document.querySelector<HTMLInputElement>("#fund-rule-value"), "150")
    await press(add())
    expect(document.querySelector('[data-testid="fund-rule-value-problem"]')?.textContent).toBeTruthy()
    expect(state.create).not.toHaveBeenCalled()
    await type(document.querySelector<HTMLInputElement>("#fund-rule-value"), "12,5")
    await press(add())
    expect(state.create).toHaveBeenCalledWith({ fundId: "f-1", name: "Налог", triggerType: "revenue_percentage", percentage: 0.125 }, expect.anything())
  })
})

describe("the recurring invoice's «Отправлять клиенту сразу»", () => {
  const open = async () => {
    await act(async () => { root.render(createElement(RecurringInvoicesPage)) })
    await flush()
  }

  it("tells on each schedule whether its invoice sends itself or waits as a draft", async () => {
    await open()
    const kinds = [...document.querySelectorAll<HTMLElement>('[data-testid="recurring-next-kind"]')].map((chip) => chip.textContent)
    const { default: ru } = await import("../../messages/ru.json")
    expect(kinds).toEqual([ru.invoices.sendsItself, ru.invoices.staysDraft])
    expect(document.querySelector('[data-testid="recurring-auto-info"]')?.textContent).toBe(ru.invoices.autoInfo)
  })

  it("is off by default, and ticked without an e-mail it says so at the field and saves nothing", async () => {
    await open()
    const { default: ru } = await import("../../messages/ru.json")
    await press(byText(ru.invoices.newRecurring))
    const box = document.querySelector<HTMLInputElement>('[data-testid="recurring-auto-send"] input[type="checkbox"]')
    expect(box?.checked).toBe(false)
    await type(document.querySelector<HTMLInputElement>(`input[placeholder="${ru.invoices.recurringTitlePlaceholder}"]`), "IT xidmətləri")
    await press(box)
    expect(box?.checked).toBe(true)
    await press(byText(ru.invoices.create))
    expect(document.querySelector('[data-testid="recurring-email-problem"]')?.textContent).toBe(ru.invoices.autoSendNeedsEmail)
    expect(state.posted).toEqual([])

    await type(document.querySelector<HTMLInputElement>('input[type="email"]'), "client@example.test")
    await press(byText(ru.invoices.create))
    expect(state.posted).toEqual([expect.objectContaining({ title: "IT xidmətləri", autoSend: true, recipientEmail: "client@example.test" })])
  })

  const chooseCompany = async () => {
    const company = document.querySelector<HTMLInputElement>("#recurring-company")
    await act(async () => { company!.focus() })
    await type(company, "Bakı")
    await act(async () => { await new Promise((done) => setTimeout(done, 400)) })
    await flush()
    const option = document.querySelector<HTMLElement>('[data-testid="company-picker-option"]')
    expect(option?.textContent).toContain("Bakı Logistika MMC")
    await act(async () => { option!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })) })
    await flush()
  }

  it("takes the chosen company's address for the invoice", async () => {
    await open()
    const { default: ru } = await import("../../messages/ru.json")
    await press(byText(ru.invoices.newRecurring))
    await chooseCompany()
    expect(document.querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe("muhasibat@baki-logistika.az")
  })

  it("keeps an address already written when a company is chosen", async () => {
    await open()
    const { default: ru } = await import("../../messages/ru.json")
    await press(byText(ru.invoices.newRecurring))
    await type(document.querySelector<HTMLInputElement>('input[type="email"]'), "kassa@example.test")
    await chooseCompany()
    expect(document.querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe("kassa@example.test")
  })

  it("to a role that only reads invoices it draws no control, and says who changes schedules", async () => {
    state.role = "sales"
    await open()
    const { default: ru } = await import("../../messages/ru.json")
    expect(document.querySelector('[data-testid="recurring-read-only"]')?.textContent).toBe(ru.invoices.recurringReadOnly)
    for (const word of [ru.invoices.newRecurring, ru.invoices.makeNowBtn]) expect(byText(word)).toBeUndefined()
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(0)
    expect(document.querySelector(`[title="${ru.invoices.deleteTooltip}"]`)).toBeNull()
    expect(document.querySelector(`[title="${ru.invoices.stopTooltip}"]`)).toBeNull()
    // The schedules themselves are still there to read.
    expect(document.querySelectorAll('[data-testid="recurring-next-kind"]')).toHaveLength(2)
  })

  it("to a manager it draws the changes but not the deleting", async () => {
    state.role = "manager"
    await open()
    const { default: ru } = await import("../../messages/ru.json")
    expect(byText(ru.invoices.newRecurring)).toBeTruthy()
    expect(document.querySelector(`[title="${ru.invoices.stopTooltip}"]`)).not.toBeNull()
    expect(document.querySelector(`[title="${ru.invoices.deleteTooltip}"]`)).toBeNull()
  })
})
