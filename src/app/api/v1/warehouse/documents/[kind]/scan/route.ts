import { withRlsAuth } from "@/lib/with-rls"
import { scanItem } from "@/lib/erp/barcodes-store"
import { DOCUMENT_DATE, isWarehouseKind } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf, seesPrice } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string }> }

/** A code read into a document (ERP card 047e, rules B-612, B-613): the item it stands for, or — nobody's yet — what it may be. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, auth, { params }) => answer(async () => {
  const { kind } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const query = req.nextUrl.searchParams
  const place = { legalEntityId: query.get("organization") ?? "", warehouseId: query.get("warehouse") ?? "", at: query.get("at") ?? "" }
  if (!place.legalEntityId || !place.warehouseId || !DOCUMENT_DATE.test(place.at)) return refuse("INVALID", 400)
  const scanned = await scanItem(auth.orgId, kind, place, query.get("code") ?? "", query.get("counterparty") || undefined, seesPrice(auth, kind))
  return ok({ ...scanned, mayTeach: rightsOf(auth).stock })
}))
