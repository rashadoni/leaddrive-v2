import { withRlsAuth } from "@/lib/with-rls"
import { DOCUMENT_DATE } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { seenStock } from "@/lib/erp/hidden-production"
import { productionStock } from "@/lib/erp/production-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"

/** What the warehouse has of the goods of a report, at its date and without itself; and where else they are (ERP card 047a, rule B-499b). */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const query = req.nextUrl.searchParams, date = query.get("date") ?? ""
  const legalEntityId = query.get("organization") ?? "", warehouseId = query.get("warehouse") ?? ""
  if (!legalEntityId || !warehouseId || !DOCUMENT_DATE.test(date)) return refuse("INVALID", 400)
  const items = (query.get("items") ?? "").split(",").filter(Boolean).slice(0, 500)
  return ok(seenStock(await productionStock(auth.orgId, { legalEntityId, warehouseId, date, without: query.get("document") ?? "", purchasing: await readerHasModule(auth, "procurement") }, items), rightsOf(auth)))
}))
