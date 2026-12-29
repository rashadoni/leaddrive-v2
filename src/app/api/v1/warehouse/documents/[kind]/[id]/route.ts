import { withRlsAuth } from "@/lib/with-rls"
import { documentPatchSchema, isWarehouseKind } from "@/lib/erp/documents"
import { bankAccounts, readDocument, writeDocument } from "@/lib/erp/documents-store"
import { closedFor } from "@/lib/erp/change-ban-store"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { invoicesOpen, seenBy } from "@/lib/erp/sale-invoice-store"
import { withVatHistory } from "@/lib/erp/accounting-settings-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { effectiveProfile } from "@/lib/erp/profiles"
import { guardsLoss, linesAtLoss } from "@/lib/erp/prices-store"
import { mayWriteKind, rights, rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** A document with its lines and the commands its state offers (ERP card 014); a sale — with its CRM invoice (016). */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, auth, { params }) => answer(async () => {
  const { orgId } = auth
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const [document, legalEntities, mayInvoices] = await Promise.all([readDocument(orgId, kind, id), listLegalEntities(orgId), kind === "sale" && invoicesOpen(auth)])
  const banks = await bankAccounts(orgId, legalEntities.map((one) => one.id))
  const mayWrite = mayWriteKind(rightsOf(auth), kind)
  // Of a closed day only the number of its e-qaimə is written (card 047, rule E-07).
  const until = mayWrite ? await closedFor(orgId, document, { userId: auth.userId, closes: ["administrator", "chief"].includes(effectiveProfile(auth.role, auth.erpProfile) ?? "") }) : null
  return ok({
    document: { ...(await seenBy(auth, document)), commands: mayWrite && !until ? document.commands : [] }, closed: until && { until, mayOpen: rightsOf(auth).settings },
    legalEntities: await withVatHistory(orgId, legalEntities.map(({ id: entityId, name }) => ({ id: entityId, name, bankAccount: banks.get(entityId) ?? "" }))), mayWrite, invoicesOpen: mayInvoices,
  })
}))

/** «Записать» again: if no one wrote it since it was opened. */
export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { orgId, userId } = auth
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = documentPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const mayInvoices = kind === "sale" && (await invoicesOpen(auth))
  // Another invoice is named by someone who sees invoices; the one that stands stays with everyone's change.
  if (kind === "sale" && !mayInvoices) {
    const { invoiceId } = await readDocument(orgId, kind, id)
    if (parsed.data.invoiceId && parsed.data.invoiceId !== invoiceId) return refuse("INVOICES_CLOSED", 403)
    parsed.data.invoiceId = invoiceId
  }
  if (kind === "sale" && rightsOf(auth).salePrices && !rights(auth).seesCost && (await guardsLoss(orgId))) {
    // Whoever does not see the purchase is told the line and not the sum (card 047g, rule B-637).
    const lines = await linesAtLoss(orgId, parsed.data.lines, parsed.data.priceMode ?? "on_top")
    if (lines.length) return refuse("SALE_AT_LOSS", 409, { line: lines[0], lines })
  }
  return ok({ document: await seenBy(auth, await writeDocument(orgId, userId, kind, parsed.data, id, undefined, seesSums(rightsOf(auth), kind))) })
}))
