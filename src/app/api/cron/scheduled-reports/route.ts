import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { reportMailingTick } from "@/lib/reports/mailing"
import { runWithRlsBypass } from "@/lib/rls-context"

export const runtime = "nodejs"

/** By hand only: the mailing itself rides `/api/cron/commitment-escalation` (lib/reports/mailing). */
export async function POST(req: NextRequest) {
  const cronError = requireCronAuth(req)
  if (cronError) return cronError
  await runWithRlsBypass(() => reportMailingTick(new Date()))
  return NextResponse.json({ success: true })
}
