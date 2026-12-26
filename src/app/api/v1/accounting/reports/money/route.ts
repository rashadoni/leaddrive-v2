import { withRlsAuth } from "@/lib/with-rls"
import { readMoneyFlow, readMoneyStanding } from "@/lib/erp/cash-reports-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { moneyAsked, periodAsked } from "@/lib/erp/money-report-request"
import { organizationNow } from "@/lib/erp/organization-clock"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Остатки денежных средств» and «Анализ движений денежных средств» (ERP card 037; rules T-05–T-07); a flow comes with what the money is on its last day. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const asked = moneyAsked(req.nextUrl.searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  const legalEntityId = asked.organization || undefined
  const organizations = (await listLegalEntities(auth.orgId)).map(({ id, name }) => ({ id, name }))
  if (asked.report === "standing") return ok({ standing: await readMoneyStanding(auth.orgId, { on: asked.on || undefined, legalEntityId }), organizations })
  const period = periodAsked(asked, await organizationNow(auth.orgId))
  return ok({
    flow: await readMoneyFlow(auth.orgId, { ...period, legalEntityId, place: asked.place, ...(asked.article ? { article: asked.article } : {}) }),
    standing: await readMoneyStanding(auth.orgId, { on: period.to, legalEntityId }), organizations,
  })
}))
