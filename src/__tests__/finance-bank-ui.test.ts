// @vitest-environment jsdom
// «Finance → Bank» (owner 2026-12-15, «Да, начни»): the money on each account as the bank says it, the lines to sort
// out with what each looks like and why, confirming, choosing another document, naming a fee, undoing — and the
// columns of an unknown table asked once. What the server does is bank-statements-postgres.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { BankData, BankLine } from "@/lib/finance/types"

const state = vi.hoisted(() => ({ role: "admin" }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/ru.json")
  const translators = new Map<string, unknown>()
  return {
    ...actual,
    useLocale: () => "ru",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "ru", messages: messages as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role } }, status: "authenticated" }) }))
const toasts = vi.hoisted(() => ({ said: [] as string[] }))
vi.mock("sonner", () => ({ toast: { success: (text: string) => toasts.said.push(text), error: (text: string) => toasts.said.push(text) } }))

import { BankDashboard } from "@/components/finance/bank-dashboard"

const line = (over: Partial<BankLine> = {}): BankLine => ({
  id: "l-1", bankAccountId: "a-1", bookedAt: "2026-12-02", direction: "in", amount: 1500, currency: "AZN", counterpartyName: "Nümunə MMC",
  counterpartyTaxId: "1234567890", counterpartyAccount: null, purpose: "INV-2026-00012 üzrə ödəniş", bankReference: "B1", status: "new",
  outcome: null, category: null, decidedAt: null, decidedWith: null, sure: true,
  suggestions: [{ kind: "invoice", id: "inv-12", score: 140, reasons: ["number", "taxId", "amount", "name"], candidate: { kind: "invoice", id: "inv-12", number: "INV-2026-00012", party: "Nümunə MMC", amount: 1500, currency: "AZN", day: null } }],
  ...over,
})
let data: Record<string, BankData> = {}
let sent: Array<{ method: string; url: string; body: unknown }> = []
let answer: (method: string, url: string) => Response | null = () => null
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  state.role = "admin"
  toasts.said = []
  sent = []
  answer = () => null
  const accounts = [{ id: "a-1", accountName: "Əsas hesab", bankName: "Kapital Bank", accountNumber: "AZ21NABZ00000000137010001944", currency: "AZN", balance: 8700, balanceOn: "2026-12-06", waiting: 2 }]
  data = {
    todo: { accounts, statements: [{ id: "s-1", bankAccountId: "a-1", fileName: "dekabr.sta", format: "mt940", periodFrom: "2026-12-01", periodTo: "2026-12-06", lineCount: 5, addedCount: 5, uploadedAt: "2026-12-07T10:00:00Z", deletable: false }],
      lines: [line(), line({ id: "l-2", direction: "out", amount: 2.5, counterpartyName: null, counterpartyTaxId: null, purpose: "Hesabın xidmət haqqı", sure: false, suggestions: [] })] },
    done: { accounts, statements: [], lines: [
      line({ id: "l-3", status: "done", outcome: "invoice_payment", decidedWith: "INV-2026-00011", sure: false, suggestions: [] }),
      line({ id: "l-4", status: "done", direction: "out", amount: 2.5, outcome: "other", category: "fee", sure: false, suggestions: [] }),
    ] },
  }
  vi.stubGlobal("confirm", vi.fn(() => true))
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    if (method === "GET" && url.startsWith("/api/finance/bank?")) return json({ data: data[new URLSearchParams(url.split("?")[1]).get("view") ?? "todo"] })
    if (method === "GET" && url.includes("/choices")) return json({ data: [{ kind: "invoice", id: "inv-13", number: "INV-2026-00013", party: "Başqa MMC", amount: 800, currency: "AZN", day: null }, { kind: "invoice", id: "inv-12", number: "INV-2026-00012", party: "Nümunə MMC", amount: 1500, currency: "AZN", day: null }] })
    const body = init?.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([key, value]) => [key, value instanceof File ? value.name : value])) : init?.body ? JSON.parse(String(init.body)) : null
    sent.push({ method, url, body })
    return answer(method, url) ?? json({ data: url.endsWith("/sure") ? { done: 1, skipped: [] } : { success: true } })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })
async function open() {
  await act(async () => { root.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, createElement(BankDashboard))) })
  await settle()
  await settle()
}
const buttons = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].filter((one) => one.textContent?.trim().startsWith(text))
const press = async (text: string, at = 0) => { await act(async () => { buttons(text)[at].click() }); await settle() }
const lines = () => [...document.querySelectorAll('[data-testid="bank-line"]')]

