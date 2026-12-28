/**
 * A CRM invoice that the books know of (ERP card 036; rules CH-04, CH-04a, CH-05, CH-07a, CH-08): its money comes by a payment of the accounting
 * made from it, and the CRM's own record of that payment — with the state of the invoice, the registry, the reminders and the
 * points — is written and taken back together with the document. A payment recorded in the CRM before the first sale is taken into
 * the books by a document that names it: until then the sale is not posted.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { openInvoicesWhere } from "@/lib/finance/open-items"
import { afterInvoicePaymentRecorded, afterInvoicePaymentRemoved, recordInvoicePaymentInTx, removeInvoicePaymentInTx, type RecordInvoicePaymentOutcome } from "@/lib/invoices/record-invoice-payment"
import { organizationHasModule } from "@/lib/org-module-check"
import { decimalToFixed, decimalToNumber } from "@/lib/prisma-decimal"
import { fromUnits, SCALE, toUnits, type VatRate } from "@/lib/erp/document-math"
import { wallClock } from "@/lib/erp/document-writes"
import type { DocumentState } from "@/lib/erp/documents"
import type { InvoiceBeside } from "@/lib/erp/express-check"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { MONEY_KINDS, type MoneyKind } from "@/lib/erp/money-documents"
import { vatInside } from "@/lib/erp/payments"
import { BOOK_CURRENCY, type InvoiceGlance } from "@/lib/erp/sale-invoice"
import { fillFromInvoice, salesOfInvoice, type SaleOfInvoice } from "@/lib/erp/sale-invoice-store"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)
const money = (value: unknown) => text(units(decimalToFixed(value, 4)))

/** «Счет на оплату» of money that came (rule CH-04): an invoice of this buyer, in manats; a payment of the CRM it takes is of the same invoice and sum. */
export async function checkInvoiceOfPayment(orgId: string, asked: { invoiceId: string; takesPaymentId: string | null; counterpartyId: string | null; amount: string }, id?: string): Promise<void> {
  const invoice: { companyId: string | null; currency: string } | null = await prisma.invoice.findFirst({ where: { organizationId: orgId, id: asked.invoiceId }, select: { companyId: true, currency: true } })
  if (!invoice) throw new ErpRefusal("INVOICE_NOT_FOUND", 404, { field: "invoiceId" })
  if (invoice.currency !== BOOK_CURRENCY) throw new ErpRefusal("INVOICE_CURRENCY", 409, { currency: invoice.currency })
  if (invoice.companyId !== asked.counterpartyId) throw new ErpRefusal("INVOICE_OTHER_PARTY", 409, { field: "counterpartyId" })
  if (!asked.takesPaymentId) return
  const payment: { amount: unknown } | null = await prisma.invoicePayment.findFirst({ where: { organizationId: orgId, id: asked.takesPaymentId, invoiceId: asked.invoiceId }, select: { amount: true } })
  if (!payment) throw new ErpRefusal("CRM_PAYMENT_NOT_FOUND", 404)
  const taken: { id: string } | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, takesPaymentId: asked.takesPaymentId, state: { not: "marked" }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } })
  if (taken) throw new ErpRefusal("CRM_PAYMENT_TAKEN", 409, { document: taken.id })
  if (money(payment.amount) !== money(asked.amount)) throw new ErpRefusal("CRM_PAYMENT_DIFFERS", 409, { field: "amount", amount: money(payment.amount) })
}

/** The posted sale an invoice of the CRM is kept in the books by; null — the CRM pays it as before. An organization without «Бухгалтерия» has nowhere else to pay it. */
export async function invoiceInBooks(orgId: string, invoiceId: string, db: Tx = prisma): Promise<{ saleId: string } | null> {
  const sale: { id: string } | null = await db.erpDocument.findFirst({ where: { organizationId: orgId, kind: "sale", state: "posted", invoiceId }, select: { id: true }, orderBy: { date: "asc" } })
  return sale && (await organizationHasModule(orgId, "accounting")) ? { saleId: sale.id } : null
}

