import { withRlsAuth } from "@/lib/with-rls"
import { readAssetChoice } from "@/lib/erp/assets-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** What may be taken into the books now: the equipment that stands on a warehouse, any goods by their name (ERP card 047h, rule B-641). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams, date = query.get("date") ?? ""
  return ok({
    ...(await readAssetChoice(auth.orgId, { legalEntityId: query.get("organization") || undefined, search: (query.get("search") ?? "").slice(0, 100), date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined })),
    mayWrite: rightsOf(auth).operations,
  })
}))
