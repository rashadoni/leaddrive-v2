import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { offsetPatchSchema } from "@/lib/erp/vat-offset"
import { readOffset, writeOffset } from "@/lib/erp/vat-offset-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ document: await readOffset(auth.orgId, (await params).id), mayWrite: rightsOf(auth).operations })
}))

/** «Записать» again, if no one wrote it since it was opened; a posted one is posted anew as it is written (ERP card 039, rules P-07, I-06). */
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = offsetPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: await writeOffset(orgId, userId, parsed.data, (await params).id) })
}))
