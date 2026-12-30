/**
 * Doctors for requests sent before 2026-12-29 (`startOldDoctorRequests` in
 * `src/lib/mtm/doctor-pending-backfill.ts`). One organization a run.
 *
 *   cron-trigger.sh "/api/cron/mtm-old-doctor-requests?org=<id>"          → counts only
 *   cron-trigger.sh "/api/cron/mtm-old-doctor-requests?org=<id>&apply=1"  → writes
 *
 * The response carries ids and counts, never names.
 */
import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { startOldDoctorRequests } from "@/lib/mtm/doctor-pending-backfill"

const DEFAULT_LIMIT = 100
const HARD_CAP = 500

function parseLimit(raw: string | null): number {
  if (!raw) return DEFAULT_LIMIT
  const value = Number(raw)
  return Number.isInteger(value) && value > 0 ? Math.min(value, HARD_CAP) : DEFAULT_LIMIT
}

export async function POST(req: NextRequest) {
  const cronError = requireCronAuth(req)
  if (cronError) return cronError
  const url = new URL(req.url)
  const organizationId = url.searchParams.get("org")
  if (!organizationId) return NextResponse.json({ error: "org is required" }, { status: 400 })
  try {
    const report = await startOldDoctorRequests({
      organizationId,
      apply: url.searchParams.get("apply") === "1",
      limit: parseLimit(url.searchParams.get("limit")),
    })
    return NextResponse.json({ success: true, data: report })
  } catch (error) {
    console.error("[cron/mtm-old-doctor-requests] error:", error instanceof Error ? error.message : "unknown")
    return NextResponse.json({ error: "Run failed" }, { status: 500 })
  }
}