/** Why the CRM does not take a payment off by itself: a document of the books stands behind it, or a sale names its invoice; null — it does. */
export async function heldByBooks(orgId: string, invoiceId: string, paymentId: string): Promise<{ code: "PAYMENT_IN_BOOKS"; document: { id: string; kind: string; number: string } | null } | { code: "INVOICE_IN_BOOKS"; saleId: string } | null> {
  const payment: { erpDocumentId: string | null } | null = await prisma.invoicePayment.findFirst({ where: { organizationId: orgId, id: paymentId, invoiceId }, select: { erpDocumentId: true } })
  if (payment?.erpDocumentId) return { code: "PAYMENT_IN_BOOKS", document: await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id: payment.erpDocumentId }, select: { id: true, kind: true, number: true } }) }
  const books = await invoiceInBooks(orgId, invoiceId)
  return books && { code: "INVOICE_IN_BOOKS", saleId: books.saleId }
}

export interface CrmPayment { id: string; amount: string; date: string; method: string; /** The document of the books behind it; null — it waits to be taken into them. */ document: { id: string; kind: MoneyKind; number: string; date: string; state: DocumentState } | null }
interface PaymentRow { id: string; amount: unknown; paymentDate: Date; paymentMethod: string; erpDocumentId: string | null }
export async function crmPayments(orgId: string, invoiceId: string): Promise<CrmPayment[]> {
  const rows: PaymentRow[] = await prisma.invoicePayment.findMany({ where: { organizationId: orgId, invoiceId }, select: { id: true, amount: true, paymentDate: true, paymentMethod: true, erpDocumentId: true }, orderBy: [{ paymentDate: "asc" }, { id: "asc" }] })
  const documents: { id: string; kind: string; number: string; date: Date; state: string }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, id: { in: rows.flatMap((row) => row.erpDocumentId ?? []) } }, select: { id: true, kind: true, number: true, date: true, state: true },
  })
  const of = new Map(documents.map((one) => [one.id, { id: one.id, kind: one.kind as MoneyKind, number: one.number, date: wallClock(one.date), state: one.state as DocumentState }]))
  return rows.map((row) => ({ id: row.id, amount: money(row.amount), date: row.paymentDate.toISOString().slice(0, 10), method: row.paymentMethod, document: of.get(row.erpDocumentId ?? "") ?? null }))
}
/** Before the first sale of an invoice its money stands in the books as an advance (rule CH-08): a payment of the CRM no document has taken keeps the sale from being posted. */
export async function refuseUntakenPayments(tx: Tx, orgId: string, invoiceId: string): Promise<void> {
  if (await tx.erpDocument.findFirst({ where: { organizationId: orgId, kind: "sale", state: "posted", invoiceId }, select: { id: true } })) return
  const waiting: { id: string } | null = await tx.invoicePayment.findFirst({ where: { organizationId: orgId, invoiceId, erpDocumentId: null, amount: { gt: 0 } }, select: { id: true }, orderBy: { paymentDate: "asc" } })
  if (!waiting || !(await organizationHasModule(orgId, "accounting"))) return
  throw new ErpRefusal("INVOICE_PAYMENTS_WAIT", 409, { invoiceId, paymentId: waiting.id })
}

