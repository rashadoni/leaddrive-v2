import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { saveReport, savedReportView, type SavedReportRow } from "@/lib/reports/saved-reports"

type Context = { params: Promise<{ id: string }> }

export const GET = withRls(async (_req, { orgId }, { params }: Context) => {
  const { id } = await params
  const report: SavedReportRow | null = await prisma.savedReport.findFirst({ where: { id, organizationId: orgId } })
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: savedReportView(report) })
})

export const PUT = withRls(async (req, { orgId, session }, { params }: Context) => {
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const { id } = await params
  const saved = await saveReport({ orgId, userId: session.userId, id, body: await req.json().catch(() => null) })
  if (!saved.ok) return NextResponse.json({ error: "Report not saved", code: saved.code, field: saved.field }, { status: saved.status })
  return NextResponse.json({ success: true, data: saved.report })
})

export const DELETE = withRls(async (_req, { orgId }, { params }: Context) => {
  const { id } = await params
  const removed = await prisma.savedReport.deleteMany({ where: { id, organizationId: orgId } })
  if (removed.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: { deleted: true } })
})
