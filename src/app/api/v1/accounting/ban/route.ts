import { withRlsAuth } from "@/lib/with-rls"
import { banSchema, pinnedUntil, pins } from "@/lib/erp/change-ban"
import { readBanMoves, readBanPeople, readBans } from "@/lib/erp/change-ban-store"
import { writeBan } from "@/lib/erp/change-ban-write"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { closerOf } from "@/lib/erp/month-close-store"
import { isMonthSigned } from "@/lib/erp/month-compare-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Даты запрета изменения» (ERP card 046, rules D-6.1, D-6.2, D-6.10): what is set, for whom, and who moved it. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const [entities, now] = [await listLegalEntities(auth.orgId), await organizationNow(auth.orgId)]
  const asked = req.nextUrl.searchParams.get("organization")
  const entity = asked === null ? entities[0] : entities.find((one) => one.id === asked)
  if (!entity) return entities.length ? refuse("LEGAL_ENTITY_NOT_FOUND", 404) : ok({ now, legalEntities: [], legalEntityId: null, bans: [], moves: [], people: [], pinnedUntil: null, mayWrite: false })
  const mayWrite = rightsOf(auth).settings, bans = await readBans(auth.orgId, entity.id)
  return ok({
    now, legalEntities: entities.map(({ id, name }) => ({ id, name })), legalEntityId: entity.id, bans, pinnedUntil: pinnedUntil(bans), mayWrite,
    // Who opened what and why is told to whoever may do the same.
    moves: mayWrite ? await readBanMoves(auth.orgId, entity.id) : [], people: mayWrite ? await readBanPeople(auth.orgId) : [],
  })
}))

/** A date is set, moved or taken away by whoever closes the months (rule D-6.1). */
export const PUT = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = banSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const entity = (await listLegalEntities(orgId)).find((one) => one.id === parsed.data.legalEntityId)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  await writeBan(orgId, await closerOf(orgId, userId), entity, parsed.data)
  // A month nobody compared with the previous program is closed all the same, and is named (card 048, rule D-8.7).
  const { until } = parsed.data, month = pins(parsed.data) && until ? until.slice(0, 7) : null
  return ok({ bans: await readBans(orgId, entity.id), unsigned: month && !(await isMonthSigned(orgId, entity, month)) ? month : null })
}))
