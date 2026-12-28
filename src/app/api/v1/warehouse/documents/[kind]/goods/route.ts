import { withRlsAuth } from "@/lib/with-rls"
import { DOCUMENT_DATE, isWarehouseKind } from "@/lib/erp/documents"
import { stepItems } from "@/lib/erp/warehouse-work-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights, seesPrice } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string }> }

/** The second step of a document: the goods to press, the usual ones first, with what the warehouse holds at its date. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, { orgId, role, erpProfile }, { params }) => answer(async () => {
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const query = req.nextUrl.searchParams
  const place = { legalEntityId: query.get("organization") ?? "", warehouseId: query.get("warehouse") ?? "", at: query.get("at") ?? "" }
  if (!place.legalEntityId || !place.warehouseId || !DOCUMENT_DATE.test(place.at)) return refuse("INVALID", 400)
  return ok(await stepItems(orgId, kind, place, {
    counterpartyId: query.get("counterparty") || undefined, search: (query.get("search") ?? "").trim().slice(0, 100),
    own: (query.get("own") ?? "").split(",").filter(Boolean).slice(0, 100), all: query.get("all") === "1", first: query.get("first") || undefined, priceKind: query.get("priceKind")?.slice(0, 64) || undefined,
  }, seesPrice({ orgId, role, erpProfile }, kind), rights({ orgId, role, erpProfile }).seesCost))
}))
