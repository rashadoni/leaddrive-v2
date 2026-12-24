import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { rights } from "@/lib/erp/warehouse-rights"
import { isStockView } from "@/lib/erp/warehouse-work"
import { readStock } from "@/lib/erp/warehouse-work-store"

/** «Qalıqlar» as cards: each item with what every warehouse holds of it; by folder, by warehouse, below zero, run out. */
export const GET = withRlsAuth("warehouse", "read", (req, { orgId, role, erpProfile }) => answer(async () => {
  const query = req.nextUrl.searchParams
  const view = query.get("view") || "there"
  const skip = Number(query.get("skip") || 0)
  if (!isStockView(view) || !Number.isInteger(skip) || skip < 0) return refuse("INVALID", 400)
  return ok({
    ...(await readStock(orgId, { view, skip, search: (query.get("search") ?? "").slice(0, 100), folderId: query.get("folder"), warehouseId: query.get("warehouse"), ...legalEntityFilter(query) })),
    mayWrite: rights({ orgId, role, erpProfile }).mayWrite,
  })
}))
