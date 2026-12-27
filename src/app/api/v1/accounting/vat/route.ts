import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { MONTH, offsetSchema } from "@/lib/erp/vat-offset"
import { placeOfOffset, readOffset, writeOffset } from "@/lib/erp/vat-offset-store"
import { firstMonthOf, readVatMonth } from "@/lib/erp/vat-month-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «НДС за месяц» (ERP card 039, rules I-01, P-03, P-04): the month asked for, the month of a named document, or the one that waits. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const [legalEntities, now] = [await listLegalEntities(auth.orgId), await organizationNow(auth.orgId)]
  const named = query.get("document") ? await placeOfOffset(auth.orgId, query.get("document")!.slice(0, 64)) : null
  if (query.get("document") && !named) return refuse("DOCUMENT_NOT_FOUND", 404)
  const entity = legalEntities.find((one) => one.id === (named?.legalEntityId ?? query.get("organization"))) ?? legalEntities[0]
  const shared = { now, legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), mayWrite: rightsOf(auth).operations }
  if (!entity) return ok({ ...shared, month: null })
  const asked = named?.month ?? query.get("month") ?? ""
  const month = MONTH.test(asked) ? asked : (await firstMonthOf(auth.orgId, entity.id, now)).month
  // A marked document is not the one of its month: opened by its own address, it is shown as it stands.
  return ok({ ...shared, month: await readVatMonth(auth.orgId, entity, month, now), marked: named?.marked ? await readOffset(auth.orgId, query.get("document")!) : null })
}))

/** «Записать» or «Провести» the document of a month: one of an organization (rule P-03). */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = offsetSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: await writeOffset(orgId, userId, parsed.data) }, 201)
}))
