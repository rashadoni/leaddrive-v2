// @vitest-environment jsdom
// A supplier's bill in its window (owner 2026-12-14, «Да, начни»): entered and corrected in one place, with the
// supplier from the list, the currency and the bill itself. What is missing is said at the field; only what was changed
// is sent; a file that is not taken does not lose the bill already saved.
// What the server does with it is finance-supplier-bills-postgres.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { Bill } from "@/lib/finance/types"

const state = vi.hoisted(() => ({ role: "admin", query: "" }))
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
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.query) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role } }, status: "authenticated" }) }))
const toasts = vi.hoisted(() => ({ said: [] as string[] }))
vi.mock("sonner", () => ({ toast: { success: (text: string) => toasts.said.push(text), error: (text: string) => toasts.said.push(text) } }))

import { APDashboard } from "@/components/finance/ap-dashboard"

const bill = (over: Partial<Bill> = {}): Bill => ({
  id: "b-1", billNumber: "15", vendorName: "Azercell", vendorId: "c-1", title: "Телефоны", status: "pending", totalAmount: 100, paidAmount: 0, balanceDue: 100,
  currency: "USD", issueDate: "2026-12-01T00:00:00.000Z", dueDate: null, category: "связь", notes: null, createdAt: "2026-12-01T00:00:00.000Z", payments: [], files: [], ...over,
})
let bills: Bill[] = []
let sent: Array<{ method: string; url: string; body: unknown }> = []
let refuse: ((method: string, url: string) => { status: number; code: string } | null) = () => null
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  bills = [bill()]
  sent = []
  refuse = () => null
  state.role = "admin"
  state.query = ""
  toasts.said = []
  vi.stubGlobal("confirm", vi.fn(() => true))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    if (url.includes("default-currency")) return json({ success: true, data: { defaultCurrency: "EUR" } })
    if (url.includes("/suppliers") && method === "GET") return json({ data: { companies: [{ id: "c-1", name: "Azercell" }, { id: "c-2", name: "Bakcell" }] } })
    if (url.includes("/stats")) return json({ data: { currency: "USD", currencies: ["USD"], total: 100, overdueTotal: 0, overdueCount: 0, aging: [], topVendors: [] } })
    if (method === "GET") return json({ data: bills })
    sent.push({ method, url, body: init?.body instanceof FormData ? (init.body.get("file") as File).name : init?.body ? JSON.parse(String(init.body)) : null })
    const refusal = refuse(method, url)
    if (refusal) return json({ error: refusal.code, code: refusal.code }, refusal.status)
    if (url.includes("/files")) return json({ data: { id: `f-${sent.length}`, fileName: String(sent.at(-1)!.body), fileSize: 4, mimeType: "application/pdf" } }, 201)
    return json({ data: { ...bill(), id: method === "POST" ? "b-new" : "b-1" } }, method === "POST" ? 201 : 200)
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
  await act(async () => { root.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }), children: createElement(APDashboard) })) })
  await settle()
  await settle()
}
const button = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].filter((one) => one.textContent?.trim() === text).at(-1)!
const press = async (text: string) => { await act(async () => { button(text).click() }); await settle() }
const input = (id: string) => document.getElementById(id) as HTMLInputElement
async function type(id: string, value: string) {
  const element = input(id)
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
}
const pickFiles = async (...files: File[]) => {
  const field = document.querySelector<HTMLInputElement>('[data-testid="bill-file-input"]')!
  Object.defineProperty(field, "files", { configurable: true, value: files })
  await act(async () => { field.dispatchEvent(new Event("change", { bubbles: true })) })
}
const problems = () => [...document.body.querySelectorAll('[data-testid^="bill-problem-"]')].map((one) => one.getAttribute("data-testid")!.replace("bill-problem-", ""))
const pdf = (name: string) => new File(["%PDF"], name, { type: "application/pdf" })

