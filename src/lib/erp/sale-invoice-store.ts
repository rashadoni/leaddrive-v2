/**
 * The CRM invoices as «Склад» reads them (ERP card 016): to choose one in «Счет на оплату», to fill a «Реализация» from
 * one, and to say of an invoice whether it is shipped — «Отгружен» is an invoice a posted sale names (rule CH-03).
 * Nothing here writes to an invoice.
 */
import { prisma } from "@/lib/prisma"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { decimalToFixed } from "@/lib/prisma-decimal"
import { checkPermission, type Role } from "@/lib/permissions"
import type { DocumentCard } from "@/lib/erp/documents-store"
import { accountsSeenBy, cardWithoutSums } from "@/lib/erp/hidden-sums"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"
import { orgRoleAccess } from "@/lib/role-access-server"
import { readerHasModule } from "@/lib/org-module-check"
import { fromUnits, SCALE, toUnits, type PriceMode } from "@/lib/erp/document-math"
import { BOOK_CURRENCY, notShipped, saleFromInvoice, type FilledLine, type InvoiceGlance, type LeftLine, type ShippedLine } from "@/lib/erp/sale-invoice"
import type { DocumentState } from "@/lib/erp/documents"

/** Whether this person may see the CRM's invoices: the «Финансы» module and the invoices' own right. */
export async function invoicesOpen(auth: { orgId: string; role: string; hiddenModules?: string[]; erpProfile?: string | null }): Promise<boolean> {
  // An invoice is money: a profile that sees no sums has none of it (ERP card 023).
  return rightsOf(auth).salePrices && checkPermission(auth.role as Role, "invoices", "read", orgRoleAccess(auth.orgId)) && (await readerHasModule(auth, "finance"))
}

/** A document as this person sees it: who does not see the CRM's invoices sees that a sale has one, not what it says. */
export async function seenBy(auth: { orgId: string; role: string; hiddenModules?: string[]; erpProfile?: string }, document: DocumentCard): Promise<DocumentCard> {
  const may = rightsOf(auth)
  // What the goods cost is for whoever sees what they were bought for: a seller sees the sale and not its cost.
  const seen = accountsSeenBy(may.reads.accounting, may.cost ? document : { ...document, cost: null })
  if (!seesSums(may, document.kind)) return cardWithoutSums(seen)
  return seen.invoice && !(await invoicesOpen(auth)) ? { ...seen, invoice: null } : seen
}

interface InvoiceRow {
  id: string; invoiceNumber: string; issueDate: Date; totalAmount: unknown; currency: string; companyId: string | null; recipientName: string | null
  company: { name: string } | null; contact: { fullName: string } | null
}
const GLANCE = {
  id: true, invoiceNumber: true, issueDate: true, totalAmount: true, currency: true, companyId: true, recipientName: true,
  company: { select: { name: true } }, contact: { select: { fullName: true } },
} as const
const money = (value: unknown) => fromUnits(toUnits(decimalToFixed(value, 4), SCALE.money), SCALE.money)
const glance = (row: InvoiceRow): InvoiceGlance => ({
  id: row.id, number: row.invoiceNumber, date: row.issueDate.toISOString().slice(0, 10), total: money(row.totalAmount), currency: row.currency,
  counterpartyId: row.companyId, counterpartyName: row.company?.name ?? row.contact?.fullName ?? row.recipientName ?? "",
})

/** `without` — the sale that asks: the rest of the invoice's sales are its `shipped`. */
export async function readInvoiceGlance(orgId: string, id: string, without = ""): Promise<InvoiceGlance | null> {
  const [row, shipped] = (await Promise.all([prisma.invoice.findFirst({ where: { organizationId: orgId, id }, select: GLANCE }), shippedOf(orgId, id, without)])) as [InvoiceRow | null, ShippedLine[]]
  return row ? withShipped(glance(row), shipped) : null
}
const withShipped = (invoice: InvoiceGlance, shipped: readonly ShippedLine[]): InvoiceGlance => ({ ...invoice, shipped: fromUnits(shipped.reduce((sum, one) => sum + toUnits(one.total, SCALE.money), 0n), SCALE.money) })

/** «Счет на оплату»: the invoices to choose from, the newest first — of the counterparty when the sale names one. */
export async function findInvoices(orgId: string, search: string, counterpartyId?: string): Promise<InvoiceGlance[]> {
  const text = search.trim()
  const rows = (await prisma.invoice.findMany({
    where: {
      organizationId: orgId, ...(counterpartyId ? { companyId: counterpartyId } : {}),
      ...(text ? { OR: [{ invoiceNumber: { contains: text, mode: "insensitive" } }, { company: { name: { contains: text, mode: "insensitive" } } }] } : {}),
    },
    select: GLANCE, orderBy: { issueDate: "desc" }, take: 20,
  })) as InvoiceRow[]
  return rows.map(glance)
}

