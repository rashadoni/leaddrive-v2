import { withRlsAuth } from "@/lib/with-rls"
import { readDebtAges, readDebtTurnover } from "@/lib/erp/debt-reports-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { debtAsked } from "@/lib/erp/money-report-request"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Задолженность покупателей», «Задолженность поставщикам» and the same by how long the debt stands (ERP card 037; rules T-01–T-03, T-07). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const asked = debtAsked(req.nextUrl.searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  const narrow = { legalEntityId: asked.organization || undefined, counterpartyId: asked.counterparty || undefined }
  return ok(asked.report === "turnover" ? { turnover: await readDebtTurnover(auth.orgId, asked.side, asked, narrow) } : { ages: await readDebtAges(auth.orgId, asked.side, { on: asked.on || undefined, days: asked.days }, narrow) })
}))
