/**
 * One run of «Susan müştərilər» under its own lease, so two processes never work the same silent
 * conversations and a run that outlives its ten minutes is not started twice. Never throws: it runs
 * after a scheduled route has already answered, where nobody is left to catch.
 */
import { withJobLease } from "@/lib/cron/job-lease"
import { runFollowUps } from "./follow-ups-run"

/** Rides the minute schedule. A step counts in hours, so every tenth minute is as exact as a reminder needs. */
export function isFollowUpsMinute(now: Date): boolean {
  return now.getUTCMinutes() % 10 === 7
}

export async function followUpsTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "inbox-follow-ups", ttlMs: 10 * 60_000 }, () => runFollowUps(now))
    if (run.status === "skipped") return
    const { sent, tasks, skipped, failed } = run.value
    if (sent + tasks + skipped + failed > 0) {
      console.info("[inbox-follow-ups] run", JSON.stringify({ sent, tasks, skipped, failed }))
    }
  } catch (error) {
    console.error("[inbox-follow-ups] run failed", error instanceof Error ? error.name : typeof error)
  }
}
