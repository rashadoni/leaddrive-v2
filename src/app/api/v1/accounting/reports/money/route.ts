import { withRlsAuth } from "@/lib/with-rls"
import { readMoneyFlow, readMoneyStanding } from "@/lib/erp/cash-reports-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { moneyAsked } from "@/lib/erp/money-report-request"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Остатки денежных средств» and «Анализ движений денежных средств» (ERP card 037; rules T-05–T-07); a flow comes with what the money is on its last day. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const asked = moneyAsked(req.nextUrl.searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  const legalEntityId = asked.organization || undefined
  if (asked.report === "standing") return ok({ standing: await readMoneyStanding(auth.orgId, { on: asked.on || undefined, legalEntityId }) })
  return ok({
    flow: await readMoneyFlow(auth.orgId, { from: asked.from, to: asked.to, legalEntityId, place: asked.place, ...(asked.article ? { article: asked.article } : {}) }),
    standing: await readMoneyStanding(auth.orgId, { on: asked.to, legalEntityId }),
  })
}))
