import { withRlsAuth } from "@/lib/with-rls"
import { readMoneyFlow, readMoneyStanding } from "@/lib/erp/cash-reports-store"
import { moneyFlowSheet, moneyStandingSheet } from "@/lib/erp/debt-sheets"
import { answer, refuse } from "@/lib/erp/http"
import { moneyAsked, periodAsked } from "@/lib/erp/money-report-request"
import { organizationNow } from "@/lib/erp/organization-clock"
import { reportWords, sheetFile } from "@/lib/erp/report-http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** The same report as an Excel file, in the reader's language. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const asked = moneyAsked(req.nextUrl.searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  const { t, locale } = await reportWords(req)
  const legalEntityId = asked.organization || undefined
  if (asked.report === "standing") {
    const report = await readMoneyStanding(auth.orgId, { on: asked.on || undefined, legalEntityId })
    return sheetFile(moneyStandingSheet(report, t), `money_${report.on}.xlsx`)
  }
  const period = periodAsked(asked, await organizationNow(auth.orgId))
  const report = await readMoneyFlow(auth.orgId, { ...period, legalEntityId, place: asked.place, ...(asked.article ? { article: asked.article } : {}) })
  return sheetFile(moneyFlowSheet(report, t, locale), `money_${period.from}_${period.to}.xlsx`)
}))
