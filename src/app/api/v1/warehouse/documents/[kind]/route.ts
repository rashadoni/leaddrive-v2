import { withRlsAuth } from "@/lib/with-rls"
import { documentSchema, isWarehouseKind } from "@/lib/erp/documents"
import { listDocuments, writeDocument } from "@/lib/erp/documents-store"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { invoicesOpen, seenBy } from "@/lib/erp/sale-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { headWithoutSums } from "@/lib/erp/hidden-sums"
import { guardsLoss, linesAtLoss } from "@/lib/erp/prices-store"
import { mayWriteKind, rights, rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string }> }

/** The list of a kind of document, the newest first, with the organizations to choose from (ERP card 014). */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, { orgId, role, erpProfile }, { params }) => answer(async () => {
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  // «Организация:» over the list (rule A-04) names it in the address; `legalEntityId` is the frame's own word (card 014).
  const query = new URL(req.url).searchParams
  const legalEntityId = legalEntityFilter(query).legalEntityId ?? (query.get("legalEntityId")?.trim() || undefined)
  const [list, legalEntities] = await Promise.all([listDocuments(orgId, kind, { legalEntityId }), listLegalEntities(orgId)])
  const may = rightsOf({ orgId, role, erpProfile })
  const sums = seesSums(may, kind)
  return ok({
    ...list, ...(sums ? {} : { documents: list.documents.map(headWithoutSums) }), sums,
    legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), accountsOpen: may.reads.accounting, mayWrite: mayWriteKind(may, kind),
  })
}))

/** «Записать» a new document: it gets its number now. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { orgId, userId } = auth
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = documentSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  if (kind === "sale" && parsed.data.invoiceId && !(await invoicesOpen(auth))) return refuse("INVOICES_CLOSED", 403)
  if (kind === "sale" && rightsOf(auth).salePrices && !rights(auth).seesCost && (await guardsLoss(orgId))) {
    // Whoever does not see the purchase is told the line and not the sum (card 047g, rule B-637).
    const lines = await linesAtLoss(orgId, parsed.data.lines, parsed.data.priceMode ?? "on_top")
    if (lines.length) return refuse("SALE_AT_LOSS", 409, { line: lines[0], lines })
  }
  return ok({ document: await seenBy(auth, await writeDocument(orgId, userId, kind, parsed.data, undefined, undefined, seesSums(rightsOf(auth), kind))) }, 201)
}))
