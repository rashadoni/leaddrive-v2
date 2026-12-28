/**
 * The rules of «Счета» (owner 2026-12-27, docs/mockups/invoices): which group an invoice stands in, what the customers owe,
 * when the CRM reminds by itself, and what the form of an invoice sends. Pure functions; the routes and the job over a real
 * database are in invoice-board-postgres.test.ts.
 */
import { describe, expect, it } from "vitest"
import { ageOf, debtByCurrency, groupOf, groupSums, lateBy } from "@/lib/invoices/board"
import { acceptReminderPlan, duePlanDay, PLAN_DAYS, readReminderPlan } from "@/lib/invoices/reminder-plan"
import { reminderText, withLink } from "@/lib/invoices/reminder-words"
import { emptyForm, emptyLine, formOf, formProblems, invoiceBody, monthlyBody, totalsOf, type FormState } from "@/components/invoices/form/model"
import { cardStage, cardState, type CardInvoice } from "@/components/invoices/card/model"
import { sumText } from "@/components/invoices/board/kit"

const at = (day: string) => new Date(`${day}T00:00:00.000Z`)

describe("the groups of the list", () => {
  it.each([
    ["draft", 100, 40, "draft"], ["paid", 100, 40, "paid"], ["cancelled", 100, 40, "off"], ["refunded", 0, 0, "off"],
    ["sent", 100, 0, "wait"], ["sent", 100, 1, "late"], ["overdue", 100, 0, "wait"], ["partially_paid", 10, 5, "late"], ["viewed", 0, 5, "wait"],
  ])("%s, %d left, %d days past → %s", (status, balance, late, group) => expect(groupOf(status, balance, late)).toBe(group))

  it("the due day itself is in time, whatever the hour", () => {
    expect(lateBy(at("2026-12-27"), at("2026-12-27"))).toBe(0)
    expect(lateBy(at("2026-12-26"), at("2026-12-27"))).toBe(1)
    expect(lateBy(at("2027-01-05"), at("2026-12-27"))).toBe(-9)
    expect(lateBy(null, at("2026-12-27"))).toBeNull()
  })

  it("0 · 1–30 · 31–60 · more", () => expect([0, 1, 30, 31, 60, 61].map(ageOf)).toEqual([0, 1, 1, 2, 2, 3]))

  it("currencies are never added, the company's own comes first", () => {
    const row = (group: "late" | "wait", balance: number, currency: string, age: 0 | 1 | 2 | 3) => ({ group, balance, currency, age })
    const rows = [row("wait", 9000, "USD", 0), row("late", 0.1, "AZN", 1), row("late", 0.2, "AZN", 3), row("wait", 5, "AZN", 0)]
    expect(debtByCurrency(rows, "AZN")).toEqual([
      { currency: "AZN", total: 5.3, count: 3, late: 0.3, lateCount: 2, ages: [5, 0.1, 0, 0.2] },
      { currency: "USD", total: 9000, count: 1, late: 0, lateCount: 0, ages: [9000, 0, 0, 0] },
    ])
    expect(groupSums(rows as never)).toEqual([{ currency: "USD", amount: 9000 }, { currency: "AZN", amount: 5.3 }])
  })
})

describe("«the CRM reminds by itself»", () => {
  const plan = { on: true, days: [-3, 3, 14] }
  it("is off until somebody switched it on, whatever is stored", () => {
    for (const stored of [null, undefined, {}, { on: "true", days: [3] }, { on: true, days: [] }, { days: [3] }]) expect(readReminderPlan(stored).on).toBe(false)
    expect(readReminderPlan(null).days).toEqual([...PLAN_DAYS])
  })
  it("takes one to five different days within sixty of the due date", () => {
    expect(acceptReminderPlan({ on: true, days: [14, -3, 3] })).toEqual(plan)
    for (const bad of [null, { on: true }, { on: true, days: [] }, { on: true, days: [3, 3] }, { on: true, days: [61] }, { on: true, days: [1.5] }, { on: 1, days: [3] }, { on: true, days: [1, 2, 3, 4, 5, 6] }]) expect(acceptReminderPlan(bad)).toBeNull()
  })
  it("writes on its days, and on a day it came late for — but not after two", () => {
    const on = (today: string, claimed: number[] = []) => duePlanDay(plan, "2026-12-15", today, claimed)
    expect([on("2026-12-11"), on("2026-12-12"), on("2026-12-14"), on("2026-12-15")]).toEqual([null, -3, -3, null])
    expect([on("2026-12-18"), on("2026-12-18", [3]), on("2026-12-29", [3]), on("2027-01-01")]).toEqual([3, null, 14, null])
    expect(duePlanDay({ ...plan, on: false }, "2026-12-15", "2026-12-18", [])).toBeNull()
  })
  it("two days that came together are one letter", () => expect(duePlanDay({ on: true, days: [1, 2] }, "2026-12-15", "2026-12-17", [])).toBe(2))
  it("the words are the document's, with what is left and not the whole sum", () => {
    const facts = { number: "INV-7", balance: 1360, currency: "AZN", dueDate: "2026-12-15", late: true }
    expect(reminderText(facts, "az")).toBe("Salam! INV-7 nömrəli hesab üzrə 1 360,00 AZN ödəniş qalıb. Son ödəniş günü 15 dekabr idi. Artıq ödəmisinizsə, bu mesajı nəzərə almayın.")
    expect(reminderText({ ...facts, late: false }, "ru")).toContain("Срок оплаты: 15 декабря.")
    expect(withLink(" Salam ", "https://x/i/1")).toBe("Salam\n\nhttps://x/i/1")
  })
})

