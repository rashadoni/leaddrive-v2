import { withRlsAuth } from "@/lib/with-rls"
import { DOCUMENT_DATE } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { seenNew } from "@/lib/erp/hidden-production"
import { newProduction } from "@/lib/erp/production-store"
import { mayWriteProduction, rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"

/** What a new report opens with: an order of the workshop, or a product with its composition (ERP card 047a, rules B-493, B-498, B-499a). */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const params = req.nextUrl.searchParams, date = params.get("date") || undefined
  if (date && !DOCUMENT_DATE.test(date)) return refuse("INVALID", 400)
  const may = rightsOf(auth)
  const opened = await newProduction(auth.orgId, auth.userId, {
    orderId: params.get("order") || undefined, itemId: params.get("item") || undefined, legalEntityId: params.get("organization") || undefined, warehouseId: params.get("warehouse") || undefined, date, purchasing: await readerHasModule(auth, "procurement"),
  })
  return ok({ ...seenNew(opened, may), mayWrite: mayWriteProduction(may) })
}))
