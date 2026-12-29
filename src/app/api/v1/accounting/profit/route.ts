import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { closerOf } from "@/lib/erp/month-close-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { profitActionSchema } from "@/lib/erp/profit"
import { readProfitView, writeProfit } from "@/lib/erp/profit-store"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Прибыль и налог»: what a month and its year earned, the tax counted from January (ERP card 047l, rules D-15.1–D-15.8). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams, organization = query.get("organization")
  const [legalEntities, now] = [await listLegalEntities(auth.orgId), await organizationNow(auth.orgId)]
  const month = query.get("month") ?? now.slice(0, 7)
  if (!MONTH.test(month) || month > now.slice(0, 7)) return refuse("INVALID", 400, { field: "month" })
  const entity = organization ? legalEntities.find((one) => one.id === organization) : legalEntities[0]
  if (!entity) return organization ? refuse("LEGAL_ENTITY_NOT_FOUND", 404) : ok({ today: now.slice(0, 10), mayWrite: false, mayPay: false, view: null })
  const { money, settings } = rightsOf(auth)
  return ok({ today: now.slice(0, 10), mayWrite: settings, mayPay: money, view: await readProfitView(auth.orgId, entity, month, now, { userId: auth.userId, closes: settings }) })
}))

/** «Считать прибыль и налог», the rate of a year, what does not lower the tax. */
export const POST = withRlsAuth("accounting", "write", (req, auth) => answer(async () => {
  const parsed = profitActionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { orgId, userId } = auth, { settings } = rightsOf(auth)
  if (!(await listLegalEntities(orgId)).some((one) => one.id === parsed.data.legalEntityId)) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  await writeProfit(orgId, await closerOf(orgId, userId), parsed.data, settings, await organizationNow(orgId))
  return ok({})
}))
