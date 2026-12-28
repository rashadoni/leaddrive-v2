import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { isSupplyGroup } from "@/lib/erp/supply"
import { readSupplyShelf } from "@/lib/erp/supply-store"
import { rights, rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"
import { checkPermission } from "@/lib/permissions"

/** «Что скоро закончится?» (ERP card 047c, rules B-601–B-606): the items by when they have to be ordered. Without `group` — all of them, for the table. */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const params = req.nextUrl.searchParams, group = params.get("group") || null, skip = Number(params.get("skip") || 0)
  if ((group !== null && !isSupplyGroup(group)) || !Number.isInteger(skip) || skip < 0) return refuse("INVALID", 400)
  const { seesCost } = rights(auth)
  const [shelf, purchasing] = await Promise.all([
    readSupplyShelf(auth.orgId, { ...legalEntityFilter(params), group, skip, search: (params.get("search") ?? "").slice(0, 100) }, seesCost), readerHasModule(auth, "procurement"),
  ])
  return ok({ ...shelf, sums: seesCost, mayWrite: rightsOf(auth).stock, mayAsk: rightsOf(auth).stock && purchasing && checkPermission(auth.role, "purchase-requests", "write"), purchasing })
}))
