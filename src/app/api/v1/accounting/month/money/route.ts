import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { closerOf } from "@/lib/erp/month-close-store"
import { readMonthMoney, writeMonthBalance } from "@/lib/erp/month-checks-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** Bank and cash of a month beside the statement (ERP card 045, rules D-5.10.4, D-5.10.5). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams, organization = query.get("organization")
  const [legalEntities, now] = [await listLegalEntities(auth.orgId), await organizationNow(auth.orgId)]
  const month = query.get("month") ?? now.slice(0, 7)
  if (!MONTH.test(month)) return refuse("INVALID", 400, { field: "month" })
  // Opened without words, it is the first organization and the month under way.
  const entity = organization === null ? legalEntities[0] : legalEntities.find((one) => one.id === organization)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  return ok({ now, legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), month, legalEntityId: entity.id, legalEntityName: entity.name, places: await readMonthMoney(auth.orgId, entity, month), mayWrite: rightsOf(auth).money || rightsOf(auth).settings })
}))

const schema = z.object({ legalEntityId: z.string().min(1).max(64), month: z.string().regex(MONTH), bankAccountId: z.string().max(64), amount: z.string().regex(/^-?\d{1,15}(\.\d{1,2})?$/).nullable() }).strict()
/** «Остаток по выписке на конец месяца»: written, or taken back. */
export const PUT = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { legalEntityId, ...asked } = parsed.data
  const entity = (await listLegalEntities(orgId)).find((one) => one.id === legalEntityId)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  await writeMonthBalance(orgId, await closerOf(orgId, userId), entity, asked)
  return ok({ places: await readMonthMoney(orgId, entity, asked.month) })
}))
