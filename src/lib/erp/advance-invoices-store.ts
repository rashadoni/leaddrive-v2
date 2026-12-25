/**
 * «Счета-фактуры на аванс» — «Avans üçün hesab-faktura» (ERP card 035, rule C-06b): every advance of the period, with the sum the payment had
 * when it became one — taken by an invoice since, or given back, it is offered all the same. «Выполнить» makes a document for each,
 * on the day the money came, at the last second of it; the document charges the VAT to the budget once more, by 18/136 of
 * the sum, as the program counts it, and says nothing where the payment has charged its own already.
 */
import { prisma } from "@/lib/prisma"
import { saleVatMode } from "@/lib/erp/accounting-settings-store"
import { advanceInvoiceVat } from "@/lib/erp/advance-offset"
import { SCALE, fromUnits, toUnits, type VatRate } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, nextNumber, wallClock } from "@/lib/erp/document-writes"
import { ADVANCE_INVOICE_KIND } from "@/lib/erp/documents"
import type { DocumentGlance } from "@/lib/erp/movements-store"
import { BUDGET_VAT, factOf, NO_MONEY, type MoneyLines } from "@/lib/erp/money-books"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { MoneyKind } from "@/lib/erp/money-documents"
import { organizationNow } from "@/lib/erp/organization-clock"
import { bringBookTo } from "@/lib/erp/posting-store"
import { logAudit } from "@/lib/audit"

const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)

export interface AdvanceInvoiceRow {
  payment: DocumentGlance & { kind: MoneyKind }
  counterpartyId: string; counterpartyName: string; contractId: string; contractName: string
  /** The sum the payment became an advance with, its rate and the VAT the document charges. */
  amount: string; vatRate: VatRate; vat: string
  /** The payment has charged its own VAT the day it came (rule C-06). */
  charged: boolean
  document: { id: string; number: string } | null
}
export interface AdvanceInvoices { rows: AdvanceInvoiceRow[]; total: string; vat: string }
interface Asked { legalEntityId: string; from: string; to: string }

interface Row { id: string; kind: MoneyKind; number: string; date: string; counterpartyId: string; counterpartyName: string; contractId: string; contractName: string; amount: string; vatRate: string | null; charged: boolean; documentId: string | null; documentNumber: string | null }
export async function readAdvanceInvoices(orgId: string, asked: Asked): Promise<AdvanceInvoices> {
  const found = (await prisma.$queryRaw`
    SELECT d."id", d."kind", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", s."counterpartyId", COALESCE(c."name", '') AS "counterpartyName", s."contractId", COALESCE(k."name", '') AS "contractName",
           s."amount"::text AS "amount", (SELECT l."vatRate" FROM "erp_payment_lines" l WHERE l."organizationId" = ${orgId} AND l."documentId" = d."id" AND l."contractId" = s."contractId" ORDER BY l."lineNo" LIMIT 1) AS "vatRate",
           EXISTS (SELECT 1 FROM "erp_facts" f WHERE f."organizationId" = ${orgId} AND f."documentId" = d."id" AND f."settlementDocumentId" = d."id" AND f."kind" = 'vat.due' GROUP BY f."documentId" HAVING SUM(f."amount") <> 0) AS "charged",
           a."id" AS "documentId", a."number" AS "documentNumber"
      FROM (SELECT "documentId", "counterpartyId", "contractId", SUM("amount") AS "amount" FROM "erp_settlements"
             WHERE "organizationId" = ${orgId} AND "side" = 'customer' AND "debtKind" = 'advance' AND "documentId" = "settlementDocumentId" AND "legalEntityId" = ${asked.legalEntityId}
             GROUP BY 1, 2, 3 HAVING SUM("amount") > 0) s
      JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = s."documentId" AND d."state" = 'posted' AND d."operation" = 'customer_payment'
      LEFT JOIN "companies" c ON c."organizationId" = ${orgId} AND c."id" = s."counterpartyId"
      LEFT JOIN "erp_contracts" k ON k."organizationId" = ${orgId} AND k."id" = s."contractId"
      LEFT JOIN "erp_documents" a ON a."organizationId" = ${orgId} AND a."kind" = ${ADVANCE_INVOICE_KIND} AND a."basedOnId" = d."id" AND a."state" <> 'marked'
     WHERE d."date" >= ${asked.from}::date AND d."date" < ${asked.to}::date + 1
     ORDER BY d."date", d."number"`) as Row[]
  const rows = found.map((row): AdvanceInvoiceRow => {
    const vatRate = (row.vatRate ?? "18") as VatRate
    return {
      payment: { id: row.id, kind: row.kind, number: row.number, date: row.date }, counterpartyId: row.counterpartyId, counterpartyName: row.counterpartyName, contractId: row.contractId, contractName: row.contractName,
      amount: money(row.amount), vatRate, vat: advanceInvoiceVat(money(row.amount), vatRate), charged: row.charged, document: row.documentId ? { id: row.documentId, number: row.documentNumber! } : null,
    }
  })
  const sum = (of: "amount" | "vat") => fromUnits(rows.reduce((all, row) => all + toUnits(row[of], SCALE.money), 0n), SCALE.money)
  return { rows, total: sum("amount"), vat: sum("vat") }
}

