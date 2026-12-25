import { withRlsAuth } from "@/lib/with-rls"
import { DOCUMENT_DATE, isWarehouseKind } from "@/lib/erp/documents"
import { fillFromStocktaking, warehouseStock } from "@/lib/erp/documents-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string }> }

/**
 * «Doldurmaq» of the stock documents (ERP card 018): a stocktaking — by what its warehouse holds at its date (rule
 * B-435); «Оприходование» and «Списание» — by the stocktaking `?stocktaking=` names (rule B-444). It only reads: the
 * lines go to the document on the screen.
 */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, { orgId, role, erpProfile }, { params }) => answer(async () => {
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const query = req.nextUrl.searchParams
  const sums = seesSums(rightsOf({ orgId, role, erpProfile }), kind)
  if (kind !== "stocktaking") {
    const from = query.get("stocktaking") ?? ""
    return from ? ok({ lines: await fillFromStocktaking(orgId, kind, from, sums) }) : refuse("INVALID", 400)
  }
  const legalEntityId = query.get("organization") ?? ""
  const warehouseId = query.get("warehouse") ?? ""
  const at = query.get("at") ?? ""
  if (!legalEntityId || !warehouseId || !DOCUMENT_DATE.test(at)) return refuse("INVALID", 400)
  return ok({ lines: await warehouseStock(orgId, { legalEntityId, warehouseId, at }, sums) })
}))
