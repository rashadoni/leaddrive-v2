/**
 * One run of the conversation analysis under its own lease, so two processes never read the same calls and a
 * run that outlives its five minutes is not started twice. Never throws: it runs after a scheduled route has
 * already answered, where nobody is left to catch.
 */
import { withJobLease } from "@/lib/cron/job-lease"
import { runCallQuality } from "./run"

/** The tick rides the minute schedule; every fifth minute is often enough for something read after a call. */
export function isCallQualityMinute(now: Date): boolean {
  return now.getUTCMinutes() % 5 === 1
}

export async function callQualityTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "call-quality", ttlMs: 10 * 60_000 }, () => runCallQuality(now))
    if (run.status === "skipped") return
    const { analysed, notEnough, failed, unavailable } = run.value
    if (analysed + notEnough + failed + unavailable > 0) {
      console.info("[call-quality] run", JSON.stringify({ analysed, notEnough, failed, unavailable }))
    }
  } catch (error) {
    console.error("[call-quality] run failed", error instanceof Error ? error.name : typeof error)
  }
}
