/**
 * One run of the inbox AI's memory task under its own lease, so two processes never summarise the same
 * conversation and a run that outlives its five minutes is not started twice. Never throws: it runs
 * after a scheduled route has already answered, where nobody is left to catch.
 */
import { withJobLease } from "@/lib/cron/job-lease"
import { runInboxMemory } from "./ai-memory-summary-run"

/** Rides the minute schedule; every fifth minute is often enough for a conversation that has gone quiet. */
export function isInboxMemoryMinute(now: Date): boolean {
  return now.getUTCMinutes() % 5 === 3
}

export async function inboxMemoryTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "inbox-ai-memory", ttlMs: 10 * 60_000 }, () => runInboxMemory(now))
    if (run.status === "skipped") return
    const { written, failed, unavailable } = run.value
    if (written + failed + unavailable > 0) {
      console.info("[inbox-ai-memory] run", JSON.stringify({ written, failed, unavailable }))
    }
  } catch (error) {
    console.error("[inbox-ai-memory] run failed", error instanceof Error ? error.name : typeof error)
  }
}
