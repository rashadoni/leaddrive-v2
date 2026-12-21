import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { purgeExpiredStationRecordings } from "@/lib/calls/station-recordings"
import { purgeExpiredCallerPhrases } from "@/lib/calls/station-caller-phrases"

/**
 * Daily: delete the line's call recordings and the pharmacy's kept phrases older than 90 days
 * (src/lib/calls/station-recordings.ts, station-caller-phrases.ts).
 */
export async function POST(req: NextRequest) {
  const cronError = requireCronAuth(req)
  if (cronError) return cronError
  const result = await purgeExpiredStationRecordings()
  const phrases = await purgeExpiredCallerPhrases()
  return NextResponse.json({ success: true, ...result, phraseCalls: phrases.deleted })
}
