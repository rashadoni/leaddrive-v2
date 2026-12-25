import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { getMtmSettings } from "@/lib/mtm-settings"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { isValidTimezone } from "@/lib/timezone"
import { mtmFieldScopeRequiredResponse, resolveMtmFieldScope } from "@/lib/mtm/field-access"
import { resolveReportRange } from "@/lib/mtm/report-period"
import { readReportFilters, reportAgentIds } from "@/lib/mtm/report-filters"
import { readClientVisitsReport } from "@/lib/mtm/client-visits-report"
import { readClientVisitsFilters } from "@/lib/mtm/client-visits-report-model"
import { clientVisitsExportSheets } from "@/lib/mtm/client-visits-report-export"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import { protectMtmExcelText } from "@/lib/mtm/excel-contract"

const PAGE_SIZE = 50
const MAX_LIMIT = 100

/**
 * «Müştəri üzrə vizitlər» (src/lib/mtm/client-visits-report-model.ts): one
 * row per client, over the visits of the agents in the reader's field scope.
 * The contract of the other report APIs — `period` or `from`/`to`,
 * `teamId`/`regionId`/`agentId`, `page`/`limit`, `format=xlsx&lang=` — plus
 * the client's own filters: `category` (comma-separated), `district`,
 * `specialty`, `q`, `withoutVisits=1`, `sort`. Without `type` it answers the
 * count on the report list.
 */
export const GET = withRouteFieldWebRlsAuth("read", async (req, auth) => {
  const scope = await resolveMtmFieldScope(prisma, { organizationId: auth.orgId, userId: auth.userId, webRole: auth.role })
  if (scope.kind === "none") return mtmFieldScopeRequiredResponse()

  const search = new URL(req.url).searchParams
  const now = new Date()
  const settings = await getMtmSettings(auth.orgId)
  const timezone = isValidTimezone(settings.timezone) ? settings.timezone : "UTC"
  const todayKey = currentDateKey(now, timezone)
  const range = resolveReportRange(search, todayKey, timezone)
  if ("error" in range) return NextResponse.json({ success: false, error: range.error }, { status: 400 })
  const agentIds = await reportAgentIds(auth.orgId, scope.kind === "agents" ? scope.agentIds : null, readReportFilters(search))
  const filters = readClientVisitsFilters(search)
  const type = search.get("type")
  if (type !== null && type !== "client_visits") return NextResponse.json({ error: "Unsupported report" }, { status: 404 })

  try {
    const report = await readClientVisitsReport({
      organizationId: auth.orgId, range, timezone, todayKey, agentIds, filters,
      geofenceRadius: typeof settings.geofenceRadius === "number" ? settings.geofenceRadius : null, now,
    })
    if (!type) return NextResponse.json({ success: true, data: { counts: { client_visits: report.summary.clients } } })

    if (search.get("format") === "xlsx") {
      const language = (["az", "ru", "en"] as const).find((item) => item === search.get("lang")) ?? "az"
      const workbook = buildXlsxWorkbook(await clientVisitsExportSheets(report, language, timezone, protectMtmExcelText))
      const buffer = Buffer.from(await workbook.xlsx.writeBuffer())
      return new NextResponse(buffer as unknown as BodyInit, { headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": contentDispositionAttachment(`mtm-client-visits-${range.fromKey}-${range.toKey}.xlsx`),
        "Cache-Control": "no-store",
      } })
    }

    const page = Math.max(1, parseInt(search.get("page") || "1") || 1)
    const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(search.get("limit") || String(PAGE_SIZE)) || PAGE_SIZE))
    return NextResponse.json({ success: true, data: {
      summary: report.summary,
      options: report.options,
      rows: report.rows.slice((page - 1) * limit, page * limit),
      total: report.rows.length,
      page, limit,
      capped: report.capped,
      normMonth: report.normMonth,
      hasNorms: report.hasNorms,
      from: range.fromKey, to: range.toKey,
      timezone,
    } })
  } catch (error) {
    console.error("[MTM/client-visits-report GET]", error)
    return NextResponse.json({ error: "Failed to build the report" }, { status: 500 })
  }
})
