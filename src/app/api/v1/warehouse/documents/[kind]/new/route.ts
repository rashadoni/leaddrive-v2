import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind, OPERATIONS, type Operation } from "@/lib/erp/documents"
import { billsOpen } from "@/lib/erp/bills-store"
import { bankAccounts, newDocument } from "@/lib/erp/documents-store"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { invoicesOpen } from "@/lib/erp/sale-invoice-store"
import { lineWithoutSums } from "@/lib/erp/hidden-sums"
import { withVatHistory } from "@/lib/erp/accounting-settings-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string }> }

/**
 * What «Создать» opens: the organization, the clock now, the price mode of the general setting, the main warehouse (ERP
 * cards 014, 015). `?invoice=` — «Создать на основании» of a CRM invoice: the sale comes with its lines, not written yet
 * (card 016, rule CH-01).
 */
export const GET = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { orgId, userId } = auth
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const invoiceId = kind === "sale" ? req.nextUrl.searchParams.get("invoice")?.trim() || undefined : undefined
  const mayInvoices = kind === "sale" && (await invoicesOpen(auth))
  if (invoiceId && !mayInvoices) return refuse("INVOICES_CLOSED", 403)
  // `?eqaime=` — «Поступление» from an incoming e-qaimə: the supplier, the number and the goods stand already (card 024a, rule E-12).
  const eqaimeId = kind === "receipt" ? req.nextUrl.searchParams.get("eqaime")?.trim() || undefined : undefined
  // `?operation=services` — «Услуги (акт)»; `?bill=` — the supplier's bill of the CRM they are received by (card 036, rule CH-09).
  const operation = kind === "receipt" && OPERATIONS.includes(req.nextUrl.searchParams.get("operation") as Operation) ? (req.nextUrl.searchParams.get("operation") as Operation) : undefined
  const billId = operation === "services" ? req.nextUrl.searchParams.get("bill")?.trim() || undefined : undefined
  const mayBills = operation === "services" && (await billsOpen(auth))
  if (billId && !mayBills) return refuse("BILLS_CLOSED", 403)
  // `?reservation=` — the goods kept for a customer (card 047f, rule B-625).
  const reservationId = kind === "sale" && !invoiceId ? req.nextUrl.searchParams.get("reservation")?.trim() || undefined : undefined
  const sums = seesSums(rightsOf(auth), kind)
  const [draft, legalEntities] = await Promise.all([newDocument(orgId, userId, kind, invoiceId, eqaimeId, { operation, billId, reservationId }), listLegalEntities(orgId)])
  const banks = await bankAccounts(orgId, legalEntities.map(({ id }) => id))
  return ok({ document: sums ? draft : { ...draft, lines: draft.lines.map(lineWithoutSums) }, sums, accountsOpen: rightsOf(auth).reads.accounting, legalEntities: await withVatHistory(orgId, legalEntities.map(({ id, name }) => ({ id, name, bankAccount: banks.get(id) ?? "" }))), invoicesOpen: mayInvoices, billsOpen: mayBills })
}))
