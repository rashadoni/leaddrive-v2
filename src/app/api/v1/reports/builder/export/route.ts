import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { readReportDefinition } from "@/lib/reports/fields"
import { reportFailure, requestLocale } from "@/lib/reports/builder-route"
import { builderWords, reportCsv, reportWorkbook } from "@/lib/reports/report-file"
import { REPORT_FILE_ROWS, runReport } from "@/lib/reports/run-report"

export const POST = withRls(async (req, { orgId, session }) => {
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  const format = body.format
  if (format !== "csv" && format !== "xlsx") return NextResponse.json({ error: "Unknown format", code: "BAD_FORMAT" }, { status: 400 })
  try {
    // The builder sends the report under `config`; the API takes it at the top as well.
    const definition = readReportDefinition((body.config && typeof body.config === "object" ? body.config : body) as Record<string, unknown>)
    const locale = requestLocale(req)
    const result = await runReport({ ...session, orgId }, definition, { limit: REPORT_FILE_ROWS, locale })
    const words = await builderWords(locale)
    const file = format === "csv" ? reportCsv(definition.entity, result, words) : new Uint8Array(await reportWorkbook(definition.entity, result, words))
    return new NextResponse(file, {
      headers: {
        "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="report-${definition.entity}.${format}"`,
      },
    })
  } catch (error) {
    return reportFailure(error)
  }
})
