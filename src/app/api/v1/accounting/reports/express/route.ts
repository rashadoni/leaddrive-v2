import type { NextRequest } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { expressRunSchema, expressSettingsSchema } from "@/lib/erp/express-check"
import { readExpress, runExpress, writeExpressSettings } from "@/lib/erp/express-check-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { closerOf } from "@/lib/erp/month-close-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Экспресс-проверка» of a month (ERP card 048, rules D-7.12–D-7.15): what the last run found. Without a month — the one an accountant works on now. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const [legalEntities, now] = [await listLegalEntities(auth.orgId), await organizationNow(auth.orgId)]
  const asked = query.get("organization"), month = query.get("month") ?? ""
  const entity = asked ? legalEntities.find((one) => one.id === asked) : legalEntities[0]
  if (asked && !entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  const may = rightsOf(auth)
  return ok({ now, legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), mayRun: may.operations, mayNight: may.settings, express: entity ? await readExpress(auth.orgId, entity, MONTH.test(month) ? month : null) : null })
}))

const bodyOf = (req: NextRequest) => req.json().catch(() => null)
/** «Выполнить проверку». */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = expressRunSchema.safeParse(await bodyOf(req))
  if (!parsed.success) return refuse("INVALID", 400)
  const entity = (await listLegalEntities(orgId)).find((one) => one.id === parsed.data.legalEntityId)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  await runExpress(orgId, await closerOf(orgId, userId), entity, parsed.data.month)
  return ok({ express: await readExpress(orgId, entity, parsed.data.month) })
}))
/** «Показать настройки»: which checks are asked; whether they are asked every night is for whoever keeps the settings of the books. */
export const PUT = withRlsAuth("accounting", "write", (req, auth) => answer(async () => {
  const parsed = expressSettingsSchema.safeParse(await bodyOf(req))
  if (!parsed.success) return refuse("INVALID", 400)
  if (parsed.data.nightly !== undefined && !rightsOf(auth).settings) return refuse("FORBIDDEN", 403)
  return ok({ settings: await writeExpressSettings(auth.orgId, auth.userId, parsed.data) })
}))
