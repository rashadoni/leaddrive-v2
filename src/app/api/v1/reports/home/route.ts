import { NextResponse } from "next/server"
import { getOrgModuleContext, moduleAccessDenial } from "@/lib/api-auth"
import { READY_QUESTIONS, readyQuestionScope } from "@/lib/reports/home/ask"
import { loadHome } from "@/lib/reports/home/figures"
import { isHomePeriod } from "@/lib/reports/home/period"
import { withRls } from "@/lib/with-rls"

/** «Analytics»: every figure this person may see, beside the same days of the period before. */
export const GET = withRls(async (req, { orgId, session }) => {
  // The figures are read with somebody's rights: a key or a phone's token names nobody.
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const search = new URL(req.url).searchParams
  const period = search.get("period") ?? "month"
  if (!isHomePeriod(period)) return NextResponse.json({ error: "Invalid period" }, { status: 400 })
  const [page, modules] = await Promise.all([loadHome({ ...session, orgId }, { period, currency: search.get("currency") }), getOrgModuleContext(orgId)])
  const may = (scope: string, action: "read" | "write" = "read") => !moduleAccessDenial(session, modules, scope, action)
  return NextResponse.json({
    ...page,
    ask: { own: may("ai"), ready: READY_QUESTIONS.filter((question) => may(readyQuestionScope(question))) },
    maySave: may("reports", "write"),
  })
})
