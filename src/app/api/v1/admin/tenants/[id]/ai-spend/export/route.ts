import { NextRequest, NextResponse } from "next/server"

import { aiSpendReport, isSpendGranularity, isSpendRange, RANGES_FOR } from "@/lib/ai/gateway"
import { spendWorkbook } from "@/lib/ai/spend-workbook"
import { runWithTenant } from "@/lib/rls-context"
import { requireSuperAdmin } from "@/lib/superadmin-guard"

/** The report of ../route.ts as an Excel file, built from the same numbers. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth
  const { id } = await params
  const query = new URL(req.url).searchParams
  const granularity = query.get("granularity") ?? "week", range = query.get("range") ?? "90d"
  if (!isSpendGranularity(granularity) || !isSpendRange(range) || !RANGES_FOR[granularity].includes(range)) {
    return NextResponse.json({ error: "Unsupported granularity or range" }, { status: 400 })
  }
  const report = await runWithTenant(id, () => aiSpendReport(id, { granularity, range, timeZone: query.get("tz") ?? undefined }))
  return new NextResponse(new Uint8Array(await spendWorkbook(report, query.get("lang"))), { headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="ai-spend-${report.firstDay}-${report.lastDay}.xlsx"`,
  } })
}
