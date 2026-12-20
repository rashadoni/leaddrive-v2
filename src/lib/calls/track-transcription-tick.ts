/**
 * One run of the transcription of recorded calls under its own lease, on a minute of its own: two minutes
 * after it, the conversation analysis (src/lib/call-quality/tick.ts) finds the call readable. Never throws —
 * it runs after a scheduled route has already answered.
 */
import { withJobLease } from "@/lib/cron/job-lease"
import { runTrackTranscription } from "./track-transcription"

export function isCallTracksMinute(now: Date): boolean {
  return now.getUTCMinutes() % 5 === 4
}

export async function callTracksTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "call-tracks", ttlMs: 10 * 60_000 }, () => runTrackTranscription(now))
    if (run.status === "skipped") return
    const { transcribed, noSpeech, failed, unavailable } = run.value
    if (transcribed + noSpeech + failed + unavailable > 0) {
      console.info("[call-tracks] run", JSON.stringify({ transcribed, noSpeech, failed, unavailable }))
    }
  } catch (error) {
    console.error("[call-tracks] run failed", error instanceof Error ? error.name : typeof error)
  }
}