/** What a payment made from the invoice starts with (rules CH-04, CH-04a): what is left to pay of it, and the VAT that is left. */
export interface InvoiceBasis {
  invoice: InvoiceGlance; paid: string; left: string; legalEntityId: string | null
  line: { amount: string; vatRate: VatRate; vatAmount: string }
  /** The payment of the CRM that is taken into the books: its sum and its day stand. */
  takes: { id: string; amount: string; date: string; cash: boolean } | null
}
interface InvoiceRow { id: string; invoiceNumber: string; issueDate: Date; totalAmount: unknown; taxAmount: unknown; includeVat: boolean; currency: string; companyId: string | null; company: { name: string } | null; status: string }
export async function readInvoiceBasis(orgId: string, invoiceId: string, paymentId?: string): Promise<InvoiceBasis> {
  const row: InvoiceRow | null = await prisma.invoice.findFirst({
    where: { organizationId: orgId, id: invoiceId }, select: { id: true, invoiceNumber: true, issueDate: true, totalAmount: true, taxAmount: true, includeVat: true, currency: true, companyId: true, company: { select: { name: true } }, status: true },
  })
  if (!row) throw new ErpRefusal("INVOICE_NOT_FOUND", 404, { field: "invoiceId" })
  if (row.currency !== BOOK_CURRENCY) throw new ErpRefusal("INVOICE_CURRENCY", 409, { currency: row.currency })
  // The debt stands on a counterparty of the books: an invoice to a person without a company has none.
  if (!row.companyId) throw new ErpRefusal("INVOICE_WITHOUT_COMPANY", 409)
  const [payments, sale] = await Promise.all([
    crmPayments(orgId, invoiceId),
    prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: "sale", invoiceId, state: { not: "marked" } }, select: { legalEntityId: true }, orderBy: { date: "asc" } }) as Promise<{ legalEntityId: string } | null>,
  ])
  const vatRate: VatRate = !row.includeVat ? "none" : units(money(row.taxAmount)) > 0n ? "18" : "0"
  const total = money(row.totalAmount), paid = text(payments.reduce((sum, one) => sum + units(one.amount), 0n))
  const above = (sum: bigint) => (sum > 0n ? sum : 0n)
  const taken = paymentId ? payments.find((one) => one.id === paymentId) : null
  if (paymentId && !taken) throw new ErpRefusal("CRM_PAYMENT_NOT_FOUND", 404)
  if (taken?.document) throw new ErpRefusal("CRM_PAYMENT_TAKEN", 409, { document: taken.document.id })
  const left = text(above(units(total) - units(paid)))
  // 30,50 of the invoice less 12,20 of what was paid: 18,30 — the last payment takes the rest of the VAT, to the kopeck.
  const paidVat = payments.reduce((sum, one) => sum + units(vatInside(one.amount, vatRate)), 0n)
  const amount = taken ? taken.amount : left
  return {
    invoice: { id: row.id, number: row.invoiceNumber, date: row.issueDate.toISOString().slice(0, 10), total, currency: row.currency, counterpartyId: row.companyId, counterpartyName: row.company?.name ?? "" }, paid, left, legalEntityId: sale?.legalEntityId ?? null,
    line: { amount, vatRate, vatAmount: taken ? vatInside(amount, vatRate) : text(above(units(money(row.taxAmount)) - paidVat)) },
    takes: taken ? { id: taken.id, amount: taken.amount, date: taken.date, cash: taken.method === "cash" } : null,
  }
}

/** What the page of the invoice shows of the books: two bars, what is left of each, and the documents. */
export interface InvoiceWork {
  total: string; paid: string; left: string; /** The VAT that comes with the rest. */ leftVat: string; shipped: string; /** Lines and pieces that did not leave yet. */ waits: { lines: number; quantity: string; unit: string }
  sales: SaleOfInvoice[]; payments: CrmPayment[]
  /** A posted sale names it: the CRM neither pays it nor changes its state by hand (rules CH-04, CH-05). */ inBooks: boolean
  /** Why no payment can be made from it: another currency, or a buyer who is not a company. */ closed: "currency" | "company" | null
}
export async function readInvoiceWork(orgId: string, invoiceId: string): Promise<InvoiceWork> {
  const row: { totalAmount: unknown; currency: string; companyId: string | null } | null = await prisma.invoice.findFirst({ where: { organizationId: orgId, id: invoiceId }, select: { totalAmount: true, currency: true, companyId: true } })
  if (!row) throw new ErpRefusal("INVOICE_NOT_FOUND", 404)
  const closed = row.currency !== BOOK_CURRENCY ? "currency" : !row.companyId ? "company" : null
  const [sales, payments, fill, basis] = await Promise.all([salesOfInvoice(orgId, invoiceId), crmPayments(orgId, invoiceId), fillFromInvoice(orgId, invoiceId), closed ? null : readInvoiceBasis(orgId, invoiceId)])
  const total = money(row.totalAmount), paid = text(payments.reduce((sum, one) => sum + units(one.amount), 0n)), left = units(total) - units(paid)
  const pieces = fill.lines.reduce((sum, line) => sum + toUnits(line.quantity, SCALE.quantity), 0n)
  const posted = sales.filter((sale) => sale.state === "posted")
  return {
    total, paid, left: text(left > 0n ? left : 0n), leftVat: basis?.line.vatAmount ?? "0.00", shipped: text(posted.reduce((sum, sale) => sum + units(sale.total), 0n)), waits: { lines: fill.lines.length, quantity: fromUnits(pieces, SCALE.quantity), unit: new Set(fill.lines.map((line) => line.unit)).size === 1 ? fill.lines[0].unit : "" },
    sales, payments, inBooks: posted.length > 0, closed,
  }
}

