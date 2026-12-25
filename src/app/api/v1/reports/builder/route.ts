import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { saveReport, savedReportView, type SavedReportRow } from "@/lib/reports/saved-reports"

export const GET = withRls(async (req, { orgId }) => {
  const url = new URL(req.url)
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1") || 1)
  const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get("limit") || "20") || 20))

  const [reports, total]: [SavedReportRow[], number] = await Promise.all([
    prisma.savedReport.findMany({
      where: { organizationId: orgId },
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.savedReport.count({ where: { organizationId: orgId } }),
  ])

  return NextResponse.json({
    success: true,
    data: reports.map(savedReportView),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  })
})

/** A new report, or — with an `id` in the body, as the builder sends it — a change to one. */
export const POST = withRls(async (req, { orgId, session }) => {
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const body = await req.json().catch(() => null) as { id?: unknown } | null
  const id = typeof body?.id === "string" && body.id ? body.id : undefined
  const saved = await saveReport({ orgId, userId: session.userId, id, body })
  if (!saved.ok) return NextResponse.json({ error: "Report not saved", code: saved.code, field: saved.field }, { status: saved.status })
  return NextResponse.json({ success: true, data: saved.report }, { status: id ? 200 : 201 })
})
