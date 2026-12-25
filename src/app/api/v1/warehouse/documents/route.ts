import { withRlsAuth } from "@/lib/with-rls"
import { isDay } from "@/lib/erp/stock-reports"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { isShelf } from "@/lib/erp/warehouse-work"
import { readShelf } from "@/lib/erp/warehouse-work-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** Documents of every kind in one feed, by shelves: what came, what left, what waits for its e-qaimə, what is not posted. */
export const GET = withRlsAuth("warehouse", "read", (req, { orgId, role, erpProfile }) => answer(async () => {
  const query = req.nextUrl.searchParams
  const shelf = query.get("shelf") || "all"
  const day = query.get("day") || null
  const skip = Number(query.get("skip") || 0)
  if (!isShelf(shelf) || (day && !isDay(day)) || !Number.isInteger(skip) || skip < 0) return refuse("INVALID", 400)
  const may = rightsOf({ orgId, role, erpProfile })
  return ok({ ...(await readShelf(orgId, shelf, { warehouseId: query.get("warehouse") || null, day, skip, may, ...legalEntityFilter(query) })), mayWrite: may.stock || may.sell })
}))
