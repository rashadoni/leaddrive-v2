/**
 * GET /api/v1/loyalty-overview/summary?days=7|30|90
 *
 * «Как идёт программа» (owner 2026-12-06, mockup «Панель лояльности» —
 * «Давай»): the dashboard's numbers, its «what to do now», the chart, the
 * best customers, what deserves a look and the last events in words.
 * Every number is decided in src/lib/loyalty/program-summary.ts.
 */
import { NextRequest, NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { readSummaryPeriod } from "@/lib/loyalty/program-summary"
import { loadProgramEvents, loadProgramSummary } from "@/lib/loyalty/program-summary-store"

export const GET = withRlsAuth("loyalty", "read", async (req: NextRequest, auth) => {
  const days = readSummaryPeriod(new URL(req.url).searchParams.get("days"))
  try {
    const [summary, events] = await Promise.all([loadProgramSummary(auth.orgId, days), loadProgramEvents(auth.orgId)])
    return NextResponse.json({ success: true, data: { ...summary, events } })
  } catch (error) {
    console.error("[loyalty summary] failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
