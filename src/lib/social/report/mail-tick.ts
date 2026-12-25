/** Monday's letters on the brands, under a lease of their own. Rides the minute schedule; never throws. */
import { withJobLease } from "@/lib/cron/job-lease"
import { runSocialReports } from "./mail"

/** A minute of its own in every ten: 2 is nobody else's on this tick. */
export const isSocialReportMinute = (now: Date): boolean => now.getUTCMinutes() % 10 === 2

export async function socialReportTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "social-weekly-report", ttlMs: 10 * 60_000 }, () => runSocialReports(now))
    if (run.status !== "skipped" && run.value.told + run.value.failed > 0) console.info("[social-report] run", JSON.stringify(run.value))
  } catch (error) {
    console.error("[social-report] run failed", error instanceof Error ? error.name : typeof error)
  }
}
