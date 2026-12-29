import { withRlsAuth } from "@/lib/with-rls"
import { assetChangeSchema } from "@/lib/erp/assets"
import { changeAsset, readAsset } from "@/lib/erp/assets-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** The card of a thing, by its own id or by the paper that took it off the books (ERP card 047h). */
export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ asset: await readAsset(auth.orgId, (await params).id), mayWrite: rightsOf(auth).operations })
}))

/** Its name, how it wears from a month on, what it came with, or the whole paper taken back (rules B-646, B-647). */
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, auth, { params }) => answer(async () => {
  const parsed = assetChangeSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: String(parsed.error.issues[0]?.path[0] ?? "") })
  return ok({ asset: await changeAsset(auth.orgId, auth.userId, (await params).id, parsed.data, rightsOf(auth).settings) })
}))
