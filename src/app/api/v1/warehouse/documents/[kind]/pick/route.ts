import { withRlsAuth } from "@/lib/with-rls"
import { DOCUMENT_DATE, isWarehouseKind } from "@/lib/erp/documents"
import { pickItems } from "@/lib/erp/documents-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { seesPrice } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string }> }

/** «Подбор» (rule B-306): items with what is on the document's warehouse at its date. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, { orgId, role, erpProfile }, { params }) => answer(async () => {
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const query = req.nextUrl.searchParams
  const legalEntityId = query.get("organization") ?? ""
  const warehouseId = query.get("warehouse") ?? ""
  const at = query.get("at") ?? ""
  if (!legalEntityId || !warehouseId || !DOCUMENT_DATE.test(at)) return refuse("INVALID", 400)
  return ok({ items: await pickItems(orgId, kind, { legalEntityId, warehouseId, at }, (query.get("search") ?? "").slice(0, 100), seesPrice({ orgId, role, erpProfile }, kind)) })
}))
