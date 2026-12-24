import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { ANALYSIS_PERIODS, type AnalysisPeriod } from "@/lib/finance/e-qaime-analysis"
import { loadEQaimeAnalysis } from "@/lib/finance/e-qaime-insight-store"

/** GET ?period=thisMonth|lastMonth|quarter|year&own=<VÖEN> — «Analysis» of the e-qaimə tab. */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const params = req.nextUrl.searchParams
  const asked = params.get("period") as AnalysisPeriod
  const own = params.get("own")
  const data = await loadEQaimeAnalysis(orgId, { period: ANALYSIS_PERIODS.includes(asked) ? asked : "thisMonth", own: own && /^\d{10}$/.test(own) ? own : null })
  return NextResponse.json({ data })
})
