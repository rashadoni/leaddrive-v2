import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { rights, rightsOf } from "@/lib/erp/warehouse-rights"
import { readItemStory } from "@/lib/erp/warehouse-work-store"

type Ctx = { params: Promise<{ id: string }> }

/** The story of an item: where it lies, its prices (the purchase one — for who sees it) and the documents that moved it. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, { orgId, role, erpProfile }, { params }) => answer(async () => {
  const query = req.nextUrl.searchParams
  const skip = Number(query.get("skip") || 0)
  if (!Number.isInteger(skip) || skip < 0) return refuse("INVALID", 400)
  const item = await readItemStory(orgId, (await params).id, { skip, warehouseId: query.get("warehouse"), ...legalEntityFilter(query) }, { sale: rightsOf({ orgId, role, erpProfile }).salePrices, cost: rights({ orgId, role, erpProfile }).seesCost })
  return item ? ok({ item }) : refuse("ITEM_NOT_FOUND", 404)
}))
