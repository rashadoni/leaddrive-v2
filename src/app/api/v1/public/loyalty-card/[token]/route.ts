/**
 * The member's card behind `/k/<token>` (owner 2026-12-04, «клиент видит
 * баллы»). No login: the signed token is the right to see this one card.
 *
 *   GET  → the card (src/lib/loyalty/member-card.ts decides what is in it)
 *   POST { notices: boolean } → the member's own WhatsApp switch
 *
 * A link that does not open — forged, from before «Новая ссылка», of a deleted
 * member — is one answer, the same bytes each time.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { auth } from "@/lib/auth"
import { loadMemberCard, switchMemberNotices } from "@/lib/loyalty/member-card"

export const dynamic = "force-dynamic"

const VIEW_RATE_LIMIT = { maxRequests: 30, windowMs: 60_000 }
const SWITCH_RATE_LIMIT = { maxRequests: 10, windowMs: 60_000 }

const ANSWER_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "X-Robots-Tag": "noindex, nofollow",
}

function invalid() {
  return NextResponse.json({ success: false, state: "invalid" }, { status: 404, headers: ANSWER_HEADERS })
}

function slowDown() {
  return NextResponse.json({ success: false, state: "rate_limited" }, { status: 429, headers: { ...ANSWER_HEADERS, "Retry-After": "60" } })
}

function limiterKey(kind: string, req: NextRequest, token: string): string {
  return `loyalty-card-${kind}:${clientIp(req)}:${token.slice(-12)}`
}

export async function GET(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  if (!checkRateLimit(limiterKey("view", req, token), VIEW_RATE_LIMIT)) return slowDown()
  try {
    // Someone signed in to the CRM is staff checking the link, not the member opening it.
    const staff = await auth().then((session) => !!session?.user, () => false)
    const card = await loadMemberCard(token, new Date(), { stampOpened: !staff })
    if (card.state !== "ok") return invalid()
    return NextResponse.json({ success: true, data: card }, { headers: ANSWER_HEADERS })
  } catch (error) {
    console.error("[loyalty-card] read failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ success: false, state: "error" }, { status: 500, headers: ANSWER_HEADERS })
  }
}

export async function POST(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  if (!checkRateLimit(limiterKey("switch", req, token), SWITCH_RATE_LIMIT)) return slowDown()
  const body = (await req.json().catch(() => null)) as { notices?: unknown } | null
  if (typeof body?.notices !== "boolean") {
    return NextResponse.json({ success: false, error: "`notices` must be a boolean" }, { status: 400, headers: ANSWER_HEADERS })
  }
  try {
    const result = await switchMemberNotices(token, body.notices)
    if (!result.ok && result.code === "INVALID") return invalid()
    if (!result.ok) return NextResponse.json({ success: false, code: result.code }, { status: 409, headers: ANSWER_HEADERS })
    return NextResponse.json({ success: true, data: { notices: result.notices } }, { headers: ANSWER_HEADERS })
  } catch (error) {
    console.error("[loyalty-card] switch failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ success: false, state: "error" }, { status: 500, headers: ANSWER_HEADERS })
  }
}