describe("the form of an invoice", () => {
  const filled = (over: Partial<FormState> = {}): FormState => ({
    ...emptyForm("2026-12-27", "AZN"), company: { id: "c-1", name: "Nümunə" }, lines: [{ ...emptyLine(), name: "Xidmət", quantity: "2", price: "1 200,50" }], ...over,
  })
  it("counts as the server does, from figures as they are typed", () => {
    expect(totalsOf(filled({ includeVat: true }))).toMatchObject({ subtotal: 2401, taxAmount: 432.18, totalAmount: 2833.18, lines: [2401] })
    expect(totalsOf(filled({ discountType: "fixed", discountValue: "401" })).totalAmount).toBe(2000)
  })
  it("names what stands in the way, in the order of the page", () => {
    expect(formProblems(emptyForm("2026-12-27", "AZN")).map((one) => one.code)).toEqual(["company", "lines"])
    const line = filled().lines[0]
    expect(formProblems(filled({ lines: [{ ...line, price: "abc" }] }))[0]).toMatchObject({ field: "line", code: "price", line: line.key })
    expect(formProblems(filled({ lines: [{ ...line, quantity: "0" }] }))[0].code).toBe("quantity")
    expect(formProblems(filled({ lines: [{ ...line, discount: "120" }] }))[0].code).toBe("discount")
    expect(formProblems(filled({ discountType: "fixed", discountValue: "5000" }))[0].code).toBe("wholeDiscount")
    expect(formProblems(filled({ terms: "custom", dueDate: "2026-12-01" }))[0].code).toBe("due")
    expect(formProblems(filled({ lines: [line, emptyLine()] }))).toEqual([])
  })
  it("a new one is a draft; a correction empties what was emptied and never touches the status", () => {
    const made = invoiceBody(filled(), false)
    expect(made).toMatchObject({ status: "draft", companyId: "c-1", paymentTerms: "net30", dueDate: "2027-01-26", taxRate: 0, title: "Hesab-faktura 27.12.2026" })
    expect(made.notes).toBeUndefined()
    expect(made).not.toHaveProperty("customColumns")
    const corrected = invoiceBody(filled({ terms: "custom", dueDate: "2027-01-03" }), true)
    expect(corrected).toMatchObject({ notes: null, contactId: null, paymentTerms: "custom", paymentTermsDays: 7, customColumns: [] })
    expect(corrected).not.toHaveProperty("status")
  })
  it("a day of one's own stays, a term of the list stays a term", () => {
    const stored = { company: { id: "c-1", name: "N" }, items: [], issueDate: "2026-12-01T00:00:00.000Z", dueDate: "2026-12-16T00:00:00.000Z", paymentTerms: "net15", taxRate: 18, includeVat: true }
    expect(formOf(stored, "AZN")).toMatchObject({ terms: "net15", taxRate: 0.18 })
    expect(formOf({ ...stored, dueDate: "2026-12-20T00:00:00.000Z" }, "AZN").terms).toBe("custom")
  })
  it("«every month» begins on the same day of the next month, and on its last when there is no such day", () => {
    expect(monthlyBody(filled())).toMatchObject({ startDate: "2027-01-27", dayOfMonth: 27, frequency: "monthly", autoSend: false })
    expect(monthlyBody(filled({ issueDate: "2027-01-31" }))).toMatchObject({ startDate: "2027-02-28", dayOfMonth: 31 })
    expect(monthlyBody(filled({ title: "Abunə" })).titleTemplate).toBe("Abunə — {month} {year}")
    // Unnamed: by what it is for, never by the date of the first one.
    const unnamed = monthlyBody(filled())
    expect(unnamed.title).toBe((unnamed.items as { name: string }[])[0].name)
    expect(unnamed.titleTemplate).toBe(`${unnamed.title} — {month} {year}`)
  })
})

describe("the card", () => {
  const invoice = { status: "sent", dueDate: "2026-12-15T00:00:00.000Z", balanceDue: 10, today: "2026-12-27", company: null, contact: { id: "k", fullName: "Aynur", email: "a@example.az", phone: null }, recipientEmail: null, recipientName: null, viewedAt: null } as unknown as CardInvoice
  it("a person without a company is the customer, not somebody's contact", () => expect(cardState(invoice)).toMatchObject({ group: "late", late: 12, customer: "Aynur", person: null, email: "a@example.az" }))
  it("the way: sent, opened, paid", () => expect([cardStage(invoice, "late"), cardStage({ ...invoice, viewedAt: "2026-12-16T09:00:00.000Z" }, "late"), cardStage(invoice, "paid"), cardStage(invoice, "draft")]).toEqual([1, 2, 3, 0]))
  it("a sum keeps both digits and one line", () => expect([sumText(1234567.5, "AZN", "az"), sumText(-3, "USD", "en"), sumText(999, "AZN", "ru")]).toEqual(["1\u00a0234\u00a0567,50\u00a0₼", "−3.00\u00a0$", "999,00\u00a0₼"]))
})
