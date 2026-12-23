import { withRlsAuth } from "@/lib/with-rls"
import { documentSchema, isWarehouseKind } from "@/lib/erp/documents"
import { listDocuments, writeDocument } from "@/lib/erp/documents-store"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { invoicesOpen } from "@/lib/erp/sale-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string }> }

/** The list of a kind of document, the newest first, with the organizations to choose from (ERP card 014). */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, { orgId, role }, { params }) => answer(async () => {
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  // «Организация:» over the list (rule A-04) names it in the address; `legalEntityId` is the frame's own word (card 014).
  const query = new URL(req.url).searchParams
  const legalEntityId = legalEntityFilter(query).legalEntityId ?? (query.get("legalEntityId")?.trim() || undefined)
  const [list, legalEntities] = await Promise.all([listDocuments(orgId, kind, { legalEntityId }), listLegalEntities(orgId)])
  return ok({ ...list, legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), mayWrite: rights(orgId, role).mayWrite })
}))

/** «Записать» a new document: it gets its number now. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { orgId, userId } = auth
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = documentSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  if (kind === "sale" && parsed.data.invoiceId && !(await invoicesOpen(auth))) return refuse("INVOICES_CLOSED", 403)
  return ok({ document: await writeDocument(orgId, userId, kind, parsed.data) }, 201)
}))