/** `shipped` — what the other posted sales of the invoice have taken; its lines are not offered again (rule CH-07a). */
export interface SaleFill { invoice: InvoiceGlance; priceMode: PriceMode; lines: FilledLine[]; left: LeftLine[]; shipped: ShippedLine[] }

/** What the posted sales of an invoice have shipped of each item, without the document that asks. */
export async function shippedOf(orgId: string, invoiceId: string, without = ""): Promise<ShippedLine[]> {
  const rows = (await prisma.$queryRaw`
    SELECT l."itemId", SUM(l."quantity")::text AS "quantity", SUM(l."total")::text AS "total" FROM "erp_document_lines" l
      JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId"
     WHERE d."organizationId" = ${orgId} AND d."kind" = 'sale' AND d."state" = 'posted' AND d."invoiceId" = ${invoiceId} AND d."id" <> ${without} GROUP BY 1`) as ShippedLine[]
  return rows.map((row) => ({ itemId: row.itemId, quantity: fromUnits(toUnits(row.quantity, SCALE.quantity), SCALE.quantity), total: money(row.total) }))
}

/**
 * «Заполнить по счёту покупателя» and «Создать на основании» (rules B-316, CH-01, CH-02): the sale's lines from the invoice's — of an invoice that
 * is shipped in part, only the lines that are not shipped yet (rule CH-07a).
 */
export async function fillFromInvoice(orgId: string, id: string, without = ""): Promise<SaleFill> {
  const row = (await prisma.invoice.findFirst({
    where: { organizationId: orgId, id },
    select: {
      ...GLANCE, includeVat: true, taxRate: true, subtotal: true, discountAmount: true,
      items: { orderBy: { sortOrder: "asc" }, select: { productId: true, name: true, quantity: true, unitPrice: true, discount: true, taxRate: true } },
    },
  })) as (InvoiceRow & {
    includeVat: boolean; taxRate: number; subtotal: unknown; discountAmount: unknown
    items: { productId: string | null; name: string; quantity: number; unitPrice: unknown; discount: number; taxRate: number | null }[]
  }) | null
  if (!row) throw new ErpRefusal("INVOICE_NOT_FOUND", 404, { field: "invoiceId" })
  // The books are in manats: a sum in another currency is not taken for manats.
  if (row.currency !== BOOK_CURRENCY) throw new ErpRefusal("INVOICE_CURRENCY", 409, { field: "invoiceId", currency: row.currency })
  const ids = [...new Set(row.items.map((item) => item.productId).filter((one): one is string => Boolean(one)))]
  const products: { id: string; name: string; unit: string | null; erpKind: string | null }[] = ids.length
    ? await prisma.product.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true, unit: true, erpKind: true } })
    : []
  const filled = saleFromInvoice({
    includeVat: row.includeVat, taxRate: row.taxRate, subtotal: decimalToFixed(row.subtotal, 4), discountAmount: decimalToFixed(row.discountAmount, 4),
    items: row.items.map((item) => ({ ...item, unitPrice: decimalToFixed(item.unitPrice, SCALE.priceKept) })),
  }, new Map(products.map((product) => [product.id, { name: product.name, unit: product.unit ?? "", kind: product.erpKind }])))
  const shipped = await shippedOf(orgId, id, without)
  return { invoice: withShipped(glance(row), shipped), ...filled, lines: notShipped(filled.lines, shipped), shipped }
}

/** The invoices a posted sale names: «Отгружен»; every other is «Не отгружен» (rule CH-03). */
export async function shippedInvoices(orgId: string): Promise<string[]> {
  const rows: { invoiceId: string | null }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind: "sale", state: "posted", invoiceId: { not: null } }, select: { invoiceId: true }, distinct: ["invoiceId"],
  })
  return rows.map((row) => row.invoiceId).filter((one): one is string => Boolean(one))
}

export interface SaleOfInvoice { id: string; number: string; date: string; state: DocumentState; total: string }

/** The sales made for one invoice, the oldest first. */
export async function salesOfInvoice(orgId: string, invoiceId: string): Promise<SaleOfInvoice[]> {
  const rows: { id: string; number: string; date: Date; state: string }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind: "sale", invoiceId }, select: { id: true, number: true, date: true, state: true }, orderBy: [{ date: "asc" }, { number: "asc" }],
  })
  const sums = rows.length ? ((await prisma.$queryRaw`
    SELECT "documentId" AS "id", SUM("total")::text AS "total" FROM "erp_document_lines" WHERE "organizationId" = ${orgId} AND "documentId" = ANY(${rows.map((row) => row.id)}::text[]) GROUP BY 1`) as { id: string; total: string }[]) : []
  const totalOf = new Map(sums.map((one) => [one.id, money(one.total)]))
  return rows.map((row) => ({ id: row.id, number: row.number, date: row.date.toISOString().slice(0, 19), state: row.state as DocumentState, total: totalOf.get(row.id) ?? "0.00" }))
}