describe("a supplier's bill", () => {
  it("says at the fields what a new bill lacks, and sends nothing", async () => {
    await open()
    await press("Новый счёт")
    expect(problems()).toEqual([])
    await press("Создать счёт")
    expect(problems()).toEqual(["vendor", "billNumber", "title", "totalAmount"])
    expect(sent).toEqual([])
  })

  it("is entered with the supplier's card, in the organization's currency until another is chosen, and its file goes after it", async () => {
    await open()
    await press("Новый счёт")
    expect(input("bill-currency").value).toBe("EUR")
    await act(async () => { input("bill-vendor").focus() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    const option = [...document.querySelectorAll('[data-testid="company-picker-option"]')].find((one) => one.textContent?.includes("Bakcell"))!
    await act(async () => { option.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })) })
    await type("bill-billNumber", "77")
    await type("bill-title", "Интернет")
    await type("bill-totalAmount", "1 200,50")
    await type("bill-currency", "AZN")
    await type("bill-issueDate", "2026-12-10")
    await pickFiles(pdf("77.pdf"))
    await press("Создать счёт")
    expect(sent).toEqual([
      { method: "POST", url: "/api/finance/payables", body: { vendorId: "c-2", vendorName: "Bakcell", billNumber: "77", title: "Интернет", totalAmount: 1200.5, currency: "AZN", issueDate: "2026-12-10", dueDate: null, category: null, notes: null } },
      { method: "POST", url: "/api/finance/payables/b-new/files", body: "77.pdf" },
    ])
    expect(toasts.said).toEqual(["Счёт добавлен"])
    expect(input("bill-title")).toBeNull()
  })

  it("sends only what was corrected", async () => {
    await open()
    await press("Изменить")
    expect([input("bill-billNumber").value, input("bill-totalAmount").value, input("bill-currency").value, input("bill-issueDate").value]).toEqual(["15", "100", "USD", "2026-12-01"])
    await type("bill-totalAmount", "90")
    await type("bill-dueDate", "2026-12-31")
    await press("Сохранить")
    expect(sent).toEqual([{ method: "PUT", url: "/api/finance/payables/b-1", body: { totalAmount: 90, dueDate: "2026-12-31" } }])
  })

  it("says a refusal at its field, and the window stays", async () => {
    refuse = () => ({ status: 409, code: "NUMBER_TAKEN" })
    await open()
    await press("Изменить")
    await type("bill-billNumber", "16")
    await press("Сохранить")
    expect(problems()).toEqual(["billNumber"])
    expect(document.body.textContent).toContain("У этого поставщика уже есть счёт с таким номером в этом году.")
    expect(input("bill-billNumber").value).toBe("16")
  })

  it("keeps the currency of a bill that has payments, and lists them", async () => {
    bills = [bill({ paidAmount: 40, balanceDue: 60, status: "partially_paid", payments: [{ id: "p-1", billId: "b-1", amount: 40, currency: "USD", paymentMethod: "cash", paymentDate: "2026-12-05T00:00:00.000Z", reference: "ПП 4" }] })]
    await open()
    await press("Изменить")
    expect(input("bill-currency").disabled).toBe(true)
    expect(document.body.textContent).toContain("По счёту есть оплаты в USD")
    expect(document.querySelector('[data-testid="bill-payments"]')!.textContent).toBe("05.12.2026ПП 440 $Снять")
  })

  it("a payment recorded by mistake is taken off after a question; one an order made says which order", async () => {
    bills = [bill({ paidAmount: 40, balanceDue: 60, status: "partially_paid", payments: [{ id: "p-1", billId: "b-1", amount: 40, currency: "USD", paymentMethod: "cash", paymentDate: "2026-12-05T00:00:00.000Z", reference: "ПП 4" }] })]
    await open()
    await press("Изменить")
    vi.mocked(confirm).mockReturnValueOnce(false)
    await press("Снять")
    expect(sent).toEqual([])
    vi.mocked(confirm).mockReturnValueOnce(true)
    await press("Снять")
    expect(sent).toEqual([{ method: "DELETE", url: "/api/finance/payables/b-1/payments/p-1", body: null }])
    refuse = () => ({ status: 409, code: "PAYMENT_OF_ORDER" })
    vi.mocked(confirm).mockReturnValueOnce(true)
    await press("Снять")
    expect(toasts.said.at(-1)).toContain("Верните его в «Платежах»")
  })

  it("a file that is not taken leaves the bill saved, and the next press does not enter it twice", async () => {
    let first = true
    refuse = (_method, url) => (url.includes("/files") && first ? ((first = false), { status: 500, code: "X" }) : null)
    await open()
    await press("Новый счёт")
    await type("bill-vendor", "Кто-то")
    await type("bill-billNumber", "1")
    await type("bill-title", "Аренда")
    await type("bill-totalAmount", "5")
    await pickFiles(pdf("a.pdf"), new File(["x"], "a.exe"))
    expect(document.querySelector('[data-testid="bill-file-problem"]')!.textContent).toContain("Нужен PDF, фото, Excel или Word")
    await press("Создать счёт")
    expect(toasts.said).toEqual(["Счёт сохранён, но файлы не приложены: 2"])
    await press("Сохранить")
    expect(sent.map((one) => `${one.method} ${one.url}`)).toEqual(["POST /api/finance/payables", "POST /api/finance/payables/b-new/files", "POST /api/finance/payables/b-new/files"])
  })

  it("asks before what was typed is lost", async () => {
    await open()
    await press("Изменить")
    await press("Отмена")
    expect(confirm).not.toHaveBeenCalled()
    await press("Изменить")
    await type("bill-title", "Другое")
    vi.mocked(confirm).mockReturnValueOnce(false)
    await press("Отмена")
    expect(input("bill-title").value).toBe("Другое")
  })

  it("a reader opens the bill and its file and is offered nothing to press", async () => {
    state.role = "viewer"
    bills = [bill({ files: [{ id: "f-1", fileName: "Счёт 15.pdf", fileSize: 2048, mimeType: "application/pdf" }] })]
    await open()
    expect(button("Изменить")).toBeUndefined()
    await act(async () => { [...document.querySelectorAll("button")].find((one) => one.textContent?.startsWith("15"))!.click() })
    expect(document.querySelector<HTMLAnchorElement>('[data-testid="bill-files"] a')!.getAttribute("href")).toBe("/api/finance/payables/b-1/files/f-1")
    expect(input("bill-title").closest("fieldset")!.disabled).toBe(true)
    for (const name of ["Сохранить", "Прикрепить файл", "Убрать"]) expect(button(name)).toBeUndefined()
  })

  it("a payment starts from what is left and from today, in the bill's currency", async () => {
    bills = [bill({ paidAmount: 40, balanceDue: 60, status: "partially_paid" })]
    await open()
    await press("Оплатить")
    expect(document.body.textContent).toContain("Счёт № 15, Azercell. Осталось оплатить: 60 $.")
    expect(input("bill-payment-amount").value).toBe("60")
    await type("bill-payment-amount", "25,5")
    await type("bill-payment-day", "2026-12-03")
    await press("Записать оплату")
    expect(sent).toEqual([{ method: "POST", url: "/api/finance/payables/b-1/payments", body: { amount: 25.5, paymentDate: "2026-12-03" } }])
  })

  it("more than is left is stopped at the field, and a bill already paid is said in words", async () => {
    bills = [bill({ paidAmount: 40, balanceDue: 60, status: "partially_paid" })]
    await open()
    await press("Оплатить")
    await type("bill-payment-amount", "61")
    await press("Записать оплату")
    expect(sent).toEqual([])
    expect(document.querySelector('[data-testid="payment-over"]')!.textContent).toBe("Это больше, чем осталось оплатить.")
    refuse = () => ({ status: 409, code: "BILL_PAID" })
    await type("bill-payment-amount", "60")
    await press("Записать оплату")
    expect(document.querySelector('[data-testid="payment-refused"]')!.textContent).toBe("Этот счёт уже оплачен.")
  })

  it("several bills at once: each button takes the ones it fits, says how many, and cancelling asks", async () => {
    bills = [bill(), bill({ id: "b-2", billNumber: "16", status: "paid", paidAmount: 100, balanceDue: 0 }), bill({ id: "b-3", billNumber: "17", status: "cancelled" }), bill({ id: "b-4", billNumber: "18", status: "partially_paid", paidAmount: 1, balanceDue: 99 })]
    await open()
    await act(async () => { document.querySelector<HTMLInputElement>('thead input[type="checkbox"]')!.click() })
    await settle()
    expect(document.querySelector('[data-testid="bulk-to-work"]')!.textContent).toContain("В работу · 1")
    expect(document.querySelector('[data-testid="bulk-cancel"]')!.textContent).toContain("Отменить · 1")
    vi.mocked(confirm).mockReturnValueOnce(true)
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="bulk-cancel"]')!.click() })
    await settle()
    expect(sent).toEqual([{ method: "PUT", url: "/api/finance/payables/b-1", body: { status: "cancelled" } }])
  })

  it("«Open» on the panel names the bill, and its window opens", async () => {
    state.query = "tab=payables&billId=b-1"
    await open()
    expect(input("bill-billNumber").value).toBe("15")
  })

  it("the days chosen above are the list's too", async () => {
    bills = [bill(), bill({ id: "b-2", billNumber: "OLD-1", issueDate: "2025-02-01T00:00:00.000Z" })]
    await open()
    const [from, to] = [...document.querySelectorAll<HTMLInputElement>('input[type="date"]')]
    for (const [field, value] of [[from, "2026-01-01"], [to, "2026-12-31"]] as const) {
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
    }
    await settle()
    expect(document.querySelector("tbody")!.textContent).toContain("15")
    expect(document.querySelector("tbody")!.textContent).not.toContain("OLD-1")
  })
})
