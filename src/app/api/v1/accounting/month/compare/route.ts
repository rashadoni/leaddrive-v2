import type { NextRequest } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { compareActionSchema, figuresSchema } from "@/lib/erp/month-compare"
import { actOnCompare, readMonthCompare, writeFigures } from "@/lib/erp/month-compare-store"
import { closerOf } from "@/lib/erp/month-close-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { MONTH, monthBy } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Сверка с прежней программой» of a month (ERP card 048, rules D-8.1–D-8.7). Without a month — the last that is over. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const [legalEntities, now] = [await listLegalEntities(auth.orgId), await organizationNow(auth.orgId)]
  const asked = query.get("organization"), month = query.get("month") ?? ""
  const entity = asked ? legalEntities.find((one) => one.id === asked) : legalEntities[0]
  if (asked && !entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  return ok({
    now, legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), mayWrite: rightsOf(auth).settings,
    compare: entity ? await readMonthCompare(auth.orgId, entity, MONTH.test(month) ? month : monthBy(now.slice(0, 7), -1)) : null,
  })
}))

const placeOf = async (orgId: string, id: string) => (await listLegalEntities(orgId)).find((one) => one.id === id)
const bodyOf = (req: NextRequest) => req.json().catch(() => null)
/** The figures of the previous program and of what is not kept here: a row at a time, or the whole sheet of a file. */
export const PUT = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = figuresSchema.safeParse(await bodyOf(req))
  if (!parsed.success) return refuse("INVALID", 400)
  const entity = await placeOf(orgId, parsed.data.legalEntityId)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  return ok({ compare: await writeFigures(orgId, await closerOf(orgId, userId), entity, parsed.data) })
}))
/** «Месяц сверен», «Сдано» of the return, the tolerance of the goods, an account of the client's own. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = compareActionSchema.safeParse(await bodyOf(req))
  if (!parsed.success) return refuse("INVALID", 400)
  const entity = await placeOf(orgId, parsed.data.legalEntityId)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  return ok({ compare: await actOnCompare(orgId, await closerOf(orgId, userId), entity, parsed.data) })
}))