/** Where one of the documents stands: its organization and its month. */
export async function placeOfAdvanceInvoice(orgId: string, id: string): Promise<{ legalEntityId: string; month: string } | null> {
  const row: { legalEntityId: string; date: Date } | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: ADVANCE_INVOICE_KIND, id }, select: { legalEntityId: true, date: true } })
  return row && { legalEntityId: row.legalEntityId, month: wallClock(row.date).slice(0, 7) }
}

/** «Выполнить»: a document for each advance that has none yet, all of them or only the named ones. */
export async function makeAdvanceInvoices(orgId: string, userId: string, asked: Asked, payments: readonly string[] | null): Promise<AdvanceInvoices & { made: number }> {
  const { rows } = await readAdvanceInvoices(orgId, asked)
  const wanted = rows.filter((row) => !row.document && (!payments || payments.includes(row.payment.id)))
  let made = 0
  for (const row of wanted) made += (await makeOne(orgId, userId, asked.legalEntityId, row)) ? 1 : 0
  return { ...(await readAdvanceInvoices(orgId, asked)), made }
}

async function makeOne(orgId: string, userId: string, legalEntityId: string, row: AdvanceInvoiceRow): Promise<boolean> {
  const now = await organizationNow(orgId)
  const day = row.payment.date.slice(0, 10)
  const date = `${day}T23:59:59`
  const written = await inTransaction(async (tx) => {
    // The payment is held: of two presses at once the second finds the document of the first.
    await tx.$queryRaw`SELECT 1 AS "held" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "id" = ${row.payment.id} FOR UPDATE`
    if (await tx.erpDocument.findFirst({ where: { organizationId: orgId, kind: ADVANCE_INVOICE_KIND, basedOnId: row.payment.id, state: { not: "marked" } }, select: { id: true } })) return null
    const mode = await saleVatMode(tx, orgId, legalEntityId, day)
    const number = await nextNumber(tx, orgId, legalEntityId, ADVANCE_INVOICE_KIND, Number(day.slice(0, 4)))
    const head: { id: string } = await tx.erpDocument.create({
      data: {
        organizationId: orgId, kind: ADVANCE_INVOICE_KIND, legalEntityId, number, numberYear: Number(day.slice(0, 4)), date: asWallClock(date), priceMode: "in_sum", authorId: userId,
        counterpartyId: row.counterpartyId, contractId: row.contractId, basedOnId: row.payment.id, amount: row.amount, state: "posted",
      }, select: { id: true },
    })
    // With no VAT split off there is no account it waits on: the document stands without entries.
    const charges = mode.split && toUnits(row.vat, SCALE.money) > 0n
    const said: MoneyLines = charges ? {
      ...NO_MONEY,
      facts: [factOf({ legalEntityId, kind: "vat.due", date, itemId: "", amount: row.vat, account: BUDGET_VAT, vatRate: row.vatRate, contractId: row.contractId, settlementDocumentId: row.payment.id })],
      vat: [{ legalEntityId, side: "sale", counterpartyId: row.counterpartyId, settlementDocumentId: row.payment.id, event: "recognized", date, amount: fromUnits(toUnits(row.amount, SCALE.money) - toUnits(row.vat, SCALE.money), SCALE.money), vat: row.vat }],
    } : NO_MONEY
    const postingNo = await bringBookTo(tx, orgId, userId, { id: head.id, postingNo: 0, date }, [], now, said)
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: head.id }, data: { postingNo } })
    return { id: head.id, number }
  })
  if (written) await logAudit(orgId, "create", "erp_document_advance_invoice", written.id, written.number, { newValue: { amount: row.amount, vat: row.vat, date }, userId })
  return written !== null
}

/** Taken back: its entries go by a storno, the advance is offered again. */
export async function dropAdvanceInvoice(orgId: string, userId: string, id: string): Promise<void> {
  const now = await organizationNow(orgId)
  const gone = await inTransaction(async (tx) => {
    const [own] = (await tx.$queryRaw`SELECT "number", "postingNo", "state", "date" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "id" = ${id} AND "kind" = ${ADVANCE_INVOICE_KIND} FOR UPDATE`) as { number: string; postingNo: number; state: string; date: Date }[]
    if (!own) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
    if (own.state === "marked") return null
    const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: own.postingNo, date: wallClock(own.date) }, [], now)
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "marked", postingNo, updatedAt: new Date() } })
    return own.number
  })
  if (gone) await logAudit(orgId, "update", "erp_document_advance_invoice", id, gone, { oldValue: { state: "posted" }, newValue: { state: "marked" }, userId })
}