// Payments taken before the books begin (card 042, rule CH-08)

/** By the evening of a day, in manats, from a company, and in no document of the books. */
const beforeBooks = (orgId: string, on: string) => ({
  organizationId: orgId, erpDocumentId: null, amount: { gt: 0 }, paymentDate: { lt: new Date(Date.parse(`${on}T00:00:00Z`) + 86_400_000) }, invoice: { currency: BOOK_CURRENCY, companyId: { not: null } },
})
export const countWaitingPayments = (orgId: string, on: string): Promise<number> => prisma.invoicePayment.count({ where: beforeBooks(orgId, on) })
export interface WaitingPayment { id: string; invoiceNumber: string; counterpartyId: string; counterpartyName: string; date: string; amount: string; includesVat: boolean }
const PAYMENTS_SHOWN = 200
/** Each may be an advance of the buyer among the opening balances, if the goods were not given yet: a person says which. */
export async function waitingPayments(orgId: string, on: string): Promise<WaitingPayment[]> {
  const rows: { id: string; amount: unknown; paymentDate: Date; invoice: { invoiceNumber: string; companyId: string; includeVat: boolean; taxAmount: unknown; company: { name: string } | null } }[] = await prisma.invoicePayment.findMany({
    where: beforeBooks(orgId, on), select: { id: true, amount: true, paymentDate: true, invoice: { select: { invoiceNumber: true, companyId: true, includeVat: true, taxAmount: true, company: { select: { name: true } } } } }, orderBy: { paymentDate: "desc" }, take: PAYMENTS_SHOWN,
  })
  return rows.map((row) => ({
    id: row.id, invoiceNumber: row.invoice.invoiceNumber, counterpartyId: row.invoice.companyId, counterpartyName: row.invoice.company?.name ?? "", date: row.paymentDate.toISOString().slice(0, 10), amount: money(row.amount),
    includesVat: row.invoice.includeVat && units(money(row.invoice.taxAmount)) > 0n,
  }))
}
/** The payments the rows of the balances name: whose they are, how much, and which document has them already. */
export async function namedPayments(orgId: string, ids: readonly string[]): Promise<{ id: string; invoiceId: string; counterpartyId: string | null; date: string; amount: string; documentId: string | null }[]> {
  if (!ids.length) return []
  const rows: { id: string; amount: unknown; paymentDate: Date; invoiceId: string; erpDocumentId: string | null; invoice: { companyId: string | null } }[] = await prisma.invoicePayment.findMany({
    where: { organizationId: orgId, id: { in: [...ids] } }, select: { id: true, amount: true, paymentDate: true, invoiceId: true, erpDocumentId: true, invoice: { select: { companyId: true } } },
  })
  return rows.map((row) => ({ id: row.id, invoiceId: row.invoiceId, counterpartyId: row.invoice.companyId, date: row.paymentDate.toISOString().slice(0, 10), amount: money(row.amount), documentId: row.erpDocumentId }))
}
/** Ties each payment to the card of its row, and lets go the ones the cards had before. */
export async function tiePayments(tx: Tx, orgId: string, cards: readonly string[], pairs: readonly { paymentId: string; documentId: string }[]): Promise<void> {
  if (cards.length) await tx.invoicePayment.updateMany({ where: { organizationId: orgId, erpDocumentId: { in: [...cards] } }, data: { erpDocumentId: null } })
  for (const { paymentId, documentId } of pairs) await tx.invoicePayment.updateMany({ where: { organizationId: orgId, id: paymentId }, data: { erpDocumentId: documentId } })
}

