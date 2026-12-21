/**
 * C9 Marketing Attribution — the nightly full sweep.
 *
 * POST /api/cron/attribution-recompute (x-cron-secret) — gives an organization
 * that runs campaigns its default attribution model, then recomputes every
 * ACTIVE model of every active org (triggerSource "cron"). Per-model failures
 * are isolated so one bad model/org can't abort the sweep; each produces an
 * AttributionCalculationRun row regardless. The backstop for what does not mark
 * a model dirty (a deal created already won, a touch recorded later, an open
 * deal's probability).
 *
 * Scheduled nightly by scripts/install-resilience-crons.sh (the jobs process).
 * Logic and the lease it shares with the five-minute drain:
 * src/lib/marketing-attribution/scheduled-recompute.ts.
 */
import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { runWithRlsBypass } from "@/lib/rls-context"
import { withJobLease } from "@/lib/cron/job-lease"
import { ATTRIBUTION_JOB_LEASE, runAttributionSweep } from "@/lib/marketing-attribution/scheduled-recompute"

export const dynamic = "force-dynamic"

export async function POST(req: NextRequest) {
  return runWithRlsBypass(async () => {
    const cronError = requireCronAuth(req)
    if (cronError) return cronError

    const startedAt = Date.now()
    try {
      const run = await withJobLease({ name: ATTRIBUTION_JOB_LEASE, ttlMs: 10 * 60_000 }, runAttributionSweep)
      if (run.status === "skipped") {
        return NextResponse.json({ ok: true, skipped: run.reason, tookMs: Date.now() - startedAt })
      }
      return NextResponse.json({ ok: true, ...run.value, tookMs: Date.now() - startedAt })
    } catch (e) {
      console.error("[cron/attribution-recompute] fatal error:", e)
      return NextResponse.json({ error: "Attribution recompute cron failed" }, { status: 500 })
    }
  })
}
