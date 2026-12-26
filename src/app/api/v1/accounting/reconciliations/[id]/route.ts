import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { reconciliationPatchSchema } from "@/lib/erp/reconciliation"
import { readReconciliation, writeReconciliation } from "@/lib/erp/reconciliation-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ act: await readReconciliation(auth.orgId, (await params).id), mayWrite: rightsOf(auth).operations })
}))

export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = reconciliationPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ act: await writeReconciliation(orgId, userId, parsed.data, (await params).id) })
}))
