import { withRlsAuth } from "@/lib/with-rls"
import { readMoneyFlow, readMoneyStanding } from "@/lib/erp/cash-reports-store"
import { moneyFlowSheet, moneyStandingSheet } from "@/lib/erp/debt-sheets"
import { answer, refuse } from "@/lib/erp/http"
import { moneyAsked } from "@/lib/erp/money-report-request"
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
  const report = await readMoneyFlow(auth.orgId, { from: asked.from, to: asked.to, legalEntityId, place: asked.place, ...(asked.article ? { article: asked.article } : {}) })
  return sheetFile(moneyFlowSheet(report, t, locale), `money_${asked.from}_${asked.to}.xlsx`)
}))
