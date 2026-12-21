/**
 * Apple's pass web service: the iPhone's own errors about our passes. Kept in
 * the process log, short — they are how a badly signed pass shows itself.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"

export const dynamic = "force-dynamic"

const RATE_LIMIT = { maxRequests: 20, windowMs: 60_000 }

export async function POST(req: NextRequest) {
  if (!checkRateLimit(`loyalty-wallet-log:${clientIp(req)}`, RATE_LIMIT)) return new NextResponse(null, { status: 429 })
  const body = (await req.json().catch(() => null)) as { logs?: unknown } | null
  const logs = Array.isArray(body?.logs) ? body.logs.filter((line): line is string => typeof line === "string").slice(0, 5) : []
  for (const line of logs) console.warn("[loyalty-wallet] apple says:", line.slice(0, 300).replace(/[\r\n]+/g, " "))
  return new NextResponse(null, { status: 200 })
}