/** What follows once the books and the CRM are committed together. */
export type InvoiceEffect = { removed: NonNullable<Awaited<ReturnType<typeof removeInvoicePaymentInTx>>> } | { recorded: Extract<RecordInvoicePaymentOutcome, { kind: "created" }> }
/**
 * Brings the CRM's payment of an invoice to what its document says now: posted and not taken back by a storno, the invoice has it, with the
 * sum and the day of the document; otherwise it has not. Runs in the transaction that posts the document. A payment the document
 * took from the CRM is the CRM's own: it is only tied to the document and let go again.
 */
export async function syncInvoicePayment(tx: Tx, orgId: string, userId: string, documentId: string): Promise<InvoiceEffect[]> {
  const document: { kind: string; number: string; state: string; date: Date; amount: unknown; invoiceId: string | null; takesPaymentId: string | null } | null = await tx.erpDocument.findFirst({
    where: { organizationId: orgId, id: documentId }, select: { kind: true, number: true, state: true, date: true, amount: true, invoiceId: true, takesPaymentId: true },
  })
  if (!document || (document.kind !== "bank_in" && document.kind !== "cash_in")) return []
  const reversed = document.state === "posted" && document.invoiceId !== null && (await tx.erpDocument.count({ where: { organizationId: orgId, kind: "operation", operation: "reversal", basedOnId: documentId, state: "posted" } })) > 0
  const stands = document.state === "posted" && document.invoiceId !== null && !reversed
  if (document.takesPaymentId) {
    await tx.invoicePayment.updateMany({ where: { organizationId: orgId, id: document.takesPaymentId }, data: { erpDocumentId: stands ? documentId : null } })
    return []
  }
  const held: { id: string; invoiceId: string; amount: unknown; paymentDate: Date; paymentMethod: string } | null = await tx.invoicePayment.findFirst({ where: { organizationId: orgId, erpDocumentId: documentId } })
  const amount = money(document.amount), method = document.kind === "cash_in" ? "cash" : "bank_transfer"
  if (held && stands && held.invoiceId === document.invoiceId && money(held.amount) === amount && held.paymentDate.getTime() === document.date.getTime() && held.paymentMethod === method) return []
  const effects: InvoiceEffect[] = []
  if (held) {
    const removed = await removeInvoicePaymentInTx(tx as Prisma.TransactionClient, orgId, held.invoiceId, held.id)
    if (removed) effects.push({ removed })
  }
  if (stands) {
    const recorded = await recordInvoicePaymentInTx(tx as Prisma.TransactionClient, {
      orgId, invoiceId: document.invoiceId as string, amount: decimalToNumber(amount), paymentMethod: method, paymentDate: document.date, reference: document.number, createdBy: userId, erpDocumentId: documentId,
    })
    if (recorded.kind !== "created") throw new ErpRefusal(recorded.kind === "not_found" ? "INVOICE_NOT_FOUND" : "INVOICE_CURRENCY", 409)
    effects.push({ recorded })
  }
  return effects
}
/** The notices, the points and the shares of the funds: after the commit, and none of them fails the document. */
export function afterInvoiceEffects(orgId: string, userId: string, effects: readonly InvoiceEffect[]): void {
  for (const effect of effects) {
    if ("removed" in effect) afterInvoicePaymentRemoved(orgId, effect.removed, { actorUserId: userId, because: "payment taken back in the accounting" })
    else afterInvoicePaymentRecorded(orgId, effect.recorded.invoice, effect.recorded.newBalanceDue)
  }
}

/** An invoice of the CRM that waits to be paid, with who to call about it (ERP card 037, rule T-04). */
export interface WaitingInvoice {
  id: string; invoiceNumber: string; issueDate: Date; dueDate: Date | null; total: string; paid: string; currency: string; companyId: string | null; recipientName: string | null; recipientEmail: string | null
  company: { name: string; phone: string | null; email: string | null } | null; contact: { fullName: string; phone: string | null; email: string | null } | null
}
export async function waitingInvoices(orgId: string, companyId = ""): Promise<WaitingInvoice[]> {
  const rows: (Omit<WaitingInvoice, "total" | "paid"> & { totalAmount: unknown; paidAmount: unknown })[] = await prisma.invoice.findMany({
    where: { ...openInvoicesWhere(orgId), ...(companyId ? { companyId } : {}) },
    select: {
      id: true, invoiceNumber: true, issueDate: true, dueDate: true, totalAmount: true, paidAmount: true, currency: true, companyId: true, recipientName: true, recipientEmail: true,
      company: { select: { name: true, phone: true, email: true } }, contact: { select: { fullName: true, phone: true, email: true } },
    },
  })
  return rows.map(({ totalAmount, paidAmount, ...row }) => ({ ...row, total: money(totalAmount), paid: money(paidAmount) }))
}

