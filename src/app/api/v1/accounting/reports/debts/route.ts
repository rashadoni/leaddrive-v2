import { withRlsAuth } from "@/lib/with-rls"
import { readDebtAges, readDebtTurnover } from "@/lib/erp/debt-reports-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { debtAsked, periodAsked } from "@/lib/erp/money-report-request"
import { organizationNow } from "@/lib/erp/organization-clock"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Задолженность покупателей», «Задолженность поставщикам» and the same by how long the debt stands (ERP card 037; rules T-01–T-03, T-07). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const asked = debtAsked(req.nextUrl.searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  const narrow = { legalEntityId: asked.organization || undefined, counterpartyId: asked.counterparty || undefined }
  const organizations = (await listLegalEntities(auth.orgId)).map(({ id, name }) => ({ id, name }))
  if (asked.report === "ages") return ok({ ages: await readDebtAges(auth.orgId, asked.side, { on: asked.on || undefined, days: asked.days }, narrow), organizations })
  return ok({ turnover: await readDebtTurnover(auth.orgId, asked.side, periodAsked(asked, await organizationNow(auth.orgId)), narrow), organizations })
}))
