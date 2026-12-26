import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { reconciliationSchema } from "@/lib/erp/reconciliation"
import { listReconciliations, writeReconciliation } from "@/lib/erp/reconciliation-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Акт сверки расчетов» (ERP card 036, rules R-07, R-08): the acts that are kept. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ ...(await listReconciliations(auth.orgId, legalEntityFilter(req.nextUrl.searchParams))), mayWrite: rightsOf(auth).operations })
}))

export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = reconciliationSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ act: await writeReconciliation(orgId, userId, parsed.data) }, 201)
}))
