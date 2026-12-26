import { withRlsAuth } from "@/lib/with-rls"
import { debtAgesSheet, debtTurnoverSheet } from "@/lib/erp/debt-sheets"
import { readDebtAges, readDebtTurnover } from "@/lib/erp/debt-reports-store"
import { answer, refuse } from "@/lib/erp/http"
import { debtAsked, periodAsked } from "@/lib/erp/money-report-request"
import { organizationNow } from "@/lib/erp/organization-clock"
import { reportWords, sheetFile } from "@/lib/erp/report-http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** The same report as an Excel file, in the reader's language. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const asked = debtAsked(req.nextUrl.searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  const { t, locale } = await reportWords(req)
  const narrow = { legalEntityId: asked.organization || undefined, counterpartyId: asked.counterparty || undefined }
  if (asked.report === "turnover") {
    const period = periodAsked(asked, await organizationNow(auth.orgId))
    return sheetFile(debtTurnoverSheet(await readDebtTurnover(auth.orgId, asked.side, period, narrow), asked.depth, t, locale), `debts_${asked.side}_${period.from}_${period.to}.xlsx`)
  }
  const report = await readDebtAges(auth.orgId, asked.side, { on: asked.on || undefined, days: asked.days }, narrow)
  return sheetFile(debtAgesSheet(report, asked.depth, t), `debts_${asked.side}_${report.on}.xlsx`)
}))
