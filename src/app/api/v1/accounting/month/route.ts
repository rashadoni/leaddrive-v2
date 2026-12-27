import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { monthActionSchema } from "@/lib/erp/month-close"
import { cancelMonth, cancelOperations, closeMonth, closerOf, placeOfOperation, readMonthClose } from "@/lib/erp/month-close-store"
import { openMonth } from "@/lib/erp/month-open"
import { organizationNow } from "@/lib/erp/organization-clock"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Закрытие месяца» (ERP card 044, rules D-5.1–D-5.3): the month asked for, the one of a named operation, or the earliest that waits. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const [legalEntities, now] = [await listLegalEntities(auth.orgId), await organizationNow(auth.orgId)]
  const named = query.get("document") ? await placeOfOperation(auth.orgId, query.get("document")!.slice(0, 64)) : null
  if (query.get("document") && !named) return refuse("DOCUMENT_NOT_FOUND", 404)
  const entity = legalEntities.find((one) => one.id === (named?.legalEntityId ?? query.get("organization"))) ?? legalEntities[0]
  const asked = named?.month ?? query.get("month") ?? ""
  return ok({
    now, legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), mayClose: rightsOf(auth).settings,
    month: entity ? await readMonthClose(auth.orgId, entity, MONTH.test(asked) ? asked : null, auth.userId) : null,
  })
}))

/** «Выполнить закрытие месяца», «Выполнить операцию», «Отменить операцию» (rules D-5.6–D-5.8). A long closing answers with how far it has come and is asked for again. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = monthActionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { action, legalEntityId, month } = parsed.data
  const by = await closerOf(orgId, userId)
  if (action === "cancel") {
    await cancelOperations(orgId, by, { legalEntityId, month, operations: [parsed.data.operation] })
    return ok({ closed: [] })
  }
  if (action === "cancel_month" || action === "open") {
    if (action === "open") await openMonth(orgId, by, { legalEntityId, month, reason: parsed.data.reason })
    else await cancelMonth(orgId, by, { legalEntityId, month })
    return ok({ closed: [] })
  }
  return ok(await closeMonth(orgId, by, { legalEntityId, month, ...(action === "run" ? { operation: parsed.data.operation } : {}) }))
}))
