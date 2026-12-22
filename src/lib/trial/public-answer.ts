import { NextResponse } from "next/server"
import type { PublicGuardDecision } from "@/lib/public-abuse-guard"

/** What every answer of the public sign-up routes carries: nothing of it is kept or indexed. */
const ANSWER_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "X-Robots-Tag": "noindex, nofollow",
}

export function trialAnswer(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...ANSWER_HEADERS, ...headers } })
}

/**
 * The answer to an address past its limit — 429 `SLOW_DOWN` — or null when the call may go on. A
 * limiter that could not be reached refuses too: each of these calls sends a paid message, runs
 * bcrypt or makes a company.
 */
export function trialSlowDown(decision: PublicGuardDecision, windowSeconds: number): NextResponse | null {
  if (decision.allowed) return null
  const retry = Math.max(1, decision.retryAfterSeconds || windowSeconds)
  return trialAnswer(429, { success: false, code: "SLOW_DOWN", retryAfterSeconds: retry }, { "Retry-After": String(retry) })
}
