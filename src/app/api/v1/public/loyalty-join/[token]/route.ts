/**
 * The company's join link behind `/k/join/<token>` (owner 2026-12-06, mockup
 * «Клиент получает карту сам»). No login: the token names the company.
 *
 *   GET → what the join page says: the company, the gift for joining, the
 *         cheapest reward, whether a code can be sent right now
 *
 * A link that does not open — forged, or of a company whose switch is off —
 * is one answer, the same bytes each time.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { runWithTenant } from "@/lib/rls-context"
import { readJoinToken } from "@/lib/loyalty/self-join"
import { joinOffer } from "@/lib/loyalty/self-join-store"

export const dynamic = "force-dynamic"

const VIEW_RATE_LIMIT = { maxRequests: 30, windowMs: 60_000 }

const ANSWER_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "X-Robots-Tag": "noindex, nofollow",
}

export async function GET(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  if (!checkRateLimit(`loyalty-join-view:${clientIp(req)}`, VIEW_RATE_LIMIT)) {
    return NextResponse.json({ success: false, state: "rate_limited" }, { status: 429, headers: { ...ANSWER_HEADERS, "Retry-After": "60" } })
  }
  const orgId = readJoinToken(token)
  try {
    const offer = orgId ? await runWithTenant(orgId, () => joinOffer(orgId)) : null
    if (!offer) return NextResponse.json({ success: false, state: "invalid" }, { status: 404, headers: ANSWER_HEADERS })
    return NextResponse.json({ success: true, data: offer }, { headers: ANSWER_HEADERS })
  } catch (error) {
    console.error("[loyalty-join] read failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ success: false, state: "error" }, { status: 500, headers: ANSWER_HEADERS })
  }
}
