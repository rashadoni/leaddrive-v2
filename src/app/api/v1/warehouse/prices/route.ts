import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { isPriceGroup } from "@/lib/erp/prices"
import { mayPrice, pricesBody, priceRights } from "@/lib/erp/prices-http"
import { guardsLoss, readPriceList, setPrices } from "@/lib/erp/prices-store"

/** «Цены» (ERP card 047g, rules B-631, B-635, B-636): the prices of one kind today. */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const may = priceRights(auth), query = req.nextUrl.searchParams, group = query.get("group") || "all", skip = Number(query.get("skip") || 0)
  if (!isPriceGroup(group) || !Number.isInteger(skip) || skip < 0) return refuse("INVALID", 400)
  const [list, guard] = await Promise.all([readPriceList(auth.orgId, { kindId: query.get("kind") || undefined, group, skip, search: (query.get("search") ?? "").slice(0, 100) }, may.seesCost), guardsLoss(auth.orgId)])
  return ok({ ...list, ...may, guard })
}))

/** «Поставить новые цены» (rule B-632): from today or from a later day. */
export const POST = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  mayPrice(auth)
  const body = pricesBody.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  return ok(await setPrices(auth.orgId, auth.userId, body.data), 201)
}))
