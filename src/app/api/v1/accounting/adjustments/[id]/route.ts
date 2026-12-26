import { withRlsAuth } from "@/lib/with-rls"
import { adjustmentPatchSchema } from "@/lib/erp/adjustments"
import { readAdjustment, writeAdjustment } from "@/lib/erp/adjustments-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ adjustment: await readAdjustment(auth.orgId, (await params).id), mayWrite: rightsOf(auth).operations })
}))

/** «Записать» again, if no one wrote it since it was opened; a posted one is corrected in place. */
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = adjustmentPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ adjustment: await writeAdjustment(orgId, userId, parsed.data, (await params).id) })
}))
