// @vitest-environment jsdom
/**
 * The card of a customer's invoice, its correction and the recurring schedules, on the real screens with the real
 * Russian words. What the finance audit of 2026-12-27 found broken here: «Duplicate» opened /invoices/undefined, the
 * discount, the VÖEN and the day of payment never showed, a cancelled invoice was possible only with «Бухгалтерия», a
 * seller was offered buttons the server refuses, a correction emptied nothing and put 18 % on every invoice, and a
 * schedule without its first day was refused in silence.
 */
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ru from "../../messages/ru.json"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return {
    ...actual,
    useLocale: () => "ru",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "ru", messages: ru as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
const session = { data: { user: { id: "u-1", organizationId: "org-1", role: "admin" } }, status: "authenticated" }
const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }
const params = { id: "inv-1" }
let query = new URLSearchParams()
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("next/navigation", () => ({ useRouter: () => router, useParams: () => params, useSearchParams: () => query, usePathname: () => "/invoices/inv-1" }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/ai/advisor-record-widget", () => ({ AdvisorRecordWidget: () => null }))
/** «Бухгалтерия» of the company: null — it has none, and the card changes the status itself. */
let books: unknown = null
vi.mock("@/components/invoices/invoice-shipment", () => ({
  InvoiceBooks: () => createElement("p", null, "BOOKS"), InvoiceShipment: () => null, useInvoiceWork: () => ({ data: books, without: false, read: vi.fn() }),
}))
const said = vi.hoisted(() => [] as string[])
vi.mock("sonner", () => ({ toast: { error: (text: string) => { said.push(text) }, success: (text: string) => { said.push(text) } } }))

import InvoicePage from "@/app/(dashboard)/invoices/[id]/page"
import EditInvoicePage from "@/app/(dashboard)/invoices/[id]/edit/page"
import RecurringPage from "@/app/(dashboard)/invoices/recurring/page"

const words = ru.invoices
const invoiceOf = (over: Record<string, unknown> = {}) => ({
  id: "inv-1", invoiceNumber: "INV-2026-00014", title: "Xidmət", status: "sent", issueDate: "2026-12-01T00:00:00.000Z", dueDate: "2099-01-01T00:00:00.000Z", paymentTerms: "due_on_receipt",
  currency: "AZN", subtotal: 1000, discountType: "fixed", discountValue: 50, discountAmount: 50, includeVat: true, taxRate: 0.08, taxAmount: 76, totalAmount: 1026, paidAmount: 0, balanceDue: 1026,
  notes: "Köhnə qeyd", recipientEmail: "client@numune.az", voen: "1234567891", sentAt: "2026-12-02T00:00:00.000Z", viewedAt: null, paidAt: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  companyId: "c-1", company: { id: "c-1", name: "Nümunə MMC", email: null }, contactId: "k-1", contact: { id: "k-1", fullName: "Aynur", email: null, phone: null }, deal: null, contract: null,
  items: [{ id: "i-1", name: "Quraşdırma", description: "", quantity: 1, unitPrice: 1000, discount: 0, total: 1000, customFields: { unit: "ədəd" } }], payments: [], ...over,
})

let container: HTMLDivElement
let root: Root
let invoice: Record<string, unknown>
let schedules: unknown[]
let sent: Array<{ method: string; path: string; body: Record<string, unknown> | null }>
let answer: (method: string, path: string) => { status: number; body: unknown } | null
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  invoice = invoiceOf(); schedules = []; sent = []; answer = () => null; books = null; query = new URLSearchParams(); said.length = 0
  session.data.user.role = "admin"
  router.push.mockClear()
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), "http://localhost")
    const method = init?.method ?? "GET"
    if (method !== "GET") sent.push({ method, path: pathname, body: init?.body ? JSON.parse(String(init.body)) : null })
    const special = answer(method, pathname)
    if (special) return new Response(JSON.stringify(special.body), { status: special.status, headers: { "content-type": "application/json" } })
    const data = pathname === "/api/v1/invoices/inv-1" ? invoice : pathname === "/api/v1/recurring-invoices" ? schedules
      : pathname.endsWith("/pay-link") ? { url: "https://app.example/i/token", onlinePayment: { available: false, reason: "not_configured" } }
      : pathname === "/api/v1/organization/default-currency" ? { defaultCurrency: "AZN" } : []
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { "content-type": "application/json" } })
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

