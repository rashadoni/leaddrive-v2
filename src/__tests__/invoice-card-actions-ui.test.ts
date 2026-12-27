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
vi.mock("@/components/invoices/invoice-pay-link-button", () => ({ InvoicePayLinkButton: () => null }))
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
const show = async (screen: ComponentType) => { await act(async () => { root.render(createElement(screen)) }); await settle() }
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

describe("the invoice's card", () => {
  it("shows the discount, the VÖEN and the days to pay in words", async () => {
    await show(InvoicePage)
    expect(container.textContent).toContain("1234567891")
    expect(container.textContent).not.toContain("due_on_receipt")
    // The tab of goods: the discount row was never drawn, and 8 % of VAT read «0.08%».
    const goods = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) => tab.textContent?.includes(words.items))!
    await act(async () => { goods.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })) })
    await settle()
    expect(container.textContent).toContain("-50 ")
    expect(container.textContent).toContain("8%")
    expect(container.textContent).not.toContain("0.08%")
  })

  it("an invoice without a day to pay is not overdue since 1970", async () => {
    invoice = invoiceOf({ dueDate: null })
    await show(InvoicePage)
    expect(container.textContent).not.toMatch(/20\s?\d{3}|1970/)
  })

  it("«Duplicate» opens the copy", async () => {
    answer = (method, path) => (path.endsWith("/duplicate") && method === "POST" ? { status: 201, body: { success: true, data: { id: "inv-2" } } } : null)
    await show(InvoicePage)
    await press(button(words.duplicate))
    expect(router.push).toHaveBeenCalledWith("/invoices/inv-2")
  })

  it.each([["MAIL_NOT_CONNECTED", 422, words.mailNotConnected], ["MAIL_FAILED", 502, words.mailFailed]])("a letter that did not go says why: %s", async (code, status, text) => {
    query = new URLSearchParams("send=1")
    answer = (_method, path) => (path.endsWith("/send") ? { status, body: { error: code, code } } : null)
    await show(InvoicePage)
    // The window is open already: «Save and send» of the form leads here.
    const go = all().filter((one) => one.textContent?.includes(words.send) && one.closest('[role="dialog"], [data-dialog], .fixed')).at(-1)
    await press(go)
    expect(byId("send-error")!.textContent).toBe(text)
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
    await press(byId("invoice-cancel"))
    expect(sent).toEqual([])
    await press(all().filter((one) => one.textContent?.trim() === words.cancelInvoice).at(-1))
    expect(sent.at(-1)).toEqual({ method: "PUT", path: "/api/v1/invoices/inv-1", body: { status: "cancelled" } })
    invoice = invoiceOf({ status: "cancelled" })
    await act(async () => { root.unmount() }); root = createRoot(container)
    await show(InvoicePage)
    await press(byId("invoice-restore"))
    expect(sent.at(-1)!.body).toEqual({ status: "sent" })
  })

  it("with «Бухгалтерия» the status is changed in its own block, not twice", async () => {
    books = { work: { inBooks: true } }
    await show(InvoicePage)
    expect(container.textContent).toContain("BOOKS")
    expect(byId("invoice-cancel")).toBeNull()
  })

  it("a seller reads the invoice and is offered nothing the server would refuse", async () => {
    session.data.user.role = "sales"
    await show(InvoicePage)
    for (const text of [ru.common.edit, ru.common.delete, words.duplicate, words.send, words.cancelInvoice]) expect(button(text), text).toBeUndefined()
    expect(button(words.downloadPdf)).toBeTruthy()
  })
})

describe("correcting an invoice", () => {
  it("keeps its own VAT rate and columns, and an emptied field is emptied", async () => {
    await show(EditInvoicePage)
    const notes = [...container.querySelectorAll("textarea")].find((one) => one.value === "Köhnə qeyd")
    if (notes) await type(notes, "")
    else {
      await press(all().find((one) => one.textContent?.includes(words.notes)))
      await type([...container.querySelectorAll("textarea")].find((one) => one.value === "Köhnə qeyd")!, "")
    }
    await press(all().find((one) => one.textContent?.trim() === ru.common.save || one.textContent?.trim() === words.saveChanges))
    expect(sent[0]).toMatchObject({ method: "PUT", path: "/api/v1/invoices/inv-1" })
    expect(sent[0].body).toMatchObject({ taxRate: 0.08, notes: null, items: [expect.objectContaining({ customFields: { unit: "ədəd" } })] })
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
