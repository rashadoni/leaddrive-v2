import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { isReserveSource } from "@/lib/erp/reserve"
import { mayKeep, sourceOpen } from "@/lib/erp/reserve-access"
import { readKeepSheet } from "@/lib/erp/reserve-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"
import { checkPermission } from "@/lib/permissions"

/** «Есть ли на складе?» of a deal, a quote or an invoice (ERP card 047f, rule B-622). */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const query = req.nextUrl.searchParams, kind = query.get("kind"), id = query.get("id") ?? ""
  if (!isReserveSource(kind) || !id) return refuse("INVALID", 400)
  if (!(await sourceOpen(auth, kind, id))) return refuse("SOURCE_NOT_FOUND", 404)
  const [sheet, purchasing] = await Promise.all([
    readKeepSheet(auth.orgId, kind, id, { legalEntityId: query.get("organization") || undefined, warehouseId: query.get("warehouse") || undefined }), readerHasModule(auth, "procurement"),
  ])
  return ok({ ...sheet, mayKeep: mayKeep(auth), mayAsk: rightsOf(auth).stock && purchasing && checkPermission(auth.role, "purchase-requests", "write") })
}))
