import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { readReportDefinition } from "@/lib/reports/fields"
import { reportFailure, requestLocale } from "@/lib/reports/builder-route"
import { runReport } from "@/lib/reports/run-report"

const PREVIEW_ROWS = 100

export const POST = withRls(async (req, { orgId, session }) => {
  // A report is read with somebody's rights: a key or a phone's token names nobody.
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  try {
    const { columns, rows, total, grouped, truncated } = await runReport(
      { ...session, orgId }, readReportDefinition(body), { limit: PREVIEW_ROWS, locale: requestLocale(req) },
    )
    return NextResponse.json({ columns, rows, total, grouped, truncated })
  } catch (error) {
    return reportFailure(error)
  }
})
