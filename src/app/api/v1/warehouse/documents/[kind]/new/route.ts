import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind } from "@/lib/erp/documents"
import { newDocument } from "@/lib/erp/documents-store"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ kind: string }> }

/** What «Создать» opens: the organization, the clock now, the price mode of the general setting, the main warehouse (ERP cards 014, 015). */
export const GET = withRlsAuth<Ctx>("warehouse", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const [draft, legalEntities] = await Promise.all([newDocument(orgId, userId, kind), listLegalEntities(orgId)])
  return ok({ document: draft, legalEntities: legalEntities.map(({ id, name }) => ({ id, name })) })
}))