/**
 * Every invoice of the CRM a posted sale of the organization names, by the end of a day (card 048, rule D-7.15): what the CRM has for paid beside what the books
 * have. Paid here is what money closed of the debts of its sales, the advances those sales took, and what is left of an advance that came for this very invoice.
 */
export async function invoicesBesideBooks(orgId: string, legalEntityId: string, lastDay: string): Promise<InvoiceBeside[]> {
  const end = Prisma.sql`${lastDay}::date + 1`, moneyKinds = Prisma.join([...MONEY_KINDS])
  const rows = (await prisma.$queryRaw`
    WITH sales AS (
      SELECT d."id", d."invoiceId" FROM "erp_documents" d
       WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."kind" = 'sale' AND d."state" = 'posted' AND d."invoiceId" IS NOT NULL AND d."date" < ${end}
    ), sources AS (
      SELECT d."id", d."invoiceId" FROM "erp_documents" d WHERE d."organizationId" = ${orgId} AND d."kind" IN (${moneyKinds}) AND d."state" = 'posted' AND d."invoiceId" IN (SELECT "invoiceId" FROM sales)
      UNION SELECT p."erpDocumentId", p."invoiceId" FROM "invoice_payments" p WHERE p."organizationId" = ${orgId} AND p."erpDocumentId" IS NOT NULL AND p."invoiceId" IN (SELECT "invoiceId" FROM sales)
    ), paid AS (
      SELECT s."invoiceId", -l."amount" AS "amount" FROM "erp_settlements" l JOIN sales s ON s."id" = l."settlementDocumentId"
        JOIN "erp_documents" w ON w."organizationId" = ${orgId} AND w."id" = l."documentId" LEFT JOIN "erp_documents" o ON w."kind" = 'operation' AND o."organizationId" = w."organizationId" AND o."id" = w."basedOnId"
       WHERE l."organizationId" = ${orgId} AND l."side" = 'customer' AND l."debtKind" = 'debt' AND l."date" < ${end} AND COALESCE(o."kind", w."kind") IN (${moneyKinds})
      UNION ALL SELECT s."invoiceId", -l."amount" FROM "erp_settlements" l JOIN sales s ON s."id" = l."documentId" WHERE l."organizationId" = ${orgId} AND l."side" = 'customer' AND l."debtKind" = 'advance' AND l."date" < ${end}
      UNION ALL SELECT c."invoiceId", l."amount" FROM "erp_settlements" l JOIN sources c ON c."id" = l."settlementDocumentId" WHERE l."organizationId" = ${orgId} AND l."side" = 'customer' AND l."debtKind" = 'advance' AND l."date" < ${end}
    )
    SELECT i."id", i."invoiceNumber" AS "number", to_char(i."issueDate", 'YYYY-MM-DD') AS "date", COALESCE(c."name", '') AS "name",
           (i."paidAmount" - COALESCE((SELECT SUM(p."amount") FROM "invoice_payments" p WHERE p."organizationId" = ${orgId} AND p."invoiceId" = i."id" AND p."paymentDate" >= ${end}), 0))::text AS "crm",
           COALESCE((SELECT SUM(x."amount") FROM paid x WHERE x."invoiceId" = i."id"), 0)::text AS "books"
      FROM "invoices" i LEFT JOIN "companies" c ON c."organizationId" = i."organizationId" AND c."id" = i."companyId"
     WHERE i."organizationId" = ${orgId} AND i."currency" = ${BOOK_CURRENCY} AND i."id" IN (SELECT "invoiceId" FROM sales) ORDER BY i."issueDate", i."invoiceNumber"`) as InvoiceBeside[]
  return rows.map((row) => ({ ...row, crm: money(row.crm), books: money(row.books) }))
}
