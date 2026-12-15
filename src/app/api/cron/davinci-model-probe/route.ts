import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { runModelProbe } from "@/lib/ai/model-probe"

export const dynamic = "force-dynamic"
export const maxDuration = 300

/**
 * Measure Jev as a router and Haiku 5.5 against Sonnet as the writer of Da Vinci's answers, on made-up questions and
 * made-up tool results (src/lib/ai/model-probe.ts). No tenant data is read; the answer is always 200 with the result.
 */
export async function POST(req: NextRequest) {
  const cronError = requireCronAuth(req)
  if (cronError) return cronError
  return NextResponse.json(await runModelProbe(), { headers: { "Cache-Control": "no-store" } })
}