const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) }) }
const show = async (screen: ComponentType) => { await act(async () => { root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(screen))) }); await settle() }
const remount = async (screen: ComponentType) => { await act(async () => { root.unmount() }); root = createRoot(container); await show(screen) }
const all = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")]
const button = (text: string) => all().filter((one) => one.textContent?.trim() === text).at(-1)
const byId = (id: string) => document.body.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
const press = async (one: HTMLElement | null | undefined) => { expect(one).toBeTruthy(); await act(async () => { one!.click() }); await settle() }
async function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

const menu = async () => press(byId("record-more"))
const board = ru.invoiceBoard

describe("the invoice's card", () => {
  it("shows the discount, the VÖEN, the VAT and the days to pay in words", async () => {
    await show(InvoicePage)
    expect(container.textContent).toContain("1234567891")
    expect(container.textContent).not.toContain("due_on_receipt")
    const sheet = byId("invoice-sheet")!.textContent!
    expect(sheet).toContain("−50,00")
    expect(sheet).toContain("8%")
    expect(byId("sheet-total")!.textContent).toBe("1\u00a0026,00\u00a0₼")
  })

  it("an invoice without a day to pay is not late since 1970", async () => {
    invoice = invoiceOf({ dueDate: null })
    await show(InvoicePage)
    expect(byId("card-state")!.textContent).toBe(board.card.noDay)
    expect(container.textContent).not.toMatch(/20\s?\d{3} дн|1970/)
  })

  it("says how late the payment is and offers to remind first", async () => {
    invoice = invoiceOf({ dueDate: "2026-12-15T00:00:00.000Z", today: "2026-12-27", viewedAt: "2026-12-03T10:00:00.000Z" })
    await show(InvoicePage)
    expect(byId("card-state")!.textContent).toBe("Оплата опаздывает на 12 дней")
    await press(byId("card-remind"))
    const text = document.body.querySelector<HTMLTextAreaElement>('[data-testid="write-text"]')!
    // The customer reads it in the language of the document, and it names what is left.
    expect(text.value).toContain("INV-2026-00014")
    await press(byId("write-go"))
    expect(sent).toEqual([{ method: "POST", path: "/api/v1/invoices/inv-1/remind", body: { channel: "email", message: text.value } }])
  })

  describe("what the customer said on the page of the invoice", () => {
    const word = (over: Record<string, unknown>) => ({ id: "ans-1", kind: "paid", state: "open", day: "2026-12-26", text: null, file: null, reply: null, repliedAt: null, at: "2026-12-27T06:00:00.000Z", ...over })
    const owed = (answers: unknown[], over: Record<string, unknown> = {}) => invoiceOf({ dueDate: "2026-12-15T00:00:00.000Z", today: "2026-12-27", answers, reminderPlan: { on: true, days: [3] }, ...over })

    it("«we have paid»: their file, the statement first, the payment starts with their day, and the plan waits", async () => {
      invoice = owed([word({ file: "platezhka.pdf" })])
      await show(InvoicePage)
      expect(byId("card-state")!.textContent).toBe(board.card.said.paid)
      expect(byId("card-hero")!.textContent).toContain("День оплаты: 26 декабря.")
      expect(byId("card-said-file")!.getAttribute("href")).toBe("/api/v1/invoices/inv-1/answers/ans-1/file")
      expect(byId("card-statement")!.getAttribute("href")).toBe("/finance/bank?job=bank-statement")
      expect(byId("plan-held")!.textContent).toBe(board.plan.saidHolds)
      expect(byId("card-history")!.textContent).toContain(board.history.saidPaid)
      await press(byId("card-pay"))
      expect(document.body.querySelector<HTMLInputElement>('[data-testid="card-hero"] input[type="date"]')!.value).toBe("2026-12-26")
    })

    it("«the money has not come» is ready in the language of the invoice and may be changed", async () => {
      invoice = owed([word({})], { documentLanguage: "en" })
      answer = (_method, path) => (path.endsWith("/answers/ans-1") ? { status: 200, body: { success: true, data: { mailedTo: "client@numune.az", mailFailed: false } } } : null)
      await show(InvoicePage)
      await press(byId("card-no-money"))
      const field = document.body.querySelector<HTMLTextAreaElement>('[data-testid="card-reply"] textarea')!
      expect(field.value).toContain("The money has not reached our account yet.")
      await type(field, "Please check.")
      await press(byId("card-reply-send"))
      expect(sent).toEqual([{ method: "POST", path: "/api/v1/invoices/inv-1/answers/ans-1", body: { text: "Please check." } }])
      expect(said).toEqual(["Отправлено: client@numune.az"])
    })

    it("a question is quoted and answered at once; an empty answer is not sent; one taken by a colleague is said", async () => {
      invoice = owed([word({ kind: "question", day: null, text: "Сумма верна?" })])
      await show(InvoicePage)
      expect(byId("card-state")!.textContent).toBe(board.card.said.question)
      expect(byId("card-said")!.textContent).toContain("«Сумма верна?»")
      await press(byId("card-reply-send"))
      expect(byId("card-reply")!.textContent).toContain(board.refused.ANSWER_TEXT)
      answer = (_method, path) => (path.endsWith("/answers/ans-1") ? { status: 409, body: { error: "x", code: "ANSWER_TAKEN" } } : null)
      await type(document.body.querySelector<HTMLTextAreaElement>('[data-testid="card-reply"] textarea')!, "Да")
      await press(byId("card-reply-send"))
      expect(byId("card-reply")!.textContent).toContain(board.refused.ANSWER_TAKEN)
    })

    it("a named day is waited for; once it has passed the card says so and offers to remind", async () => {
      invoice = owed([word({ kind: "later", day: "2026-12-29" })])
      await show(InvoicePage)
      expect(byId("card-state")!.textContent).toBe("Клиент заплатит 29 декабря")
      expect(byId("plan-held")).not.toBeNull()
      invoice = owed([word({ kind: "later", day: "2026-12-26" })])
      await remount(InvoicePage)
      expect(byId("card-state")!.textContent).toBe("Не заплатил в обещанный день: 26 декабря")
      expect(byId("card-remind")).not.toBeNull()
      expect(byId("plan-held")).toBeNull()
    })

    it("a payment recorded after the word, and an answered one, leave the card as it was", async () => {
      invoice = owed([word({})], { paidAmount: 26, balanceDue: 1000, status: "partially_paid", payments: [{ id: "p", amount: 26, paymentMethod: "cash", paymentDate: "2026-12-27", reference: null, notes: null, createdAt: "2026-12-27T09:00:00.000Z" }] })
      await show(InvoicePage)
      expect(byId("card-state")!.textContent).toBe("Оплата опаздывает на 12 дней")
      invoice = owed([word({ state: "answered", reply: "Денег нет", repliedAt: "2026-12-27T08:00:00.000Z" })])
      await remount(InvoicePage)
      expect(byId("card-state")!.textContent).toBe("Оплата опаздывает на 12 дней")
      expect(byId("card-history")!.textContent).toContain(board.history.replied)
    })

    it("who only reads invoices sees the words and answers nothing", async () => {
      session.data.user.role = "sales"
      invoice = owed([word({ kind: "question", day: null, text: "Сумма верна?" })])
      await show(InvoicePage)
      expect(byId("card-said")!.textContent).toContain("Сумма верна?")
      expect(byId("card-reply")).toBeNull()
    })
  })

  it("«Make a copy» opens the copy", async () => {
    answer = (method, path) => (path.endsWith("/duplicate") && method === "POST" ? { status: 201, body: { success: true, data: { id: "inv-2" } } } : null)
    await show(InvoicePage)
    await menu()
    await press(all().find((one) => one.textContent?.includes(board.more.duplicate)))
    expect(router.push).toHaveBeenCalledWith("/invoices/inv-2")
  })

  it.each([["MAIL_NOT_CONNECTED", 422, board.refused.MAIL_NOT_CONNECTED], ["MAIL_FAILED", 502, board.refused.MAIL_FAILED]])("a letter that did not go says why: %s", async (code, status, text) => {
    invoice = invoiceOf({ status: "draft", sentAt: null })
    query = new URLSearchParams("send=1")
    answer = (_method, path) => (path.endsWith("/send") ? { status, body: { error: code, code } } : null)
    await show(InvoicePage)
    // The form is open already: «Check and send» of a new invoice leads here.
    await press(byId("write-go"))
    expect(byId("field-problem")!.textContent).toBe(text)
  })

  it("an invoice given by hand is marked sent without a letter", async () => {
    invoice = invoiceOf({ status: "draft", sentAt: null })
    query = new URLSearchParams("send=1")
    await show(InvoicePage)
    await press(byId("mark-sent"))
    expect(sent).toEqual([{ method: "PUT", path: "/api/v1/invoices/inv-1", body: { status: "sent" } }])
  })

  it("is cancelled after a question, and brought back", async () => {
    await show(InvoicePage)
    await menu()
    await press(byId("invoice-cancel"))
    expect(sent).toEqual([])
    await press(all().filter((one) => one.textContent?.trim() === board.more.cancel).at(-1))
    expect(sent.at(-1)).toEqual({ method: "PUT", path: "/api/v1/invoices/inv-1", body: { status: "cancelled" } })
    invoice = invoiceOf({ status: "cancelled" })
    await act(async () => { root.unmount() }); root = createRoot(container)
    await show(InvoicePage)
    await press(byId("invoice-restore"))
    expect(sent.at(-1)!.body).toEqual({ status: "sent" })
  })

  it("with «Бухгалтерия» neither the status nor a payment is written here", async () => {
    books = { work: { inBooks: true } }
    await show(InvoicePage)
    expect(container.textContent).toContain("BOOKS")
    expect(byId("card-pay")).toBeNull()
    expect(byId("payments-add")).toBeNull()
    await menu()
    expect(byId("invoice-cancel")).toBeNull()
  })

  it("the customer's advance pays the invoice by one press, once it is sent and only by who may", async () => {
    const strip = () => byId("advance-strip")?.textContent?.replace(/\s+/g, " ")
    invoice = invoiceOf({ status: "draft", sentAt: null, advance: { total: 150, currency: "AZN", parts: [{ id: "p-1", amount: 150, on: "2026-12-12" }] } })
    answer = (method, path) => (method === "POST" && path === "/api/v1/invoices/inv-1/advance" ? { status: 200, body: { success: true, data: { used: 150, currency: "AZN" } } } : null)
    await show(InvoicePage)
    expect(strip()).toBe("У этого клиента есть аванс 150,00 ₼Пришёл на счёт 12 декабря, ни на один счёт не записан. Когда счёт будет отправлен, его можно оплатить авансом.")
    expect(byId("advance-use")).toBeNull()
    invoice = invoiceOf({ advance: invoice.advance })
    await remount(InvoicePage)
    expect(strip()).toContain("После аванса останется долг 876,00 ₼.")
    await press(byId("advance-use"))
    expect(sent).toEqual([{ method: "POST", path: "/api/v1/invoices/inv-1/advance", body: null }])
    expect(said.map((one) => one.replace(/\s+/g, " "))).toEqual(["Из аванса записано 150,00 ₼"])
    session.data.user.role = "viewer"
    await remount(InvoicePage)
    expect(strip()).toContain("150,00 ₼")
    expect(byId("advance-use")).toBeNull()
  })

  it("a payment is taken off only by who may, after a question", async () => {
    invoice = invoiceOf({ paidAmount: 26, balanceDue: 1000, status: "partially_paid", payments: [{ id: "p-1", amount: 26, paymentMethod: "check", paymentDate: "2026-12-05T00:00:00.000Z", reference: null, notes: null, createdAt: "2026-12-05T09:00:00.000Z" }] })
    await show(InvoicePage)
    // «Чек» is not offered any more, but a payment recorded so is still named.
    expect(byId("card-payments")!.textContent).toContain(board.method.check)
    await press(byId("remove-payment"))
    expect(sent).toEqual([])
    await press(all().filter((one) => one.textContent?.trim() === board.payments.takeOff).at(-1))
    expect(sent).toEqual([{ method: "DELETE", path: "/api/v1/invoices/inv-1/payments/p-1", body: null }])
    session.data.user.role = "manager"
    await act(async () => { root.unmount() }); root = createRoot(container)
    await show(InvoicePage)
    expect(byId("remove-payment")).toBeNull()
  })

  it("«the CRM reminds by itself» is off until it is pressed, and then keeps its days", async () => {
    await show(InvoicePage)
    expect(byId("plan-switch")!.getAttribute("aria-checked")).toBe("false")
    await press(byId("plan-switch"))
    expect(sent).toEqual([{ method: "PUT", path: "/api/v1/invoices/inv-1/reminder-plan", body: { on: true, days: [-3, 3, 14] } }])
  })

  it("the old chain of letters is reached only where one was set up", async () => {
    await show(InvoicePage)
    await menu()
    expect(byId("more-chain")).toBeNull()
    invoice = invoiceOf({ chain: { active: true } })
    await act(async () => { root.unmount() }); root = createRoot(container)
    await show(InvoicePage)
    await menu()
    expect(byId("more-chain")).toBeTruthy()
  })

  it("a seller reads the invoice and is offered nothing the server would refuse", async () => {
    session.data.user.role = "sales"
    await show(InvoicePage)
    for (const id of ["card-pay", "card-remind", "card-send", "payments-add", "card-edit", "plan-for-new"]) expect(byId(id), id).toBeNull()
    expect(byId("plan-switch")!.hasAttribute("disabled")).toBe(true)
    await menu()
    for (const id of ["invoice-cancel", "invoice-delete", "more-chain"]) expect(byId(id), id).toBeNull()
    expect([...container.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toContain("/api/v1/invoices/inv-1/pdf?format=pdf&stamp=true")
  })
})

describe("correcting an invoice", () => {
  it("keeps its own VAT rate and columns, and an emptied field is emptied", async () => {
    await show(EditInvoicePage)
    await press(byId("form-extra-open"))
    await type([...container.querySelectorAll("textarea")].find((one) => one.value === "Köhnə qeyd")!, "")
    await press(byId("form-save"))
    expect(sent[0]).toMatchObject({ method: "PUT", path: "/api/v1/invoices/inv-1" })
    expect(sent[0].body).toMatchObject({ taxRate: 0.08, notes: null, discountType: "fixed", discountValue: 50, companyId: "c-1", contactId: "k-1", items: [expect.objectContaining({ quantity: 1, unitPrice: 1000, customFields: { unit: "ədəd" } })] })
    expect(sent[0].body).not.toHaveProperty("status")
    expect(router.push).toHaveBeenCalledWith("/invoices/inv-1")
  })
})

describe("recurring invoices", () => {
  const schedule = {
    id: "r-1", title: "Dəstək", titleTemplate: "Dəstək — {month}", companyId: "c-1", company: { id: "c-1", name: "Nümunə MMC" }, frequency: "monthly", intervalCount: 1, startDate: "2026-12-01T00:00:00.000Z",
    endDate: null, maxOccurrences: null, currency: "AZN", includeVat: false, taxRate: 0, paymentTerms: "net15", recipientEmail: "client@numune.az", autoSend: false, notes: null, isActive: true, nextRunDate: "2027-01-01T00:00:00.000Z",
    totalGenerated: 1, items: [{ id: "x", name: "Dəstək", quantity: 1, unitPrice: 200, discount: 0 }],
  }
  const startDay = () => document.body.querySelector<HTMLInputElement>('input[type="date"]')!

  it("a new one starts from today; without a first day it says so and sends nothing", async () => {
    await show(RecurringPage)
    await press(all().find((one) => one.textContent?.includes(words.newRecurring)))
    expect(startDay().value).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    await type(document.body.querySelector<HTMLInputElement>(`input[placeholder="${words.recurringTitlePlaceholder}"]`)!, "Dəstək")
    await type(startDay(), "")
    await press(button(words.create))
    expect(sent).toEqual([])
    expect(byId("recurring-start-problem")!.textContent).toBe(words.startDateNeeded)
  })

  it("a refused one says so, and the window keeps what was typed", async () => {
    answer = (method, path) => (method === "POST" && path === "/api/v1/recurring-invoices" ? { status: 400, body: { error: "Validation failed" } } : null)
    await show(RecurringPage)
    await press(all().find((one) => one.textContent?.includes(words.newRecurring)))
    const title = () => document.body.querySelector<HTMLInputElement>(`input[placeholder="${words.recurringTitlePlaceholder}"]`)!
    await type(title(), "Dəstək")
    await press(button(words.create))
    expect(said).toEqual([words.recurringSaveFailed])
    expect(title().value).toBe("Dəstək")
  })

  it("is corrected: opened filled in, and its first day is not sent back unless it was changed", async () => {
    schedules = [schedule]
    await show(RecurringPage)
    expect(container.textContent).toContain("Nümunə MMC")
    await press(byId("recurring-edit"))
    expect(startDay().value).toBe("2026-12-01")
    await press(all().filter((one) => one.textContent?.trim() === ru.common.save).at(-1))
    expect(sent[0]).toMatchObject({ method: "PUT", path: "/api/v1/recurring-invoices/r-1", body: { title: "Dəstək", companyId: "c-1", recipientEmail: "client@numune.az", paymentTerms: "net15" } })
    expect(sent[0].body).not.toHaveProperty("startDate")
    expect(sent[0].body).not.toHaveProperty("frequency")
  })
})
