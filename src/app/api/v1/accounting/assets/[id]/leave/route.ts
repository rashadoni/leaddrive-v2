import { withRlsAuth } from "@/lib/with-rls"
import { assetLeaveSchema } from "@/lib/erp/assets"
import { leaveAsset, returnAsset } from "@/lib/erp/assets-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

/** «Списать или продать» (ERP card 047h, rules B-648, B-649). */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = assetLeaveSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: String(parsed.error.issues[0]?.path[0] ?? "") })
  return ok({ asset: await leaveAsset(orgId, userId, (await params).id, parsed.data) })
}))
/** It did not leave after all. */
export const DELETE = withRlsAuth<Ctx>("accounting", "write", (_req, { orgId, userId }, { params }) => answer(async () => ok({ asset: await returnAsset(orgId, userId, (await params).id) })))