describe("the Bank tab", () => {
  it("shows the money on the account by the bank's day, and what each line looks like and why", async () => {
    await open()
    expect(document.querySelector('[data-testid="bank-accounts"]')!.textContent).toBe("Əsas hesab2 строки ждутKapital Bank · AZ21NABZ000000001370100019448,700.00 ₼по выписке на 06.12.2026")
    expect(lines()[0].textContent).toContain("Похоже на: счёт клиента INV-2026-00012, Nümunə MMC, к оплате 1,500.00 ₼")
    expect([...lines()[0].querySelectorAll("span.rounded-full")].map((chip) => chip.textContent)).toEqual(["номер в назначении", "тот же VÖEN", "та же сумма", "то же имя"])
    expect(lines()[1].textContent).toContain("CRM не нашла, к чему это относится.")
    expect(lines()[1].textContent).toContain("Получатель не указан")
    expect(document.querySelector('[data-testid="bank-sure"]')!.textContent).toContain("CRM уверена в 1 строке")
  })

  it("confirms the sure ones in one press, and one line by its own button", async () => {
    await open()
    await press("Подтвердить все (1)")
    expect(sent).toEqual([{ method: "POST", url: "/api/finance/bank/lines/sure", body: { lineIds: ["l-1"] } }])
    await press("Да, это оно")
    expect(sent[1]).toEqual({ method: "POST", url: "/api/finance/bank/lines/l-1", body: { kind: "invoice", id: "inv-12" } })
    expect(toasts.said).toEqual(["Подтверждено: 1", "Готово: оплата учтена"])
  })

  it("chooses another invoice from the list, found by number", async () => {
    await open()
    await press("Выбрать счёт клиента")
    const search = document.querySelector<HTMLInputElement>('input[aria-label="Номер, название или сумма"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "00013")
      search.dispatchEvent(new Event("input", { bubbles: true }))
    })
    const choices = [...document.querySelectorAll('[data-testid="bank-choices"] button')]
    expect(choices.map((one) => one.textContent)).toEqual(["счёт клиента INV-2026-00013, Başqa MMC, к оплате 800.00 ₼"])
    await act(async () => { (choices[0] as HTMLButtonElement).click() })
    await settle()
    expect(sent).toEqual([{ method: "POST", url: "/api/finance/bank/lines/l-1", body: { kind: "invoice", id: "inv-13" } }])
  })

  it("names a fee, and says a refusal at the line", async () => {
    await open()
    await press("Другое…", 1)
    expect([...document.querySelectorAll('[data-testid="bank-other"] button')].map((one) => one.textContent)).toEqual(["Комиссия банка", "Зарплата", "Налоги", "Перевод между своими счетами", "Прочий расход", "Пропустить"])
    answer = () => json({ error: "ALREADY_DECIDED", code: "ALREADY_DECIDED" }, 409)
    await press("Комиссия банка")
    expect(sent[0]).toEqual({ method: "POST", url: "/api/finance/bank/lines/l-2", body: { kind: "other", category: "fee" } })
    expect(document.querySelector('[data-testid="bank-line-problem"]')!.textContent).toContain("Эту строку уже разобрал кто-то другой.")
  })

  it("shows what a line became, and undoes it after asking", async () => {
    await open()
    await press("Разобрано")
    expect([...document.querySelectorAll('[data-testid="bank-line-outcome"]')].map((one) => one.textContent)).toEqual(["Записана оплата счёта INV-2026-00011", "Отмечено: Комиссия банка"])
    await press("Отменить")
    expect(confirm).toHaveBeenCalledWith("Отменить? Оплата, которую записала эта строка, будет удалена из счёта.")
    expect(sent).toEqual([{ method: "DELETE", url: "/api/finance/bank/lines/l-3", body: null }])
  })

  it("a manager decides but does not undo; a reader only reads", async () => {
    state.role = "manager"
    await open()
    expect(buttons("Загрузить выписку")).toHaveLength(1)
    await press("Разобрано")
    expect(buttons("Отменить")).toHaveLength(0)
    await act(async () => { root.unmount() })
    root = createRoot(container)
    state.role = "viewer"
    await open()
    expect([buttons("Загрузить выписку"), buttons("Да, это оно"), buttons("Подтвердить все")].map((found) => found.length)).toEqual([0, 0, 0])
  })

  it("asks for the columns of an unknown table, and sends them with the same file", async () => {
    let asked = false
    answer = (method, url) => {
      if (method !== "POST" || !url.endsWith("/statements")) return null
      if (!asked) { asked = true; return json({ data: { kind: "columns", shape: { header: ["Gün", "Açıqlama", "Pul"], sample: [["10.12.2026", "Satış", "250,00"]], guess: { date: 0, purpose: 1 }, signature: "gun|aciqlama|pul" } } }) }
      return json({ data: { kind: "imported", statementId: "s-2", lines: 2, added: 2, known: 0, closingBalance: null, periodFrom: "2026-12-10", periodTo: "2026-12-11" } }, 201)
    }
    await open()
    await press("Загрузить выписку")
    await press("Прочитать")
    expect(document.querySelector('[data-testid="statement-problem"]')!.textContent).toContain("Выберите файл выписки")
    const field = document.querySelector<HTMLInputElement>('[data-testid="statement-file"]')!
    Object.defineProperty(field, "files", { configurable: true, value: [new File(["x"], "x.csv")] })
    await act(async () => { field.dispatchEvent(new Event("change", { bubbles: true })) })
    await press("Прочитать")
    expect(document.body.textContent).toContain("Какой столбец что значит")
    await press("Прочитать выписку")
    expect(document.querySelector('[data-testid="statement-problem"]')!.textContent).toContain("Нужны дата и сумма")
    expect(sent).toHaveLength(1)
    const money = document.querySelector<HTMLSelectElement>('select[aria-label="Столбец «Pul»"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(money, "amount")
      money.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await press("Прочитать выписку")
    expect(sent.map((one) => one.body)).toEqual([
      { bankAccountId: "a-1", file: "x.csv" },
      { bankAccountId: "a-1", file: "x.csv", columns: JSON.stringify({ date: 0, purpose: 1, amount: 2 }) },
    ])
    expect(toasts.said).toEqual(["Прочитано строк: 2, новых: 2."])
  })
})
