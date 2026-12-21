/**
 * C9 #17 — Marketing Attribution: the five-minute drain.
 *
 * POST /api/cron/attribution-drain (x-cron-secret) — gives an organization that
 * runs campaigns its default attribution model, then recomputes ONLY the active
 * models marked dirty (recomputeRequestedAt: the new default model, or a deal
 * that entered/left a won stage) and compare-and-clears the mark. A won deal is
 * in «Результаты» within about five minutes, WITHOUT a Redis/BullMQ queue
 * (REDIS is intentionally unset on this deployment — the same Postgres-cron
 * drainer pattern).
 *
 * Scheduled by scripts/install-resilience-crons.sh (five-minute phase, the jobs
 * process). The nightly /api/cron/attribution-recompute stays the backstop for
 * what marks nothing. Logic and the shared lease: scheduled-recompute.ts.
 */
import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { runWithRlsBypass } from "@/lib/rls-context"
import { withJobLease } from "@/lib/cron/job-lease"
import { ATTRIBUTION_JOB_LEASE, runAttributionDrain } from "@/lib/marketing-attribution/scheduled-recompute"

export const dynamic = "force-dynamic"

export async function POST(req: NextRequest) {
  return runWithRlsBypass(async () => {
    const cronError = requireCronAuth(req)
    if (cronError) return cronError

    const startedAt = Date.now()
    try {
      const run = await withJobLease({ name: ATTRIBUTION_JOB_LEASE, ttlMs: 10 * 60_000 }, runAttributionDrain)
      if (run.status === "skipped") {
        return NextResponse.json({ ok: true, skipped: run.reason, tookMs: Date.now() - startedAt })
      }
      return NextResponse.json({ ok: true, ...run.value, tookMs: Date.now() - startedAt })
    } catch (e) {
      console.error("[cron/attribution-drain] error:", e)
      return NextResponse.json(
        { ok: false, error: e instanceof Error ? e.message : "Internal server error" },
        { status: 500 },
      )
    }
  })
}
