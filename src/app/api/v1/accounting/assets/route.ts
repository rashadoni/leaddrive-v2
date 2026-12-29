import { withRlsAuth } from "@/lib/with-rls"
import { assetInputSchema } from "@/lib/erp/assets"
import { readAssetsHome, takeAsset } from "@/lib/erp/assets-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Оборудование» (ERP card 047h, rules B-641–B-650): what the company works with, what it cost, what of it has gone into the costs, and what is left. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ ...(await readAssetsHome(auth.orgId, req.nextUrl.searchParams.get("organization") || undefined)), mayWrite: rightsOf(auth).operations })
}))

/** «Поставить на учёт»: off the warehouse, or one that was there before the books. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = assetInputSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: String(parsed.error.issues[0]?.path[0] ?? "") })
  return ok({ ids: await takeAsset(orgId, userId, parsed.data) }, 201)
}))
