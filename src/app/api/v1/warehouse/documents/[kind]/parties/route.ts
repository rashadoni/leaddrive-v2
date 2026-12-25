import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind } from "@/lib/erp/documents"
import { usualParties } from "@/lib/erp/warehouse-work-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string }> }

/** The first step of a document: whom it was last made with. The list of the kind says the same names. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, { orgId, role, erpProfile }, { params }) => answer(async () => {
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  return ok({ parties: await usualParties(orgId, kind, seesSums(rightsOf({ orgId, role, erpProfile }), kind)) })
}))
