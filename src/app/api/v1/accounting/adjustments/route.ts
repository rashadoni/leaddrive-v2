import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { withRlsAuth } from "@/lib/with-rls"
import { adjustmentSchema } from "@/lib/erp/adjustments"
import { listAdjustments, writeAdjustment } from "@/lib/erp/adjustments-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Корректировка долга» (ERP card 036, rules R-05, R-06): the list of the corrections. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ ...(await listAdjustments(auth.orgId, legalEntityFilter(req.nextUrl.searchParams))), mayWrite: rightsOf(auth).operations })
}))

/** «Записать» or «Провести» a new correction: it gets its number now. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = adjustmentSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ adjustment: await writeAdjustment(orgId, userId, parsed.data) }, 201)
}))
