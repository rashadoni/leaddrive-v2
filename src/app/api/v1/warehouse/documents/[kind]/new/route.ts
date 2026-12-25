import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind } from "@/lib/erp/documents"
import { bankAccounts, newDocument } from "@/lib/erp/documents-store"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { invoicesOpen } from "@/lib/erp/sale-invoice-store"
import { lineWithoutSums } from "@/lib/erp/hidden-sums"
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
  const sums = seesSums(rightsOf(auth), kind)
  const [draft, legalEntities] = await Promise.all([newDocument(orgId, userId, kind, invoiceId, eqaimeId), listLegalEntities(orgId)])
  const banks = await bankAccounts(orgId, legalEntities.map(({ id }) => id))
  return ok({ document: sums ? draft : { ...draft, lines: draft.lines.map(lineWithoutSums) }, sums, accountsOpen: rightsOf(auth).reads.accounting, legalEntities: legalEntities.map(({ id, name }) => ({ id, name, bankAccount: banks.get(id) ?? "" })), invoicesOpen: mayInvoices })
}))
