import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { seenHome, seenProduction, seenProductions, seenStand } from "@/lib/erp/hidden-production"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { productionSchema } from "@/lib/erp/production"
import { listProduction, readOrderStand, readWorkshop, writeProduction } from "@/lib/erp/production-store"
import { mayWriteProduction, rightsOf } from "@/lib/erp/warehouse-rights"

/** «Из цеха на склад» (ERP card 047a, rule B-499a): the orders that wait, the last reports, the month. `?list` — every report; `?order` — those of one order, and that order beside the warehouse. */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const params = req.nextUrl.searchParams
  const may = rightsOf(auth), filter = legalEntityFilter(params), orderId = params.get("order") || undefined
  if (params.has("list") || orderId) {
    const [{ documents, more }, stand] = await Promise.all([listProduction(auth.orgId, { ...filter, orderId }), orderId ? readOrderStand(auth.orgId, auth.userId, orderId) : null])
    return ok({ documents: seenProductions(documents, may), more, ...(stand ? { stand: seenStand(stand, may) } : {}), mayWrite: mayWriteProduction(may), sums: may.cost })
  }
  return ok({ ...seenHome(await readWorkshop(auth.orgId, auth.userId, { ...filter, warehouseId: params.get("warehouse") || undefined }), may), mayWrite: mayWriteProduction(may) })
}))

/** «Принять на склад» or «Оставить черновиком»: the report gets its number now. */
export const POST = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  const may = rightsOf(auth)
  if (!mayWriteProduction(may)) return refuse("FORBIDDEN", 403)
  const parsed = productionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: seenProduction(await writeProduction(auth.orgId, auth.userId, parsed.data, undefined, may.cost), may) }, 201)
}))
