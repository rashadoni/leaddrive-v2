/**
 * The server of the customer's page of an invoice, for the screen's own tests and for looking at it in a browser: one
 * invoice of an invented «Nümunə Servis» MMC, and what is said on it kept by the page's own rules (src/lib/invoices/answers.ts).
 */
import { dayAfter, readAnswerInput, type InvoiceAnswer } from "@/lib/invoices/answers"

export type PageCase = "wait" | "late" | "part" | "paid" | "cancelled" | "bare"

export function customerInvoicePage(kind: PageCase = "wait", over: { card?: boolean; logo?: string; color?: string; today?: string } = {}) {
  const today = over.today ?? "2026-12-28"
  const at = (day: string) => `${day}T00:00:00.000Z`
  const paidAmount = kind === "part" ? 1000 : kind === "paid" ? 2360 : 0
  const seller = {
    name: "«Nümunə Servis» MMC", voen: "1701234561", address: "Bakı şəhəri, Nümunə küçəsi 14", phone: "+994 12 555 01 10", email: "hesab@numune.az",
    bank: kind === "bare" ? "" : "Nümunə Bank ASC", account: kind === "bare" ? "" : "AZ00NMBK00000000001944000123", bankCode: kind === "bare" ? "" : "505999", bankSwift: "", bankVoen: "", bankCorr: "",
    signer: "Aytən Quliyeva", signerTitle: "Direktor", logo: over.logo ?? "", color: over.color ?? "#0e6a40", terms: "", footer: "",
  }
  const invoice = {
    seller, invoiceNumber: "INV-2026-00141", title: "Avadanlığa texniki xidmət",
    status: kind === "paid" ? "paid" : kind === "cancelled" ? "cancelled" : kind === "part" ? "partially_paid" : kind === "late" ? "overdue" : "sent",
    issueDate: at(dayAfter(today, kind === "late" ? -21 : 0)), dueDate: kind === "bare" ? null : at(dayAfter(today, kind === "late" ? -6 : 15)), paidAt: kind === "paid" ? at(today) : null, today,
    customer: "«Sahil Kafe» MMC", customerVoen: "1402558811", currency: "AZN", documentLanguage: "az",
    subtotal: 2000, discountAmount: 0, vat: 18, taxAmount: 360, totalAmount: 2360, paidAmount, balanceDue: 2360 - paidAmount, notes: null, terms: null, footer: null,
    items: [
      { name: "Avadanlığa texniki xidmət", description: null, quantity: 2, unitPrice: 400, discount: 0, total: 800 },
      { name: "Proqramın quraşdırılması", description: null, quantity: 1, unitPrice: 1200, discount: 0, total: 1200 },
    ],
    onlinePayment: over.card ? { available: true, amount: 2360 - paidAmount, currency: "AZN" } : { available: false, reason: "not_configured" },
    word: null as InvoiceAnswer | null, questions: [] as InvoiceAnswer[],
  }
  const sent: { method: string; path: string; body: Record<string, unknown> | null }[] = []
  let count = 0
  const world = {
    invoice, sent,
    /** The next answers are refused with this code. */
    refuse: null as { status: number; code: string } | null,
    /** The company writes back. */
    reply(text: string) {
      const open = invoice.questions.find((one) => one.state === "open") ?? invoice.word
      if (open) Object.assign(open, { state: "answered", reply: text, repliedAt: at(today) })
    },
    answer(method: string, path: string, form?: FormData | null): { status: number; body: unknown } {
      if (method === "GET") return { status: 200, body: { success: true, data: structuredClone(invoice) } }
      const file = form?.get("file")
      const body = form ? Object.fromEntries([...form.entries()].map(([key, value]) => [key, typeof value === "string" ? value : value.name])) : null
      sent.push({ method, path, body })
      if (world.refuse) return { status: world.refuse.status, body: { success: false, code: world.refuse.code } }
      if (path.endsWith("/checkout")) return { status: 502, body: { error: "bank" } }
      if (method === "DELETE") { invoice.word = null; return { status: 200, body: { success: true } } }
      const read = readAnswerInput({ kind: form?.get("kind"), day: form?.get("day"), text: form?.get("text") }, today)
      if (typeof read === "string") return { status: 400, body: { success: false, code: read } }
      const kept: InvoiceAnswer = {
        id: `a-${++count}`, kind: read.kind, state: "open", day: read.kind === "question" ? null : read.day, text: read.kind === "question" ? read.text : null,
        file: file instanceof File ? file.name : null, reply: null, repliedAt: null, at: `${today}T10:4${count}:00.000Z`,
      }
      if (read.kind === "question") invoice.questions.unshift(kept)
      else invoice.word = kept
      return { status: 200, body: { success: true } }
    },
  }
  return world
}
